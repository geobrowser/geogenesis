import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import * as Effect from 'effect/Effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CLAIM_TYPE_ID, TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { DEBATE_TYPE_ID } from '~/core/debates/ontology';

import { NEWS_STORY_TYPE_ID } from './explore-constants';
import { claimsRequireDebateTagFilter } from './explore-debate-tag-filter';
import { BEST_FEED_VERSION } from './for-you/feed-version';

/**
 * The graph is mocked at `graphql()` — the single boundary every sort's fetcher goes through —
 * so a test can hand the feed an exact sequence of windows. `graphql` resolves to whatever its
 * `decoder` would have produced, which is the page shape below, so the mock returns that directly.
 */
const windows = vi.hoisted(() => ({
  queue: [] as unknown[],
  calls: 0,
  /**
   * What each call actually asked the graph for. Kept because the interesting half of this module
   * is what it *sends*: a mock that only feeds rows back cannot tell whether the debate-tag clause
   * still reaches the query, so every one of these tests would go on passing if the gate silently
   * stopped being forwarded.
   */
  variables: [] as Record<string, unknown>[],
  operations: [] as string[],
  responder: null as null | ((operation: string, variables: Record<string, unknown>) => unknown),
  /**
   * Hand each response to the fetcher's own `decoder`, as the real client does, instead of
   * returning it as the decoded page. For responses shaped like the graph's raw reply.
   */
  decode: false,
}));

vi.mock('~/core/io/graphql-client', () => ({
  graphql: ({
    query,
    variables,
    decoder,
  }: {
    query: any;
    variables: Record<string, unknown>;
    decoder: (data: unknown) => unknown;
  }) => {
    const operation =
      query.definitions.find((definition: any) => definition.kind === 'OperationDefinition')?.name?.value ?? '';
    windows.operations.push(operation);
    const respond = (data: unknown) => Effect.succeed(windows.decode ? decoder(data) : data);
    if (windows.responder) {
      windows.calls += 1;
      windows.variables.push(variables);
      return respond(windows.responder(operation, variables));
    }
    const next = windows.queue[Math.min(windows.calls, windows.queue.length - 1)];
    windows.calls += 1;
    windows.variables.push(variables);
    return respond(next);
  },
}));

// Only reached when a wallet is passed, which most cases do not do; mocked so the module graph
// does not pull the subgraph client in.
const viewer = vi.hoisted(() => ({ profileLookups: 0, requestLookups: [] as [string, string][] }));
vi.mock('~/core/io/subgraph', () => ({
  fetchProfile: () => {
    viewer.profileLookups += 1;
    return Effect.succeed({ spaceId: 'profile-space' });
  },
}));
vi.mock('~/core/io/subgraph/fetch-proposed-members', () => ({
  fetchActiveMemberRequest: async (spaceId: string, memberSpaceId: string) => {
    viewer.requestLookups.push([spaceId, memberSpaceId]);
    return { isVotingEnded: false };
  },
}));

const { ExploreSpaceScopeUnresolvedError, fetchExploreFeed } = await import('./fetch-explore-feed');
const { composeExploreRows, emptyExploreRowLedger } = await import('./explore-rows');
const { encodeExploreForYouCursor } = await import('./explore-window-cursor');

const SPACE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

const browse = {
  featured: [{ id: SPACE, name: 'Space', image: null }],
  editorOf: [],
  memberOf: [],
  documentationImage: null,
  personalSpaceId: null,
} as never;

/**
 * One card-shaped entity carrying the given types. Cast rather than fully built: `Entity` has a
 * dozen fields the feed never reads for this, and spelling them out would obscure the one thing
 * each fixture is about — which types the row lands on.
 */
function entity(id: string, ...typeIds: string[]) {
  return {
    id,
    name: `entity-${id}`,
    description: null,
    spaces: [SPACE],
    types: typeIds.map(typeId => ({ id: typeId, name: null })),
    values: [],
    relations: typeIds.map(typeId => ({
      id: `rel-${id}-${typeId}`,
      spaceId: SPACE,
      type: { id: SystemIds.TYPES_PROPERTY },
      toEntity: { id: typeId, name: null, types: [], values: [] },
    })),
    commentCount: 0,
    createdAt: '1780000000',
  } as never;
}

function windowOf(entities: unknown[], opts: { hasNextPage: boolean; endCursor: string | null }) {
  return { entities, endCursor: opts.endCursor, hasNextPage: opts.hasNextPage };
}

const feedArgs = {
  browse,
  sort: 'best' as const,
  time: 'all' as const,
  spaceFilterIds: null,
  cursor: null,
  memberOrEditorSpaceIds: [],
  typeIds: [CLAIM_TYPE_ID],
  requireDebateTagOnClaims: true,
};

beforeEach(() => {
  windows.queue = [];
  windows.calls = 0;
  windows.variables = [];
  windows.operations = [];
  windows.responder = null;
  windows.decode = false;
  viewer.profileLookups = 0;
  viewer.requestLookups = [];
});

/**
 * The clause has to survive the trip into every sort's query, and each sort composes it
 * differently — Best sends it as the whole `filter`, while New and Top spread it into the one
 * `buildFeedFilter` builds. The `or` key is the part that is the gate, so that is what these
 * compare, and it is the same assertion for all three.
 *
 * Worth pinning rather than reading: `buildFeedFilter(args)` picks the flag off the args object it
 * is handed, so a sort that forgets to pass it through fails silently and completely — the feed
 * just goes back to serving every claim.
 */
describe('the debate-tag clause reaching the query', () => {
  const sorts = ['best', 'new', 'top'] as const;

  function sentFilter() {
    return windows.variables[0]?.filter as { or?: unknown } | undefined;
  }

  it.each(sorts)('is sent for the %s sort when the caller asks for it', async sort => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, sort });

    // Compared against the module that builds it, so the space-scoping travels too: a clause that
    // arrived unscoped would be an open gate, which is the thing the scoping exists to prevent.
    expect(sentFilter()?.or).toEqual(claimsRequireDebateTagFilter([SPACE]).or);
  });

  it.each(sorts)('is absent for the %s sort when it is not asked for', async sort => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, sort, requireDebateTagOnClaims: false });

    // The activity feed shares this fetcher and must keep seeing untagged claims.
    expect(sentFilter()?.or).toBeUndefined();
  });
});

describe('a contextual entity scope', () => {
  const sorts = ['best', 'new', 'top'] as const;
  const entityFilter = { id: { is: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' } };

  it.each(sorts)('is composed into the %s query', async sort => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, sort, entityFilter });

    const filter = windows.variables[0]?.filter as { and?: unknown[] } | undefined;
    expect(filter?.and).toContainEqual(entityFilter);
  });
});

/**
 * GEO-2835 review. Best cannot filter by type in the query (GEO-2793), so it filters the window
 * here — and with the debate-tag gate applied, a Claim-only selection can match nothing in a
 * window while the connection still reports another page.
 *
 * An empty page that carries a cursor is not a pause: the client's sentinel has an 8000px
 * rootMargin, so with nothing rendered it stays intersecting and refires as soon as the request
 * settles. That is an unbounded loop of round trips that get slower with depth.
 */
