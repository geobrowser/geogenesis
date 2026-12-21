# Geo Lens publish handoff, v1

How the Geo Lens extension hands a flag draft to the Geo web publish window (`/lens/publish`) and learns how it ended. Both sides follow this doc.

- Web side: `handoff.ts`, `draft.ts` and `window-state.ts` in this folder.
- Extension side: `src/flags/` in geo-lens.

The draft never goes in a URL, a referrer, or the page's DOM before the reader sees it in the window. The extension never holds Geo keys or the Geo session.

## Opening the window

1. When the reader presses Publish in the panel, the extension mints:
   - `nonce`: 32 random bytes, base64url without padding (43 characters).
   - `draftKey`: at least 16 random bytes (128 bits), as base64url without padding (22+ characters) or hex (32). It is kept with the draft and reused for every retry of it.

   The extension sends no entity ids. The window derives them (`ids.ts`):
   - The flag is uuidv5 of `draftKey:flag` under the Lens entity namespace. The extension derives the same id to recognise reports and to check; `ids.test.ts` and the extension's tests pin the same vectors.
   - Each link (the page, or a source) has one Article, keyed by the reader's personal space and the normalised link.

   So a draft can't name an existing entity, and a retry from any window writes the same entities and relations. The window looks up no address before publishing.

2. It stores the handoff in `chrome.storage.session`:
   - `nonce`, `draft`, `flagId`, `windowId`, `tabId`
   - `expiresAt: now + 10 min`, `deliveries: 0`
   - `boundSpaceId: null`, `state: 'opening'`

3. It opens:
   ```js
   chrome.windows.create({
     type: 'popup',
     width: 480,
     height: 720,
     url: `${GEO_WEB_ORIGIN}/lens/publish#n=${nonce}&x=${chrome.runtime.id}`,
   });
   ```
   It records the window's id and its tab's id, and the state becomes `waiting`. The fragment is never sent to a server or put in a referrer. The page moves it to sessionStorage and removes it from the address before Sentry or analytics start.

## Handoff states (extension)

| State           | Meaning                                                                                                                                                                                                                                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `opening`       | The window is being created. If it never opens, the state becomes `not-published`.                                                                                                                                                                                                              |
| `waiting`       | The window is open and the reader is reviewing, signing in or publishing.                                                                                                                                                                                                                       |
| `failed`        | The window reported a failed publish. It stays open so the reader can try again.                                                                                                                                                                                                                |
| `checking`      | The window closed, or was cancelled after an attempt, without a `published` report, and the draft is bound. The extension looks the flag up (below). It still accepts a `published` report, which can race the window closing, so the handoff hasn't ended until a report or the checks end it. |
| `published`     | A `published` report was taken, or a check found the flag.                                                                                                                                                                                                                                      |
| `cancelled`     | The reader cancelled before any attempt, or the window ended a delivered draft it couldn't show (`reason`). Nothing was published.                                                                                                                                                              |
| `not-published` | The checks didn't find the flag, the window closed with no binding, or the window never opened.                                                                                                                                                                                                 |

`opening`, `waiting`, `failed` and `checking` are pending: the panel won't start another publish from the same tab until they end.

## Answering the page

The extension listens with `chrome.runtime.onMessageExternal`. It answers with `{ type: 'error', v: 1, code }` and nothing else unless **all** of these hold:

- `sender.origin === GEO_WEB_ORIGIN`: an exact string comparison, not a prefix or pattern.
- `sender.tab?.id === record.tabId`, and `sender.frameId === 0`.
- The nonce is known, `Date.now() < expiresAt`, and the handoff hasn't ended.
- The message has exactly the fields of one type below, with `v: 1`.

The grace: up to 30 minutes after `expiresAt`, while the handoff hasn't ended, the extension still accepts:

- a `published` report whose `id` is the flag id derived from the draft's `draftKey`. The flag is already in the graph by then.
- a repeat `account` for the space the draft is already bound to, so Try again works after a slow sign-in. A first binding, or another space, still needs the 10 minutes.

A slow sign-in can outlast the 10 minutes. The extension accepts `id` and `spaceId` as 32 hex digits or a dashed UUID, in any case.

Error codes: `expired`, `used`, `unknown`, `wrong-tab`, `wrong-account`. The page shows `wrong-account` as its own message (below), and any other code on `hello` as "refused".

| Page sends                                               | Extension does                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ type: 'hello', v: 1, nonce }`                         | If `deliveries < 3`: increment it and reply `{ type: 'draft', v: 1, draft }`. Otherwise error `used`.                                                                                                                                                                                                                                        |
| `{ type: 'account', v: 1, nonce, spaceId }`              | P1. The first `account` for the draft binds it: store `boundSpaceId`, carry it to retries of the same `draftKey`, reply `{ type: 'bound', v: 1 }`. The same `spaceId` again is `bound`. Another `spaceId`, for the same `draftKey` on any nonce, is error `wrong-account`.                                                                   |
| `{ type: 'published', v: 1, nonce, id, spaceId }`        | `id` must be the flag id and `spaceId` must equal `boundSpaceId`, or error `unknown`. End as `published`, reply `{ type: 'ok', v: 1 }`, then close the window.                                                                                                                                                                               |
| `{ type: 'cancelled', v: 1, nonce, attempted, reason? }` | P2 and P3. `attempted: true`: a publish was sent from this window, so go to `checking`. `attempted: false`: end as `cancelled` ("Nothing was published."). An optional `reason` is one of `claim-missing`, `claim-wrong-space`, `claim-unavailable`, `malformed`; the panel shows a fixed message for each. Reply `ok` and close the window. |
| `{ type: 'failed', v: 1, nonce, reason }`                | Information only: the state becomes `failed`, and the window stays open so the reader can retry. `reason` (≤ 4,000 characters) is checked but not kept.                                                                                                                                                                                      |

