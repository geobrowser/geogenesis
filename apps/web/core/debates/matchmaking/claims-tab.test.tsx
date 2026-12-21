import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';

import type { ReactElement } from 'react';

import { Provider, atom, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MatchmakingClaim } from '../api';
import { type DebateClaimListId, DrawnHubListProvider } from '../debate-claim-card-surface';
import type { AgendaClaimFilter } from '../todays-claims/agenda-claim-filter';
import { ClaimsTab } from './claims-tab';
import { HUB_SCROLL_SELECTOR, HubScrollSelectorProvider } from './hub-scroll';
import { panelFilters } from './panel-filters-fixtures';
import {
  debatesHubExploreSearchAtom,
  debatesHubExploreShowAtom,
  debatesHubExploreSpaceIdsAtom,
  debatesHubHideMyPositionsAtom,
  debatesHubPanelExploreSearchAtom,
  debatesHubPanelExploreSpaceIdsAtom,
  debatesHubPositionsSpaceIdsAtom,
  lobbyExploreSearchAtom,
} from '~/atoms';

const mocks = vi.hoisted(() => ({
  promptSignIn: vi.fn(),
  /** Privy's answer; the tab's signed-out paths hang off it. */
  authenticated: true,
  /** The viewer's personal space — what a vote's `userId` is, and what the exclusion asks by. */
  personalSpaceId: 'viewer-space' as string | null,
  personalSpaceLoading: false,
  /**
   * Claims the *graph* has recorded the viewer answering, which is what `excludeAnsweredBy` leaves
   * out server-side. Separate from `debateClaimRows`, geo-chat's record, which leads it by the
   * indexer lag — so a test can be about either half.
   */
  graphAnsweredIds: new Set<string>(),
  claims: [] as MatchmakingClaim[],
  /** Which tag each enabled render of the graph hook asked for, in order. */
  tagsAskedFor: [] as string[],
  /** One catalog per tag id, as the real hook keys them. */
  taggedClaims: {} as Record<
    string,
    Array<{
      claimEntityId: string;
      spaceId: string;
      name: string;
      description: string | null;
      rankingScore: number | null;
    }>
  >,
  featuredClaims: [] as Array<{
    claimEntityId: string;
    spaceId: string;
    name: string;
    description: string | null;
    rankingScore: number | null;
  }>,
  featuredLoading: false,
  debateClaimGroups: [] as Array<Array<{ spaceId: string; claimIds: string[] }>>,
  /** geo-chat's per-space claim rows, keyed by the space that answered for them. */
  debateClaimRows: [] as Array<Record<string, unknown> & { claim_entity_id: string; space_id: string }>,
  claimEntityLookups: [] as string[][],
  /** A failed per-space geo-chat lookup — reported as a flag, as the real hook does. */
  taggedRowsError: false,
  unreadableSpaceIds: [] as string[],
  /** The per-space lookup still in flight, which is where the viewer's own side comes from. */
  taggedRowsLoading: false,
  /** What the tab asked the server to narrow by, in order. */
  taggedFiltersAskedFor: [] as any[],
  /** The same, for the space menu's own count — which must carry every filter but the space one. */
  spaceFacetFiltersAskedFor: [] as any[],
  taggedHasNextPage: false,
  fetchNextTaggedPage: vi.fn(),
  /** Privy can report authenticated before it has rehydrated the user, so this is separable. */
  accountKey: 'account-1' as string | null,
  /** A failed entity hydration, which is where the graph-backed list gets its topics. */
  claimEntitiesError: null as Error | null,
  /** A failed tag catalog — the query that says which claims the list is made of. */
  taggedCatalogError: null as Error | null,
  claimEntities: [] as Array<{
    id: string;
    name: string | null;
    description: string | null;
    spaces: string[];
    values: Array<{ property: { id: string }; spaceId: string; value: string }>;
    relations: Array<{ type: { id: string }; toEntity: { id: string; name: string | null } }>;
  }>,
  lastEnabled: true,
  facetSpaceIds: [] as string[],
  pageSize: null as number | null,
  lastEnabledData: undefined as unknown,
  spaceAllowlist: null as Set<string> | null,
  memberSpaceIds: null as Set<string> | null,
  allowlistLoading: false,
  isSettlingMemberships: false,
  publishableSpaceIds: null as Set<string> | null,
  publishableLoading: false,
  scopeHeldOver: false,
  sidebarData: null as unknown,
  fetchedSpaceIds: [] as string[][],
  spacesLoading: false,
  lastQuery: null as unknown,
  hasNextPage: false,
  fetchNextPage: vi.fn(),
  observed: [] as Element[],
  /** The root each observed element was measured against, `null` for the viewport. */
  roots: new Map<Element, Element | null>(),
  triggers: [] as (() => void)[],
  /** Scrolls everything observed into view. Null-safe so a test with nothing observed still reads. */
  trigger: () => mocks.triggers.forEach(fire => fire()),
}));

// `pending-personal-space` reads localStorage at module scope (`atomWithStorage` with
// `getOnInit`), and the storage jsdom hands back here has no `getItem`. The throw happens while
// the module graph is still being built, so it takes this whole file down at collection — every
// test in it, on master and in CI alike. Reached through the claim card.
vi.mock('~/core/state/pending-personal-space', () => ({
  PENDING_PERSONAL_SPACE_PREFIX: 'pending:',
  pendingPersonalSpaceAtom: { toString: () => 'pendingPersonalSpaceAtom' },
  pendingPersonalSpaceId: (topicId: string) => `pending:${topicId}`,
  isPendingPersonalSpaceId: (spaceId: string | null | undefined) =>
    typeof spaceId === 'string' && spaceId.startsWith('pending:'),
  usePendingPersonalSpace: () => ({ isPending: false }),
}));

vi.mock('~/core/hooks/use-personal-space-id', () => ({
  usePersonalSpaceId: () => ({ personalSpaceId: mocks.personalSpaceId, isLoading: mocks.personalSpaceLoading }),
}));

vi.mock('~/core/debates/use-claim-space-allowlist', () => ({
  useClaimSpaceAllowlist: () => ({
    allowlist: mocks.spaceAllowlist,
    // Null rather than empty by default: unknown, so the space filter is left alone. The cases
    // about the member default set it explicitly.
    memberSpaceIds: mocks.memberSpaceIds,
    isLoading: mocks.allowlistLoading,
    isSettlingMemberships: mocks.isSettlingMemberships,
  }),
}));

vi.mock('~/core/debates/use-debate-publishable-spaces', async importOriginal => ({
  // The real predicate: normalization and the null-means-unknown rule are the parts under test.
  ...(await importOriginal<typeof import('../use-debate-publishable-spaces')>()),
  useDebatePublishableSpaces: () => ({
    publishableSpaceIds: mocks.publishableSpaceIds,
    isLoading: mocks.publishableLoading,
  }),
}));