describe('a window with nothing servable in it', () => {
  it('scans on rather than returning an empty page', async () => {
    windows.queue = [
      // Nothing a Claim-only selection can use...
      windowOf([entity('n1', NEWS_STORY_TYPE_ID)], { hasNextPage: true, endCursor: 'c1' }),
      windowOf([entity('n2', NEWS_STORY_TYPE_ID)], { hasNextPage: true, endCursor: 'c2' }),
      // ...until this one.
      windowOf([entity('c3', CLAIM_TYPE_ID)], { hasNextPage: true, endCursor: 'c3' }),
    ];

    const result = await fetchExploreFeed(feedArgs);

    expect(result.items.map(i => i.entityId)).toEqual(['c3']);
    expect(windows.calls).toBe(3);
  });

  it('never hands back a cursor on an empty page, which is what made it spin', async () => {
    // Every window is unusable and the connection always claims another page — the shape the
    // ranked feed really produces past the last tagged claim.
    windows.queue = [windowOf([entity('n1', NEWS_STORY_TYPE_ID)], { hasNextPage: true, endCursor: 'c1' })];

    const result = await fetchExploreFeed(feedArgs);

    expect(result.items).toEqual([]);
    expect(result.nextCursor).toBeNull();
  });

  it('bounds how many windows one request will look at', async () => {
    windows.queue = [windowOf([entity('n1', NEWS_STORY_TYPE_ID)], { hasNextPage: true, endCursor: 'c1' })];

    await fetchExploreFeed(feedArgs);

    // The first window plus the scan budget's worth, and no more. Without a bound this is the
    // request that ran for 81 seconds.
    expect(windows.calls).toBeLessThanOrEqual(7);
  });

  it('stops at a genuine end of feed without spending the budget', async () => {
    windows.queue = [windowOf([entity('n1', NEWS_STORY_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    const result = await fetchExploreFeed(feedArgs);

    expect(result.items).toEqual([]);
    expect(result.nextCursor).toBeNull();
    // `hasNextPage: false` is the connection saying there is nothing further; scanning past that
    // would be asking a question already answered.
    expect(windows.calls).toBe(1);
  });
});

describe('a window that does have rows', () => {
  it('serves them and keeps paging, without extra fetches', async () => {
    windows.queue = [
      windowOf([entity('c1', CLAIM_TYPE_ID), entity('c2', CLAIM_TYPE_ID)], {
        hasNextPage: true,
        endCursor: 'next',
      }),
    ];

    const result = await fetchExploreFeed(feedArgs);

    expect(result.items.map(i => i.entityId)).toEqual(['c1', 'c2']);
    expect(result.nextCursor).not.toBeNull();
    expect(windows.calls).toBe(1);
  });
});

/**
 * GEO-2885. Best used to filter by type in this module, on whatever the window happened to
 * contain. Measured on production, Best's 66-row window holds Claim 47 / Debate 15 /
 * News story 3 / Bounty 1 — so a News-story-only page yielded 3 of the 22 it wanted. With
 * gaia #933 the server can do it exactly, so a type selection now goes to the by-type
 * connection.
 */
/**
 * The type selection matches an entity carrying *any* selected type, so it cannot keep out a Claim
 * that is also a News story. The exclusion drops those rows in every sort, after the query.
 */
describe('an excluded type', () => {
  it.each(['best', 'new', 'top'] as const)('drops an entity carrying it on %s, whatever else it is', async sort => {
    windows.queue = [
      windowOf([entity('c1', CLAIM_TYPE_ID, NEWS_STORY_TYPE_ID), entity('c2', CLAIM_TYPE_ID)], {
        hasNextPage: false,
        endCursor: null,
      }),
    ];

    const result = await fetchExploreFeed({ ...feedArgs, sort, excludeTypeIds: [NEWS_STORY_TYPE_ID] });

    expect(result.items.map(i => i.entityId)).toEqual(['c2']);
  });

  it('keeps every row when nothing is excluded', async () => {
    windows.queue = [
      windowOf([entity('c1', CLAIM_TYPE_ID, NEWS_STORY_TYPE_ID), entity('c2', CLAIM_TYPE_ID)], {
        hasNextPage: false,
        endCursor: null,
      }),
    ];

    const result = await fetchExploreFeed({ ...feedArgs, sort: 'new' });

    expect(result.items.map(i => i.entityId).sort()).toEqual(['c1', 'c2']);
  });
});

describe('New filters by type in the query, without the block exclusion (GEO-3703)', () => {
  const hasBlockExclusion = (filter: unknown) => JSON.stringify(filter).includes('2ff7ea098b9e50bc9be78a0cafa268d0');

  it('sends the selection and drops the system/block exclusion beside it', async () => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    const result = await fetchExploreFeed({ ...feedArgs, sort: 'new', typeIds: [CLAIM_TYPE_ID] });

    expect(windows.variables[0]?.typeIds).toEqual({ in: [CLAIM_TYPE_ID] });
    expect(hasBlockExclusion(windows.variables[0]?.filter)).toBe(false);
    expect(result.items.map(i => i.entityId)).toEqual(['c1']);
  });

  it('keeps the exclusion when nothing narrows the types', async () => {
    windows.queue = [windowOf([entity('n1', NEWS_STORY_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, sort: 'new', typeIds: [] });

    expect(windows.variables[0]?.typeIds).toBeUndefined();
    expect(hasBlockExclusion(windows.variables[0]?.filter)).toBe(true);
  });
});

describe('a type selection filters server-side (GEO-2885)', () => {
  const sent = () => windows.variables[0] ?? {};

  it('sends the selected types, rather than filtering the window here', async () => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, sort: 'best', typeIds: [CLAIM_TYPE_ID] });

    expect(sent().typeIds).toEqual([CLAIM_TYPE_ID]);
  });

  it('caps each type at offset + first, the smallest provably exact value', async () => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, sort: 'best', typeIds: [CLAIM_TYPE_ID] });

    // Anything smaller truncates a type's candidate list before the global ordering and the
    // page silently returns short — the same class of bug this path exists to remove.
    expect(sent().maxPerType).toBe((sent().offset as number) + (sent().first as number));
  });

  it('grows the cap as it pages deeper', async () => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: true, endCursor: '66' })];

    // Second window: the cursor carries the server offset, so the cap must move with it. A
    // fixed cap would be exact on page one and short on every page after it, which is the
    // failure mode most likely to ship unnoticed.
    await fetchExploreFeed({ ...feedArgs, sort: 'best', typeIds: [CLAIM_TYPE_ID], cursor: 'w1:0:66' });

    expect(sent().offset).toBe(66);
    expect(sent().maxPerType).toBe(66 + (sent().first as number));
  });

  it('keeps the untyped walk when nothing is ticked', async () => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, sort: 'best', typeIds: [] });

    // The by-type connection matches nothing without `typeIds`, and with no type argument the
    // untyped ranked walk is the right plan anyway (GEO-2793).
    expect(sent().typeIds).toBeUndefined();
    expect(sent().maxPerType).toBeUndefined();
    expect(sent()).toHaveProperty('after');
  });

  it('still forwards the debate-tag gate on the type-filtered path', async () => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, sort: 'best', typeIds: [CLAIM_TYPE_ID] });

    // Easy to lose when swapping the document: the gate is an argument, not part of the
    // connection, so nothing would fail loudly if it stopped being sent.
    expect((sent().filter as { or?: unknown } | undefined)?.or).toEqual(claimsRequireDebateTagFilter([SPACE]).or);
  });
});

