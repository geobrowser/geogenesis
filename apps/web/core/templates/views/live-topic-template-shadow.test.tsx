import { act, cleanup, render } from '@testing-library/react';

import * as React from 'react';

import { Effect } from 'effect';
import { Provider, createStore } from 'jotai';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FEATURED_TAG_ID, TAG_PROPERTY_ID } from '~/core/constants';
import { featureFlagsStorageKey } from '~/core/state/feature-flags';
import { EntityQuery, type WhereCondition } from '~/core/sync/experimental_query-layer';
import type { Entity, Relation } from '~/core/types';

import { CLAIM_STANCE_VOTE_KIND, activeStanceVotes } from '../adapters/topic-claim-votes';
import { TopicClaimsShadowGate } from '../adapters/topic-claims-shadow-gate';
import { TEMPLATE_ONTOLOGY } from '../ontology';
import { LiveTopicTemplateView } from './live-topic-template-view';

/**
 * GEO-3940's hard rule, on the real `useLiveTopicTemplate` and view: with the shadow flag off the Topic
 * page makes no new request and renders as often as without the gate; with it on, whatever gaia
 * answers (or never answers) the page shows the same rows with the same loading timeline. The hook's
 * reads are stubbed as `template-space-scope.test.tsx` does, with the data already in, as the server
 * prefetch hands it over.
 */

const SPACE = '89bd89bf28ff8a0963faf92a8c905e20';
const PAGE = '4ed3162278994f29bde7a6f7cf60e28e';
const hex = (n: number) => n.toString(16).padStart(32, '0');
const CLAIMS = [1, 2, 3, 4].map(n => ({ entityId: hex(n), title: `Claim ${n}`, spaceId: SPACE }));

const state = vi.hoisted(() => ({
  page: null as Entity | null,
  votes: undefined as unknown,
  bestClaims: undefined as { entityId: string; title: string; spaceId: string }[] | undefined,
  taggedInSpace: null as Set<string> | null,
  /** GraphQL operations asked for, by name. */
  operations: [] as string[],
  /** How gaia's `topicClaims` answers: rows, or never. */
  gaia: { kind: 'rows', rows: [] } as
    { kind: 'rows'; rows: unknown[] } | { kind: 'never' } | { kind: 'fail'; message: string; status?: number },
  renders: [] as { claims: string[]; isLoadingSections: boolean | undefined }[],
  gateRemoved: false,
  shadowImported: false,
  captured: [] as { event: string; properties: Record<string, unknown> }[],
  /** Reads of the votes query result's `dataUpdatedAt` (each subscribes the reader to it). */
  votesUpdatedAtReads: 0,
}));

vi.mock('~/core/sync/use-store', () => ({
  useValues: () => [],
  useQueryEntity: () => ({ entity: state.page, isLoading: false }),
  useQueryEntities: ({
    where,
    first,
    enabled = true,
  }: {
    where: WhereCondition;
    first?: number;
    enabled?: boolean;
  }) => {
    if (!enabled) return { entities: [], isLoading: false };
    const matched = new EntityQuery([] as Entity[]).where(where).execute();
    return {
      entities: first ? matched.slice(0, first) : matched,
      isLoading: false,
      hasData: true,
      isPlaceholderData: false,
      error: null,
      isFetching: false,
      refetch: vi.fn(),
      hasNextPage: false,
    };
  },
}));