vi.mock('./hooks', () => ({
  useMatchmakingClaims: (query: unknown, enabled: boolean) => {
    mocks.lastQuery = query;
    mocks.lastEnabled = enabled;
    // `placeholderData: keepPreviousData` outlives `enabled: false`, so a disabled query still
    // hands back the last key's pages — facets included. Modelled, because a mock that returns
    // nothing here makes masking look unnecessary.
    if (!enabled) {
      return {
        data: mocks.lastEnabledData,
        isLoading: false,
        error: null,
        hasNextPage: true,
        isFetchingNextPage: false,
        fetchNextPage: mocks.fetchNextPage,
        refetch: vi.fn(),
      };
    }
    // A scope change is a key change like any other, so `keepPreviousData` answers it with the
    // previous scope's pages while the new request is in flight. Modelled, because that hold is
    // the whole of what the mask downstream is for.
    if (mocks.scopeHeldOver) {
      return {
        data: mocks.lastEnabledData,
        isLoading: false,
        error: null,
        hasNextPage: mocks.hasNextPage,
        isFetchingNextPage: false,
        isPlaceholderData: true,
        fetchNextPage: mocks.fetchNextPage,
        refetch: vi.fn(),
      };
    }
    const { spaceIds, topicIds } = query as { spaceIds?: string[] | null; topicIds?: string[] | null };
    // geo-chat normalizes both sides before comparing; the fixtures carry the dashed spelling while
    // the allowlist carries the dash-less one, so a mock that compared them raw would filter
    // everything out and look like a broken query.
    const norm = (id: string) => id.replace(/-/g, '').toLowerCase();
    const inSpaceFilter = (spaceId: string) => !spaceIds?.length || spaceIds.some(id => norm(id) === norm(spaceId));
    // AND since GEO-2696: a claim has to carry every selected topic, not any of them.
    const inTopicFilter = (topics: { id: string }[]) =>
      !topicIds?.length || topicIds.every(id => topics.some(topic => topic.id === id));
    // `space_id` and `topic_id` are both query parameters as of GEO-2659, so the endpoint
    // returns only the rows that match. Mirrored here, because what the tab renders and what
    // its menus describe both hang off that.
    const inSpace = mocks.claims.filter(entry => inSpaceFilter(entry.claim.space_id));
    const claims = inSpace.filter(entry => inTopicFilter(entry.topics));
    // The space facet is cut by the topic filter and never by its own — spaces are still OR. The
    // topic facet is co-occurrence since GEO-2696: computed over the claims that already carry
    // every selected topic, so what it offers is what appears *alongside* the selection, and the
    // selected topics come back with the current result count. Computed over the whole filtered
    // set rather than the returned page, which is the point of a server-side facet.
    // Counted, not just listed: a facet count is how many of the surviving claims carry the topic,
    // so a selected one comes back at the current result size. Collapsing every option to 1 would
    // let a count-display or count-ordering regression pass against a response the server cannot
    // produce.
    const topicCounts = new Map<string, { id: string; name: string | null; count: number }>();
    for (const entry of claims) {
      for (const topic of entry.topics) {
        const seen = topicCounts.get(topic.id);
        if (seen) seen.count += 1;
        else topicCounts.set(topic.id, { id: topic.id, name: topic.name, count: 1 });
      }
    }
    const topicFacets = [...topicCounts.values()];
    const spacesCarryingTopic = new Set(
      mocks.claims.filter(entry => inTopicFilter(entry.topics)).map(entry => norm(entry.claim.space_id))
    );
    const spaceFacetIds = topicIds?.length
      ? mocks.facetSpaceIds.filter(id => spacesCarryingTopic.has(norm(id)))
      : mocks.facetSpaceIds;
    // Facets are computed over the whole filtered set while the page is a slice of it — the
    // shape that matters here, since the menu must not depend on how far the viewer has scrolled.
    const page = mocks.pageSize === null ? claims : claims.slice(0, mocks.pageSize);
    const data = {
      pages: [
        {
          claims: page,
          next_cursor: null,
          facets: {
            space_ids: spaceFacetIds,
            topics: topicFacets.map(topic => ({ id: topic.id, name: topic.name })),
            // A space's count is its claims that survive the topic filter — never its own, since
            // spaces are OR and picking one must not collapse the menu it came from.
            space_facets: spaceFacetIds.map(id => ({
              id,
              name: null,
              count: mocks.claims.filter(
                entry => norm(entry.claim.space_id) === norm(id) && inTopicFilter(entry.topics)
              ).length,
            })),
            topic_facets: topicFacets,
          },
        },
      ],
    };
    mocks.lastEnabledData = data;
    return {
      data,
      isLoading: false,
      error: null,
      hasNextPage: mocks.hasNextPage || page.length < claims.length,
      isFetchingNextPage: false,
      isPlaceholderData: false,
      fetchNextPage: mocks.fetchNextPage,
      refetch: vi.fn(),
    };
  },
  // Each card's end slot asks whether there is a debate to be had on its claim. One shared query at
  // runtime; here it only has to answer "no", so the slot stays empty and the tab's own assertions
  // are about the tab.
  useMatchmakingMatches: () => ({ data: { matches: [] }, isLoading: false, error: null }),
  useDebateRequests: () => ({ data: { inbound: [], outbound: null }, isLoading: false, error: null }),
  useCreateDebateRequest: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));

// The cards report their own responses now, which is a graph read per card and not what this tab's
// tests are about.
vi.mock('~/core/claims/browse/claim-response-summary', () => ({
  useClaimResponseSummary: () => ({
    positive: 0,
    negative: 0,
    total: 0,
    percent: null,
    meetsFloor: false,
    isControversial: false,
    isLoading: true,
    isViewerResponseLoading: true,
    hasCounts: false,
    viewerDirection: null,
    indexedViewerDirection: null,
    viewerSpaceId: null,
  }),
}));

vi.mock('../hooks', () => ({
  // The set-schedule banner reads the saved calendar; these keep the mock complete rather than
  // exercising it — the schedule itself is covered in core/availability.
  useDebateSchedule: () => ({ blocks: [], isSet: false }),
  useSaveDebateSchedule: () => ({ mutate: vi.fn(), isPending: false }),
  // Mirrors the real key factory: `vi.mock` replaces the whole module, so every query key read
  // below this needs one here.
  debateQueryKeys: {
    matchmakingClaimsRoot: (accountKey: string | null) =>
      ['debates', 'account', accountKey, 'matchmaking-claims'] as const,
    matches: (accountKey: string | null) => ['debates', 'account', accountKey, 'matches'] as const,
    rematchRoot: (accountKey: string | null) => ['debates', 'account', accountKey, 'rematch'] as const,
  },
  useGeoChatAuth: () => ({ ready: true, authenticated: mocks.authenticated, accountKey: mocks.accountKey }),
  // Read by the end slot's match lookup; the tab's tests do not exercise availability.
  useDebateActivity: () => ({ data: null, isLoading: false, error: null }),
  // Featured rows are hydrated by the per-space debate-claims lookup. Records what it was asked
  // for so the suites can assert the tab only asks about spaces it may show.
  useDebateClaimsBySpaces: (groups: Array<{ spaceId: string; claimIds: string[] }>) => {
    mocks.debateClaimGroups.push(groups);
    // Answers per space, as the real hook does: it asks geo-chat once per group and flattens the
    // results, so a claim tagged in two spaces comes back twice with each space's own row.
    const norm = (id: string) => id.replace(/-/g, '').toLowerCase();
    const claims = mocks.debateClaimRows.filter(row =>
      groups.some(
        group =>
          norm(group.spaceId) === norm(row.space_id) &&
          group.claimIds.some(id => norm(id) === norm(row.claim_entity_id))
      )
    );
    // Which spaces this lookup cannot speak for, as the real hook reports: per space, so one
    // unreadable space does not answer for the rest.
    const unresolvedSpaceIds = new Set(
      groups
        .map(group => group.spaceId)
        .filter(
          spaceId =>
            mocks.taggedRowsLoading ||
            mocks.taggedRowsError ||
            mocks.unreadableSpaceIds.some(unreadable => norm(unreadable) === norm(spaceId))
        )
    );
    // Answerless while loading, as react-query is on a cold key.
    return {
      claims: mocks.taggedRowsLoading ? [] : claims,
      isLoading: mocks.taggedRowsLoading,
      isError: mocks.taggedRowsError || mocks.unreadableSpaceIds.length > 0,
      unresolvedSpaceIds,
    };
  },
}));

/**
 * The tag query, which now pages and filters on the server (GEO-2798).
 *
 * The mock does the join the server does: the catalog fixtures still say which claims carry the
 * tag and in which space, `mocks.claimEntities` still says what each one contains, and this puts
 * them together into the row shape the tab reads. Every case written against those two fixtures
 * keeps its meaning, and the ones about filtering keep it too — the filters are applied here,
 * because a mock that ignored them would let the tab claim to filter while doing nothing.
 */
function taggedRowsFor(tagId: string) {
  const FEATURED = 'ec3086a54ddf43d8aaefd6cc6e1b0556';
  const catalog = mocks.taggedClaims[tagId] ?? (tagId === FEATURED ? mocks.featuredClaims : []);

  // One row per claim carrying every space it is tagged in — a claim tagged twice is two catalog
  // entries in these fixtures and one row out of the graph.
  const byClaim = new Map<string, { entity: any; tagSpaceIds: string[]; rankingScore: number | null }>();
  for (const entry of catalog) {
    const existing = byClaim.get(entry.claimEntityId);
    if (existing) {
      existing.tagSpaceIds.push(entry.spaceId);
      continue;
    }
    byClaim.set(entry.claimEntityId, {
      entity: mocks.claimEntities.find(candidate => candidate.id === entry.claimEntityId) ?? {
        id: entry.claimEntityId,
        name: entry.name,
        description: entry.description,
        spaces: [entry.spaceId],
        values: [],
        relations: [],
      },
      tagSpaceIds: [entry.spaceId],
      rankingScore: entry.rankingScore,
    });
  }
  return [...byClaim.values()];
}

function applyServerFilters(rows: ReturnType<typeof taggedRowsFor>, filters: any, narrowBySpace = true) {
  const norm = (id: string) => id.replace(/-/g, '').toLowerCase();
  const spaces: string[] | null =
    narrowBySpace && filters.spaceIds.length > 0 ? filters.spaceIds : filters.eligibleSpaceIds;
  const kept = rows.filter(row => {
    const name = (row.entity.name ?? '') as string;
    // Word at a time, ANDed, which is what the server does — a phrase match here would let a test
    // pass on a narrowing the real query never performs.
    const words = filters.search.trim().split(/\s+/).filter(Boolean).slice(0, 8);
    if (!words.every((word: string) => name.toLowerCase().includes(word.toLowerCase()))) return false;
    if (
      !filters.topicIds.every((topicId: string) =>
        (row.entity.relations ?? []).some((relation: any) => relation.toEntity.id === topicId)
      )
    ) {
      return false;
    }
    if (spaces && !row.tagSpaceIds.some(spaceId => spaces.some(picked => norm(picked) === norm(spaceId)))) return false;
    if (filters.excludeAnsweredBy && mocks.graphAnsweredIds.has(row.entity.id)) return false;
    // GEO-3775: agenda claims only, answered by the server.
    if (filters.onlyClaimIds != null && !filters.onlyClaimIds.includes(norm(row.entity.id))) return false;
    return true;
  });
  return kept;
}

// The props each claim card is drawn with, so a test can read the attribution it was given.
const cardSurfaces = vi.hoisted(
  () => [] as Array<{ claimId: string; listId: string; scope?: Record<string, unknown> }>
);
vi.mock('../debate-claim-card-surface', async importOriginal => {
  const actual = await importOriginal<typeof import('../debate-claim-card-surface')>();
  return {
    ...actual,
    DebateClaimCardSurface: (props: Parameters<typeof actual.DebateClaimCardSurface>[0]) => {
      cardSurfaces.push({ claimId: props.claimId, listId: props.listId, scope: props.scope });
      return actual.DebateClaimCardSurface(props);
    },
  };
});

vi.mock('../tagged-claims', async importOriginal => ({
  ...(await importOriginal<typeof import('../tagged-claims')>()),
  useTaggedClaims: (tagId: string, filters: any, enabled: boolean) => {
    if (enabled) mocks.tagsAskedFor.push(tagId);
    if (enabled) mocks.taggedFiltersAskedFor.push(filters);
    // Answerless when it failed, as react-query is.
    const claims = enabled && !mocks.taggedCatalogError ? applyServerFilters(taggedRowsFor(tagId), filters) : [];
    return {
      claims,
      isLoading: enabled && mocks.featuredLoading,
      // Disabled means no answer, not the last one — the hook masks all of these, so the mock has
      // to as well or a test can exercise a state production cannot reach.
      error: enabled ? mocks.taggedCatalogError : null,
      hasNextPage: enabled && mocks.taggedHasNextPage,
      fetchNextPage: enabled ? mocks.fetchNextTaggedPage : async () => undefined,
      isFetchingNextPage: false,
      refetch: vi.fn(),
    };
  },
  // The server's count of what the exclusion left out: the graph's record of the viewer's answers,
  // over the rows these filters match.
  useTaggedAnsweredCount: (tagId: string, filters: any, enabled: boolean) => {
    if (!enabled || !filters.excludeAnsweredBy) return { answeredCount: null, isLoading: false };
    const rows = applyServerFilters(taggedRowsFor(tagId), { ...filters, excludeAnsweredBy: null });
    return { answeredCount: rows.filter(row => mocks.graphAnsweredIds.has(row.entity.id)).length, isLoading: false };
  },
  useTaggedTopicFacet: (tagId: string, filters: any, enabled: boolean) => {
    // Co-occurrence: counted over the claims that already carry every picked topic, as the server
    // does, so the menu offers what appears *alongside* the selection.
    const rows = enabled ? applyServerFilters(taggedRowsFor(tagId), filters) : [];
    const counts = new Map<string, { id: string; name: string | null; count: number }>();
    for (const row of rows) {
      for (const relation of row.entity.relations ?? []) {
        const seen = counts.get(relation.toEntity.id);
        if (seen) seen.count += 1;
        else counts.set(relation.toEntity.id, { id: relation.toEntity.id, name: relation.toEntity.name, count: 1 });
      }
    }
    return {
      topics: [...counts.values()],
      isLoading: enabled && mocks.featuredLoading,
      settled: enabled && !mocks.featuredLoading && !mocks.taggedCatalogError,
      // The same answer as `settled` here: these doubles have no notion of a text search paging, so
      // the counts they give are always counts of the whole result. The two come apart only while a
      // search has pages left — see the note above the facet hooks.
      complete: enabled && !mocks.featuredLoading && !mocks.taggedCatalogError,
      error: mocks.taggedCatalogError,
    };
  },
  useTaggedSpaceFacet: (tagId: string, filters: any, enabled: boolean) => {
    if (enabled) mocks.spaceFacetFiltersAskedFor.push(filters);
    // Narrowed by everything except the space selection.
    const rows = enabled ? applyServerFilters(taggedRowsFor(tagId), filters, false) : [];
    const counts = new Map<string, { id: string; count: number }>();
    for (const row of rows) {
      for (const spaceId of row.tagSpaceIds) {
        const seen = counts.get(spaceId);
        if (seen) seen.count += 1;
        else counts.set(spaceId, { id: spaceId, count: 1 });
      }
    }
    return {
      spaces: [...counts.values()],
      isLoading: enabled && mocks.featuredLoading,
      settled: enabled && !mocks.featuredLoading && !mocks.taggedCatalogError,
      // The same answer as `settled` here: these doubles have no notion of a text search paging, so
      // the counts they give are always counts of the whole result. The two come apart only while a
      // search has pages left — see the note above the facet hooks.
      complete: enabled && !mocks.featuredLoading && !mocks.taggedCatalogError,
      error: mocks.taggedCatalogError,
    };
  },
}));

// Featured reads topics and the "Is factual" value through the picker's narrow projection.
vi.mock('../claim-picker-page', () => ({
  useClaimEntitiesByIds: (ids: string[]) => {
    mocks.claimEntityLookups.push(ids);
    // Answerless when it failed, as react-query is: a query that errored has no data. Handing back
    // fixtures alongside an error makes the states that exist to survive a failure untestable.
    return {
      entities: mocks.claimEntitiesError ? [] : mocks.claimEntities.filter(entity => ids.includes(entity.id)),
      isLoading: false,
      error: mocks.claimEntitiesError,
    };
  },
}));

vi.mock('~/core/hooks/use-entity-vote', () => ({
  useEntityResponse: () => ({ submitResponse: vi.fn(), isConnected: true, personalSpaceId: 'personal-space' }),
  useEntityResponseIndexingSnapshot: () => ({ status: 'idle', pending: null, runId: null }),
  useResetEntityResponseIndexingSnapshot: () => vi.fn(),
}));

// useSpaceLabels reads the browse sidebar's cache before falling back to the query below. These
// suites render without a QueryClientProvider, so the read is stubbed; `sidebarData` lets a test
// put rows in it.
vi.mock('~/core/browse/use-browse-sidebar-cache', () => ({
  useBrowseSidebarQuerySource: () => ({
    personalSpaceId: null,
    walletAddress: undefined,
    keyInput: null,
    isLoading: false,
  }),
  useCachedBrowseSidebarData: () => mocks.sidebarData,
}));

// Deliberately answers nothing: a name that shows up on screen came from the sidebar cache above.
vi.mock('~/core/hooks/use-spaces-by-ids', () => ({
  useSpacesByIds: (spaceIds: string[]) => {
    mocks.fetchedSpaceIds.push(spaceIds);
    return { spaces: [], spacesById: new Map(), isLoading: mocks.spacesLoading };
  },
}));

vi.mock('~/core/sync/use-store', () => ({
  useQueryEntities: () => ({ entities: [] }),
}));

// `usePrivySignIn` reaches for Privy's context, which these suites do not stand up. The signed-out
// paths assert that it is *called*, so the stub is shared through `mocks.promptSignIn`.
vi.mock('~/core/hooks/use-privy-sign-in', () => ({
  usePrivySignIn: () => mocks.promptSignIn,
}));

function render(ui: ReactElement, sharedStore?: ReturnType<typeof createStore>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // A fresh jotai store per render, unless a case passes one in to model a viewer closing the
  // panel and reopening it — the same session, a new mount. The filter selections are atoms since GEO-2850, so they are
  // module-global by default — one case's picks would be the next case's starting state, and the
  // order the suite happened to run in would decide what each test saw.
  const store = sharedStore ?? createStore();
  const wrap = (node: ReactElement) => (
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
    </Provider>
  );
  const view = rtlRender(wrap(ui));
  // Testing Library's own `rerender` replaces the whole tree with what it is handed, which drops
  // the provider — so a re-render of the same component crashes on a missing QueryClient rather
  // than showing what changed. Re-wrapped here so a test can move the world and render again.
  // The client comes back too, so a test can watch what a retry asks it to refetch.
  return { ...view, queryClient, store, rerender: (next: ReactElement) => view.rerender(wrap(next)) };
}

const SPACE_ID = '019fedae-72b6-7ab2-927a-df044d57c566';
const OTHER_SPACE_ID = '019fedae-72b6-7ab2-927a-df044d57c599';

/** What `BrowseSidebar` has already loaded by the time the debates panel opens. */
function sidebarData() {
  return {
    featured: [{ id: SPACE_ID, name: 'Crypto', image: null }],
    editorOf: [],
    memberOf: [],
    documentationImage: null,
    personalSpaceId: null,
  };
}

function claim(
  entityId: string,
  text: string,
  viewerResponded: boolean,
  debateReady = false,
  spaceId = SPACE_ID,
  topics: { id: string; name: string }[] = []
): MatchmakingClaim {
  return {
    claim: { id: `row-${entityId}`, space_id: spaceId, claim_entity_id: entityId, claim: text, description: null },
    topics,
    response_kind: 'stance',
    viewer_position: viewerResponded ? true : null,
    viewer_response: viewerResponded ? { position: true, position_label: 'Agree' } : null,
    viewer_debate_ready: debateReady,
    readiness_disabled_reason: null,
    positions: [],
    score: 0,
    active_debate: false,
  };
}

/**
 * Waits for the list geo-chat's index answers to settle, having been rendered onto it.
 *
 * "All claims" is not one of those — GEO-2771 moved it to the graph's Debate tag — so the paged
 * behaviours these tests cover (the cursor, the scroll sentinel, the server facets, the space
 * allowlist over returned rows) are reached through "My positions", the one viewer-relative source
 * left in the menu. The mocked index ignores `filter`, so which one is picked changes nothing it
 * returns; what matters is that the source is index-backed.
 *
 * Awaits the swap: the region cross-fades with `mode="wait"`, so the list is not in the DOM until
 * the state it replaced has finished leaving.
 */
async function showIndexedClaims() {
  await waitFor(() => expect(screen.queryByText('No claims have been featured yet.')).toBeNull());
}

/**
 * Positions is a tab of its own now (GEO-2863), not a source inside Explore's picker — so reaching
 * it is a different component rather than a value in a menu.
 *
 * Takes a store for the cases that model closing the panel and reopening it, which is the one thing
 * the selection has to survive.
 */
const renderMine = (ui?: ReactElement, store?: ReturnType<typeof createStore>) =>
  render(ui ?? <ClaimsTab variant="positions" />, store ?? createStore());

/** The Debate-tagged list, which the graph answers — and which Explore now opens on. */
async function showAllClaims() {
  // Nothing to pick any more: Explore is the Debate-tagged list and only that since the source
  // menu went (GEO-2863). Kept as a seam so the cases that read "show me All claims" still say so,
  // and so the queries behind it have settled by the time they assert.
  await act(async () => {});
}

const MINE = '019fedb1-0c41-7f3e-9a11-2c7d5e8b4419';
const THEIRS = '019fedb2-1d52-7a4f-8b22-3d8e6f9c5520';

beforeEach(() => {
  // Not a mock fn, so `resetAllMocks` does not restore it.
  mocks.authenticated = true;
  mocks.accountKey = 'account-1' as string | null;
  mocks.taggedRowsError = false;
  mocks.unreadableSpaceIds = [];
  mocks.taggedRowsLoading = false;
  mocks.claimEntitiesError = null;
  mocks.taggedCatalogError = null;
  mocks.taggedFiltersAskedFor = [];
  mocks.spaceFacetFiltersAskedFor = [];
  mocks.personalSpaceId = 'viewer-space';
  mocks.personalSpaceLoading = false;
  // The switch is stored, so a case that turns it off would hand the next case a tab with it off.
  try {
    window.localStorage.removeItem('debatesHubHideMyPositions');
  } catch {
    // Some jsdom storages have no methods at all; then nothing was stored either.
  }
  mocks.graphAnsweredIds = new Set();
  mocks.taggedHasNextPage = false;
  mocks.fetchNextTaggedPage = vi.fn();
  mocks.hasNextPage = false;
  mocks.facetSpaceIds = [];
  mocks.featuredClaims = [];
  mocks.tagsAskedFor = [];
  mocks.taggedClaims = {};
  mocks.featuredLoading = false;
  mocks.debateClaimGroups = [];
  mocks.debateClaimRows = [];
  mocks.claimEntityLookups = [];
  mocks.claimEntities = [];
  mocks.pageSize = null;
  mocks.lastEnabledData = undefined;
  mocks.scopeHeldOver = false;
  // Null + settled is "the allowlist lookup came back with nothing", which falls through to an
  // unfiltered list — what every pre-existing case here runs under.
  mocks.spaceAllowlist = null;
  mocks.memberSpaceIds = null;
  mocks.allowlistLoading = false;
  mocks.isSettlingMemberships = false;
  // Same shape, same reason: settled-with-no-answer does not filter, which is what every
  // pre-existing case here runs under.
  mocks.publishableSpaceIds = null;
  mocks.publishableLoading = false;
  mocks.sidebarData = null;
  mocks.fetchedSpaceIds = [];
  mocks.spacesLoading = false;
  mocks.fetchNextPage.mockReset();
  mocks.observed = [];
  mocks.roots = new Map();
  // Cleared with them: a trigger left over from the previous test still closes over that test's
  // observer, so a case where nothing is observed could "scroll" a sentinel that isn't there.
  mocks.triggers = [];
  // Records everything observed and hands back a way to say it all scrolled into view.
  //
  // Every observer, not just the last one to be built. The sentinel is no longer the only thing
  // watching: each claim card now observes itself, to hold its response reads until it is near the
  // viewport. A stub that kept one trigger would hand back the last card's, and the sentinel — the
  // one thing these tests scroll — would never fire.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        private readonly callback: IntersectionObserverCallback,
        private readonly options?: IntersectionObserverInit
      ) {}
      observe(element: Element) {
        mocks.observed.push(element);
        mocks.roots.set(element, (this.options?.root as Element | null | undefined) ?? null);
        mocks.triggers.push(() =>
          this.callback([{ isIntersecting: true, target: element } as IntersectionObserverEntry], this as never)
        );
      }
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
  );

  mocks.claims = [
    claim(MINE, 'Chips are better than fries', true),
    claim(THEIRS, 'Bitcoin will never top $250K', false),
  ];

  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(cleanup);

describe('ClaimsTab', () => {
  // GEO-2684. The list pages forever, so controls left in the scrolling body meant scrolling back
  // to the start to change a filter. jsdom has no layout, so what's assertable is that they sit in
  // a pinned container rather than in the body that scrolls.
  it('pins search and the filters above the list', async () => {
    // The sentinel only exists while a page is outstanding, and it is the handle for "this part
    // scrolls".
    mocks.hasNextPage = true;
    renderMine();
    await showIndexedClaims();

    const pinned = screen.getByLabelText('Search claims').closest('.sticky');
    expect(pinned).not.toBeNull();
    expect(pinned?.className).toContain('top-0');

    // Both controls ride in the same pinned block. Two stickies would each claim `top-0` and
    // overlap, which is why the filters aren't pinned separately.
    expect(screen.getByRole('button', { name: /Any space/ }).closest('.sticky')).toBe(pinned);

    // And the list itself is not inside it, or it would be pinned too and never scroll.
    expect(screen.getByTestId('claims-scroll-sentinel').closest('.sticky')).toBeNull();
  });

  // Pages arrive by reaching the end of the list, not by pressing anything.
  it('fetches the next page when the end of the list scrolls into view', async () => {
    mocks.hasNextPage = true;
    renderMine();
    await showIndexedClaims();

    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(mocks.fetchNextPage).not.toHaveBeenCalled();

    act(() => mocks.trigger());

    expect(mocks.fetchNextPage).toHaveBeenCalled();
  });

  // The lobby's claims column scrolls only on a desktop, and stays mounted across the breakpoint.
  // The sentinel pages against whatever box the provider names, and is rebuilt when that changes.
  it('pages against the scroll box the provider names, and the viewport when it names none', async () => {
    mocks.hasNextPage = true;
    const inPanel = (selector: string | undefined) => (
      <div data-debates-hub-scroll>
        <HubScrollSelectorProvider value={selector}>
          <ClaimsTab variant="positions" />
        </HubScrollSelectorProvider>
      </div>
    );
    const view = renderMine(inPanel(HUB_SCROLL_SELECTOR));
    await showIndexedClaims();
    const sentinelRoot = () => mocks.roots.get(screen.getByTestId('claims-scroll-sentinel'));
    expect(sentinelRoot()).toBe(view.container.querySelector(HUB_SCROLL_SELECTOR));

    view.rerender(inPanel(undefined));
    await waitFor(() => expect(sentinelRoot()).toBeNull());
  });

  it('places no sentinel once the last page has arrived', async () => {
    renderMine();
    await showIndexedClaims();

    expect(screen.queryByTestId('claims-scroll-sentinel')).toBeNull();
  });

  // The tab is one list in the server's order. Leading with the claims you'd already answered
  // re-ranked it by something the Position filter in the dropdown already covers, and it moved a
  // card between two sections the moment you took a side.
  it('renders one unsectioned list in the order the server returned', async () => {
    renderMine();
    await showIndexedClaims();

    expect(screen.queryByRole('heading', { name: 'My positions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'All claims' })).not.toBeInTheDocument();

    // `claim(MINE, …)` is answered and `claim(THEIRS, …)` is not; the answered one no longer jumps
    // the queue, so the server's order stands.
    const first = screen.getByText('Chips are better than fries');
    const second = screen.getByText('Bitcoin will never top $250K');
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('leaves an answered claim where the server put it rather than promoting it', async () => {
    mocks.claims = [
      claim(THEIRS, 'Bitcoin will never top $250K', false),
      claim(MINE, 'Chips are better than fries', true),
    ];
    renderMine();
    await showIndexedClaims();

    const unanswered = screen.getByText('Bitcoin will never top $250K');
    const answered = screen.getByText('Chips are better than fries');
    expect(unanswered.compareDocumentPosition(answered) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // "My positions" means every claim the viewer holds a response for, whether or not they are
  // currently open to debating it — the toggle is a separate answer to a separate question. The
  // reported bug drops the toggled-off ones, and it is geo-chat's join to fix; this pins the client
  // half, so nobody closes the gap here by filtering the list a second time on the way in.
  it('keeps positions the viewer is not currently open to debating', async () => {
    const OFF = '019fedb3-2e63-7b50-9c33-4e9f7a0d6631';
    mocks.claims = [
      claim(MINE, 'Chips are better than fries', true, true),
      claim(OFF, 'Rust belongs in the kernel', true, false),
    ];
    renderMine();
    // The helper already lands here, which is the filter this is about.
    await showIndexedClaims();

    expect(mocks.lastQuery).toMatchObject({ filter: 'mine' });
    expect(screen.getByText('Chips are better than fries')).toBeInTheDocument();
    expect(screen.getByText('Rust belongs in the kernel')).toBeInTheDocument();
  });

  // Featured spaces plus the viewer's own; `/matchmaking/claims` takes a single space_id, so the
  // list has to be narrowed here.
  it('shows only claims from spaces the viewer is allowed to see', async () => {
    mocks.claims = [
      claim(MINE, 'Chips are better than fries', true),
      claim(THEIRS, 'Bitcoin will never top $250K', false, false, OTHER_SPACE_ID),
    ];
    mocks.spaceAllowlist = new Set([SPACE_ID.replace(/-/g, '')]);
    renderMine();
    await showIndexedClaims();

    expect(screen.getByText('Chips are better than fries')).toBeInTheDocument();
    expect(screen.queryByText('Bitcoin will never top $250K')).not.toBeInTheDocument();
  });

  // GEO-2649. A separate question from the allowlist: the viewer may be perfectly entitled to see
  // the space, but if the acceptor isn't an editor of it the debate fails on-chain at the very end,
  // so offering the claim is offering a dead end.
  it('shows only claims from spaces a debate could be published in', async () => {
    mocks.claims = [
      claim(MINE, 'Chips are better than fries', true),
      claim(THEIRS, 'Bitcoin will never top $250K', false, false, OTHER_SPACE_ID),
    ];
    mocks.publishableSpaceIds = new Set([SPACE_ID.replace(/-/g, '')]);
    renderMine();
    await showIndexedClaims();

    expect(screen.getByText('Chips are better than fries')).toBeInTheDocument();
    expect(screen.queryByText('Bitcoin will never top $250K')).not.toBeInTheDocument();
  });

  // Both gates apply, and a claim has to clear both. Allowed to see it, but nothing can be
  // published there.
  it('hides an allowed space that no debate can be published in', async () => {
    mocks.claims = [claim(MINE, 'Chips are better than fries', true)];
    mocks.spaceAllowlist = new Set([SPACE_ID.replace(/-/g, '')]);
    mocks.publishableSpaceIds = new Set([OTHER_SPACE_ID.replace(/-/g, '')]);
    renderMine();
    await showIndexedClaims();

    expect(screen.queryByText('Chips are better than fries')).toBeNull();
  });

  it('keeps the space filter to spaces a debate could be published in', async () => {
    mocks.claims = [claim(MINE, 'Chips are better than fries', true)];
    mocks.facetSpaceIds = [SPACE_ID, OTHER_SPACE_ID];
    mocks.publishableSpaceIds = new Set([SPACE_ID.replace(/-/g, '')]);
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));

    // Names resolve through useSpacesByIds, mocked empty here, so each offered space reads "Space".
    expect(screen.getAllByRole('button', { name: /Space/ })).toHaveLength(1);
  });

  // Same trimming-under-the-viewer problem the allowlist has, and the same answer: `null` does not
  // filter, so without waiting the tab lists everything and then pulls claims back out.
  it('shows nothing until the publishable lookup settles', async () => {
    mocks.claims = [claim(THEIRS, 'Bitcoin will never top $250K', false, false, OTHER_SPACE_ID)];
    mocks.publishableSpaceIds = null;
    mocks.publishableLoading = true;
    renderMine();
    await showIndexedClaims();

    expect(screen.queryByText('Bitcoin will never top $250K')).toBeNull();
  });

  // And the other half of that rule: a lookup that settled without an answer must not empty the
  // tab. No acceptor is configured locally at all, so this is the everyday path.
  it('falls through to the unfiltered list when the publishable lookup comes back empty', async () => {
    mocks.claims = [claim(MINE, 'Chips are better than fries', true)];
    mocks.publishableSpaceIds = null;
    mocks.publishableLoading = false;
    renderMine();
    await showIndexedClaims();

    expect(screen.getByText('Chips are better than fries')).toBeInTheDocument();
  });

  // The allowlist is keyed on normalized ids; a claim row carries the hyphen-less form.
  it('matches allowed spaces across id formats', async () => {
    mocks.claims = [claim(MINE, 'Chips are better than fries', true)];
    mocks.spaceAllowlist = new Set([SPACE_ID.replace(/-/g, '').toLowerCase()]);
    renderMine();
    await showIndexedClaims();

    expect(screen.getByText('Chips are better than fries')).toBeInTheDocument();
  });

  // The reported bug: the menu opened on every space the server faceted, then trimmed itself to
  // the viewer's own a moment later — spaces appearing and vanishing, and offering picks that were
  // never theirs to make.
  it('shows nothing until the allowlist settles, rather than trimming under the viewer', async () => {
    mocks.claims = [claim(THEIRS, 'Bitcoin will never top $250K', false, false, OTHER_SPACE_ID)];
    mocks.facetSpaceIds = [SPACE_ID, OTHER_SPACE_ID];
    mocks.spaceAllowlist = null;
    mocks.allowlistLoading = true;
    renderMine();
    await showIndexedClaims();

    expect(screen.queryByText('Bitcoin will never top $250K')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));
    expect(screen.queryByLabelText('Loading space name')).toBeNull();
    expect(screen.queryByText('Space')).toBeNull();
  });

  // The tab shows a four-row skeleton while the allowlist resolves, so a sentinel below it sits in
  // view and reads "the viewer reached the end" off a list that isn't rendered.
  it('does not page the corpus while the allowlist is still resolving', async () => {
    mocks.spaceAllowlist = null;
    mocks.allowlistLoading = true;
    mocks.hasNextPage = true;
    renderMine();
    await showIndexedClaims();

    expect(screen.queryByTestId('claims-scroll-sentinel')).toBeNull();

    act(() => mocks.trigger());

    expect(mocks.fetchNextPage).not.toHaveBeenCalled();
  });

  // A lookup that settles without an answer must not leave the panel permanently empty — too wide
  // a list beats one that never fills.
  it('falls through to the unfiltered list when the allowlist lookup comes back empty', async () => {
    mocks.claims = [claim(THEIRS, 'Bitcoin will never top $250K', false, false, OTHER_SPACE_ID)];
    mocks.spaceAllowlist = null;
    mocks.allowlistLoading = false;
    renderMine();
    await showIndexedClaims();

    expect(screen.getByText('Bitcoin will never top $250K')).toBeInTheDocument();
  });

  // The space menu comes from the server's facets, which span every space the query touched.
  it('offers only allowed spaces in the space filter', async () => {
    mocks.facetSpaceIds = [SPACE_ID, OTHER_SPACE_ID];
    mocks.spaceAllowlist = new Set([SPACE_ID.replace(/-/g, '')]);
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));

    // Names resolve through useSpacesByIds, mocked empty here, so every allowed space reads "Space".
    expect(screen.getAllByRole('button', { name: /Space/ })).toHaveLength(1);
  });

  // The allowlist runs over the loaded page, so a page can arrive with nothing left in it. With
  // the sentinel rendered only alongside results the list would stop there and report "no claims"
  // while the corpus still held matches.
  it('keeps asking for pages when the allowlist empties the one it has', async () => {
    mocks.claims = [claim(THEIRS, 'Bitcoin will never top $250K', false, false, OTHER_SPACE_ID)];
    mocks.spaceAllowlist = new Set([SPACE_ID.replace(/-/g, '')]);
    mocks.hasNextPage = true;
    renderMine();
    await showIndexedClaims();

    // And says nothing about the corpus while it does. "You haven't taken a position on any claims
    // yet" is a statement about every page, and this is the first one — the allowlist emptied it,
    // and the rows that would disprove it have not been fetched. The sentinel lives outside the
    // query state for exactly this reason, so the list keeps advancing while it says so.
    expect(screen.queryByText('You haven’t taken a position on any claims yet.')).toBeNull();
    expect(screen.getByTestId('claims-scroll-sentinel')).toBeInTheDocument();

    act(() => mocks.trigger());

    expect(mocks.fetchNextPage).toHaveBeenCalled();
  });

  /**
   * And does not send the viewer anywhere on the strength of it.
   *
   * Lobby acts on `onSettledEmpty` by moving them to Explore, so reporting the first page's
   * emptiness as the corpus's would walk them off the tab before the sentinel had fetched the rows
   * that would have kept them on it.
   */
  it('does not report an empty corpus while a page is still to come', async () => {
    mocks.claims = [claim(THEIRS, 'Bitcoin will never top $250K', false, false, OTHER_SPACE_ID)];
    mocks.spaceAllowlist = new Set([SPACE_ID.replace(/-/g, '')]);
    mocks.hasNextPage = true;
    const onSettledEmpty = vi.fn();
    render(<ClaimsTab variant="positions" onSettledEmpty={onSettledEmpty} />);
    await showIndexedClaims();

    expect(screen.getByTestId('claims-scroll-sentinel')).toBeInTheDocument();
    expect(onSettledEmpty).not.toHaveBeenCalled();
  });

  it('reports it once the last page is in', async () => {
    mocks.claims = [];
    mocks.hasNextPage = false;
    const onSettledEmpty = vi.fn();
    render(<ClaimsTab variant="positions" onSettledEmpty={onSettledEmpty} />);
    await showIndexedClaims();

    await waitFor(() => expect(onSettledEmpty).toHaveBeenCalled());
  });

  // The other half: once there is no page left, an empty list really is empty and says so.
  it('blames nothing but the corpus once the last page is in', async () => {
    mocks.claims = [claim(THEIRS, 'Bitcoin will never top $250K', false, false, OTHER_SPACE_ID)];
    mocks.spaceAllowlist = new Set([SPACE_ID.replace(/-/g, '')]);
    mocks.hasNextPage = false;
    renderMine();
    await showIndexedClaims();

    expect(await screen.findByText('You haven’t taken a position on any claims yet.')).toBeInTheDocument();
    expect(screen.queryByTestId('claims-scroll-sentinel')).toBeNull();
  });

  // The reported bug: the space menu opened as a column of "Space" placeholders while it re-fetched
  // names the browse sidebar had been showing since first paint.
  it('names the space options from the sidebar rows without fetching them again', async () => {
    mocks.facetSpaceIds = [SPACE_ID];
    mocks.sidebarData = sidebarData();
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));

    expect(screen.getByRole('button', { name: /Crypto/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Space$/ })).toBeNull();
    // Not one id reached the knowledge graph — neither from the menu nor from the cards below it.
    expect(mocks.fetchedSpaceIds.flat()).toEqual([]);
  });

  // The same placeholder showed on every card in the list, from the same missing names.
  it('names each card space from the sidebar rows too', async () => {
    mocks.claims = [claim(MINE, 'Chips are better than fries', true)];
    mocks.sidebarData = sidebarData();
    renderMine();
    await showIndexedClaims();

    expect(screen.getByText('Crypto')).toBeInTheDocument();
  });

  // On a cold load the sidebar hasn't cached anything yet either. A column of identical "Space"
  // rows reads as a list of real, indistinguishable choices; skeletons read as names on their way.
  it('draws unresolved space options as skeletons rather than a column of "Space"', async () => {
    mocks.claims = [];
    mocks.facetSpaceIds = [SPACE_ID, OTHER_SPACE_ID];
    mocks.spacesLoading = true;
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));

    expect(screen.getAllByLabelText('Loading space name')).toHaveLength(2);
    expect(screen.queryByText('Space')).toBeNull();
  });

  // Picking a space nobody can name yet filters the list to something the viewer can't read back.
  it('does not let an unresolved space be picked', async () => {
    mocks.claims = [];
    mocks.facetSpaceIds = [SPACE_ID];
    mocks.spacesLoading = true;
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));
    const option = screen.getByLabelText('Loading space name').closest('button');
    expect(option).toBeDisabled();

    fireEvent.click(option!);

    expect(mocks.lastQuery).toMatchObject({ spaceIds: null });
  });

  // A settled lookup that still can't name the space really does leave "Space" as the best label
  // there is — the skeleton must not become the permanent state.
  it('falls back to the plain label once the lookup settles with no name', async () => {
    mocks.claims = [];
    mocks.facetSpaceIds = [SPACE_ID];
    mocks.spacesLoading = false;
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));

    expect(screen.queryByLabelText('Loading space name')).toBeNull();
    // The option's accessible name picks up its avatar initial, so it reads "SSpace".
    expect(screen.getByRole('button', { name: /Space/ })).toBeEnabled();
  });

  // The same placeholder ran down every card in the list.
  it('draws an unresolved card space as a skeleton', async () => {
    mocks.claims = [claim(MINE, 'Chips are better than fries', true)];
    mocks.spacesLoading = true;
    renderMine();
    await showIndexedClaims();

    expect(screen.getAllByLabelText('Loading space name').length).toBeGreaterThan(0);
    expect(screen.queryByText('Space')).toBeNull();
  });

  // A space the sidebar has no row for still has to resolve the old way.
  it('still fetches a space the sidebar has never heard of', async () => {
    mocks.facetSpaceIds = [SPACE_ID, OTHER_SPACE_ID];
    mocks.sidebarData = sidebarData();
    renderMine();
    await showIndexedClaims();

    expect([...new Set(mocks.fetchedSpaceIds.flat())]).toEqual([OTHER_SPACE_ID]);
  });
});

