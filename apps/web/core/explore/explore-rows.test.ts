import { describe, expect, it } from 'vitest';

import { CLAIM_TYPE_ID } from '~/core/claims/ontology';
import { TOPIC_TYPE_ID } from '~/core/constants';
import { DEBATE_TYPE_ID } from '~/core/debates/ontology';

import type { ExploreFeedItem } from './explore-card-item';
import { EXPLORE_MIX } from './explore-diversity';
import {
  type ExploreInsertStreams,
  type ExploreMix,
  type ExploreRow,
  type ExploreRowLedger,
  composeExploreRows,
  emptyExploreRowLedger,
  exploreDebateOrder,
  exploreGapChance,
  isExploreDebate,
} from './explore-rows';

function item(id: string, typeId: string, extra: Partial<ExploreFeedItem> = {}): ExploreFeedItem {
  return {
    entityId: id,
    spaceId: 'space',
    spaceName: 'Space',
    spaceImage: null,
    types: [{ id: typeId, name: null }],
    createdAtSec: 0,
    title: id,
    description: null,
    imageUrl: null,
    recordingUrls: [],
    debateVideoUrls: [],
    debateClaim: null,
    commentCount: 0,
    isMemberOrEditor: false,
    hasPendingMembershipRequest: false,
    ...extra,
  };
}
const debate = (id: string, claimId?: string) =>
  item(id, DEBATE_TYPE_ID, claimId ? { debateClaim: { entityId: claimId, name: claimId } } : {});
const claim = (id: string) => item(id, CLAIM_TYPE_ID);
const topic = (id: string) => item(id, TOPIC_TYPE_ID);

const debates = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => debate(`${prefix}${i}`));
const streams = (claims: number, topics: number, prefix = ''): ExploreInsertStreams => ({
  claims: Array.from({ length: claims }, (_, i) => claim(`${prefix}c${i}`)),
  topics: Array.from({ length: topics }, (_, i) => topic(`${prefix}t${i}`)),
});
const NONE: ExploreInsertStreams = { claims: [], topics: [] };

/** A compose step that threads the ledger, as `EntityFeed` does across renders. */
function feedSession(mix: ExploreMix = EXPLORE_MIX) {
  let ledger: ExploreRowLedger = emptyExploreRowLedger('k', mix);
  return (
    feed: ExploreFeedItem[],
    inserts: ExploreInsertStreams,
    opts: {
      settled?: boolean;
      isSeen?: (id: string) => boolean;
      enabled?: boolean;
      closedGaps?: (index: number) => boolean;
    } = {}
  ) => {
    const result = composeExploreRows({
      feed,
      inserts,
      insertsSettled: opts.settled ?? true,
      ledger,
      isSeen: opts.isSeen,
      enabled: opts.enabled,
      closedGaps: opts.closedGaps,
      mix,
    });
    ledger = result.ledger;
    return result;
  };
}

const textAt = (rows: ExploreRow[]) =>
  rows.flatMap(row => (row.kind === 'text' ? [[row.afterIndex, row.item.entityId] as const] : []));
const ids = (rows: ExploreRow[]) =>
  rows.map(row => (row.kind === 'trending' ? 'TRENDING' : `${row.kind === 'text' ? 'T:' : ''}${row.item.entityId}`));
const itemId = (row: ExploreRow) => (row.kind === 'trending' ? null : row.item.entityId);
const textRows = (rows: ExploreRow[]) => rows.filter(row => row.kind === 'text');
const isText = (row: ExploreRow) =>
  row.kind === 'trending' || row.kind === 'text' || !row.item.types.some(t => t.id === DEBATE_TYPE_ID);

/** No inserted card next to another text row (the feed's own back-to-back claims are its business). */
function expectNoAdjacentText(rows: ExploreRow[]) {
  rows.forEach((row, i) => {
    if (i === 0) return;
    const previous = rows[i - 1]!;
    if (row.kind === 'text' || previous.kind === 'text') {
      expect(isText(row) && isText(previous), `rows ${i - 1} and ${i}`).toBe(false);
    }
  });
}

/** Debate rows between text rows, in render order (runs at the very top and bottom included). */
const debateRuns = (rows: ExploreRow[]) =>
  rows
    .map(row => (isText(row) ? '|' : 'D'))
    .join('')
    .split('|')
    .map(run => run.length);
const kinds = (rows: ExploreRow[]) => rows.flatMap(row => (row.kind === 'text' ? [row.textKind] : []));

