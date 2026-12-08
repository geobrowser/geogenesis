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
    opts: { settled?: boolean; isSeen?: (id: string) => boolean; enabled?: boolean } = {}
  ) => {
    const result = composeExploreRows({
      feed,
      inserts,
      insertsSettled: opts.settled ?? true,
      ledger,
      isSeen: opts.isSeen,
      enabled: opts.enabled,
      mix,
    });
    ledger = result.ledger;
    return result;
  };
}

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

describe('composeExploreRows rhythm', () => {
  it('puts a text card after 5 of every 6 debates, the first right after the lead, claims and topics alternating', () => {
    const { rows } = feedSession()(debates('d', 22), streams(30, 30));

    // Every debate stays, in its own order.
    expect(exploreDebateOrder(rows).map(d => d.entityId)).toEqual(debates('d', 22).map(d => d.entityId));
    // Gaps after rows 0..20 decided (the one after the last row waits for the next page): 17 text cards.
    const texts = textRows(rows);
    expect(texts).toHaveLength(17);
    expect(rows[1]!.kind).toBe('text');
    expect(texts.map(row => (row.kind === 'text' ? row.textKind : null))).toEqual(
      texts.map((_, i) => (i % 2 === 0 ? 'claim' : 'topic'))
    );
    expectNoAdjacentText(rows);
    // ~45% of rows are text, the prototype's density.
    expect(texts.length / rows.length).toBeGreaterThan(0.4);
  });

  it('takes the other stream when one is empty', () => {
    const { rows } = feedSession()(debates('d', 8), streams(0, 20));
    expect(textRows(rows).every(row => row.kind === 'text' && row.textKind === 'topic')).toBe(true);
    expect(textRows(rows).length).toBeGreaterThan(4);
  });

  it('follows the ratio constant (AC 4: one knob)', () => {
    const half = { ...EXPLORE_MIX, textPerDebate: 0.5 };
    const { rows } = feedSession(half)(debates('d', 21), streams(30, 30));
    expect(textRows(rows)).toHaveLength(10);
    expectNoAdjacentText(rows);
  });

  it('inserts nothing while the old filters narrow the feed', () => {
    const { rows } = feedSession()(debates('d', 10), streams(10, 10), { enabled: false });
    expect(textRows(rows)).toHaveLength(0);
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
    const textAt = (rows: ExploreRow[]) =>
      rows.flatMap(row => (row.kind === 'text' ? [[row.afterIndex, row.item.entityId] as const] : []));
    expect(textAt(second)).toEqual(textAt(first));
    // The same item objects, so the rendered cards are not rebuilt.
    expect(textRows(second).map(row => row.item)).toEqual(textRows(first).map(row => row.item));
  });

  it('rows that differ from the ones a gap was decided on: earlier gaps stay, later ones follow the rules again', () => {
    const compose = feedSession();
    const page1 = debates('a', 22);
    const first = compose(page1, streams(40, 40)).rows;
    const textAt = (rows: ExploreRow[]) =>
      rows.flatMap(row => (row.kind === 'text' ? [[row.afterIndex, row.item.entityId] as const] : []));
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

  it('property: any sequence of new pages and arriving inserts only ever appends rows', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    for (let run = 0; run < 40; run++) {
      const compose = feedSession();
      let feed: ExploreFeedItem[] = [];
      let insertPages = 0;
      let previous: string[] = [];
      for (let step = 0; step < 12; step++) {
        if (random() < 0.5) {
          // A debate page, sometimes with non-debate rows mixed in, sometimes repeating a claim.
          const page = Array.from({ length: 22 }, (_, i) =>
            random() < 0.15
              ? claim(`r${run}s${step}c${i}`)
              : debate(`r${run}s${step}d${i}`, random() < 0.2 ? 'c3' : undefined)
          );
          feed = [...feed, ...page];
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
        const rows = compose(feed, pool, { isSeen: id => id === 'c5' }).rows;
        const now = ids(rows);
        expect(now.slice(0, previous.length)).toEqual(previous);
        expectNoAdjacentText(rows);
        // No id twice, no seen card.
        expect(new Set(now.map(id => id.replace('T:', ''))).size).toBe(now.length);
        expect(now).not.toContain('T:c5');
        previous = now;
      }
    }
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

  it('sits directly above the first topic card, once, without the chip that card is about', () => {
    const rows = trendingSession()(
      debates('d', 22),
      streams(10, 10),
      chips('t0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8')
    );
    const strips = rows.filter(row => row.kind === 'trending');
    expect(strips).toHaveLength(1);
    const at = rows.findIndex(row => row.kind === 'trending');
    const below = rows[at + 1]!;
    expect(below.kind === 'text' && below.textKind).toBe('topic');
    expect(below.kind === 'text' && below.item.entityId).toBe('t0');
    // No earlier topic card.
    expect(rows.slice(0, at).some(row => row.kind === 'text' && row.textKind === 'topic')).toBe(false);
    const strip = strips[0]!;
    expect(strip.kind === 'trending' && strip.topics.map(topic => topic.id)).toEqual([
      'x1',
      'x2',
      'x3',
      'x4',
      'x5',
      'x6',
      'x7',
      'x8',
    ]);
  });

  it('is decided once: later pages and later trending answers never move or change it', () => {
    const compose = trendingSession();
    const first = compose(debates('a', 22), streams(10, 10), chips('p', 'q', 'r', 's', 'u'));
    const next = compose(
      [...debates('a', 22), ...debates('b', 22)],
      streams(20, 20),
      chips('other1', 'other2', 'other3', 'other4')
    );
    // Append-only: the first page's rows, strip included, are a prefix of the next compose.
    expect(kinds(next).slice(0, kinds(first).length)).toEqual(kinds(first));
    expect(next.filter(row => row.kind === 'trending')).toHaveLength(1);
    const strip = next.find(row => row.kind === 'trending')!;
    expect(strip.kind === 'trending' && strip.topics.map(topic => topic.id)).toEqual(['p', 'q', 'r', 's', 'u']);
  });

  it('shows nothing when this view has no strip, none could be had, or too few chips are left', () => {
    expect(trendingSession()(debates('d', 22), streams(10, 10), undefined).some(r => r.kind === 'trending')).toBe(
      false
    );
    expect(trendingSession()(debates('d', 22), streams(10, 10), null).some(r => r.kind === 'trending')).toBe(false);
    // Four chips, one of them the card below: three left.
    expect(
      trendingSession()(debates('d', 22), streams(10, 10), chips('t0', 'a', 'b', 'c')).some(r => r.kind === 'trending')
    ).toBe(false);
  });

  it('does not arrive late: a strip missing at the first topic card stays missing for the scroll', () => {
    const compose = trendingSession();
    compose(debates('a', 22), streams(10, 10), null);
    const next = compose([...debates('a', 22), ...debates('b', 22)], streams(20, 20), chips('p', 'q', 'r', 's'));
    expect(next.some(row => row.kind === 'trending')).toBe(false);
  });

  it("is decided again when the rows under it change (the reader's own page opens with a claim)", () => {
    const compose = trendingSession();
    compose(debates('a', 22), streams(10, 10), chips('p', 'q', 'r', 's'));
    // The reader's own page replaces every row: the strip's slot is released and decided anew, once.
    const next = compose([claim('entry'), ...debates('z', 21)], streams(10, 10), chips('p', 'q', 'r', 's'));
    expect(next.filter(row => row.kind === 'trending')).toHaveLength(1);
    const at = next.findIndex(row => row.kind === 'trending');
    const below = next[at + 1]!;
    expect(below.kind === 'text' && below.textKind).toBe('topic');
    expect(next.slice(0, at).some(row => row.kind === 'text' && row.textKind === 'topic')).toBe(false);
  });

  it('leaves the debate order and the text cards as they are without it', () => {
    const withStrip = trendingSession()(debates('d', 22), streams(10, 10), chips('p', 'q', 'r', 's'));
    const without = trendingSession()(debates('d', 22), streams(10, 10), undefined);
    expect(withStrip.filter(row => row.kind !== 'trending')).toEqual(without);
    expect(exploreDebateOrder(withStrip)).toEqual(exploreDebateOrder(without));
  });
});