// Search, the space filter and the position filter all run server-side, so what this tab puts in
// the query is the whole feature — a mock that ignores it cannot catch a dropped filter.
it('asks the server for the filter the viewer picked', async () => {
  renderMine();
  await showIndexedClaims();

  expect(mocks.lastQuery).toMatchObject({ filter: 'mine', spaceIds: null });

  expect(mocks.lastQuery).toMatchObject({ filter: 'mine' });
});

// GEO-2861 moved "Debate now" out of the menu and made it Lobby, which is fixed to that one filter
// and draws no picker at all. The query is still the whole feature, so it is still asserted here.
it('asks the server for debate_now when it is Lobby drawing the list', async () => {
  render(<ClaimsTab variant="lobby" />);

  // No source menu to click through — Lobby is fixed to this one list, which is the point of it.
  await waitFor(() => expect(mocks.lastQuery).toMatchObject({ filter: 'debate_now' }));
  expect(screen.queryByRole('button', { name: 'All claims' })).not.toBeInTheDocument();
});

/**
 * GEO-2771. "All claims" is the graph's Debate tag now, not geo-chat's corpus.
 *
 * The index has no notion of the tag, and replicating one into it — the way GEO-2659 had to for
 * topics — buys nothing when the graph already knows: 312 tagged claims against 313,722. So the
 * graph answers *which* claims and geo-chat answers about them, which is what Featured has always
 * done and is now the whole of the difference between these two lists and the other two.
 */