describe('composeExploreRows rhythm', () => {
  it('places about one text card per 1.5 debates, the first right after the lead, never two adjacent', () => {
    const { rows } = feedSession()(debates('d', 22), streams(30, 30));

    // Every debate stays, in its own order.
    expect(exploreDebateOrder(rows).map(d => d.entityId)).toEqual(debates('d', 22).map(d => d.entityId));
    // Gaps after rows 0..20 decided (the one after the last row waits for the next page).
    const texts = textRows(rows);
    expect(texts.length).toBeGreaterThanOrEqual(11);
    expect(texts.length).toBeLessThanOrEqual(17);
    expect(rows[1]!.kind).toBe('text');
    expect(kinds(rows)[0]).toBe('claim');
    expectNoAdjacentText(rows);
    expect(Math.max(...debateRuns(rows))).toBeLessThanOrEqual(EXPLORE_MIX.maxDebatesWithoutText);
  });

  it('takes the other stream when one is empty', () => {
    const { rows } = feedSession()(debates('d', 8), streams(0, 20));
    expect(textRows(rows).every(row => row.kind === 'text' && row.textKind === 'topic')).toBe(true);
    expect(textRows(rows).length).toBeGreaterThan(3);
  });

  it('follows the mix config (AC 4: one knob for the average, one for the longest run)', () => {
    const half = { ...EXPLORE_MIX, textPerDebate: 0.5, maxDebatesWithoutText: 4 };
    const { rows } = feedSession(half)(debates('d', 201), streams(150, 150));
    expect(textRows(rows).length / 200).toBeGreaterThan(0.4);
    expect(textRows(rows).length / 200).toBeLessThan(0.6);
    expect(Math.max(...debateRuns(rows))).toBeLessThanOrEqual(4);
    expectNoAdjacentText(rows);

    const tight = { ...EXPLORE_MIX, maxDebatesWithoutText: 2 };
    expect(Math.max(...debateRuns(feedSession(tight)(debates('d', 201), streams(150, 150)).rows))).toBeLessThanOrEqual(
      2
    );
  });

  it('inserts nothing while the old filters narrow the feed', () => {
    const { rows } = feedSession()(debates('d', 10), streams(10, 10), { enabled: false });
    expect(textRows(rows)).toHaveLength(0);
  });
});

describe('composeExploreRows spacing (seeded, not patterned)', () => {
  const KEYS = Array.from({ length: 12 }, (_, i) => `feed-${i}`);
  const long = debates('d', 201);
  const composeLong = (key: string, feed: ExploreFeedItem[] = long) =>
    composeExploreRows({
      feed,
      inserts: streams(200, 200),
      insertsSettled: true,
      ledger: emptyExploreRowLedger(key),
    }).rows;

  it('the gap chance is set so the long-run average is the configured one', () => {
    const p = exploreGapChance(EXPLORE_MIX);
    const q = 1 - p;
    // Mean debates per text card: 1 + q + q² with a cap of 3.
    expect(1 + q + q * q).toBeCloseTo(1.5, 6);
    expect(exploreGapChance({ ...EXPLORE_MIX, textPerDebate: 1 })).toBe(1);
    expect(exploreGapChance({ ...EXPLORE_MIX, textPerDebate: 0.2 })).toBe(0);
  });

  it('is deterministic: the same feed composes the same rows, at once or a page at a time', () => {
    for (const key of KEYS.slice(0, 4)) {
      const once = ids(composeLong(key));
      expect(ids(composeLong(key))).toEqual(once);
      // Page by page through one ledger: the same rows (the last gap waits for a next row either way).
      let ledger = emptyExploreRowLedger(key);
      let rows: ExploreRow[] = [];
      for (let end = 22; end <= long.length + 21; end += 22) {
        ({ rows, ledger } = composeExploreRows({
          feed: long.slice(0, Math.min(end, long.length)),
          inserts: streams(200, 200),
          insertsSettled: true,
          ledger,
        }));
      }
      expect(ids(rows)).toEqual(once);
    }
  });

  it('averages one text card per 1.5 debates (±0.1) over 200 debates', () => {
    for (const key of KEYS) {
      const perDebate = textRows(composeLong(key)).length / 200;
      expect(Math.abs(perDebate - 2 / 3), key).toBeLessThanOrEqual(0.1);
    }
  });

  it('never runs more than 3 debates without a text card while inserts are there, feed claims and calls included', () => {
    for (const key of KEYS) {
      expect(Math.max(...debateRuns(composeLong(key))), key).toBeLessThanOrEqual(3);
      const withClaims = long.map((row, i) => (i % 17 === 9 ? claim(`f${i}`) : row));
      const rows = composeExploreRows({
        feed: withClaims,
        inserts: streams(200, 200),
        insertsSettled: true,
        ledger: emptyExploreRowLedger(key),
        closedGaps: index => index % 23 === 5,
      }).rows;
      // A call in a gap counts as text there.
      const runs = rows
        .map(row => (isText(row) ? '|' : row.kind === 'item' && row.index % 23 === 5 ? 'D|' : 'D'))
        .join('')
        .split('|')
        .map(run => run.length);
      expect(Math.max(...runs), key).toBeLessThanOrEqual(3);
      expectNoAdjacentText(rows);
    }
  });

  it('keeps claims and topics near 1:1 (40–60%), mostly alternating with some repeats', () => {
    let repeats = 0;
    let pairs = 0;
    for (const key of KEYS) {
      const kindsHere = kinds(composeLong(key));
      const claimShare = kindsHere.filter(kind => kind === 'claim').length / kindsHere.length;
      expect(claimShare, key).toBeGreaterThanOrEqual(0.4);
      expect(claimShare, key).toBeLessThanOrEqual(0.6);
      // Never three of a kind in a row while both streams have cards.
      expect(kindsHere.join(',')).not.toMatch(/(claim,claim,claim|topic,topic,topic)/);
      kindsHere.forEach((kind, i) => {
        if (i === 0) return;
        pairs += 1;
        if (kind === kindsHere[i - 1]) repeats += 1;
      });
    }
    expect(repeats / pairs).toBeGreaterThan(0.1);
    expect(repeats / pairs).toBeLessThan(0.4);
  });

  it('is not a fixed rhythm: runs of 1, 2 and 3 debates all occur, and feeds differ', () => {
    const runs = debateRuns(composeLong('feed-0')).slice(1, -1);
    expect(new Set(runs)).toEqual(new Set([1, 2, 3]));
    const patterns = new Set(
      KEYS.map(key =>
        composeLong(key)
          .map(row => row.kind[0])
          .join('')
      )
    );
    expect(patterns.size).toBe(KEYS.length);
  });

  it('a cut-back replays the run and kind state: a debate swapped and restored gives the same rows, feed claims and calls included', () => {
    const feed = Array.from({ length: 80 }, (_, i) => (i % 19 === 7 ? claim(`f${i}`) : debate(`d${i}`)));
    const closedGaps = (index: number) => index % 13 === 4;
    const inserts = streams(200, 200);
    for (const key of KEYS.slice(0, 3)) {
      const first = composeExploreRows({
        feed,
        inserts,
        insertsSettled: true,
        ledger: emptyExploreRowLedger(key),
        closedGaps,
      });
      for (let at = 2; at < feed.length - 1; at += 1) {
        if (!isExploreDebate(feed[at]!)) continue;
        const swapped = feed.map((row, i) => (i === at ? debate(`x${i}`) : row));
        const cut = composeExploreRows({
          feed: swapped,
          inserts,
          insertsSettled: true,
          ledger: first.ledger,
          closedGaps,
        });
        // Gaps are seeded by position and released cards come back in order: only the swapped row changes.
        expect(ids(cut.rows), `${key} at ${at}`).toEqual(ids(first.rows).map(id => (id === `d${at}` ? `x${at}` : id)));
        const restored = composeExploreRows({ feed, inserts, insertsSettled: true, ledger: cut.ledger, closedGaps });
        expect(ids(restored.rows), `${key} at ${at}`).toEqual(ids(first.rows));
      }
    }
  });
});

