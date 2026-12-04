import { Effect } from 'effect';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DOCUMENTATION_SPACE_ID, FEATURED_TAG_ID, ROOT_SPACE, TAG_PROPERTY_ID } from '~/core/constants';
import { CANONICAL_FALLBACK_SPACE_IDS } from '~/core/utils/space/space-ranking';

import { clearFeaturedSpacesCache, fetchFeaturedSpaces, fetchFeaturedSpacesShared } from './fetch-featured-spaces';

const graphqlMock = vi.fn();

vi.mock('~/core/environment', () => ({
  Environment: {
    getConfig: () => ({ api: 'https://example.com/graphql', bundler: '', chainId: '19411', rpc: '' }),
  },
}));

vi.mock('./graphql', () => ({
  graphql: (...args: unknown[]) => graphqlMock(...args),
}));

const reportEventMock = vi.hoisted(() => vi.fn());
vi.mock('~/core/telemetry/logger', () => ({ reportEvent: reportEventMock }));

// Curated rank ids (from space-ranking): Crypto=2, AI=3.
const AI_SPACE = '41e851610e13a19441c4d980f2f2ce6b';
const CRYPTO_SPACE = 'c9f267dcb0d270718c2a3c45a64afd32';

function spaceNode(id: string, name: string) {
  return { id, page: { id: `page-${id}`, name, relationsList: [] }, members: { totalCount: 1 } };
}

function featuredTags(isFeatured = true, spaceId = ROOT_SPACE) {
  return isFeatured ? [{ spaceId, toEntity: { id: FEATURED_TAG_ID } }] : [];
}

function query(arg: unknown): string {
  return (arg as { query?: string } | undefined)?.query ?? '';
}

/** The canonical-spaces query, asked only when Root features nothing. */
function isCanonicalQuery(q: string): boolean {
  return q.includes('spaces(first:');
}

const CANONICAL_ANSWER = {
  spaces: [spaceNode(AI_SPACE, 'AI'), spaceNode(CRYPTO_SPACE, 'Crypto')],
};

// Root (t0) with one Featured subtopic (t1) claimed by the AI space, answered in one round.
const AI_UNDER_ROOT_TREE = {
  entities: [
    {
      id: 't0',
      name: 'Root',
      spacesByTopicIdConnection: { totalCount: 0, nodes: [] },
      featuredTags: [],
      subtopics: [{ toEntity: { id: 't1' } }],
    },
    {
      id: 't1',
      name: 'AI',
      spacesByTopicIdConnection: { totalCount: 1, nodes: [spaceNode(AI_SPACE, 'AI')] },
      featuredTags: featuredTags(),
      subtopics: [],
    },
  ],
};