describe('All claims reads the Debate tag', () => {
  const DEBATE_TAG = '55c95b2626f8482cb9739ea99dfde438';

  // GEO-2798 review. The sentinel now follows whichever list is on screen, and every case above it
  // drives the indexed one — so the tagged path, which is the list this PR added, had no test that
  // it pages at all.
  // GEO-2798 review. Privy reports `authenticated` before the account key rehydrates, and the
  // per-space lookup is deliberately held until both are known — so it runs nothing and reports
  // neither loading nor error, which is indistinguishable from a settled "no side" unless the gate
  // asks for the key too. The pills going live there is the bug we already shipped once: the side
  // the viewer holds drawn unselected, and a press republishing it instead of clearing it.
  it('holds the pills while the viewer is signed in but their account key has not arrived', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    mocks.authenticated = true;
    mocks.accountKey = null;
    render(<ClaimsTab />);
    await showAllClaims();

    expect(await screen.findByText('A tagged claim')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Agree/ })).toBeDisabled();
  });

  it('hands each claim to the host’s renderer with what its own card would get', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    mocks.authenticated = false;
    mocks.accountKey = null;
    const renderClaim = vi.fn((entry: { claim: { claim: string } }) => <p>Hosted: {entry.claim.claim}</p>);
    render(<ClaimsTab renderClaim={renderClaim} />);
    await showAllClaims();

    expect(await screen.findByText('Hosted: A tagged claim')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agree/ })).toBeNull();
    expect(renderClaim).toHaveBeenLastCalledWith(expect.anything(), { answersReady: true, allowsSignedOutVotes: true });
  });

  it('lets a signed-out viewer press, because having no side is a real answer', async () => {
    // The other half: signed out is settled, and the press is what opens the sign-in prompt. Read
    // as "not ready" the whole list would be inert for everyone not signed in.
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    mocks.authenticated = false;
    mocks.accountKey = null;
    render(<ClaimsTab />);
    await showAllClaims();

    expect(await screen.findByText('A tagged claim')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Agree/ })).toBeEnabled();
  });

  it('pages the tagged list from the same sentinel the indexed one uses', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    mocks.taggedHasNextPage = true;
    render(<ClaimsTab />);
    await showAllClaims();

    expect(screen.getByTestId('claims-scroll-sentinel')).toBeInTheDocument();

    act(() => mocks.trigger());

    expect(mocks.fetchNextTaggedPage).toHaveBeenCalled();
    // And not the index's, which this list does not read.
    expect(mocks.fetchNextPage).not.toHaveBeenCalled();
  });

  it('places no sentinel on the tagged list once the last page has landed', async () => {
    // The terminal half. Without it the case above passes on a sentinel that is simply always there.
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    mocks.taggedHasNextPage = false;
    render(<ClaimsTab />);
    await showAllClaims();

    expect(screen.queryByTestId('claims-scroll-sentinel')).toBeNull();
  });

  /**
   * The source picker is gone (GEO-2863).
   *
   * It held All claims, Featured and My positions. Featured was a curated cut of this same tag
   * behind a menu most viewers never opened; My positions is a tab now, which is where a list
   * people go looking for directly belongs. What the menu was costing was the room on Explore's
   * filter row that "Hide my positions" needed.
   */
  it('offers no source menu, because each list is its own surface now', async () => {
    render(<ClaimsTab />);
    await showAllClaims();

    expect(screen.queryByRole('button', { name: 'All claims' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Featured' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'My positions' })).toBeNull();
  });

  it('gives the workspace one claim per row, at any width', async () => {
    mocks.taggedClaims['55c95b2626f8482cb9739ea99dfde438'] = [
      featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy'),
      featuredClaim(FEATURED_B, 'Rail beats road for freight'),
    ];
    const { container } = render(<ClaimsTab layout="workspace" />);
    await showAllClaims();

    const first = screen.getByText('Nuclear power is the cheapest clean energy');
    const second = screen.getByText('Rail beats road for freight');
    let list: HTMLElement | null = first.parentElement;
    while (list && !list.contains(second)) list = list.parentElement;

    expect(list).not.toBeNull();
    expect(list?.className).toContain('flex-col');
    expect(list?.className).not.toContain('grid');

    expect(container.innerHTML).not.toContain('/claims:grid-cols');
  });

  it('hides the workspace’s menus at the rail’s width without hiding the picker', async () => {
    render(<ClaimsTab layout="workspace" scopePicker={<button type="button">Lobby</button>} />);
    await showAllClaims();

    const hidden = (node: HTMLElement | null) => node?.closest('[class*="@[72rem]/hub:hidden"]') ?? null;

    expect(hidden(screen.getByRole('button', { name: /Any space/ }))).not.toBeNull();
    expect(hidden(screen.getByRole('button', { name: 'Lobby' }))).toBeNull();
    expect(hidden(screen.getByLabelText('Search claims'))).toBeNull();
  });

  it('asks the graph for the Debate tag rather than the index', async () => {
    mocks.taggedClaims['55c95b2626f8482cb9739ea99dfde438'] = [
      featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy'),
    ];
    render(<ClaimsTab />);
    await showAllClaims();

    expect(screen.getByText('Nuclear power is the cheapest clean energy')).toBeInTheDocument();
    expect(mocks.tagsAskedFor).toContain(DEBATE_TAG);
  });

  /**
   * The warming mount the hub keeps behind its other tabs (GEO-2863).
   *
   * Explore's round trips are serial and none of them used to start until the tab was on screen,
   * so the viewer paid for the whole chain while watching it. This runs the chain from wherever
   * they actually are.
   *
   * Both hops are asserted, not just the catalog: the rows are the one my first-paint gate waits
   * on, so a warmer that stopped at the catalog would leave the slowest hop still on the clock.
   */
  // GEO-3495: a press on the hub's tabs is recorded as leaving the list on screen, which the list says
  // itself to its host. Not the warm copy behind the other tabs, which draws nothing, nor a lobby's
  // own Explore; and a host's override names the list, as the panel's Matches does for its wider one.
  it('says which hub list is on screen, unless it is warming or a lobby’s', () => {
    const drawnIn = (ui: ReactElement) => {
      const store = createStore();
      const drawn = atom<DebateClaimListId | null>(null);
      const view = render(<DrawnHubListProvider value={drawn}>{ui}</DrawnHubListProvider>, store);
      const value = store.get(drawn);
      view.unmount();
      return value;
    };

    expect(drawnIn(<ClaimsTab variant="positions" />)).toBe('hub_my_positions');
    expect(drawnIn(<ClaimsTab variant="positions" listId="hub_matches_offline" />)).toBe('hub_matches_offline');
    expect(drawnIn(<ClaimsTab variant="explore" warm />)).toBeNull();
    expect(drawnIn(<ClaimsTab variant="lobbyExplore" />)).toBeNull();
  });

  it('runs the queries without drawing anything when warming', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy')];
    render(<ClaimsTab warm />);

    await waitFor(() => expect(mocks.tagsAskedFor).toContain(DEBATE_TAG));
    await waitFor(() => expect(mocks.debateClaimGroups.at(-1) ?? []).not.toHaveLength(0));

    // Not the claim, and not the filter bar either: a second search box and a second set of pills
    // in the tree would be found by every query the visible tab's tests make.
    expect(screen.queryByText('Nuclear power is the cheapest clean energy')).toBeNull();
    expect(screen.queryByPlaceholderText('Search claims')).toBeNull();
  });

  // The catalog says which claims; two lookups behind it say everything about them. Reporting only
  // the catalog's failure leaves the other two rendering an outage as content — a claim with no
  // topics, or with no position and no readiness — which reads as a settled answer.
  it('keeps listing claims when the hydration behind their topics fails', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy')];
    mocks.claimEntitiesError = new Error('hydration exploded');
    render(<ClaimsTab />);
    await showAllClaims();

    expect(await screen.findByText('Nuclear power is the cheapest clean energy')).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong.')).toBeNull();
  });

  // `taggedRows` asks geo-chat once per space in batches of fifty. Across a few hundred tagged
  // claims that is a lot of requests, and treating any one failure as fatal blanked a list that
  // renders perfectly well without it — found in a browser, not by these tests, which is why the
  // pair above now assert the list survives rather than that the tab reports an error.
  it('keeps listing claims when the per-space details lookup fails', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy')];
    mocks.taggedRowsError = true;
    render(<ClaimsTab />);
    await showAllClaims();

    expect(await screen.findByText('Nuclear power is the cheapest clean energy')).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong.')).toBeNull();
  });

  // The card is still held, which is where a missing lookup is actually answered: without the
  // vocabulary and the viewer's own side, a press would publish the wrong thing.
  it('holds the response controls while those lookups are unanswered', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy')];
    mocks.taggedRowsError = true;
    mocks.claimEntities = [];
    render(<ClaimsTab />);
    await showAllClaims();

    const agree = await screen.findByRole('button', { name: /^Agree/ });
    expect(agree).toBeDisabled();
  });

  // `fetchDebateClaims` sends `auth: 'optional'` with no account, so a request made before Privy
  // has rehydrated the user *succeeds* and comes back with every viewer field null — and that
  // answer used to be cached under the key the signed-in fetch would later read. The card then drew
  // its avatars and its split while reporting no response from the viewer.
  it('asks geo-chat nothing until it knows whose responses it is asking about', async () => {
    mocks.accountKey = null;
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy')];
    render(<ClaimsTab />);
    await showAllClaims();

    // The claims still list — the catalog is the graph's, and it needs no account.
    expect(await screen.findByText('Nuclear power is the cheapest clean energy')).toBeInTheDocument();
    expect(mocks.debateClaimGroups.flat()).toEqual([]);
  });

  it('asks once the account is known', async () => {
    // The guard: without it, never asking would satisfy the case above just as well.
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy')];
    render(<ClaimsTab />);
    await showAllClaims();

    await waitFor(() => expect(mocks.debateClaimGroups.flat().length).toBeGreaterThan(0));
  });

  // The tag rows are per space, so a claim tagged in two comes back twice and the collapse to one
  // row has to happen *after* the picked-space cut. Collapsing first pins the claim to whichever
  // row arrived first, and filtering to the other space it is tagged in hides it.
  //
  // The hub has always had this the right way round — `taggedMatching` filters and then collapses —
  // but nothing held it there, and the picker had the same code the wrong way round until GEO-2771.
  it('keeps a claim tagged in two spaces when the second one is picked', async () => {
    // Named through the sidebar cache, which is where the menu's labels come from — otherwise both
    // options read "Space" and the pick below could not say which one it made.
    mocks.sidebarData = {
      featured: [
        { id: SPACE_ID, name: 'Crypto', image: null },
        { id: OTHER_SPACE_ID, name: 'Governance', image: null },
      ],
      editorOf: [],
      memberOf: [],
      documentationImage: null,
      personalSpaceId: null,
    };
    // SPACE_ID first, so a collapse ahead of the cut would settle on it and lose the pick below.
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'Tagged in two spaces', SPACE_ID),
      featuredClaim(FEATURED_A, 'Tagged in two spaces', OTHER_SPACE_ID),
      featuredClaim(FEATURED_B, 'Only in the first space', SPACE_ID),
    ];
    render(<ClaimsTab />);
    await showAllClaims();
    await waitFor(() => expect(screen.getByText('Tagged in two spaces')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));
    // Unanchored: the option's accessible name carries the space's avatar initial and its count,
    // so it reads "GGovernance1" rather than the label alone.
    fireEvent.click(screen.getByRole('button', { name: /Governance/ }));
    fireEvent.keyDown(document, { key: 'Escape' });

    // The SPACE_ID-only claim going is what says the filter landed — without it this asserts nothing.
    await waitFor(() => expect(screen.queryByText('Only in the first space')).toBeNull());
    expect(screen.getByText('Tagged in two spaces')).toBeInTheDocument();
  });

  // Same rule, one query further up. A failed *catalog* leaves the list with no claims, so the
  // entity lookup has nothing to ask about and sits idle — neither loading nor failed. The menu is
  // then empty with nothing to say why, and calling that settled costs the viewer their selection
  // for good: the outage clears, the claims come back, the chips do not.
  it('keeps a picked topic when the catalog behind the list fails', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy'),
      featuredClaim(FEATURED_B, 'Cities should ban cars downtown'),
    ];
    mocks.claimEntities = [
      {
        id: FEATURED_A,
        name: 'Nuclear power is the cheapest clean energy',
        description: null,
        spaces: [SPACE_ID],
        values: [],
        relations: [{ type: { id: TOPICS_PROPERTY_ID }, toEntity: { id: 'topic-energy', name: 'Energy' } }],
      },
      // Carries no topic, so it is present exactly when nothing is selected — which is what makes
      // the selection observable in the list rather than in the trigger's label.
      {
        id: FEATURED_B,
        name: 'Cities should ban cars downtown',
        description: null,
        spaces: [SPACE_ID],
        values: [],
        relations: [],
      },
    ];
    const view = render(<ClaimsTab />);
    await showAllClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Energy/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    // The filter has actually landed once the untopiced claim is gone — not merely once the trigger
    // has changed, which happens a debounce earlier and would leave the assertions below racing it.
    await waitFor(() => expect(screen.queryByText('Cities should ban cars downtown')).toBeNull());

    mocks.taggedCatalogError = new Error('catalog exploded');
    view.rerender(<ClaimsTab />);
    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument();

    // Asserted after the outage clears rather than during it: while the error is up the menu is not
    // rendered at all, so its absence says nothing. What matters is that the selection comes back
    // with the list — a reconciliation that ran during the outage would have spent it by now.
    mocks.taggedCatalogError = null;
    view.rerender(<ClaimsTab />);

    expect(await screen.findByText('Nuclear power is the cheapest clean energy')).toBeInTheDocument();
    // Still filtered: a reconciliation during the outage would have dropped the selection, and this
    // claim — which carries no topic — would be back.
    expect(screen.queryByText('Cities should ban cars downtown')).toBeNull();
  });

  // And once more for the gate rather than a failure: `taggedAllowed` is deliberately emptied while
  // the space gates resolve, which empties the menu the same way without anything being wrong.
  it('keeps a picked topic while the space gates are still resolving', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy'),
      featuredClaim(FEATURED_B, 'Cities should ban cars downtown'),
    ];
    mocks.claimEntities = [
      {
        id: FEATURED_A,
        name: 'Nuclear power is the cheapest clean energy',
        description: null,
        spaces: [SPACE_ID],
        values: [],
        relations: [{ type: { id: TOPICS_PROPERTY_ID }, toEntity: { id: 'topic-energy', name: 'Energy' } }],
      },
      // Carries no topic, so it is present exactly when nothing is selected — which is what makes
      // the selection observable in the list rather than in the trigger's label.
      {
        id: FEATURED_B,
        name: 'Cities should ban cars downtown',
        description: null,
        spaces: [SPACE_ID],
        values: [],
        relations: [],
      },
    ];
    const view = render(<ClaimsTab />);
    await showAllClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Energy/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    // The filter has actually landed once the untopiced claim is gone — not merely once the trigger
    // has changed, which happens a debounce earlier and would leave the assertions below racing it.
    await waitFor(() => expect(screen.queryByText('Cities should ban cars downtown')).toBeNull());

    mocks.allowlistLoading = true;
    view.rerender(<ClaimsTab />);
    mocks.allowlistLoading = false;
    view.rerender(<ClaimsTab />);

    // Same shape: the gate resolves, the claims come back, and the selection has to still be there.
    expect(await screen.findByText('Nuclear power is the cheapest clean energy')).toBeInTheDocument();
    // Still filtered: a reconciliation during the outage would have dropped the selection, and this
    // claim — which carries no topic — would be back.
    expect(screen.queryByText('Cities should ban cars downtown')).toBeNull();
  });

  // The topics come from the entity lookup alone, so a failed one leaves the menu empty while it
  // stops loading. Read as settled, that empty menu says the viewer's topic no longer exists and
  // the reconciliation drops it — the selection lost to an outage, and not given back when the
  // lookup recovers.
  it('keeps a picked topic when the lookup behind the menu fails', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy'),
      featuredClaim(FEATURED_B, 'Cities should ban cars downtown'),
    ];
    mocks.claimEntities = [
      {
        id: FEATURED_A,
        name: 'Nuclear power is the cheapest clean energy',
        description: null,
        spaces: [SPACE_ID],
        values: [],
        relations: [{ type: { id: TOPICS_PROPERTY_ID }, toEntity: { id: 'topic-energy', name: 'Energy' } }],
      },
      // Carries no topic, so it is present exactly when nothing is selected — which is what makes
      // the selection observable in the list rather than in the trigger's label.
      {
        id: FEATURED_B,
        name: 'Cities should ban cars downtown',
        description: null,
        spaces: [SPACE_ID],
        values: [],
        relations: [],
      },
    ];
    const view = render(<ClaimsTab />);
    await showAllClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Energy/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    // The filter has actually landed once the untopiced claim is gone — not merely once the trigger
    // has changed, which happens a debounce earlier and would leave the assertions below racing it.
    await waitFor(() => expect(screen.queryByText('Cities should ban cars downtown')).toBeNull());

    mocks.claimEntitiesError = new Error('hydration exploded');
    view.rerender(<ClaimsTab />);
    mocks.claimEntitiesError = null;
    view.rerender(<ClaimsTab />);

    // Still picked: the menu it was picked from never answered during the outage, so it never
    // stopped offering it. The list is not blanked by that failure, so this is observable directly.
    expect(await screen.findByText('Nuclear power is the cheapest clean energy')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Any topic/ })).toBeNull();
  });

  // "Try again" has to reach whatever produced the error. The two lookups behind this list are not
  // keyed on the catalog, so refetching the catalog alone left the failed one untouched and the
  // error state exactly where it was — a retry button that cannot clear the state it is offered in.
  it('retries the lookups behind the list, not only the catalog', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy')];
    // The catalog is the only fatal failure now, so it is what puts the retry on screen. What the
    // retry must still reach is everything the list depends on, not just the query that failed.
    mocks.taggedCatalogError = new Error('catalog exploded');
    const { queryClient } = render(<ClaimsTab />);
    await showAllClaims();

    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    const keys = invalidate.mock.calls.map(([options]) => options?.queryKey);
    expect(keys).toContainEqual(['claim-picker', 'entities']);
    expect(keys).toContainEqual(['debates', 'claims']);
  });

  it('does not serve Featured’s catalog to it', async () => {
    // The two are different tags and different lists. A shared mock — or a filter reading the wrong
    // constant — would look identical on screen without this.
    mocks.featuredClaims = [featuredClaim(FEATURED_A, 'Only featured')];
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_B, 'Only debatable')];
    render(<ClaimsTab />);
    await showAllClaims();

    // `waitFor`, because `AnimatePresence` keeps an exiting card mounted until its exit animation
    // finishes and jsdom never runs one — so the outgoing list is still in the DOM on the tick the
    // filter changes. The same wait the search cases in this file use.
    await waitFor(() => expect(screen.queryByText('Only featured')).toBeNull());
    expect(screen.getByText('Only debatable')).toBeInTheDocument();
  });

  // An untouched list is empty because it is empty, not because filters hid it. The position filter
  // still counts as something "Clear filters" should undo — the two questions had one answer, and
  // an unfiltered My positions was being blamed on filters the viewer never set.
  it('says why an unfiltered list is empty rather than blaming filters', async () => {
    mocks.claims = [];
    renderMine();
    await showIndexedClaims();

    expect(screen.getByText('You haven’t taken a position on any claims yet.')).toBeInTheDocument();
    expect(screen.queryByText('No claims match these filters.')).toBeNull();
  });

  // Searching is the server's job now, and this is the trade GEO-2798 makes: the term goes out with
  // the query instead of filtering a corpus already in hand. It costs a round trip and buys a menu
  // and a list that describe the whole tag rather than the pages loaded so far.
  it('sends the search term to the server rather than filtering a loaded list', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy'),
      featuredClaim(FEATURED_B, 'Cities should ban cars downtown'),
    ];
    render(<ClaimsTab />);
    await showAllClaims();

    fireEvent.change(screen.getByLabelText('Search claims'), { target: { value: 'nuclear' } });

    // The term goes out with the query rather than filtering rows already in hand.
    await waitFor(() => expect(mocks.taggedFiltersAskedFor.at(-1).search).toBe('nuclear'));
    await waitFor(() => expect(screen.queryByText('Cities should ban cars downtown')).toBeNull());
    // And no entity lookup rides along with it, because there is no longer one at all.
    expect(mocks.claimEntityLookups.flat()).toEqual([]);
  });

  // The limitation the previous shape had and this one does not. A phrase match asks the server for
  // one contiguous string, so a claim that says every word the viewer typed — in another order, or
  // with anything at all between them — came back as no match. The words go out as their own
  // clauses now, and the claim stays.
  it('finds a claim whose words the search gave out of order', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy'),
      featuredClaim(FEATURED_B, 'Cities should ban cars downtown'),
    ];
    render(<ClaimsTab />);
    await showAllClaims();

    fireEvent.change(screen.getByLabelText('Search claims'), { target: { value: 'energy nuclear' } });

    await waitFor(() => expect(screen.queryByText('Cities should ban cars downtown')).toBeNull());
    expect(screen.getByText('Nuclear power is the cheapest clean energy')).toBeInTheDocument();
  });

  it('still requires every word, so a search is narrowed rather than widened', async () => {
    // The guard on the case above: ANDing the words must not turn into ORing them, which would make
    // a longer search return more rather than less.
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy'),
      featuredClaim(FEATURED_B, 'Cities should ban cars downtown'),
    ];
    render(<ClaimsTab />);
    await showAllClaims();

    fireEvent.change(screen.getByLabelText('Search claims'), { target: { value: 'nuclear downtown' } });

    await waitFor(() => expect(screen.queryByText('Cities should ban cars downtown')).toBeNull());
    expect(screen.queryByText('Nuclear power is the cheapest clean energy')).toBeNull();
  });

  // A claim tagged in two spaces is asked about once per space, so geo-chat answers twice — each row
  // carrying that space's own sides and readiness. The card is built against the tag row that
  // survived deduplication, so the answers have to be looked up by the same space, or it draws one
  // space's positions onto the other's card and publishes into the wrong one.
  it('takes each claim’s answers from the space its card is for', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'Tagged in two spaces', SPACE_ID),
      featuredClaim(FEATURED_A, 'Tagged in two spaces', OTHER_SPACE_ID),
    ];
    // Only the *other* space has a position on it. The card is drawn for SPACE_ID, which has none.
    mocks.debateClaimRows = [
      {
        id: 'row-other',
        claim_entity_id: FEATURED_A,
        space_id: OTHER_SPACE_ID,
        response_kind: 'stance',
        viewer_response: { position: true, position_label: 'Agree' },
        viewer_debate_ready: true,
        readiness_disabled_reason: null,
        online_choices: [],
        active_debate: null,
      },
    ];
    render(<ClaimsTab />);
    await showAllClaims();

    // Drawn from SPACE_ID's absent row, so no side is held — not the other space's Agree.
    const agree = await screen.findByRole('button', { name: /^Agree/ });
    expect(agree).toHaveAttribute('aria-pressed', 'false');
  });

  // The vocabulary half of this is retired: it rides on the claim now, so no row from anywhere can
  // vouch for it and none is asked to. The half that remains is the viewer's own side, which is
  // still per space and still geo-chat's — see "takes each claim's answers from the space its card
  // is for" above, and the row-settled cases below.
  it('draws no side on a card whose own space has no row, whatever another space says', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'Tagged in two spaces', SPACE_ID),
      featuredClaim(FEATURED_A, 'Tagged in two spaces', OTHER_SPACE_ID),
    ];
    mocks.debateClaimRows = [
      {
        id: 'row-other',
        claim_entity_id: FEATURED_A,
        space_id: OTHER_SPACE_ID,
        response_kind: 'stance',
        viewer_response: { position: true, position_label: 'Agree' },
        viewer_debate_ready: false,
        readiness_disabled_reason: null,
        online_choices: [],
        active_debate: null,
      },
    ];

    render(<ClaimsTab />);
    await showAllClaims();

    // The card is drawn for SPACE_ID, which holds no row — so no side is held here, and the other
    // space's Agree is not borrowed onto it.
    const agree = await screen.findByRole('button', { name: /^Agree/ });
    expect(agree).toHaveAttribute('aria-pressed', 'false');
  });

  // The entity settles the vocabulary and nothing else. The side the viewer already holds rides on
  // this space's geo-chat row, and `viewerPosition` is read from it alone — so opening the card on a
  // hydrated entity while that row is still in flight draws a held side as unselected, and pressing
  // it publishes that side again instead of clearing it. The card's own contract asks for both.
  it('does not open the card on the vocabulary alone, before the viewer’s side has arrived', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'Tagged in one space', SPACE_ID)];
    // The vocabulary *is* resolved: the entity has landed and says this is a stance claim.
    mocks.claimEntities = [
      {
        id: FEATURED_A,
        name: 'Tagged in one space',
        description: null,
        spaces: [SPACE_ID],
        values: [],
        relations: [],
      },
    ];
    const view = render(<ClaimsTab />);
    await showAllClaims();
    await screen.findByText('Tagged in one space');

    // The half that has not: a later page's rows are in flight, so nothing knows which side the
    // viewer holds on what is already drawn. Reached by a refetch rather than on load, because the
    // tab holds its first paint until the answers land — see `answersSettled` (GEO-2863).
    mocks.taggedRowsLoading = true;
    view.rerender(<ClaimsTab />);

    const agree = await screen.findByRole('button', { name: /^Agree/ });
    expect(agree).toBeDisabled();
    expect(agree).toHaveAttribute('title', 'Loading this claim\u2019s responses\u2026');
  });

  /**
   * Reported: widen the space filter and every pill in the panel goes dead, in spaces that answered
   * as well as the one that did not — while the same claims in the main feed stay pressable.
   *
   * The panel spans every space the viewer may read, and geo-chat refuses rows for one they have no
   * access to. That refusal never resolves, and read as a single flag over the whole fan-out it
   * answered for every card on screen. The feed never had the bug because it resolves each claim
   * from its own row; this now asks the same question the same way.
   */
  it('keeps a claim pressable when a different space is the unreadable one', async () => {
    mocks.unreadableSpaceIds = [OTHER_SPACE_ID];
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'In a space that answered', SPACE_ID)];
    mocks.claimEntities = [
      {
        id: FEATURED_A,
        name: 'In a space that answered',
        description: null,
        spaces: [SPACE_ID],
        values: [],
        relations: [],
      },
    ];
    render(<ClaimsTab />);
    await showAllClaims();
    await screen.findByText('In a space that answered');

    const agree = await screen.findByRole('button', { name: /^Agree/ });
    expect(agree).toBeEnabled();
  });

  // The guard for the case above: a claim with no row at all still has to become answerable once
  // the lookup settles, or the entity path would be dead and every unanswered claim stuck loading.
  it('opens the card once the row lookup settles, even with no row for the claim', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'Tagged in one space', SPACE_ID)];
    mocks.claimEntities = [
      {
        id: FEATURED_A,
        name: 'Tagged in one space',
        description: null,
        spaces: [SPACE_ID],
        values: [],
        relations: [],
      },
    ];
    mocks.debateClaimRows = [];
    mocks.taggedRowsLoading = false;

    render(<ClaimsTab />);
    await showAllClaims();

    expect(await screen.findByRole('button', { name: /^Agree/ })).toBeEnabled();
  });

  // The guard for the case above: the card has to come alive once this space's own row lands, or a
  // permanently dead pill would satisfy it just as well.
  it('lets the card answer once its own space’s row arrives', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'Tagged in two spaces', SPACE_ID),
      featuredClaim(FEATURED_A, 'Tagged in two spaces', OTHER_SPACE_ID),
    ];
    mocks.debateClaimRows = [
      {
        id: 'row-this',
        claim_entity_id: FEATURED_A,
        space_id: SPACE_ID,
        response_kind: 'stance',
        viewer_response: null,
        viewer_debate_ready: false,
        readiness_disabled_reason: null,
        online_choices: [],
        active_debate: null,
      },
    ];
    mocks.claimEntities = [];

    render(<ClaimsTab />);
    await showAllClaims();

    expect(await screen.findByRole('button', { name: /^Agree/ })).toBeEnabled();
  });

  it('stops paging the index, which is no longer answering this list', async () => {
    // The sentinel is what walked geo-chat's cursor. A graph-sourced list has every row in hand, so
    // a sentinel here would page a corpus nothing is reading.
    mocks.hasNextPage = true;
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'Nuclear power is the cheapest clean energy')];
    render(<ClaimsTab />);
    await showAllClaims();

    expect(screen.queryByTestId('claims-scroll-sentinel')).toBeNull();
  });

  it('says nothing is tagged rather than blaming the filters', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [];
    render(<ClaimsTab />);
    await showAllClaims();

    expect(screen.getByText('No claims have been tagged for debate yet.')).toBeInTheDocument();
  });

  // GEO-2840. `debate_now` is the only list scored on who is online, so it is the only one whose
  // empty state means "nobody is around" — the rest are statements about curation or about the
  // viewer's own positions, and debate hours would not explain any of them. Since GEO-2861 that
  // list is Lobby rather than a filter here, so the two halves are asserted on the two surfaces.
  it('leaves the debate hours line off All claims', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [];
    mocks.claims = [];
    render(<ClaimsTab />);

    await showAllClaims();

    expect(screen.queryByText(/Debate hours are every day between|Stay here —/)).toBeNull();
  });

  it('adds the debate hours line under Lobby', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [];
    mocks.claims = [];
    render(<ClaimsTab variant="lobby" />);

    expect(await screen.findByText('Nobody is ready to debate you on a claim right now.')).toBeInTheDocument();
    expect(screen.getByText(/Debate hours are every day between|Stay here —/)).toBeInTheDocument();
  });

  /**
   * Lobby's source is fixed rather than chosen, so there is nothing there for a viewer to clear.
   *
   * It counted as a filter because the test was "not `all`, and not graph-sourced", which
   * `debate_now` answers — so an untouched empty Lobby offered "Clear filters" over a filter nobody
   * had set, next to a message correctly saying nobody was available.
   */
  it('offers nothing to clear on an untouched Lobby', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [];
    mocks.claims = [];
    render(<ClaimsTab variant="lobby" />);

    await screen.findByText('Nobody is ready to debate you on a claim right now.');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
  });

  // With nobody ready to debate, the corpus is the one list with something on it, so an empty
  // Lobby points there rather than leaving the viewer to find the tab.
  it('offers Explore from an empty Lobby', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [];
    mocks.claims = [];
    const onTabChange = vi.fn();
    render(<ClaimsTab variant="lobby" onTabChange={onTabChange} />);

    await screen.findByText('Nobody is ready to debate you on a claim right now.');
    fireEvent.click(screen.getByRole('button', { name: 'Explore claims' }));

    expect(onTabChange).toHaveBeenCalledWith('explore');
  });
});