describe('composeExploreRows adjacency (contract item 3)', () => {
  it('never opens a slot beside a non-debate row the feed serves (entry, fresh-slot, For you claims)', () => {
    const feed = [
      claim('entry'),
      debate('d0'),
      debate('d1'),
      claim('fresh'),
      ...debates('e', 6),
      claim('fy'),
      debate('z'),
    ];
    const { rows } = feedSession()(feed, streams(20, 20));
    expectNoAdjacentText(rows);
    expect(textRows(rows).length).toBeGreaterThan(3);
  });

  it('holds across a page boundary: the gap after page 1 waits for page 2’s first row', () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    const first = compose(page1, streams(40, 40));
    expect(itemId(first.rows.at(-1)!)).toBe('a21');
    const second = compose([...page1, claim('b-claim'), ...debates('b', 21)], streams(40, 40));
    expectNoAdjacentText(second.rows);
    const at = ids(second.rows).indexOf('b-claim');
    expect(ids(second.rows)[at - 1]).toBe('a21');
  });
});

describe('composeExploreRows append-only (contract item 2)', () => {
  it('adding a page never changes earlier rows', () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    const page2 = debates('b', 22);
    const one = ids(compose(page1, streams(40, 40)).rows);
    const two = ids(compose([...page1, ...page2], streams(40, 40)).rows);
    expect(two.slice(0, one.length)).toEqual(one);
  });

  it('late inserts never fill an earlier page; they roll forward to the next', () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    // The first inserts request failed (settled, nothing arrived).
    const before = ids(compose(page1, NONE).rows);
    expect(before.some(id => id.startsWith('T:'))).toBe(false);
    // They arrive after page 1 was composed: page 1 is unchanged.
    expect(ids(compose(page1, streams(40, 40)).rows)).toEqual(before);
    // Page 2 takes them, from the gap after page 1's last row on.
    const after = compose([...page1, ...debates('b', 22)], streams(40, 40)).rows;
    expect(ids(after).slice(0, before.length)).toEqual(before);
    expect(ids(after).slice(before.length)[0]).toBe('T:c0');
  });

  it('a refetch that brings other debates keeps every rendered text card, same id, same place', () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    const first = compose(page1, streams(40, 40)).rows;
    // Refetched with the inserts query failed (no new inserts) and two debates replaced.
    const refetched = [...page1];
    refetched[3] = debate('x3');
    refetched[10] = debate('x10');
    const second = compose(refetched, streams(40, 40)).rows;
    expect(textAt(second)).toEqual(textAt(first));
    // The same item objects, so the rendered cards are not rebuilt.
    expect(textRows(second).map(row => row.item)).toEqual(textRows(first).map(row => row.item));
  });

  it('rows that differ from the ones a gap was decided on: earlier gaps stay, later ones follow the rules again', () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    const first = compose(page1, streams(40, 40)).rows;
    // The reader's own page: a claim row at 5 and a debate arguing a claim placed further down.
    const placedLater = textAt(first).find(([afterIndex]) => afterIndex > 8)!;
    const own = [...page1];
    own[5] = claim('fresh');
    own[7] = debate('a7', placedLater[1]);
    const second = compose(own, streams(40, 40)).rows;
    expect(textAt(second).filter(([afterIndex]) => afterIndex < 4)).toEqual(
      textAt(first).filter(([afterIndex]) => afterIndex < 4)
    );
    expectNoAdjacentText(second);
    expect(ids(second)).not.toContain(`T:${placedLater[1]}`);
  });

  it('a shorter feed (the reader’s own first page) keeps the ledger: its rows and cards come back as they were', () => {
    const compose = feedSession();
    const feed = [...debates('a', 22), ...debates('b', 22)];
    const both = ids(compose(feed, streams(40, 40)).rows);
    const one = ids(compose(feed.slice(0, 22), streams(40, 40)).rows);
    // Page 1 as it was, bar the card after its last row, which waits for the next row.
    expect(one).toEqual(both.slice(0, one.length));
    expect(one.at(-1)).toBe('a21');
    expect(ids(compose(feed, streams(40, 40)).rows)).toEqual(both);
  });

  it('rows composed while disabled leave the ledger as it was', () => {
    const compose = feedSession();
    const feed = [claim('entry'), ...debates('a', 22)];
    const before = ids(compose(feed, streams(40, 40)).rows);
    // The entry card reloads (rows shifted): nothing is decided or forgotten meanwhile.
    compose(feed.slice(1), streams(40, 40), { enabled: false });
    // Newer inserts ahead in the queue would win any gap decided again.
    const newer = streams(5, 5, 'n');
    const later = {
      claims: [...newer.claims, ...streams(40, 40).claims],
      topics: [...newer.topics, ...streams(40, 40).topics],
    };
    expect(ids(compose(feed, later).rows)).toEqual(before);
  });

  it('property: new pages, arriving inserts, refetches, sign-in cut-backs and disabled steps keep every rule', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const rowFor = (tag: string) =>
      random() < 0.15
        ? claim(`${tag}c`)
        : debate(`${tag}d`, random() < 0.2 ? `c${Math.floor(random() * 40)}` : undefined);
    const page = (tag: string) => Array.from({ length: 22 }, (_, i) => rowFor(`${tag}i${i}`));
    for (let run = 0; run < 60; run++) {
      const compose = feedSession();
      // Half the runs have past calls after rows 3, 13, 23...
      const closedGaps = run % 2 === 0 ? (index: number) => index % 10 === 3 : undefined;
      let feed: ExploreFeedItem[] = [];
      let insertPages = 0;
      let previous: ExploreRow[] = [];
      let previousFeed: ExploreFeedItem[] = [];
      // Where each text card first showed: the feed length then (rows it was decided against).
      const decidedAgainst = new Map<string, number>();
      for (let step = 0; step < 14; step++) {
        const tag = `r${run}s${step}`;
        const roll = random();
        if (roll < 0.4 || feed.length === 0) {
          feed = [...feed, ...page(tag)];
        } else if (roll < 0.55 && feed.length > 0) {
          // A refetch replaces a few rows.
          feed = [...feed];
          const k = 1 + Math.floor(random() * 3);
          for (let j = 0; j < k; j++) feed[Math.floor(random() * feed.length)] = rowFor(`${tag}x${j}`);
        } else if (roll < 0.65 && feed.length > 22) {
          // Sign-in: the reader's own page 1 (same rows), then their page 2 with other rows.
          compose(feed.slice(0, 22), { claims: [], topics: [] }, { closedGaps, isSeen: id => id === 'c5' });
          feed = [...feed.slice(0, 22), ...page(`${tag}own`)];
        } else if (roll < 0.75) {
          // Rows shifted while disabled (an entry card reloading): nothing is kept from it.
          const shifted = [claim(`${tag}entry`), ...feed];
          const disabled = compose(shifted, { claims: [], topics: [] }, { enabled: false, closedGaps });
          expectNoAdjacentText(disabled.rows);
        } else {
          insertPages += 1;
        }
        const pool: ExploreInsertStreams = {
          // Pages arrive in order and overlap by two, as offsets into a list that moves can repeat ids.
          claims: Array.from({ length: insertPages }, (_, p) =>
            Array.from({ length: 22 }, (_, j) => claim(`c${p * 20 + j}`))
          ).flat(),
          topics: Array.from({ length: insertPages * 12 }, (_, i) => topic(`t${i}`)),
        };
        const rows = compose(feed, pool, { isSeen: id => id === 'c5', closedGaps }).rows;
        const now = ids(rows);

        // Rows before the first changed feed row stay, text included, unless a replaced row is (or
        // argues) a card there: rule (b) reopens that card's gap.
        let firstChange = 0;
        while (
          firstChange < Math.min(feed.length, previousFeed.length) &&
          feed[firstChange]!.entityId === previousFeed[firstChange]!.entityId
        )
          firstChange += 1;
        const replaced = new Set<string>();
        for (let i = firstChange; i < Math.min(feed.length, previousFeed.length); i++) {
          replaced.add(feed[i]!.entityId);
          if (feed[i]!.debateClaim) replaced.add(feed[i]!.debateClaim!.entityId);
        }
        let stable = 0;
        while (stable < previous.length) {
          const row = previous[stable]!;
          if (row.kind === 'item' && row.index >= firstChange - 1) break;
          if (row.kind === 'text' && (row.afterIndex >= firstChange - 1 || replaced.has(row.item.entityId))) break;
          stable += 1;
        }
        expect(now.slice(0, stable), `run ${run} step ${step}`).toEqual(ids(previous).slice(0, stable));

        expectNoAdjacentText(rows);
        // No id twice, no seen card, nothing where a past call is.
        expect(new Set(now.map(id => id.replace('T:', ''))).size).toBe(now.length);
        expect(now).not.toContain('T:c5');
        if (closedGaps) expect(textAt(rows).filter(([afterIndex]) => closedGaps(afterIndex))).toEqual([]);
        // Rule (b): no card is, or is argued by, a row it was decided against (later pages may repeat it).
        for (const [afterIndex, id] of textAt(rows)) {
          const key = `${afterIndex}:${id}`;
          if (!decidedAgainst.has(key)) decidedAgainst.set(key, feed.length);
          const against = feed.slice(0, decidedAgainst.get(key));
          expect(
            against.some(row => row.entityId === id || row.debateClaim?.entityId === id),
            `run ${run} step ${step}: ${id}`
          ).toBe(false);
        }
        for (const [key, length] of [...decidedAgainst]) {
          if (!textAt(rows).some(([afterIndex, id]) => `${afterIndex}:${id}` === key)) decidedAgainst.delete(key);
          // Rows cut off the feed (signing in) come back as new pages.
          else decidedAgainst.set(key, Math.min(length, feed.length));
        }
        previous = rows;
        previousFeed = feed;
      }
    }
  });
});