vi.mock('@tanstack/react-query', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({
    data:
      queryKey[1] === 'multi-space-votes'
        ? state.votes
        : queryKey[1] === 'best-claims'
          ? state.bestClaims
          : queryKey[0] === 'recent-agenda-claims'
            ? []
            : undefined,
    isLoading: false,
    // React Query v5 tracks which result fields a component reads and re-renders it when one changes.
    get dataUpdatedAt() {
      if (queryKey[1] === 'multi-space-votes') state.votesUpdatedAtReads++;
      return queryKey[1] === 'multi-space-votes' ? 1_000 : 0;
    },
  }),
  useQueryClient: () => ({
    invalidateQueries: vi.fn(),
    removeQueries: vi.fn(),
    getQueryState: (queryKey: unknown[]) =>
      queryKey[1] === 'multi-space-votes' ? { dataUpdatedAt: 1_000 } : undefined,
  }),
  useQueries: ({ queries, combine }: { queries: unknown[]; combine?: (r: { data: unknown }[]) => unknown }) => {
    const results = queries.map(() => ({ data: undefined }));
    return combine ? combine(results) : results;
  },
  useInfiniteQuery: () => ({ data: undefined, isLoading: false, hasNextPage: false, fetchNextPage: vi.fn() }),
}));

vi.mock('~/core/io/graphql-client', () => ({
  graphql: ({
    query,
    decoder,
  }: {
    query: { definitions: { name?: { value: string } }[] };
    decoder: (data: unknown) => unknown;
  }) => {
    const name = query.definitions[0]?.name?.value ?? 'anonymous';
    state.operations.push(name);
    if (name === 'TopicClaimsShadow') {
      if (state.gaia.kind === 'never') return Effect.never;
      if (state.gaia.kind === 'fail') {
        // The client's own error shape: an Error carrying the HTTP status.
        return Effect.fail(Object.assign(new Error(state.gaia.message), { status: state.gaia.status }));
      }
      return Effect.succeed(decoder({ topicClaims: state.gaia.rows }));
    }
    if (name === 'FeaturedTopicClaimsShadow') return Effect.succeed(decoder({ featuredTopicClaims: [] }));
    return Effect.succeed(decoder({}));
  },
}));

vi.mock('~/core/analytics', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/analytics')>()),
  captureExperimental: (event: string, properties: Record<string, unknown>) =>
    state.captured.push({ event, properties }),
}));

vi.mock('~/core/sync/store', () => ({
  reactiveValues: { get: () => [] },
  reactiveRelations: { get: () => [] },
}));

vi.mock('~/core/templates/adapters/topic-claims-shadow', async importOriginal => {
  state.shadowImported = true;
  return importOriginal();
});

vi.mock('~/core/templates/adapters/topic-claims-shadow-gate', async importOriginal => {
  const real = await importOriginal<typeof import('~/core/templates/adapters/topic-claims-shadow-gate')>();
  return {
    TopicClaimsShadowGate: (props: React.ComponentProps<typeof real.TopicClaimsShadowGate>) =>
      state.gateRemoved ? null : <real.TopicClaimsShadowGate {...props} />,
  };
});

vi.mock('~/core/templates/views/topic-template', () => ({
  TopicTemplate: ({
    model,
    isLoadingSections,
  }: {
    model: { claims?: { id: string; title: string }[] };
    isLoadingSections?: boolean;
  }) => {
    const claims = (model.claims ?? []).map(claim => `${claim.id}:${claim.title}`);
    state.renders.push({ claims, isLoadingSections });
    return (
      <ol>
        {claims.map(claim => (
          <li key={claim}>{claim}</li>
        ))}
      </ol>
    );
  },
}));
vi.mock('~/core/templates/primitives/template-shell', () => ({ useEntityTemplatePageOnScreen: () => {} }));
vi.mock('~/core/follows/follow-control', () => ({ TopicFollowControl: () => null }));
vi.mock('~/partials/entity-page/entity-page-actions', () => ({ EntityPageActions: () => null }));