describe('a window reorder (GEO-3140 For you, GEO-3144 interleaving)', () => {
  const claims = Array.from({ length: 30 }, (_, i) => entity(`c${i}`, CLAIM_TYPE_ID));

  it("names Best's version when nothing replaces it", async () => {
    windows.queue = [windowOf(claims, { hasNextPage: false, endCursor: null })];
    const result = await fetchExploreFeed({ ...feedArgs, typeIds: [CLAIM_TYPE_ID] });
    expect(result.feed).toEqual({ name: 'best', version: BEST_FEED_VERSION });
  });

  it("serves the reordered window, through Best's own diversity pass, under the reorder's name", async () => {
    windows.queue = [windowOf(claims, { hasNextPage: false, endCursor: null })];
    const seen: string[][] = [];
    const result = await fetchExploreFeed({
      ...feedArgs,
      typeIds: [CLAIM_TYPE_ID],
      reorderWindow: async (rows, { windowKey, arrange }) => {
        seen.push([windowKey, ...rows.map(r => r.entityId)]);
        return { rows: arrange([...rows].reverse()), feed: { name: 'for-you', version: 'for-you-1.0+web.1' } };
      },
    });
    expect(seen[0]?.slice(0, 2)).toEqual(['', 'c0']);
    expect(result.feed).toEqual({ name: 'for-you', version: 'for-you-1.0+web.1' });
    expect(result.items[0]?.entityId).toBe('c29');
    expect(result.items).toHaveLength(22);
  });

  it('cuts later pages from the same reordered window, without repeats', async () => {
    windows.queue = [windowOf(claims, { hasNextPage: false, endCursor: null })];
    const reorderWindow = async (rows: { entityId: string }[]) => ({
      rows: [...rows].reverse() as never,
      feed: { name: 'for-you' as const, version: 'v' },
    });
    const first = await fetchExploreFeed({ ...feedArgs, typeIds: [CLAIM_TYPE_ID], reorderWindow });
    const second = await fetchExploreFeed({
      ...feedArgs,
      typeIds: [CLAIM_TYPE_ID],
      reorderWindow,
      cursor: first.nextCursor,
    });
    const all = [...first.items, ...second.items].map(i => i.entityId);
    expect(new Set(all).size).toBe(30);
  });

  it('falls back to Best when the reorder declines', async () => {
    windows.queue = [windowOf(claims, { hasNextPage: false, endCursor: null })];
    const result = await fetchExploreFeed({ ...feedArgs, typeIds: [CLAIM_TYPE_ID], reorderWindow: async () => null });
    expect(result.feed?.name).toBe('best');
    expect(result.items[0]?.entityId).toBe('c0');
  });

  it('is not consulted on New', async () => {
    windows.queue = [windowOf(claims, { hasNextPage: false, endCursor: null })];
    const reorderWindow = vi.fn();
    const result = await fetchExploreFeed({ ...feedArgs, sort: 'new', typeIds: [CLAIM_TYPE_ID], reorderWindow });
    expect(reorderWindow).not.toHaveBeenCalled();
    expect(result.feed).toBeUndefined();
  });
});