// GEO-2653. The menu is the server's topic facet, which describes every claim the current
// filters allow rather than the pages this client has walked — the client-side version grew as
// the viewer scrolled, so a space whose first page carried no topics looked like a space with
// none at all.
describe('topic menu', () => {
  const AI = { id: 'topic-ai', name: 'AI' };
  const HEALTH = { id: 'topic-health', name: 'Health' };

  beforeEach(() => {
    mocks.facetSpaceIds = [SPACE_ID, OTHER_SPACE_ID];
    mocks.sidebarData = sidebarData();
    mocks.claims = [
      claim('claim-ai', 'Models are getting cheaper', false, false, SPACE_ID, [AI]),
      claim('claim-health', 'Sleep is underrated', false, false, OTHER_SPACE_ID, [HEALTH]),
    ];
  });

  it('offers every topic while no space is picked', async () => {
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));

    expect(screen.getByRole('button', { name: /^AI/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Health/ })).toBeInTheDocument();
  });

  // Both picks land before the first one's answer does, so the menu still offers a topic that
  // doesn't co-occur with it. Only the pick that didn't fit is given back — and only one of them,
  // which is the part a unit test on the helper cannot see: `facetTopics` is rebuilt from
  // `topicIds`, so an ungated effect reconciles against its own output and takes both.
  it('gives back only the newest topic when two picked in a row cannot co-occur', async () => {
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));
    fireEvent.click(screen.getByRole('button', { name: /^AI/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Health/ }));
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(screen.getByRole('button', { name: 'AI' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Any topic/ })).toBeNull();
  });

  // Search narrows the facets exactly as the space and topic filters do, so the window where the
  // box says one thing and the counts answer another is the same window — and has to start on the
  // keystroke. Left out, the grace period didn't begin until the search debounce had already run,
  // so the stale numbers stood for both delays back to back instead of one.
  it('covers the counts while the typed query is still settling', async () => {
    renderMine();
    await showIndexedClaims();
    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));

    vi.useFakeTimers();
    try {
      // Two keystrokes far enough apart to restart the debounce, so the query stays unsettled for
      // longer than the menu's grace period without ever being sent.
      fireEvent.change(screen.getByLabelText('Search claims'), { target: { value: 'mod' } });
      act(() => void vi.advanceTimersByTime(200));
      fireEvent.change(screen.getByLabelText('Search claims'), { target: { value: 'model' } });
      act(() => void vi.advanceTimersByTime(100));

      expect(screen.getAllByLabelText('Loading count').length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the topics that have no claims in the picked space', async () => {
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));
    fireEvent.click(screen.getByRole('button', { name: /Crypto/ }));

    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));

    // The selection is debounced before it reaches the query, so the menu it describes arrives a
    // beat later — see `SELECTION_DEBOUNCE_MS`.
    // The reported bug: Health stayed on the menu, and picking it showed nothing at all. Waited on
    // rather than AI, which is present either way — the disappearance is what the pick causes.
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Health/ })).toBeNull());
    expect(screen.getByRole('button', { name: /^AI/ })).toBeInTheDocument();
  });

  // The report that reopened this: filter to a space, and topics appeared only as you scrolled,
  // because the menu was built from the claims paged in so far.
  it('offers a topic no claim on the loaded page carries', async () => {
    mocks.claims = [
      claim('claim-plain', 'A claim with no topics', false, false, SPACE_ID),
      claim('claim-ai', 'Models are getting cheaper', false, false, SPACE_ID, [AI]),
    ];
    mocks.pageSize = 1;
    renderMine();
    await showIndexedClaims();

    expect(screen.getByText('A claim with no topics')).toBeInTheDocument();
    expect(screen.queryByText('Models are getting cheaper')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));

    expect(screen.getByRole('button', { name: /^AI/ })).toBeInTheDocument();
  });

  // Without this the facet describes every space geo-chat knows, so a topic living only in a
  // space this viewer can't be shown claims from is offered over a list the client then empties.
  it('scopes the query to the spaces the viewer can be shown claims from', async () => {
    mocks.spaceAllowlist = new Set([SPACE_ID.replace(/-/g, '')]);
    renderMine();
    await showIndexedClaims();

    expect(mocks.lastQuery).toMatchObject({ spaceIds: [SPACE_ID.replace(/-/g, '')] });
  });

  // The allowlist settling without an answer stops it narrowing, deliberately — a list that is too
  // wide beats a panel that never fills. That is a reason to stop narrowing by the allowlist, not
  // to stop narrowing: the publishable set is a different question, and the rows are still cut by
  // it. Left unscoped, the facets would name every space geo-chat knows while the list showed only
  // the publishable ones.
  it('falls back to the publishable spaces when the allowlist settles with nothing', async () => {
    mocks.spaceAllowlist = null;
    mocks.allowlistLoading = false;
    mocks.publishableSpaceIds = new Set([SPACE_ID.replace(/-/g, '')]);
    renderMine();
    await showIndexedClaims();

    expect(mocks.lastQuery).toMatchObject({ spaceIds: [SPACE_ID.replace(/-/g, '')] });
  });

  // Both unknown is the only case with nothing left to narrow by.
  it('asks unscoped only when neither lookup has an answer', async () => {
    mocks.spaceAllowlist = null;
    mocks.allowlistLoading = false;
    mocks.publishableSpaceIds = null;
    renderMine();
    await showIndexedClaims();

    expect(mocks.lastQuery).toMatchObject({ spaceIds: null });
  });

  // "No eligible spaces" and "no space filter" are the same request on the wire, so the query
  // has to be skipped rather than sent unscoped: the rows would all be dropped here, but the
  // facets would not, leaving a menu whose every option leads to an empty list.
  it('asks for nothing at all when no space is eligible', async () => {
    mocks.spaceAllowlist = new Set();
    mocks.claims = [claim('claim-ai', 'Models are getting cheaper', false, false, SPACE_ID, [AI])];
    renderMine();
    await showIndexedClaims();

    expect(screen.queryByText('Models are getting cheaper')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));
    expect(screen.queryByRole('button', { name: /^AI/ })).toBeNull();
  });

  // Disabling the query is not the same as having no data: it keeps the previous key's pages,
  // facets included. Narrowing from a populated scope to an empty one therefore left the last
  // scope's topic menu on screen over a list this tab had emptied.
  it("drops the previous scope's menu when the eligible set narrows to nothing", async () => {
    mocks.spaceAllowlist = new Set([SPACE_ID.replace(/-/g, '')]);
    mocks.claims = [claim('claim-ai', 'Models are getting cheaper', false, false, SPACE_ID, [AI])];
    const view = renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));
    expect(screen.getByRole('button', { name: /^AI/ })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });

    mocks.spaceAllowlist = new Set();
    view.rerender(<ClaimsTab variant="positions" />);

    // The list animates its rows out, so the card outlives the render that dropped it.
    await waitFor(() => expect(screen.queryByText('Models are getting cheaper')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));
    expect(screen.queryByRole('button', { name: /^AI/ })).toBeNull();
  });

  // GEO-2850. The hub closes on any outside pointer-down, so dismissing a dropdown by clicking away
  // — rather than by clicking back into the trigger — unmounts this tab. The selection used to be
  // `useState` and went with it, which is the "the filters disappear" the ticket reports.
  it('keeps a space selection when the panel is closed and reopened', async () => {
    mocks.spaceAllowlist = new Set([SPACE_ID, OTHER_SPACE_ID].map(id => id.replace(/-/g, '')));
    const store = createStore();
    renderMine(<ClaimsTab variant="positions" />, store);
    await showIndexedClaims();

    fireEvent.click(await screen.findByRole('button', { name: /Any space/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Crypto/ }));
    await waitFor(() => expect(mocks.lastQuery).toMatchObject({ spaceIds: [SPACE_ID] }));

    // The panel closing and reopening: this tab unmounts and a new one mounts in the same session.
    // No need to say which list again — Positions is a tab of its own, so coming back to it is
    // coming back to the same component with the same selection atoms behind it.
    cleanup();
    renderMine(<ClaimsTab variant="positions" />, store);

    await waitFor(() => expect(mocks.lastQuery).toMatchObject({ spaceIds: [SPACE_ID], filter: 'mine' }));
  });

  // Topics are the other half of what GEO-2850 names, and they have their own atom — so they need
  // their own case. A regression that reset only the topic atom would pass every other test here.
  it('keeps a topic selection when the panel is closed and reopened', async () => {
    mocks.claims = [
      claim('claim-ai', 'Models are getting cheaper', false, false, SPACE_ID, [{ id: 'topic-ai', name: 'AI' }]),
      claim('claim-plain', 'A claim with no topics', false, false, SPACE_ID),
    ];
    const store = createStore();
    renderMine(<ClaimsTab variant="positions" />, store);
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^AI/ }));
    await waitFor(() => expect(mocks.lastQuery).toMatchObject({ topicIds: ['topic-ai'] }));

    cleanup();
    renderMine(<ClaimsTab variant="positions" />, store);

    await waitFor(() => expect(mocks.lastQuery).toMatchObject({ topicIds: ['topic-ai'] }));
  });

  // The other half of persisting the selection: a viewer who clears the filter is asking for the
  // unfiltered list, and reopening the panel must not decide they meant otherwise. The membership
  // seed is spent once per session now rather than once per mount (GEO-2789 + GEO-2850).
  it('does not re-seed the membership default over a filter the viewer cleared', async () => {
    mocks.spaceAllowlist = new Set([SPACE_ID, OTHER_SPACE_ID].map(id => id.replace(/-/g, '')));
    mocks.memberSpaceIds = new Set([SPACE_ID.replace(/-/g, '')]);
    const store = createStore();
    renderMine(<ClaimsTab variant="positions" />, store);
    await showIndexedClaims();

    // The seed lands first, unasked.
    await waitFor(() => expect(mocks.lastQuery).toMatchObject({ spaceIds: [SPACE_ID] }));

    fireEvent.click(await screen.findByRole('button', { name: /Crypto/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Any space/ }));
    // Cleared: the query goes back to the whole eligible set rather than one space.
    await waitFor(() => expect((mocks.lastQuery as { spaceIds: string[] }).spaceIds).toHaveLength(2));

    cleanup();
    renderMine(<ClaimsTab variant="positions" />, store);
    // Open the menu and wait for a real option. That is exactly the seed's own precondition — it
    // is held against a menu with nothing on it — so once a space is offered, the seed has had its
    // chance. Asserting any earlier would pass on the moment *before* a re-seed rather than on its
    // absence, which is how the first draft of this test passed against the bug.
    fireEvent.click(await screen.findByRole('button', { name: /Any space/ }));
    expect(await screen.findByRole('button', { name: /Crypto/ })).toBeInTheDocument();
    await act(async () => {});

    // Read from the store rather than the query: this is about what the viewer's selection *is*,
    // and an empty selection and a re-seeded one both send a `spaceIds` to the server.
    expect(store.get(debatesHubExploreSpaceIdsAtom)).toEqual([]);
  });

  // GEO-2789. The filter opens on the spaces the viewer belongs to rather than on everything they
  // are allowed to see, which are different sets: the allowlist also carries featured spaces.
  it('opens on the spaces the viewer belongs to', async () => {
    mocks.spaceAllowlist = new Set([SPACE_ID, OTHER_SPACE_ID].map(id => id.replace(/-/g, '')));
    mocks.memberSpaceIds = new Set([SPACE_ID.replace(/-/g, '')]);
    renderMine();
    await showIndexedClaims();

    // The menu's own ids, which is what a click would have produced too.
    await waitFor(() => expect(mocks.lastQuery).toMatchObject({ spaceIds: [SPACE_ID] }));
  });

  // The ticket's actual requirement is which boxes are *ticked*, not just which spaces the query
  // narrows to. The seed is drawn from the eligible set and the menu's options are the server
  // facet's own ids, so the two have to agree on id shape or the filter applies with nothing
  // showing as chosen.
  it('shows the default as ticked in the menu, not merely applied to the query', async () => {
    mocks.spaceAllowlist = new Set([SPACE_ID, OTHER_SPACE_ID].map(id => id.replace(/-/g, '')));
    mocks.memberSpaceIds = new Set([SPACE_ID.replace(/-/g, '')]);
    renderMine();
    await showIndexedClaims();

    // The trigger is named after the selected space too, so pick out the row, which is the one
    // carrying the pressed state.
    fireEvent.click(await screen.findByRole('button', { name: /Crypto/ }));
    const row = screen.getAllByRole('button', { name: /Crypto/ }).find(el => el.hasAttribute('aria-pressed'));

    expect(row).toHaveAttribute('aria-pressed', 'true');
    // And exactly one row for it: a seed whose id shape differed from the facet's would be added
    // back as a second option rather than ticking the one already there.
    expect(
      screen.getAllByRole('button', { name: /Crypto/ }).filter(el => el.hasAttribute('aria-pressed'))
    ).toHaveLength(1);
  });

  // The fallback, and the signed-out case with it: nobody is left on an empty list filtered by a
  // membership they do not have. An empty selection is what this filter reads as "any space".
  it('opens on everything when the viewer belongs to none of the spaces on offer', async () => {
    mocks.spaceAllowlist = new Set([SPACE_ID, OTHER_SPACE_ID].map(id => id.replace(/-/g, '')));
    mocks.memberSpaceIds = new Set();
    render(<ClaimsTab />);
    await showAllClaims();

    await waitFor(() => expect(mocks.lastQuery).toBeTruthy());
    expect(screen.getByRole('button', { name: /Any space/ })).toBeInTheDocument();
  });

  // GEO-2834. The other half of "the menu has finished arriving": so has the *viewer's* side of it.
  // Sign-up sends one membership proposal per picked space and they land seconds apart, so the
  // first non-empty answer is a fraction of what the reader chose — and the seed is spent on it.
  it('holds the default while more of their memberships are still landing', async () => {
    mocks.spaceAllowlist = new Set([SPACE_ID, OTHER_SPACE_ID].map(id => id.replace(/-/g, '')));
    mocks.memberSpaceIds = new Set([SPACE_ID.replace(/-/g, '')]);
    mocks.isSettlingMemberships = true;
    const view = renderMine();
    await showIndexedClaims();

    await waitFor(() => expect(mocks.lastQuery).toBeTruthy());
    expect(screen.getByRole('button', { name: /Any space/ })).toBeInTheDocument();

    // The rest of what they picked lands.
    mocks.memberSpaceIds = new Set([SPACE_ID, OTHER_SPACE_ID].map(id => id.replace(/-/g, '')));
    mocks.isSettlingMemberships = false;
    view.rerender(<ClaimsTab variant="positions" />);

    // Both of theirs, which a seed taken against the partial answer would have missed.
    await waitFor(() => expect(mocks.lastQuery).toMatchObject({ spaceIds: [SPACE_ID, OTHER_SPACE_ID] }));
  });

  // A default, not a policy: once it has applied, the viewer's own choice stands — including the
  // choice to widen it back to everything.
  it('lets the viewer clear the default back to every space', async () => {
    mocks.spaceAllowlist = new Set([SPACE_ID, OTHER_SPACE_ID].map(id => id.replace(/-/g, '')));
    mocks.memberSpaceIds = new Set([SPACE_ID.replace(/-/g, '')]);
    renderMine();
    await showIndexedClaims();
    await waitFor(() => expect(mocks.lastQuery).toMatchObject({ spaceIds: [SPACE_ID] }));

    // The trigger is named after the one selected space, which is the default that just applied.
    fireEvent.click(screen.getByRole('button', { name: /Crypto/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Any space' }));

    // Back to the whole eligible scope, which is what an empty selection means here.
    await waitFor(() =>
      expect(mocks.lastQuery).toMatchObject({ spaceIds: [SPACE_ID, OTHER_SPACE_ID].map(id => id.replace(/-/g, '')) })
    );
  });

  it('sends the picked space alone, never alongside the eligible list', async () => {
    mocks.spaceAllowlist = new Set([SPACE_ID.replace(/-/g, ''), OTHER_SPACE_ID.replace(/-/g, '')]);
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));
    fireEvent.click(screen.getByRole('button', { name: /Crypto/ }));

    // geo-chat ORs the space parameters together, so sending the scope alongside the pick would
    // widen the query straight back out to every eligible space.
    // The menu's option values are the facet's own ids, which is what goes back out. Debounced,
    // so the request follows the tick rather than riding it.
    await waitFor(() => expect(mocks.lastQuery).toMatchObject({ spaceIds: [SPACE_ID] }));
  });

  it('asks the server to do the topic filtering', async () => {
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));
    fireEvent.click(screen.getByRole('button', { name: /^AI/ }));

    // Filtering here would only ever narrow the pages already loaded, which is the same bug in
    // the list that the menu had.
    await waitFor(() => expect(mocks.lastQuery).toMatchObject({ topicIds: [AI.id] }));
  });

  // The scope goes out as `spaceIds`, and it isn't known until the allowlist and the publishable
  // lookup have both landed. Asked before then, the endpoint answers about the whole corpus — rows
  // the gates then drop, and a topic facet spanning spaces this viewer is never shown. The rows
  // being discarded is what made it look harmless: `keepPreviousData` hands the same facets back
  // when the scope settles and the key changes, and nothing gates a topic by space, so the menu
  // offers options over a list with nothing to put under them.
  it('does not ask for a corpus wider than the scope it is about to apply', async () => {
    mocks.spaceAllowlist = null;
    mocks.allowlistLoading = true;
    renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));

    expect(screen.queryByRole('button', { name: /^AI/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Health/ })).toBeNull();
  });

  // Not reachable by picking one and then the other — each menu is narrowed by the other, so a
  // topic with no claims in the picked space is never on offer to pick. It is reachable by the
  // corpus moving underneath a selection that was valid when it was made.
  it('lets go of a selected topic once the space stops having claims for it', async () => {
    const view = renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));
    fireEvent.click(screen.getByRole('button', { name: /Crypto/ }));
    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));
    fireEvent.click(screen.getByRole('button', { name: /^AI/ }));
    // The menu stays open across a tick, so the trigger and the row both read "AI" until it closes.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('button', { name: /AI/ })).toBeInTheDocument();

    // The one AI claim in Crypto is answered, published elsewhere, or otherwise leaves the
    // candidate set. Crypto now carries no AI claim, so the topic facet drops it.
    mocks.claims = [claim('claim-health', 'Sleep is underrated', false, false, OTHER_SPACE_ID, [HEALTH])];
    view.rerender(<ClaimsTab variant="positions" />);

    // Left held, it would filter the list from a chip no longer in the menu to unpick. Awaited
    // rather than immediate: reconciliation waits for a facet that answers the selection in hand,
    // so it happens once the pick has settled rather than in the same tick as the corpus change.
    await waitFor(() => expect(screen.getByRole('button', { name: /Any topic/ })).toBeInTheDocument());
  });

  // The other dimension, which must behave differently. `space_facets` is narrowed by the topic
  // selection and never by its own, because spaces are OR — which means a space can drop out of the
  // facet merely because *this combination* is empty.
  // That is a reason to show an empty list, not to revise a choice the viewer made. Clearing it
  // would silently discard the space the moment a topic, or a search, emptied the pair.
  it('keeps a selected space when the current combination has nothing in it', async () => {
    const view = renderMine();
    await showIndexedClaims();

    fireEvent.click(screen.getByRole('button', { name: /Any space/ }));
    fireEvent.click(screen.getByRole('button', { name: /Crypto/ }));
    fireEvent.click(screen.getByRole('button', { name: /Any topic/ }));
    fireEvent.click(screen.getByRole('button', { name: /^AI/ }));

    // The AI claim moves out of Crypto, so the AI-narrowed space facet no longer names it.
    mocks.claims = [claim('claim-ai', 'Models are getting cheaper', false, false, OTHER_SPACE_ID, [AI])];
    view.rerender(<ClaimsTab variant="positions" />);

    expect(screen.getByRole('button', { name: /Crypto/ })).toBeInTheDocument();
  });
});

