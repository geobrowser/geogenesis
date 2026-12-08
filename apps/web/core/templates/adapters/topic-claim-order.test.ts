import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { describe, expect, it } from 'vitest';

import type { ExploreFeedItem } from '~/core/explore/explore-card-item';
import type { Entity, Relation } from '~/core/types';

import fixture from '../fixtures/topic-claim-order.fixture.json';
import {
  type RecentAgendaClaim,
  agendaClaimsForTopic,
  compareAgendaClaimNames,
  pinAgendaClaims,
} from './recent-agenda-claims';
import {
  LINKED_CLAIMS_STORE_WINDOW,
  type TopicClaimSeedReads,
  buildTopicClaimSeeds,
  computeTopicClaimOrder,
  nameDirectClaimsLikeStore,
} from './topic-claim-order';
import { buildOrderedClaimSeeds, keepTaggedItems } from './topic-template-queries';

const TOPIC = '90ff85ca38574b39ad441fe5f01b34ac';
const SPACE = '89bd89bf28ff8a0963faf92a8c905e20';
const OTHER_TOPIC = '4582fbbee28a16589154f7e36f1ee3c5';
const hex = (n: number) => n.toString(16).padStart(32, '0');
const [A, B, C, D, E, F, G, H, J, K, L, X] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(hex);

function item(id: string, extra: Partial<ExploreFeedItem> = {}): ExploreFeedItem {
  return {
    entityId: id,
    spaceId: SPACE,
    title: `Item ${id.slice(-2)}`,
    debateClaim: null,
    ...extra,
  } as ExploreFeedItem;
}

function entity(id: string, name: string | null): Entity {
  return { id, name, values: [], spaces: [SPACE], relations: [], types: [] } as unknown as Entity;
}

function relation(toId: string, name: string | null): Relation {
  return { toEntity: { id: toId, name }, toSpaceId: SPACE } as unknown as Relation;
}

function agendaClaim(id: string, listedAt: number, name = `Agenda ${id.slice(-2)}`, topic = TOPIC): RecentAgendaClaim {
  return { id, name, spaceIds: [SPACE], topicSpaces: new Map([[topic, new Set([SPACE])]]), listedAt };
}

/** Every source at once. X is in Best but the space did not tag it; G is a debate with no claim. */
function reads(overrides: Partial<TopicClaimSeedReads> = {}): TopicClaimSeedReads {
  return {
    spaceId: SPACE,
    topicId: TOPIC,
    bestClaims: [item(A), item(X), item(B)],
    topClaims: [item(B), item(C)],
    bestDebates: [item(D, { debateClaim: { entityId: E, name: 'Debated E' } as never }), item(G)],
    debatesFromSpaceFeed: false,
    taggedInSpace: new Set([A, B, C, D, G]),
    isTaggedLoading: false,
    linkedClaims: [entity(H, 'Linked H'), entity(A, 'Linked A')],
    directClaimRels: [relation(F, 'Direct F'), relation(J, '')],
    // B is ranked by Best, K is not, L is another topic's.
    recentAgendaClaims: [agendaClaim(K, 100), agendaClaim(B, 100), agendaClaim(L, 200, 'Other', OTHER_TOPIC)],
    viewerLinkedClaims: [],
    ...overrides,
  };
}

const ids = (seeds: readonly { id: string }[]) => seeds.map(seed => seed.id);
const VOTES: Record<string, number> = { [K]: 5, [B]: 1, [C]: 3, [H]: 3 };
const voteTotalFor = (id: string) => VOTES[id] ?? 0;

