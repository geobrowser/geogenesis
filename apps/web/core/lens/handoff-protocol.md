# Geo Lens publish handoff, v1

How the Geo Lens extension hands a flag draft to the Geo web publish window (`/lens/publish`) and learns how it ended. The web side is `handoff.ts` and `draft.ts` in this folder. The extension side is still to be built.

The draft never goes in a URL, a referrer, or the page's DOM before the reader sees it in the window. The extension never holds Geo keys or the Geo session.

## Extension: opening the window

1. When the reader presses Publish, the background mints:
   - `nonce`: 32 random bytes, base64url without padding (43 characters).
   - `draftKey`: at least 16 random bytes (128 bits), as base64url without padding (22+ characters) or hex (32). It is kept with the draft and reused for every retry of it.

   The extension sends no entity ids. The window derives them (`ids.ts`): the flag is uuidv5 of `draftKey:flag` under the Lens entity namespace. The Articles for the page and each source are keyed by the reader's personal space and the normalised link, so a draft can't name an existing entity, and a retry from any window writes the same entities and relations. The window looks up no address before publishing.

2. It stores `{ nonce, draft, windowId, tabId, expiresAt: now + 10 min, deliveries: 0, done: false }` in `chrome.storage.session`.
3. It opens:
   ```js
   chrome.windows.create({
     type: 'popup',
     width: 480,
     height: 720,
     url: `${GEO_WEB_ORIGIN}/lens/publish#n=${nonce}&x=${chrome.runtime.id}`,
   });
   ```
   and records the new window's id and its tab's id. The fragment is never sent to a server or put in a referrer. The page removes it from the address bar as soon as it reads it.

## Extension: answering the page

Listen with `chrome.runtime.onMessageExternal`. Answer with `{ type: 'error', v: 1, code }` and nothing else unless **all** of these hold:

- `sender.origin === GEO_WEB_ORIGIN`: an exact string comparison, not a prefix or pattern.
- `sender.tab?.id === record.tabId`, and `sender.frameId === 0`.
- The nonce is known, `Date.now() < expiresAt`, and `done` is false.

One exception: a `published` report is accepted up to 30 minutes after `expiresAt`, if the nonce isn't done and `id` equals the flag id derived from the draft's `draftKey`. A slow sign-in can outlast the 10 minutes, and the flag is already in the graph by then. The extension accepts `id` and `spaceId` as 32 hex digits or a dashed UUID, in any case.

Error codes the page understands: `expired`, `used`, `unknown`, `wrong-tab`. Any other code is shown as "refused".

| Page sends                                        | Extension does                                                                                                                                                          |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ type: 'hello', v: 1, nonce }`                  | If `deliveries < 3`: increment `deliveries` and reply `{ type: 'draft', v: 1, draft }`. Otherwise reply with error `used`.                                              |
| `{ type: 'published', v: 1, nonce, id, spaceId }` | Set `done`, close the window, and tell the panel the flag is published: `id` is the flag entity (derived from `draftKey`) and `spaceId` is the author's personal space. |
| `{ type: 'cancelled', v: 1, nonce }`              | Set `done`, close the window, and tell the panel it was cancelled.                                                                                                      |
| `{ type: 'failed', v: 1, nonce, reason }`         | Information only. The window stays open so the reader can retry. Don't set `done`.                                                                                      |

Redelivery is limited to the same tab: up to 3 deliveries per nonce within the expiry. This is so a sign-in that redirects the window (Google) can fetch the draft again after it comes back. No other tab or window ever gets the draft.

`chrome.windows.onRemoved(windowId)` without an earlier `published` or `cancelled` means **unknown**, not cancelled: the reader may have closed the window after the publish landed but before the report arrived. The extension resolves it by checking whether the flag entity exists, a read-only query by id (`entity(id: <flag id>) { id }` on the Geo API). The flag id is uuidv5 of `<draftKey>:flag` under the Lens entity namespace in `ids.ts`. A publish can land up to a few minutes late, so the extension can check again later before calling it cancelled.

The page retries `published` up to 3 times. It does not send `cancelled` on `pagehide`, because a sign-in redirect would fire it too.

## The draft (`draft.ts` parses it; anything that fails is refused)

```ts
{
  v: 1,
  draftKey: string,                     // 22 to 64 of [A-Za-z0-9_-]; at least 128 random bits
  label: 'Context' | 'Dispute',
  note: string,                         // 1 to 2,000 characters, not blank; becomes the comment's text
  page: { url: string, title: string }, // http(s) url ≤ 8,192; title ≤ 1,000
  anchor: StoredAnchor,                 // v1, exactly as src/anchoring/stored.ts describes it
  sources: string[],                    // ≤ 20 http(s) links, each ≤ 8,192
  claim: { entityId: string, spaceId: string, name: string } | null,  // 32-hex ids; name ≤ 1,000
}
```

The anchor's `quote`, `prefix` and `suffix` texts are the page's exact words, and they are shown and published as sent:

- NFC, with invisible format characters dropped.
- Each run of whitespace is one space, and a block edge is `"\n"`.
- U+FDD0 to U+FDD2 and U+2029 become U+FFFD.
- Dashes, curly quotes and ligatures are kept.
- Raised (sup/sub) spans index this text.

The extension folds the text only when it matches the anchor on a page. The window never folds it.

Source links are normalised as Geo's Sources "+" does it (tracking parameters and anchors dropped), and duplicates after that are dropped. The window shows the links as they will be published. The page address is shown and published exactly as sent, so it must already be in its canonical form (GEO-3902). The window reads the claim from the graph by id and shows the graph's name. It refuses a claim the graph doesn't have, one that isn't in the space the draft names, or one it couldn't check.

## Manifest

```json
"externally_connectable": {
  "matches": ["https://www.geobrowser.io/*"]
}
```

The dev build adds its own Geo web origins, for example `http://localhost:3000/*`, and only the dev build. Pin the dev build's id with the manifest `key` field, so it stays the same across machines. The store id and the dev id both go in Geo web's `NEXT_PUBLIC_GEO_LENS_EXTENSION_IDS`, and the page talks to no other extension.

Declaring `externally_connectable` also stops other extensions from connecting unless `ids` lists them. That is what we want here.
