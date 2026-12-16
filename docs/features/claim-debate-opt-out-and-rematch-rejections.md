# Claim debate opt-out and rematch rejections

Ticket: [GEO-4007](https://linear.app/geobrowser/issue/GEO-4007). Backend: [geo-chat#409](https://github.com/geobrowser/geo-chat/pull/409). Web: [geogenesis#3311](https://github.com/geobrowser/geogenesis/pull/3311).

Backend reference: geo-chat `README.md` (route table) and `crates/api/src/db_debates.rs` (`restore_rematch_claim`, `enable_debate_readiness`, `dismiss_debate_request_as`).

## What it does and why

Debaters can now take back a "no" they said by mistake. Before this, both kinds of "no" below were permanent from the user's side.

- **Undo after "Dismiss forever".** "Dismiss forever" on an incoming debate request turns off the viewer's debates on that claim. A toast now says "You turned off debates on this claim." with **Undo** for 10 seconds. Undo turns debates on the claim back on and confirms with "You turned debates back on for this claim."
- **"Turn back on" later.** While debates on a claim are off, the lobby claim card and the claim page say "You turned off debates on this claim." with a **Turn back on** button. Before, the card only showed a generic "can't request right now". Turning back on puts the viewer back in the pool for that claim with the side they already picked.
- **"Make available" in the rematch picker.** After a lobby challenge, a claim the pair rejected is marked "Recently rejected" for the rest of the session. It now reads "Recently rejected · Make available", and **either** person can press it. Afterwards both can request the claim again.
- **Unchanged.** Other reasons a claim can't be requested (no side picked, vote withdrawn, cooldown, away) look and work as before.

## How it works

```
Viewer (web)                              geo-chat
------------                              --------
"Dismiss forever" on a request ---------> POST /debate-requests/{id}/dismiss {remove_intent: true}
                                          readiness: is_ready=false, disabled_reason='user_disabled'
                                          (position kept)
Undo toast / "Turn back on"    ---------> POST /spaces/{space_id}/claims/{claim_id}/debate-queue
                                          readiness: is_ready=true, disabled_reason=NULL
                                          -> claims/activity changes broadcast

Rematch picker "Make available" -------> DELETE /debate-rematches/{session_id}/claim-rejections/{claim_id}
                                          delete debate_rematch_claim_rejections row
                                          -> debate.rematch_changed to both participants
```

- **Path 1 reuses an existing switch.** geo-chat already had `POST …/debate-queue` (`enable_debate_readiness`), and already served `readiness_disabled_reason: "user_disabled"` on every readiness read. Nothing called the endpoint from the web until now. Only the web changed for this path.
- **Turning back on restores "Not now", not the request.** The dismissed request stays passed (it has moved to the next candidate or run out). The person who sent it still can't re-request the viewer on that claim, the same end state as "Not now". Everyone else can request the viewer again.
- **The readiness backfill must keep skipping `user_disabled`.** `backfill-readiness-for-held-position.ts` repairs held positions that geo-chat hasn't marked ready. A `user_disabled` row is a deliberate choice, so the backfill leaves it alone. Otherwise it would silently undo the dismiss.
- **The toast outlives the popup.** The dismiss removes the request from the list, often before its response arrives, so the popup or card that pressed it unmounts. `useDismissDebateRequest` sets the toast from its mutation-level `onSuccess`, and the toast is drawn by the app-level `<Toast/>`. Each toast is keyed by request id, so a second dismiss gets its own Undo.
- **The notice shows only for the side geo-chat turned off.** If the viewer has since voted a different side, the notice stays hidden until the new vote reaches geo-chat and clears the reason. Lobby guests never see it.
- **Rematch "Recently rejected" reads the session first.** Once the session has loaded, the web takes `session.recently_rejected_claim_ids` as the answer, not the row's own `recently_rejected` flag. The session is what `debate.rematch_changed` refreshes, so a claim batch fetched before a restore can't keep the label up.

## Contracts

### geo-chat routes

**`POST /spaces/{space_id}/claims/{claim_id}/debate-queue`** (existing, unchanged)

- No body. `space_id` is geo-chat's space for the claim (the readiness row's `space_id`), not the page's space.
- `200` `{ claim: DebateClaim, match: null }` with `claim.viewer_debate_ready = true` and `readiness_disabled_reason = null`. It re-readies the viewer on the side the graph resolves for them.
- Errors: `401`; `404 user_not_found` or space not found; `409 claim_response_required` when the graph doesn't resolve a position for the viewer; `503 claim_lookup_failed`. The web shows the server message.

