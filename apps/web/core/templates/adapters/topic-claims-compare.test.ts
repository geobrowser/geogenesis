import { describe, expect, it } from 'vitest';

import { FEATURED_TAG_ID, TAG_PROPERTY_ID } from '~/core/constants';

import {
  type GaiaTopicClaim,
  classifyMismatch,
  compareFeaturedCache,
  compareTop10,
  hasLocalEditsFor,
  isFeaturedInSpace,
  pageOrderKind,
  pageTop10,
  tieAtDiff,
} from './topic-claims-compare';
import type { TopicClaimSeed, TopicClaimSource } from './topic-template-queries';

const hex = (n: number) => n.toString(16).padStart(32, '0');
const SPACE = 'a'.repeat(32);
const OTHER_SPACE = 'b'.repeat(32);
const TOPIC = 'c'.repeat(32);
const seed = (n: number, spaceId = SPACE): TopicClaimSeed => ({ id: hex(n), title: `Claim ${n}`, spaceId });
const seeds = (...ns: number[]) => ns.map(n => seed(n));
const ids = (rows: TopicClaimSeed[]) => rows.map(row => Number.parseInt(row.id, 16));
const NO_SOURCES = new Map<string, TopicClaimSource>();

function votes(byClaim: Record<number, number>) {
  const map = new Map(Object.entries(byClaim).map(([n, count]) => [hex(Number(n)), count]));
  return (claimHex: string) => map.get(claimHex) ?? 0;
}

function gaiaRows(
  rows: Array<number | { n: number; votes?: number | null; space?: string; group?: string; name?: string }>
): GaiaTopicClaim[] {
  return rows.map((row, index) => {
    const r = typeof row === 'number' ? { n: row } : row;
    return {
      position: index + 1,
      entityId: hex(r.n),
      claimSpaceId: r.space ?? SPACE,
      name: r.name ?? `Claim ${r.n}`,
      claimGroup: r.group ?? 'fill',
      source: 'best',
      voteCount: r.votes === undefined ? 0 : r.votes,
    };
  });
}