vi.mock('~/core/hooks/use-space', () => ({ useSpace: () => ({ space: null }) }));
vi.mock('~/core/hooks/use-personal-space-id', () => ({ usePersonalSpaceId: () => ({ personalSpaceId: null }) }));
vi.mock('~/core/responses/use-claim-response-summaries', () => ({
  useClaimResponseSummaryBatch: () => ({ data: undefined }),
}));
vi.mock('~/core/templates/adapters/use-live-entity-actions', () => ({ useLiveEntityActions: () => ({}) }));
vi.mock('~/core/templates/adapters/use-topic-tagged-in-space', () => ({
  useTopicTaggedInSpace: ({ entityIds }: { entityIds: string[] }) => ({
    tagged: state.taggedInSpace,
    isLoading: entityIds.length > 0 && state.taggedInSpace === null,
  }),
}));
vi.mock('~/core/templates/adapters/use-viewer-sources', () => ({
  useEntityWithViewerSources: ({ entity }: { entity: Entity | null }) => entity,
  useViewerSpaceId: () => null,
  useViewerTopicSources: () => [],
}));
vi.mock('~/core/templates/adapters/use-hydrated-source-cards', () => ({
  useHydratedSourceCards: () => ({ items: [], isLoading: false }),
  usePostAuthorMetadata: () => undefined,
}));
vi.mock('~/core/templates/adapters/use-template-claim-vote-counts', () => ({
  useTemplateClaimVoteCounts: () => ({ countsFor: () => null, labelFor: (_: string, label: string) => label }),
}));
vi.mock('~/core/templates/adapters/use-topic-media-batch', () => ({
  useTopicMediaBatch: () => ({ data: undefined }),
  useEntitySummaryBatch: () => ({ data: undefined }),
}));
vi.mock('~/core/templates/adapters/use-debate-participants-batch', () => ({
  useDebateParticipantsBatch: () => ({ data: undefined }),
  resolveDebateStillSrc: () => null,
}));
vi.mock('~/core/debates/claims-best-order', () => ({
  useClaimsBestOrder: () => ({ rankByClaimId: new Map(), isReady: true }),
  sortClaimsByBest: (page: Entity[]) => page,
}));
vi.mock('~/core/topics/browse/use-topic-ancestors', () => ({ useTopicAncestors: () => [] }));
vi.mock('~/core/topics/browse/use-topic-connection-counts', () => ({
  useTopicConnectionCounts: () => ({ countsByTopicId: null }),
}));
vi.mock('~/core/topics/browse/use-topic-coverage', () => ({
  useTopicCoverage: () => ({
    page: { rows: [], endCursor: null, hasNextPage: false },
    isLoading: false,
    isPlaceholderData: false,
  }),
  topicCoverageMoreQueryKey: (_args: unknown, anchorCursor: string | null) => ['tail', anchorCursor],
  useTopicCoverageMore: () => ({
    data: undefined,
    hasNextPage: false,
    isFetching: false,
    isError: false,
    fetchNextPage: () => {},
    refetch: () => {},
  }),
}));

function featuredRelation(): Relation {
  return {
    id: 'featured',
    entityId: 'featured',
    type: { id: TAG_PROPERTY_ID, name: null },
    fromEntity: { id: PAGE, name: null },
    toEntity: { id: FEATURED_TAG_ID, name: 'Featured', value: '' },
    renderableType: 'RELATION',
    spaceId: SPACE,
  } as Relation;
}

function vote(userId: string, objectId: string) {
  return { userId, objectId, spaceId: SPACE, voteType: 0, voteKind: CLAIM_STANCE_VOTE_KIND };
}

/** Claim 3 has the most votes, then 1; 2 and 4 none: the page draws 3, 1, 2, 4. */
function seedPage() {
  state.page = {
    id: PAGE,
    name: 'Topic',
    description: null,
    spaces: [SPACE],
    types: [{ id: TEMPLATE_ONTOLOGY.TOPIC_TYPE_ID, name: null }],
    relations: [featuredRelation()],
    values: [],
  };
  state.bestClaims = CLAIMS;
  state.taggedInSpace = new Set(CLAIMS.map(claim => claim.entityId));
  state.votes = activeStanceVotes([vote('u1', hex(3)), vote('u2', hex(3)), vote('u3', hex(3)), vote('u1', hex(1))]);
}

const PAGE_ORDER = [3, 1, 2, 4].map(n => `${hex(n)}:Claim ${n}`);