const FEATURED_A = '019fedb4-3f74-7c61-8d44-5fa0810e7742';
const FEATURED_B = '019fedb5-4085-7d72-9e55-60b1921f8853';
const TOPICS_PROPERTY_ID = '806d52bc27e94c9193c057978b093351';

function featuredClaim(entityId: string, name: string, spaceId = SPACE_ID) {
  return { claimEntityId: entityId, spaceId, name, description: null, rankingScore: 1 };
}

/**
 * GEO-2863. Explore is ordered by the server's ranking score and does not move when you answer
 * something, so without this every claim you have taken a side on stays exactly where it was,
 * between you and the next one you haven't.
 *
 * The hold before a row answered *in place* folds away is the hook's own business and is pinned
 * exhaustively in `collapse-answered.test`. What these cases are about is the tab wiring the right
 * signals into it: the right predicate, the right exemption, and the right treatment of a row whose
 * side has not landed.
 */
describe('claims the viewer has already answered', () => {
  const DEBATE = '55c95b2626f8482cb9739ea99dfde438';

  function answeredRow(entityId: string, spaceId = SPACE_ID) {
    return {
      id: `row-${entityId}`,
      claim_entity_id: entityId,
      space_id: spaceId,
      response_kind: 'stance' as const,
      viewer_response: { position: true, position_label: 'Agree' },
      viewer_debate_ready: true,
      readiness_disabled_reason: null,
      online_choices: [],
      active_debate: null,
    };
  }

  beforeEach(() => {
    mocks.taggedClaims[DEBATE] = [
      featuredClaim(FEATURED_A, 'One you have answered'),
      featuredClaim(FEATURED_B, 'One you have not'),
    ];
    mocks.debateClaimRows = [answeredRow(FEATURED_A)];
  });

  it('leaves them out of All claims', async () => {
    render(<ClaimsTab />);
    await showAllClaims();

    expect(await screen.findByText('One you have not')).toBeInTheDocument();
    expect(screen.queryByText('One you have answered')).toBeNull();
  });

  // The list that is *about* them. Collapsing it leaves an empty tab rather than a filtered one.
  it('leaves My positions alone', async () => {
    mocks.claims = [claim(FEATURED_A, 'One you have answered', true), claim(FEATURED_B, 'One you have not', false)];
    renderMine();
    await showIndexedClaims();

    expect(await screen.findByText('One you have answered')).toBeInTheDocument();
    expect(screen.getByText('One you have not')).toBeInTheDocument();
  });

  /**
   * The row carrying the viewer's side is a separate query, and `viewer_response` is `null` both for
   * "holds no position" and for "nobody has asked yet" — so the collapse waits on
   * `taggedAnswersReady`, the same signal that decides whether a card may be pressed at all.
   *
   * The failure case is the one worth a test. A loading lookup hands back no rows at all, so nothing
   * reads as answered and nothing would fold whatever the gate said; an *errored* one can hand back
   * the batches that did land while saying nothing about the ones that did not, and react-query
   * drops `isLoading` on error — so without the gate a partial outage quietly folds rows away and
   * keeps them folded.
   */
  it('folds nothing while that lookup is unreliable', async () => {
    mocks.taggedRowsError = true;
    render(<ClaimsTab />);
    await showAllClaims();

    expect(await screen.findByText('One you have answered')).toBeInTheDocument();
    expect(screen.getByText('One you have not')).toBeInTheDocument();
  });

  /**
   * Reported on a brand new account: Explore cycles. Skeleton, a screenful of cards nobody can
   * press, "looking for claims you haven't answered yet", skeleton again, for as long as the viewer
   * watches it.
   *
   * geo-chat refuses every viewer-relative read until it has registered the account, so the rows
   * lookup 401s — and then the next page puts a fresh batch in flight while the failed one is still
   * in the array. Both flags are true at once, which is the state this pins: the collapse is
   * `classifying`, so it holds *everything*, the tab reads an empty list, the sentinel advances
   * looking for the rows the hold is what is keeping off screen, and that page starts the next
   * lookup to be held on in turn.
   *
   * A viewer whose account does not exist yet holds no positions, so there is nothing to hide and a
   * failed lookup cannot be the reason a row disappears. The list draws.
   */
  it('draws the list rather than cycling when the answers cannot be had at all', async () => {
    mocks.taggedRowsError = true;
    mocks.taggedRowsLoading = true;
    mocks.taggedHasNextPage = true;
    render(<ClaimsTab />);
    await showAllClaims();

    expect(await screen.findByText('One you have answered')).toBeInTheDocument();
    expect(screen.getByText('One you have not')).toBeInTheDocument();
    expect(screen.queryByText('Looking for claims you haven\u2019t answered yet\u2026')).toBeNull();
  });

  /**
   * Reported: the tab draws a screenful, and then a dozen claims vanish at once as the rows land.
   *
   * The catalog arrives a hop before the per-space rows, so every claim is drawn while its side is
   * unknown — kept, because folding on "nobody has asked yet" is the thing the collapse must never
   * do — and then the answers arrive and take a screenful back. Without the hold, too, and rightly:
   * the hold is for a claim answered while the viewer was looking at it, and these were answered
   * weeks ago. So it reads as the list throwing rows away for no reason.
   */
  it('draws nothing until it knows which claims to leave out', async () => {
    mocks.taggedRowsLoading = true;
    render(<ClaimsTab />);
    await showAllClaims();

    // Not the unanswered one either. The tab cannot tell them apart yet, and a list drawn now is a
    // list that loses rows a moment later.
    expect(screen.queryByText('One you have answered')).toBeNull();
    expect(screen.queryByText('One you have not')).toBeNull();
  });

  /**
   * And it is a wait, not a hang.
   *
   * With no account key there is nothing asked for and nothing to settle, so a gate on
   * `taggedAnswersReady` would hold a skeleton for the whole visit. Nothing can be hidden in that
   * state either — the collapse folds nothing it does not know about — so the list is already right.
   */
  it('draws the list rather than waiting forever when there is no account to ask about', async () => {
    mocks.accountKey = null;
    render(<ClaimsTab />);
    await showAllClaims();

    expect(await screen.findByText('One you have answered')).toBeInTheDocument();
    expect(screen.getByText('One you have not')).toBeInTheDocument();
  });

  // The one empty state here that is true of a list *with rows in it*. Saying "nothing carries the
  // Debate tag" to someone who has answered all of it is the collapse taking credit for an empty
  // corpus.
  it('says the viewer answered everything rather than that there is nothing here', async () => {
    mocks.taggedClaims[DEBATE] = [featuredClaim(FEATURED_A, 'One you have answered')];
    render(<ClaimsTab />);
    await showAllClaims();

    expect(await screen.findByText(/You’ve answered every claim here/)).toBeInTheDocument();
    expect(screen.queryByText('No claims have been tagged for debate yet.')).toBeNull();
  });

  /**
   * Not while there is more corpus to come.
   *
   * The collapse runs over the page in hand, so a viewer who has answered the first fifty claims
   * has every row removed while the tag goes on past them. Saying "you have answered every claim
   * here" then is a statement about rows nobody has fetched — and the sentinel is, at that moment,
   * fetching them.
   */
  it('does not claim the viewer answered everything while pages are still coming', async () => {
    mocks.taggedClaims[DEBATE] = [featuredClaim(FEATURED_A, 'One you have answered')];
    mocks.taggedHasNextPage = true;
    render(<ClaimsTab />);
    await showAllClaims();

    await waitFor(() => expect(screen.queryByText('One you have answered')).toBeNull());
    expect(screen.queryByText(/You’ve answered every claim here/)).toBeNull();
    expect(screen.getByTestId('claims-scroll-sentinel')).toBeInTheDocument();
  });

  /**
   * Fetching ahead must not hold the first paint hostage.
   *
   * The gate waits for a render with nothing in flight, so the tab never shows a screenful it is
   * about to take back. The sentinel fetches as soon as the list is short — on an empty list, a
   * page ahead of the viewport, that is immediately. Together the catalog and the row lookups ran
   * back to back, the quiet render never came, and the skeleton stayed up for as long as the paging
   * lasted: a minute, once the budget was raised to its present size.
   */
  it('does not fetch ahead until it has drawn once', async () => {
    mocks.taggedHasNextPage = true;
    mocks.taggedRowsLoading = true;
    mocks.taggedClaims[DEBATE] = [featuredClaim(FEATURED_B, 'One you have not')];

    const view = render(<ClaimsTab />);
    await showAllClaims();

    expect(screen.queryByTestId('claims-scroll-sentinel')).toBeNull();

    mocks.taggedRowsLoading = false;
    view.rerender(<ClaimsTab />);

    expect(await screen.findByText('One you have not')).toBeInTheDocument();
    expect(screen.getByTestId('claims-scroll-sentinel')).toBeInTheDocument();
  });

  /**
   * And it waits for each page's answers, not only the first.
   *
   * A page arrives, its rows are held back while they are classified, the list stays short, and a
   * sentinel a page ahead of the viewport would fire again — putting the next lookup in flight
   * before this one has let anything onto the screen.
   */
  it('does not start a page while the last one is still being classified', async () => {
    mocks.taggedHasNextPage = true;
    mocks.taggedClaims[DEBATE] = [featuredClaim(FEATURED_B, 'One you have not')];

    const view = render(<ClaimsTab />);
    await showAllClaims();
    expect(await screen.findByTestId('claims-scroll-sentinel')).toBeInTheDocument();

    // The next page's rows go out; until they answer, nothing else may be asked for.
    mocks.taggedRowsLoading = true;
    view.rerender(<ClaimsTab />);

    expect(screen.queryByTestId('claims-scroll-sentinel')).toBeNull();
  });

  /**
   * And says so while it goes, once there are rows to say it under.
   *
   * The wait after reaching the bottom is not brief here — a page is fetched and then classified
   * before any of it can be shown — and unmarked it is indistinguishable from a list that has
   * ended. Only with claims already on screen: before that the tab draws its own loading state, and
   * two stacked read as two lists.
   */
  it('marks the wait for the next page under the rows it already has', async () => {
    mocks.taggedHasNextPage = true;
    mocks.taggedClaims[DEBATE] = [featuredClaim(FEATURED_B, 'One you have not')];

    const view = render(<ClaimsTab />);
    await showAllClaims();
    await screen.findByText('One you have not');
    expect(screen.queryByTestId('claims-loading-more')).toBeNull();

    mocks.taggedRowsLoading = true;
    view.rerender(<ClaimsTab />);

    expect(screen.getByTestId('claims-loading-more')).toBeInTheDocument();
    // Under the rows, not instead of them.
    expect(screen.getByText('One you have not')).toBeInTheDocument();
  });

  /**
   * The backlog is left out by the server (GEO-2894), so a page arrives as rows that can be shown.
   *
   * The client collapse used to do this over each page after it landed, which left a viewer deep in
   * the corpus with pages that emptied as they arrived — the sentinel stayed in view and the list
   * paged the whole tag looking for something to show. Asked of the server, the page is full and
   * the facet counts describe the same set.
   */
  describe('asked of the server', () => {
    const lastAsked = () => mocks.taggedFiltersAskedFor.at(-1);

    it('asks for the claims the viewer has not answered', async () => {
      render(<ClaimsTab />);
      await showAllClaims();
      await screen.findByText('One you have not');

      expect(lastAsked().excludeAnsweredBy).toBe('viewer-space');
    });

    it('counts both menus over the same set', async () => {
      render(<ClaimsTab />);
      await showAllClaims();
      await screen.findByText('One you have not');

      expect(mocks.spaceFacetFiltersAskedFor.at(-1).excludeAnsweredBy).toBe('viewer-space');
    });

    it('never draws what the graph already knows is answered', async () => {
      mocks.graphAnsweredIds = new Set([FEATURED_A]);
      // geo-chat has not caught up with it here, so only the server can be what leaves it out.
      mocks.debateClaimRows = [];
      render(<ClaimsTab />);
      await showAllClaims();

      expect(await screen.findByText('One you have not')).toBeInTheDocument();
      expect(screen.queryByText('One you have answered')).toBeNull();
    });

    it('asks for everything once the switch is off', async () => {
      render(<ClaimsTab />);
      await showAllClaims();
      await screen.findByText('One you have not');

      fireEvent.click(screen.getByRole('switch', { name: 'Hide my positions' }));

      await waitFor(() => expect(lastAsked().excludeAnsweredBy).toBeNull());
    });

    it('asks nothing until it knows whose answers to leave out', async () => {
      mocks.personalSpaceId = null;
      mocks.personalSpaceLoading = true;
      render(<ClaimsTab />);
      await showAllClaims();

      expect(mocks.taggedFiltersAskedFor).toEqual([]);
    });

    it('leaves nothing out for an account with no personal space', async () => {
      mocks.personalSpaceId = null;
      render(<ClaimsTab />);
      await showAllClaims();
      await screen.findByText('One you have not');

      expect(lastAsked().excludeAnsweredBy).toBeNull();
    });

    it('leaves nothing out for a signed-out viewer', async () => {
      mocks.authenticated = false;
      render(<ClaimsTab />);
      await showAllClaims();
      await screen.findByText('One you have answered');

      expect(lastAsked().excludeAnsweredBy).toBeNull();
    });

    // Every claim is answered, so the server has nothing to send — which is the same statement the
    // collapse used to make about a list with rows in it, and gets the same way out.
    it('says the viewer answered everything when the server leaves nothing', async () => {
      mocks.taggedClaims[DEBATE] = [featuredClaim(FEATURED_A, 'One you have answered')];
      mocks.graphAnsweredIds = new Set([FEATURED_A]);
      render(<ClaimsTab />);
      await showAllClaims();

      expect(await screen.findByText(/You’ve answered every claim here/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show my positions' })).toBeInTheDocument();
    });
  });

  // The lobby's Explore offers requests only on claims the viewer has a side on.
  describe('on the lobby’s Explore list', () => {
    const answerInPlace = (view: ReturnType<typeof render>, ui: ReactElement) => {
      mocks.debateClaimRows = [answeredRow(FEATURED_A), answeredRow(FEATURED_B)];
      view.rerender(ui);
    };
    const pastTheHold = () => act(() => new Promise(resolve => setTimeout(resolve, 1500)));

    beforeEach(() => {
      mocks.graphAnsweredIds = new Set([FEATURED_A]);
    });

    it('hides them on the hub’s Explore, including one answered in place', async () => {
      const view = render(<ClaimsTab />);
      await showAllClaims();
      expect(await screen.findByText('One you have not')).toBeInTheDocument();
      expect(screen.queryByText('One you have answered')).toBeNull();

      answerInPlace(view, <ClaimsTab />);
      await waitFor(() => expect(screen.queryByText('One you have not')).toBeNull(), { timeout: 3000 });
    });

    it('lists them, keeps one answered in place, and leaves the switch alone', async () => {
      const view = render(<ClaimsTab variant="lobbyExplore" />);
      await showAllClaims();
      expect(await screen.findByText('One you have answered')).toBeInTheDocument();
      expect(screen.getByText('One you have not')).toBeInTheDocument();
      expect(mocks.taggedFiltersAskedFor.at(-1).excludeAnsweredBy).toBeNull();
      expect(mocks.spaceFacetFiltersAskedFor.at(-1).excludeAnsweredBy).toBeNull();
      expect(screen.queryByRole('switch', { name: 'Hide my positions' })).toBeNull();
      expect(view.store.get(debatesHubHideMyPositionsAtom)).toBe(true);

      answerInPlace(view, <ClaimsTab variant="lobbyExplore" />);
      await pastTheHold();
      expect(screen.getByText('One you have not')).toBeInTheDocument();
      expect(screen.getByText('One you have answered')).toBeInTheDocument();
    });

    it('keeps its own filters and reports as the lobby', async () => {
      const view = render(<ClaimsTab variant="lobbyExplore" />);
      await showAllClaims();
      await screen.findByText('One you have not');

      fireEvent.change(screen.getByRole('textbox', { name: 'Search claims' }), { target: { value: 'friends' } });
      expect(view.store.get(lobbyExploreSearchAtom)).toBe('friends');
      expect(view.store.get(debatesHubExploreSearchAtom)).toBe('');
      expect(
        document.querySelector('[data-geo-analytics-intent="filter_debate_lobby"]'),
        'a filter control reports the lobby surface'
      ).not.toBeNull();
      expect(document.querySelector('[data-geo-analytics-intent="filter_debates_hub"]')).toBeNull();
    });
  });

  /**
   * The switch that says this is happening.
   *
   * The collapse was right and unexplained, and unexplained is how it read as the list discarding
   * rows — which is the report that produced the hold and the fold animation, and this. On by
   * default, because the behaviour is not changing; what changes is that there is now something on
   * screen naming it, and a way back.
   */
  describe('the switch that controls it', () => {
    const SWITCH = { name: 'Hide my positions' } as const;

    it('is on by default, so the tab behaves as it did', async () => {
      render(<ClaimsTab />);
      await showAllClaims();

      expect(await screen.findByText('One you have not')).toBeInTheDocument();
      expect(screen.getByRole('switch', SWITCH)).toHaveAttribute('aria-checked', 'true');
    });

    it('brings the answered claims back when it is turned off', async () => {
      render(<ClaimsTab />);
      await showAllClaims();
      await screen.findByText('One you have not');

      fireEvent.click(screen.getByRole('switch', SWITCH));

      expect(await screen.findByText('One you have answered')).toBeInTheDocument();
    });

    // The one empty state whose way out is the switch rather than the filters: every row is there,
    // and one press brings them all back.
    it('offers itself as the way out of an emptied list', async () => {
      mocks.taggedClaims[DEBATE] = [featuredClaim(FEATURED_A, 'One you have answered')];
      render(<ClaimsTab />);
      await showAllClaims();
      fireEvent.click(await screen.findByRole('button', { name: 'Show my positions' }));

      expect(await screen.findByText('One you have answered')).toBeInTheDocument();
    });

    /**
     * Sits at the end of the menus, behind a growable gap rather than `ml-auto`.
     *
     * The distinction is what the control does when it *doesn't* fit. `ml-auto` pushes it to the end
     * of whatever line it lands on, including one it wrapped onto alone — pinned to the right
     * margin with nothing beside it, which reads as something stray. A zero-basis spacer absorbs
     * the slack on the menus' line instead, so a wrapped control starts its own line at the left and
     * an unwrapped one still ends the row. No threshold to guess, and no measuring a label whose
     * neighbours are named after the viewer's own spaces.
     */
    it('sits behind a growable gap, so it ends the row or starts its own line', async () => {
      render(<ClaimsTab />);
      await showAllClaims();

      const spacer = screen.getByRole('switch', SWITCH).previousElementSibling;
      expect(spacer?.className).toContain('flex-1');
      expect(spacer?.getAttribute('aria-hidden')).toBe('true');
    });

    it('lays Lobby’s own switch out the same way', async () => {
      render(<ClaimsTab variant="lobby" trailing={<button type="button">Matches only</button>} />);

      const toggle = await screen.findByRole('button', { name: 'Matches only' });
      expect(toggle.previousElementSibling?.className).toContain('flex-1');
    });

    /**
     * Nor signed out, where it is a control with nothing behind it.
     *
     * geo-chat answers every `viewer_response` null for a viewer it has no account for, so there
     * are no positions to hide and the collapse is a no-op either way. Drawing the switch over that
     * offers a setting that cannot change what is on screen.
     */
    it('is not offered to a viewer with no positions to hide', async () => {
      mocks.authenticated = false;
      render(<ClaimsTab />);
      await showAllClaims();

      expect(await screen.findByText('One you have answered')).toBeInTheDocument();
      expect(screen.queryByRole('switch', SWITCH)).toBeNull();
    });

    // It would empty that list rather than filter it, so the state cannot be set from the one place
    // it must not apply.
    it('is not offered on My positions', async () => {
      renderMine();

      await waitFor(() => expect(screen.queryByRole('switch', SWITCH)).toBeNull());
    });
  });
});

// GEO-3463. The side panel draws the list behind one search field and one Filters button, and hands
// it the tab's own Sort and narrowing.
describe('in the side panel', () => {
  const DEBATE_TAG = '55c95b2626f8482cb9739ea99dfde438';

  it('swaps the menus row for a search field and a Filters button', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    render(<ClaimsTab panelFilters={panelFilters()} />);
    await showAllClaims();

    expect(await screen.findByText('A tagged claim')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Search claims' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Any space/ })).not.toBeInTheDocument();
  });

  // Review: "Show 0" on a first load, and the previous count while a change was still being asked.
  it('leaves the count off Show until the list in hand answers what is picked', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'A tagged claim'),
      featuredClaim(FEATURED_B, 'Another tagged claim'),
    ];
    mocks.featuredLoading = true;
    const view = render(<ClaimsTab panelFilters={panelFilters()} />);
    await showAllClaims();

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const filters = await screen.findByRole('dialog', { name: 'Filters' });
    expect(within(filters).getByRole('button', { name: 'Show' })).toBeInTheDocument();

    mocks.featuredLoading = false;
    view.rerender(<ClaimsTab panelFilters={panelFilters()} />);
    expect(await within(filters).findByRole('button', { name: 'Show 2' })).toBeInTheDocument();

    // A search still settling holds the old rows; their count is not the answer to it.
    fireEvent.change(screen.getByRole('textbox', { name: 'Search claims' }), { target: { value: 'Another' } });
    expect(within(filters).getByRole('button', { name: 'Show' })).toBeInTheDocument();
  });

  it('asks the graph for Newest when the tab sorts by it', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    render(<ClaimsTab panelFilters={panelFilters({ graphOrder: 'newest' })} />);
    await showAllClaims();

    expect(mocks.taggedFiltersAskedFor.at(-1)).toMatchObject({ order: 'newest' });
  });

  it('leaves out what the tab’s predicate rejects', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'A tagged claim'),
      featuredClaim(FEATURED_B, 'Another tagged claim'),
    ];
    render(
      <ClaimsTab panelFilters={panelFilters()} keepClaim={entry => entry.claim.claim !== 'Another tagged claim'} />
    );
    await showAllClaims();

    expect(await screen.findByText('A tagged claim')).toBeInTheDocument();
    expect(screen.queryByText('Another tagged claim')).not.toBeInTheDocument();
  });

  // The panel's Matches fallback explains the rows under it, so its line must know there are some.
  it('tells a notice whether the list under it has rows', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    const notice = (listHasRows: boolean) => <p>{listHasRows ? 'Over rows' : 'Over nothing'}</p>;
    render(<ClaimsTab panelFilters={panelFilters()} notice={notice} />);
    await showAllClaims();
    expect(await screen.findByText('A tagged claim')).toBeInTheDocument();
    expect(screen.getByText('Over rows')).toBeInTheDocument();

    cleanup();
    render(<ClaimsTab panelFilters={panelFilters()} notice={notice} keepClaim={() => false} />);
    await showAllClaims();
    expect(await screen.findByText('Over nothing')).toBeInTheDocument();
  });

  // GEO-3995: the lobby's highlights stand over Explore's list only while nothing narrows it.
  it('tells a notice whether a search narrows the list', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    const notice = (_listHasRows: boolean, narrowed: boolean) => <p>{narrowed ? 'Narrowed' : 'Everything'}</p>;
    render(<ClaimsTab variant="lobbyExplore" notice={notice} />);
    await showAllClaims();
    expect(await screen.findByText('Everything')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search claims' }), { target: { value: 'tagged' } });
    expect(screen.getByText('Narrowed')).toBeInTheDocument();
  });

  // The tab's own narrowing emptied the list: blaming "Hide my positions" would offer a switch that
  // does nothing for these rows, so the tab says what happened and offers its own way out.
  it('says what the tab’s own narrowing did when it leaves nothing', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    const turnOff = vi.fn();
    render(
      <ClaimsTab
        panelFilters={panelFilters({
          emptyPredicate: {
            message: 'Nobody holds the other side yet.',
            action: { label: 'Turn it off', onClick: turnOff },
          },
        })}
        keepClaim={() => false}
      />
    );
    await showAllClaims();

    expect(await screen.findByText('Nobody holds the other side yet.')).toBeInTheDocument();
    expect(screen.queryByText(/You’ve answered every claim here/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Turn it off' }));
    expect(turnOff).toHaveBeenCalled();
  });

  // Under the tab's own narrowing the server's facets count rows the tab will not show, so the
  // pills count the rows on screen instead.
  it('counts the pills over the rows the tab’s narrowing leaves', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(FEATURED_A, 'A tagged claim'),
      featuredClaim(FEATURED_B, 'Another tagged claim'),
      featuredClaim('019fedb6-5196-7e83-af66-71c2a32e9964', 'One elsewhere', OTHER_SPACE_ID),
    ];
    render(
      <ClaimsTab panelFilters={panelFilters()} keepClaim={entry => entry.claim.claim !== 'Another tagged claim'} />
    );
    await showAllClaims();
    expect(await screen.findByText('One elsewhere')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const filters = await screen.findByRole('dialog', { name: 'Filters' });

    const counts = within(filters)
      .getAllByRole('button', { name: /^Space/ })
      .map(pill => pill.textContent);
    expect(counts).toEqual(['Space1', 'Space1']);
  });

  // Review: the Sort ran after the hold, so a high-ranked claim on page 2 jumped in above the rows
  // being read. Sorted before the hold, a page's rows go after the ones already placed.
  it('places a new page’s rows after the sorted rows already on screen', async () => {
    const withPeople = (entry: MatchmakingClaim, availableNow: number) => ({
      ...entry,
      positions: [
        {
          position: true,
          position_label: 'Agree',
          total_count: 9,
          available_now_count: availableNow,
          participants: [],
        },
      ],
    });
    mocks.claims = [
      withPeople(claim('019fedb1-0c41-7f3e-9a11-2c7d5e8b44a1', 'Few people', false), 1),
      withPeople(claim('019fedb1-0c41-7f3e-9a11-2c7d5e8b44a2', 'Some people', false), 2),
      withPeople(claim('019fedb1-0c41-7f3e-9a11-2c7d5e8b44a3', 'Most people', false), 9),
    ] as MatchmakingClaim[];
    mocks.pageSize = 2;
    const view = render(<ClaimsTab variant="positions" panelFilters={panelFilters({ clientSort: 'people' })} />);
    await showIndexedClaims();
    const titles = () => screen.getAllByText(/people$/).map(node => node.textContent);
    await waitFor(() => expect(titles()).toEqual(['Some people', 'Few people']));

    mocks.pageSize = null;
    view.rerender(<ClaimsTab variant="positions" panelFilters={panelFilters({ clientSort: 'people' })} />);

    await waitFor(() => expect(titles()).toEqual(['Some people', 'Few people', 'Most people']));
  });

  // Review: the pills compared the server's counts with the rows left after the answered ones folded
  // away, and dropped a space that would still have narrowed the list.
  it('keeps a space on offer that narrows the rows left after the answered ones fold', async () => {
    mocks.facetSpaceIds = [SPACE_ID, OTHER_SPACE_ID];
    mocks.claims = [
      claim('019fedb1-0c41-7f3e-9a11-2c7d5e8b44b1', 'Answered one', true),
      claim('019fedb1-0c41-7f3e-9a11-2c7d5e8b44b2', 'Answered two', true),
      claim('019fedb1-0c41-7f3e-9a11-2c7d5e8b44b3', 'Open here', false),
      claim('019fedb1-0c41-7f3e-9a11-2c7d5e8b44b4', 'Open elsewhere', false, false, OTHER_SPACE_ID),
    ];
    render(<ClaimsTab variant="lobby" atomsFrom="panelExplore" collapsesAnswered panelFilters={panelFilters()} />);
    await showIndexedClaims();
    expect(await screen.findByText('Open here')).toBeInTheDocument();
    expect(screen.queryByText('Answered one')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const filters = await screen.findByRole('dialog', { name: 'Filters' });

    expect(within(filters).getAllByRole('button', { name: /^Space/ })).toHaveLength(2);
  });

  it('reads the selection of the list it is told to, not its own variant’s', async () => {
    const store = createStore();
    store.set(debatesHubExploreSearchAtom, 'nuclear');
    render(<ClaimsTab variant="positions" atomsFrom="explore" panelFilters={panelFilters()} />, store);

    expect(screen.getByRole('textbox', { name: 'Search claims' })).toHaveValue('nuclear');
  });
  // 26 Oct (Preston): spaces and topics share the pill row, so both narrow (AND), and the panel opens
  // on All rather than on the viewer's own spaces.
  it('opens on All rather than seeding the viewer’s spaces', async () => {
    mocks.spaceAllowlist = new Set([SPACE_ID, OTHER_SPACE_ID].map(id => id.replace(/-/g, '')));
    mocks.memberSpaceIds = new Set([SPACE_ID.replace(/-/g, '')]);
    // What the seed is drawn from: claims in both spaces, and the facet naming them.
    mocks.facetSpaceIds = [SPACE_ID, OTHER_SPACE_ID];
    mocks.sidebarData = sidebarData();
    mocks.claims = [
      claim('claim-a', 'One space', false, false, SPACE_ID, []),
      claim('claim-b', 'The other space', false, false, OTHER_SPACE_ID, []),
    ];
    const view = renderMine(<ClaimsTab variant="positions" panelFilters={panelFilters()} />);
    await showIndexedClaims();

    // The full-screen list narrows to the member space here ("opens on the spaces the viewer belongs
    // to"); past the selection's debounce, the panel's is still every eligible space.
    await new Promise(resolve => setTimeout(resolve, 600));
    expect(view.store.get(debatesHubPositionsSpaceIdsAtom)).toEqual([]);
    expect(mocks.lastQuery).not.toMatchObject({ spaceIds: [SPACE_ID] });
  });

  // Review, 27 Oct: the panel's Explore offered "Explore claims" from its own empty list, the tab
  // already open, so the button did nothing.
  it('offers the tab’s own way out of an empty list rather than Explore', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [];
    mocks.claims = [];
    const turnOff = vi.fn();
    const onTabChange = vi.fn();
    render(
      <ClaimsTab
        variant="lobby"
        onTabChange={onTabChange}
        panelFilters={panelFilters({ emptyAction: { label: 'Turn off Someone online', onClick: turnOff } })}
      />
    );

    await screen.findByText('Nobody is ready to debate you on a claim right now.');
    expect(screen.queryByRole('button', { name: 'Explore claims' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Turn off Someone online' }));
    expect(turnOff).toHaveBeenCalled();
    expect(onTabChange).not.toHaveBeenCalled();
  });

  // Review, 27 Oct: the panel has no "Hide my positions" switch; Show is how it hides them.
  it('points at Show when the viewer has answered everything', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'One you have answered')];
    mocks.graphAnsweredIds = new Set([FEATURED_A]);
    const store = createStore();
    render(<ClaimsTab atomsFrom="panelExplore" panelFilters={panelFilters()} />, store);
    await showAllClaims();

    expect(await screen.findByText(/Choose All under Show to see them/)).toBeInTheDocument();
    expect(screen.queryByText(/Hide my positions/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(store.get(debatesHubExploreShowAtom)).toBe('all');
  });

  // Review, 27 Oct: under the tab's own narrowing the pills count the kept rows, so a picked space
  // the rows had left dropped out: its chip read "Space" and there was no pill to un-pick it.
  it('keeps a picked space named, with its pill, once the rows leave it', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    mocks.sidebarData = sidebarData();
    const store = createStore();
    store.set(debatesHubPanelExploreSpaceIdsAtom, [SPACE_ID]);
    store.set(debatesHubPanelExploreSearchAtom, 'nothing matches this');
    render(<ClaimsTab atomsFrom="panelExplore" panelFilters={panelFilters()} keepClaim={() => true} />, store);
    await showAllClaims();
    await waitFor(() => expect(mocks.taggedFiltersAskedFor.at(-1)?.search).toBe('nothing matches this'));

    expect(await screen.findByRole('button', { name: 'Remove Crypto' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    const filters = await screen.findByRole('dialog', { name: 'Filters' });
    expect(within(filters).getByRole('button', { name: /^Crypto/ })).toBeInTheDocument();
  });

  it('asks the graph for claims in every picked space, not any', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(FEATURED_A, 'A tagged claim')];
    render(<ClaimsTab panelFilters={panelFilters()} />);
    await showAllClaims();

    expect(mocks.taggedFiltersAskedFor.at(-1)).toMatchObject({ spaceMatch: 'all' });
  });
});