**`DELETE /debate-rematches/{session_id}/claim-rejections/{claim_id}`** (new, geo-chat#409)

- Auth: signed in, and either participant of the session.
- Effect: in one transaction, locks the session row (as request creation does), checks the session is `browsing`, and deletes the `debate_rematch_claim_rejections` rows for the session whose claim id matches `claim_id` normalized (dashless, lowercase). Rejections keep the spelling the request used, so the match is normalized.
- Emits `debate.rematch_changed` only when a row was deleted. Nothing to restore still answers `200`.
- `200` `DebateRematchSession`, the same shape as `GET /debate-rematches/{session_id}`. `recently_rejected_claim_ids` no longer has the claim.
- Errors: `401 authentication_required`; `400` bad `session_id`; `400 invalid_claim_id` (blank); `404 rematch_not_found`; `403 rematch_forbidden`; `400 rematch_not_browsing` (ended, deciding, or a request pending).
- Handler: `crates/api/src/routes/debates.rs` `restore_rematch_claim`. Route: `crates/api/src/lib.rs`, beside `/debate-rematches/{session_id}/claims`.

### Data

- `debate_claim_readiness.disabled_reason = 'user_disabled'` is set by "Dismiss forever" (`dismiss_debate_request_as` with `remove_intent: true`) and cleared by `POST …/debate-queue`. `position` is kept throughout.
- `debate_rematch_claim_rejections (session_id, claim_entity_id)` is written by `reject_rematch_request` and now deleted by the new route. It is read by the create-request guard (`rematch_claim_unavailable`), the session's `recently_rejected_claim_ids` and the picker rows' `recently_rejected`.
- No migrations.

### Events

`debate.rematch_changed` (existing) is also sent on a restore, to both participants. The web's debate gateway refetches the session and its claim batches on it.

### Web (`apps/web`)

| Piece | Where |
|---|---|
| `useEnableClaimDebates` (wraps `joinDebateQueue`), copy constants | `core/debates/use-enable-claim-debates.ts` |
| Undo toast `ClaimDebatesOffToast` and notice `ClaimDebatesOffNotice` | `core/debates/claim-debates-off.tsx` |
| Toast after "Dismiss forever" | `core/debates/matchmaking/hooks.ts` (`useDismissDebateRequest`) |
| Notice on the lobby claim card; tooltip copy for `user_disabled` | `core/debates/lobbies/lobby-room-claims-list.tsx`, `lobby-room-claims-hooks.ts` |
| Notice on the claim page | `core/claims/browse/claim-page-view.tsx` |
| `restoreRematchClaim`, `useRestoreRematchClaim` | `core/debates/api.ts`, `core/debates/hooks.ts` |
| "Make available", `isRematchClaimRejected` (session first) | `core/debates/rematch-request-control.tsx`, `rematch-claim-end-slot.tsx`, `app/space/[id]/(space)/debates/rematches/[sessionId]/rematch-page-client.tsx` |

There is no feature flag on either side. Rollout is controlled by merge order.

## Affected areas and how to check each

| Area | What changes | Risk | How to check |
|---|---|---|---|
| geo-chat rematch API | New DELETE route | Low; additive, only removes rejection rows | geo-chat test `either_participant_can_restore_a_rejected_rematch_claim`, route test `rematch_claim_restore_route_is_registered_and_auth_gated`; on testnet an unauthenticated DELETE answers 401 |
| `debate.rematch_changed` | Also sent on restore | Low; same payload and recipients. No consumer outside the web | `git grep rematch_changed` in debates-react-native and geo-notifications: no hits |
| "Dismiss forever" (incoming request popup, Requests tab card) | Persistent Undo toast for 10 s; replaces any toast on screen | Low | `claim-debates-off.test.tsx`, `incoming-request-popup` tests; preview: dismiss forever, press Undo, then request from a third account |
| Readiness (`POST …/debate-queue`) | Now called by the web | Low. `409 claim_response_required` if the graph no longer resolves the viewer's side; the web shows the message | Preview: after Undo or "Turn back on", the claim's request control returns with the old side |
| Lobby claim card and claim page | Notice and "Turn back on" for `user_disabled` | Low; other reasons keep their copy | `lobby-room-claims*.test.tsx`, `claim-page-view.test.tsx`; preview: reload after a dismiss forever and check both surfaces |
| Rematch picker (panel and page) | "Make available"; session-first "Recently rejected" | Low | `rematch-claim-end-slot.test.tsx`, `rematch-page-client.test.tsx`; preview: two accounts in a lobby challenge, reject, then either presses Make available and the other's label clears without reload |
| Readiness backfill | Comment only; still skips `user_disabled` | None | Code read |
| Analytics | New `action_completed` `action_kind` values and click labels | None; values are free-form and no warehouse SQL filters on them or reads the readiness or rejection tables | `git grep` in analytics for `user_disabled`, `disabled_reason`, `debate_rematch_claim_rejections`: no hits |
| debates-react-native, geo-notifications | None | none | `git grep` for `debate-queue`, `claim-rejections`, `user_disabled`, `rematch_changed`: no hits |

## Merge order

1. **geo-chat#409**. Merged 10 Dec 2026 (837d7420) and pinned on testnet.
2. **geogenesis#3311**, after #409 is live on testnet.

## Mixed versions

- **Old web, new geo-chat**: unaffected; nothing calls the new route.
- **New web, old geo-chat**: Undo and "Turn back on" work (the endpoint already existed). "Make available" fails (the route doesn't exist), shows the error, and the claim stays rejected.

## Rollback

- **geogenesis#3311**: revert the web. The toast, notice and button go away. Viewers who turned debates off can't turn them back on again, as before.
- **geo-chat#409**: revert the code; no data to clean up. Restores already made stay made (the rejection rows are gone), which only means a pair may request a claim they had rejected. Revert the web with it, or "Make available" shows a server error.

## Analytics

- `action_completed` gets two `action_kind` values: `turn_on_claim_debates` (Undo or "Turn back on") and `restore_rematch_claim` ("Make available"). Both target the claim. No new event names, so no registry change.
- Click labels: `Undo dismiss forever` and `Turn claim debates back on` (intent `manage_debate_request`), `Make claim available` (rematch surface).

## Known limits

- The original requester still can't re-request the viewer on that claim after a turn back on. This is the existing "Not now" rule, scoped to that requester and claim.
- The dismissed request itself doesn't come back.
- geo-chat compares rejected claim ids byte for byte in the create-request guard and the picker join, so a respelled id can skip a rejection. This was there before GEO-4007 and is tracked in [GEO-4015](https://linear.app/geobrowser/issue/GEO-4015).

## Changes

- **10 Dec 2026**, [GEO-4007](https://linear.app/geobrowser/issue/GEO-4007): Undo after "Dismiss forever", the "You turned off debates on this claim." notice with "Turn back on" on lobby cards and the claim page, and "Make available" for rejected claims in the rematch picker. Backend [geo-chat#409](https://github.com/geobrowser/geo-chat/pull/409) (new `DELETE /debate-rematches/{session_id}/claim-rejections/{claim_id}`). Web [geogenesis#3311](https://github.com/geobrowser/geogenesis/pull/3311).