describe('composeExploreRows rule (b) across a kept prefix', () => {
  const placed = () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    const first = compose(page1, streams(40, 40)).rows;
    return { compose, page1, first };
  };

  it('a replaced row arguing a kept card reopens that card’s gap; gaps above it stay', () => {
    const { compose, page1, first } = placed();
    const x = textAt(first).find(([gap, id]) => gap >= 3 && id.startsWith('c'))!;
    const own = [...page1];
    own[12] = debate('z', x[1]);
    const second = compose(own, streams(40, 40)).rows;
    expect(ids(second)).not.toContain(`T:${x[1]}`);
    expect(textAt(second).filter(([gap]) => gap < x[0])).toEqual(textAt(first).filter(([gap]) => gap < x[0]));
    expectNoAdjacentText(second);
  });

  it('a replaced row that is a kept card reopens its gap too', () => {
    const { compose, page1, first } = placed();
    const x = textAt(first).find(([gap]) => gap >= 3)!;
    const own = [...page1];
    own[12] = item(x[1], CLAIM_TYPE_ID);
    expect(ids(compose(own, streams(40, 40)).rows)).not.toContain(`T:${x[1]}`);
  });

  it('a new page never reopens an earlier one, even when it argues a card there (append-only)', () => {
    const { compose, page1, first } = placed();
    const x = textAt(first).find(([gap]) => gap >= 3 && gap < 20)!;
    const page2 = debates('b', 22);
    page2[8] = debate('z', x[1]);
    const second = compose([...page1, ...page2], streams(40, 40)).rows;
    expect(ids(second).slice(0, ids(first).length)).toEqual(ids(first));
    expect(ids(second)).toContain(`T:${x[1]}`);
  });
});

