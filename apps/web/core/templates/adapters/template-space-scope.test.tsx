import { ContentIds, SystemIds } from '@geoprotocol/geo-sdk/lite';
import { act, renderHook, waitFor } from '@testing-library/react';

import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CLAIM_TYPE_ID, TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { EntityQuery, type WhereCondition } from '~/core/sync/experimental_query-layer';
import { reactiveValues, resolveRelationNames } from '~/core/sync/store';
import type { Entity, Relation, Value } from '~/core/types';

import { TEMPLATE_ONTOLOGY } from '../ontology';
import { CLAIM_STANCE_VOTE_KIND, activeStanceVotes } from './topic-claim-votes';
import { useLiveClaimTemplate } from './use-live-claim-template';
import { useLiveEventTemplate } from './use-live-event-template';
import { useLiveNewsStoryTemplate } from './use-live-news-story-template';
import { useLivePodcastEpisodeTemplate } from './use-live-podcast-episode-template';
import { useLivePodcastShowTemplate } from './use-live-podcast-show-template';
import { useLivePostTemplate } from './use-live-post-template';
import { useLiveSourceTemplate } from './use-live-source-template';
import { useLiveTopicTemplate } from './use-live-topic-template';

// Template lists hold only the viewed space's items. The store runs the real local `where`
// matcher, so a query missing its space clause lists the other space's entities.

const SPACE = '89bd89bf28ff8a0963faf92a8c905e20';
const OTHER = 'b5a31f8182b042437ede0f84ee02f104';
const VIEWER = 'dddddddddddddddddddddddddddddddd';
const PAGE = '4ed3162278994f29bde7a6f7cf60e28e';
/** `SPACE` as a dashed, uppercase UUID: the store's space ids are dashless lowercase. */
const SPACE_DASHED = '89BD89BF-28FF-8A09-63FA-F92A8C905E20';

const state = vi.hoisted(() => ({
  page: null as Entity | null,
  corpus: [] as Entity[],
  viewerSpaceId: null as string | null,
  /** `relationSpaceId` is where the source's Topics link was published; defaults to `spaceId`. */
  coverage: [] as {
    entityId: string;
    spaceId: string;
    title: string;
    types?: { id: string; name: string | null }[];
    relationSpaceId?: string;
    publishedAt?: string;
  }[],
  tweetAuthors: undefined as Map<string, { name?: string; handle?: string; avatarUrl?: string | null }> | undefined,
  /** Author lookups for "Show more" pages, by the ids key the adapter asks with (GEO-3920). */
  tailTweetAuthors: new Map<string, Map<string, { name?: string; handle?: string }>>(),
  /** The first coverage page's cursor state, and whether it is the previous topic's placeholder. */
  coverageHasNextPage: false,
  coveragePlaceholder: false,
  /** What the Sources tail (`useTopicCoverageMore`) returns, and the calls it got. */
  coverageTail: {} as {
    data?: { pages: { rows: unknown[]; endCursor: string | null; hasNextPage: boolean }[] };
    hasNextPage?: boolean;
    isFetching?: boolean;
    isError?: boolean;
  },
  coverageTailCalls: [] as { anchorCursor: string | null; enabled: boolean }[],
  fetchNextTailPage: (() => {}) as () => void,
  refetchTail: (() => {}) as () => void,
  removedQueries: [] as unknown[],
  /** Timeline reads past this `first` fail (no data, an error), like a grown read that timed out. */
  failEventsReadsAbove: null as number | null,
  eventsReadFirsts: [] as number[],
  refetchEvents: (() => {}) as () => void,
  entityReads: [] as { id?: string; spaceId?: string }[],
  infiniteQueries: [] as { queryKey: unknown[]; queryFn: (ctx: { pageParam: string | null }) => Promise<unknown> }[],
  graphqlVariables: [] as Record<string, unknown>[],
  votes: undefined as unknown,
  /** Recent Debate agenda claims (GEO-3873), and whether that read is still loading. */
  agendaClaims: undefined as unknown,
  agendaLoading: false,
  /** Topic feed claims, and which of them the viewed space tagged (null: still checking). */
  feedClaims: undefined as { entityId: string; title: string; spaceId: string }[] | undefined,
  /** Best-ranked topic feed claims and best debates (GEO-3868). */
  bestClaims: undefined as { entityId: string; title: string; spaceId: string }[] | undefined,
  bestDebates: undefined as
    | {
        items: { entityId: string; title: string; spaceId: string; debateClaim?: { entityId: string; name: string } }[];
        fromSpaceFeed: boolean;
      }
    | undefined,
  taggedInSpace: null as Set<string> | null,
  feedNews: undefined as
    | { items: { entityId: string; title: string; spaceId: string; createdAtSec: number }[]; fromSpaceFeed: boolean }
    | undefined,
}));

const mocks = vi.hoisted(() => ({
  useClaimRecord: vi.fn(),
  useTopicCoverage: vi.fn(),
  useTopicConnectionCounts: vi.fn(),
}));

vi.mock('~/core/sync/use-sync-engine', () => ({}));

vi.mock('~/core/sync/use-store', () => ({
  useValues: () => [],
  useQueryEntity: (args: { id?: string; spaceId?: string }) => {
    state.entityReads.push(args);
    return { entity: state.page, isLoading: false };
  },
  useQueryEntities: ({
    where,
    first,
    enabled = true,
    sort,
  }: {
    where: WhereCondition;
    first?: number;
    enabled?: boolean;
    sort?: { propertyId: string; direction: 'asc' | 'desc' };
  }) => {
    if (!enabled) return { entities: [], isLoading: false };
    const isEventsRead = JSON.stringify(where).includes(TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID);
    if (isEventsRead && first) state.eventsReadFirsts.push(first);
    if (isEventsRead && first && state.failEventsReadsAbove !== null && first > state.failEventsReadsAbove) {
      // What `useQueryEntities` hands back after a failed first read: the store's own rows, in its
      // own (last updated) order, no data and an error.
      return {
        entities: [...new EntityQuery(state.corpus).where(where).execute()].reverse(),
        isLoading: false,
        hasData: false,
        isPlaceholderData: false,
        error: new Error('timeout'),
        isFetching: false,
        refetch: () => state.refetchEvents(),
        hasNextPage: false,
      };
    }
    let matched = new EntityQuery(state.corpus).where(where).execute();
    // Stands in for the server's property order: newest value first, entities without one after.
    if (sort) {
      const valueOf = (entity: Entity) =>
        entity.values.find(value => value.property.id === sort.propertyId)?.value ?? null;
      matched = [...matched].sort((a, b) => {
        const left = valueOf(a);
        const right = valueOf(b);
        if (left === null || right === null) return left === null ? (right === null ? 0 : 1) : -1;
        return sort.direction === 'desc' ? right.localeCompare(left) : left.localeCompare(right);
      });
    }
    return {
      entities: first ? matched.slice(0, first) : matched,
      isLoading: false,
      hasData: true,
      isPlaceholderData: false,
      error: null,
      isFetching: false,
      refetch: vi.fn(),
      hasNextPage: first ? matched.length > first : false,
    };
  },
}));

vi.mock('@tanstack/react-query', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({
    data:
      queryKey[0] === 'recent-agenda-claims'
        ? state.agendaClaims
        : queryKey[1] === 'multi-space-votes'
          ? state.votes
          : queryKey[1] === 'tweet-authors'
            ? state.tweetAuthors
            : queryKey[1] === 'top-claims'
              ? state.feedClaims
              : queryKey[1] === 'best-claims'
                ? state.bestClaims
                : queryKey[1] === 'best-debates'
                  ? state.bestDebates
                  : queryKey[1] === 'best-news'
                    ? state.feedNews
                    : undefined,
    isLoading: queryKey[0] === 'recent-agenda-claims' && state.agendaLoading,
  }),
  useQueryClient: () => ({
    invalidateQueries: vi.fn(),
    removeQueries: (filters: { queryKey: unknown[] }) => state.removedQueries.push(filters.queryKey),
  }),
  useQueries: ({
    queries,
    combine,
  }: {
    queries: { queryKey: unknown[] }[];
    combine?: (results: { data: unknown }[]) => unknown;
  }) => {
    const results = queries.map(query => ({ data: state.tailTweetAuthors.get(String(query.queryKey[2])) }));
    return combine ? combine(results) : results;
  },
  useInfiniteQuery: (options: (typeof state.infiniteQueries)[number]) => {
    state.infiniteQueries.push(options);
    return { data: undefined, isLoading: false, hasNextPage: false, fetchNextPage: vi.fn() };
  },
}));