describe('buildTopicClaimSeeds', () => {
  it('merges every source once, agenda claims first, and names the read each came from', () => {
    const { seeds, agendaLeadCount, sourceByHex, bestDebates } = buildTopicClaimSeeds(reads());
    // B leads as Best-ranked agenda claim, K follows (unranked); then Best, Top, debate, linked, relation.
    expect(ids(seeds)).toEqual([B, K, A, C, E, H, F]);
    expect(agendaLeadCount).toBe(2);
    expect(ids(seeds).map(id => sourceByHex.get(id))).toEqual([
      'best',
      'agenda',
      'best',
      'top',
      'debate',
      'linked',
      'relation',
    ]);
    expect(bestDebates.map(row => row.entityId)).toEqual([D, G]);
    // The seed shape is unchanged: no source or group on it.
    expect(Object.keys(seeds[0]).sort()).toEqual(['id', 'spaceId', 'title']);
  });

  describe('tag check', () => {
    it('keeps only the rows the space tagged, once the check has answered', () => {
      const { seeds } = buildTopicClaimSeeds(reads());
      expect(ids(seeds)).not.toContain(X);
    });

    it('holds every feed row back while the check loads', () => {
      const { seeds, sourceByHex } = buildTopicClaimSeeds(reads({ taggedInSpace: null, isTaggedLoading: true }));
      // No Best, Top or debate rows: the agenda claims are made from their agenda rows.
      expect(ids(seeds)).toEqual([B, K, H, A, F]);
      expect(sourceByHex.get(B)).toBe('agenda');
    });

    it('keeps every feed row when the check failed', () => {
      const { seeds } = buildTopicClaimSeeds(reads({ taggedInSpace: null, isTaggedLoading: false }));
      expect(ids(seeds)).toEqual([B, K, A, X, C, E, H, F]);
    });

    it('does not check debates that came from the space feed', () => {
      const tagged = new Set([A, B, C]);
      expect(ids(buildTopicClaimSeeds(reads({ taggedInSpace: tagged })).seeds)).not.toContain(E);
      const fromSpace = buildTopicClaimSeeds(reads({ taggedInSpace: tagged, debatesFromSpaceFeed: true }));
      expect(ids(fromSpace.seeds)).toContain(E);
      expect(fromSpace.bestDebates.map(row => row.entityId)).toEqual([D, G]);
    });
  });

  it('gives the server prefetch the same seeds as the glue it replaced', () => {
    // The prefetch's reads: checked feeds, no linked or viewer claims.
    const prefetchReads = reads({ linkedClaims: [] });
    const tagged = prefetchReads.taggedInSpace;
    const before = buildOrderedClaimSeeds({
      spaceId: SPACE,
      bestClaims: keepTaggedItems(prefetchReads.bestClaims, tagged, false),
      topClaims: keepTaggedItems(prefetchReads.topClaims, tagged, false),
      bestDebates: keepTaggedItems(prefetchReads.bestDebates, tagged, false),
      linkedClaims: [],
      directClaimRels: prefetchReads.directClaimRels,
      agendaClaims: agendaClaimsForTopic(prefetchReads.recentAgendaClaims, TOPIC, SPACE),
      viewerLinkedClaims: [],
    });
    const after = buildTopicClaimSeeds(prefetchReads).seeds;
    expect(after).toEqual(before);
    expect(ids(after)).toEqual([B, K, A, C, E, F]);
  });

  it('skips a title JS trims to nothing without claiming its id', () => {
    const { seeds, sourceByHex } = buildTopicClaimSeeds(
      reads({ bestClaims: [item(A, { title: '　﻿' })], recentAgendaClaims: [] })
    );
    // A's Best row is blank, so the linked claim seeds it.
    expect(sourceByHex.get(A)).toBe('linked');
    expect(seeds.find(seed => seed.id === A)?.title).toBe('Linked A');
  });
});