describe('composeExploreRows idempotence (StrictMode, HMR, discarded renders)', () => {
  const feed = debates('a', 22);
  const input = (ledger: ExploreRowLedger, extra: Partial<Parameters<typeof composeExploreRows>[0]> = {}) => ({
    feed,
    inserts: streams(40, 40),
    insertsSettled: true,
    ledger,
    ...extra,
  });

  it('a plain compose run again returns the same ledger object and rows', () => {
    const first = composeExploreRows(input(emptyExploreRowLedger('k')));
    const second = composeExploreRows(input(first.ledger));
    expect(second.ledger).toBe(first.ledger);
    expect(second.rows).toEqual(first.rows);
  });

  it('a compose that cut back, run again, returns the same ledger object and rows', () => {
    const decided = composeExploreRows(input(emptyExploreRowLedger('k'))).ledger;
    const changed = [...feed];
    changed[6] = debate('x6');
    const first = composeExploreRows({ ...input(decided), feed: changed });
    expect(first.ledger).not.toBe(decided);
    const second = composeExploreRows({ ...input(first.ledger), feed: changed });
    expect(second.ledger).toBe(first.ledger);
    expect(second.rows).toEqual(first.rows);
  });

  it('a disabled compose returns the ledger it was given, and the same rows again', () => {
    const decided = composeExploreRows(input(emptyExploreRowLedger('k'))).ledger;
    const shifted = [claim('entry'), ...feed];
    const first = composeExploreRows({ ...input(decided), feed: shifted, enabled: false });
    expect(first.ledger).toBe(decided);
    const second = composeExploreRows({ ...input(first.ledger), feed: shifted, enabled: false });
    expect(second.ledger).toBe(decided);
    expect(second.rows).toEqual(first.rows);
  });
});

describe('composeExploreRows under changing inserts', () => {
  it('inserts refetched with other cards in another order leave every rendered card; new ones go to new gaps', () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    const first = compose(page1, streams(40, 40)).rows;
    const reordered = {
      claims: [...streams(10, 0, 'n').claims, ...[...streams(40, 40).claims].reverse()],
      topics: [...streams(0, 10, 'n').topics, ...[...streams(40, 40).topics].reverse()],
    };
    const second = compose(page1, reordered).rows;
    expect(textRows(second).map(row => row.item)).toEqual(textRows(first).map(row => row.item));
    const third = compose([...page1, ...debates('b', 22)], reordered).rows;
    expect(ids(third).slice(0, ids(first).length)).toEqual(ids(first));
    expect(ids(third).slice(ids(first).length)).toContain('T:nc0');
  });

  it('a cut-back while the next inserts page is in flight re-offers the released cards before that page’s', () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    const pageA = streams(12, 12);
    const first = compose(page1, pageA).rows;
    const releasedFrom = 4;
    const changed = [...page1];
    changed[releasedFrom + 1] = debate('x');
    // Page B lands in the same render as the changed rows.
    const pageB = streams(12, 12, 'b');
    const both = { claims: [...pageA.claims, ...pageB.claims], topics: [...pageA.topics, ...pageB.topics] };
    const second = compose(changed, both).rows;
    const released = textAt(first)
      .filter(([gap]) => gap >= releasedFrom)
      .map(([, id]) => id);
    const reDecided = textAt(second)
      .filter(([gap]) => gap >= releasedFrom)
      .map(([, id]) => id);
    expect(reDecided).toEqual(released);
    expect(reDecided.some(id => id.startsWith('b'))).toBe(false);
  });
});