vi.mock('~/core/io/graphql-client', () => ({
  graphql: ({ variables, decoder }: { variables: Record<string, unknown>; decoder: (data: unknown) => unknown }) => {
    state.graphqlVariables.push(variables);
    return Effect.succeed(decoder({}));
  },
}));

vi.mock('~/core/hooks/use-space', () => ({ useSpace: () => ({ space: null }) }));
vi.mock('~/core/hooks/use-personal-space-id', () => ({ usePersonalSpaceId: () => ({ personalSpaceId: null }) }));
vi.mock('~/core/responses/use-claim-response-summaries', () => ({
  useClaimResponseSummaryBatch: () => ({ data: undefined }),
}));
vi.mock('./use-live-entity-actions', () => ({ useLiveEntityActions: () => ({}) }));
vi.mock('./use-topic-tagged-in-space', () => ({
  useTopicTaggedInSpace: ({ entityIds }: { entityIds: string[] }) => ({
    tagged: state.taggedInSpace,
    isLoading: entityIds.length > 0 && state.taggedInSpace === null,
  }),
}));
vi.mock('./use-viewer-sources', () => ({
  useEntityWithViewerSources: ({ entity }: { entity: Entity | null }) => entity,
  useViewerSpaceId: () => state.viewerSpaceId,
  useViewerTopicSources: () => [],
}));
vi.mock('./use-hydrated-source-cards', () => ({
  useHydratedSourceCards: () => ({ items: [], isLoading: false }),
  usePostAuthorMetadata: () => undefined,
}));
vi.mock('./use-template-claim-vote-counts', () => ({
  useTemplateClaimVoteCounts: () => ({ countsFor: () => null, labelFor: (_: string, label: string) => label }),
}));
vi.mock('./use-topic-media-batch', () => ({
  useTopicMediaBatch: () => ({ data: undefined }),
  useEntitySummaryBatch: () => ({ data: undefined }),
}));
vi.mock('./use-debate-participants-batch', () => ({
  useDebateParticipantsBatch: () => ({ data: undefined }),
  resolveDebateStillSrc: () => null,
}));
vi.mock('~/core/claims/browse/use-claim-record', () => ({ useClaimRecord: mocks.useClaimRecord }));
vi.mock('~/core/claims/browse/use-claim-response-state', () => ({
  claimTitleFrom: ({ entity }: { entity: Entity | null }) => entity?.name ?? null,
  useClaimResponseState: () => ({
    claim: null,
    positions: [],
    readiness: 'ready',
    isResponseKindResolved: true,
    isViewerResponseResolved: true,
    responseBlockedReason: null,
    summary: { positive: 0, negative: 0, total: 0, percent: undefined, isControversial: false },
  }),
}));
vi.mock('~/core/debates/hooks', () => ({ useDebateClaims: () => ({ data: undefined }) }));
vi.mock('~/core/debates/matchmaking/matchmaking-claim-card', () => ({
  useClaimPositionControl: () => ({ respond: vi.fn(), responseError: null, viewerPosition: null }),
}));
vi.mock('~/core/debates/claims-best-order', () => ({
  useClaimsBestOrder: () => ({ rankByClaimId: new Map(), isReady: true }),
  sortClaimsByBest: (page: Entity[]) => page,
}));
vi.mock('~/core/topics/browse/use-topic-ancestors', () => ({ useTopicAncestors: () => [] }));
vi.mock('~/core/topics/browse/use-topic-connection-counts', () => ({
  useTopicConnectionCounts: mocks.useTopicConnectionCounts,
}));
vi.mock('~/core/topics/browse/use-topic-coverage', () => ({
  useTopicCoverage: mocks.useTopicCoverage,
  topicCoverageMoreQueryKey: (_args: unknown, anchorCursor: string | null) => ['tail', anchorCursor],
  useTopicCoverageMore: ({ anchorCursor, enabled }: { anchorCursor: string | null; enabled: boolean }) => {
    state.coverageTailCalls.push({ anchorCursor, enabled });
    const tail = enabled ? state.coverageTail : {};
    return {
      data: tail.data,
      hasNextPage: tail.hasNextPage ?? false,
      isFetching: tail.isFetching ?? false,
      isError: tail.isError ?? false,
      fetchNextPage: () => state.fetchNextTailPage(),
      refetch: () => state.refetchTail(),
    };
  },
}));

function relation(typeId: string, toId: string, spaceId: string, toName = toId): Relation {
  return {
    id: `${typeId}-${toId}-${spaceId}`,
    entityId: `${typeId}-${toId}-${spaceId}`,
    type: { id: typeId, name: null },
    fromEntity: { id: 'from', name: null },
    toEntity: { id: toId, name: toName, value: '' },
    renderableType: 'RELATION',
    spaceId,
  } as Relation;
}

/** An entity living in `spaceId` that points at the page through `typeId`. */
function linked(id: string, name: string, spaceId: string, typeIds: string[], linkTypeId: string): Entity {
  return {
    id,
    name,
    description: null,
    spaces: [spaceId],
    types: typeIds.map(type => ({ id: type, name: null })),
    relations: [relation(linkTypeId, PAGE, spaceId)],
    values: [],
  };
}

/** A News event's `Event date` value, as the store holds it. */
function eventDate(entityId: string, spaceId: string, date: string): Entity['values'][number] {
  return {
    id: `${entityId}-date`,
    entity: { id: entityId, name: null },
    spaceId,
    property: { id: TEMPLATE_ONTOLOGY.EVENT_DATE_PROPERTY_ID, name: 'Event date', dataType: 'DATETIME' },
    value: date,
  } as Entity['values'][number];
}

function pageEntity(typeId: string, relations: Relation[] = []): Entity {
  return {
    id: PAGE,
    name: 'Page',
    description: null,
    spaces: [SPACE],
    types: [{ id: typeId, name: null }],
    relations,
    values: [],
  };
}

beforeEach(() => {
  state.page = null;
  state.corpus = [];
  state.viewerSpaceId = null;
  state.coverage = [];
  state.entityReads = [];
  state.infiniteQueries = [];
  state.graphqlVariables = [];
  state.votes = undefined;
  state.agendaClaims = undefined;
  state.agendaLoading = false;
  state.tweetAuthors = undefined;
  state.tailTweetAuthors = new Map();
  state.coverageHasNextPage = false;
  state.coveragePlaceholder = false;
  state.coverageTail = {};
  state.coverageTailCalls = [];
  state.fetchNextTailPage = () => {};
  state.refetchTail = () => {};
  state.removedQueries = [];
  state.failEventsReadsAbove = null;
  state.eventsReadFirsts = [];
  state.refetchEvents = () => {};
  state.feedClaims = undefined;
  state.bestClaims = undefined;
  state.bestDebates = undefined;
  state.taggedInSpace = null;
  state.feedNews = undefined;
  mocks.useClaimRecord.mockReset().mockReturnValue({
    claimRows: [],
    debateRows: [],
    claimsLoading: false,
    debatesLoading: false,
    claimsTotal: 0,
    debatesTotal: 0,
  });
  mocks.useTopicConnectionCounts.mockReset().mockReturnValue({ countsByTopicId: null });
  mocks.useTopicCoverage
    .mockReset()
    // Rows come back even while disabled, as a cached query's would.
    .mockImplementation(
      ({ spaceIds, scopeRelationToSpaces }: { spaceIds?: string[]; scopeRelationToSpaces?: boolean }) => ({
        page: {
          rows: state.coverage
            .filter(row => spaceIds === undefined || spaceIds.includes(row.spaceId))
            .filter(
              row =>
                !scopeRelationToSpaces ||
                spaceIds === undefined ||
                spaceIds.includes(row.relationSpaceId ?? row.spaceId)
            )
            .map(({ relationSpaceId: _relationSpaceId, ...row }) => ({
              ...row,
              types: row.types ?? [],
              createdAtSec: 1_796_048_456,
              description: null,
              imageUrl: null,
            })),
          endCursor: state.coverageHasNextPage ? 'cursor-page-1' : null,
          hasNextPage: state.coverageHasNextPage,
        },
        isLoading: false,
        isPlaceholderData: state.coveragePlaceholder,
      })
    );
});