describe('computeTopicClaimOrder', () => {
  it('orders each group by votes, ties in merge order, with source and group per row', () => {
    const { ordered } = computeTopicClaimOrder({ ...reads(), voteTotalFor });
    expect(ordered.map(row => [row.seed.id, row.source, row.group, row.votes])).toEqual([
      [K, 'agenda', 'agenda', 5],
      [B, 'best', 'agenda', 1],
      [C, 'top', 'fill', 3],
      [H, 'linked', 'fill', 3],
      [A, 'best', 'fill', 0],
      [E, 'debate', 'fill', 0],
      [F, 'relation', 'fill', 0],
    ]);
  });

  it('keeps every agenda claim past the 40 cap', () => {
    const many = Array.from({ length: 45 }, (_, n) => agendaClaim(hex(100 + n), 100));
    const best = Array.from({ length: 30 }, (_, n) => item(hex(200 + n)));
    const { ordered, agendaLeadCount } = computeTopicClaimOrder({
      ...reads({ bestClaims: best, taggedInSpace: null, recentAgendaClaims: many }),
      voteTotalFor,
    });
    expect(agendaLeadCount).toBe(45);
    expect(ordered).toHaveLength(45);
    expect(ordered.every(row => row.group === 'agenda')).toBe(true);
  });

  it('caps at 40 when there are fewer agenda claims than that', () => {
    const agenda = [K, L, J].map(id => agendaClaim(id, 100));
    const best = Array.from({ length: 50 }, (_, n) => item(hex(200 + n)));
    const { ordered } = computeTopicClaimOrder({
      ...reads({ bestClaims: best, taggedInSpace: null, recentAgendaClaims: agenda }),
      voteTotalFor: () => 0,
    });
    expect(ordered).toHaveLength(40);
    expect(ordered.slice(0, 3).map(row => row.group)).toEqual(['agenda', 'agenda', 'agenda']);
    expect(ordered.slice(3).map(row => row.seed.id)).toEqual(best.slice(0, 37).map(row => row.entityId));
  });
});

describe('agenda name tie-break (shared fixture with gaia)', () => {
  const sortNames = (names: readonly string[], compare: (a: string, b: string) => number) => [...names].sort(compare);

  it('orders the fixture names as gaia does', () => {
    expect(sortNames(fixture.agendaNameOrder.shuffled, compareAgendaClaimNames)).toEqual(
      fixture.agendaNameOrder.expected
    );
  });

  it('catches the wrong rules: locale, full lowercasing, UTF-16 units', () => {
    const expected = fixture.agendaNameOrder.expected;
    const shuffled = fixture.agendaNameOrder.shuffled;
    expect(sortNames(shuffled, (a, b) => a.localeCompare(b, 'en-US'))).not.toEqual(expected);
    const unit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    expect(sortNames(shuffled, (a, b) => unit(a.toLowerCase(), b.toLowerCase()) || unit(a, b))).not.toEqual(expected);
    const lower = (s: string) => s.replace(/[A-Z]/g, c => c.toLowerCase());
    expect(sortNames(shuffled, (a, b) => unit(lower(a), lower(b)) || unit(a, b))).not.toEqual(expected);
  });

  it('agrees with the old localeCompare on the case ties seen in real agendas', () => {
    const pairs = [
      ['AI will take most jobs', 'Agreeing to disagree is fine'],
      ['AR-15s should be banned', 'Any gun can be misused'],
      ['The US should leave NATO', 'The partner should pay'],
      ['The West caused the war', 'The war will end in 2027'],
      ['The Electoral College should go', 'The blue wall holds'],
    ];
    for (const pair of pairs) {
      expect(sortNames(pair, compareAgendaClaimNames)).toEqual(sortNames(pair, (a, b) => a.localeCompare(b, 'en-US')));
    }
  });

  it('pins tied agenda claims in the fixture order, then by id, on the untrimmed name', () => {
    const pin = (claims: RecentAgendaClaim[]) =>
      pinAgendaClaims({
        seeds: [],
        agendaClaims: claims,
        bestIds: [],
        makeSeed: claim => ({ id: claim.id, name: claim.name }),
      });

    const named = fixture.agendaNameOrder.shuffled.map((name, n) => agendaClaim(hex(500 + n), 100, name));
    expect(pin(named).map(seed => seed.name)).toEqual(fixture.agendaNameOrder.expected);

    const idTies = fixture.agendaIdTieBreak.claims.map(claim => agendaClaim(claim.id, 100, claim.name));
    expect(ids(pin(idTies))).toEqual(fixture.agendaIdTieBreak.expectedIds);

    const untrimmed = fixture.agendaUntrimmedName.shuffled.map((name, n) => agendaClaim(hex(600 + n), 100, name));
    expect(pin(untrimmed).map(seed => seed.name)).toEqual(fixture.agendaUntrimmedName.expected);
  });

  it('lets Best rank and listedAt decide before the name', () => {
    const claims = [agendaClaim(A, 100, 'a'), agendaClaim(B, 200, 'z'), agendaClaim(C, 100, 'b')];
    const out = pinAgendaClaims({ seeds: [], agendaClaims: claims, bestIds: [C], makeSeed: claim => claim });
    expect(ids(out)).toEqual([C, B, A]);
  });
});