describe('composeExploreRows past calls (contract item 3: any non-debate card is text)', () => {
  it('places no text card in a gap a past call holds; the card moves to the next open gap', () => {
    const compose = feedSession();
    const rows = compose(debates('a', 22), streams(40, 40), { closedGaps: index => index === 1 || index === 2 }).rows;
    expect(textAt(rows).some(([gap]) => gap === 1 || gap === 2)).toBe(false);
    expect(textAt(rows).some(([gap]) => gap === 3)).toBe(true);
  });

  it('a call that arrives over a decided card shows alone there; nothing else moves, and the ledger keeps the card', () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    const first = compose(page1, streams(40, 40));
    const [gap, id] = textAt(first.rows).find(([g]) => g >= 3)!;
    const second = compose(page1, streams(40, 40), { closedGaps: index => index === gap });
    expect(textAt(second.rows)).toEqual(textAt(first.rows).filter(([g]) => g !== gap));
    expect(second.ledger).toBe(first.ledger);
    expect(ids(second.rows)).not.toContain(`T:${id}`);
  });
});

describe('composeExploreRows before the first inserts answer', () => {
  it('closes only the gap after the lead; the rest wait, then fill without touching the top rows', () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    const pending = compose(page1, NONE, { settled: false });
    expect(pending.ledger.decidedThrough).toBe(1);
    expect(textRows(pending.rows)).toHaveLength(0);

    const arrived = compose(page1, streams(40, 40), { settled: true }).rows;
    // The lead and the debate under it are where they were; the gap between them stayed closed.
    expect(ids(arrived).slice(0, 2)).toEqual(['a0', 'a1']);
    expect(textRows(arrived).length).toBeGreaterThan(10);
  });

  it('with the hold off, a cold page 1 closes every gap at once (and stays text-free)', () => {
    const compose = feedSession({ ...EXPLORE_MIX, holdForFirstInsertsFromRow: null });
    const page1 = debates('a', 22);
    compose(page1, NONE, { settled: false });
    expect(textRows(compose(page1, streams(40, 40)).rows)).toHaveLength(0);
  });
});

describe('composeExploreRows queue', () => {
  it('skips a claim a loaded debate argued, and never shows an insert twice across pages', () => {
    const compose = feedSession();
    const page1 = [debate('d0', 'c0'), ...debates('d', 9)];
    const overlapping: ExploreInsertStreams = {
      claims: [claim('c0'), claim('c1'), claim('c1'), claim('c2')],
      topics: [topic('t0'), topic('t0'), topic('t1')],
    };
    const { rows } = compose(page1, overlapping);
    const shown = textRows(rows).map(row => row.item.entityId);
    expect(shown).not.toContain('c0');
    expect(new Set(shown).size).toBe(shown.length);
  });

  it('skips seen inserts and counts only what is left, so the client knows to top up', () => {
    const seen = new Set(Array.from({ length: 30 }, (_, i) => `c${i}`));
    const result = feedSession()(debates('d', 22), streams(36, 36), { isSeen: id => seen.has(id) });
    const shown = textRows(result.rows).map(row => row.item.entityId);
    expect(shown.filter(id => seen.has(id))).toEqual([]);
    expect(shown.filter(id => id.startsWith('c'))).toEqual(['c30', 'c31', 'c32', 'c33', 'c34', 'c35']);
    expect(result.remaining.claims).toBe(0);
  });

  it('a returner with the top 30 claims seen still gets claims on page 2 once the queue tops up', () => {
    const seen = (id: string) => Number(id.slice(1)) < 30 && id.startsWith('c');
    const compose = feedSession();
    const page1 = debates('a', 22);
    // First inserts page: 22 claims, all seen. Page 1 gets topics only.
    const first = compose(page1, streams(22, 12), { isSeen: seen });
    expect(first.remaining.claims).toBe(0);
    // The client fetched more (claims 22..65); page 2 gets fresh claims.
    const second = compose([...page1, ...debates('b', 22)], streams(66, 36), { isSeen: seen }).rows;
    const page2Claims = textRows(second).filter(row => row.kind === 'text' && row.textKind === 'claim');
    expect(page2Claims.length).toBeGreaterThanOrEqual(6);
  });
});

describe('composeExploreRows analytics tag', () => {
  it('marks debates mixed only in a batch that placed text, leaving the items untouched', () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    const failed = compose(page1, NONE).rows;
    expect(failed.every(row => row.kind !== 'item' || !row.mixed)).toBe(true);
    const next = compose([...page1, ...debates('b', 22)], streams(40, 40)).rows;
    const page2Debates = next.filter(row => row.kind === 'item' && row.item.entityId.startsWith('b'));
    expect(page2Debates.slice(0, -1).every(row => row.kind === 'item' && row.mixed)).toBe(true);
    expect(
      next
        .filter(row => row.kind === 'item' && row.item.entityId.startsWith('a'))
        .some(row => row.kind === 'item' && row.mixed && row.index < 21)
    ).toBe(false);
    // Items are the feed's own objects, never copies.
    const lead = next[0]!;
    expect(lead.kind === 'item' && lead.item).toBe(page1[0]);
  });
});

