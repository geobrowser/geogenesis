# Lobby host highlights

Ticket: [GEO-3995](https://linear.app/geobrowser/issue/GEO-3995). Backend: [geo-chat#408](https://github.com/geobrowser/geo-chat/pull/408) (stacked on [geo-chat#404](https://github.com/geobrowser/geo-chat/pull/404)). Web: [geogenesis#3306](https://github.com/geobrowser/geogenesis/pull/3306).

Backend reference: `docs/debate-lobby-design.md` in geo-chat ("Highlights and room votes").

## What it does and why

Lobby hosts and co-hosts can bring any claim into their lobby, not only claims on today's agenda. This lets them follow what the people who showed up want to debate.

- **Search all claims.** In the lobby's Explore tab, hosts and co-hosts get an **Agenda / All claims** scope. It defaults to **Agenda**. Members and guests never see it and keep seeing agenda claims only.
- **Highlight any claim.** "Highlight at the top for everyone" is on every card. The claim becomes a highlight that everyone in the lobby sees in **Highlighted** and above Explore (collapsed after 5, with "Show all N").
- **No visible limit.** The old limit of 10 highlights is gone. A hidden safety cap of 50 remains.
- **Hosts set the order.** New highlights go to the top. Hosts drag them by a grip ("Reorder") on desktop and phone, and everyone sees the new order live.
- **The pair takes the highlights with them.** When two people step out of a lobby to debate, the debate room picker and the debate-again picker show a **From the lobby** tab with the lobby's highlights, in host order, until the lobby ends. It comes first in the strip and is the landing tab whenever it has a claim the pair can debate.
- **Unchanged for everyone else.** Debates that didn't come from a lobby still see only agenda claims. Claim lists a host adds with "+" stay agenda-only.

Before this, a host could highlight at most 10 claims, only agenda claims that already had a geo-chat claim row, and the list was always newest first. The picker had no way to know which lobby a pair came from, so the hosts' picks were lost when people left the room.

## How it works

```
Host (web)                         geo-chat                                   Everyone in the lobby
----------                         --------                                   ---------------------
Explore, scope "All claims"
"Highlight at the top"  ---------> PUT  .../highlights/{debate_claim_id}      (claim row exists)
                        ---------> POST .../highlights {space_id,              (no row yet: reads the
                                        claim_entity_id, after?}                graph as the host,
                                                                                writes the row)
drag a highlight        ---------> PUT  .../highlights/{id} {after}
                                   room lock: cap, place, renumber  ---------> debate.lobby_highlights_changed
                                                                                (whole ordered list)

Pair in the picker                 GET /debate-rematches/{id}  -> session.lobby_id (resolved at read time)
                                   GET /debate-lobbies/{lobby_id}/guest-view (public, polled every 5 s)
                                   -> "From the lobby" tab, plus highlights admitted on the other tabs
```

- **Order is stored in geo-chat.** Each highlight row has a `position`. Moves are anchored ("put this right after that highlight"), not absolute indexes, so a move still lands where it was dropped when another host adds or removes a highlight during the drag. geo-chat renumbers under the room lock.
- **The web shows a move at once.** A pending-move overlay holds the dropped order until geo-chat's answer or broadcast catches up. On failure the list goes back to the server's order.
- **The lobby id is resolved when the session is read.** Nothing new is stored on rematch sessions or debates. A lobby challenge's session reads its own `lobby_room_id`. A debate-again session walks back through the streak of debate-again debates until one names a lobby (at most 64 hops). Debates created from debate-again sessions keep `debates.lobby_room_id` NULL, so history, warehouse data and "lobby debate" counts are unchanged.
- **The picker reads the public guest view.** That works for either person in the pair, stepped out or not. It stops polling once the lobby has closed (`highlights: null`) or is gone (404).
- **Agenda filtering moved.** Highlights and the room vote are no longer agenda-filtered. The picker's other tabs (Matches, Their/My positions, Explore) keep their agenda filter plus the lobby's highlights, through `withAdmittedClaims`. "+" claim lists stay filtered.

## Contracts

### geo-chat routes

All highlight writes are host-only: host or co-host by role, or the acting host, inside the room and not stepped out. They share the moderation rate limit (60 per minute per host). Every write checks, in this order: `404 lobby_not_found`, `409 lobby_closed`, `403 lobby_host_required`, `409 lobby_not_present`. Every write answers the whole `LobbyHighlights` state and broadcasts only when something changed. Error bodies are the usual `{ error: { code, message, details? } }`.

Route handlers: `crates/api/src/routes/debates.rs`. Storage and placement: `crates/api/src/db_lobbies/highlights.rs`. Types: `crates/debates/src/lobbies.rs`.

**`PUT /debate-lobbies/{lobby_id}/highlights/{debate_claim_id}`** (existing; body now optional)

| Body | Meaning |
|---|---|
| none, empty, or `{}` | As before: a new highlight goes to the top; an existing one stays put (no broadcast) |
| `{ "after": null }` | Add at the top, or move to the top |
| `{ "after": "<debate_claim_id>" }` | Add or move to right after that highlight. Placing a claim where it already is, or after itself, is a no-op |

Errors beyond the common ones:
- `409 lobby_highlight_anchor_not_found`: the `after` highlight was removed by another host. The web restores the server's order.
- `400 invalid_highlight_anchor`: `after` is not a UUID string or null.
- `400 invalid_request_body`: any other body. (Before #408 an unexpected body was ignored.)
- Adds only: `409 lobby_highlight_limit` with `details: { "limit": 50 }` (a move is never refused by the cap), `404 debate_claim_not_found`, `409 debate_claim_unavailable`, `400 claim_not_supported` (topics).

The web sends the row id (`highlight.claim.id`) for both the path and the anchor. A drop at the top sends `{ "after": null }`; otherwise the id of the row now directly above it.

**`POST /debate-lobbies/{lobby_id}/highlights`** (new): highlight by graph id.

```json
{ "space_id": "<32 hex>", "claim_entity_id": "<32 hex>", "after": "<debate_claim_id>" | null }
```

- Checks the host first, before any graph read. Then uses an existing `space_debate_claims` row with no graph read, or reads the claim from the graph as the host and writes the row the same way `list_debate_claims` does.
- Idempotent: a second POST returns the same `debate_claim_id` and changes nothing.
- Answers `200` with the `LobbyHighlights` fields flattened plus `debate_claim_id` (use it for moves, removal and votes).
- Errors beyond the common ones and PUT's add errors: `400 invalid_space_id`, `400 invalid_claim_entity_id`, `404 space_not_found`, graph refusals passed through (`404 claim_not_found`, `400 claim_not_in_space`, `400 claim_not_supported` (also for topics), `400 invalid_claim_snapshot`, `503 claim_lookup_failed`, the only retryable one), and `503 claim_response_resolution_not_configured`.

"Ask the room to vote" on a claim with no row: POST first, then `POST …/room-vote` with the returned `debate_claim_id`. A vote failure after the add leaves the claim highlighted.

**`DELETE /debate-lobbies/{lobby_id}/highlights/{debate_claim_id}`** (existing, unchanged): the highlights below close up and positions are renumbered. Ends a running vote on that claim.

**`POST /debate-lobbies/{lobby_id}/room-vote`** (existing, unchanged request): a claim not yet highlighted is added at the top; a highlighted one keeps its place. Same cap of 50.

**`GET /debate-lobbies/{lobby_id}/highlights`** and **`GET /debate-lobbies/{lobby_id}/guest-view`** (existing): now in host order with `position`. The guest view is public (no auth), ETag-cached, and answers `highlights: null` unless the lobby is open.

### `LobbyHighlights` shape

```jsonc
{
  "lobby_id": "…",
  "as_of": "2026-12-09T12:00:03.120456Z" | null,   // replace a copy only with a later one
  "highlights": [                                   // host order, top first; at most 50
    {
      "claim": { "id": "<debate_claim_id>", "space_id": "…", "claim_entity_id": "…",
                 "claim": "…", "description": "…" | null },
      "highlighted_by": { … } | null,
      "highlighted_at": "…",
      "position": 0                                 // new; equals the array index
    }
  ],
  "room_vote": null | { … }
}
```

The array is already in host order. Don't sort it. `position` is informational.

### Broadcast

`debate.lobby_highlights_changed` keeps its envelope: payload `{ lobby_highlights: LobbyHighlights }`, sent to everyone on the roster after every change (add, move, remove, vote start and end) and on the 2 s tally tick while a vote's tally moves. Each highlight now carries `position` (serde default 0, so events from older pods still parse). At 50 long highlights plus a running vote, the event measured 53 KB and the guest view 55 KB, under the ~100 KB bar at which `description` would be dropped.

### Rematch session

`DebateRematchSession` (`GET /debate-rematches/{id}` and every answer that returns a session) gains `lobby_id: <uuid> | null`, the same for both people in the pair:
- Lobby challenge session: the lobby the challenge was sent in.
- Debate-again session: the lobby the streak started in, resolved in `fetch_rematch_session` (`crates/api/src/db_debates.rs`) by a bounded recursive walk over `debates.origin_id` while `origin = 'debate_again'` (migration 0149's meaning), at most 64 hops. Past the cap, no lobby.
- `null` for profile challenges, scheduled debates and debates not from a lobby.

### Data

`migrations/0184_debate_lobby_highlight_position.sql` (class `online` in `migrations/deployment-policy.toml`) adds `debate_lobby_highlights.position int NOT NULL DEFAULT 0` and backfills open lobbies' rows newest first, with `lock_timeout 5s`. It follows #404's 0183. Reads break ties by `highlighted_at DESC`.

### Config

`FEATURED_TOPIC_CLAIMS=on` still parses and now means the same as `stamp` (see `docs/featured-topic-claims.md` in geo-chat). The Featured highlight cap that #404 added is removed, along with `crates/api/src/debate_agendas.rs`.

### Web (`apps/web`)

| Piece | Where |
|---|---|
| API calls: `setDebateLobbyHighlight` with optional `{ after }`, POST by graph id, `DebateRematchSession.lobby_id?`, `DebateLobbyHighlight.position?` | `core/debates/api.ts` |
| Scope toggle and highlight action on every Explore card | `core/debates/lobbies/lobby-explore-claims.tsx` |
| Highlighted list, collapse past 5, room sides for off-agenda highlights | `core/debates/lobbies/lobby-highlights.tsx`, `lobby-card-room-rows.ts` |
| Drag to reorder (dnd-kit, loaded on demand for a host with 2+ highlights), grip, pending-move overlay | `lobby-highlights-sortable.tsx`, `lobby-highlight-grip.tsx`, `lobby-highlights-state.ts`, `lobby-highlights-hooks.ts` |
| `AGENDA_ONLY_LOBBY_CLAIM_LISTS` (renamed from `AGENDA_ONLY_LOBBY_HOST_LISTS`; now covers only "+" lists) | `core/debates/todays-claims/agenda-only-picker.ts`, used in `core/debates/lobbies/lobby-agenda-claims.ts` |
| `withAdmittedClaims` / `useWithAdmittedClaims`: an agenda filter plus extra claim ids; `key` = base key + sorted ids | `core/debates/todays-claims/agenda-claim-filter.tsx` |
| "From the lobby" tab, landing order, lobby id fallback (`session.lobby_id`, else `sourceDebate.lobby_id` when the field is absent; explicit `null` means no lobby) | `app/space/[id]/(space)/debates/rematches/[sessionId]/rematch-page-client.tsx` |
| `useLastSettledState`: like `useLastSettled`, plus whether anything has settled yet. The tab uses it to decide its state once per session, so a host's later change only refreshes the list | `core/hooks/use-last-settled.ts` |
| `useDebateLobbyGuestView` `poll: 'while-open'` (5 s; stops on `highlights: null` or 404) | `core/debates/lobbies/lobby-guest-hooks.ts` |
| `HubCardLayoutContext`, `HubFilterOption.analyticsLabel`, `ClaimsTab` notice arguments (additive; defaults keep old behavior) | `core/debates/matchmaking/` |

There is no runtime feature flag on either side. Rollout is controlled by merge order.

## Affected areas and how to check each

| Area | What changes | Risk | How to check |
|---|---|---|---|
| `debate_lobby_highlights` table | New `position` column, migration 0184 | Brief ACCESS EXCLUSIVE lock on a small table; a lock wait fails the migrate Job while old pods keep serving | Migrate Job succeeds on testnet; `SELECT position FROM debate_lobby_highlights` on an open lobby |
| Highlight cap | 50, counts every highlight; moves never refused | Old web can't see off-agenda highlights that still count | geo-chat test `highlights_are_capped_and_need_a_live_claim` |
| Topic refusal on every add (PUT, room vote, POST) | `400 claim_not_supported` for topic rows | A deployed web that offers a topic gets a 400 with generic copy. Not traced whether today's lobby surfaces offer topics to hosts | Try highlighting a topic in a lobby; new web shows "This claim can’t be highlighted." |
| `PUT …/highlights/{id}` body | Optional `{ after }`; other bodies now 400 | Any other client sending a body would break. Only geogenesis calls it | `git grep debate-lobbies` in other repos; route parse tests `highlight_placement_tests` |
| `POST …/highlights` (new) | Any lobby host can show any claim from any space geo-chat knows to the room and its guests | Larger abuse surface (any signed-in user can open a lobby). Rate limited 60/min/host | Host check before graph read is tested (`hosts_highlight_any_claim_by_its_graph_id`) |
| `debate.lobby_highlights_changed` | `position` field; up to 50 items (~53 KB) | Bigger broadcasts to every roster member, also on each 2 s tally tick during a vote | Size test `the_state_at_the_safety_cap_stays_small`; old-event test `a_highlights_event_from_before_positions_still_reads` |
| `DebateRematchSession.lobby_id` | New field; recursive subquery when the session has no own lobby | One bounded walk (at most 64 primary-key lookups) per session read, including the activity read. Latency not measured on production data | Streak tests in geo-chat (`the_lobby_survives_a_streak_built_by_older_code`, `a_streak_with_no_lobby_or_past_the_cap_names_none`) |
| `debates.lobby_room_id` and warehouse | Unchanged | none | Nothing written by #408 |
| `FEATURED_TOPIC_CLAIMS` | `on` = `stamp` | A deployment set to `on` loses the Featured cap (by design) | Only `infra/k8s/base/configmap.yaml` sets it (`"off"`) |
| Web lobby highlights | No longer agenda-filtered; claims-tab mark counts all | Off-agenda highlights need extra by-id room reads (up to 50 ids) | Lobby tests (`lobby-highlights.test.tsx`, `lobby-explore-claims.test.tsx`, `lobby-card-room-rows.test.tsx`); preview: add an off-agenda claim, a second account sees it |
| Web drag | dnd-kit on demand, pending-move overlay | Real-browser drag not yet checked at merge time | Preview: two browsers, drag on desktop and on a phone viewport, the other sees it without reload |
| `AGENDA_ONLY_LOBBY_CLAIM_LISTS` | Rename; covers only "+" lists | GEO-3943 edits the same module and will rebase over the rename | `lobby-claim-list-tab.test.tsx`; preview: add a "+" list containing an off-agenda claim, it stays hidden |
| `withAdmittedClaims` in the picker | Picker tabs admit lobby highlights | Explore's list key includes the filter key, so a host adding or removing a highlight refetches the picker's Explore list (possible scroll or page reset) | `agenda-claim-filter.test.tsx`, `rematch-page-client.test.tsx`; preview: browse Explore in the picker while a host adds a highlight |
| `useDebateLobbyGuestView` `poll: 'while-open'` | New mode; boolean `poll` unchanged | One 5 s poll per lobby pair in the picker (12 requests/min against a 300/min per-IP limit) | `lobby-guest-hooks.test.tsx`; network tab on preview stops polling after the lobby ends |
| Picker "From the lobby" tab | New first tab and landing | Cards can move at the next poll when a host reorders (live order chosen on purpose) | `rematch-page-client.test.tsx` "From the lobby" cases; preview: step out of a lobby, then end the lobby and watch the tab disappear |
| debates-react-native, geo-notifications, gaia, analytics | None | none | `git grep` for `debate-lobbies`, `debate-rematches`, `lobby_id`, `guest-view`, `lobby_highlight`, `highlights_changed`: no hits |

## Merge order

1. **geo-chat#404** (GEO-3944, migration 0183, `FEATURED_TOPIC_CLAIMS=off`). Squash-merge. Testnet auto-deploys.
2. **geo-chat#408**. geo-chat squash-merges and doesn't delete merged branches, so #408 won't retarget itself. Rebase only #408's own commits onto main (`git rebase --onto origin/main <#404's head commit>`), retarget the PR to `main`, and check `ls migrations | tail` on main right before merging.
3. Wait for #408 live on testnet, QA **geogenesis#3306** on its preview, then merge it last.

## Mixed versions

- **Old web, new geo-chat** (between steps 2 and 3, or after a web-only revert): a PUT with no body works as before and `position` is ignored. Highlights stay agenda-filtered on the old web, so a host can't see or remove off-agenda highlights (only the new web makes them). A PUT or room vote on a topic row gets a 400 with generic copy.
- **New web, old geo-chat** (#3306 live before #408, or #408 reverted): the POST answers 404/405 and the web shows "Couldn't add this claim. Try again." (retrying never works). Drags are silently dropped and the overlay clears on the answer. Without `session.lobby_id` the picker falls back to the source debate's `lobby_id`, so only a debate-again straight after a lobby debate shows the tab. Lobbies with more than 10 highlights refuse adds; the web copy names no number.
- **Rolling deploy of #408**: old pods insert at position 0 and reads tie-break newest first, so new highlights still show on top. Old pods' deletes leave gaps, which anchored moves handle. Events without `position` parse.

## Rollback

- **geogenesis#3306** (two-way): revert the web. Highlights become agenda-filtered again. Off-agenda highlights already added stay in geo-chat, unseen and unremovable by hosts until the lobby closes, and count toward 50. The picker tab disappears. Nothing to clean up.
- **geo-chat#408** (code two-way, data one-way): revert the code but **keep migration 0184 and its `deployment-policy.toml` entry** (sqlx refuses unknown applied versions). Old code orders newest first (drag order lost), refuses adds past 10, restores #404's Featured cap under `on`, and drops `session.lobby_id`. Revert #3306 with it, or accept retry copy on every off-agenda add.
- **geo-chat#404 and #408 together or neither.** #408 deletes the code #404 added, so reverting #404 alone after #408 has merged conflicts. To turn off #404's behavior without a revert, set `FEATURED_TOPIC_CLAIMS=off` (ConfigMap and restart); after #408 that flag no longer touches lobbies.

## Analytics

- `feature_exposed` with `feature_id: 'debate-rematch-landing-tab'` sends `feature_version: 'geo-3995-v1'` for every session (it was `geo-3733-v1`), so the landing cohorts split by release date. `from_the_lobby_count` is added whenever the session has a `lobby_id`, including a lobby that has already closed (count 0) and every debate-again in a lobby streak; its presence is what marks a pair from a lobby. GEO-3943 plans to bump the same event to `geo-3915-v1`; it should keep sending `from_the_lobby_count`.
- GEO-3943 plans to set the same event to `geo-3915-v1`. Whichever ships second must choose which version wins, or keep both (for example `geo-3915-v1` plus a separate `from_the_lobby_count`).
- New list ids: `rematch_from_the_lobby` (the picker tab) and `lobby_explore_highlighted` (the highlights block above lobby Explore). A claim can be impressed twice on lobby Explore, once per list id, because Explore doesn't dedupe the highlights.
- New click labels: `Lobby claims scope all`, `Lobby claims scope agenda`, `Lobby reorder highlight`. Existing labels are unchanged (`analyticsLabel` is opt-in).
- No new `capture()` names, so no analytics registry change.

## Known limits

- The picker's Explore list refetches when a host adds or removes a highlight, because its key includes the admitted ids. A pair browsing Explore at that moment can lose their scroll position or page.
- Topics can't be highlighted. Every add path refuses them with `400 claim_not_supported`.
- The cap of 50 is hidden. The error copy names no number.
- Any host of any lobby can highlight any claim geo-chat knows. That was a deliberate product choice (9 Dec).

## Changes

- **9 to 10 Dec 2026**, [GEO-3995](https://linear.app/geobrowser/issue/GEO-3995): off-agenda, ordered lobby highlights up to 50, the host scope toggle, drag to reorder, and the picker's "From the lobby" tab. Backend [geo-chat#408](https://github.com/geobrowser/geo-chat/pull/408) (migration 0184, `DebateRematchSession.lobby_id`, POST highlight by graph id, anchored moves; backend reference in geo-chat's `docs/debate-lobby-design.md`). Web [geogenesis#3306](https://github.com/geobrowser/geogenesis/pull/3306).