describe('JS trim set (shared fixture with gaia)', () => {
  it('lists exactly the code points String.prototype.trim strips', () => {
    const stripped: string[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      if (String.fromCodePoint(cp).trim() === '') stripped.push(`U+${cp.toString(16).toUpperCase().padStart(4, '0')}`);
    }
    expect(fixture.jsTrim.whitespace).toEqual(stripped);
  });

  it('trims each case as the browser does', () => {
    for (const { input, trimmed } of fixture.jsTrim.cases) expect(input.trim()).toBe(trimmed);
  });
});

describe('nameDirectClaimsLikeStore (own Claims named as the page store names them)', () => {
  const row = (n: number) => hex(0x100 + n);
  const nameInSpace = (value: string, isDeleted = false) => ({
    property: { id: SystemIds.NAME_PROPERTY },
    value,
    spaceId: SPACE,
    isDeleted,
  });
  /** The linked read's rows in server order, 1-based: row n has the API name `API n`. */
  function linkedRows(count: number, valuesByRow: Record<number, ReturnType<typeof nameInSpace>[]> = {}) {
    return Array.from({ length: count }, (_, i) => ({
      ...entity(row(i + 1), `API ${i + 1}`),
      values: (valuesByRow[i + 1] ?? []) as unknown as Entity['values'],
    }));
  }
  const names = (rels: readonly Relation[]) => rels.map(rel => rel.toEntity.name);

  it('holds the 40 rows and the 40 prefetched after them', () => {
    expect(LINKED_CLAIMS_STORE_WINDOW).toBe(80);
  });

  it('renames rows 1 and 80, but not row 81 or a target outside the read', () => {
    const rows = linkedRows(81, { 1: [nameInSpace('In space 1')], 81: [nameInSpace('In space 81')] });
    const rels = [
      relation(row(1), 'Ranked 1'),
      relation(row(80), 'Ranked 80'),
      relation(row(81), 'Ranked 81'),
      relation(A, 'Ranked A'),
    ];
    // Row 1 takes its Name in the space; row 80 has none there, so the API name.
    expect(names(nameDirectClaimsLikeStore(rels, rows))).toEqual(['In space 1', 'API 80', 'Ranked 81', 'Ranked A']);
  });

  it('skips a deleted Name in the space and prefers a non-empty one', () => {
    const rows = linkedRows(3, {
      1: [nameInSpace('Gone', true)],
      2: [nameInSpace(''), nameInSpace('Kept')],
    });
    const rels = [relation(row(1), 'Ranked 1'), relation(row(2), 'Ranked 2')];
    expect(names(nameDirectClaimsLikeStore(rels, rows))).toEqual(['API 1', 'Kept']);
  });

  it('blanks a target whose Name in the space is empty, so the seed step drops it', () => {
    const rows = linkedRows(2, { 1: [nameInSpace('')], 2: [nameInSpace('Named')] });
    const directClaimRels = nameDirectClaimsLikeStore(
      [relation(row(1), 'Ranked 1'), relation(row(2), 'Ranked 2')],
      rows
    );
    expect(names(directClaimRels)).toEqual(['', 'Named']);
    const { seeds } = buildTopicClaimSeeds(
      reads({
        bestClaims: [],
        topClaims: [],
        bestDebates: [],
        linkedClaims: [],
        recentAgendaClaims: [],
        directClaimRels,
      })
    );
    expect(seeds.map(seed => [seed.id, seed.title])).toEqual([[row(2), 'Named']]);
  });

  it('returns the same relation when the name does not change', () => {
    const rel = relation(row(1), 'API 1');
    expect(nameDirectClaimsLikeStore([rel], linkedRows(1))[0]).toBe(rel);
  });
});