describe('pageTop10', () => {
  it('drops the viewer rows and keeps the first 10 in order', () => {
    const all = seeds(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12);
    const sources = new Map<string, TopicClaimSource>([[hex(2), 'viewer']]);
    expect(ids(pageTop10(all, sources))).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});

describe('compareTop10', () => {
  it('matches the same 10 in the same order', () => {
    const page = seeds(1, 2, 3);
    expect(compareTop10(page, gaiaRows([1, 2, 3, 4, 5]).slice(0, 3))).toEqual({
      outcome: 'match',
      firstDiffPosition: null,
      outOfPlace: 0,
      titleDifferences: 0,
    });
  });

  it('only compares the first 10 of a longer gaia list', () => {
    const page = seeds(1, 2, 3, 4, 5, 6, 7, 8, 9, 10);
    expect(compareTop10(page, gaiaRows([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 99, 98])).outcome).toBe('match');
  });

  it('reports the first position that differs', () => {
    const result = compareTop10(seeds(1, 2, 3, 4), gaiaRows([1, 2, 4, 3]));
    expect(result).toMatchObject({ outcome: 'mismatch', firstDiffPosition: 3, outOfPlace: 2 });
  });

  it('a shorter gaia list differs at its first missing position', () => {
    expect(compareTop10(seeds(1, 2, 3), gaiaRows([1, 2]))).toMatchObject({ outcome: 'mismatch', firstDiffPosition: 3 });
  });

  it('the same claim in another space is a mismatch', () => {
    expect(compareTop10(seeds(1, 2), gaiaRows([1, { n: 2, space: OTHER_SPACE }]))).toMatchObject({
      outcome: 'mismatch',
      firstDiffPosition: 2,
    });
  });

  it('counts a title-only difference without calling it a mismatch', () => {
    expect(compareTop10(seeds(1, 2), gaiaRows([1, { n: 2, name: 'Renamed' }]))).toMatchObject({
      outcome: 'match',
      titleDifferences: 1,
    });
  });
});

describe('classifyMismatch', () => {
  it('vote_drift: gaia counts moved, and the page order with those counts is gaia order', () => {
    // Page drew A(1)=10 above B(2)=5; by gaia's read B has 12 and A 11.
    const result = classifyMismatch({
      gaia: gaiaRows([
        { n: 2, votes: 12 },
        { n: 1, votes: 11 },
      ]),
      orderedClaimSeeds: seeds(1, 2),
      agendaLeadCount: 0,
      sourceByHex: NO_SOURCES,
      pageVoteTotalFor: votes({ 1: 10, 2: 5 }),
    });
    expect(result).toBe('vote_drift');
  });

  it('order_bug: counts differ on both rows, but gaia order contradicts its own counts (R1)', () => {
    // Page A(10) > B(5). Gaia puts B(6) above A(11): both counts moved, but 6 above 11 is a bug.
    const result = classifyMismatch({
      gaia: gaiaRows([
        { n: 2, votes: 6 },
        { n: 1, votes: 11 },
      ]),
      orderedClaimSeeds: seeds(1, 2),
      agendaLeadCount: 0,
      sourceByHex: NO_SOURCES,
      pageVoteTotalFor: votes({ 1: 10, 2: 5 }),
    });
    expect(result).toBe('order_bug');
  });

  it('order_bug: equal counts ordered differently', () => {
    const result = classifyMismatch({
      gaia: gaiaRows([
        { n: 2, votes: 5 },
        { n: 1, votes: 5 },
      ]),
      orderedClaimSeeds: seeds(1, 2),
      agendaLeadCount: 0,
      sourceByHex: NO_SOURCES,
      pageVoteTotalFor: votes({ 1: 5, 2: 5 }),
    });
    expect(result).toBe('order_bug');
  });

  it('order_bug: a row missing from gaia with no count change', () => {
    const result = classifyMismatch({
      gaia: gaiaRows([{ n: 1, votes: 4 }]),
      orderedClaimSeeds: seeds(1, 2),
      agendaLeadCount: 0,
      sourceByHex: NO_SOURCES,
      pageVoteTotalFor: votes({ 1: 4, 2: 2 }),
    });
    expect(result).toBe('order_bug');
  });

  it('order_bug: a claim in the agenda group on one side only, whatever the counts', () => {
    const result = classifyMismatch({
      gaia: gaiaRows([
        { n: 1, votes: 3, group: 'agenda' },
        { n: 2, votes: 1, group: 'fill' },
      ]),
      orderedClaimSeeds: seeds(1, 2),
      agendaLeadCount: 0,
      sourceByHex: NO_SOURCES,
      pageVoteTotalFor: votes({ 1: 3, 2: 1 }),
    });
    expect(result).toBe('order_bug');
  });

  it('uses gaia counts past the 10th row to place the boundary rows', () => {
    // Claim 11 (page's 11th) gained votes in gaia's read and enters the top 10.
    const all = seeds(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11);
    const pageCounts = Object.fromEntries(all.map((_, i) => [i + 1, 100 - i]));
    const gaiaOrder = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 10];
    const gaiaVotes: Record<number, number> = { ...pageCounts, 11: 92 };
    const result = classifyMismatch({
      gaia: gaiaRows(gaiaOrder.map(n => ({ n, votes: gaiaVotes[n] }))),
      orderedClaimSeeds: all,
      agendaLeadCount: 0,
      sourceByHex: NO_SOURCES,
      pageVoteTotalFor: votes(pageCounts),
    });
    expect(result).toBe('vote_drift');
  });
});

describe('tieAtDiff', () => {
  it('is true when the two rows at the first difference carry the same count', () => {
    const gaia = gaiaRows([
      { n: 2, votes: 5 },
      { n: 1, votes: 5 },
    ]);
    expect(tieAtDiff({ pageTop: seeds(1, 2), gaia, firstDiffPosition: 1, pageVoteTotalFor: votes({}) })).toBe(true);
    const drift = gaiaRows([
      { n: 2, votes: 6 },
      { n: 1, votes: 5 },
    ]);
    expect(tieAtDiff({ pageTop: seeds(1, 2), gaia: drift, firstDiffPosition: 1, pageVoteTotalFor: votes({}) })).toBe(
      false
    );
  });
});

describe('pageOrderKind', () => {
  const ordered = seeds(1, 2, 3);
  it('votes: the top 10 is the vote order of the counts drawn with', () => {
    expect(
      pageOrderKind({
        pageTop: seeds(3, 1, 2),
        orderedClaimSeeds: ordered,
        agendaLeadCount: 0,
        sourceByHex: NO_SOURCES,
        voteTotalFor: votes({ 3: 9, 1: 4, 2: 1 }),
        changedAfterDraw: false,
      })
    ).toBe('votes');
  });

  it('best_fallback: no counts when drawn, so Best order', () => {
    expect(
      pageOrderKind({
        pageTop: seeds(1, 2, 3),
        orderedClaimSeeds: ordered,
        agendaLeadCount: 0,
        sourceByHex: NO_SOURCES,
        voteTotalFor: null,
        changedAfterDraw: false,
      })
    ).toBe('best_fallback');
  });

  it('changed_after_draw: the held order changed, or the rows are neither order', () => {
    const base = {
      orderedClaimSeeds: ordered,
      agendaLeadCount: 0,
      sourceByHex: NO_SOURCES,
      voteTotalFor: votes({ 3: 9, 1: 4, 2: 1 }),
    };
    expect(pageOrderKind({ ...base, pageTop: seeds(3, 1, 2), changedAfterDraw: true })).toBe('changed_after_draw');
    expect(pageOrderKind({ ...base, pageTop: seeds(2, 3, 1), changedAfterDraw: false })).toBe('changed_after_draw');
  });
});

describe('compareFeaturedCache', () => {
  const row = (n: number, itemPosition: number, spaceId = SPACE, sectionTopicId = TOPIC) => ({
    spaceId,
    sectionTopicId,
    entityId: hex(n),
    itemPosition,
  });

  it('matches the pair slot by claim id, in item order', () => {
    const rows = [row(2, 2), row(1, 1), row(9, 1, OTHER_SPACE)];
    expect(compareFeaturedCache({ pageTop: seeds(1, 2, 3), rows, topicId: TOPIC, spaceId: SPACE })).toEqual({
      outcome: 'match',
      firstDiffPosition: null,
      slotInCache: true,
    });
  });

  it('mismatch at the first differing position', () => {
    const rows = [row(1, 1), row(3, 2)];
    expect(compareFeaturedCache({ pageTop: seeds(1, 2), rows, topicId: TOPIC, spaceId: SPACE })).toMatchObject({
      outcome: 'mismatch',
      firstDiffPosition: 2,
    });
  });

  it('not_cached when the pair has no slot, unavailable when the read failed or was empty; neither is a mismatch', () => {
    expect(
      compareFeaturedCache({ pageTop: seeds(1), rows: [row(1, 1, OTHER_SPACE)], topicId: TOPIC, spaceId: SPACE })
        .outcome
    ).toBe('not_cached');
    expect(compareFeaturedCache({ pageTop: seeds(1), rows: null, topicId: TOPIC, spaceId: SPACE }).outcome).toBe(
      'unavailable'
    );
    expect(compareFeaturedCache({ pageTop: seeds(1), rows: [], topicId: TOPIC, spaceId: SPACE }).outcome).toBe(
      'unavailable'
    );
  });
});

describe('isFeaturedInSpace', () => {
  const featuredRel = (spaceId: string, isDeleted = false) =>
    ({
      type: { id: TAG_PROPERTY_ID },
      toEntity: { id: FEATURED_TAG_ID },
      spaceId,
      isDeleted,
    }) as never;

  it('is true only for a live Featured tag written in this space', () => {
    expect(isFeaturedInSpace({ relations: [featuredRel(SPACE)] }, SPACE)).toBe(true);
    expect(isFeaturedInSpace({ relations: [featuredRel(OTHER_SPACE)] }, SPACE)).toBe(false);
    expect(isFeaturedInSpace({ relations: [featuredRel(SPACE, true)] }, SPACE)).toBe(false);
    expect(isFeaturedInSpace(null, SPACE)).toBe(false);
  });
});

describe('hasLocalEditsFor', () => {
  const value = (entityId: string, isLocal: boolean, hasBeenPublished: boolean) =>
    ({ entity: { id: entityId }, isLocal, hasBeenPublished }) as never;
  const relation = (from: string, to: string, isLocal: boolean, hasBeenPublished: boolean) =>
    ({ fromEntity: { id: from }, toEntity: { id: to }, isLocal, hasBeenPublished }) as never;

  it('finds unpublished local values or relations on the topic or a compared claim', () => {
    expect(hasLocalEditsFor({ values: [value(hex(2), true, false)], relations: [], entityIds: [TOPIC, hex(2)] })).toBe(
      true
    );
    expect(
      hasLocalEditsFor({ values: [], relations: [relation(TOPIC, hex(99), true, false)], entityIds: [TOPIC] })
    ).toBe(true);
  });

  it('ignores published or remote data and other entities', () => {
    expect(
      hasLocalEditsFor({
        values: [value(hex(2), true, true), value(hex(2), false, false), value(hex(7), true, false)],
        relations: [relation(hex(8), hex(9), true, false)],
        entityIds: [TOPIC, hex(2)],
      })
    ).toBe(false);
  });
});