describe('composeExploreRows trending strip (GEO-3970)', () => {
  const chip = (id: string) => ({ id, name: id, spaceId: 'space', imageUrl: null });
  const chips = (...ids: string[]) => ids.map(chip);

  function trendingSession() {
    let ledger: ExploreRowLedger = emptyExploreRowLedger('k');
    return (
      feed: ExploreFeedItem[],
      inserts: ExploreInsertStreams,
      trending: ReturnType<typeof chips> | null | undefined
    ) => {
      const result = composeExploreRows({ feed, inserts, insertsSettled: true, ledger, trending });
      ledger = result.ledger;
      return result.rows;
    };
  }

  const kinds = (rows: ExploreRow[]) =>
    rows.map(row =>
      row.kind === 'trending' ? 'TRENDING' : row.kind === 'text' ? `T:${row.item.entityId}` : row.item.entityId
    );

  const strips = (rows: ExploreRow[]) =>
    rows.flatMap(row => (row.kind === 'trending' ? [row.topics.map(topic => topic.id)] : []));
  /** Every topic card has a strip directly above it, and nothing else does. */
  const expectStripAboveEveryTopicCard = (rows: ExploreRow[]) => {
    rows.forEach((row, at) => {
      const isTopic = row.kind === 'text' && row.textKind === 'topic';
      expect(isTopic).toBe(at > 0 && rows[at - 1]!.kind === 'trending');
      if (row.kind === 'trending') {
        const below = rows[at + 1]!;
        expect(below.kind === 'text' && below.textKind).toBe('topic');
      }
    });
  };
  const list = (n: number, prefix = 'x') => chips(...Array.from({ length: n }, (_, i) => `${prefix}${i}`));

  it('sits directly above every topic card, without the chip that card is about', () => {
    const rows = trendingSession()(debates('d', 22), streams(10, 10), chips('t0', ...list(8).map(c => c.id)));
    const topicCards = rows.filter(row => row.kind === 'text' && row.textKind === 'topic');
    expect(topicCards.length).toBeGreaterThan(1);
    expectStripAboveEveryTopicCard(rows);
    // The first card is t0: its strip leaves t0 out.
    expect(strips(rows)[0]).toEqual(['x0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7']);
  });

  const distinct = (shown: string[][]) => {
    for (const ids of shown) expect(new Set(ids).size).toBe(ids.length);
    const keys = shown.map(ids => [...ids].sort().join(','));
    expect(new Set(keys).size).toBe(keys.length);
  };

  it('gives each strip the next chips of the list, and never two strips the same chips', () => {
    const rows = trendingSession()([...debates('d', 22), ...debates('e', 22)], streams(20, 20), list(20));
    const shown = strips(rows);
    expect(shown.length).toBeGreaterThanOrEqual(4);
    expect(shown[0]).toEqual(['x0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7']);
    expect(shown[1]).toEqual(['x8', 'x9', 'x10', 'x11', 'x12', 'x13', 'x14', 'x15']);
    // The end of the list, then the start of the next pass, without the four it already holds.
    expect(shown[2]!.slice(0, 4)).toEqual(['x16', 'x17', 'x18', 'x19']);
    expect(shown[2]).toHaveLength(8);
    distinct(shown);
    expectStripAboveEveryTopicCard(rows);
  });

  it('mixes the topics afresh after the first pass instead of repeating the first strips shifted', () => {
    // The served list: five strips' worth plus one. A long scroll has many more topic cards than that.
    const long = ['d', 'e', 'f', 'g', 'h', 'i'].flatMap(prefix => debates(prefix, 22));
    const shown = strips(trendingSession()(long, streams(60, 60), list(41)));
    expect(shown.length).toBeGreaterThanOrEqual(10);
    distinct(shown);
    // Read in trending order round and round, strip 6 was strip 1 a chip on (7 of 8 the same), strip 7
    // strip 2, and so on. Now a later strip shares at most five chips with any strip above it (two random eights of 41 share 1.6 on average).
    for (let later = 5; later < shown.length; later += 1) {
      for (let earlier = 0; earlier < later; earlier += 1) {
        const shared = shown[later]!.filter(id => shown[earlier]!.includes(id)).length;
        expect(shared, `strip ${later + 1} vs strip ${earlier + 1}`).toBeLessThanOrEqual(5);
      }
    }
  });

  it('never repeats a strip when the list has only a few sets of chips (nine topics)', () => {
    const long = ['d', 'e', 'f', 'g'].flatMap(prefix => debates(prefix, 22));
    const shown = strips(trendingSession()(long, streams(40, 40), list(9)));
    expect(shown.length).toBeGreaterThanOrEqual(3);
    expect(shown.length).toBeLessThanOrEqual(9);
    for (const ids of shown) expect(ids).toHaveLength(8);
    distinct(shown);
  });

  it('shows one strip, then none, when the list only has chips for one', () => {
    const rows = trendingSession()(debates('d', 22), streams(10, 10), chips('p', 'q', 'r', 's'));
    expect(strips(rows)).toEqual([['p', 'q', 'r', 's']]);
  });

  it('is decided once: later pages and later trending answers never move or change a strip', () => {
    const compose = trendingSession();
    const first = compose(debates('a', 22), streams(10, 10), list(20, 'p'));
    const next = compose([...debates('a', 22), ...debates('b', 22)], streams(20, 20), list(20, 'o'));
    // Append-only: the first page's rows, strips included, are a prefix of the next compose.
    expect(kinds(next).slice(0, kinds(first).length)).toEqual(kinds(first));
    expect(strips(next).slice(0, strips(first).length)).toEqual(strips(first));
  });

  it('shows nothing when this view has no strip, none could be had, or too few chips are left', () => {
    expect(trendingSession()(debates('d', 22), streams(10, 10), undefined).some(r => r.kind === 'trending')).toBe(
      false
    );
    expect(trendingSession()(debates('d', 22), streams(10, 10), null).some(r => r.kind === 'trending')).toBe(false);
    // Four chips, one of them the card below: three left. The next card's strip takes all four.
    const rows = trendingSession()(debates('d', 22), streams(10, 10), chips('t0', 'a', 'b', 'c'));
    const firstTopic = rows.findIndex(row => row.kind === 'text' && row.textKind === 'topic');
    expect(rows[firstTopic - 1]!.kind).not.toBe('trending');
    expect(strips(rows)).toEqual([['t0', 'a', 'b', 'c']]);
    expect(
      trendingSession()(debates('d', 22), streams(10, 10), chips('a', 'b', 'c')).some(r => r.kind === 'trending')
    ).toBe(false);
  });

  it('does not arrive late: a card decided without a strip keeps none; later topic cards get theirs', () => {
    const compose = trendingSession();
    const first = compose(debates('a', 22), streams(10, 10), null);
    const next = compose([...debates('a', 22), ...debates('b', 22)], streams(20, 20), list(20));
    expect(kinds(next).slice(0, kinds(first).length)).toEqual(kinds(first));
    const firstStrip = next.findIndex(row => row.kind === 'trending');
    expect(firstStrip).toBeGreaterThanOrEqual(kinds(first).length - 1);
    expect(strips(next)[0]).toEqual(['x0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7']);
  });

  it("is decided again when the rows under it change (the reader's own page opens with a claim)", () => {
    const compose = trendingSession();
    compose(debates('a', 22), streams(10, 10), list(20));
    // The reader's own page replaces every row: the strips' slots are released and decided anew.
    const next = compose([claim('entry'), ...debates('z', 21)], streams(10, 10), list(20));
    expectStripAboveEveryTopicCard(next);
    expect(strips(next)[0]).toEqual(['x0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7']);
  });

  function trendingCallSession() {
    let ledger: ExploreRowLedger = emptyExploreRowLedger('k');
    return (feed: ExploreFeedItem[], closedGaps?: (index: number) => boolean) => {
      const result = composeExploreRows({
        feed,
        inserts: streams(10, 10),
        insertsSettled: true,
        ledger,
        trending: chips('p', 'q', 'r', 's'),
        closedGaps,
      });
      ledger = result.ledger;
      return result;
    };
  }
  const stripGap = (rows: ExploreRow[]) => {
    const strip = rows.find(row => row.kind === 'trending');
    return strip?.kind === 'trending' ? strip.afterIndex : -1;
  };
  const topicBelowStrip = (rows: ExploreRow[]) => {
    const below = rows[rows.findIndex(row => row.kind === 'trending') + 1];
    return below?.kind === 'text' && below.textKind === 'topic' ? below.item.entityId : null;
  };

  it('goes with the first topic card past a gap a call already holds', () => {
    const open = stripGap(trendingCallSession()(debates('a', 22)).rows);
    expect(open).toBeGreaterThan(0);
    const rows = trendingCallSession()(debates('a', 22), index => index === open).rows;
    expect(rows.filter(row => row.kind === 'trending')).toHaveLength(1);
    expect(stripGap(rows)).toBeGreaterThan(open);
    expect(topicBelowStrip(rows)).not.toBeNull();
  });

  it('a call that arrives over its topic card hides the strip with the card, and both come back after', () => {
    const compose = trendingCallSession();
    const page1 = debates('a', 22);
    const first = compose(page1);
    const gap = stripGap(first.rows);
    const covered = compose(page1, index => index === gap);
    expect(covered.rows.some(row => row.kind === 'trending')).toBe(false);
    // Decided once: not moved to a later topic card while the call shows.
    expect(covered.ledger).toBe(first.ledger);
    expect(compose(page1).rows).toEqual(first.rows);
  });

  it('a cut-back below the strip keeps it; rule (b) on its topic card decides it again with the next topic card', () => {
    const compose = trendingCallSession();
    const page1 = debates('a', 22);
    const first = compose(page1);
    const gap = stripGap(first.rows);
    const topicId = topicBelowStrip(first.rows)!;
    expect(gap).toBeLessThan(19);

    // A row well below the strip is replaced: the strip and its chips stay where they were.
    const late = [...page1];
    late[20] = debate('z20');
    const kept = compose(late).rows;
    expect(stripGap(kept)).toBe(gap);
    expect(kept.find(row => row.kind === 'trending')).toEqual(first.rows.find(row => row.kind === 'trending'));

    // A replaced row argues the strip's topic card: that card's gap is released, and the strip with it.
    const argued = [...late];
    argued[20] = debate('y20', topicId);
    const again = compose(argued).rows;
    expect(again.some(row => row.kind === 'text' && row.item.entityId === topicId)).toBe(false);
    expect(again.filter(row => row.kind === 'trending')).toHaveLength(1);
    expect(topicBelowStrip(again)).not.toBeNull();
    const at = again.findIndex(row => row.kind === 'trending');
    expect(again.slice(0, at).some(row => row.kind === 'text' && row.textKind === 'topic')).toBe(false);
  });

  it('leaves the debate order and the text cards as they are without it', () => {
    const withStrip = trendingSession()(debates('d', 22), streams(10, 10), chips('p', 'q', 'r', 's'));
    const without = trendingSession()(debates('d', 22), streams(10, 10), undefined);
    expect(withStrip.filter(row => row.kind !== 'trending')).toEqual(without);
    expect(exploreDebateOrder(withStrip)).toEqual(exploreDebateOrder(without));
  });
});