describe('Claim template', () => {
  it('lists sub-claims and quotes from the viewed space only', () => {
    state.page = pageEntity(CLAIM_TYPE_ID);
    state.corpus = [
      linked('a1', 'Supports, here', SPACE, [CLAIM_TYPE_ID], TEMPLATE_ONTOLOGY.CLAIM_SUPPORTS_PROPERTY_ID),
      linked('a2', 'Supports, elsewhere', OTHER, [CLAIM_TYPE_ID], TEMPLATE_ONTOLOGY.CLAIM_SUPPORTS_PROPERTY_ID),
      linked('b1', 'Opposes, here', SPACE, [CLAIM_TYPE_ID], TEMPLATE_ONTOLOGY.CLAIM_OPPOSES_PROPERTY_ID),
      linked('b2', 'Opposes, elsewhere', OTHER, [CLAIM_TYPE_ID], TEMPLATE_ONTOLOGY.CLAIM_OPPOSES_PROPERTY_ID),
      linked(
        'q1',
        'Quote, here',
        SPACE,
        [TEMPLATE_ONTOLOGY.QUOTE_TYPE_ID],
        TEMPLATE_ONTOLOGY.CLAIM_SUPPORTS_PROPERTY_ID
      ),
      linked(
        'q2',
        'Quote, elsewhere',
        OTHER,
        [TEMPLATE_ONTOLOGY.QUOTE_TYPE_ID],
        TEMPLATE_ONTOLOGY.CLAIM_SUPPORTS_PROPERTY_ID
      ),
    ];

    const { result } = renderHook(() => useLiveClaimTemplate({ entityId: PAGE, spaceId: SPACE }));
    const model = result.current.data!;

    expect(model.subClaims?.map(claim => claim.title).sort()).toEqual(['Opposes, here', 'Supports, here']);
    const quotes = model.sections.find(section => section.id === 'quotes');
    expect(quotes?.items.map(item => item.title)).toEqual(['Quote, here']);
  });

  it('splits supporting and opposing quotes into their own sections', () => {
    // Named like the live properties, so an unexcluded one would show under Properties.
    const quote = (id: string, typeId: string) => {
      const rel = relation(typeId, id, SPACE, `Quote ${id}`);
      return { ...rel, type: { id: typeId, name: 'Quotes that oppose or support claims' } } as Relation;
    };
    state.page = pageEntity(CLAIM_TYPE_ID, [
      quote('s1', TEMPLATE_ONTOLOGY.QUOTES_THAT_SUPPORT_CLAIMS_LIVE_PROPERTY_ID),
      quote('s2', TEMPLATE_ONTOLOGY.QUOTES_THAT_SUPPORT_CLAIMS_PROPERTY_ID),
      quote('o1', TEMPLATE_ONTOLOGY.QUOTES_THAT_OPPOSE_CLAIMS_PROPERTY_ID),
    ]);
    state.corpus = [
      linked('s3', 'Quote s3', SPACE, [TEMPLATE_ONTOLOGY.QUOTE_TYPE_ID], TEMPLATE_ONTOLOGY.CLAIM_SUPPORTS_PROPERTY_ID),
      linked('o2', 'Quote o2', SPACE, [TEMPLATE_ONTOLOGY.QUOTE_TYPE_ID], TEMPLATE_ONTOLOGY.CLAIM_OPPOSES_PROPERTY_ID),
    ];

    const { result } = renderHook(() => useLiveClaimTemplate({ entityId: PAGE, spaceId: SPACE }));
    const model = result.current.data!;

    const supporting = model.sections.find(section => section.id === 'quotes');
    const opposing = model.sections.find(section => section.id === 'opposing-quotes');
    expect(supporting?.title).toBe('Supporting quotes');
    expect(supporting?.items.map(item => item.title)).toEqual(['Quote s1', 'Quote s2', 'Quote s3']);
    expect(opposing?.title).toBe('Opposing quotes');
    expect(opposing?.items.map(item => item.title)).toEqual(['Quote o1', 'Quote o2']);
    // Shown as a section, so not repeated under Properties.
    const propertyLabels = (model.graphConnections ?? []).flatMap(group => group.items.map(item => item.label));
    expect(propertyLabels).not.toContain('Quote o1');
  });

  it('shows no opposing quotes section for a claim without any', () => {
    state.page = pageEntity(CLAIM_TYPE_ID, [
      relation(TEMPLATE_ONTOLOGY.QUOTES_THAT_SUPPORT_CLAIMS_LIVE_PROPERTY_ID, 's1', SPACE, 'Quote s1'),
    ]);

    const { result } = renderHook(() => useLiveClaimTemplate({ entityId: PAGE, spaceId: SPACE }));

    expect(result.current.data!.sections.some(section => section.id === 'opposing-quotes')).toBe(false);
  });

  it('reads more claims in the topic and debates in the viewed space alone', () => {
    state.page = pageEntity(CLAIM_TYPE_ID, [relation(TOPICS_PROPERTY_ID, 'topic', SPACE)]);
    renderHook(() => useLiveClaimTemplate({ entityId: PAGE, spaceId: SPACE }));

    // No `spaceIds`: the record then scopes to `spaceId` only.
    expect(mocks.useClaimRecord).toHaveBeenCalledWith({ claimId: PAGE, spaceId: SPACE, topicIds: ['topic'] });
  });
});

describe('A route space id written differently', () => {
  it('still matches the store for Claim, Source and Event lists', () => {
    const sources = TEMPLATE_ONTOLOGY.SOURCES_PROPERTY_ID;
    state.corpus = [
      linked('a1', 'Supports, here', SPACE, [CLAIM_TYPE_ID], TEMPLATE_ONTOLOGY.CLAIM_SUPPORTS_PROPERTY_ID),
      linked('c1', 'Cites, here', SPACE, [CLAIM_TYPE_ID], sources),
      linked('e1', 'Related, here', SPACE, [CLAIM_TYPE_ID], TEMPLATE_ONTOLOGY.RELATED_ENTITIES_PROPERTY_ID),
    ];

    state.page = pageEntity(CLAIM_TYPE_ID);
    const claim = renderHook(() => useLiveClaimTemplate({ entityId: PAGE, spaceId: SPACE_DASHED }));
    expect(claim.result.current.data!.subClaims?.map(item => item.title)).toEqual(['Supports, here']);

    state.page = pageEntity(TEMPLATE_ONTOLOGY.ARTICLE_TYPE_ID);
    const source = renderHook(() => useLiveSourceTemplate({ entityId: PAGE, spaceId: SPACE_DASHED }));
    expect(source.result.current.data!.supportedClaims.map(item => item.title)).toEqual(['Cites, here']);

    state.page = pageEntity(ContentIds.NEWS_EVENT_TYPE);
    const event = renderHook(() => useLiveEventTemplate({ entityId: PAGE, spaceId: SPACE_DASHED }));
    expect(event.result.current.data!.claims.map(item => item.title)).toEqual(['Related, here']);
  });
});