function gaiaRows(order: number[]) {
  const votes: Record<number, number> = { 3: 3, 1: 1 };
  return order.map((n, i) => ({
    position: i + 1,
    entityId: hex(n),
    claimSpaceId: SPACE,
    name: `Claim ${n}`,
    claimGroup: 'fill',
    source: 'best',
    voteCount: votes[n] ?? 0,
  }));
}

function setStoredFlag(on: boolean) {
  if (on) window.localStorage.setItem(featureFlagsStorageKey, JSON.stringify({ topicClaimsShadow: true }));
  else window.localStorage.removeItem(featureFlagsStorageKey);
}

/** A direct load: a fresh jotai store (it reads the stored flags on init), the real view and hook. */
async function loadPage(ms = 20_000, store = createStore()) {
  // With the flag on, load the shadow chunk up front: how long a cold import takes is real time, which
  // fake timers can't wait out (it made the first flag-on test flaky on CI).
  if (window.localStorage.getItem(featureFlagsStorageKey)) await import('../adapters/topic-claims-shadow');
  const view = render(
    <Provider store={store}>
      <LiveTopicTemplateView entityId={PAGE} spaceId={SPACE} />
    </Provider>
  );
  // The shadow chunk is a real dynamic import, which fake timers don't move: let it land first.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  return view;
}

const shadowOperations = () =>
  state.operations.filter(name => name === 'TopicClaimsShadow' || name === 'FeaturedTopicClaimsShadow');

beforeEach(() => {
  vi.useFakeTimers();
  state.operations = [];
  state.renders = [];
  state.captured = [];
  state.votesUpdatedAtReads = 0;
  state.gateRemoved = false;
  state.gaia = { kind: 'rows', rows: gaiaRows([3, 1, 2, 4]) };
  window.sessionStorage.clear();
  setStoredFlag(false);
  seedPage();
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (state.shadowImported) {
    const shadow = await import('../adapters/topic-claims-shadow');
    shadow.resetTopicClaimsShadowForTests();
  }
});