/** GEO-3775. A list handed the surface's agenda filter offers agenda claims only. */
describe('agenda-only', () => {
  const DEBATE_TAG = '55c95b2626f8482cb9739ea99dfde438';
  const bare = (id: string) => id.replace(/-/g, '').toLowerCase();
  const ON_AGENDA = '019fedc1-0c41-7f3e-9a11-2c7d5e8b4401';
  const OFF_AGENDA = '019fedc2-1d52-7a4f-8b22-3d8e6f9c5502';

  function agenda(state: 'listed' | 'pending' | 'failed' | 'empty' = 'listed'): AgendaClaimFilter {
    const ids = state === 'listed' ? [bare(ON_AGENDA)] : [];
    return {
      active: true,
      ids,
      spaceIds: state === 'listed' ? [bare(SPACE_ID)] : [],
      key: `${state}:${ids.join(',')}`,
      has: claimId => ids.includes(bare(claimId)),
      pending: state === 'pending',
      error: state === 'failed' ? new Error('gaia down') : null,
      refetch: vi.fn(),
      scopeFor: claimId =>
        ids.includes(bare(claimId)) ? { agenda_id: 'agenda-today', agenda_date: '2026-11-16' } : undefined,
    };
  }

  it('asks the tag for the agendas’ claims only', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(ON_AGENDA, 'On an agenda'),
      featuredClaim(OFF_AGENDA, 'On no agenda'),
    ];
    render(<ClaimsTab panelFilters={panelFilters()} agendaFilter={agenda()} />);

    expect(await screen.findByText('On an agenda')).toBeInTheDocument();
    expect(screen.queryByText('On no agenda')).not.toBeInTheDocument();
    expect(mocks.taggedFiltersAskedFor.at(-1).onlyClaimIds).toEqual([bare(ON_AGENDA)]);
  });

  it('asks the tag nothing, and draws nothing, while the agendas are out', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(OFF_AGENDA, 'On no agenda')];
    render(<ClaimsTab panelFilters={panelFilters()} agendaFilter={agenda('pending')} />);
    await act(async () => {});

    expect(mocks.tagsAskedFor).toEqual([]);
    expect(screen.queryByText('On no agenda')).not.toBeInTheDocument();
    expect(screen.queryByText(/today’s agendas/)).not.toBeInTheDocument();
  });

  it('calls an agenda outage an outage, and Try again asks the agendas again', async () => {
    const filter = agenda('failed');
    render(<ClaimsTab panelFilters={panelFilters()} agendaFilter={filter} />);

    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument();
    expect(mocks.tagsAskedFor).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(filter.refetch).toHaveBeenCalled();
  });

  it('says the agendas list nothing rather than that nothing is tagged', async () => {
    render(<ClaimsTab panelFilters={panelFilters()} agendaFilter={agenda('empty')} />);

    expect(await screen.findByText('No claims are on today’s agendas yet.')).toBeInTheDocument();
  });

  // A lobby's Explore (GEO-3775, AGENDA_ONLY_LOBBY) narrows the same way, with the same copy.
  it('narrows a lobby’s Explore to the agendas’ claims, and says so when they list none', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [
      featuredClaim(ON_AGENDA, 'On an agenda'),
      featuredClaim(OFF_AGENDA, 'On no agenda'),
    ];
    render(<ClaimsTab variant="lobbyExplore" agendaFilter={agenda()} />);

    expect(await screen.findByText('On an agenda')).toBeInTheDocument();
    expect(screen.queryByText('On no agenda')).not.toBeInTheDocument();
    expect(mocks.taggedFiltersAskedFor.at(-1).onlyClaimIds).toEqual([bare(ON_AGENDA)]);
    cleanup();

    render(<ClaimsTab variant="lobbyExplore" agendaFilter={agenda('empty')} />);
    expect(await screen.findByText('No claims are on today’s agendas yet.')).toBeInTheDocument();
  });

  it('asks geo-chat for the agendas’ spaces and lists only their claims', async () => {
    mocks.claims = [
      claim(ON_AGENDA, 'Mine, on an agenda', true),
      claim(OFF_AGENDA, 'Mine, on no agenda', true, false, OTHER_SPACE_ID),
    ];
    mocks.facetSpaceIds = [SPACE_ID, OTHER_SPACE_ID];
    renderMine(<ClaimsTab variant="positions" panelFilters={panelFilters()} agendaFilter={agenda()} />);

    expect(await screen.findByText('Mine, on an agenda')).toBeInTheDocument();
    expect(screen.queryByText('Mine, on no agenda')).not.toBeInTheDocument();
    expect((mocks.lastQuery as { spaceIds: string[] }).spaceIds.map(bare)).toEqual([bare(SPACE_ID)]);
  });

  // geo-chat's facets count the agendas' spaces, rows on no agenda included; the pills count the rows.
  it('counts the pills over the agenda rows in hand', async () => {
    const ON_AGENDA_ELSEWHERE = '019fedc3-2e63-7b5f-8c33-4e9f7a0d6603';
    // In an agenda space, but on no agenda: geo-chat's facets count it, the pills must not.
    mocks.claims = [
      claim(ON_AGENDA, 'Mine, on an agenda', true),
      claim(ON_AGENDA_ELSEWHERE, 'Mine, on another agenda', true, false, OTHER_SPACE_ID),
      claim(OFF_AGENDA, 'Mine, on no agenda', true),
    ];
    mocks.facetSpaceIds = [SPACE_ID, OTHER_SPACE_ID];
    const ids = [bare(ON_AGENDA), bare(ON_AGENDA_ELSEWHERE)];
    const filter = {
      ...agenda(),
      ids,
      spaceIds: [bare(SPACE_ID), bare(OTHER_SPACE_ID)],
      has: (claimId: string) => ids.includes(bare(claimId)),
    };
    renderMine(<ClaimsTab variant="positions" panelFilters={panelFilters()} agendaFilter={filter} />);
    expect(await screen.findByText('Mine, on an agenda')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const dialog = await screen.findByRole('dialog', { name: 'Filters' });
    const counts = within(dialog)
      .getAllByRole('button', { name: /^Space/ })
      .map(pill => pill.textContent);
    expect(counts).toEqual(['Space1', 'Space1']);
  });

  it('says so when none of your positions is on an agenda', async () => {
    mocks.claims = [claim(OFF_AGENDA, 'Mine, on no agenda', true)];
    renderMine(<ClaimsTab variant="positions" panelFilters={panelFilters()} agendaFilter={agenda()} />);

    expect(await screen.findByText('You haven’t taken a position on any of today’s claims yet.')).toBeInTheDocument();
    expect(screen.queryByText('Mine, on no agenda')).not.toBeInTheDocument();
  });

  // The warehouse's `on_agenda` reads `agenda_id` off each card: without it every panel card would
  // count as off-agenda, though every one is an agenda claim.
  it('credits each card to the agenda that lists it, on the tag and on geo-chat’s lists', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(ON_AGENDA, 'On an agenda')];
    cardSurfaces.length = 0;
    const view = render(<ClaimsTab panelFilters={panelFilters()} agendaFilter={agenda()} />);
    expect(await screen.findByText('On an agenda')).toBeInTheDocument();
    const tagged = [...cardSurfaces].reverse().find(card => bare(card.claimId) === bare(ON_AGENDA));
    expect(tagged?.scope).toEqual({ agenda_id: 'agenda-today', agenda_date: '2026-11-16' });
    view.unmount();

    mocks.claims = [claim(ON_AGENDA, 'Mine, on an agenda', true)];
    cardSurfaces.length = 0;
    renderMine(<ClaimsTab variant="positions" panelFilters={panelFilters()} agendaFilter={agenda()} />);
    expect(await screen.findByText('Mine, on an agenda')).toBeInTheDocument();
    const positions = [...cardSurfaces].reverse().find(card => bare(card.claimId) === bare(ON_AGENDA));
    expect(positions?.scope).toEqual({ agenda_id: 'agenda-today', agenda_date: '2026-11-16' });
  });

  // The lobby's Explore and every list not handed a filter are untouched.
  it('narrows nothing without a filter', async () => {
    mocks.taggedClaims[DEBATE_TAG] = [featuredClaim(OFF_AGENDA, 'On no agenda')];
    render(<ClaimsTab panelFilters={panelFilters()} />);

    expect(await screen.findByText('On no agenda')).toBeInTheDocument();
    expect(mocks.taggedFiltersAskedFor.at(-1).onlyClaimIds).toBeNull();
  });
});