describe('Event template', () => {
  it('lists related claims from the viewed space only', () => {
    state.page = pageEntity(ContentIds.NEWS_EVENT_TYPE);
    state.corpus = [
      linked('c1', 'Claim here', SPACE, [CLAIM_TYPE_ID], TEMPLATE_ONTOLOGY.RELATED_ENTITIES_PROPERTY_ID),
      linked('c2', 'Claim elsewhere', OTHER, [CLAIM_TYPE_ID], TEMPLATE_ONTOLOGY.RELATED_ENTITIES_PROPERTY_ID),
    ];

    const { result } = renderHook(() => useLiveEventTemplate({ entityId: PAGE, spaceId: SPACE }));

    expect(result.current.data!.claims.map(claim => claim.title)).toEqual(['Claim here']);
  });
});

describe('Source template', () => {
  it('lists citing claims, quotes and stories from the viewed space only', () => {
    state.page = pageEntity(TEMPLATE_ONTOLOGY.ARTICLE_TYPE_ID);
    const sources = TEMPLATE_ONTOLOGY.SOURCES_PROPERTY_ID;
    state.corpus = [
      linked('c1', 'Claim here', SPACE, [CLAIM_TYPE_ID], sources),
      linked('c2', 'Claim elsewhere', OTHER, [CLAIM_TYPE_ID], sources),
      linked('q1', 'Quote here', SPACE, [TEMPLATE_ONTOLOGY.QUOTE_TYPE_ID], sources),
      linked('q2', 'Quote elsewhere', OTHER, [TEMPLATE_ONTOLOGY.QUOTE_TYPE_ID], sources),
      linked('s1', 'Story here', SPACE, [TEMPLATE_ONTOLOGY.NEWS_STORY_TYPE_ID], sources),
      linked('s2', 'Story elsewhere', OTHER, [TEMPLATE_ONTOLOGY.NEWS_STORY_TYPE_ID], sources),
    ];

    const { result } = renderHook(() => useLiveSourceTemplate({ entityId: PAGE, spaceId: SPACE }));
    const model = result.current.data!;

    expect(model.supportedClaims.map(claim => claim.title)).toEqual(['Claim here']);
    expect(model.quotes?.map(quote => quote.text)).toEqual(['Quote here']);
    expect(model.sections.find(section => section.id === 'cited-by')?.items.map(item => item.title)).toEqual([
      'Story here',
    ]);
  });
});

describe('Podcast show template', () => {
  it('asks for episodes in the viewed space only', async () => {
    state.page = pageEntity(TEMPLATE_ONTOLOGY.PODCAST_TYPE_ID);
    renderHook(() => useLivePodcastShowTemplate({ entityId: PAGE, spaceId: SPACE }));

    const episodes = state.infiniteQueries.at(-1)!;
    expect(episodes.queryKey).toContain(SPACE);
    await episodes.queryFn({ pageParam: null });
    expect(state.graphqlVariables.at(-1)).toMatchObject({ showId: PAGE, spaceIds: [SPACE] });
  });
});

describe('Templates drawn from the page entity alone', () => {
  // Post, News story and Episode list only the page entity's own relations, which the store
  // filters to the space the entity is read in.
  it.each([
    ['Post', useLivePostTemplate, TEMPLATE_ONTOLOGY.POST_TYPE_ID],
    ['News story', useLiveNewsStoryTemplate, TEMPLATE_ONTOLOGY.NEWS_STORY_TYPE_ID],
    ['Episode', useLivePodcastEpisodeTemplate, TEMPLATE_ONTOLOGY.EPISODE_TYPE_ID],
  ] as const)('%s reads the page entity in the viewed space', (_, useTemplate, typeId) => {
    state.page = pageEntity(typeId);
    renderHook(() => useTemplate({ entityId: PAGE, spaceId: SPACE }));

    expect(state.entityReads).toContainEqual({ id: PAGE, spaceId: SPACE });
  });
});