describe("a topic page's feed from the ranked topic table (GEO-3092)", () => {
  const PAGE_TOPIC = 'cccccccccccccccccccccccccccccccc';
  const SELECTED_TOPIC = 'dddddddddddddddddddddddddddddddd';
  const topicArgs = {
    ...feedArgs,
    requireDebateTagOnClaims: false,
    rankedTopicIds: [PAGE_TOPIC, SELECTED_TOPIC],
    entityFilter: { id: { is: 'top-only' } },
  };

  it.each(['best', 'new'] as const)('asks for %s order over entities carrying every topic', async sort => {
    windows.queue = [windowOf([entity('t1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: '1' })];

    await fetchExploreFeed({ ...topicArgs, sort });

    expect(windows.operations).toEqual(['ExploreTopicFeedConnection']);
    expect(windows.variables[0]).toMatchObject({
      topicIds: [PAGE_TOPIC, SELECTED_TOPIC],
      typeIds: [CLAIM_TYPE_ID],
      spaceIds: [SPACE],
      sortBy: sort,
      offset: 0,
      debateTaggedClaims: false,
    });
    // Below `offset + first` a window comes back short.
    const sent = windows.variables[0] as { first: number; maxPerTopic: number };
    expect(sent.maxPerTopic).toBe(sent.first);
    // The table already holds exactly the topic population; the relation filter is Top's.
    expect(windows.variables[0]).not.toHaveProperty('filter');
  });

  it("forwards the caller's debate-tag rule to the walk rather than filtering after it", async () => {
    windows.queue = [windowOf([entity('t1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: '1' })];

    await fetchExploreFeed({ ...topicArgs, requireDebateTagOnClaims: true });

    expect(windows.variables[0]).toMatchObject({ debateTaggedClaims: true });
  });

  it('keeps New in the order the table returns, and pages on by offset', async () => {
    const ids = Array.from({ length: 31 }, (_, index) => `n${index.toString().padStart(2, '0')}`);
    // The table's own order, by offset: one full window of 30, then the last row.
    windows.responder = (_operation, variables) => {
      const offset = Number(variables.offset);
      const rows = ids.slice(offset, offset + Number(variables.first));
      const end = offset + rows.length;
      return windowOf(
        rows.map(id => entity(id, CLAIM_TYPE_ID)),
        { hasNextPage: rows.length === variables.first, endCursor: String(end) }
      );
    };

    const pages: string[][] = [];
    const offsets: unknown[] = [];
    const caps: unknown[] = [];
    let cursor: string | null = null;
    do {
      windows.variables = [];
      const page = await fetchExploreFeed({ ...topicArgs, sort: 'new', cursor });
      pages.push(page.items.map(item => item.entityId));
      offsets.push(...windows.variables.map(variables => variables.offset));
      caps.push(...windows.variables.map(variables => variables.maxPerTopic));
      cursor = page.nextCursor;
    } while (cursor && pages.length < 5);

    expect(pages.flat()).toEqual(ids);
    expect(pages[0]).toHaveLength(22);
    // The rest of the first window is cut from it again; the next window starts at offset 30.
    expect(offsets).toEqual([0, 0, 30]);
    // A cap below `offset + first` would leave the deeper window short.
    expect(caps).toEqual([30, 30, 60]);
  });

  describe("through the connection's own decoder", () => {
    /** A valid entity id; the decoder drops a node whose ids are not. */
    const hexId = (prefix: string, index: number) => `${prefix}${index.toString(16).padStart(31, '0')}`;

    /** One node as the graph returns it: a named Claim typed in the feed's space. */
    function rawNode(id: string) {
      return {
        id,
        name: `entity-${id}`,
        description: null,
        spaceIds: [SPACE],
        createdAt: '1780000000',
        backlinks: { totalCount: 0 },
        types: [{ id: CLAIM_TYPE_ID, name: 'Claim' }],
        valuesList: [],
        relationsList: [
          {
            id: `f${id.slice(1)}`,
            spaceId: SPACE,
            position: null,
            verified: null,
            entityId: `d${id.slice(1)}`,
            fromEntity: { id, name: `entity-${id}` },
            toEntity: { id: CLAIM_TYPE_ID, name: 'Claim', types: [], valuesList: [] },
            toSpaceId: null,
            type: { id: SystemIds.TYPES_PROPERTY, name: 'Types' },
          },
        ],
      };
    }

    /** The table's raw reply for an offset window over `rows`; `null` is a node that won't decode. */
    function serveRaw(rows: Array<string | null>) {
      windows.decode = true;
      windows.responder = (_operation, variables) => {
        const offset = Number(variables.offset);
        const nodes = rows.slice(offset, offset + Number(variables.first));
        return {
          entitiesRankedForTopicsConnection: { nodes: nodes.map(id => (id === null ? { id: null } : rawNode(id))) },
        };
      };
    }

    async function scroll() {
      const pages: string[][] = [];
      const offsets: unknown[] = [];
      let cursor: string | null = null;
      do {
        windows.variables = [];
        const page = await fetchExploreFeed({ ...topicArgs, sort: 'new', cursor });
        pages.push(page.items.map(item => item.entityId));
        offsets.push(...windows.variables.map(variables => variables.offset));
        cursor = page.nextCursor;
      } while (cursor && pages.length < 6);
      return { pages, offsets, endedWithCursor: cursor !== null };
    }

    it('pages past a full window, and counts a node it could not decode toward the next offset', async () => {
      // 30 is New's window. Row 5 does not decode, so the first window yields 29 cards from 30 nodes.
      const ids = Array.from({ length: 35 }, (_, index) => hexId('e', index));
      serveRaw(ids.map((id, index) => (index === 5 ? null : id)));

      const { pages, offsets, endedWithCursor } = await scroll();

      const expected = ids.filter((_, index) => index !== 5);
      expect(pages.flat()).toEqual(expected);
      // Offset 29 would serve row 29 twice; the next window starts at the 30th node, not the 29th card.
      expect(offsets).toContain(30);
      expect(offsets).not.toContain(29);
      expect(endedWithCursor).toBe(false);
    });

    it('ends the feed on a short window', async () => {
      const ids = [1, 2, 3].map(index => hexId('e', index));
      serveRaw(ids);

      const { pages, offsets } = await scroll();

      expect(pages).toEqual([ids]);
      expect(offsets).toEqual([0]);
    });

    it('serves an empty, finished page when the topic has nothing', async () => {
      serveRaw([]);

      const page = await fetchExploreFeed({ ...topicArgs, sort: 'new' });

      expect(page).toMatchObject({ items: [], nextCursor: null });
    });
  });

  it('leaves Top on its own query, scoped by the topic filter', async () => {
    windows.queue = [windowOf([entity('t1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...topicArgs, sort: 'top' });

    expect(windows.operations).not.toContain('ExploreTopicFeedConnection');
    expect(JSON.stringify(windows.variables[0]?.filter)).toContain('top-only');
  });
});

/**
 * The signed-out reader's whole visible scope is the Featured list, so these two cases — which
 * produce byte-identical empty pages today — are the difference between "nothing matched" and
 * "Explore is broken".
 */
describe('a visible space scope with nothing in it', () => {
  it('serves an empty page when the scope resolved and simply holds no space', async () => {
    const result = await fetchExploreFeed({
      ...feedArgs,
      browse: { featured: [], editorOf: [], memberOf: [], documentationImage: null, personalSpaceId: null } as never,
    });

    expect(result).toEqual({ items: [], nextCursor: null });
  });

  it('fails instead when the scope is empty because the Featured traversal failed', async () => {
    await expect(
      fetchExploreFeed({
        ...feedArgs,
        browse: {
          featured: [],
          editorOf: [],
          memberOf: [],
          documentationImage: null,
          personalSpaceId: null,
          featuredError: true,
        } as never,
      })
    ).rejects.toThrow(ExploreSpaceScopeUnresolvedError);
  });

  // A reader who *is* signed in still has their own spaces, which is why this bug only ever showed
  // itself logged out — and why a failed Featured list must not take their feed down with it.
  it('still serves the feed when Featured failed but the reader has spaces of their own', async () => {
    windows.queue = [windowOf([entity('a', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    const result = await fetchExploreFeed({
      ...feedArgs,
      browse: {
        featured: [],
        editorOf: [{ id: SPACE, name: 'Space', image: null }],
        memberOf: [],
        documentationImage: null,
        personalSpaceId: null,
        featuredError: true,
      } as never,
    });

    expect(result.items.map(item => item.entityId)).toEqual(['a']);
  });
});

// GEO-3070. Explore's Best opens on the highest-ranked debate whose video plays.
describe('leading Best with a playable debate', () => {
  // Debate entity ids are geo-chat debate ids, so they are real 32-hex ids here.
  const D1 = 'd1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1';
  const D2 = 'd2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2';
  const uuid = (hex: string) =>
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const mediaAsked: string[] = [];

  const withMedia = (processed: Record<string, boolean>, stills: string[] = []) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        mediaAsked.push(url);
        const id = Object.keys(processed).find(hex => url.includes(`/debates/${uuid(hex)}/media`));
        const artifacts = id && processed[id] ? [{ kind: 'final_video' }, ...stills.map(kind => ({ kind }))] : [];
        return new Response(JSON.stringify({ artifacts }), { status: 200 });
      })
    );

  const leadArgs = { ...feedArgs, typeIds: [CLAIM_TYPE_ID, DEBATE_TYPE_ID], leadWithPlayableDebate: true };
  const rankedWindow = () =>
    windowOf(
      [
        entity('c1', CLAIM_TYPE_ID),
        entity('c2', CLAIM_TYPE_ID),
        entity(D1, DEBATE_TYPE_ID),
        entity(D2, DEBATE_TYPE_ID),
      ],
      { hasNextPage: true, endCursor: 'next' }
    );

  beforeEach(() => {
    mediaAsked.length = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  it('puts the highest-ranked playable debate first, once', async () => {
    windows.queue = [rankedWindow()];
    withMedia({ [D1]: false, [D2]: true });

    const result = await fetchExploreFeed(leadArgs);
    const served = result.items.map(i => i.entityId);

    expect(served[0]).toBe(D2);
    expect(served.filter(id => id === D2)).toHaveLength(1);
    expect(served).toContain(D1);
  });

  it('serves the ranked order when no debate plays', async () => {
    windows.queue = [rankedWindow()];
    withMedia({ [D1]: false, [D2]: false });
    const ranked = (await fetchExploreFeed({ ...leadArgs, leadWithPlayableDebate: false })).items.map(i => i.entityId);

    windows.calls = 0;
    const result = await fetchExploreFeed(leadArgs);

    expect(result.items.map(i => i.entityId)).toEqual(ranked);
  });

  it('only reorders when asked: other feeds keep their ranked order and ask geo-chat nothing', async () => {
    windows.queue = [rankedWindow()];
    withMedia({ [D2]: true });

    await fetchExploreFeed({ ...leadArgs, leadWithPlayableDebate: false });
    await fetchExploreFeed({ ...leadArgs, sort: 'new' });

    expect(mediaAsked).toEqual([]);
  });

  it('leaves windows past the first alone', async () => {
    windows.queue = [rankedWindow()];
    withMedia({ [D2]: true });

    await fetchExploreFeed({ ...leadArgs, cursor: 'w1:0:next' });

    expect(mediaAsked).toEqual([]);
  });

  // GEO-3280. The card paints these before its own debate and media queries return.
  it("hands the lead debate's stills to the card, and only the lead's", async () => {
    windows.queue = [rankedWindow()];
    withMedia({ [D1]: true, [D2]: true }, ['speaker_still_slot_1', 'speaker_still_slot_2']);

    const result = await fetchExploreFeed(leadArgs);
    const [lead, ...rest] = result.items;

    expect(lead.entityId).toBe(D1);
    expect(lead.debatePosters).toEqual({
      slot1: expect.stringMatching(new RegExp(`/debates/${D1}/media/artifacts/speaker_still_slot_1/content$`)),
      slot2: expect.stringMatching(new RegExp(`/debates/${D1}/media/artifacts/speaker_still_slot_2/content$`)),
    });
    expect(rest.every(item => item.debatePosters === undefined)).toBe(true);
  });

  it('gives the lead no stills when geo-chat cut none', async () => {
    windows.queue = [rankedWindow()];
    withMedia({ [D2]: true });

    const result = await fetchExploreFeed(leadArgs);

    expect(result.items[0].entityId).toBe(D2);
    expect(result.items[0].debatePosters).toBeUndefined();
  });
});

/** GEO-3083. For you: the followed-topic stream mixed 3:1 with Best, both under Best's rules. */
describe('For you', () => {
  const TOPIC_A = '11111111111111111111111111111111';
  const TOPIC_B = '22222222222222222222222222222222';
  const forYouArgs = { ...feedArgs, typeIds: [CLAIM_TYPE_ID, DEBATE_TYPE_ID], forYouTopicIds: [TOPIC_A, TOPIC_B] };

  function claims(prefix: string, count: number) {
    return Array.from({ length: count }, (_, i) => entity(`${prefix}${i}`, CLAIM_TYPE_ID));
  }

  /** Stream pages as the decoder returns them. `gaps` are node indices that failed to decode. */
  function respond(
    topicEntities: unknown[],
    bestEntities: unknown[],
    topicOf: (id: string) => string = () => TOPIC_A,
    gaps: { topics?: number[]; best?: number[] } = {}
  ) {
    const followed = new Set((topicEntities as Array<{ id: string }>).map(e => e.id));
    const page = (
      all: unknown[],
      offset: number,
      first: number,
      gapAt: number[] = [],
      tagged: (id: string) => boolean
    ) => {
      const nodes = (all as Array<{ id: string }>).slice(offset, offset + first);
      const kept = nodes.map((e, i) => ({ e, i })).filter(({ i }) => !gapAt.includes(offset + i));
      return {
        entities: kept.map(({ e }) => e),
        rawIndex: kept.map(({ i }) => i),
        matchedTopicIds: new Map(kept.map(({ e }) => [e.id, tagged(e.id) ? [topicOf(e.id)] : []])),
        fetched: nodes.length,
      };
    };
    windows.responder = (operation, variables) => {
      const offset = Number(variables.offset ?? 0);
      const first = Number(variables.first);
      if (operation === 'ExploreForYouConnection') return page(topicEntities, offset, first, gaps.topics, () => true);
      if (operation === 'ExploreForYouBestConnection') {
        return page(bestEntities, offset, first, gaps.best, id => followed.has(id));
      }
      return page(bestEntities, offset, first, gaps.best, () => false);
    };
  }

  const opsOf = (name: string) => windows.variables.filter((_, i) => windows.operations[i] === name);

  it('asks for both streams under the same scope, with maxPerTopic at offset + first', async () => {
    respond(claims('t', 5), claims('b', 5));

    await fetchExploreFeed(forYouArgs);

    const [topic] = opsOf('ExploreForYouConnection');
    const [best] = opsOf('ExploreForYouBestConnection');
    expect(topic).toMatchObject({ topicIds: [TOPIC_A, TOPIC_B], offset: 0, first: 66, maxPerTopic: 66 });
    expect(best).toMatchObject({ offset: 0, first: 66, maxPerType: 66, topicIds: [TOPIC_A, TOPIC_B] });
    expect(topic.typeIds).toEqual(best.typeIds);
    // The topic walk applies the debate-tag rule itself (gaia#984); Best still takes it as a filter.
    expect(topic.debateTaggedClaims).toBe(true);
    expect((topic.filter as { or?: unknown } | undefined)?.or).toBeUndefined();
    expect((best.filter as { or?: unknown }).or).toEqual(claimsRequireDebateTagFilter([SPACE]).or);
  });

  it('leaves the debate-tag rule off the topic walk when the feed does not ask for it', async () => {
    respond(claims('t', 5), claims('b', 5));

    await fetchExploreFeed({ ...forYouArgs, requireDebateTagOnClaims: false });

    expect(opsOf('ExploreForYouConnection')[0]?.debateTaggedClaims).toBe(false);
  });

  it('serves three followed items then one Best item', async () => {
    respond(claims('t', 30), claims('b', 30));

    const { items } = await fetchExploreFeed(forYouArgs);

    expect(items.slice(0, 8).map(item => item.entityId)).toEqual(['t0', 't1', 't2', 'b0', 't3', 't4', 't5', 'b1']);
  });

  it('is exactly Best when nothing is followed', async () => {
    respond(claims('t', 30), claims('b', 30));

    await fetchExploreFeed({ ...forYouArgs, forYouTopicIds: [] });

    expect(windows.operations).not.toContain('ExploreForYouConnection');
  });

  it('holds one topic to the cap while another can fill in', async () => {
    // Shaped like testnet following 10 topics, where one topic held 59 of 66. Three topics, because
    // at 6 per page two cannot fill a page between them and the cap has to give.
    const TOPIC_C = '33333333333333333333333333333333';
    const topicEntities = [...claims('a', 40), ...claims('c', 13), ...claims('d', 13)];
    respond(topicEntities, claims('b', 30), id =>
      id.startsWith('a') ? TOPIC_A : id.startsWith('c') ? TOPIC_B : TOPIC_C
    );

    const { items } = await fetchExploreFeed(forYouArgs);

    expect(items.filter(item => item.entityId.startsWith('a')).length).toBeLessThanOrEqual(6);
  });

  it('pages both streams with no repeats and full pages, moving each past what it served', async () => {
    respond(claims('t', 100), claims('b', 100));

    const pages: string[][] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 5; i += 1) {
      const result = await fetchExploreFeed({ ...forYouArgs, cursor });
      pages.push(result.items.map(item => item.entityId));
      cursor = result.nextCursor;
    }

    const served = pages.flat();
    expect(new Set(served).size).toBe(served.length);
    expect(pages.every(page => page.length === 22)).toBe(true);
    // Each stream moves past what it served, and maxPerTopic keeps up with the offset.
    const offsets = opsOf('ExploreForYouConnection').map(v => Number(v.offset));
    expect(offsets).toEqual([...offsets].sort((x, y) => x - y));
    expect(offsets.at(-1)).toBeGreaterThan(0);
    for (const v of opsOf('ExploreForYouConnection')) expect(v.maxPerTopic).toBe(Number(v.offset) + 66);
    expect(served.filter(id => id.startsWith('b')).length).toBeGreaterThanOrEqual(5 * 5);
  });

  it('becomes Best once the followed topics run out, and ends when Best does', async () => {
    respond(claims('t', 3), claims('b', 40));

    const pages: string[][] = [];
    let cursor: string | null = null;
    do {
      const result = await fetchExploreFeed({ ...forYouArgs, cursor });
      pages.push(result.items.map(item => item.entityId));
      cursor = result.nextCursor;
    } while (cursor !== null && pages.length < 10);

    expect(pages[0].slice(0, 5)).toEqual(['t0', 't1', 't2', 'b0', 'b1']);
    expect(pages.flat()).toEqual(['t0', 't1', 't2', ...claims('b', 40).map((_, i) => `b${i}`)]);
    expect(pages.slice(0, -1).every(page => page.length === 22)).toBe(true);
    // The topic stream ran out on the first page, so it isn't asked again.
    expect(opsOf('ExploreForYouConnection')).toHaveLength(1);
    expect(cursor).toBeNull();
  });

  it('serves an item matching a follow from the topic stream only, so pages never repeat it', async () => {
    // Best ranks t0-t9 too; they are followed, so only the topic stream may serve them.
    respond(claims('t', 10), [...claims('t', 10), ...claims('b', 80)]);

    const pages: string[][] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 4; i += 1) {
      const result = await fetchExploreFeed({ ...forYouArgs, cursor });
      pages.push(result.items.map(item => item.entityId));
      cursor = result.nextCursor;
    }

    const served = pages.flat();
    expect(new Set(served).size).toBe(served.length);
    expect(pages.every(page => page.length === 22)).toBe(true);
    expect(served.filter(id => id.startsWith('t'))).toHaveLength(10);
  });

  it('falls back to Best for a page when the topic query fails, instead of failing it', async () => {
    respond([], claims('b', 100));
    const inner = windows.responder!;
    windows.responder = (operation, variables) => {
      if (operation === 'ExploreForYouConnection') throw new Error('Unknown argument "maxPerTopic"');
      return inner(operation, variables);
    };
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const first = await fetchExploreFeed(forYouArgs);
    const second = await fetchExploreFeed({ ...forYouArgs, cursor: first.nextCursor });

    expect(first.items.map(item => item.entityId)).toEqual(claims('b', 22).map((_, i) => `b${i}`));
    expect(second.items[0]?.entityId).toBe('b22');
    // Each page tries the topic stream again, so a transient failure costs one page of mixing.
    expect(opsOf('ExploreForYouConnection')).toHaveLength(2);
    error.mockRestore();
  });

  it('loses nothing to a transient topic failure', async () => {
    const tagged = claims('t', 40);
    respond(tagged, [...tagged, ...claims('b', 120)]);
    const inner = windows.responder!;
    let topicCalls = 0;
    windows.responder = (operation, variables) => {
      if (operation === 'ExploreForYouConnection' && ++topicCalls === 2) throw new Error('timeout');
      return inner(operation, variables);
    };
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const served: string[] = [];
    let cursor: string | null = null;
    do {
      const result = await fetchExploreFeed({ ...forYouArgs, cursor });
      served.push(...result.items.map(item => item.entityId));
      cursor = result.nextCursor;
    } while (cursor !== null && served.length < 400);

    expect(new Set(served)).toEqual(new Set([...tagged, ...claims('b', 120)].map(e => (e as { id: string }).id)));
    error.mockRestore();
  });

  it('keeps its place when a node fails to decode', async () => {
    respond(claims('t', 30), claims('b', 90), () => TOPIC_A, { topics: [0], best: [0, 5] });

    const served: string[] = [];
    let cursor: string | null = null;
    do {
      const result = await fetchExploreFeed({ ...forYouArgs, cursor });
      served.push(...result.items.map(item => item.entityId));
      cursor = result.nextCursor;
    } while (cursor !== null && served.length < 200);

    const expected = [...claims('t', 30), ...claims('b', 90)]
      .map(e => (e as { id: string }).id)
      .filter(id => !['t0', 'b0', 'b5'].includes(id));
    expect(served).toHaveLength(expected.length);
    expect(new Set(served)).toEqual(new Set(expected));
  });

  it('remembers a Best row it served from deep in the stream when the next page reads less', async () => {
    // Page 1 reads two chunks of Best and takes the debate at raw index 128; page 2 reads one.
    const tagged = claims('t', 56);
    const followed = [...tagged, ...claims('u', 40)];
    const best = [
      ...claims('c', 4),
      ...tagged,
      ...claims('y', 66),
      ...claims('w', 2),
      entity('d0', DEBATE_TYPE_ID),
      ...claims('z', 60),
    ];
    respond(followed, best, id => [TOPIC_A, TOPIC_B, '33333333333333333333333333333333'][Number(id.slice(1)) % 3]);

    const served: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 8 && (i === 0 || cursor !== null); i += 1) {
      const result = await fetchExploreFeed({ ...forYouArgs, cursor });
      served.push(...result.items.map(item => item.entityId));
      cursor = result.nextCursor;
    }

    expect(served.filter(id => id === 'd0')).toHaveLength(1);
    expect(new Set(served).size).toBe(served.length);
  });

  it('reads further into the topic stream when most of its next rows were already served', async () => {
    // The state a long scroll reaches: Best has run out, and the per-topic cap served 49 of the
    // next 66 topic rows ahead of the frontier.
    respond(claims('t', 400), []);
    const served = new Set(Array.from({ length: 49 }, (_, i) => i + 1));
    const cursor = encodeExploreForYouCursor({ topic: { offset: 100, served }, best: null });

    const { items, nextCursor } = await fetchExploreFeed({ ...forYouArgs, cursor });

    expect(items).toHaveLength(22);
    expect(items.map(item => item.entityId)).not.toContain('t101');
    expect(nextCursor).not.toBeNull();
  });

  it('fetches further into Best when most of it matches a follow, to keep the Best share', async () => {
    // 95% of Best's first rows are followed items, which only the topic stream serves.
    const tagged = claims('t', 120);
    const best = [...tagged.slice(0, 63), ...claims('b', 3), ...tagged.slice(63), ...claims('x', 40)];
    respond(tagged, best);

    const { items } = await fetchExploreFeed(forYouArgs);

    const bestItems = items.filter(item => !item.entityId.startsWith('t'));
    expect(bestItems.length).toBeGreaterThanOrEqual(5);
    expect(opsOf('ExploreForYouBestConnection').length).toBeGreaterThan(1);
  });
});

describe('the topics clauses reaching the query', () => {
  const PHILOSOPHY = 'cccccccccccccccccccccccccccccccc';
  const ETHICS = 'dddddddddddddddddddddddddddddddd';

  const paths = [
    { name: 'best, ranked by type', args: { sort: 'best' as const, typeIds: [CLAIM_TYPE_ID] } },
    { name: 'best, untyped ranked walk', args: { sort: 'best' as const, typeIds: [] } },
    { name: 'new', args: { sort: 'new' as const, typeIds: [CLAIM_TYPE_ID] } },
    { name: 'top', args: { sort: 'top' as const, typeIds: [CLAIM_TYPE_ID] } },
  ];

  const filterPaths = paths.filter(path => path.args.sort !== 'best');

  function sentFilter() {
    return windows.variables[0]?.filter as { and?: unknown[]; or?: unknown; relations?: unknown } | undefined;
  }

  function topicClause(topicId: string) {
    return { relations: { some: { typeId: { is: TOPICS_PROPERTY_ID }, toEntityId: { is: topicId } } } };
  }

  it.each(filterPaths)('sends one clause per picked topic on the $name path', async ({ args }) => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, ...args, topicIds: [PHILOSOPHY, ETHICS] });

    // Two clauses, not one: the threading must not collapse the selection on its way down, or the
    // intersection the dropdown promises quietly becomes a union. See `topic-feed-filter.test`.
    expect(sentFilter()?.and).toEqual([topicClause(PHILOSOPHY), topicClause(ETHICS)]);
  });

  it.each(paths)('leaves the $name filter untouched when no topic is picked', async ({ args }) => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, ...args });

    // The regression that matters most: this feature is off for everyone who never opens the
    // dropdown, so the unfiltered request has to be exactly what it was before.
    expect(sentFilter()?.and).toBeUndefined();
  });

  it('keeps the ranked walk’s no-filter fast path when neither gate nor topic applies', async () => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, sort: 'best', typeIds: [], requireDebateTagOnClaims: false });

    expect(sentFilter()).toBeUndefined();
  });

  it.each(filterPaths)('combines the topic clauses with the debate-tag gate on the $name path', async ({ args }) => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, ...args, topicIds: [PHILOSOPHY] });

    expect(sentFilter()?.or).toEqual(claimsRequireDebateTagFilter([SPACE]).or);
    expect(sentFilter()?.and).toEqual([topicClause(PHILOSOPHY)]);
  });

  // No type selection here: with one, New drops the block exclusion on purpose (GEO-3703).
  it.each(filterPaths)('keeps the feed exclusions alongside the topics on the $name path', async ({ args }) => {
    windows.queue = [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

    await fetchExploreFeed({ ...feedArgs, ...args, typeIds: [], topicIds: [PHILOSOPHY] });

    expect(sentFilter()?.relations).toBeDefined();
    expect(sentFilter()?.and).toEqual([topicClause(PHILOSOPHY)]);
  });
});

describe("a signed-in reader's pending membership requests", () => {
  const page = () => [windowOf([entity('c1', CLAIM_TYPE_ID)], { hasNextPage: false, endCursor: null })];

  it('checks against the member space the route already resolved, without looking it up again', async () => {
    windows.queue = page();

    const result = await fetchExploreFeed({ ...feedArgs, walletAddress: '0xabc', viewerMemberSpaceId: 'member-space' });

    expect(viewer.profileLookups).toBe(0);
    expect(viewer.requestLookups).toEqual([[SPACE, 'member-space']]);
    expect(result.items[0]?.hasPendingMembershipRequest).toBe(true);
  });

  it('skips the checks for a reader the route found no member space for', async () => {
    windows.queue = page();

    await fetchExploreFeed({ ...feedArgs, walletAddress: '0xabc', viewerMemberSpaceId: null });

    expect(viewer.profileLookups).toBe(0);
    expect(viewer.requestLookups).toEqual([]);
  });

  it('looks the member space up itself when the caller did not', async () => {
    windows.queue = page();

    await fetchExploreFeed({ ...feedArgs, walletAddress: '0xabc' });

    expect(viewer.profileLookups).toBe(1);
    expect(viewer.requestLookups).toEqual([[SPACE, 'profile-space']]);
  });
});

/**
 * GEO-3964. With the `exploreRedesign` mix on, every claim and topic card comes from the inserts
 * query, so the debate feed serves its debates only. The windows below follow what Best looked like
 * on 8 Dec: a first window of hand-ranked debates, then windows where claims crowd them out (14
 * debates in the third), then debates again.
 */
describe('debates only (GEO-3964)', () => {
  const WINDOW = 66;
  // Per window, which rows are claims (the rest are debates).
  const windowPatterns: ((i: number) => boolean)[] = [
    () => false,
    i => i % 3 === 0,
    i => i % 5 !== 0 && i < 70,
    i => i % 6 === 0,
  ];
  const isDebateId = (id: string) => id.startsWith('d');

  function respondWithRankedWindows() {
    windows.responder = (_operation, variables) => {
      const offset = Number(variables.offset ?? 0);
      const w = offset / WINDOW;
      const pattern = windowPatterns[w];
      if (!pattern) return windowOf([], { hasNextPage: false, endCursor: String(offset) });
      const entities = Array.from({ length: WINDOW }, (_, i) =>
        pattern(i) ? entity(`c${w}-${i}`, CLAIM_TYPE_ID) : entity(`d${w}-${i}`, DEBATE_TYPE_ID)
      );
      return windowOf(entities, {
        hasNextPage: w < windowPatterns.length - 1,
        endCursor: String(offset + WINDOW),
      });
    };
  }

  async function walk(debatesOnly: boolean) {
    const pages: string[][] = [];
    let cursor: string | null = null;
    for (let n = 0; n < 40; n += 1) {
      const result = await fetchExploreFeed({
        ...feedArgs,
        typeIds: [DEBATE_TYPE_ID, CLAIM_TYPE_ID],
        cursor,
        ...(debatesOnly ? { debatesOnly } : {}),
      });
      pages.push(result.items.map(item => item.entityId));
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return pages;
  }

  it('serves no claim row', async () => {
    respondWithRankedWindows();
    const pages = await walk(true);
    expect(pages.flat().filter(id => !isDebateId(id))).toEqual([]);
  });

  it("keeps the debates in exactly the order the whole feed serves them, through Best's mix pass", async () => {
    respondWithRankedWindows();
    const everything = (await walk(false)).flat();
    windows.calls = 0;
    const debates = (await walk(true)).flat();
    // The whole feed really is mixed: claims sit between the debates being compared.
    expect(everything.some(id => !isDebateId(id))).toBe(true);
    expect(debates).toEqual(everything.filter(isDebateId));
    expect(new Set(debates).size).toBe(debates.length);
  });

  it('fills every page but the last with 22 debates, reading on into the next window when one runs thin', async () => {
    respondWithRankedWindows();
    const pages = await walk(true);
    const total = windowPatterns.reduce(
      (sum, pattern) => sum + Array.from({ length: WINDOW }, (_, i) => i).filter(i => !pattern(i)).length,
      0
    );
    expect(pages.flat()).toHaveLength(total);
    for (const page of pages.slice(0, -1)) expect(page).toHaveLength(22);
  });

  it('asks for the same 66-row windows, with the same types, as the whole feed', async () => {
    respondWithRankedWindows();
    await fetchExploreFeed({ ...feedArgs, typeIds: [DEBATE_TYPE_ID, CLAIM_TYPE_ID], debatesOnly: true });
    expect(windows.variables[0]).toMatchObject({ offset: 0, first: WINDOW });
    expect(windows.variables[0]?.typeIds).toEqual([DEBATE_TYPE_ID, CLAIM_TYPE_ID]);
  });

  /**
   * The two bugs debates-only fixes, end to end: Best's own stream returns claims in runs past its
   * hand-ranked debates (text cards side by side from page 5 on), and a claim the inserts query
   * placed came back later as a row of the stream. Eight pages through the composer, with the
   * inserts holding the very claims the stream would have served.
   */
  it('composes eight pages with no adjacent text and no claim twice, from a stream that has claim runs', async () => {
    respondWithRankedWindows();
    const whole = (await walk(false)).flat();
    const wholeItems: Awaited<ReturnType<typeof fetchExploreFeed>>['items'] = [];
    respondWithRankedWindows();
    let cursor: string | null = null;
    for (let n = 0; n < 12; n += 1) {
      const result = await fetchExploreFeed({ ...feedArgs, typeIds: [DEBATE_TYPE_ID, CLAIM_TYPE_ID], cursor });
      wholeItems.push(...result.items);
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    // The stream itself has runs of claims (what made adjacent text cards).
    expect(whole.some((id, i) => !isDebateId(id) && !isDebateId(whole[i + 1] ?? 'd'))).toBe(true);
    const streamClaims = wholeItems.filter(item => !isDebateId(item.entityId));
    const inserts = {
      claims: streamClaims,
      topics: streamClaims.map(item => ({ ...item, entityId: `t${item.entityId}` })),
    };

    let ledger = emptyExploreRowLedger('debates-only');
    let feed: typeof wholeItems = [];
    let rows: ReturnType<typeof composeExploreRows>['rows'] = [];
    cursor = null;
    let pageCount = 0;
    for (; pageCount < 8; pageCount += 1) {
      const result = await fetchExploreFeed({
        ...feedArgs,
        typeIds: [DEBATE_TYPE_ID, CLAIM_TYPE_ID],
        cursor,
        debatesOnly: true,
      });
      feed = [...feed, ...result.items];
      ({ rows, ledger } = composeExploreRows({ feed, inserts, insertsSettled: true, ledger }));
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    expect(pageCount).toBe(8);
    const isText = (row: (typeof rows)[number]) => row.kind === 'text' || (row.kind === 'item' && !isDebateId(row.item.entityId));
    expect(rows.filter(row => row.kind === 'text').length).toBeGreaterThan(40);
    const adjacent = rows.flatMap((row, i) => (i > 0 && isText(row) && isText(rows[i - 1]!) ? [i] : []));
    const ids = rows.flatMap(row => (row.kind === 'item' ? [row.item.entityId] : []));
    const repeated = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect({ adjacent, repeated }).toEqual({ adjacent: [], repeated: [] });
  });

  /**
   * New and Top reorder nothing, so their debates only is the query's own type filter: one request
   * a page instead of reading on through windows of claims, and the same debates in the same order.
   */
  it.each(['new', 'top'] as const)(
    'asks the %s query for debates and serves them in the order the whole feed does',
    async sort => {
      // Mostly claims, as New is: 4 debates in every 30 rows.
      const pool = Array.from({ length: 240 }, (_, i) =>
        i % 8 === 0 ? entity(`d${i}`, DEBATE_TYPE_ID) : entity(`c${i}`, CLAIM_TYPE_ID)
      );
      windows.responder = (_operation, variables) => {
        const raw = variables.typeIds as { in: string[] } | string[] | undefined;
        const wanted = Array.isArray(raw) ? raw : (raw?.in ?? []);
        const matching = pool.filter(e => (e as { types: { id: string }[] }).types.some(t => wanted.includes(t.id)));
        const from = Number(variables.after ?? 0);
        const to = from + Number(variables.limit ?? variables.first);
        return windowOf(matching.slice(from, to), { hasNextPage: to < matching.length, endCursor: String(to) });
      };
      const walkSort = async (debatesOnly: boolean) => {
        const pages: string[][] = [];
        let cursor: string | null = null;
        for (let n = 0; n < 40; n += 1) {
          const result = await fetchExploreFeed({
            ...feedArgs,
            sort,
            typeIds: [DEBATE_TYPE_ID, CLAIM_TYPE_ID],
            cursor,
            ...(debatesOnly ? { debatesOnly } : {}),
          });
          pages.push(result.items.map(item => item.entityId));
          cursor = result.nextCursor;
          if (!cursor) break;
        }
        return pages;
      };
      const everything = (await walkSort(false)).flat();
      windows.calls = 0;
      windows.variables = [];
      const pages = await walkSort(true);

      expect(pages.flat()).toEqual(everything.filter(isDebateId));
      const sentTypes = windows.variables.map(v => {
        const raw = v.typeIds as { in: string[] } | string[];
        return Array.isArray(raw) ? raw : raw.in;
      });
      expect(new Set(sentTypes.map(t => t.join(',')))).toEqual(new Set([DEBATE_TYPE_ID]));
      // One request a page: 30 debates from 30 rows, never a read-on through claims.
      expect(windows.calls).toBe(pages.length);
    }
  );

  it('serves debates only on For you too', async () => {
    const mixed = Array.from({ length: 40 }, (_, i) =>
      i % 2 === 0 ? entity(`d${i}`, DEBATE_TYPE_ID) : entity(`c${i}`, CLAIM_TYPE_ID)
    );
    windows.responder = (_operation, variables) => {
      const offset = Number(variables.offset ?? 0);
      const nodes = mixed.slice(offset, offset + Number(variables.first));
      return {
        entities: nodes,
        rawIndex: nodes.map((_, i) => i),
        matchedTopicIds: new Map(nodes.map(e => [(e as { id: string }).id, []])),
        fetched: nodes.length,
      };
    };
    const { items } = await fetchExploreFeed({
      ...feedArgs,
      typeIds: [CLAIM_TYPE_ID, DEBATE_TYPE_ID],
      forYouTopicIds: ['11111111111111111111111111111111'],
      debatesOnly: true,
    });
    expect(items.length).toBeGreaterThan(0);
    expect(items.filter(item => !isDebateId(item.entityId))).toEqual([]);
  });
});