Redelivery is limited to the same tab: up to 3 deliveries per nonce within the expiry. This is so a sign-in that redirects the window (Google) can fetch the draft again after it comes back. No other tab or window ever gets the draft.

## The window's side

- **Binding (P1).** On Publish, after the personal space is ready, the window sends `account` with the signing account's personal space id. It writes nothing until the reply is `bound`.
  - On `wrong-account` it shows "This flag was started under another Geo account. Sign in to that account to publish it." and publishes nothing.
  - On any other reply it publishes nothing and asks the reader to try again.
- **The signer.** A press counts only for the account it was made with. If the signer or its personal space changes before the write (for example while the space is being set up), the window goes back to review and needs a new press.
- **Cancel (P2).** `attempted` is true once a write has started from this window, failed or timed-out ones included. The window keeps it in this tab's sessionStorage beside the handoff, keyed by the nonce and set before the write is sent, so it survives a reload; it is cleared with the handoff. After an attempt, the window says "Closed. Geo Lens will check whether it was published."
- **Invalid states (P3).** After a draft is delivered, a claim that is missing, in the wrong space or can't be checked, and a draft it can't read, send `cancelled` with that `reason`, and `attempted: false` unless a write already started from this tab before a reload. So the reader isn't left waiting on checks.
- **Reports.** The window retries `published` up to 3 times while the extension can't be reached. A refusal is final. It does not send `cancelled` on `pagehide`, because a sign-in redirect would fire it too.

## Closing and checking (P4)

`chrome.windows.onRemoved(windowId)` without an earlier `published` or `cancelled`:

- **No `boundSpaceId`:** nothing can have been published, because the window writes only after `bound`. End as `not-published`, with no checks.
- **Bound:** go to `checking`. The reader may have closed the window after the publish landed but before the report arrived.
  - The check is a read-only query by id: `entity(id: <flag id>) { spaceIds }` must include `boundSpaceId`.
  - It runs at once, then 30 seconds, 2 minutes and 5 minutes after closing.
  - Found: `published`. Otherwise `not-published` ("Your flag was not found on Geo.", or "Geo Lens could not confirm whether your flag was published." if a check failed).

While checking, the reader may open the same draft again: same `draftKey`, new nonce. That is safe, because the same key and the same bound account write the same entities.

## The draft (`draft.ts` parses it; anything that fails is refused)

```ts
{
  v: 1,
  draftKey: string,                     // 22 to 64 of [A-Za-z0-9_-]; at least 128 random bits
  label: 'Context' | 'Dispute',
  note: string,                         // 1 to 2,000 characters, not blank; becomes the comment's text
  page: { url: string, title: string }, // http(s) url ≤ 2,000; title ≤ 1,000
  anchor: StoredAnchor,                 // v1, exactly as src/anchoring/stored.ts describes it
  sources: string[],                    // ≤ 20 http(s) links, each ≤ 2,000
  claim: { entityId: string, spaceId: string, name: string } | null,  // 32-hex ids; name ≤ 1,000
}
```

Links are at most 2,000 characters, as Sources "+" takes them, and each must normalise with `lensPageAddress` (`page-address.ts`): Sources "+" cleaning (tracking parameters and anchors dropped, a host with a dot) plus an X post's username lowercased. A link that doesn't normalise makes the draft malformed. Source links that are the same after normalising are one source.

The window shows the page address as sent. The flag's Web URL and the page's Article both hold the normalised address, which is what the extension looks flags up by.

The window reads the claim from the graph by id and shows the graph's name. It refuses a claim the graph doesn't have, one that isn't in the space the draft names, or one it couldn't check.

The anchor's `quote`, `prefix` and `suffix` texts are the page's exact words, and they are shown and published as sent:

- NFC, with invisible format characters dropped.
- Each run of whitespace is one space, and a block edge is `"\n"`.
- U+FDD0 to U+FDD2 and U+2029 become U+FFFD.
- Dashes, curly quotes and ligatures are kept.
- Raised (sup/sub) spans index this text.

The extension folds the text only when it matches the anchor on a page. The window never folds it.

## Manifest

```json
"externally_connectable": {
  "matches": ["https://www.geobrowser.io/*"]
}
```

The dev build adds its own Geo web origins, for example `http://localhost:3000/*`, and only the dev build. Pin the dev build's id with the manifest `key` field, so it stays the same across machines. The store id and the dev id both go in Geo web's `NEXT_PUBLIC_GEO_LENS_EXTENSION_IDS`, and the page talks to no other extension.

Declaring `externally_connectable` also stops other extensions from connecting unless `ids` lists them. That is what we want here.
