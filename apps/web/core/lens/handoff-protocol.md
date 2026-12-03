# Geo Lens publish handoff, v1

How the Geo Lens extension hands a flag draft to the Geo web publish window (`/lens/publish`) and learns how it ended. The web side is `handoff.ts` and `draft.ts` in this folder. The extension side is still to be built.

The draft never goes in a URL, a referrer, or the page's DOM before the reader sees it in the window. The extension never holds Geo keys or the Geo session.

## Extension: opening the window

1. When the reader presses Publish, the background mints:
   - `nonce`: 32 random bytes, base64url without padding (43 characters).
   - Every entity id the flag needs: `flagId`, `page.entityId`, and one `entityId` per source link. Each is 32 lowercase hex characters, like a Geo id from `IdUtils.generate()`. The window never mints ids, so a retry from any window rewrites the same entities.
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

Error codes the page understands: `expired`, `used`, `unknown`, `wrong-tab`. Any other code is shown as "refused".

| Page sends                                        | Extension does                                                                                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ type: 'hello', v: 1, nonce }`                  | If `deliveries < 3`: increment `deliveries` and reply `{ type: 'draft', v: 1, draft }`. Otherwise reply with error `used`.                                                      |
| `{ type: 'published', v: 1, nonce, id, spaceId }` | Check that `id === draft.flagId`. Set `done`, close the window, and tell the panel the flag is published: `id` is the flag entity and `spaceId` is the author's personal space. |
| `{ type: 'cancelled', v: 1, nonce }`              | Set `done`, close the window, and tell the panel it was cancelled.                                                                                                              |
| `{ type: 'failed', v: 1, nonce, reason }`         | Information only. The window stays open so the reader can retry. Don't set `done`.                                                                                              |

Redelivery is limited to the same tab: up to 3 deliveries per nonce within the expiry. This is so a sign-in that redirects the window (Google) can fetch the draft again after it comes back. No other tab or window ever gets the draft.

`chrome.windows.onRemoved(windowId)` without an earlier `published` means **cancelled**. It is the authoritative close signal. The page does not send `cancelled` on `pagehide`, because a sign-in redirect would fire it too.

## The draft (`draft.ts` parses it; anything that fails is refused)

```ts
{
  v: 1,
  flagId: string,                       // 32 lowercase hex
  label: 'Context' | 'Dispute',
  note: string,                         // 1 to 2,000 characters, not blank; becomes the comment's text
  page: { url: string, title: string, entityId: string },  // http(s) url ≤ 8,192; title ≤ 1,000
  anchor: StoredAnchor,                 // v1, exactly as src/anchoring/stored.ts describes it
  sources: { url: string, entityId: string }[],            // ≤ 20, http(s) url ≤ 8,192
  claim: { entityId: string, spaceId: string, name: string } | null,  // name ≤ 1,000
}
```

All the minted ids must be different from each other and from the claim's id. The page address is shown and published exactly as sent, so it must already be in its canonical form (GEO-3902).

## Manifest

```json
"externally_connectable": {
  "matches": ["https://www.geobrowser.io/*"]
}
```

The dev build adds its own Geo web origins, for example `http://localhost:3000/*`, and only the dev build. Pin the dev build's id with the manifest `key` field, so it stays the same across machines. The store id and the dev id both go in Geo web's `NEXT_PUBLIC_GEO_LENS_EXTENSION_IDS`, and the page talks to no other extension.

Declaring `externally_connectable` also stops other extensions from connecting unless `ids` lists them. That is what we want here.
