# Topic page shadow compare (GEO-3940)

Checks whether gaia's `topicClaims` gives the same Claims order as the Topic page, before debate
lists start reading gaia's order. It never changes what the page shows.

## Turning it on

It is a per-browser flag, off by default everywhere. Press Cmd+Shift+F (Ctrl+Shift+F on Windows
and Linux) and check **Topic claims: shadow compare**. To stop, uncheck it. Only browsers where
someone checked it run the compare.

## What it does

On a Topic page (not the space homepage, not the side panel), for a topic tagged Featured by the
space you are viewing:

1. It waits until the Claims list is drawn and its order has held still for 2 seconds, the tab is
   visible, and the browser is idle.
2. It skips the compare if you have unpublished edits on the topic or on one of the compared claims.
3. It asks gaia `topicClaims(topicId, spaceId, claimsLimit: 40)` and reads gaia's hourly Featured
   cache, `featuredTopicClaims(first: 1000, claimsLimit: 10)`, once per page load.
4. It compares the first 10 rows on screen (your own personal-space rows left out) with gaia's first
   10, by claim id and the claim's space, and records one event.

Each topic and space pair is compared once per tab session, and at most 5 pairs per tab session.
A read is given up after 15 seconds and is not tried again later (the API client's own quick retries
of a 5xx or 429 happen inside those 15 seconds).

## The event

`experimental.topic_claims_shadow`. `experimental.` events need no registry entry. The same fields
are printed to the console as `[topic-claims-shadow]`, which is the way to read it on Preview
(Preview sends almost no analytics).

| Field | Meaning |
|---|---|
| `outcome` | `match`, `mismatch`, `error` (+ `error_code`: the HTTP status, `bad_rows` when a row came back without its ids or position, `compare_failed` when the compare itself broke), `timeout` (over 15 s) or `unavailable` (the API has no `topicClaims`). Only `mismatch` is a difference. |
| `mismatch_class` | `vote_drift`: the page's own order step, run with gaia's vote counts, gives exactly gaia's top 10, so votes moved between the two reads. `order_bug`: anything else, including a claim in the agenda group on one side only. |
| `tie_at_diff` | The two rows at the first difference have the same count: points at the tie rule. |
| `page_order` | `votes`: the rows on screen are the vote order of the counts the page drew with. `best_fallback`: the counts weren't in when the list was drawn, so it kept Best order. `changed_after_draw`: the rows changed after the list was drawn. Count only `votes`. |
| `first_diff_position`, `page_at_diff`, `gaia_at_diff`, `out_of_place` | Where it first differs (1-based), the rows there (`id@space votes=N`, gaia's with `group=agenda` or `group=fill`), and how many of the 10 positions differ. |
| `title_differences` | Same claim, other title. Never a mismatch. |
| `cache_outcome`, `cache_first_diff_position`, `slot_in_cache` | The same top 10 against the hourly Featured cache (what debate lists will show): `match`, `mismatch`, `not_cached` (no slot for the pair) or `unavailable` (read failed, empty, or a row came back without its ids or position). A cache mismatch with a live match is cache lag (up to an hour). |
| `compared_topic_id`, `compared_space_id`, `compared_count`, `gaia_count` | The pair (hex ids) and the row counts. |
| `page_votes_age_ms`, `votes_refetched_before_read`, `gaia_ms` | How old the page's counts were, whether they refetched before the read, and how long the `topicClaims` read took (the cache read is not counted). |
| `signed_in`, `feature_version`, `build_id` | `feature_version` is `geo-3940-v1`. |

An `error` / `compare_failed` event carries only `outcome`, `error_code`, `compared_topic_id`,
`compared_space_id`, `feature_version` and `build_id`: the compare broke before it could fill the
rest, possibly on a real mismatch. It has no `page_order` or `slot_in_cache`, so the queries below
leave it out. Count it on its own, and treat any as a bug in the compare:

```sql
SELECT count() FROM analytics.events_canonical
WHERE event_name = 'experimental.topic_claims_shadow'
  AND JSONExtractString(properties_json, 'error_code') = 'compare_failed'
  AND event_time > now() - INTERVAL 3 DAY;
```

## Reading it

```sql
SELECT JSONExtractString(properties_json, 'outcome') AS outcome,
       JSONExtractString(properties_json, 'mismatch_class') AS class,
       JSONExtractString(properties_json, 'cache_outcome') AS cache,
       count() AS events,
       uniqExact(JSONExtractString(properties_json, 'compared_topic_id')) AS topics
FROM analytics.events_canonical
WHERE event_name = 'experimental.topic_claims_shadow'
  AND JSONExtractString(properties_json, 'page_order') = 'votes'
  AND JSONExtractBool(properties_json, 'slot_in_cache')
  AND event_time > now() - INTERVAL 3 DAY
GROUP BY outcome, class, cache
ORDER BY events DESC;
```

The `order_bug` list to fix in gaia:

```sql
SELECT event_time,
       JSONExtractString(properties_json, 'compared_topic_id') AS topic,
       JSONExtractString(properties_json, 'compared_space_id') AS space,
       JSONExtractInt(properties_json, 'first_diff_position') AS position,
       JSONExtractString(properties_json, 'page_at_diff') AS page_row,
       JSONExtractString(properties_json, 'gaia_at_diff') AS gaia_row,
       JSONExtractBool(properties_json, 'tie_at_diff') AS tie
FROM analytics.events_canonical
WHERE event_name = 'experimental.topic_claims_shadow'
  AND JSONExtractString(properties_json, 'mismatch_class') = 'order_bug'
  AND JSONExtractString(properties_json, 'page_order') = 'votes'
  AND event_time > now() - INTERVAL 3 DAY
ORDER BY event_time DESC;
```

The daily parity script (`apps/web/scripts/topic-claims-parity.ts`) stays the check across every
Featured slot; this event covers the pages people actually open.
