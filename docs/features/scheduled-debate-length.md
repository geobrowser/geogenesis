# Scheduled debate length

Ticket: [GEO-4008](https://linear.app/geobrowser/issue/GEO-4008). Emails: [geo-notifications#85](https://github.com/geobrowser/geo-notifications/pull/85). Backend: [geo-chat#411](https://github.com/geobrowser/geo-chat/pull/411). Web: [geogenesis#3313](https://github.com/geobrowser/geogenesis/pull/3313).

## What it does and why

Debaters can now book each other for an hour, not just 30 minutes. Before this, only admins could book an hour (New match, GEO-3544); a debater inviting another debater always asked for a half-hour.

- **Pick a length.** When one debater invites another, a **Length** switch offers **30 min** (the default) or **1 hour**. With 1 hour picked, the week offers only start times where the other person is free for the whole hour. If the time already picked has no free hour after it, the pick is cleared and the week says "That time doesn't have a free hour. Pick another time." Switching back to 30 min brings the pick back.
- **The length is named.** The footer and the "request sent" message say it ("Requested … for 1 hour. … has to accept before the room is booked.").
- **Rescheduling keeps the booked length.** The switch only appears on a new request. A move fits the debate's own length, so an hour stays an hour.
- **Emails say the length when it isn't 30 minutes.** Invite, invite reminder, late booking confirmation and rescheduled emails get a "Length: 1 hour" line. 30-minute emails are unchanged.
- **Already whole-span.** The calendar event and the "outside your availability" check already used the full booked time, so they cover the hour with no change.

## How it works

```
Inviter (web)                       geo-chat                                 geo-notifications
-------------                       --------                                 -----------------
Length 30 min | 1 hour
week fits the whole span
Send  ----------------------------> POST /me/scheduled-debates
                                    { opponent_user_id,
                                      scheduled_start_at, scheduled_end_at }
                                    stores the span, calendar DTEND = end
                                    email ---------------------------------> POST /debate-emails
                                                                               { kind: "invite", …,
                                                                                 durationMinutes: 60 }
                                                                             "Length: 1 hour" when != 30
```

- **No new API between web and geo-chat.** The web already sent a start and an end (`slotPayload` in `apps/web/core/debates/rooms/scheduling-hooks.ts`). geo-chat's peer routes accept any span where the start is before the end and not in the past. An hour is simply a longer span.
- **geo-chat derives the length from the stored span** (end minus start, whole minutes) and sends it to geo-notifications. A span outside 1 to 1440 minutes is left out, not clamped, so a bad span never shows a wrong length.
- **geo-notifications renders the line only when it isn't 30.** Absent, `null` or 30 render byte-identical emails to before.

## Contracts

### geo-chat routes (unchanged)

- `POST /me/scheduled-debates` with `{ opponent_user_id, scheduled_start_at, scheduled_end_at }` creates a request.
- `POST /scheduled-debates/{request_id}/reschedule` with `{ scheduled_start_at, scheduled_end_at, note? }` moves one.

The length is `scheduled_end_at - scheduled_start_at`. There is no maximum on these routes, apart from `MAX_CHECKED_SPAN` (1 day, `crates/api/src/db_debates.rs`), which only affects the outside-availability flag.

### geo-chat → geo-notifications: `POST /debate-emails`

New optional field `durationMinutes` (integer, 1 to 1440) on four kinds:

| Kind                                        | Sent from (geo-chat)                                        | Length source                                                  |
| ------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------- |
| `invite` (peer and admin, to both debaters) | `crates/api/src/db_debates.rs`                              | the new request's span                                         |
| `invite_reminder`                           | `crates/api/src/db_debates.rs` (only for the reminder kind) | the unanswered invite's start and end (`db_scheduling.rs`)     |
| `booked_late`                               | `crates/api/src/db_debates.rs`                              | `scheduled_start_at` / `scheduled_end_at` (`db_scheduling.rs`) |
| `rescheduled`                               | `crates/api/src/db_debates.rs`                              | the span after the move                                        |

The helper is `debate_emails::duration_minutes` in `crates/api/src/debate_emails.rs`; the field uses `skip_serializing_if`, so every other email's payload is unchanged. Heads-up and expired emails deliberately don't carry it.

In geo-notifications (`src/routes/debate-emails.ts`, `durationMinutesFor`): a value that is out of range, not an integer, or on another kind is **ignored** (200, stored as `null`), never refused, so a bad length can't cost anyone their invite. The value is kept on the stored email (`src/delivery/debate-notification.ts`), so retries render it too.

### Email copy (`src/delivery/debate-copy.ts` in geo-notifications)

- A separate line under the time: "Length: 1 hour". In HTML it sits inside the time's paragraph after a `<br>`.
- Formats: "1 hour", "N hours" for whole hours, "N minutes" otherwise ("1 minute").
- Shown only when the length is not 30. Subjects, preheaders and in-app notifications are unchanged.

### Analytics (web)

- `debate_scheduled_request_sent` gains `duration_minutes`: 30 or 60 on a request, the booked length on a reschedule (`mode: 'reschedule'`). Set in `apps/web/core/availability/schedule-analytics.ts`.
- `action_completed` for `start_debate` from the scheduling flow gains `duration_minutes`, the length asked for. It is allowlisted in `CANONICAL_OUTCOME_FIELDS` (`apps/web/core/analytics-operations.ts`).
- Both come from the mutation's own `minutes` variable, not read back from the response. To make that possible, `useObservedMutation`'s `outcomeOf` now receives `(data, variables)`; the extra argument is ignored by every other caller.
- No new event names, so no analytics registry change (the registry lists only required properties for these events).

### Web (`apps/web`)

| Piece                                                                                                                       | Where                                                                               |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `ScheduledDebateMinutes = 30 \| 60`; `AdminMatchMinutes` is now an alias of it                                              | `core/debates/rooms/scheduling-hooks.ts`, `core/debates/matchmaking/admin-hooks.ts` |
| Length switch (`LengthChoice`), `lengthLabel`, footer and toast length, no-free-hour hint                                   | `partials/availability/peer-availability.tsx`                                       |
| Length state (reset to 30 on close), reschedule keeps `debateMinutes(active)`, no length named until the moved debate loads | `partials/availability/peer-availability-booking-modal.tsx`                         |
| Fitting a week to the length                                                                                                | `fitLength` in `core/availability/peer-schedule.ts` (existing)                      |

There is no feature flag. The switch is live once geogenesis#3313 merges.

## Affected areas and how to check each

| Area                       | What changes                                                               | Risk                                                                                                                      | How to check                                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invite modal               | Length switch on new requests; hour-fit week; footer/toast name the length | Changing the length while a request is sending used to drop its confirmation and allow a second send (fixed before merge) | `peer-availability-booking-modal.test.tsx` "leaves a request that is sending alone when the length changes"; preview: invite at 1 hour, the other debater sees an hour-long request |
| Reschedule                 | Keeps the booked length; no length named until loaded                      | Moving an hour onto a half-free hour                                                                                      | `peer-availability.test.tsx`; preview: reschedule a 1-hour debate, only whole free hours are offered                                                                                |
| Admin New match            | `AdminMatchMinutes` is an alias of the same `30 \| 60`                     | none                                                                                                                      | Typecheck; `admin-new-match-dialog` tests                                                                                                                                           |
| `useObservedMutation`      | `outcomeOf(data, variables)`                                               | Other callers                                                                                                             | Additive argument; typecheck                                                                                                                                                        |
| geo-chat emails            | `durationMinutes` on four kinds                                            | Other emails changing                                                                                                     | geo-chat test `the_scheduling_emails_carry_the_booked_length` (60 and 30 per kind)                                                                                                  |
| geo-notifications          | "Length:" line for non-30 lengths                                          | 30-minute or other emails changing; queued emails from before the deploy                                                  | Sample renders byte-identical for 30/absent; `test/debate-length.test.ts`; stored value defaults to `null`                                                                          |
| Warehouse (analytics repo) | none                                                                       | A 30-minute assumption                                                                                                    | No scheduled-debate SQL assumes a length; `scheduled_end_at` is already exported (migration 113)                                                                                    |
| debates-react-native       | none                                                                       | none                                                                                                                      | No scheduled-debate code in the app                                                                                                                                                 |

## Merge order and rollback

Merged in this order: geo-notifications#85 → geo-chat#411 → geogenesis#3313. Any order is safe: geo-notifications ignores an absent field, older geo-notifications ignores the new one, and a 60-minute request books correctly even before the emails name the length. No database migrations in any repo.

Rollback: each PR reverts on its own. Reverting the web removes the switch (new invites go back to 30 minutes; hour bookings already made stay valid, as admin hour matches already were). Reverting geo-chat or geo-notifications only removes the email line.

## Known gaps

- [GEO-4016](https://linear.app/geobrowser/issue/GEO-4016): a reschedule never recomputes the "outside availability" flag (only creating a request does). Pre-existing.
- [GEO-4017](https://linear.app/geobrowser/issue/GEO-4017): a reschedule can't change the length; it keeps the booked one.
- The legacy email templates (used while `EMAIL_RESTYLE_ENABLED` is off) don't show the length for invite and rescheduled emails. Reminder and late booking emails have no legacy design and always show it.

## Changes

- **10 Dec 2026**, [GEO-4008](https://linear.app/geobrowser/issue/GEO-4008): debaters can invite each other for 30 minutes or 1 hour; emails name non-30-minute lengths; `duration_minutes` on `debate_scheduled_request_sent` and `start_debate` `action_completed`. [geo-notifications#85](https://github.com/geobrowser/geo-notifications/pull/85), [geo-chat#411](https://github.com/geobrowser/geo-chat/pull/411), [geogenesis#3313](https://github.com/geobrowser/geogenesis/pull/3313).