describe('Topic template', () => {
  function topicCorpus() {
    state.page = pageEntity(TEMPLATE_ONTOLOGY.TOPIC_TYPE_ID);
    state.corpus = [
      linked('c1', 'Claim here', SPACE, [CLAIM_TYPE_ID], TOPICS_PROPERTY_ID),
      linked('c2', 'Claim elsewhere', OTHER, [CLAIM_TYPE_ID], TOPICS_PROPERTY_ID),
      linked('e1', 'Event here', SPACE, [TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID], TOPICS_PROPERTY_ID),
      linked('e2', 'Event elsewhere', OTHER, [TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID], TOPICS_PROPERTY_ID),
      // In the viewed space, but tagged with this topic only from another space.
      {
        ...linked('c3', 'Claim tagged elsewhere', SPACE, [CLAIM_TYPE_ID], TOPICS_PROPERTY_ID),
        relations: [relation(TOPICS_PROPERTY_ID, PAGE, OTHER)],
      },
      {
        ...linked('e3', 'Event tagged elsewhere', SPACE, [TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID], TOPICS_PROPERTY_ID),
        relations: [relation(TOPICS_PROPERTY_ID, PAGE, OTHER)],
      },
    ];
    state.coverage = [
      { entityId: 'r1', spaceId: SPACE, title: 'Source here' },
      { entityId: 'r2', spaceId: OTHER, title: 'Source elsewhere' },
      { entityId: 'r3', spaceId: VIEWER, title: 'Source the viewer added' },
      // In the viewed space, but tagged with this topic only in another space.
      { entityId: 'r4', spaceId: SPACE, relationSpaceId: OTHER, title: 'Source tagged elsewhere' },
    ];
  }

  it('lists claims, timeline items and sources from the viewed space only', async () => {
    topicCorpus();
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    await waitFor(() => expect(result.current.data?.claims).toBeDefined());
    const model = result.current.data!;
    expect(model.claims?.map(claim => claim.title)).toEqual(['Claim here']);
    expect(model.timelineHighlights?.map(item => item.title)).toEqual(['Event here']);
    expect(model.sections?.[0]?.items.map(item => item.title)).toEqual(['Source here']);
    expect(mocks.useTopicConnectionCounts).toHaveBeenCalledWith([PAGE], { spaceId: SPACE });
  });

  it('lists feed claims only once the viewed space is known to have tagged them', async () => {
    topicCorpus();
    state.corpus = [];
    state.feedClaims = [
      { entityId: 'f1', title: 'Feed claim tagged here', spaceId: SPACE },
      { entityId: 'f2', title: 'Feed claim tagged elsewhere', spaceId: SPACE },
    ];
    const { result, rerender } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
    // Held back while the check loads, rather than shown and then dropped.
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data!.claims ?? []).toEqual([]);

    state.taggedInSpace = new Set(['f1']);
    rerender();
    await waitFor(() =>
      expect(result.current.data!.claims?.map(claim => claim.title)).toEqual(['Feed claim tagged here'])
    );
  });

  it('lists the claims with the most votes first, then the rest in Best order, then Top, debate and linked claims (GEO-3876)', async () => {
    topicCorpus();
    state.bestClaims = [
      { entityId: 'b1', title: 'Best 1, accepted', spaceId: SPACE },
      { entityId: 'b2', title: 'Best 2, disputed', spaceId: SPACE },
    ];
    state.feedClaims = [
      { entityId: 't1', title: 'Top 1, most votes', spaceId: SPACE },
      { entityId: 'b2', title: 'Best 2, disputed', spaceId: SPACE },
    ];
    state.bestDebates = {
      fromSpaceFeed: false,
      items: [
        { entityId: 'd1', title: 'Debate', spaceId: SPACE, debateClaim: { entityId: 'dc1', name: 'Debated claim' } },
      ],
    };
    state.taggedInSpace = new Set(['b1', 'b2', 't1', 'd1']);
    // Top 1 has the most votes, then Best 1; the claims with none keep Best order and the fill order.
    const vote = (userId: string, objectId: string, voteType: number) => ({
      userId,
      objectId,
      spaceId: SPACE,
      voteType,
      voteKind: CLAIM_STANCE_VOTE_KIND,
    });
    state.votes = activeStanceVotes([
      vote('u1', 'b1', 0),
      vote('u2', 'b1', 0),
      ...['u1', 'u2', 'u3', 'u4', 'u5', 'u6'].map((u, i) => vote(u, 't1', i % 2)),
    ]);
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    await waitFor(() => expect(result.current.data?.claims).toBeDefined());
    const claims = result.current.data!.claims!;
    expect(claims.map(claim => claim.title)).toEqual([
      'Top 1, most votes',
      'Best 1, accepted',
      'Best 2, disputed',
      'Debated claim',
      'Claim here',
    ]);
    expect(claims.map(claim => claim.split.totalVotes)).toEqual([6, 2, undefined, undefined, undefined]);
    expect(claims.map(claim => claim.split.isSplit)).toEqual([true, false, true, true, true]);
  });

  it('keeps the sections loading past the usual wait until the claim vote counts are in (GEO-3876)', async () => {
    vi.useFakeTimers();
    try {
      topicCorpus();
      state.corpus = [];
      state.bestClaims = [{ entityId: 'b1', title: 'Best 1', spaceId: SPACE }];
      state.taggedInSpace = new Set(['b1']);
      const { result, rerender } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      // The other sections' wait (1.1 s) is over, but the Claims order needs its counts.
      expect(result.current.isSectionsLoading).toBe(true);

      state.votes = [];
      rerender();
      await act(async () => {
        vi.advanceTimersByTime(0);
      });
      expect(result.current.isSectionsLoading).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for the agenda claims before drawing the vote order, then puts them first (GEO-3876)', async () => {
    vi.useFakeTimers();
    try {
      topicCorpus();
      state.corpus = [];
      state.bestClaims = [
        { entityId: 'b1', title: 'Best 1', spaceId: SPACE },
        { entityId: 'b2', title: 'Best 2', spaceId: SPACE },
      ];
      state.taggedInSpace = new Set(['b1', 'b2']);
      const vote = (userId: string, objectId: string) => ({
        userId,
        objectId,
        spaceId: SPACE,
        voteType: 0,
        voteKind: CLAIM_STANCE_VOTE_KIND,
      });
      state.votes = activeStanceVotes([vote('u1', 'b2'), vote('u2', 'b2'), vote('u1', 'b1')]);
      state.agendaLoading = true;
      const { result, rerender } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      // Counts are in, but the agenda read that moves Best 1 to the top is not.
      expect(result.current.isSectionsLoading).toBe(true);

      state.agendaLoading = false;
      state.agendaClaims = [
        {
          id: 'b1',
          name: 'Best 1',
          spaceIds: [SPACE],
          topicSpaces: new Map([[PAGE, new Set([SPACE])]]),
          listedAt: 1,
        },
      ];
      rerender();
      await act(async () => {
        vi.advanceTimersByTime(0);
      });
      expect(result.current.isSectionsLoading).toBe(false);
      expect(result.current.data!.claims!.map(c => c.title)).toEqual(['Best 1', 'Best 2']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws the claims in Best order past the wait for their counts, and holds that order when the counts land (GEO-3876)', async () => {
    vi.useFakeTimers();
    try {
      topicCorpus();
      state.corpus = [];
      state.bestClaims = [
        { entityId: 'b1', title: 'Best 1', spaceId: SPACE },
        { entityId: 'b2', title: 'Best 2', spaceId: SPACE },
      ];
      state.taggedInSpace = new Set(['b1', 'b2']);
      const { result, rerender } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
      await act(async () => {
        vi.advanceTimersByTime(4100);
      });
      // The vote read is still out: the sections stop waiting and the rows keep Best order.
      expect(result.current.isSectionsLoading).toBe(false);
      expect(result.current.data!.claims!.map(c => c.title)).toEqual(['Best 1', 'Best 2']);

      // The counts land and would put Best 2 first: the rows already drawn stay put.
      state.votes = activeStanceVotes([
        { userId: 'u1', objectId: 'b2', spaceId: SPACE, voteType: 0, voteKind: CLAIM_STANCE_VOTE_KIND },
      ]);
      rerender();
      await act(async () => {
        vi.advanceTimersByTime(0);
      });
      expect(result.current.data!.claims!.map(c => [c.title, c.split.totalVotes])).toEqual([
        ['Best 1', undefined],
        ['Best 2', 1],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds the vote order when the counts change or a claim joins the list once the rows are drawn (GEO-3876)', async () => {
    topicCorpus();
    state.corpus = [];
    state.bestClaims = [
      { entityId: 'b1', title: 'Best 1', spaceId: SPACE },
      { entityId: 'b2', title: 'Best 2', spaceId: SPACE },
    ];
    state.taggedInSpace = new Set(['b1', 'b2', 'b3']);
    const vote = (userId: string, objectId: string) => ({
      userId,
      objectId,
      spaceId: SPACE,
      voteType: 0,
      voteKind: CLAIM_STANCE_VOTE_KIND,
    });
    const votesFor = (votes: [string, string][]) => activeStanceVotes(votes.map(([u, c]) => vote(u, c)));
    state.votes = votesFor([['u1', 'b2']]);
    const { result, rerender } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
    await waitFor(() => expect(result.current.data?.claims?.map(c => c.title)).toEqual(['Best 2', 'Best 1']));

    // The viewer votes and Best 1 pulls ahead: the count changes, the rows stay put.
    state.votes = votesFor([
      ['u1', 'b2'],
      ['u2', 'b1'],
      ['u3', 'b1'],
    ]);
    rerender();
    expect(result.current.data!.claims!.map(c => [c.title, c.split.totalVotes])).toEqual([
      ['Best 2', 1],
      ['Best 1', 2],
    ]);

    // A new claim joins the list with the most votes: the rows on screen stay put and it goes after them.
    state.bestClaims = [...state.bestClaims, { entityId: 'b3', title: 'Best 3', spaceId: SPACE }];
    state.votes = votesFor([
      ['u1', 'b2'],
      ['u2', 'b1'],
      ['u3', 'b1'],
      ['u1', 'b3'],
      ['u2', 'b3'],
      ['u3', 'b3'],
    ]);
    rerender();
    await waitFor(() => expect(result.current.data?.claims?.map(c => c.title)).toEqual(['Best 2', 'Best 1', 'Best 3']));
    rerender();
    expect(result.current.data!.claims!.map(c => c.title)).toEqual(['Best 2', 'Best 1', 'Best 3']);
  });

  it('shows the first 40 Best claims alone when Best has 40 or more', async () => {
    topicCorpus();
    state.bestClaims = Array.from({ length: 41 }, (_, i) => ({
      entityId: `b${i}`,
      title: `Best ${i}`,
      spaceId: SPACE,
    }));
    state.feedClaims = [{ entityId: 't1', title: 'Top 1', spaceId: SPACE }];
    state.taggedInSpace = new Set([...state.bestClaims.map(item => item.entityId), 't1']);
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    await waitFor(() => expect(result.current.data?.claims).toBeDefined());
    expect(result.current.data!.claims!.map(claim => claim.title)).toEqual(
      Array.from({ length: 40 }, (_, i) => `Best ${i}`)
    );
  });

  it('lists the newest News events by Event date, never News stories', async () => {
    topicCorpus();
    const dated = (id: string, name: string, spaceId: string, date: string | null): Entity => ({
      ...linked(id, name, spaceId, [TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID], TOPICS_PROPERTY_ID),
      values: date ? [eventDate(id, spaceId, date)] : [],
    });
    // Listed oldest first, the way a page ordered by last update can come back: an old event edited
    // last week sorts ahead of one that happened last week.
    state.corpus = [
      dated('old1', 'Event from 2025', SPACE, '2025-09-29T00:00:00Z'),
      dated('old2', 'Event from early 2026', SPACE, '2026-01-21T00:00:00Z'),
      dated('undated', 'Event with no date', SPACE, null),
      ...Array.from({ length: 8 }, (_, i) =>
        dated(`n${i}`, `November ${23 - i * 2}`, SPACE, `2026-11-${String(23 - i * 2).padStart(2, '0')}T00:00:00Z`)
      ),
      dated('mine', 'Viewer event, November 20', VIEWER, '2026-11-20T00:00:00Z'),
    ];
    state.viewerSpaceId = VIEWER;
    state.taggedInSpace = new Set(['story']);
    state.feedNews = {
      fromSpaceFeed: false,
      items: [{ entityId: 'story', title: 'Newest news story', spaceId: SPACE, createdAtSec: 1_900_000_000 }],
    };
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    await waitFor(() => expect(result.current.data?.timelineHighlights).toBeDefined());
    expect(result.current.data!.timelineHighlights!.map(item => item.title)).toEqual([
      'November 23',
      'November 21',
      'Viewer event, November 20',
      'November 19',
      'November 17',
      'November 15',
      'November 13',
      'November 11',
      // GEO-3920: the viewer's event no longer pushes the space's eighth out; "Show more" reads on.
      'November 9',
    ]);
    expect(result.current.data!.timelineHighlights![0]!.when).toBe('Nov 23, 2026');
  });

  it('lists an undated News event after every dated one, pre-1970 included', async () => {
    topicCorpus();
    state.corpus = [
      linked('undated', 'Event with no date', SPACE, [TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID], TOPICS_PROPERTY_ID),
      {
        ...linked('d1', 'Dated event', SPACE, [TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID], TOPICS_PROPERTY_ID),
        values: [eventDate('d1', SPACE, '2026-11-01T00:00:00Z')],
      },
      // Before 1970 its timestamp is negative, which must still rank above having no date at all.
      {
        ...linked('d0', 'Event from 1967', SPACE, [TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID], TOPICS_PROPERTY_ID),
        values: [eventDate('d0', SPACE, '1967-06-05T00:00:00Z')],
      },
    ];
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    await waitFor(() => expect(result.current.data?.timelineHighlights).toBeDefined());
    expect(result.current.data!.timelineHighlights!.map(item => [item.title, item.when])).toEqual([
      ['Dated event', 'Nov 1, 2026'],
      ['Event from 1967', 'Jun 5, 1967'],
      ['Event with no date', 'Event'],
    ]);
  });

  it('reads coverage by where the Topics relation was published, not only where the source lives', async () => {
    topicCorpus();
    state.viewerSpaceId = VIEWER;
    renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    const [pageRead, viewerRead] = mocks.useTopicCoverage.mock.calls.slice(-2).map(call => call[0]);
    expect(pageRead).toMatchObject({ spaceIds: [SPACE], scopeRelationToSpaces: true });
    expect(viewerRead).toMatchObject({ spaceIds: [VIEWER], scopeRelationToSpaces: true, enabled: true });
  });

  it('dates a source by when it was published, never by when it was added', async () => {
    topicCorpus();
    state.coverage = [
      { entityId: 'r1', spaceId: SPACE, title: 'Dated', publishedAt: '2003-08-24T00:00:00Z' },
      { entityId: 'r2', spaceId: SPACE, title: 'Undated' },
    ];
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    await waitFor(() => expect(result.current.data?.sections).toBeDefined());
    expect(result.current.data!.sections?.[0]?.items.map(item => [item.title, item.date])).toEqual([
      ['Dated', 'Aug 24, 2003'],
      ['Undated', undefined],
    ]);
  });

  it('keeps the viewer’s own personal-space sources for that viewer', async () => {
    topicCorpus();
    state.viewerSpaceId = VIEWER;
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    await waitFor(() => expect(result.current.data?.sections).toBeDefined());
    // Pinned first (GEO-3920): only this viewer sees them, and they just added them.
    expect(result.current.data!.sections?.[0]?.items.map(item => item.title)).toEqual([
      'Source the viewer added',
      'Source here',
    ]);
  });

  it.each([
    ['the viewer’s space is the page’s', SPACE],
    ['there is no viewer', null],
  ])('reads no second coverage when %s, and lists none of its cached rows', async (_, viewerSpaceId) => {
    topicCorpus();
    state.viewerSpaceId = viewerSpaceId;
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    const viewerRead = mocks.useTopicCoverage.mock.calls.at(-1)![0];
    expect(viewerRead.enabled).toBe(false);
    await waitFor(() => expect(result.current.data?.sections).toBeDefined());
    expect(result.current.data!.sections?.[0]?.items.map(item => item.title)).toEqual(['Source here']);
  });

  it('labels a claim split "Everyone", never another space', async () => {
    topicCorpus();
    // Votes on the listed claim cast in two spaces: one row counting both, named for no space.
    const vote = (userId: string, spaceId: string, voteType: number) => ({
      userId,
      objectId: 'c1',
      spaceId,
      voteType,
      voteKind: CLAIM_STANCE_VOTE_KIND,
    });
    state.votes = activeStanceVotes([vote('u1', SPACE, 0), vote('u2', OTHER, 0), vote('u3', OTHER, 1)]);
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    await waitFor(() => expect(result.current.data?.claims).toBeDefined());
    const [claim] = result.current.data!.claims!;
    expect(claim!.split.rows).toEqual([expect.objectContaining({ label: 'Everyone', voterCount: 3 })]);
  });

  it('names an X card’s author the way the Post page does, never a bogus handle (GEO-3824)', async () => {
    topicCorpus();
    state.coverage = [
      {
        entityId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
        spaceId: SPACE,
        title: 'A tweet',
        types: [{ id: TEMPLATE_ONTOLOGY.TWEET_TYPE_ID, name: 'Tweet' }],
      },
      {
        entityId: 'b1b2c3d4e5f60718293a4b5c6d7e8f90',
        spaceId: SPACE,
        title: 'A tweet with an app-route link',
        types: [{ id: TEMPLATE_ONTOLOGY.TWEET_TYPE_ID, name: 'Tweet' }],
      },
    ];
    // The Post page's lookup: an x.com/status/123 link yields no handle there, so none here.
    state.tweetAuthors = new Map([
      ['a1b2c3d4e5f60718293a4b5c6d7e8f90', { name: 'Shashank Joshi', handle: '@shashj' }],
      ['b1b2c3d4e5f60718293a4b5c6d7e8f90', { name: undefined, handle: undefined }],
    ]);
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    await waitFor(() => expect(result.current.data?.sections).toBeDefined());
    const [named, unnamed] = result.current.data!.sections![0]!.items;
    expect(named).toMatchObject({ publisher: 'Shashank Joshi', authorHandle: '@shashj' });
    expect(unnamed).toMatchObject({ publisher: 'Tweet', authorHandle: undefined });
  });

  it("labels each subtopic chip with the name of the space it opens in, else the graph's", async () => {
    const subtopic = (toId: string, graphName: string, names: { spaceId: string; text: string }[]) => {
      const rel = relation(TEMPLATE_ONTOLOGY.SUBTOPICS_PROPERTY_ID, toId, SPACE, graphName);
      return { ...rel, toEntity: { ...rel.toEntity, names } };
    };
    state.page = pageEntity(TEMPLATE_ONTOLOGY.TOPIC_TYPE_ID, [
      subtopic('s1', 'AGI', [
        { spaceId: OTHER, text: 'AGI' },
        { spaceId: SPACE, text: 'Artificial general intelligence (AGI)' },
      ]),
      subtopic('s2', 'AI prompting', [{ spaceId: OTHER, text: 'Prompt engineering' }]),
      { ...subtopic('s3', 'AI safety', [{ spaceId: OTHER, text: 'AI Safety' }]), toSpaceId: OTHER },
    ]);
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));

    await waitFor(() => expect(result.current.data?.subtopics).toBeDefined());
    expect(result.current.data!.subtopics!.map(chip => chip.label)).toEqual([
      'Artificial general intelligence (AGI)',
      'AI prompting',
      'AI Safety',
    ]);
  });

  describe('subtopic chips follow local Name edits', () => {
    const subtopicName = (id: string, spaceId: string, value: string, isDeleted = false) =>
      ({
        id,
        entity: { id: 's1', name: null },
        property: { id: SystemIds.NAME_PROPERTY, name: null, dataType: 'TEXT' },
        value,
        spaceId,
        isDeleted,
      }) as unknown as Value;

    const pageWithSubtopic = () => {
      const rel = relation(TEMPLATE_ONTOLOGY.SUBTOPICS_PROPERTY_ID, 's1', SPACE, 'AI for cyber defense');
      const fetched = {
        ...rel,
        toEntity: {
          ...rel.toEntity,
          names: [
            { spaceId: OTHER, text: 'AI for cyber defense' },
            { spaceId: SPACE, text: 'AI cybersecurity' },
          ],
        },
      };
      return pageEntity(TEMPLATE_ONTOLOGY.TOPIC_TYPE_ID, [resolveRelationNames(fetched)]);
    };

    const chipLabels = async () => {
      const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
      await waitFor(() => expect(result.current.data?.subtopics).toBeDefined());
      return result.current.data!.subtopics!.map(chip => chip.label);
    };

    afterEach(() => reactiveValues.set([]));

    it('shows a local rename in the target space', async () => {
      reactiveValues.set([
        subtopicName('n-other', OTHER, 'AI for cyber defense'),
        subtopicName('n-space', SPACE, 'Cyber defense with AI'),
      ]);
      state.page = pageWithSubtopic();

      expect(await chipLabels()).toEqual(['Cyber defense with AI']);
    });

    it("falls back to the global name once the target space's Name is deleted locally", async () => {
      reactiveValues.set([
        subtopicName('n-other', OTHER, 'AI for cyber defense'),
        subtopicName('n-space', SPACE, 'AI cybersecurity', true),
      ]);
      state.page = pageWithSubtopic();

      expect(await chipLabels()).toEqual(['AI for cyber defense']);
    });
  });
});

describe('Topic template paging (GEO-3920)', () => {
  const coverageRow = (entityId: string, title: string, extra: Record<string, unknown> = {}) => ({
    entityId,
    spaceId: SPACE,
    title,
    types: [],
    createdAtSec: 1_796_048_456,
    description: null,
    imageUrl: null,
    ...extra,
  });
  const tailPage = (rows: ReturnType<typeof coverageRow>[], hasNextPage: boolean) => ({
    rows,
    endCursor: hasNextPage ? `after-${rows.at(-1)?.entityId}` : null,
    hasNextPage,
  });
  const sources = (result: { current: ReturnType<typeof useLiveTopicTemplate> }) =>
    result.current.data!.sections![0]!.items.map(item => item.title);
  const sourcesMore = (result: { current: ReturnType<typeof useLiveTopicTemplate> }) =>
    result.current.data!.sections![0]!.more!;

  function pagedSources() {
    state.page = pageEntity(TEMPLATE_ONTOLOGY.TOPIC_TYPE_ID, [
      relation(TEMPLATE_ONTOLOGY.STORIES_PROPERTY_ID, 'story1', SPACE, 'Curated story'),
    ]);
    state.corpus = [];
    state.coverage = [
      { entityId: 'r1', spaceId: SPACE, title: 'Newest' },
      { entityId: 'r2', spaceId: SPACE, title: 'Second newest' },
    ];
    state.coverageHasNextPage = true;
  }

  it('reads nothing past the first page until Show more, then starts at its cursor and appends after Stories', async () => {
    pagedSources();
    const { result, rerender } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
    await waitFor(() => expect(result.current.data?.sections).toBeDefined());

    expect(sources(result)).toEqual(['Newest', 'Second newest', 'Curated story']);
    expect(sourcesMore(result)).toMatchObject({ hasMore: true, isLoading: false, isError: false });
    expect(state.coverageTailCalls.every(call => !call.enabled)).toBe(true);

    act(() => sourcesMore(result).onShowMore());
    expect(state.coverageTailCalls.at(-1)).toEqual({ anchorCursor: 'cursor-page-1', enabled: true });
    // A tail cached from an earlier visit is dropped, so the first press reads one page, not all.
    expect(state.removedQueries).toEqual([['tail', 'cursor-page-1']]);

    // Pending: the tile reads "Loading…" and stays.
    state.coverageTail = { isFetching: true };
    rerender();
    expect(sourcesMore(result)).toMatchObject({ hasMore: true, isLoading: true });

    // Page 2 lands; the Story it repeats keeps its place right after page 1.
    state.coverageTail = {
      data: { pages: [tailPage([coverageRow('story1', 'Curated story'), coverageRow('r3', 'Third')], true)] },
      hasNextPage: true,
    };
    rerender();
    expect(sources(result)).toEqual(['Newest', 'Second newest', 'Curated story', 'Third']);

    // A second press reads the next page through the same query.
    const fetchNextTailPage = vi.fn();
    state.fetchNextTailPage = fetchNextTailPage;
    act(() => sourcesMore(result).onShowMore());
    expect(fetchNextTailPage).toHaveBeenCalledTimes(1);

    // The last page: nothing is left, so the control goes, but the section still pages its layout.
    state.coverageTail = {
      data: {
        pages: [tailPage([coverageRow('r3', 'Third')], true), tailPage([coverageRow('r4', 'Oldest')], false)],
      },
      hasNextPage: false,
    };
    rerender();
    expect(sources(result)).toEqual(['Newest', 'Second newest', 'Curated story', 'Third', 'Oldest']);
    expect(sourcesMore(result).hasMore).toBe(false);
  });

  it('does nothing on a press while the first page is still the previous topic’s', async () => {
    // The side panel swaps topics without remounting, and keeps the last topic's first page on screen
    // while the next one loads. Its cursor belongs to that topic: anchoring here would draw its rows.
    pagedSources();
    state.coveragePlaceholder = true;
    const { result } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
    await waitFor(() => expect(result.current.data?.sections).toBeDefined());

    expect(sourcesMore(result)).toMatchObject({ hasMore: true, isLoading: true });
    act(() => sourcesMore(result).onShowMore());
    expect(state.coverageTailCalls.every(call => !call.enabled)).toBe(true);
    expect(state.removedQueries).toEqual([]);
  });

  it('holds the rows above the pages once a reader has paged, except the viewer’s own', async () => {
    pagedSources();
    state.viewerSpaceId = VIEWER;
    const { result, rerender } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
    await waitFor(() => expect(result.current.data?.sections).toBeDefined());
    act(() => sourcesMore(result).onShowMore());
    state.coverageTail = { data: { pages: [tailPage([coverageRow('r3', 'Third')], false)] } };
    rerender();
    expect(sources(result)).toEqual(['Newest', 'Second newest', 'Curated story', 'Third']);

    // A refetch brings a newer source onto page 1, a new Story, and the viewer publishes one of theirs.
    state.coverage = [
      { entityId: 'r0', spaceId: SPACE, title: 'Tagged a moment ago' },
      { entityId: 'r1', spaceId: SPACE, title: 'Newest, renamed' },
      { entityId: 'r2', spaceId: SPACE, title: 'Second newest' },
      { entityId: 'v1', spaceId: VIEWER, title: 'The viewer’s own' },
    ];
    state.page = pageEntity(TEMPLATE_ONTOLOGY.TOPIC_TYPE_ID, [
      relation(TEMPLATE_ONTOLOGY.STORIES_PROPERTY_ID, 'story0', SPACE, 'A newer story'),
      relation(TEMPLATE_ONTOLOGY.STORIES_PROPERTY_ID, 'story1', SPACE, 'Curated story'),
    ]);
    rerender();

    // Nothing the reader has passed moves: the arrivals wait for a reload, a held row takes fresh data.
    expect(sources(result)).toEqual(['The viewer’s own', 'Newest, renamed', 'Second newest', 'Curated story', 'Third']);
  });

  it('names Tweet authors on later pages from one lookup per page, leaving the first page’s alone', async () => {
    pagedSources();
    const tweet = { types: [{ id: TEMPLATE_ONTOLOGY.TWEET_TYPE_ID, name: 'Tweet' }] };
    state.coverage = [{ entityId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', spaceId: SPACE, title: 'First tweet', ...tweet }];
    state.tweetAuthors = new Map([['a1b2c3d4e5f60718293a4b5c6d7e8f90', { name: 'First author' }]]);
    const { result, rerender } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
    await waitFor(() => expect(result.current.data?.sections).toBeDefined());
    act(() => sourcesMore(result).onShowMore());

    state.coverageTail = {
      data: { pages: [tailPage([coverageRow('c1c2c3d4e5f60718293a4b5c6d7e8f90', 'Later tweet', tweet)], false)] },
    };
    state.tailTweetAuthors = new Map([
      ['c1c2c3d4e5f60718293a4b5c6d7e8f90', new Map([['c1c2c3d4e5f60718293a4b5c6d7e8f90', { name: 'Later author' }]])],
    ]);
    rerender();

    const items = result.current.data!.sections![0]!.items;
    expect(items.map(item => item.publisher)).toEqual(['First author', 'News story', 'Later author']);
  });

  it('shows a failed page as an error to retry: the first tail page by refetch, a later one by fetching it again', async () => {
    pagedSources();
    const { result, rerender } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
    await waitFor(() => expect(result.current.data?.sections).toBeDefined());
    act(() => sourcesMore(result).onShowMore());

    const refetchTail = vi.fn();
    const fetchNextTailPage = vi.fn();
    state.refetchTail = refetchTail;
    state.fetchNextTailPage = fetchNextTailPage;

    state.coverageTail = { isError: true };
    rerender();
    expect(sourcesMore(result)).toMatchObject({ hasMore: true, isLoading: false, isError: true });
    act(() => sourcesMore(result).onRetry());
    expect(refetchTail).toHaveBeenCalledTimes(1);

    state.coverageTail = {
      data: { pages: [tailPage([coverageRow('r3', 'Third')], true)] },
      hasNextPage: true,
      isError: true,
    };
    rerender();
    act(() => sourcesMore(result).onRetry());
    expect(fetchNextTailPage).toHaveBeenCalledTimes(1);
    // The rows already loaded stay.
    expect(sources(result)).toEqual(['Newest', 'Second newest', 'Curated story', 'Third']);
  });

  describe('Timeline', () => {
    const dated = (id: string, name: string, date: string | null, spaceId = SPACE): Entity => ({
      ...linked(id, name, spaceId, [TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID], TOPICS_PROPERTY_ID),
      values: date ? [eventDate(id, spaceId, date)] : [],
    });
    /** Twenty events, November 30 back to November 11. */
    const twenty = () =>
      Array.from({ length: 20 }, (_, i) =>
        dated(`n${i}`, `November ${30 - i}`, `2026-11-${String(30 - i).padStart(2, '0')}T00:00:00Z`)
      );
    const timeline = (result: { current: ReturnType<typeof useLiveTopicTemplate> }) =>
      result.current.data!.timelineHighlights!.map(item => item.title);

    it('grows the one read by doubling, keeps the rows shown in place, and holds a newer event back', async () => {
      state.page = pageEntity(TEMPLATE_ONTOLOGY.TOPIC_TYPE_ID);
      state.corpus = [...twenty(), dated('mine', 'Viewer event, November 12', '2026-11-12T00:00:00Z', VIEWER)];
      state.viewerSpaceId = VIEWER;
      const { result, rerender } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
      await waitFor(() => expect(result.current.data?.timelineHighlights).toBeDefined());

      const firstEight = Array.from({ length: 8 }, (_, i) => `November ${30 - i}`);
      // The viewer's November 12 is older than the oldest loaded row: it waits for paging to reach it.
      expect(timeline(result)).toEqual(firstEight);
      expect(result.current.data!.timelineMore).toMatchObject({ hasMore: true, isLoading: false, isError: false });

      // A newer event arrives in the store before the press: the bigger read would put it on top.
      state.corpus = [...state.corpus, dated('late', 'December 1', '2026-12-01T00:00:00Z')];
      act(() => result.current.data!.timelineMore!.onShowMore());
      rerender();

      expect(state.eventsReadFirsts).toContain(16);
      expect(timeline(result)).toEqual([
        ...firstEight,
        'November 22',
        'November 21',
        'November 20',
        'November 19',
        'November 18',
        'November 17',
        'November 16',
        // November 15 is the read's sixteenth row no longer: December 1 took a slot, and is held.
      ]);

      act(() => result.current.data!.timelineMore!.onShowMore());
      rerender();
      expect(state.eventsReadFirsts).toContain(32);
      const all = timeline(result);
      // Everything, the viewer's own sorted in once in range, and the late arrival still held.
      expect(all.slice(-5)).toEqual([
        'November 14',
        'November 13',
        'November 12',
        'Viewer event, November 12',
        'November 11',
      ]);
      expect(all).not.toContain('December 1');
      expect(result.current.data!.timelineMore!.hasMore).toBe(false);
    });

    it('keeps the rows the reader had, in order, when the bigger read fails, and retries it', async () => {
      state.page = pageEntity(TEMPLATE_ONTOLOGY.TOPIC_TYPE_ID);
      state.corpus = twenty();
      state.failEventsReadsAbove = 8;
      const { result, rerender } = renderHook(() => useLiveTopicTemplate({ entityId: PAGE, spaceId: SPACE }));
      await waitFor(() => expect(result.current.data?.timelineHighlights).toBeDefined());
      const firstEight = timeline(result);

      act(() => result.current.data!.timelineMore!.onShowMore());
      rerender();

      expect(timeline(result)).toEqual(firstEight);
      expect(result.current.data!.timelineMore).toMatchObject({ hasMore: true, isLoading: false, isError: true });
      const refetchEvents = vi.fn();
      state.refetchEvents = refetchEvents;
      act(() => result.current.data!.timelineMore!.onRetry());
      expect(refetchEvents).toHaveBeenCalledTimes(1);
    });

    it('draws another topic unpaged, without the last one’s pages, and gives them back on return', async () => {
      // The side panel swaps topics under one mounted page, so paging state outlives a topic switch.
      const OTHER_TOPIC = '9a1f2c3d4e5f40718293a4b5c6d7e8f9';
      pagedSources();
      state.corpus = twenty();
      const { result, rerender } = renderHook(
        ({ entityId }: { entityId: string }) => useLiveTopicTemplate({ entityId, spaceId: SPACE }),
        { initialProps: { entityId: PAGE } }
      );
      await waitFor(() => expect(result.current.data?.timelineHighlights).toBeDefined());

      act(() => sourcesMore(result).onShowMore());
      state.coverageTail = { data: { pages: [tailPage([coverageRow('r3', 'Third')], false)] } };
      act(() => result.current.data!.timelineMore!.onShowMore());
      rerender({ entityId: PAGE });
      expect(sources(result)).toContain('Third');
      expect(state.eventsReadFirsts.at(-1)).toBe(16);

      rerender({ entityId: OTHER_TOPIC });
      expect(sources(result)).not.toContain('Third');
      expect(state.coverageTailCalls.at(-1)).toMatchObject({ enabled: false });
      expect(state.eventsReadFirsts.at(-1)).toBe(8);
      expect(sourcesMore(result)).toMatchObject({ hasMore: true, isLoading: false, isError: false });

      rerender({ entityId: PAGE });
      expect(sources(result)).toEqual(['Newest', 'Second newest', 'Curated story', 'Third']);
      expect(state.eventsReadFirsts.at(-1)).toBe(16);
    });
  });
});