describe('Topic page shadow compare: hard rule (GEO-3940)', () => {
  // First in the file: once a flag-on test loads the shadow module, it stays loaded.
  it('H1 flag off: no topicClaims or featuredTopicClaims request, and the shadow module is never loaded', async () => {
    await loadPage();
    expect(state.renders.at(-1)?.claims).toEqual(PAGE_ORDER);
    expect(shadowOperations()).toEqual([]);
    expect(state.shadowImported).toBe(false);
    expect(state.captured).toEqual([]);
  });

  it('H2 flag off: TopicTemplate renders as many times as with the gate removed', async () => {
    state.gateRemoved = true;
    await loadPage();
    const master = state.renders.map(render => ({ ...render }));
    cleanup();

    state.renders = [];
    state.gateRemoved = false;
    await loadPage();
    expect(state.renders.length).toBe(master.length);
    expect(state.renders).toEqual(master);
  });

  it("flag off: the page doesn't read the vote counts' dataUpdatedAt, so a refetch of the same counts re-renders nothing", async () => {
    // React Query re-renders on a change to any result field the component read. Master reads `data`,
    // `isLoading`, `isError` and `isPlaceholderData`; reading `dataUpdatedAt` as well re-rendered the
    // whole Topic page on every vote refetch (window focus, after a vote) that brought back the same counts.
    await loadPage();
    expect(state.renders.at(-1)?.claims).toEqual(PAGE_ORDER);
    expect(state.votesUpdatedAtReads).toBe(0);
  });

  it('H3 flag on, gaia answers a reversed order: TopicTemplate gets what it gets with the flag off', async () => {
    await loadPage();
    const off = state.renders.map(render => ({ ...render }));
    cleanup();

    state.renders = [];
    state.gaia = { kind: 'rows', rows: gaiaRows([4, 2, 1, 3]) };
    setStoredFlag(true);
    await loadPage();
    expect(state.operations.filter(name => name === 'TopicClaimsShadow')).toHaveLength(1);
    expect(state.captured.at(-1)?.properties).toMatchObject({ outcome: 'mismatch' });
    expect(state.renders).toEqual(off);
  });

  it('H4 flag on, the gaia read never resolves: same loading timeline and rows as flag off', async () => {
    await loadPage(40_000);
    const off = state.renders.map(render => ({ ...render }));
    cleanup();

    state.renders = [];
    state.gaia = { kind: 'never' };
    setStoredFlag(true);
    await loadPage(40_000);
    expect(state.operations.filter(name => name === 'TopicClaimsShadow')).toHaveLength(1);
    expect(state.captured.at(-1)?.properties).toMatchObject({ outcome: 'timeout' });
    expect(state.renders).toEqual(off);
  });

  it('H5 the server HTML is the same with the flag stored on and off: the gate renders nothing there', () => {
    const html = () =>
      renderToString(
        <Provider store={createStore()}>
          <LiveTopicTemplateView entityId={PAGE} spaceId={SPACE} />
        </Provider>
      );
    const off = html();
    setStoredFlag(true);
    expect(html()).toBe(off);
    expect(
      renderToString(
        <Provider store={createStore()}>
          <TopicClaimsShadowGate topicId={PAGE} spaceId={SPACE} isSectionsLoading={false} inputs={{} as never} />
        </Provider>
      )
    ).toBe('');
  });

  it('B1 direct load with server-hydrated data and the flag in localStorage compares once', async () => {
    setStoredFlag(true);
    await loadPage();
    expect(state.operations.filter(name => name === 'TopicClaimsShadow')).toHaveLength(1);
    const events = state.captured.filter(capture => capture.event === 'experimental.topic_claims_shadow');
    expect(events).toHaveLength(1);
    expect(events[0].properties).toMatchObject({
      outcome: 'match',
      page_order: 'votes',
      compared_topic_id: PAGE,
      compared_space_id: SPACE,
      compared_count: 4,
      votes_refetched_before_read: false,
    });
    // The counts' age comes from the votes query's own state, through the client.
    expect(typeof events[0].properties.page_votes_age_ms).toBe('number');
  });

  it('following a link to another Featured topic compares that topic too (the route reuses the view)', async () => {
    setStoredFlag(true);
    const store = createStore();
    const view = await loadPage(20_000, store);
    expect(state.captured.map(capture => capture.properties.compared_topic_id)).toEqual([PAGE]);

    const next = 'b'.repeat(32);
    state.page = {
      ...state.page!,
      id: next,
      relations: [{ ...featuredRelation(), fromEntity: { id: next, name: null } }],
    };
    view.rerender(
      <Provider store={store}>
        <LiveTopicTemplateView entityId={next} spaceId={SPACE} />
      </Provider>
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(state.operations.filter(name => name === 'TopicClaimsShadow')).toHaveLength(2);
    expect(state.captured.map(capture => capture.properties.compared_topic_id)).toEqual([PAGE, next]);
    expect(state.captured.at(-1)?.properties).toMatchObject({ outcome: 'match', page_order: 'votes' });
  });

  it('a failed live read logs the HTTP status as error_code, and a schema without the field as unavailable', async () => {
    setStoredFlag(true);
    state.gaia = { kind: 'fail', message: 'Bad gateway', status: 502 };
    await loadPage();
    expect(state.captured.at(-1)?.properties).toMatchObject({ outcome: 'error', error_code: '502' });
    cleanup();

    const shadow = await import('../adapters/topic-claims-shadow');
    shadow.resetTopicClaimsShadowForTests();
    window.sessionStorage.clear();
    state.gaia = { kind: 'fail', message: 'Cannot query field "topicClaims" on type "Query".', status: 400 };
    await loadPage();
    expect(state.captured.at(-1)?.properties).toMatchObject({ outcome: 'unavailable' });
  });

  it('does not run on the space homepage, even with the flag on', async () => {
    setStoredFlag(true);
    render(
      <Provider store={createStore()}>
        <LiveTopicTemplateView entityId={PAGE} spaceId={SPACE} embedded />
      </Provider>
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(shadowOperations()).toEqual([]);
  });
});