describe('fetchFeaturedSpaces', () => {
  beforeEach(() => {
    graphqlMock.mockReset();
    reportEventMock.mockReset();
  });

  it('walks the subtopic tree, excludes the root topic, and orders by space rank', async () => {
    // Tree: root t0 -> [t1 (AI space), t2 (no space) -> t3 (Crypto space)].
    // BFS discovers AI before Crypto, but the result must be rank-sorted (Crypto 2, AI 3).
    graphqlMock.mockImplementation((arg: unknown) => {
      const q = query(arg);
      if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: 't0' } });
      if (q.includes('"t3"')) {
        return Effect.succeed({
          entities: [
            {
              id: 't3',
              name: 'Crypto',
              spacesByTopicIdConnection: { totalCount: 1, nodes: [spaceNode(CRYPTO_SPACE, 'Crypto')] },
              featuredTags: featuredTags(),
              subtopics: [],
            },
          ],
        });
      }
      if (q.includes('"t1"')) {
        return Effect.succeed({
          entities: [
            {
              id: 't1',
              name: 'AI',
              spacesByTopicIdConnection: { totalCount: 1, nodes: [spaceNode(AI_SPACE, 'AI')] },
              featuredTags: featuredTags(),
              subtopics: [],
            },
            {
              id: 't2',
              name: 'Science',
              spacesByTopicIdConnection: { totalCount: 0, nodes: [] },
              featuredTags: featuredTags(false),
              subtopics: [{ toEntity: { id: 't3' } }],
            },
          ],
        });
      }
      // Root topic frontier (t0): no space of its own, two children.
      return Effect.succeed({
        entities: [
          {
            id: 't0',
            name: 'Geo',
            spacesByTopicIdConnection: { totalCount: 0, nodes: [] },
            featuredTags: featuredTags(false),
            subtopics: [{ toEntity: { id: 't1' } }, { toEntity: { id: 't2' } }],
          },
        ],
      });
    });

    const result = await fetchFeaturedSpaces();

    expect(result.map(r => r.spaceId)).toEqual([CRYPTO_SPACE, AI_SPACE]);
    expect(result.map(r => r.name)).toEqual(['Crypto', 'AI']);
    // Root topic ("Geo") is only a seed — never featured.
    expect(result.some(r => r.name === 'Geo')).toBe(false);

    const frontierQueries = graphqlMock.mock.calls
      .map(([arg]) => query(arg))
      .filter(q => q.includes('entities(first:'));
    expect(frontierQueries[0]).toContain(TAG_PROPERTY_ID);
    expect(frontierQueries[0]).toContain(FEATURED_TAG_ID);
    expect(frontierQueries[0]).toContain(`spaceId: { is: "${ROOT_SPACE}" }`);
  });

  it('dedupes a space that claims more than one topic', async () => {
    graphqlMock.mockImplementation((arg: unknown) => {
      const q = query(arg);
      if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: 't0' } });
      if (q.includes('"t1"')) {
        // Both children resolve to the same claiming space.
        return Effect.succeed({
          entities: [
            {
              id: 't1',
              name: 'AI',
              spacesByTopicIdConnection: { totalCount: 1, nodes: [spaceNode(AI_SPACE, 'AI')] },
              featuredTags: featuredTags(),
              subtopics: [],
            },
            {
              id: 't2',
              name: 'AI (alias)',
              spacesByTopicIdConnection: { totalCount: 1, nodes: [spaceNode(AI_SPACE, 'AI')] },
              featuredTags: featuredTags(),
              subtopics: [],
            },
          ],
        });
      }
      return Effect.succeed({
        entities: [
          {
            id: 't0',
            name: 'Geo',
            spacesByTopicIdConnection: { totalCount: 0, nodes: [] },
            featuredTags: featuredTags(false),
            subtopics: [{ toEntity: { id: 't1' } }, { toEntity: { id: 't2' } }],
          },
        ],
      });
    });

    const result = await fetchFeaturedSpaces();
    expect(result.map(r => r.spaceId)).toEqual([AI_SPACE]);
  });

  it('skips untagged topics but still traverses them to find featured descendants', async () => {
    const untaggedSpace = '11111111111111111111111111111111';

    graphqlMock.mockImplementation((arg: unknown) => {
      const q = query(arg);
      if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: 'root' } });
      if (q.includes('"featured-child"')) {
        return Effect.succeed({
          entities: [
            {
              id: 'featured-child',
              name: 'AI',
              spacesByTopicIdConnection: { totalCount: 1, nodes: [spaceNode(AI_SPACE, 'AI')] },
              featuredTags: featuredTags(),
              subtopics: [],
            },
          ],
        });
      }
      if (q.includes('"untagged-parent"')) {
        return Effect.succeed({
          entities: [
            {
              id: 'untagged-parent',
              name: 'Unfeatured',
              spacesByTopicIdConnection: { totalCount: 1, nodes: [spaceNode(untaggedSpace, 'Unfeatured')] },
              featuredTags: featuredTags(false),
              subtopics: [{ toEntity: { id: 'featured-child' } }],
            },
          ],
        });
      }
      return Effect.succeed({
        entities: [
          {
            id: 'root',
            name: 'Geo',
            spacesByTopicIdConnection: { totalCount: 0, nodes: [] },
            featuredTags: featuredTags(false),
            subtopics: [{ toEntity: { id: 'untagged-parent' } }],
          },
        ],
      });
    });

    const result = await fetchFeaturedSpaces();

    expect(result.map(r => r.spaceId)).toEqual([AI_SPACE]);
    expect(result.some(r => r.spaceId === untaggedSpace)).toBe(false);
  });

  it('ignores a Featured tag attributed in a space other than Root', async () => {
    graphqlMock.mockImplementation((arg: unknown) => {
      const q = query(arg);
      if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: 'root' } });
      if (isCanonicalQuery(q)) return Effect.succeed({ spaces: [] });
      if (q.includes('"topic"')) {
        return Effect.succeed({
          entities: [
            {
              id: 'topic',
              name: 'AI',
              spacesByTopicIdConnection: { totalCount: 1, nodes: [spaceNode(AI_SPACE, 'AI')] },
              featuredTags: featuredTags(true, '11111111111111111111111111111111'),
              subtopics: [],
            },
          ],
        });
      }
      return Effect.succeed({
        entities: [
          {
            id: 'root',
            name: 'Geo',
            spacesByTopicIdConnection: { totalCount: 0, nodes: [] },
            featuredTags: featuredTags(false),
            subtopics: [{ toEntity: { id: 'topic' } }],
          },
        ],
      });
    });

    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // Root features nothing, so only the uncurated fallback comes back.
    expect((await fetchFeaturedSpaces()).filter(r => r.curated)).toEqual([]);
    consoleWarn.mockRestore();
  });

  /**
   * GEO-3953. One Root edit untagged every Featured topic, the walk completed with nothing, and the
   * signed-out feed (whose whole scope is this list) was empty for six hours with no alert.
   */
  describe('when Root features nothing', () => {
    const warn = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    function untaggedTree() {
      graphqlMock.mockImplementation((arg: unknown) => {
        const q = query(arg);
        if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: 't0' } });
        if (isCanonicalQuery(q)) return Effect.succeed(CANONICAL_ANSWER);
        return Effect.succeed({
          entities: [
            {
              id: 't0',
              name: 'Root',
              spacesByTopicIdConnection: { totalCount: 0, nodes: [] },
              featuredTags: featuredTags(false),
              subtopics: [],
            },
          ],
        });
      });
    }

    it('offers the canonical spaces, in rank order, and reports it', async () => {
      const consoleWarn = warn();
      untaggedTree();

      const result = await fetchFeaturedSpaces();

      // Every canonical space, rank order; the two the index returned carry their names.
      expect(result.map(r => r.spaceId)).toEqual(CANONICAL_FALLBACK_SPACE_IDS);
      expect(result.every(r => !r.curated)).toBe(true);
      expect(result.find(r => r.spaceId === AI_SPACE)?.name).toBe('AI');
      expect(result.find(r => r.spaceId === CRYPTO_SPACE)?.name).toBe('Crypto');
      expect(reportEventMock).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'featured-spaces-canonical-fallback', level: 'error' })
      );
      // Root is never featured, the fallback included.
      const canonicalQuery = graphqlMock.mock.calls.map(c => query(c[0])).find(isCanonicalQuery)!;
      expect(canonicalQuery).not.toContain(ROOT_SPACE);
      expect(canonicalQuery).not.toContain(DOCUMENTATION_SPACE_ID);
      expect(canonicalQuery).toContain(AI_SPACE);
      consoleWarn.mockRestore();
    });

    it('offers them when the root space has no topic', async () => {
      const consoleWarn = warn();
      graphqlMock.mockImplementation((arg: unknown) =>
        isCanonicalQuery(query(arg)) ? Effect.succeed(CANONICAL_ANSWER) : Effect.succeed({ space: { topicId: null } })
      );

      expect((await fetchFeaturedSpaces()).map(r => r.spaceId)).toEqual(CANONICAL_FALLBACK_SPACE_IDS);
      consoleWarn.mockRestore();
    });

    // An index gap must not empty the list the fallback exists to fill.
    it('keeps every canonical space when the index returns none of them', async () => {
      const consoleWarn = warn();
      untaggedTree();
      const walk = graphqlMock.getMockImplementation()!;
      graphqlMock.mockImplementation((arg: unknown) =>
        isCanonicalQuery(query(arg)) ? Effect.succeed({ spaces: [] }) : walk(arg)
      );

      const result = await fetchFeaturedSpaces();

      expect(result.map(r => r.spaceId)).toEqual(CANONICAL_FALLBACK_SPACE_IDS);
      expect(result.find(r => r.spaceId === AI_SPACE)?.name).toBe(AI_SPACE.slice(0, 8));
      consoleWarn.mockRestore();
    });

    it('rejects when the canonical query fails, so the last full list can be served', async () => {
      const consoleWarn = warn();
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      untaggedTree();
      const walk = graphqlMock.getMockImplementation()!;
      graphqlMock.mockImplementation((arg: unknown) =>
        isCanonicalQuery(query(arg)) ? Effect.fail({ _tag: 'GraphqlRuntimeError' }) : walk(arg)
      );

      await expect(fetchFeaturedSpaces()).rejects.toThrow();
      consoleWarn.mockRestore();
      consoleError.mockRestore();
    });

    it('does not run, or report, when any topic is featured', async () => {
      graphqlMock.mockImplementation((arg: unknown) => {
        const q = query(arg);
        if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: 't0' } });
        return Effect.succeed(AI_UNDER_ROOT_TREE);
      });

      expect((await fetchFeaturedSpaces()).map(r => r.spaceId)).toEqual([AI_SPACE]);
      expect(graphqlMock.mock.calls.some(c => isCanonicalQuery(query(c[0])))).toBe(false);
      expect(reportEventMock).not.toHaveBeenCalled();
    });
  });

  it('marks curated spaces as curated', async () => {
    graphqlMock.mockImplementation((arg: unknown) => {
      const q = query(arg);
      if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: 't0' } });
      return Effect.succeed(AI_UNDER_ROOT_TREE);
    });

    expect((await fetchFeaturedSpaces()).map(r => r.curated)).toEqual([true]);
  });

  // Production already visits more topics than the cap; a Featured one past it is silently dropped.
  it('reports a walk that stops at the node cap with topics unread', async () => {
    graphqlMock.mockImplementation((arg: unknown) => {
      const q = query(arg);
      if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: 't0' } });
      // Root has 3000 children: discovering them crosses the cap before any is read.
      return Effect.succeed({
        entities: [
          {
            id: 't0',
            name: 'Root',
            spacesByTopicIdConnection: { totalCount: 1, nodes: [] },
            featuredTags: [],
            subtopics: Array.from({ length: 3000 }, (_, i) => ({ toEntity: { id: `c${i}` } })),
          },
          ...AI_UNDER_ROOT_TREE.entities.slice(1),
        ],
      });
    });

    await fetchFeaturedSpaces();

    expect(reportEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'featured-spaces-walk-capped', level: 'warning' })
    );
  });

  // The API pages lists at 100 unless asked for more: a 200-id round used to come back half empty.
  it('asks for every topic in a round', async () => {
    graphqlMock.mockImplementation((arg: unknown) => {
      const q = query(arg);
      if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: 't0' } });
      return Effect.succeed(AI_UNDER_ROOT_TREE);
    });

    await fetchFeaturedSpaces();

    const round = graphqlMock.mock.calls.map(c => query(c[0])).find(q => q.includes('entities('))!;
    expect(round).toContain('entities(first: 1,');
  });

  it('throws when the root query fails, so a failure is not indistinguishable from no featured spaces', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    graphqlMock.mockImplementation((arg: unknown) => {
      const q = query(arg);
      if (q.includes('space(id:')) return Effect.fail({ _tag: 'GraphqlRuntimeError' });
      return Effect.succeed({ entities: [] });
    });

    await expect(fetchFeaturedSpaces()).rejects.toThrow();
    consoleError.mockRestore();
  });

  /**
   * The failure behind the empty signed-out Explore feed. A shed frontier query used to
   * come back as "no topics", which ends the walk — so the traversal returned a short or empty list
   * and every caller took it for the finished one. Downstream that list *is* the reader's visible
   * space scope, so the feed emptied and the surface blamed the reader's filters for it.
   */
  it('throws when a frontier round fails rather than passing off a truncated walk', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    graphqlMock.mockImplementation((arg: unknown) => {
      const q = query(arg);
      if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: 't0' } });
      return Effect.fail({ _tag: 'GraphqlRuntimeError' });
    });

    await expect(fetchFeaturedSpaces()).rejects.toThrow();
    consoleError.mockRestore();
  });

  /**
   * Counts *runs*, not calls.
   *
   * A retry re-runs the effect `graphql` returned; it does not call `graphql` again. So a mock
   * handing back a ready-made `Effect.fail` cannot see a retry at all — which is how the first
   * version of this test managed to fail against working code. `Effect.suspend` defers the decision
   * to each run, the way the real client defers a `fetch`.
   */
  function frontierRuns(outcome: (run: number) => Effect.Effect<unknown, { _tag: string }>) {
    let runs = 0;
    graphqlMock.mockImplementation((arg: unknown) => {
      if (query(arg).includes('space(id:')) return Effect.succeed({ space: { topicId: 't0' } });
      return Effect.suspend(() => {
        runs += 1;
        return outcome(runs);
      });
    });
    return () => runs;
  }

  const AI_UNDER_ROOT = {
    entities: [
      {
        id: 't0',
        name: 'Root',
        spacesByTopicIdConnection: { totalCount: 0, nodes: [] },
        featuredTags: featuredTags(false),
        subtopics: [{ toEntity: { id: 't1' } }],
      },
      {
        id: 't1',
        name: 'AI',
        spacesByTopicIdConnection: { totalCount: 1, nodes: [spaceNode(AI_SPACE, 'AI')] },
        featuredTags: featuredTags(),
        subtopics: [],
      },
    ],
  };

  // The frontier query is the heaviest thing on the Explore path and the first the API sheds under
  // load, so the common failure is a blip rather than an outage. One re-attempt clears it.
  it('re-attempts a shed round before giving up on it', async () => {
    const runs = frontierRuns(run =>
      run === 1 ? Effect.fail({ _tag: 'GraphqlRuntimeError' }) : Effect.succeed(AI_UNDER_ROOT)
    );

    // Three: the shed round, its re-attempt, and the round for the subtopic that round turned up —
    // so the walk carried on past the blip rather than stopping at it.
    expect((await fetchFeaturedSpaces()).map(f => f.spaceId)).toEqual([AI_SPACE]);
    expect(runs()).toBe(3);
  });

  // An aborted caller has nothing to retry: it went away. Re-attempting it would spend the
  // traversal budget on a request nobody is waiting for.
  it('does not re-attempt a cancelled round', async () => {
    const runs = frontierRuns(() => Effect.fail({ _tag: 'AbortError' }));

    await expect(fetchFeaturedSpaces()).rejects.toBeDefined();
    expect(runs()).toBe(1);
  });

  // And a round that keeps failing is not retried forever: the traversal is already five sequential
  // round trips inside a request.
  it('gives up after the one re-attempt', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const runs = frontierRuns(() => Effect.fail({ _tag: 'GraphqlRuntimeError' }));

    await expect(fetchFeaturedSpaces()).rejects.toThrow();
    expect(runs()).toBe(2);
    consoleError.mockRestore();
  });
});

/**
 * The traversal is the most expensive thing on the Explore path — five sequential round
 * trips over ~2,900 topic nodes in production — and `/api/explore/feed` ran it per
 * request. These cover the sharing, not the traversal, which the suite above owns.
 */
describe('fetchFeaturedSpacesShared', () => {
  const AI_ONLY = () => {
    graphqlMock.mockImplementation((arg: unknown) => {
      const q = query(arg);
      if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: 't0' } });
      return Effect.succeed({
        entities: [
          {
            id: 't0',
            name: 'Root',
            spacesByTopicIdConnection: { totalCount: 0, nodes: [] },
            featuredTags: featuredTags(false),
            subtopics: [{ toEntity: { id: 't1' } }],
          },
          {
            id: 't1',
            name: 'AI',
            spacesByTopicIdConnection: { totalCount: 1, nodes: [spaceNode(AI_SPACE, 'AI')] },
            featuredTags: featuredTags(),
            subtopics: [],
          },
        ],
      });
    });
  };

  beforeEach(() => {
    graphqlMock.mockReset();
    reportEventMock.mockReset();
    clearFeaturedSpacesCache();
    vi.useRealTimers();
  });

  /** Root featuring `count` topics, each claimed by its own space. */
  function featuring(count: number) {
    const topics = Array.from({ length: count }, (_, i) => ({
      id: `t${i + 1}`,
      name: `Topic ${i + 1}`,
      spacesByTopicIdConnection: {
        totalCount: 1,
        nodes: [spaceNode(`space${i + 1}`.padEnd(32, '0'), `Space ${i + 1}`)],
      },
      featuredTags: featuredTags(),
      subtopics: [],
    }));
    graphqlMock.mockImplementation((arg: unknown) => {
      if (query(arg).includes('space(id:')) return Effect.succeed({ space: { topicId: 't0' } });
      return Effect.succeed({
        entities: [
          {
            id: 't0',
            name: 'Root',
            spacesByTopicIdConnection: { totalCount: 0, nodes: [] },
            featuredTags: featuredTags(false),
            subtopics: topics.map(t => ({ toEntity: { id: t.id } })),
          },
          ...topics,
        ],
      });
    });
  }

  // A curation edit that leaves one or two topics shrinks the feed without emptying it.
  it('reports curation that shrank to under half of the last full walk', async () => {
    featuring(4);
    await fetchFeaturedSpacesShared();

    await withStaleCache(async () => {
      featuring(1);
      expect(await fetchFeaturedSpacesShared()).toHaveLength(1);
    });

    expect(reportEventMock).toHaveBeenCalledWith({
      name: 'featured-spaces-shrank',
      level: 'error',
      extra: { before: 4, after: 1 },
    });
  });

  it('stays quiet when curation changes by less than half', async () => {
    featuring(4);
    await fetchFeaturedSpacesShared();

    await withStaleCache(async () => {
      featuring(2);
      await fetchFeaturedSpacesShared();
    });

    expect(reportEventMock).not.toHaveBeenCalled();
  });

  it('walks the tree once and reuses the answer', async () => {
    AI_ONLY();

    const first = await fetchFeaturedSpacesShared();
    const callsAfterFirst = graphqlMock.mock.calls.length;
    const second = await fetchFeaturedSpacesShared();

    expect(first.map(f => f.spaceId)).toEqual([AI_SPACE]);
    expect(second).toEqual(first);
    expect(graphqlMock.mock.calls.length).toBe(callsAfterFirst);
  });

  // The one that matters in production: `/api/explore/feed` cannot hand its promise to the
  // next request the way `app/explore/page.tsx` hands one to the sidebar, so simultaneous
  // Explore loads were each walking the whole topic tree. Callers arriving *before* the
  // first traversal resolves must join it, not start their own.
  it('makes concurrent callers join the traversal already running', async () => {
    AI_ONLY();

    const [a, b, c] = await Promise.all([
      fetchFeaturedSpacesShared(),
      fetchFeaturedSpacesShared(),
      fetchFeaturedSpacesShared(),
    ]);
    const rootQueries = graphqlMock.mock.calls.filter(call => query(call[0]).includes('space(id:')).length;

    expect(rootQueries).toBe(1);
    expect(a).toEqual(b);
    expect(b).toEqual(c);
  });

  /**
   * Runs `body` with the TTL expired. The clock has to still be advanced *while the call happens* —
   * restoring it first puts `Date.now()` back before the cached list's timestamp, so the entry looks
   * fresh again and the call under test never reaches the traversal it is about.
   */
  async function withStaleCache(body: () => Promise<void>): Promise<void> {
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(5 * 60 * 1000);
      await body();
    } finally {
      vi.useRealTimers();
    }
  }

  it('walks again once the list has gone stale', async () => {
    AI_ONLY();

    await fetchFeaturedSpacesShared();
    const callsAfterFirst = graphqlMock.mock.calls.length;
    await withStaleCache(async () => {
      await fetchFeaturedSpacesShared();
    });

    expect(graphqlMock.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });

  // A transient GraphQL failure must cost one traversal, not five minutes of an empty
  // Featured panel. `runQuery` re-throws cancellation on purpose, so the same applies to an
  // aborted caller: it must not leave its rejection behind for everyone else.
  it('does not keep a rejection', async () => {
    graphqlMock.mockImplementation(() => Effect.fail({ _tag: 'AbortError' }));

    await expect(fetchFeaturedSpacesShared()).rejects.toBeDefined();

    AI_ONLY();
    await expect(fetchFeaturedSpacesShared()).resolves.toEqual([expect.objectContaining({ spaceId: AI_SPACE })]);
  });

  /**
   * Losing the ability to re-read a curated list is not the same as the list having emptied, and
   * for a signed-out reader it is the difference between Explore and a blank page. A few minutes
   * old is the right answer here; nothing is not.
   */
  it('serves the last list it walked in full when a refresh fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    AI_ONLY();
    await fetchFeaturedSpacesShared();

    await withStaleCache(async () => {
      graphqlMock.mockImplementation(() => Effect.fail({ _tag: 'GraphqlRuntimeError' }));
      await expect(fetchFeaturedSpacesShared()).resolves.toEqual([expect.objectContaining({ spaceId: AI_SPACE })]);
    });

    consoleError.mockRestore();
  });

  // GEO-3953: Root untagged, and the canonical query itself shed. The curated list from before the
  // edit is a better answer than none.
  it('serves the last list it walked in full when the canonical fallback fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    AI_ONLY();
    await fetchFeaturedSpacesShared();

    await withStaleCache(async () => {
      graphqlMock.mockImplementation((arg: unknown) => {
        const q = query(arg);
        if (q.includes('space(id:')) return Effect.succeed({ space: { topicId: null } });
        return Effect.fail({ _tag: 'GraphqlRuntimeError' });
      });
      await expect(fetchFeaturedSpacesShared()).resolves.toEqual([expect.objectContaining({ spaceId: AI_SPACE })]);
    });

    consoleError.mockRestore();
    consoleWarn.mockRestore();
  });

  // Only a complete walk is ever kept, so the fallback above can serve an old list but never a
  // partial one — and with nothing kept yet, a failure is still a failure.
  it('rejects when a refresh fails and nothing has ever been walked in full', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    graphqlMock.mockImplementation(() => Effect.fail({ _tag: 'GraphqlRuntimeError' }));

    await expect(fetchFeaturedSpacesShared()).rejects.toBeDefined();
    consoleError.mockRestore();
  });

  /**
   * One reader navigating away must not take the fallback down for everyone else. An abort is the
   * one rejection that reaches the cache with a good list already in hand, so it is the one case
   * where "forget the failed traversal" and "forget what we know" come apart.
   */
  it('keeps the last full walk when a caller cancels', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    AI_ONLY();
    await fetchFeaturedSpacesShared();

    await withStaleCache(async () => {
      graphqlMock.mockImplementation(() => Effect.fail({ _tag: 'AbortError' }));
      await expect(fetchFeaturedSpacesShared()).rejects.toBeDefined();
    });

    await withStaleCache(async () => {
      graphqlMock.mockImplementation(() => Effect.fail({ _tag: 'GraphqlRuntimeError' }));
      await expect(fetchFeaturedSpacesShared()).resolves.toEqual([expect.objectContaining({ spaceId: AI_SPACE })]);
    });

    consoleError.mockRestore();
  });
});
