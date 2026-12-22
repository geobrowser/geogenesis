import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';

import { type ReactElement, type ReactNode, StrictMode } from 'react';

import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { TAG_PROPERTY_ID } from '~/core/constants';
import type { DebateRematchClaim, DebateRematchSession, MatchmakingClaim } from '~/core/debates/api';
import {
  clearDebateReturnDestination,
  rememberDebateReturnDestination,
  rememberLobbyReturnDestination,
} from '~/core/debates/debate-return-navigation';
import { didLocallyLeaveRematch, unmarkLocalRematchLeave } from '~/core/debates/local-debate-leave';
import { HUB_CARD_EXIT_TRANSITION } from '~/core/debates/matchmaking/hub-motion';
import type { ParticipantPosition } from '~/core/debates/participant-positions';
import { DebateRoomProvider } from '~/core/debates/rooms/room-context';
import type { DebateRoomPresence, DebateRoomPresenceState } from '~/core/debates/rooms/room-presence';
import { type FeatureFlagId } from '~/core/state/feature-flags';

import { DebateRematchPageClient, resolveLandingTab } from './rematch-page-client';
import { opponentLeftNoticeAtom } from '~/atoms';

/** Where a scheduled room's Leave goes (GEO-3428). */
const PEOPLE_TAB = '/explore?modal=debates&modalTarget=people';

const { SPACE_1, SPACE_2, CLAIM_SHARED, CLAIM_MORE, CLAIM_SOURCE, CLAIM_FRESH, NAME_PROPERTY } = vi.hoisted(() => ({
  SPACE_1: '019fedae-72b6-7ab2-927a-df044d57c566',
  SPACE_2: '019fedae-72b6-7ab2-927a-df044d57c567',
  // Real ids from the hard-coded ranking table, so the ordering under test is the real one.
  CRYPTO_SPACE: 'c9f267dcb0d270718c2a3c45a64afd32',
  PODCASTS_SPACE: 'b5a31f8182b042437ede0f84ee02f104',
  NAME_PROPERTY: 'a126ca530c8e48d5b88882c734c38935',
  CLAIM_SHARED: '019fedb1-0c41-7f3e-9a11-2c7d5e8b4419',
  CLAIM_MORE: '019fedb2-1d52-7a4f-8b22-3d8e6f9c5520',
  CLAIM_SOURCE: '019fedb3-2e63-7b50-9c33-4e9f7a0d6621',
  // A claim the opponent answers mid-session. Not CLAIM_SOURCE: that is the session's own
  // claim, which the picker excludes.
  CLAIM_FRESH: '019fedb4-3f74-7c61-8d44-5fa08b1e7722',
}));

const mocks = vi.hoisted(() => ({
  /** Bumped to remount the stubbed header's subtree, the way the real one does as voice connects. */
  headerEpoch: 0,
  previousDebateClaimsEnabled: false,
  featureFlagsHydrated: true,
  /** GEO-3527. Agree / disagree counts by claim id, and whether the counts lookup is in flight. */
  responseCounts: new Map<string, { positive: number; negative: number }>(),
  responseCountsLoading: false,
  /** GEO-3223. Whether the viewport is a phone's. */
  isPhone: true,
  sourceDebate: { claim: { claim_entity_id: CLAIM_SOURCE, space_id: SPACE_1 } } as unknown,
  sourceDebateLoading: false,
  /** GEO-2870. geo-chat's extracted-claims payload for the source debate, and whether it is final. */
  extractedClaims: { turns: [], claims: [] } as { turns: unknown[]; claims: unknown[] },
  extractedClaimsFinal: true,
  extractedClaimsLoading: false,
  /** Every debate id the extracted claims were asked for, with whether the lookup was enabled. */
  extractedClaimsAskedFor: [] as Array<{ debateId: string; enabled: boolean }>,
  /** GEO-2862. The viewer's "Not interested" claim ids. */
  notInterestedIds: [] as string[],
  /** GEO-2758. The Related tab's discovery: the topic query and the source claim's hydration. */
  relatedEntities: [] as any[],
  /** GEO-3733. `enabled` as each graph entity query was asked, and the curated lookup's debaters. */
  entityQueryEnabled: [] as Array<boolean | undefined>,
  recommendedAskedFor: [] as string[][],
  /** Every claim card's surface props as drawn, so a case can read a card's attribution. */
  cardSurfaces: [] as Array<{ claimId: string; listId: string; scope?: Record<string, unknown> }>,
  relatedEntitiesLoading: false,
  relatedEntitiesError: null as Error | null,
  relatedWheres: [] as unknown[],
  relatedFirsts: [] as Array<number | undefined>,
  relatedAfters: [] as Array<string | undefined>,
  excludedClaimIds: [CLAIM_SOURCE] as string[],
  relatedDefers: [] as Array<boolean | undefined>,
  relatedPrefetches: [] as Array<boolean | undefined>,
  entityHydrations: [] as Array<{ id: string; spaceId?: string }>,
  singleHydrationErrorFor: null as string | null,
  session: null as DebateRematchSession | null,
  /** The session lookup itself is in flight — everything below it is keyed on what it returns. */
  sessionLoading: false,
  claims: [] as DebateRematchClaim[],
  replace: vi.fn(),
  back: vi.fn(),
  push: vi.fn(),
  mutate: vi.fn(),
  leaveMutate: vi.fn(),
  forgetEndedRematch: vi.fn(),
  acceptMutate: vi.fn(),
  rejectMutate: vi.fn(),
  restoreMutate: vi.fn(),
  /** The last restore's refusal, for the claim it was sent for. */
  restoreError: null as Error | null,
  /** The last rematch request error and its variables. */
  requestError: null as Error | null,
  requestVariables: undefined as { claim_id: string; source_space_id: string } | undefined,
  submitResponse: vi.fn(),
  optimisticResponses: new Map<string, 'positive' | 'negative' | null>(),
  /** Overrides the snapshot status, so the window where it is `indexed` is reachable. */
  responseIndexingStatus: null as 'reconciling' | 'delayed' | 'indexed' | null,
  /** Drives the indexing machine's own "taking longer than it should" signal. */
  responseIndexingDelayed: false,
  openSidePanel: vi.fn(),
  /** Every query the All tab handed the hub's claims lookup, in render order. */
  entityQueries: [] as Array<{ search: string | null; spaceIds?: string[] | null; topicIds?: string[] | null }>,
  /** Every id list the opponent's claims were hydrated with, in render order. */
  entityIdLookups: [] as string[][],
  /** The options each by-id lookup was made with, index for index with `entityIdLookups`. */
  entityIdLookupOptions: [] as Array<{ pollMissingMs?: number } | undefined>,
  /** Every participant whose claims were asked for by person (`votedBy`), in render order. */
  votedByLookups: [] as Array<string | null>,
  /** The `votedBy` read alone is still in flight; `entityHydrationLoading` holds it too. */
  votedByLoading: false,
  /** The `votedBy` read failed outright. */
  votedByError: false,
  /** Claims the `votedBy` answer does not have yet — a response newer than the answer. */
  votedByMissing: [] as string[],
  /** Claims the `votedBy` answer still names after positions stopped — a side since taken back. */
  votedByExtra: [] as string[],
  /** Holds the by-id lookup whose id list contains this claim in flight, leaving the others answering. */
  entityHydrationLoadingFor: null as string | null,
  /** Fails the rematch-claims lookup whose id list contains this claim, leaving the others answering. */
  rematchLookupErrorFor: null as string | null,
  /** The Debate tag's catalog, which is the All tab's corpus. */
  debateTagClaims: [] as Array<{
    claimEntityId: string;
    spaceId: string;
    name: string;
    description: string | null;
    rankingScore: number | null;
  }>,
  featuredClaims: [] as Array<{
    claimEntityId: string;
    spaceId: string;
    name: string;
    description: string | null;
    rankingScore: number | null;
  }>,
  featuredCatalogLoading: false,
  featuredCatalogError: null as Error | null,
  // Independent of the catalog on purpose: the facet is its own query, and the whole hazard is the
  // catalog answering first. A mock that derives one from the other cannot reach it.
  topicFacetSettled: true,
  // Topics the server aggregate knows about from claims on pages this list has not loaded. The
  // facet counts the whole tag while the page is one page of it (GEO-2798), so without a knob for
  // this the mock could only ever offer topics already on screen — and a menu wrongly derived from
  // the loaded rows would look correct.
  facetOnlyTopics: [] as Array<{ id: string; name: string; count: number }>,
  // Spaces the aggregate counts from claims on pages this list has not loaded. The facet covers the
  // whole tag while the page is one page of it (GEO-2798), so without this the mock could only ever
  // offer spaces already on screen — and it is exactly the ones that are not that reach the menu
  // without reaching the space-type lookup.
  facetOnlySpaces: [] as Array<{ id: string; count: number }>,
  /** Fails the entity lookup whose id list contains this claim, leaving the others answering. */
  entityHydrationErrorFor: null as string | null,
  /** The session's saved-claims request — the parent of the saved rows, their ids and the exclusions. */
  savedClaimsLoading: false,
  savedClaimsError: null as Error | null,
  featuredEnabledWith: [] as boolean[],
  /** Which tag each render asked the graph for, in order. */
  taggedClaimsAskedFor: [] as string[],
  /** What each render asked the server to narrow by. */
  taggedFiltersAskedFor: [] as any[],
  taggedHasNextPage: false,
  fetchNextTaggedPage: vi.fn(),
  /** How many claims under the current filters the graph records the viewer answering. */
  graphAnsweredCount: 0,
  entityQueryHasNextPage: false,
  /** The hub's claims query (the All tab) is still in flight. */
  entityQueryLoading: false,
  /** The by-id hydration of the opponent's claims is still in flight. */
  entityHydrationLoading: false,
  fetchNextPage: vi.fn(),
  /** Graph entities available to hydrate by id. */
  entities: [] as Array<Record<string, unknown>>,
  /** The hub's claims rows the All tab lists. */
  matchmakingClaims: [] as MatchmakingClaim[],
  /** Overrides the single-page default when a test needs paging to accumulate. */
  entityQueryPages: null as MatchmakingClaim[][] | null,
  // What `keepPreviousData` would still be holding once the query goes disabled.
  lastEnabledData: undefined as { pages: unknown[] } | undefined,
  spacesPending: false,
  scopeHeldOver: false,
  entityQueryFetchingNextPage: false,
  /** Both participants' graph positions. */
  positions: [] as ParticipantPosition[],
  /** Analytics, so the landing report can be read back (GEO-3148). */
  capture: vi.fn(),
  positionsLoading: false,
  positionsPlaceholder: false,
  positionsError: null as unknown,
  positionsFetching: false,
  positionParticipants: [] as string[][],
  recommendedSections: [] as Array<{ id: string; name: string; claimIds: string[] }>,
  recommendedEntities: [] as Array<Record<string, unknown>>,
  recommendedLoading: false,
  rematchClaimIds: [] as string[][],
  curatedIds: [] as string[],
  savedClaims: null as DebateRematchClaim[] | null,
  browsedLookupLoading: false,
  browsedLookupError: null as Error | null,
  currentUserId: 'user-local' as string | null,
  geoChatAuthenticated: true,
  spaceAllowlist: null as Set<string> | null,
  memberSpaceIds: null as Set<string> | null,
  isSettlingMemberships: false,
  allowlistLoading: false,
  spaceTypes: {} as Record<string, 'DAO' | 'PERSONAL'>,
  publishableSpaceIds: null as Set<string> | null,
  publishableSpacesLoading: false,
  observerTriggers: [] as (() => void)[],
  /** Scrolls everything observed into view — the sentinel among it. */
  scrollSentinelIntoView: () => mocks.observerTriggers.forEach(fire => fire()),
  claimReadinessLoading: false,
  claimReadinessError: false,
  /** Every group list the per-space readiness lookup was asked for, in render order. */
  perSpaceReadinessGroups: [] as Array<Array<{ spaceId: string; claimIds: string[] }>>,
  /** Every space-scope retention the picker asked the gateway for, in render order. */
  gatewaySpaceScopes: [] as Array<{ spaceIds: string[]; enabled: boolean }>,
  markEnteringDebate: vi.fn(),
  claimReadiness: [] as Array<{
    claim_entity_id: string;
    viewer_debate_ready: boolean;
    readiness_disabled_reason: string | null;
  }>,
}));

// `pending-personal-space` reads localStorage at module scope (`atomWithStorage` with
// `getOnInit`), and the storage jsdom hands back here has no `getItem`. The throw happens while
// the module graph is still being built, so it takes this whole file down at collection — every
// test in it, on master and in CI alike. Reached through the claim card.
// The picker opens on the opponent's positions now (GEO-2861), so participant avatars resolve on
// mount rather than only after a tab switch — and that lookup is a real request. Stubbed the same
// way `matchmaking-claim-card` stubs it; this file asserts on claims, not on faces.
vi.mock('~/core/hooks/use-media-query', () => ({
  useMediaQuery: () => mocks.isPhone,
}));

vi.mock('~/core/analytics', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/analytics')>()),
  capture: mocks.capture,
}));

vi.mock('~/core/hooks/use-profiles-by-space-ids', () => ({
  useProfilesBySpaceIds: (spaceIds: string[]) => ({
    profilesBySpaceId: new Map(spaceIds.map(spaceId => [spaceId, { spaceId, name: null, avatarUrl: null }])),
    isLoading: false,
  }),
}));

vi.mock('~/core/state/pending-personal-space', () => ({
  PENDING_PERSONAL_SPACE_PREFIX: 'pending:',
  pendingPersonalSpaceAtom: { toString: () => 'pendingPersonalSpaceAtom' },
  pendingPersonalSpaceId: (topicId: string) => `pending:${topicId}`,
  isPendingPersonalSpaceId: (spaceId: string | null | undefined) =>
    typeof spaceId === 'string' && spaceId.startsWith('pending:'),
  usePendingPersonalSpace: () => ({ isPending: false }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/debate/room-1',
  useRouter: () => ({ replace: mocks.replace, back: mocks.back, push: mocks.push }),
}));

// The pair header has its own colocated suite (rematch-voice.test.tsx); rendering it here would
// drag the LiveKit stack into every page test. Stubbed as a marker rather than as nothing, so the
// tests below can still say where in the page it lands.
vi.mock('./rematch-voice', () => ({
  // Renders its `leaveAction`, which really does live in the header now — stubbing it away would
  // take the Leave button off the page for every test below.
  // `exiting` is surfaced because that flag is where the header's layout stability is decided, and
  // the bug it exists for was in the wiring here rather than inside the header.
  RematchVoiceHeader: ({ leaveAction, exiting }: { leaveAction?: ReactNode; exiting?: boolean }) => (
    <div key={mocks.headerEpoch} data-testid="rematch-pair-header" data-exiting={exiting ? 'true' : undefined}>
      {leaveAction}
    </div>
  ),
}));

vi.mock('~/core/debates/api', async importOriginal => {
  const actual = await importOriginal<typeof import('~/core/debates/api')>();
  return {
    ...actual,
    getCurrentGeoChatUserId: () => mocks.currentUserId,
    resolveCurrentGeoChatUserId: () => Promise.resolve(mocks.currentUserId),
  };
});

// The card reports its own responses, which reaches the personal-space lookup and through it
// Wagmi. This suite is about the picker's claim list and its request flow.
vi.mock('~/core/claims/browse/claim-response-summary', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/claims/browse/claim-response-summary')>()),
  useClaimResponseSummary: () => ({
    positive: 0,
    negative: 0,
    total: 0,
    percent: null,
    meetsFloor: false,
    isControversial: false,
    isLoading: false,
    isViewerResponseLoading: false,
    hasCounts: true,
    viewerDirection: null,
    viewerSpaceId: null,
  }),
}));

// GEO-3527. The lists' counts lookup, answered from the fixture rather than the graph.
vi.mock('~/core/debates/matchmaking/claim-debatability', async importOriginal => {
  const actual = await importOriginal<typeof import('~/core/debates/matchmaking/claim-debatability')>();
  return {
    ...actual,
    useClaimResponseCounts: (claims: Array<{ claimEntityId: string; spaceId: string }>) => ({
      counts: new Map(
        claims.flatMap(claim => {
          const found = mocks.responseCounts.get(claim.claimEntityId);
          return found ? [[actual.claimCountsKey(claim.claimEntityId, claim.spaceId), found] as const] : [];
        })
      ),
      isLoading: mocks.responseCountsLoading,
    }),
  };
});

// The publishing card has its own tests; here it only has to be mounted where the page puts it.
vi.mock('./rematch-publish-card', () => ({
  RematchPublishCard: ({ debate }: { debate: { claim: { claim_entity_id: string } } }) => (
    <div data-testid="rematch-publish-card-stub">{debate.claim.claim_entity_id}</div>
  ),
}));

// The server-first return lives in lobby-return's own tests; here this tab's record decides.
vi.mock('~/core/debates/lobbies/lobby-return', async () => {
  const { consumeDebateReturnDestination, peekDebateReturnDestination } =
    await import('~/core/debates/debate-return-navigation');
  return {
    // No lobby mic carried into these sessions (GEO-3336 has its own tests).
    useCarriedLobbyChoice: () => null,
    useDebateReturnNavigation: () => ({
      consume: consumeDebateReturnDestination,
      returnsToLobby: Boolean(peekDebateReturnDestination()?.startsWith('/debate/')),
    }),
  };
});

vi.mock('~/core/hooks/use-hydrated', () => ({
  useHydrated: () => mocks.featureFlagsHydrated,
}));

vi.mock('~/core/state/feature-flags', async importOriginal => {
  const actual = await importOriginal<typeof import('~/core/state/feature-flags')>();
  return {
    ...actual,
    useFeatureFlag: (id: FeatureFlagId) =>
      id === 'previousDebateClaims'
        ? mocks.featureFlagsHydrated && mocks.previousDebateClaimsEnabled
        : actual.defaultFeatureFlags[id],
  };
});

vi.mock('~/core/debates/hooks', () => ({
  useDebateRematch: () => ({ data: mocks.session, isLoading: mocks.sessionLoading, error: null }),
  useDebateExtractedClaims: (debateId: string, enabled: boolean) => {
    mocks.extractedClaimsAskedFor.push({ debateId, enabled });
    return {
      // Disabled TanStack queries can still return a cached payload.
      data: !mocks.extractedClaimsLoading
        ? { payload: mocks.extractedClaims, final: mocks.extractedClaimsFinal }
        : undefined,
      isLoading: enabled && mocks.extractedClaimsLoading,
      error: null,
    };
  },
  useNotInterestedClaimIds: () => ({ ids: mocks.notInterestedIds, isLoading: false }),
  // Read by the match lookup above; the picker never shows an offer, so this only answers "no".
  useDebateActivity: () => ({ data: null, isLoading: false, error: null }),
  // The session's own saved claims. `savedClaims` lets a test empty this so a claim can only
  // arrive through the id lookup.
  useDebateRematchClaims: () => ({
    // Answerless while loading or failed, as react-query is — the id list below is built from this,
    // and handing back rows in either state hides the window this parent's absence opens.
    data:
      mocks.savedClaimsLoading || mocks.savedClaimsError
        ? undefined
        : { claims: mocks.savedClaims ?? mocks.claims, excluded_claim_ids: mocks.excludedClaimIds },
    isLoading: mocks.savedClaimsLoading,
    error: mocks.savedClaimsError,
  }),
  // Two lookups run: one for the curated ids, one for the browsed ones. `curatedIds` lets a test
  // stall the browsed lookup on its own, which is the whole point of their being separate.
  useDebateRematchClaimsForIds: (_sessionId: string, claimIds: string[]) => rematchClaimsLookup(claimIds),
  // The source debate, and the head of the Related tab's discovery chain. Carries the claim's space
  // as the real payload does: topics are assigned per space, so the space is what the claim is
  // hydrated with.
  //
  // Answerless and idle when disabled, as react-query is: a session with no debate behind it passes
  // `enabled: false` here, and a double that answered anyway would run a whole discovery chain the
  // page never runs — the states that exist because there is nothing to discover would be untestable.
  useDebate: (_debateId: string, enabled: boolean) => ({
    data: enabled ? mocks.sourceDebate : undefined,
    isLoading: enabled && mocks.sourceDebateLoading,
    error: null,
  }),
  useDebateClaimsBySpaces: (groups: Array<{ spaceId: string; claimIds: string[] }>) => {
    mocks.perSpaceReadinessGroups.push(groups);
    return {
      claims: mocks.claimReadiness,
      isLoading: mocks.claimReadinessLoading,
      isError: mocks.claimReadinessError,
    };
  },
  useCreateDebateRematchRequest: () => ({
    ...mutation(),
    error: mocks.requestError,
    variables: mocks.requestVariables,
  }),
  useForgetEndedRematch: () => mocks.forgetEndedRematch,
  useLeaveDebateRematch: () => mutation(mocks.leaveMutate),
  useAcceptDebateRematchRequest: () => mutation(mocks.acceptMutate),
  useRejectDebateRematchRequest: () => mutation(mocks.rejectMutate),
  useRestoreRematchClaim: () => ({
    ...mutation(mocks.restoreMutate),
    error: mocks.restoreError,
    variables: mocks.restoreError ? { sessionId: 'rematch-1', claimId: CLAIM_SHARED } : undefined,
  }),
  // Mirrors the real key factory: `vi.mock` replaces the whole module, so every query key read
  // below this needs one here.
  debateQueryKeys: {
    matchmakingClaimsRoot: (accountKey: string | null) =>
      ['debates', 'account', accountKey, 'matchmaking-claims'] as const,
    matches: (accountKey: string | null) => ['debates', 'account', accountKey, 'matches'] as const,
    rematchRoot: (accountKey: string | null) => ['debates', 'account', accountKey, 'rematch'] as const,
  },
  useGeoChatAuth: () => ({
    ready: true,
    authenticated: mocks.geoChatAuthenticated,
    accountKey: 'account-a',
    getPrivyIdentityToken: vi.fn(),
  }),
}));

function rematchClaimsLookup(claimIds: string[]) {
  mocks.rematchClaimIds.push(claimIds);
  // Nothing asked for is nothing in flight, as it is on the hook this stands in for: no ids means
  // no batches, and `useQueries([])` reports `isLoading: false`. A double that reported a load here
  // let an empty list read as "still settling", which is a state the page cannot actually reach and
  // a caller waiting on it could not be tested honestly.
  if (claimIds.length === 0) {
    return { data: { claims: [], excluded_claim_ids: [] }, isLoading: false, error: null };
  }
  if (mocks.rematchLookupErrorFor && claimIds.includes(mocks.rematchLookupErrorFor)) {
    return {
      data: { claims: [], excluded_claim_ids: [] },
      isLoading: false,
      error: new Error('rematch lookup failed'),
    };
  }
  const isCuratedLookup = mocks.curatedIds.length > 0 && claimIds.every(claimId => mocks.curatedIds.includes(claimId));
  if (mocks.browsedLookupLoading && !isCuratedLookup) {
    return { data: { claims: [], excluded_claim_ids: [] }, isLoading: true, error: null };
  }
  // Settled *and* failed, which is a different answer from still running — react-query drops
  // `isLoading` either way, and the page has to tell them apart.
  if (mocks.browsedLookupError && !isCuratedLookup) {
    return { data: { claims: [], excluded_claim_ids: [] }, isLoading: false, error: mocks.browsedLookupError };
  }
  return {
    data: { claims: mocks.claims, excluded_claim_ids: mocks.excludedClaimIds },
    isLoading: false,
    error: null,
  };
}

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // A store per render, so jotai state does not outlive the test the way the default store does.
  // The stored switches made that visible (GEO-2861): `rematchHideMyPositionsAtom` is an
  // `atomWithStorage`, so a case that pressed it handed the next one a filtered list — and clearing
  // `localStorage` is not enough, because the value the store already read is held in memory.
  const store = createStore();
  const wrap = (node: ReactElement) => (
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
    </Provider>
  );
  const view = rtlRender(wrap(ui));
  // The store is returned so a case can read the atoms the page writes.
  return { ...view, store, rerender: (next: ReactElement) => view.rerender(wrap(next)) };
}

// `debate.claims_changed` is delivered per space; the picker has to hold a scope on every space
// it shows regardless of where readiness comes from. Record what it retains.
vi.mock('~/core/debates/debate-gateway', () => ({
  useDebateGatewaySpaceScopes: (spaceIds: string[], enabled: boolean) => {
    mocks.gatewaySpaceScopes.push({ spaceIds, enabled });
  },
}));

vi.mock('~/core/debates/debate-entry-intent', () => ({
  markEnteringDebate: (debateId: string) => mocks.markEnteringDebate(debateId),
}));

// GEO-2683. Featured stands in for Recommended when no curator page exists, which is what most of
// these suites run under — so without this every case here would reach the graph for the tag.
/**
 * The tag query, which pages and filters on the server now (GEO-2798).
 *
 * The mock does the join the server does: the catalog fixtures say which claims carry the tag and
 * in which space, `mocks.entities` says what each one contains, and this puts them together into
 * the row shape the picker reads. The filters are applied here too, because a mock that ignored
 * them would let the page claim to filter while doing nothing.
 */
function taggedRowsFor(tagId: string) {
  const DEBATE = '55c95b2626f8482cb9739ea99dfde438';
  const catalog = tagId === DEBATE ? mocks.debateTagClaims : mocks.featuredClaims;

  const byClaim = new Map<string, { entity: any; tagSpaceIds: string[]; rankingScore: number | null }>();
  for (const entry of catalog) {
    const existing = byClaim.get(entry.claimEntityId);
    if (existing) {
      existing.tagSpaceIds.push(entry.spaceId);
      continue;
    }
    byClaim.set(entry.claimEntityId, {
      entity: mocks.entities.find(candidate => candidate.id === entry.claimEntityId) ?? {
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
    // A claim carrying a topic the search named answers it too (GEO-3223).
    const viaTopic = (filters.searchTopicIds ?? []).some((topicId: string) =>
      (row.entity.relations ?? []).some((relation: any) => relation.toEntity.id === topicId)
    );
    if (!viaTopic && !words.every((word: string) => name.toLowerCase().includes(word.toLowerCase()))) return false;
    if (
      !filters.topicIds.every((topicId: string) =>
        (row.entity.relations ?? []).some((relation: any) => relation.toEntity.id === topicId)
      )
    ) {
      return false;
    }
    if (spaces && !row.tagSpaceIds.some(spaceId => spaces.some(picked => norm(picked) === norm(spaceId)))) return false;
    // GEO-3775: the agenda-only list, answered by the server.
    if (filters.onlyClaimIds != null && !filters.onlyClaimIds.includes(norm(row.entity.id))) return false;
    return true;
  });
  return kept;
}

vi.mock('~/core/debates/tagged-claims', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/debates/tagged-claims')>()),
  useTaggedClaims: (tagId: string, filters: any, enabled: boolean) => {
    mocks.featuredEnabledWith.push(enabled);
    mocks.taggedClaimsAskedFor.push(tagId);
    mocks.taggedFiltersAskedFor.push(filters);
    // Disabled means no answer, not the last one. react-query would hand back the warm cache the
    // hub left under this key — which is exactly why the hook masks it, so the mock masks it too.
    const claims = enabled && !mocks.featuredCatalogError ? applyServerFilters(taggedRowsFor(tagId), filters) : [];
    return {
      claims,
      // Distinct claims, as the server's `totalCount` is: one per claim however many spaces tag it.
      totalCount: enabled && !filters.search ? claims.length : null,
      isLoading: enabled && mocks.featuredCatalogLoading,
      error: enabled ? mocks.featuredCatalogError : null,
      hasNextPage: enabled && mocks.taggedHasNextPage,
      fetchNextPage: enabled ? mocks.fetchNextTaggedPage : async () => undefined,
      isFetchingNextPage: false,
      refetch: vi.fn(),
    };
  },
  // No answered claims in the graph's record here unless a case says so, so an empty excluded
  // catalogue reads as an empty one.
  useTaggedAnsweredCount: (_tagId: string, filters: any, enabled: boolean) => ({
    answeredCount: enabled && filters.excludeAnsweredBy ? mocks.graphAnsweredCount : null,
    isLoading: false,
  }),
  useTaggedTopicFacet: (tagId: string, filters: any, enabled: boolean) => {
    // Co-occurrence: counted over the claims that already carry every picked topic.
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
      // An unsettled facet has no counts to give — `keepPreviousData` holds the *previous* key's,
      // and on a first fetch of a new key there is no previous. That empty menu arriving beside an
      // answered catalog is the whole hazard, so the mock has to be able to produce it.
      topics: mocks.topicFacetSettled ? [...counts.values(), ...(enabled ? mocks.facetOnlyTopics : [])] : [],
      isLoading: false,
      settled: enabled && !mocks.featuredCatalogError && mocks.topicFacetSettled,
      // The same answer as `settled` here: these doubles have no notion of a text search paging, so
      // the counts they give are always counts of the whole result. The two come apart only while a
      // search has pages left — see the note above the facet hooks.
      complete: enabled && !mocks.featuredCatalogError && mocks.topicFacetSettled,
      error: null,
    };
  },
  useTaggedSpaceFacet: (tagId: string, filters: any, enabled: boolean) => {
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
      spaces: [...counts.values(), ...(enabled ? mocks.facetOnlySpaces : [])],
      isLoading: false,
      settled: enabled && !mocks.featuredCatalogError,
      // The same answer as `settled` here: these doubles have no notion of a text search paging, so
      // the counts they give are always counts of the whole result. The two come apart only while a
      // search has pages left — see the note above the facet hooks.
      complete: enabled && !mocks.featuredCatalogError,
      error: null,
    };
  },
}));

const HYDRATION_ERROR = new Error('hydration exploded');

// The opponent's claims are hydrated from the graph by id, through the picker's narrow projection.
vi.mock('~/core/sync/use-store', () => ({
  // Topics are assigned per space, so the source claim is hydrated with the debate's space. This
  // records what it was asked for; the scoping itself happens in `store.getEntity`, outside the
  // component.
  useQueryEntity: ({ id, spaceId, enabled }: { id: string; spaceId?: string; enabled?: boolean }) => {
    if (enabled !== false && id) mocks.entityHydrations.push({ id, spaceId });
    // Matched canonically, as the store is: a strict compare here would be stricter than the thing
    // this stands in for and would fail a caller that correctly normalized before asking.
    const wanted = id.replace(/-/g, '').toLowerCase();
    const entity =
      enabled === false
        ? null
        : (mocks.entities.find(candidate => (candidate.id as string).replace(/-/g, '').toLowerCase() === wanted) ??
          null);
    // `error` as well, as the hook reports since this review: a failed hydration still answers from
    // the store, so a caller gating on failure cannot infer one from a missing entity.
    const singleFailed =
      mocks.singleHydrationErrorFor !== null &&
      mocks.singleHydrationErrorFor.replace(/-/g, '').toLowerCase() === wanted;
    return {
      entity,
      isLoading: enabled !== false && Boolean(id) && mocks.entityHydrationLoading,
      error: enabled !== false && singleFailed ? HYDRATION_ERROR : null,
    };
  },
  useQueryEntities: ({
    where,
    first,
    after,
    enabled,
    deferUntilFetched,
    prefetchNextPage,
  }: {
    where: unknown;
    first?: number;
    after?: string;
    enabled?: boolean;
    deferUntilFetched?: boolean;
    prefetchNextPage?: boolean;
  }) => {
    mocks.relatedWheres.push(where);
    mocks.entityQueryEnabled.push(enabled);
    mocks.relatedFirsts.push(first);
    mocks.relatedDefers.push(deferUntilFetched);
    mocks.relatedPrefetches.push(prefetchNextPage);
    // A first load has no rows yet -- returning them *and* `isLoading` is a state react-query
    // never produces, and a test written against it passes whatever the picker does with the flag.
    const loading = enabled !== false && mocks.relatedEntitiesLoading;
    // `first` is a real cap, as it is on the query this stands in for. Ignoring it let a fixture
    // hand back more rows than were asked for, which is how a caller that asks for too few still
    // looks like it returned enough.
    //
    // And it pages, as the query does: `relatedEntities` is the whole result set, `after` is an
    // offset into it, and `hasNextPage` says whether anything is left. Without this the double
    // always claimed to be exhausted, so a caller walking past an undrawable window had nowhere to
    // walk to and the walk itself was untestable.
    const from = after === undefined ? 0 : Number(after);
    const page =
      first === undefined ? mocks.relatedEntities.slice(from) : mocks.relatedEntities.slice(from, from + first);
    const reached = from + page.length;
    const hasNextPage = enabled !== false && reached < mocks.relatedEntities.length;
    mocks.relatedAfters.push(after);
    return {
      entities: enabled === false || loading ? [] : page,
      isLoading: loading,
      isPlaceholderData: false,
      endCursor: hasNextPage ? String(reached) : null,
      hasNextPage,
      error: enabled === false ? null : mocks.relatedEntitiesError,
    };
  },
}));

vi.mock('~/core/debates/claim-picker-page', () => ({
  /**
   * The claims one person holds a side on, asked for by person (GEO-2656). The server's answer is
   * the entities the positions fixture says that person answered — which is what `votedBy` reads —
   * less any a test holds back to stand for a response newer than the answer.
   */
  useClaimEntitiesVotedBy: (profileSpaceId: string | null) => {
    mocks.votedByLookups.push(profileSpaceId);
    if (!profileSpaceId) return { entities: undefined, isLoading: false, error: null };
    const loading = mocks.entityHydrationLoading || mocks.votedByLoading;
    const held = new Set(
      mocks.positions.filter(row => row.profileSpaceId === profileSpaceId).map(row => row.claimId as string)
    );
    const answer = mocks.entities.filter(
      entity =>
        (held.has(entity.id as string) || mocks.votedByExtra.includes(entity.id as string)) &&
        !mocks.votedByMissing.includes(entity.id as string)
    );
    // Answerless on a failure, as react-query is on a cold key — same as the by-id lookup below.
    const failed =
      mocks.votedByError ||
      Boolean(mocks.entityHydrationErrorFor && answer.some(entity => entity.id === mocks.entityHydrationErrorFor));
    return {
      entities: loading || failed ? undefined : answer,
      isLoading: loading,
      error: failed ? HYDRATION_ERROR : null,
    };
  },
  useClaimEntitiesByIds: (ids: string[], options?: { pollMissingMs?: number }) => {
    mocks.entityIdLookups.push(ids);
    mocks.entityIdLookupOptions.push(options);
    // Idle on an empty list, for the same reason as `rematchClaimsLookup` above: the real hook
    // batches the ids and `useQueries([])` has nothing to load.
    if (ids.length === 0) return { entities: [], isLoading: false, error: null };
    // Answerless while loading, as react-query is on a cold key. Without that a "loading" lookup
    // still handed back its fixtures, so nothing downstream could tell the two apart — and the
    // states that exist to wait for hydration were untestable.
    // Answerless on a failure too, as react-query is on a cold key: `data` is undefined, so there
    // are no entities *and* an error. Handing back fixtures alongside the error let a caller that
    // ignored the failure still draw every row, so the states that exist to handle one could not
    // fail a test.
    const failed = Boolean(mocks.entityHydrationErrorFor && ids.includes(mocks.entityHydrationErrorFor));
    const loading =
      mocks.entityHydrationLoading ||
      Boolean(mocks.entityHydrationLoadingFor && ids.includes(mocks.entityHydrationLoadingFor));
    return {
      entities: loading || failed ? [] : mocks.entities.filter(entity => ids.includes(entity.id as string)),
      isLoading: loading,
      // Stable identity: a fresh Error each render would be a new value for every memo below it.
      error: failed ? HYDRATION_ERROR : null,
    };
  },
}));

// Both participants' sides, straight from the graph. `positions` is the rows the query returns.
vi.mock('~/core/debates/participant-positions', async importOriginal => {
  const actual = await importOriginal<typeof import('~/core/debates/participant-positions')>();
  return {
    ...actual,
    useParticipantPositions: (participants: Array<{ profile_space_id: string }>) => {
      mocks.positionParticipants.push(participants.map(participant => participant.profile_space_id));
      return {
        byClaim: actual.groupParticipantPositions(mocks.positions),
        isLoading: mocks.positionsLoading,
        isPlaceholderData: mocks.positionsPlaceholder,
        // An answer for this key still on its way — whether that is the previous pair's rows held
        // over, or this pair's cached rows while the mount refetch runs. `isLoading` is false for
        // both, and both can be empty where the answer arriving is not.
        isFetching: mocks.positionsLoading || mocks.positionsPlaceholder || mocks.positionsFetching,
        error: mocks.positionsError,
      };
    },
  };
});

function responseIndexingStatusFor(entityId: string): 'idle' | 'reconciling' | 'delayed' | 'indexed' {
  if (mocks.optimisticResponses.get(entityId) === undefined) return 'idle';
  return mocks.responseIndexingStatus ?? (mocks.responseIndexingDelayed ? 'delayed' : 'reconciling');
}

vi.mock('~/core/hooks/use-entity-vote', () => ({
  // In production `optimisticResponse` is derived from this snapshot, so the two can't disagree
  // about *what* the answer is. They do apply different thresholds to the same status, though:
  // `optimisticResponse` goes undefined outside `reconciling`/`delayed`, while the card treats
  // anything but `idle` as still in flight — so at `indexed` the pill is lit and the gate sees
  // nothing. Mirrored here rather than mocked independently, so that window is reachable without
  // letting a test assert an optimistic side the snapshot denies.
  useEntityResponse: ({ entityId }: { entityId: string }) => ({
    submitResponse: (direction: 'positive' | 'negative' | 'clear') => mocks.submitResponse(entityId, direction),
    optimisticResponse: ['reconciling', 'delayed'].includes(responseIndexingStatusFor(entityId))
      ? mocks.optimisticResponses.get(entityId)
      : undefined,
    isConnected: true,
    personalSpaceId: 'personal-space',
  }),
  useEntityResponseIndexingSnapshot: ({ entityId }: { entityId: string }) => {
    const expectedResponse = mocks.optimisticResponses.get(entityId);
    const status = responseIndexingStatusFor(entityId);
    if (expectedResponse === undefined || status === 'idle') return { status: 'idle', pending: null, runId: null };
    return { status, pending: { entityId, expectedResponse }, runId: `run-${entityId}` };
  },
  useResetEntityResponseIndexingSnapshot: () => vi.fn(),
}));

vi.mock('~/core/debates/matchmaking/hooks', () => ({
  // The shared position control asks whether this claim has a match, to put the opponent's face on
  // the opposing side. The picker hides its own end slot — a rematch request is a different
  // mutation — so there is never an offer here, and these only have to answer "no".
  useMatchmakingMatches: () => ({ data: { matches: [] }, isLoading: false, error: null }),
  useDebateRequests: () => ({ data: { inbound: [], outbound: null }, isLoading: false, error: null }),
  useCreateDebateRequest: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  // The All tab is the hub's Claims query. Its arguments are what the tests below inspect.
  useMatchmakingClaims: (
    query: { search: string | null; spaceIds?: string[] | null; topicIds?: string[] | null },
    enabled: boolean
  ) => {
    // A disabled query is not a silent one: `placeholderData: keepPreviousData` outlives
    // `enabled: false`, so it keeps handing back the last key's pages — facets included. Modelled,
    // because a mock that returns nothing here makes the masking downstream look unnecessary.
    if (!enabled) {
      return {
        data: mocks.lastEnabledData,
        isLoading: false,
        error: null,
        hasNextPage: mocks.entityQueryHasNextPage,
        isFetchingNextPage: false,
        isPlaceholderData: mocks.lastEnabledData !== undefined,
        fetchNextPage: mocks.fetchNextPage,
      };
    }
    // A scope change is a key change like any other, so `keepPreviousData` answers it with the
    // previous scope's pages while the new request is in flight.
    if (mocks.scopeHeldOver) {
      return {
        data: mocks.lastEnabledData,
        isLoading: false,
        error: null,
        hasNextPage: mocks.entityQueryHasNextPage,
        isFetchingNextPage: false,
        isPlaceholderData: true,
        fetchNextPage: mocks.fetchNextPage,
      };
    }
    mocks.entityQueries.push(query);
    // `space_id` and `topic_id` both filter server-side as of GEO-2659, and every page carries
    // facets computed over the whole candidate set rather than the page being returned.
    const corpus = mocks.entityQueryPages ?? [mocks.matchmakingClaims];
    // Both sides normalized, as geo-chat does: the scope carries dash-less ids while the fixtures
    // carry the dashed spelling, so comparing them raw would filter everything out.
    const norm = (id: string) => id.replace(/-/g, '').toLowerCase();
    const inSpaceFilter = (spaceId: string) =>
      !query.spaceIds?.length || query.spaceIds.some(id => norm(id) === norm(spaceId));
    // AND since GEO-2696: every selected topic has to be on the claim, not just one of them.
    const inTopicFilter = (topics: { id: string }[]) =>
      !query.topicIds?.length || query.topicIds.every(id => topics.some(topic => topic.id === id));
    const inSpace = corpus.flat().filter(entry => inSpaceFilter(entry.claim.space_id));
    // Co-occurrence: over the claims already carrying every selected topic, so the menu offers
    // what appears alongside the selection and the selection itself.
    // Counted, not just listed: a facet count is how many surviving claims carry the topic, so a
    // selected one comes back at the current result size. Collapsing them all to 1 would let a
    // count-display or count-ordering regression pass against an impossible response.
    const topicCounts = new Map<string, { id: string; name: string | null; count: number }>();
    for (const entry of inSpace.filter(entry => inTopicFilter(entry.topics))) {
      for (const topic of entry.topics) {
        const seen = topicCounts.get(topic.id);
        if (seen) seen.count += 1;
        else topicCounts.set(topic.id, { id: topic.id, name: topic.name, count: 1 });
      }
    }
    const topicFacets = [...topicCounts.values()];
    // Narrowed by the topic filter and never by its own dimension — picking a space must not
    // collapse the menu it came from, while picking a topic must narrow it. Built from the whole
    // corpus, this returned a response the server can't produce, so a multi-topic test would have
    // been checking the space menu against an impossible facet.
    const spaceIds = [
      ...new Set(
        corpus
          .flat()
          .filter(entry => inTopicFilter(entry.topics))
          .map(entry => entry.claim.space_id)
      ),
    ];
    // Spaces narrowed by the topic selection and never by their own — picking a space must not
    // collapse the menu it came from. Topics are co-occurrence, built above.
    const facets = {
      space_ids: spaceIds,
      topics: topicFacets.map(topic => ({ id: topic.id, name: topic.name })),
      space_facets: spaceIds.map(id => ({
        id,
        name: null,
        count: corpus.flat().filter(entry => entry.claim.space_id === id && inTopicFilter(entry.topics)).length,
      })),
      topic_facets: topicFacets,
    };
    const data = {
      pages: corpus.map(page => ({
        // Rows come back with `topics: []`, which is what the real endpoint sends:
        // `matchmaking_claims_for_user` leaves the field empty and answers about topics in the
        // facet instead. The fixture used to hand its own topics back on every row, which is more
        // than geo-chat gives — and that generosity is why nothing caught GEO-2714, where the
        // client re-tested server rows against topics it could not possibly know.
        claims: page
          .filter(entry => inSpaceFilter(entry.claim.space_id))
          .filter(entry => inTopicFilter(entry.topics))
          .map(entry => ({ ...entry, topics: [] })),
        next_cursor: null,
        facets,
      })),
    };
    mocks.lastEnabledData = data;
    return {
      data,
      isLoading: mocks.entityQueryLoading,
      error: null,
      hasNextPage: mocks.entityQueryHasNextPage,
      isFetchingNextPage: mocks.entityQueryFetchingNextPage,
      fetchNextPage: mocks.fetchNextPage,
    };
  },
}));

/**
 * GEO-3489. Today's claims: the agendas, geo-chat's counts and the debaters' memberships. No space
 * has an agenda unless a case lists one, so every other suite here runs without the tab.
 */
const todays = vi.hoisted(() => ({
  agendas: { spaces: [], earlier: [], newestDay: null } as {
    spaces: Array<{
      spaceId: string;
      listedOn: string;
      sections: Array<{
        id: string;
        agendaId: string;
        spaceId: string;
        name: string;
        claimIds: string[];
        listedOn: string;
        listedAt: string;
      }>;
    }>;
    earlier: Array<{ claimId: string; spaceId: string; agendaId: string; listedOn: string; listedAt: string }>;
    newestDay: string | null;
  },
  entities: [] as any[],
  loading: false,
  error: null as Error | null,
  /** Debates since listing per claim id, or null for a geo-chat that cannot say. */
  counts: null as Map<string, number> | null,
  countsAsked: [] as Array<Array<{ claimId: string; since: string }>>,
  /** How many of the two debaters are members of each space, by bare lowercase id. */
  members: {} as Record<string, number>,
  refetch: (() => {}) as () => void,
}));

/** Each claim's newest listing, as `buildDebateAgendas` reports it: today's sections, then the week's. */
function listedAtByClaim(agendas: typeof todays.agendas) {
  const byClaim = new Map<string, string>();
  for (const space of agendas.spaces)
    for (const section of space.sections)
      for (const claimId of section.claimIds) if (!byClaim.has(claimId)) byClaim.set(claimId, section.listedAt);
  for (const listing of agendas.earlier)
    if (!byClaim.has(listing.claimId)) byClaim.set(listing.claimId, listing.listedAt);
  return byClaim;
}

// The real surface, with each card's attribution recorded on the way through (GEO-3733).
vi.mock('~/core/debates/debate-claim-card-surface', async importOriginal => {
  const actual = await importOriginal<typeof import('~/core/debates/debate-claim-card-surface')>();
  return {
    ...actual,
    DebateClaimCardSurface: (props: Parameters<typeof actual.DebateClaimCardSurface>[0]) => {
      mocks.cardSurfaces.push({ claimId: props.claimId, listId: props.listId, scope: props.scope });
      return actual.DebateClaimCardSurface(props);
    },
  };
});

/**
 * GEO-3733. Whether the picker is agenda-only. Off for every suite written before it, which cover the
 * hidden tabs and the unfiltered lists that the switch keeps in the code; the GEO-3733 suite turns it on.
 */
const pickerMode = vi.hoisted(() => ({ agendaOnly: false }));
vi.mock('~/core/debates/todays-claims/agenda-only-picker', () => ({
  get AGENDA_ONLY_PICKER() {
    return pickerMode.agendaOnly;
  },
}));

// The builder has its own tests; this keeps its contract: `keepSpace` decides first which spaces count.
vi.mock('~/core/debates/todays-claims/debate-agendas', async importOriginal => {
  const { NO_AGENDAS } = await importOriginal<typeof import('~/core/debates/todays-claims/debate-agendas')>();
  const agendasIn = (keepSpace: (spaceId: string) => boolean) => {
    const kept = {
      ...todays.agendas,
      spaces: todays.agendas.spaces.filter(space => keepSpace(space.spaceId)),
      earlier: todays.agendas.earlier.filter(listing => keepSpace(listing.spaceId)),
    };
    return { ...kept, listedAtByClaim: listedAtByClaim(kept) };
  };
  return {
    NO_AGENDAS,
    useDebateAgendas: () => ({
      agendasIn,
      spaceIds: [...todays.agendas.spaces.map(space => space.spaceId), ...todays.agendas.earlier.map(l => l.spaceId)],
      // Normalised, as the real hook hands them out.
      claimIds: [...listedAtByClaim(todays.agendas).keys()].map(id => id.replace(/-/g, '').toLowerCase()),
      claimEntities: todays.entities,
      isLoading: todays.loading,
      error: todays.error,
    }),
  };
});

/**
 * GEO-3775. The agenda filter from the same agendas: the claims they list, held while they load and
 * an error when they fail with none. Only on when the picker is agenda-only, as the page asks.
 */
vi.mock('~/core/debates/todays-claims/agenda-claim-filter', async importOriginal => {
  const { INACTIVE_AGENDA_FILTER, useWithAdmittedClaims } =
    await importOriginal<typeof import('~/core/debates/todays-claims/agenda-claim-filter')>();
  return {
    INACTIVE_AGENDA_FILTER,
    // The real combinator (GEO-3995): the lobby's highlights admitted over this filter.
    useWithAdmittedClaims,
    useAgendaClaimFilter: (enabled: boolean) => {
      if (!enabled) return INACTIVE_AGENDA_FILTER;
      const listed = [...listedAtByClaim(todays.agendas).keys()].map(id => id.replace(/-/g, '').toLowerCase());
      const ids = todays.loading || listed.length === 0 ? [] : [...new Set(listed)].sort();
      const failed = !todays.loading && ids.length === 0 && todays.error !== null;
      return {
        active: true,
        ids,
        spaceIds: [],
        key: ids.join(','),
        has: (claimId: string) => ids.includes(claimId.replace(/-/g, '').toLowerCase()),
        pending: todays.loading,
        error: failed ? todays.error : null,
        refetch: todays.refetch,
        scopeFor: () => undefined,
      };
    },
  };
});

/**
 * GEO-3995. The lobby's public guest view, as the picker reads it: answerless and idle when
 * disabled, as react-query is. `view` is the whole guest view; `asked` records each call's options.
 */
const lobbyGuest = vi.hoisted(() => ({
  view: undefined as unknown,
  loading: false,
  /** Answerless and failed, as react-query is on a first read that failed (`retry: false`). */
  error: null as Error | null,
  asked: [] as Array<{ lobbyId: string; enabled: boolean; poll: unknown }>,
}));
vi.mock('~/core/debates/lobbies/lobby-guest-hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/debates/lobbies/lobby-guest-hooks')>()),
  useDebateLobbyGuestView: (
    lobbyId: string,
    { enabled, poll, select }: { enabled: boolean; poll?: unknown; select?: (view: unknown) => unknown }
  ) => {
    lobbyGuest.asked.push({ lobbyId, enabled, poll });
    const on = enabled && Boolean(lobbyId);
    const failed = on && !lobbyGuest.loading && lobbyGuest.error !== null;
    const view = on && !lobbyGuest.loading && !failed ? lobbyGuest.view : undefined;
    return {
      data: view === undefined ? undefined : select ? select(view) : view,
      isLoading: on && lobbyGuest.loading,
      error: failed ? lobbyGuest.error : null,
    };
  },
}));

vi.mock('~/core/debates/todays-claims/claim-debate-counts', () => ({
  useClaimDebateCounts: (asks: Array<{ claimId: string; since: string }>, enabled: boolean) => {
    if (enabled) todays.countsAsked.push(asks);
    return { byClaimId: enabled ? todays.counts : null, isLoading: false, error: null };
  },
}));

vi.mock('~/core/debates/todays-claims/use-debaters-space-membership', () => ({
  // Like the real lookup: with no debaters to ask about yet it is disabled, settled, and counts nobody.
  useDebatersSpaceMembership: (_spaceIds: string[], debaterSpaceIds: string[]) => ({
    debatersIn: (spaceId: string) =>
      debaterSpaceIds.length === 0 ? 0 : (todays.members[spaceId.replace(/-/g, '').toLowerCase()] ?? 0),
    isLoading: false,
  }),
}));

// The curated lookup has its own tests; these cover the picker around it.
vi.mock('~/core/debates/recommended-claims', () => ({
  useRecommendedClaimSections: (participantSpaceIds: string[]) => {
    mocks.recommendedAskedFor.push(participantSpaceIds);
    return {
      sections: mocks.recommendedSections,
      claimEntities: mocks.recommendedEntities,
      isLoading: mocks.recommendedLoading,
    };
  },
}));

// The acceptor's editor spaces. Null is "unknown", which does not filter — so every case that
// isn't about this gate behaves as before.
vi.mock('~/core/debates/use-debate-publishable-spaces', async importOriginal => {
  const actual = await importOriginal<typeof import('~/core/debates/use-debate-publishable-spaces')>();
  return {
    ...actual,
    useDebatePublishableSpaces: () => ({
      publishableSpaceIds: mocks.publishableSpaceIds,
      isLoading: mocks.publishableSpacesLoading,
    }),
  };
});

// Null is "the allowlist hasn't resolved", which every case that isn't about it runs under.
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

vi.mock('~/core/hooks/use-entity-side-panel', () => ({
  useEntitySidePanel: () => ({ openSidePanel: mocks.openSidePanel, sidePanelTarget: null, closeSidePanel: vi.fn() }),
}));

// useSpaceLabels reads the browse sidebar's cache before falling back to the mock below. These
// suites render without a QueryClientProvider, so the read is stubbed as "nothing cached yet".
vi.mock('~/core/browse/use-browse-sidebar-cache', () => ({
  useBrowseSidebarQuerySource: () => ({
    personalSpaceId: null,
    walletAddress: undefined,
    keyInput: null,
    isLoading: false,
  }),
  useCachedBrowseSidebarData: () => null,
}));

// `type` is load-bearing, not decoration: the picker refuses to offer a claim whose home space is
// personal, because a debate there could never be published. `mocks.spaceTypes` overrides it per
// space; anything unlisted is a DAO space, which is what the rest of these suites assume.
vi.mock('~/core/hooks/use-spaces-by-ids', () => ({
  useSpacesByIds: (spaceIds: string[] = []) => ({
    spaces: [],
    spacesById: new Map(
      [
        // Anything the picker asked about resolves, so the type lookup can answer for it. The two
        // named spaces come last so their real labels win over the generic fallback.
        ...spaceIds.map(id => [id, `Space ${id.slice(0, 8)}`] as const),
        [SPACE_1, 'Crypto'] as const,
        [SPACE_2, 'Governance space'] as const,
      ].map(([id, name]) => [id, { type: mocks.spaceTypes[id] ?? 'DAO', entity: { name, image: null } }])
    ),
    // Loading while any requested id is unresolved; the map holds only the ids already answered,
    // which is why the picker has to wait it out.
    isLoading: mocks.spacesPending,
  }),
}));

function mutation(mutate = mocks.mutate) {
  return { mutate, mutateAsync: mutate, isPending: false, error: null };
}

beforeEach(() => {
  mocks.previousDebateClaimsEnabled = false;
  mocks.featureFlagsHydrated = true;
  mocks.isPhone = true;
  mocks.responseCounts.clear();
  mocks.responseCountsLoading = false;
  mocks.capture.mockClear();
  mocks.sourceDebate = { claim: { claim_entity_id: CLAIM_SOURCE, space_id: SPACE_1 } };
  mocks.sourceDebateLoading = false;
  mocks.extractedClaims = { turns: [], claims: [] };
  mocks.extractedClaimsFinal = true;
  mocks.extractedClaimsLoading = false;
  mocks.extractedClaimsAskedFor.length = 0;
  mocks.notInterestedIds = [];
  mocks.relatedEntities = [];
  mocks.relatedEntitiesLoading = false;
  mocks.relatedEntitiesError = null;
  mocks.relatedWheres.length = 0;
  mocks.relatedFirsts.length = 0;
  mocks.relatedAfters.length = 0;
  mocks.excludedClaimIds = [CLAIM_SOURCE];
  mocks.relatedDefers.length = 0;
  mocks.relatedPrefetches.length = 0;
  mocks.entityHydrations.length = 0;
  mocks.singleHydrationErrorFor = null;
  localStorage.clear();
  // The standing preferences off, so every list below is the whole of what its fixture put in it.
  //
  // They ship *on* (GEO-2863), and the cases that are about the defaults set them back. Every other
  // case here is about something else — search, topics, sections, allowed spaces — and one that has
  // to reason about which of its own rows a default removed is a case about two things.
  localStorage.setItem('rematchMatchesOnly', 'false');
  localStorage.setItem('rematchHideMyPositions', 'false');
  localStorage.setItem('rematchHideAgreed', 'false');

  clearDebateReturnDestination();
  mocks.replace.mockReset();
  mocks.back.mockReset();
  mocks.push.mockReset();
  mocks.mutate.mockReset();
  mocks.leaveMutate.mockReset();
  mocks.forgetEndedRematch.mockReset();
  mocks.acceptMutate.mockReset();
  mocks.rejectMutate.mockReset();
  mocks.requestError = null;
  mocks.restoreError = null;
  mocks.requestVariables = undefined;
  mocks.submitResponse.mockReset();
  mocks.optimisticResponses.clear();
  mocks.responseIndexingDelayed = false;
  mocks.claimReadiness = [];
  mocks.claimReadinessLoading = false;
  mocks.claimReadinessError = false;
  mocks.openSidePanel.mockReset();
  mocks.entityQueries.length = 0;
  mocks.entityIdLookups.length = 0;
  mocks.entityIdLookupOptions.length = 0;
  mocks.votedByLookups.length = 0;
  mocks.votedByLoading = false;
  mocks.votedByError = false;
  mocks.votedByMissing = [];
  mocks.votedByExtra = [];
  mocks.entityHydrationLoadingFor = null;
  mocks.rematchLookupErrorFor = null;
  mocks.featuredClaims = [];
  mocks.featuredCatalogLoading = false;
  mocks.featuredCatalogError = null;
  mocks.topicFacetSettled = true;
  mocks.facetOnlyTopics = [];
  mocks.facetOnlySpaces = [];
  mocks.taggedFiltersAskedFor = [];
  mocks.taggedHasNextPage = false;
  mocks.graphAnsweredCount = 0;
  mocks.fetchNextTaggedPage = vi.fn();
  mocks.entityHydrationErrorFor = null;
  mocks.savedClaimsLoading = false;
  mocks.savedClaimsError = null;
  mocks.featuredEnabledWith = [];
  mocks.taggedClaimsAskedFor = [];
  mocks.entityQueryHasNextPage = false;
  mocks.lastEnabledData = undefined;
  mocks.spacesPending = false;
  mocks.scopeHeldOver = false;
  mocks.entityQueryLoading = false;
  mocks.entityHydrationLoading = false;
  mocks.fetchNextPage.mockReset();
  mocks.entities = [sharedEntity(), publishedEntity()];
  // The All tab's corpus. It used to be `matchmakingClaims` — geo-chat's paged rows — and is now
  // the Debate tag paired with the entities above, which is what the list is built from.
  //
  // Both claims are tagged, where the second used to arrive through the merge instead (GEO-2798):
  // the session's own rows are not folded into this list any more, so a claim the pair answered is
  // here because a curator tagged it, or it is on the opponent's tab.
  mocks.debateTagClaims = [debateTag(), debateTag(CLAIM_SHARED, 'A claim both participants chose', SPACE_1, 2)];
  mocks.matchmakingClaims = [matchmakingClaim()];
  mocks.entityQueryPages = null;
  mocks.entityQueryFetchingNextPage = false;
  mocks.positions = [
    position('profile-local', CLAIM_SHARED, SPACE_1, true),
    position('profile-remote', CLAIM_SHARED, SPACE_1, false),
  ];
  mocks.positionsLoading = false;
  mocks.positionsPlaceholder = false;
  mocks.positionsError = null;
  mocks.positionsFetching = false;
  mocks.positionParticipants.length = 0;
  mocks.recommendedSections = [];
  mocks.recommendedEntities = [];
  mocks.recommendedLoading = false;
  mocks.rematchClaimIds.length = 0;
  mocks.curatedIds = [];
  mocks.savedClaims = null;
  mocks.browsedLookupLoading = false;
  mocks.browsedLookupError = null;
  mocks.currentUserId = 'user-local';
  mocks.geoChatAuthenticated = true;
  mocks.responseIndexingStatus = null;
  mocks.spaceAllowlist = null;
  mocks.memberSpaceIds = null;
  mocks.isSettlingMemberships = false;
  mocks.allowlistLoading = false;
  mocks.spaceTypes = {};
  mocks.publishableSpaceIds = null;
  mocks.publishableSpacesLoading = false;
  // jsdom has no IntersectionObserver, which the infinite-scroll sentinel builds. This one records
  // every callback so a test can say the sentinel scrolled into view.
  //
  // Every one of them, not just the last: each claim card now observes itself too, to hold its
  // response reads until it is near the viewport. Keeping a single callback would hand back the
  // last card's, and the sentinel — the only thing these tests scroll — would never fire.
  mocks.observerTriggers = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly callback: IntersectionObserverCallback) {}
      observe(element: Element) {
        mocks.observerTriggers.push(() =>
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
  // The hub's filter menus measure their dropdown.
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  mocks.session = session();
  mocks.sessionLoading = false;
  mocks.claims = [sharedClaim()];
  mocks.perSpaceReadinessGroups = [];
  mocks.gatewaySpaceScopes = [];
  mocks.markEnteringDebate.mockReset();
  document.body.style.overflow = '';
  document.documentElement.style.overflow = '';
});

afterEach(() => {
  clearDebateReturnDestination();
  vi.restoreAllMocks();
  cleanup();
});

describe('DebateRematchPageClient', () => {
  it('keeps the videos outside the sticky filters and scrolls without switching header layouts', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    const participants = screen.getByRole('region', { name: 'Participants' });
    const filters = screen.getByRole('group', { name: 'Claim picker filters' });
    const scroller = document.querySelector('[data-rematch-scroll]')!;
    const participantContent = participants.innerHTML;
    expect(filters).toHaveClass('sticky');
    expect(filters).not.toContainElement(participants);
    expect(filters).toContainElement(screen.getByRole('textbox', { name: 'Search claims and topics' }));
    scroller.scrollTop = 160;
    fireEvent.scroll(scroller);
    expect(participants.innerHTML).toBe(participantContent);
    expect(scroller.scrollTop).toBe(160);
    expect(screen.queryByRole('button', { name: 'Show full participant videos' })).toBeNull();
  });

  it('does not leave a browsing rematch during the Strict Mode effect rehearsal', async () => {
    render(
      <StrictMode>
        <DebateRematchPageClient sessionId="rematch-1" />
      </StrictMode>
    );
    await showMatches();

    expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
    await new Promise(resolve => window.setTimeout(resolve, 0));
    expect(mocks.leaveMutate).not.toHaveBeenCalled();
  });

  it('does not end a browsing rematch when the page unmounts', async () => {
    const { unmount } = render(<DebateRematchPageClient sessionId="rematch-1" />);

    unmount();
    await new Promise(resolve => window.setTimeout(resolve, 0));

    expect(mocks.leaveMutate).not.toHaveBeenCalled();
  });

  it('ends a browsing rematch only through the explicit leave action', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));

    expect(mocks.leaveMutate).toHaveBeenCalledOnce();
  });

  it('carries the finished debate’s publishing card under the pair', () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByTestId('rematch-publish-card-stub').textContent).toBe(CLAIM_SOURCE);
  });

  it('draws no publishing card for a profile challenge, which has no debate behind it', () => {
    mocks.session = session({ source_debate_id: null });
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.queryByTestId('rematch-publish-card-stub')).toBeNull();
  });

  it('returns a profile challenge to the page before the debate flow after leaving', async () => {
    vi.spyOn(window.history, 'length', 'get').mockReturnValue(2);
    const endedSession = session({ source_debate_id: null, status: 'ended' });
    mocks.session = session({ source_debate_id: null });
    mocks.leaveMutate.mockImplementation(
      (_input: undefined, options: { onSuccess?: (ended: DebateRematchSession) => void }) => {
        options.onSuccess?.(endedSession);
      }
    );

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));

    expect(mocks.back).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalledWith(`/space/${SPACE_1}/debates`);
  });

  // GEO-3342. The other person left: the session arrives ended with no click from this viewer. It is
  // dropped from activity before the way out, or the coordinator routes the viewer straight back in.
  it('forgets the session before going out when the other person leaves', async () => {
    vi.spyOn(window.history, 'length', 'get').mockReturnValue(2);
    const ended = session({ source_debate_id: null, status: 'ended' });
    mocks.session = ended;
    mocks.back.mockImplementation(() => expect(mocks.forgetEndedRematch).toHaveBeenCalledWith(ended));

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() => expect(mocks.back).toHaveBeenCalledOnce());
    expect(mocks.forgetEndedRematch).toHaveBeenCalledTimes(1);
  });

  it('preserves the debates-page exit for rematches started from a prior debate', async () => {
    const endedSession = session({ status: 'ended' });
    mocks.leaveMutate.mockImplementation(
      (_input: undefined, options: { onSuccess?: (ended: DebateRematchSession) => void }) => {
        options.onSuccess?.(endedSession);
      }
    );

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));

    expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE_1}/debates`);
    expect(mocks.back).not.toHaveBeenCalled();
  });

  it.each([
    ['Leave', '/space/my-space?tab=activity#latest'],
    ['Back to lobby', '/debate/lobby-1'],
  ])('labels the picker exit %s and returns to %s', async (label, destination) => {
    if (label === 'Back to lobby') rememberLobbyReturnDestination('lobby-1');
    else rememberDebateReturnDestination(destination);
    const endedSession = session({ status: 'ended' });
    mocks.leaveMutate.mockImplementation(
      (_input: undefined, options: { onSuccess?: (ended: DebateRematchSession) => void }) => {
        options.onSuccess?.(endedSession);
      }
    );

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    fireEvent.click(screen.getByRole('button', { name: label }));

    expect(mocks.replace).toHaveBeenCalledWith(destination);
    expect(mocks.back).not.toHaveBeenCalled();
  });

  it.each([['ended'], ['expired']] as const)(
    'boots out of an %s rematch when the opponent left, for the coordinator to announce',
    async status => {
      // The leave marker is module-scoped and survives earlier "Leave debate" cases in this file.
      unmarkLocalRematchLeave('rematch-1');
      const view = render(<DebateRematchPageClient sessionId="rematch-1" />);

      mocks.session = session({ status });
      view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE_1}/debates`));
      expect(screen.queryByRole('dialog', { name: 'Opponent left' })).not.toBeInTheDocument();
      // The notice is raised for `DebateCoordinator` to show on the debates page.
      expect(view.store.get(opponentLeftNoticeAtom)).toBe(true);
    }
  );

  it('announces a session that expired before its browsing deadline, which is someone going offline', async () => {
    unmarkLocalRematchLeave('rematch-1');
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);

    mocks.session = session({
      status: 'expired',
      browsing_expires_at: '2026-09-24T18:00:00Z',
      updated_at: '2026-09-24T17:20:00Z',
    });
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE_1}/debates`));
    expect(view.store.get(opponentLeftNoticeAtom)).toBe(true);
  });

  // geo-chat's overrun sweep ends a session only once `browsing_expires_at` has passed.
  it('boots out of a rematch whose browsing window ran out without announcing', async () => {
    unmarkLocalRematchLeave('rematch-1');
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);

    mocks.session = session({
      status: 'expired',
      browsing_expires_at: '2026-09-24T18:00:00Z',
      updated_at: '2026-09-24T18:00:04.123456Z',
    });
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE_1}/debates`));
    expect(view.store.get(opponentLeftNoticeAtom)).toBe(false);
  });

  it.each([['ended'], ['expired']] as const)(
    'boots out of a picker that loads onto an %s rematch without announcing',
    async status => {
      unmarkLocalRematchLeave('rematch-1');
      mocks.session = session({ status });

      const { store } = render(<DebateRematchPageClient sessionId="rematch-1" />);

      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE_1}/debates`));
      expect(store.get(opponentLeftNoticeAtom)).toBe(false);
    }
  );

  it.each([['on the same page'], ['after Back remounts the page']] as const)(
    'does not announce the viewer their own Leave %s',
    async when => {
      unmarkLocalRematchLeave('rematch-1');
      const first = render(<DebateRematchPageClient sessionId="rematch-1" />);
      fireEvent.click(screen.getByRole('button', { name: 'Leave' }));

      mocks.session = session({ status: 'ended' });
      let { store } = first;
      if (when === 'on the same page') {
        first.rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      } else {
        first.unmount();
        ({ store } = render(<DebateRematchPageClient sessionId="rematch-1" />));
      }

      await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
      expect(store.get(opponentLeftNoticeAtom)).toBe(false);
    }
  );

  // The pin this used to assert is gone (GEO-2647); what matters is that both claims are listed
  // and a shared preference is still the one you can act on.
  it("lists the session's own claims alongside published ones and enables opposing requests", async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Request debate' })[0]).toBeEnabled());
  });

  it('renders active response buttons without faces and shows the opponent’s position beneath their side', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();

    const sharedClaimCard = screen.getByText('A claim both participants chose').closest('article');
    expect(sharedClaimCard).not.toBeNull();
    expect(within(sharedClaimCard!).getByRole('button', { name: /^Agree/ })).toBeEnabled();
    expect(within(sharedClaimCard!).getByRole('button', { name: /^Disagree/ })).toBeEnabled();
    expect(
      within(sharedClaimCard!)
        .getByRole('button', { name: /^Agree/ })
        .querySelector('img, svg')
    ).not.toBeNull();
    expect(
      within(sharedClaimCard!)
        .getByRole('button', { name: /^Disagree/ })
        .querySelector('img, svg')
    ).not.toBeNull();
    for (const button of within(sharedClaimCard!).getAllByRole('button', { name: /^(Agree|Disagree)/ })) {
      expect(button.querySelector('img, [aria-hidden="true"]')).toBeNull();
    }
    const tag = within(sharedClaimCard!).getByText('disagrees').closest('p')!;
    expect(tag).toHaveTextContent('Salina disagrees');
    expect(tag.parentElement).toContainElement(within(sharedClaimCard!).getByRole('button', { name: /^Disagree/ }));
    expect(within(sharedClaimCard!).getByRole('button', { name: /^Agree/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows the opponent’s agreement under Agree independently of the viewer’s side', async () => {
    mocks.positions = [
      position('profile-local', CLAIM_SHARED, SPACE_1, false),
      position('profile-remote', CLAIM_SHARED, SPACE_1, true),
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();

    const card = screen.getByText('A claim both participants chose').closest('article')!;
    const tag = within(card).getByText('agrees').closest('p')!;
    expect(tag).toHaveTextContent('Salina agrees');
    expect(tag.parentElement).toContainElement(within(card).getByRole('button', { name: /^Agree/ }));
    expect(within(card).queryByText('disagrees')).toBeNull();
  });

  it('leaves the opponent’s position blank when unanswered and keeps the viewer’s selected side', async () => {
    mocks.positions = [position('profile-local', CLAIM_SHARED, SPACE_1, true)];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    const card = screen.getByText('A claim both participants chose').closest('article')!;
    expect(within(card).queryByText(/has no position/)).toBeNull();
    expect(within(card).queryByText('agrees')).toBeNull();
    expect(within(card).queryByText('disagrees')).toBeNull();
    expect(within(card).getByRole('button', { name: /^Agree/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it.each([true, null])(
    'shows the latest opponent position (%s) while the claim list holds its previous rows',
    async latestPosition => {
      mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
      const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();
      const card = screen.getByText('A claim both participants chose').closest('article')!;
      expect(within(card).getByText('disagrees')).toBeInTheDocument();

      // They change this answer and take a side on another claim. The position lookup has settled,
      // but hydrating the new claim keeps the last settled list on screen.
      mocks.positions = [
        position('profile-local', CLAIM_SHARED, SPACE_1, true),
        ...(latestPosition === null
          ? []
          : [position('profile-remote', CLAIM_SHARED.replace(/-/g, ''), SPACE_1, latestPosition)]),
        position('profile-remote', CLAIM_FRESH, SPACE_1, false),
      ];
      mocks.browsedLookupLoading = true;
      view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

      expect(screen.getByText('A claim both participants chose').closest('article')).toBe(card);
      if (latestPosition === null) {
        expect(within(card).queryByText('agrees')).toBeNull();
        expect(within(card).queryByText(/has no position/)).toBeNull();
      } else {
        expect(within(card).getByText('agrees')).toBeInTheDocument();
      }
      expect(within(card).queryByText('disagrees')).toBeNull();
      expect(within(card).queryByRole('button', { name: 'Request debate' })).toBeNull();
    }
  );

  it.each(['loading', 'placeholder', 'error'] as const)(
    'does not show an opponent position when the lookup is %s',
    async state => {
      mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
      mocks.positionsLoading = state === 'loading';
      mocks.positionsPlaceholder = state === 'placeholder';
      mocks.positionsError = state === 'error' ? new Error('Position lookup failed') : null;
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showAllClaims();

      expect(screen.getByText('A newly published claim')).toBeInTheDocument();
      expect(screen.queryByText('disagrees')).toBeNull();
    }
  );

  it('changes responses through the semantic buttons without rendering a second response area', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: true, position_label: 'Agree' },
          { user_id: 'user-remote', position: true, position_label: 'Agree' },
        ],
      },
    ];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    const sharedClaimCard = screen.getByText('A claim both participants chose').closest('article');
    expect(sharedClaimCard).not.toBeNull();
    fireEvent.click(within(sharedClaimCard!).getByRole('button', { name: /^Disagree/ }));
    expect(mocks.submitResponse).toHaveBeenCalledWith(CLAIM_SHARED, 'negative');
    expect(screen.queryByText('You both have the same response. Change yours to request this debate.')).toBeNull();
    const syntheticClaimCard = screen.getByText('A newly published claim').closest('article');
    expect(syntheticClaimCard).not.toBeNull();
    expect(within(syntheticClaimCard!).queryByText('Respond before requesting')).toBeNull();
    expect(within(syntheticClaimCard!).getByRole('button', { name: /^Agree/ })).toBeEnabled();
    expect(within(syntheticClaimCard!).getByRole('button', { name: /^Disagree/ })).toBeEnabled();
  });

  it('uses Agree and Disagree for a claim geo-chat still calls factual', async () => {
    mocks.claims = [{ ...sharedClaim(), response_kind: 'veracity' }];
    mocks.positions = [
      position('profile-local', CLAIM_SHARED, SPACE_1, true),
      position('profile-remote', CLAIM_SHARED, SPACE_1, false),
    ];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();

    const claimCard = screen.getByText('A claim both participants chose').closest('article');
    expect(claimCard).not.toBeNull();
    expect(within(claimCard!).getByRole('button', { name: /^Agree/ })).toBeEnabled();
    expect(within(claimCard!).getByRole('button', { name: /^Disagree/ })).toBeEnabled();
    expect(within(claimCard!).queryByRole('button', { name: /^Verify/ })).not.toBeInTheDocument();
  });

  // The header used to grow the claim and two position chips the moment a request went out, moving
  // everything under it at the exact moment the viewer was watching for an answer. The same facts
  // arrive as a card in the content instead — the shape the debates panel uses for a request you
  // sent.
  it('draws a card for the request the viewer sent, leaving the header alone', async () => {
    mocks.session = session({
      status: 'request_pending',
      request: {
        id: 'request-1',
        status: 'pending',
        claim: claimSummary(CLAIM_SHARED, 'A claim both participants chose'),
        requester_user_id: 'user-local',
        recipient_user_id: 'user-remote',
        requester_position: true,
        requester_position_label: 'Agree',
        recipient_position: false,
        recipient_position_label: 'Disagree',
        response_kind: 'stance',
        turn_format_id: 'standard',
        created_at: '2026-07-10T10:00:00.000Z',
        expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      },
    });

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    const card = await screen.findByTestId('rematch-outbound-request');
    expect(within(card).getByText('A claim both participants chose')).toBeInTheDocument();
    expect(within(card).getByText('Awaiting response')).toBeInTheDocument();
    // Both sides and what each of them holds — the chips that used to sit in the header.
    expect(within(card).getByText('You')).toBeInTheDocument();
    expect(within(card).getByText('Agree')).toBeInTheDocument();
    expect(within(card).getByText('Disagree')).toBeInTheDocument();

    // Pinned with the filters and the search box, where the hub's claims tab keeps it — so a
    // request stays on screen while the viewer keeps browsing rather than scrolling away.
    const pinned = screen.getByRole('textbox', { name: 'Search claims and topics' }).closest('.sticky');
    expect(card.closest('.sticky')).toBe(pinned);
    // Above both of them, not wedged between. The opponent's tab lists one claim, which leaves the
    // row nothing to narrow by, so it is compared on Explore, where the row is drawn.
    await showAllClaims();
    const filters = screen.getByRole('group', { name: 'Filter claims' });
    expect(card.compareDocumentPosition(filters) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // And the viewer is the requester, so no dialog asking them to answer their own request.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // The hub never draws an expired request — `useUnexpiredRequests` filters them out before its card
  // sees one. This card is drawn from the session, which says `request_pending` until geo-chat's
  // next answer, so the lapse is reachable here and "Awaiting response" through it would be waiting
  // on something that is over.
  it('says so when the request the viewer sent has lapsed', async () => {
    mocks.session = session({
      status: 'request_pending',
      request: {
        id: 'request-1',
        status: 'pending',
        claim: claimSummary(CLAIM_SHARED, 'A claim both participants chose'),
        requester_user_id: 'user-local',
        recipient_user_id: 'user-remote',
        requester_position: true,
        requester_position_label: 'Agree',
        recipient_position: false,
        recipient_position_label: 'Disagree',
        response_kind: 'stance',
        turn_format_id: 'standard',
        created_at: '2026-07-10T10:00:00.000Z',
        expires_at: new Date(Date.now() - 60_000).toISOString(),
      },
    });

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    const card = await screen.findByTestId('rematch-outbound-request');
    expect(within(card).getByText('This request has expired.')).toBeInTheDocument();
    expect(within(card).queryByText('Awaiting response')).toBeNull();
  });

  it('shows authoritative stance labels in the incoming request dialog and preserves rematch actions', async () => {
    mocks.session = session({
      status: 'request_pending',
      request: {
        id: 'request-1',
        status: 'pending',
        claim: claimSummary(CLAIM_SHARED, 'A claim both participants chose'),
        requester_user_id: 'user-remote',
        recipient_user_id: 'user-local',
        requester_position: false,
        requester_position_label: 'Disagree',
        recipient_position: true,
        recipient_position_label: 'Agree',
        response_kind: 'stance',
        turn_format_id: 'standard',
        created_at: '2026-07-10T10:00:00.000Z',
        expires_at: '2026-07-10T10:02:00.000Z',
      },
    });

    const { unmount } = render(<DebateRematchPageClient sessionId="rematch-1" />);

    const dialog = screen.getByRole('dialog', { name: 'A claim both participants chose' });
    expect(within(dialog).getByText('Debate request')).toBeInTheDocument();
    expect(within(dialog).getByText('You')).toBeInTheDocument();
    expect(within(dialog).getByText('Salina')).toBeInTheDocument();
    expect(within(dialog).getByText('VS')).toBeInTheDocument();
    expect(within(within(dialog).getByText('You').parentElement!).getByText('Agree')).toBeInTheDocument();
    expect(within(within(dialog).getByText('Salina').parentElement!).getByText('Disagree')).toBeInTheDocument();
    expect(within(dialog).getAllByText('2m')).toHaveLength(2);
    expect(within(dialog).getAllByText('1m 30s')).toHaveLength(2);
    expect(within(dialog).getAllByText('1m')).toHaveLength(2);
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.documentElement.style.overflow).toBe('hidden');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Accept' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));

    expect(mocks.acceptMutate).toHaveBeenCalledWith('request-1');
    expect(mocks.rejectMutate).toHaveBeenCalledWith('request-1');

    unmount();

    expect(document.body.style.overflow).toBe('');
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('falls back to Agree and Disagree for incoming requests without response metadata', async () => {
    mocks.session = session({
      status: 'request_pending',
      request: {
        id: 'request-legacy',
        status: 'pending',
        claim: claimSummary(CLAIM_SHARED, 'A claim both participants chose'),
        requester_user_id: 'user-remote',
        recipient_user_id: 'user-local',
        requester_position: false,
        recipient_position: true,
        turn_format_id: 'standard',
        created_at: '2026-07-10T10:00:00.000Z',
        expires_at: '2026-07-10T10:02:00.000Z',
      },
    });

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    const dialog = screen.getByRole('dialog', { name: 'A claim both participants chose' });
    expect(within(within(dialog).getByText('You').parentElement!).getByText('Agree')).toBeInTheDocument();
    expect(within(within(dialog).getByText('Salina').parentElement!).getByText('Disagree')).toBeInTheDocument();
  });

  it('disables debate requests while a rematch request is pending', async () => {
    mocks.session = session({
      status: 'request_pending',
      request: {
        id: 'request-1',
        status: 'pending',
        claim: claimSummary(CLAIM_SHARED, 'A claim both participants chose'),
        requester_user_id: 'user-local',
        recipient_user_id: 'user-remote',
        requester_position: true,
        requester_position_label: 'Agree',
        recipient_position: false,
        recipient_position_label: 'Disagree',
        response_kind: 'stance',
        turn_format_id: 'standard',
        created_at: '2026-07-10T10:00:00.000Z',
        expires_at: '2026-07-10T10:02:00.000Z',
      },
    });

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(screen.getByRole('button', { name: 'Requesting…' })).toBeDisabled();
    expect(screen.getAllByRole('button', { name: /^(Agree|Disagree)/ })).toHaveLength(4);
  });

  it('explains when response changes cancel a rematch request', async () => {
    mocks.session = session({
      request: {
        id: 'request-1',
        status: 'expired',
        claim: claimSummary(CLAIM_SHARED, 'A claim both participants chose'),
        requester_user_id: 'user-local',
        recipient_user_id: 'user-remote',
        requester_position: true,
        requester_position_label: 'Agree',
        recipient_position: false,
        recipient_position_label: 'Disagree',
        response_kind: 'stance',
        cancellation_reason: 'claim_response_position_changed',
        turn_format_id: 'standard',
        created_at: '2026-07-10T10:00:00.000Z',
        expires_at: '2026-07-10T10:02:00.000Z',
      },
    });

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(
      screen.getByText('This request was cancelled because the responses no longer oppose each other.')
    ).toBeInTheDocument();
  });

  // GEO-3148. Matches is the landing tab whenever there is one: a claim the two of them hold
  // opposite sides on is what a returning pair can debate right now. The default fixture has exactly
  // one, and their positions and Explore are a click away.
  it('opens on the matches, with their positions and Explore a click away', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    const matches = await screen.findByRole('button', { name: /^Matches/ });
    await waitFor(() => expect(matches).toHaveAttribute('aria-pressed', 'true'));
    expect(within(matches).getByText('1')).toBeInTheDocument();
    expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.queryByText('A newly published claim')).toBeNull();

    // The shared claim is already a match, so it is left out of Their positions.
    const theirs = screen.getByRole('button', { name: /^Their positions/ });
    expect(theirs).toHaveAttribute('aria-pressed', 'false');
    expect(within(theirs).getByText('0')).toBeInTheDocument();

    await showExplore();

    expect(screen.getByRole('button', { name: 'Explore' })).toHaveAttribute('aria-pressed', 'true');
  });

  // A curator's page for this pairing is the best thing to land on; without one the tab has no
  // reason to exist.
  it('hides the Recommended tab when nothing is curated for this pairing', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.queryByRole('button', { name: 'Recommended' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Their positions/ })).toBeInTheDocument();
  });

  // GEO-2683. Recommended, Featured and the whole corpus are three answers to one question --
  // "which claims?" -- so they are a menu on the Claims tab rather than tabs of their own.
  describe('the Claims source menu', () => {
    const FEATURED = '019fedb8-6ca7-7f94-8a77-8cd3be5faa64';

    function featuredEntity(id = FEATURED, name = 'A featured claim') {
      return { ...publishedEntity(id, name), spaces: [SPACE_2] };
    }

    function featuredTag(id = FEATURED, name = 'A featured claim', spaceId = SPACE_2) {
      return { claimEntityId: id, spaceId, name, description: null, rankingScore: 1 };
    }

    function curatedPage() {
      mocks.recommendedSections = [{ id: 'block-1', name: 'Geopolitics & chips', claimIds: [CLAIM_SHARED] }];
      mocks.recommendedEntities = [sharedEntity()];
    }

    // The whole tagged corpus is the wider net; the curated cut is one pick below it, which is the
    // order the hub's Explore menu opens in too.
    // A menu of one is a control that cannot do anything, so without a curated page for this
    // pairing Explore draws none at all — the shape the hub's claims tab has.
    it('draws no source menu when no curator has a page for this pairing', async () => {
      mocks.entities = [sharedEntity(), publishedEntity()];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();

      expect(screen.getByRole('button', { name: 'Explore' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByRole('button', { name: 'All claims' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Recommended' })).toBeNull();
      expect(screen.getByText('A newly published claim')).toBeInTheDocument();
    });

    /**
     * A curator's page for this exact pairing leads the menu — and the tab still opens on All
     * claims.
     *
     * It used to open on Recommended, which meant the landing source could not be decided until the
     * curated lookup settled: "no curator page" and "not yet" are one answer until it lands, so
     * every viewer waited on a lookup most pairs have nothing in before the list they were going to
     * see could start. Leading the menu says the same thing about a curator's work without holding
     * the tab up to say it.
     */
    it('leads the menu with Recommended where a curator has a page, and still opens on All claims', async () => {
      curatedPage();
      mocks.entities = [sharedEntity(), publishedEntity()];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();

      expect(screen.getByRole('button', { name: 'All claims' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Geopolitics & chips' })).toBeNull();

      await chooseSource('Recommended');

      expect(screen.getByRole('heading', { name: 'Geopolitics & chips' })).toBeInTheDocument();
    });

    // Held rather than dropped while the new pairing's lookup is still out: "no curator page" and
    // "not yet" are one answer until it settles, so coercing on it would flick the viewer off
    // Recommended and put them back a moment later.
    it('holds a Recommended choice while the next pairing’s lookup is still out', async () => {
      curatedPage();
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();
      await chooseSource('Recommended');

      mocks.recommendedSections = [];
      mocks.recommendedEntities = [];
      mocks.recommendedLoading = true;
      rerender(<DebateRematchPageClient sessionId="rematch-2" />);
      await showExplore();

      expect(screen.getByRole('button', { name: 'Recommended' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'All claims' })).toBeNull();
    });

    /**
     * A curator's page is assembled for one pair, so a Recommended *choice* cannot outlive them.
     *
     * The route reuses this component between rematches. Picking Recommended with one opponent and
     * moving to a pairing with no page of its own left the trigger reading "Recommended" while the
     * menu no longer offered it, over a list saying nothing was recommended — a source the viewer
     * could see but not leave.
     */
    it('lets go of a Recommended choice when the next pairing has no page', async () => {
      curatedPage();
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();
      await chooseSource('Recommended');

      expect(screen.getByRole('button', { name: 'Recommended' })).toBeInTheDocument();

      // The next pair have no curator page between them.
      mocks.recommendedSections = [];
      mocks.recommendedEntities = [];
      rerender(<DebateRematchPageClient sessionId="rematch-2" />);
      // The landing tab is the opponent's again, so Explore has to be reached a second time.
      await showExplore();

      expect(screen.queryByRole('button', { name: 'Recommended' })).toBeNull();
      // And with only one source left there is no menu at all.
      expect(screen.queryByRole('button', { name: 'All claims' })).toBeNull();
      expect(screen.queryByText(/Nothing recommended/)).toBeNull();
    });

    it('attributes shared filters and switches to rematch rather than the debate hub', async () => {
      // A curated page, so the source menu has two entries and therefore exists at all. Positions
      // left it for a tab of its own (GEO-2992) and Featured went with the menu it lived in, so a
      // pairing with no curator has a single source and no trigger to attribute.
      curatedPage();
      mocks.entities = [sharedEntity(), publishedEntity()];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();

      expect(screen.getByRole('button', { name: 'All claims' })).toHaveAttribute(
        'data-geo-analytics-label',
        'Debate rematch Claims source filter'
      );
      await waitFor(() => expect(queryFilterRow()).toBeInTheDocument());
      expect(getFilterPill('Crypto')).toHaveAttribute('data-geo-analytics-label', 'Debate rematch Space pill');
      expect(getFilterPill('Crypto')).toHaveAttribute('data-geo-analytics-intent', 'filter_debate_rematch');
      expect(getFilterPill('Governance')).toHaveAttribute('data-geo-analytics-label', 'Debate rematch Topic pill');
      expect(getFilterPill('Governance')).toHaveAttribute('data-geo-analytics-intent', 'filter_debate_rematch');
      const toggle = screen.getByRole('switch', { name: 'Hide my positions' });
      expect(toggle).toHaveAttribute('data-geo-analytics-label', 'Debate rematch Hide my positions');
      expect(toggle).toHaveAttribute('data-geo-analytics-intent', 'filter_debate_rematch');
    });

    // A fixed order, so a source that appears doesn't reshuffle the ones already in the menu.
    it('offers the sources in a fixed order, Recommended first', async () => {
      curatedPage();
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      openSourceMenu();

      const labels = ['Recommended', 'All claims'];
      const options = screen.getAllByRole('button').filter(button => labels.includes(button.textContent?.trim() ?? ''));
      // The trigger carries the current label too, and it is rendered ahead of the options.
      expect(options.slice(-2).map(button => button.textContent?.trim())).toEqual(labels);
    });

    // The space ranking picks the highest-ranked space a claim is *named* in and knows nothing of
    // the allowlist, so left to it a claim featured in an allowed space could be drawn -- and its
    // debate requested -- in a disallowed one that happens to outrank it.
    it('draws a tagged claim in the space it was featured in, not the highest-ranked one', async () => {
      // SPACE_1 (Crypto, rank 2) outranks SPACE_2, and the claim is named in both.
      mocks.spaceAllowlist = new Set([SPACE_2.replace(/-/g, '')]);
      mocks.debateTagClaims = [featuredTag(FEATURED, 'A featured claim', SPACE_2)];
      mocks.entities = [
        sharedEntity(),
        {
          ...featuredEntity(),
          spaces: [SPACE_1, SPACE_2],
          values: [
            { property: { id: NAME_PROPERTY }, spaceId: SPACE_1, value: 'A featured claim' },
            { property: { id: NAME_PROPERTY }, spaceId: SPACE_2, value: 'A featured claim' },
          ],
        },
      ];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showAllClaims();

      expect(screen.getByText('A featured claim')).toBeInTheDocument();
      expect(mocks.rematchClaimIds.flat()).toContain(FEATURED);
      expect(screen.queryByText('No featured claims are available to debate yet.')).toBeNull();
    });

    /**
     * GEO-2861 moved the landing tab to the opponent's positions, which left Explore's whole chain
     * to start from cold on the click that opens it: a paged catalog and two facets, and then
     * geo-chat's rows keyed on the ids the catalog comes back with, which cannot start until it
     * has. One warm-up on the tab the viewer landed on is what makes the switch instant.
     */
    it('warms the browse catalog once before the viewer opens Explore', async () => {
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      // Asked for from the tab the picker opens on — and asked for the tag the viewer will land on
      // in Explore, which is the whole point of warming it rather than some other one.
      await waitFor(() => expect(mocks.featuredEnabledWith).toContain(true));
      expect(mocks.taggedClaimsAskedFor).toContain('55c95b2626f8482cb9739ea99dfde438');
      expect(screen.getByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true');
      // Fetched, not shown: the warm-up fills the cache, it does not put Explore's rows on this
      // tab. Nobody has answered this claim, so it is not a match.
      expect(screen.queryByText('A newly published claim')).toBeNull();

      // And it is a warm-up rather than a standing query — once it has answered, the tab decides.
      await waitFor(() => expect(mocks.featuredEnabledWith.at(-1)).toBe(false));
    });

    /**
     * All the way through, not just the catalog.
     *
     * geo-chat's rows are keyed on ids the catalog produces, so that query has not started when the
     * catalog lands. Ending the warm-up there turns the tag source off on this tab, which masks the
     * catalog, empties the ids and disables the rows query before it ever runs — leaving the click
     * on Explore waiting for exactly the hop the warm-up exists to hide.
     *
     * Read off `featuredEnabledWith`, because that is what ending the warm-up *does*: the tag goes
     * back to being the tab's business, and on this tab that means off. So while the rows are still
     * out, the last thing it was asked is `true`.
     */
    it('waits for the rows behind the catalog before ending the warm-up', async () => {
      // The catalog answers; geo-chat's rows for what it returned do not, yet.
      mocks.browsedLookupLoading = true;
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      await waitFor(() => expect(mocks.featuredEnabledWith).toContain(true));
      await act(async () => {});

      expect(mocks.featuredEnabledWith.at(-1)).toBe(true);
      // geo-chat's rows decide the matches as well as Explore's catalog, so with them out the pair
      // have not landed anywhere yet (GEO-3148) — and the warm-up runs regardless.
      expect(screen.getByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'false');
    });

    /**
     * The same reuse, and the piece of state that is actually *about the pair*.
     *
     * Where the picker lands is a statement about one opponent — what the two of you can debate.
     * A viewer who opened Explore with the last one arrived at the next one still on Explore, past
     * the tab the whole landing exists to put in front of them.
     */
    it('lands each rematch afresh rather than on the last one’s tab', async () => {
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();
      expect(screen.getByRole('button', { name: 'Explore' })).toHaveAttribute('aria-pressed', 'true');

      rerender(<DebateRematchPageClient sessionId="rematch-2" />);
      await settleTabSwap();

      await waitFor(() =>
        expect(screen.getByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true')
      );
    });

    /**
     * And once per *session*, not once per mount.
     *
     * The route reuses this component when it moves between rematches — `useLastSettled` takes
     * `sessionId` as its reset key for exactly that reason — and the geo-chat rows behind the
     * catalog are session-keyed. A warm-up marked done on the first session claimed the second one
     * was warm when its rows had never been asked for, so the second rematch of a sitting opened
     * Explore cold.
     */
    it('warms again when the route moves to another rematch', async () => {
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await waitFor(() => expect(mocks.featuredEnabledWith.at(-1)).toBe(false));

      mocks.featuredEnabledWith.length = 0;
      rerender(<DebateRematchPageClient sessionId="rematch-2" />);

      await waitFor(() => expect(mocks.featuredEnabledWith).toContain(true));
    });

    // A remembered Featured source shouldn't keep a graph query alive behind the opponent's tab,
    // which draws from somewhere else entirely.
    it('stops asking for the tag once the viewer leaves Explore', async () => {
      mocks.featuredClaims = [featuredTag()];
      mocks.entities = [sharedEntity(), featuredEntity()];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();

      expect(mocks.featuredEnabledWith.at(-1)).toBe(true);

      await showOpponentClaims();

      expect(mocks.featuredEnabledWith.at(-1)).toBe(false);
    });

    it('reports a failed tag lookup as an error rather than an empty list', async () => {
      mocks.featuredCatalogError = new Error('tag lookup exploded');
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();

      await settleTabSwap();

      expect(screen.getByText('Something went wrong.')).toBeInTheDocument();
      expect(screen.queryByText('No featured claims are available to debate yet.')).toBeNull();
    });

    // Featured ids are empty while the allowlist is resolving, so without counting that as part of
    // the source's loading state the empty message painted and was then replaced by the list.
    it('waits on the allowlist rather than flashing its empty state', async () => {
      mocks.spaceAllowlist = null;
      mocks.allowlistLoading = true;
      mocks.featuredClaims = [featuredTag()];
      mocks.entities = [sharedEntity(), featuredEntity()];
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      await settleTabSwap();

      expect(screen.queryByText('No featured claims are available to debate yet.')).toBeNull();
    });
  });

  /**
   * The viewer's own cut of the same catalogue, and the mirror of the opponent's tab: both are read
   * out of `positions`, which already covers both debaters.
   */
  describe('the My positions source', () => {
    const VIEWER_ONLY = '019fedb9-7db8-7a05-9b88-9de4cf60bb75';

    /**
     * A claim only the viewer has answered, so it can only reach the list through this source.
     *
     * Recorded in the space the entity lives in. A response scoped elsewhere is discarded by
     * `participantSidesOn` against the space the card is drawn under, and the row would then be a
     * claim on this list with nobody's position on it — which is what keeps it off.
     */
    function viewerOnlyClaim() {
      mocks.positions = [
        position('profile-local', CLAIM_SHARED, SPACE_1, true),
        position('profile-remote', CLAIM_SHARED, SPACE_1, false),
        position('profile-local', VIEWER_ONLY, SPACE_2, true),
      ];
      mocks.entities = [sharedEntity(), publishedEntity(), publishedEntity(VIEWER_ONLY, 'Only mine')];
    }

    it('lists the claims the viewer holds a side on', async () => {
      viewerOnlyClaim();
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();
      await showMyPositions();

      expect(await screen.findByText('Only mine')).toBeInTheDocument();
      // A claim nobody has answered belongs to the corpus, not to this list. Waited for rather than
      // asserted outright: the previous source's cards fade out on a switch, so one can still be on
      // screen for a couple of frames after the new list has drawn.
      await waitFor(() => expect(screen.queryByText('A newly published claim')).toBeNull());
    });

    /**
     * The ids are free — `positions` is fetched for the opponent's tab regardless — but the claim
     * entities behind them and geo-chat's rows for those are not, and the picker lands somewhere
     * else. A returning pair should not wait behind a lookup for a list nobody has asked for.
     */
    // It used to wait for the tab to be opened. The tab carries a count now, and the count is of
    // the rows the tab will list — which `participantClaimRows` filters — so the lookup behind them
    // has to have run before the viewer gets there. A number that waits is a number that reads `0`
    // for a viewer with a backlog, which is what GEO-2656 took out of the other tab.
    // GEO-3527. Ordered about the viewer, not the opponent: they side with nine of ten on the shared
    // claim and hold out against nine on their own one, so their own one leads.
    it('puts the claims the viewer holds against the crowd first', async () => {
      viewerOnlyClaim();
      mocks.responseCounts.set(CLAIM_SHARED, { positive: 9, negative: 1 });
      mocks.responseCounts.set(VIEWER_ONLY, { positive: 1, negative: 9 });
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showMyPositions();

      await screen.findByText('Only mine');
      expect(appearsBefore('Only mine', 'A claim both participants chose')).toBe(true);
    });

    it('looks the viewer’s own claims up with the opponent’s, so the tab can count them', async () => {
      viewerOnlyClaim();
      // A position on the claim this session excludes — the one the pair just debated. It is one of
      // the viewer's answered ids and never one of the tab's rows, which is exactly the difference
      // between counting ids and counting the list.
      mocks.positions = [...mocks.positions, position('profile-local', CLAIM_SOURCE, SPACE_1, true)];
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      // Asked for by person (GEO-2656), the same way as the opponent's, rather than by these ids.
      await waitFor(() => expect(mocks.votedByLookups).toContain('profile-local'));
      await waitFor(() => expect(mocks.rematchClaimIds.flat()).toContain(VIEWER_ONLY));

      // And the number is on the tab before it is opened, and is of the rows the tab then lists —
      // not of the ids behind them, which `participantClaimRows` filters on the way to becoming
      // rows.
      const badge = (
        screen.getByRole('button', { name: /^My positions/ }).textContent?.replace('My positions', '') ?? ''
      ).trim();
      expect(badge).toMatch(/^\d+$/);

      await showMyPositions();
      expect(screen.getAllByRole('article')).toHaveLength(Number(badge));
    });

    /**
     * And it keeps counting them while the space types are still out.
     *
     * An unresolved type reads as publishable on purpose, so a slow lookup cannot empty a list —
     * which means the rows are on screen during that window and the number narrows with them as
     * the types land. Holding the badge back through it would put a skeleton on the tab over a
     * list already showing rows: the count and the thing it counts have to agree, and agreeing
     * with the list is the whole contract of the test above.
     */
    it('keeps counting the rows it draws while the space types are unresolved', async () => {
      viewerOnlyClaim();
      mocks.spacesPending = true;
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      await waitFor(() => expect(mocks.rematchClaimIds.flat()).toContain(VIEWER_ONLY));

      const badge = (
        screen.getByRole('button', { name: /^My positions/ }).textContent?.replace('My positions', '') ?? ''
      ).trim();
      expect(badge).toMatch(/^\d+$/);

      await showMyPositions();
      expect(screen.getAllByRole('article')).toHaveLength(Number(badge));
    });

    /**
     * A lookup that failed is not an answer about the viewer either.
     *
     * react-query drops `isLoading` on failure, so an outage leaves every flag false and the list
     * empty — which reads from the badge exactly like somebody who has answered nothing. The tab
     * underneath says the lookup failed; the number beside it would be saying, confidently, that
     * there is nothing to look at. `Counting your positions` is the honest thing to show over an
     * error the viewer can retry.
     */
    it('counts nothing rather than zero when the lookup failed', async () => {
      mocks.positions = [];
      mocks.positionsError = new Error('positions exploded');
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleTabSwap();

      expect(
        within(screen.getByRole('button', { name: /^My positions/ })).getByLabelText('Counting your positions')
      ).toBeInTheDocument();
    });

    // The other half of that, and the reason the failure sits inside the `length === 0` guard rather
    // than in front of it: a refetch that failed has not invalidated the rows already drawn. Going
    // to a skeleton over a list still on screen would be the flicker the guard exists to prevent.
    it('keeps the count it has when a refetch fails under it', async () => {
      viewerOnlyClaim();
      const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleTabSwap();

      const badge = () =>
        (screen.getByRole('button', { name: /^My positions/ }).textContent?.replace('My positions', '') ?? '').trim();
      await waitFor(() => expect(badge()).toMatch(/^[1-9]\d*$/));
      const settled = badge();

      // react-query keeps the data it has and reports the failure alongside it.
      mocks.positionsError = new Error('positions exploded');
      view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

      expect(badge()).toBe(settled);
    });

    // The same window the opponent's tab waits out, on the other side of it: the ids here are the
    // viewer's own, so until their geo-chat id lands there are none, and "you haven't taken a
    // position" is a statement about them made before anyone knew who they were.
    it('waits for the viewer’s identity rather than saying they have answered nothing', async () => {
      viewerOnlyClaim();
      mocks.currentUserId = null;
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();
      await showMyPositions();

      expect(screen.queryByText('You haven’t taken a position on any claims yet.')).toBeNull();
    });

    // A viewer who has answered nothing cannot fill this list from here, so the empty state offers
    // the way through — the same shape as the opponent's tab pointing at Explore.
    it('offers the whole corpus when the viewer has answered nothing', async () => {
      mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();
      await showMyPositions();

      expect(await screen.findByText('You haven’t taken a position on any claims yet.')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Show all claims' }));

      expect(await screen.findByText('A newly published claim')).toBeInTheDocument();
    });

    // The filter bar is one bar across Explore's sources, so a space picked while browsing still
    // narrows this list — the same as it does between All claims and Featured.
    it('narrows with the space filter the browsing source was left on', async () => {
      viewerOnlyClaim();
      mocks.spaceAllowlist = new Set([SPACE_1, SPACE_2].map(id => id.replace(/-/g, '')));
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showExplore();
      toggleFilter('Crypto');
      await showMyPositions();

      // Narrowed to the space picked on Explore, so their position in the other one is filtered
      // out — and clearing the filter brings it back.
      expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
      expect(screen.queryByText('Only mine')).toBeNull();

      toggleFilter('Crypto');

      expect(await screen.findByText('Only mine')).toBeInTheDocument();
    });
  });

  it('opens on Recommended when a curator has, grouping each block into its own section', async () => {
    mocks.recommendedSections = [
      { id: 'block-1', name: 'Geopolitics & chips', claimIds: [CLAIM_SHARED] },
      { id: 'block-2', name: 'Open weight AI', claimIds: [CLAIM_MORE] },
    ];
    mocks.recommendedEntities = [sharedEntity(), publishedEntity()];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showRecommended();

    expect(screen.getByRole('button', { name: 'Recommended' })).toBeInTheDocument();
    const geopolitics = screen.getByRole('heading', { name: 'Geopolitics & chips' });
    const openWeight = screen.getByRole('heading', { name: 'Open weight AI' });
    expect(geopolitics.compareDocumentPosition(openWeight) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Each block lists its own claims.
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
  });

  it('collapses a section without touching the others', async () => {
    mocks.recommendedSections = [
      { id: 'block-1', name: 'Geopolitics & chips', claimIds: [CLAIM_SHARED] },
      { id: 'block-2', name: 'Open weight AI', claimIds: [CLAIM_MORE] },
    ];
    mocks.recommendedEntities = [sharedEntity(), publishedEntity()];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showRecommended();

    fireEvent.click(screen.getByRole('button', { name: /Geopolitics & chips/ }));

    expect(screen.queryByText('A claim both participants chose')).toBeNull();
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
  });

  // The opponent's tab is what the graph says they have responded to, not what geo-chat has a
  // session row for. A side they took that geo-chat hasn't heard about yet still lists — and the
  // graph's list is one query, so it doesn't wait on the allowlist or any geo-chat lookup.
  it('lists a claim the opponent answered that geo-chat has no row for', async () => {
    const FRESH = '019fedb7-5b96-7e83-9f66-7bc2ad4f9953';
    mocks.savedClaims = [];
    mocks.claims = [];
    mocks.entities = [sharedEntity(), { ...sharedEntity(), id: FRESH, name: 'A claim Salina just answered' }];
    mocks.positions = [
      position('profile-remote', CLAIM_SHARED, SPACE_1, false),
      position('profile-remote', FRESH, SPACE_1, true),
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(screen.getByText('A claim Salina just answered')).toBeInTheDocument();
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    const tab = screen.getByRole('button', { name: /^Their positions/ });
    expect(within(tab).getByText('2')).toBeInTheDocument();
    // geo-chat's settled batch has no row for it, so it has no readiness row: not ready, drawn
    // without spending a per-space request to find that out.
    expect(mocks.perSpaceReadinessGroups.every(groups => groups.length === 0)).toBe(true);
    // Asked for by person rather than by the ids positions returned (GEO-2656), and nothing
    // hydrated by id behind it: the answer already had both claims.
    expect(mocks.votedByLookups).toContain('profile-remote');
    expect(mocks.entityIdLookups.flat()).not.toContain(FRESH);
    // And the graph was asked about exactly these two people.
    expect(mocks.positionParticipants.at(-1)).toEqual(['profile-local', 'profile-remote']);
  });

  /**
   * GEO-3148. Matches is a tab of its own, replacing the "Matches only" switch the opponent's tab
   * used to carry. Still a client-side predicate rather than a second endpoint: both sides are
   * already in hand from the session's own rows.
   *
   * Opposite sides, not merely two answers. A claim you both agree on is not one you can go again
   * on, which is the whole thing the tab is for.
   */
  describe('the Matches tab', () => {
    const OPPONENT_ONLY = '019fedb7-5b96-7e83-9f66-7bc2ad4f9953';
    const AGREED = '019fedb7-5b96-7e83-9f66-7bc2ad4f9954';

    function threeClaims() {
      mocks.savedClaims = [];
      mocks.claims = [];
      mocks.entities = [
        sharedEntity(),
        { ...sharedEntity(), id: OPPONENT_ONLY, name: 'A claim only Salina answered' },
        { ...sharedEntity(), id: AGREED, name: 'A claim you both agree on' },
      ];
      mocks.positions = [
        // Opposite sides — the rematchable one.
        position('profile-local', CLAIM_SHARED, SPACE_1, true),
        position('profile-remote', CLAIM_SHARED, SPACE_1, false),
        // Only they have answered.
        position('profile-remote', OPPONENT_ONLY, SPACE_1, true),
        // Both answered, same side.
        position('profile-local', AGREED, SPACE_1, true),
        position('profile-remote', AGREED, SPACE_1, true),
      ];
    }

    it('keeps only the claims you hold opposite sides on', async () => {
      threeClaims();
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true');
      expect(within(screen.getByRole('button', { name: /^Matches/ })).getByText('1')).toBeInTheDocument();
      expect(screen.queryByText('A claim only Salina answered')).toBeNull();
      // You both answered the same way, which is agreement rather than a debate.
      expect(screen.queryByText('A claim you both agree on')).toBeNull();
    });

    it('leaves existing matches out of their positions and its count', async () => {
      threeClaims();
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      expect(screen.queryByText('A claim both participants chose')).toBeNull();
      expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();
      expect(screen.getByText('A claim you both agree on')).toBeInTheDocument();
      expect(within(screen.getByRole('button', { name: /^Their positions/ })).getByText('2')).toBeInTheDocument();
      // And says what turns one of these into a match.
      expect(screen.getByText(/Take the other side of one of Salina’s claims/)).toBeInTheDocument();
    });

    it.each([false, true])('keeps a newly made match until switching tabs (refetching: %s)', async refetching => {
      threeClaims();
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
      mocks.responseCountsLoading = refetching;
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      mocks.positions = [...mocks.positions, position('profile-local', OPPONENT_ONLY, SPACE_1, false)];
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleExit();

      expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();
      expect(within(screen.getByRole('button', { name: /^Their positions/ })).getByText('2')).toBeInTheDocument();
      // Re-selecting the current tab is not a tab switch.
      await showOpponentClaims();
      expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();

      const search = screen.getByRole('textbox', { name: 'Search claims and topics' });
      fireEvent.change(search, { target: { value: 'only Salina' } });
      await waitFor(() => expect(screen.queryByText('A claim you both agree on')).toBeNull());
      fireEvent.change(search, { target: { value: '' } });
      expect(await screen.findByText('A claim you both agree on')).toBeInTheDocument();
      expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();

      mocks.responseCountsLoading = false;
      fireEvent.click(screen.getByRole('button', { name: /^Matches/ }));
      await settleTabSwap();
      expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();
      await showOpponentClaims();

      expect(screen.queryByText('A claim only Salina answered')).toBeNull();
      expect(within(screen.getByRole('button', { name: /^Their positions/ })).getByText('1')).toBeInTheDocument();
    });

    it('waits for positions before hiding matches when their tab is chosen during loading', async () => {
      threeClaims();
      mocks.positionsLoading = true;
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      mocks.positionsLoading = false;
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleTabSwap();

      expect(screen.queryByText('A claim both participants chose')).toBeNull();
      expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();
    });

    it('refreshes hidden matches from current positions when switching tabs during a metadata refetch', async () => {
      threeClaims();
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      // The card already draws these new sides, but its held list row still carries the old ones.
      mocks.responseCountsLoading = true;
      mocks.positions = [...mocks.positions, position('profile-local', OPPONENT_ONLY, SPACE_1, false)];
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleExit();
      expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();

      await showMatches();
      expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();
      await showOpponentClaims();
      expect(screen.queryByText('A claim only Salina answered')).toBeNull();

      mocks.responseCountsLoading = false;
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleExit();
      expect(screen.queryByText('A claim only Salina answered')).toBeNull();
      expect(within(screen.getByRole('button', { name: /^Their positions/ })).getByText('1')).toBeInTheDocument();
    });

    it.each(['refetching', 'failed'] as const)(
      'waits for a trustworthy match set when an empty positions lookup is %s',
      async state => {
        mocks.positions = [];
        mocks.positionsFetching = state === 'refetching';
        mocks.positionsError = state === 'failed' ? new Error('Positions unavailable') : null;
        const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
        await showOpponentClaims();

        threeClaims();
        mocks.positionsFetching = false;
        mocks.positionsError = null;
        rerender(<DebateRematchPageClient sessionId="rematch-1" />);
        await settleTabSwap();

        expect(screen.queryByText('A claim both participants chose')).toBeNull();
        expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();
        expect(within(screen.getByRole('button', { name: /^Their positions/ })).getByText('2')).toBeInTheDocument();
      }
    );

    it('keeps the hidden set through position changes and resets it for a new session', async () => {
      threeClaims();
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      // This is no longer a match, but its exclusion stays fixed for this visit.
      mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleExit();
      expect(screen.queryByText('A claim both participants chose')).toBeNull();

      rerender(<DebateRematchPageClient sessionId="rematch-2" />);
      await showOpponentClaims();
      expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    });

    it('points to Matches when every position is already a match', async () => {
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      expect(
        screen.getByText('No other positions to show. Check Matches for claims you can debate.')
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'See matches' }));
      await settleTabSwap();
      expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    });

    it('offers Explore when the hidden matches no longer have opposing positions', async () => {
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      // The hidden set stays fixed until a tab switch, but Matches is now empty.
      mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleExit();

      expect(within(screen.getByRole('button', { name: /^Matches/ })).getByText('0')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'See matches' })).toBeNull();
      expect(screen.queryByText(/Check Matches for claims/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Explore claims' }));
      await settleTabSwap();
      expect(screen.getByText('A newly published claim')).toBeInTheDocument();
    });

    it('leaves spaces belonging only to hidden matches out of their position filters', async () => {
      threeClaims();
      mocks.entities = [publishedEntity(CLAIM_SHARED, 'A claim both participants chose'), ...mocks.entities.slice(1)];
      mocks.positions = mocks.positions.map(side =>
        side.claimId === CLAIM_SHARED ? { ...side, spaceId: SPACE_2 } : side
      );
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();
      expect(queryFilterPill('Governance space')).toBeNull();
      expect(spacesOffered()).toBe(0);
    });

    /**
     * The space menu has to describe the list under it. Counted over every position the opponent
     * held, it offered a space whose only claim is not a match — with a count beside it — and
     * picking that space emptied the list.
     */
    it('offers only the spaces its matches are in', async () => {
      threeClaims();
      // The claim only they answered lives somewhere else, so the two tabs have different menus.
      mocks.entities = [
        sharedEntity(),
        publishedEntity(OPPONENT_ONLY, 'A claim only Salina answered'),
        { ...sharedEntity(), id: AGREED, name: 'A claim you both agree on' },
      ];
      mocks.positions = [
        position('profile-local', CLAIM_SHARED, SPACE_1, true),
        position('profile-remote', CLAIM_SHARED, SPACE_1, false),
        position('profile-remote', OPPONENT_ONLY, SPACE_2, true),
        position('profile-local', AGREED, SPACE_1, true),
        position('profile-remote', AGREED, SPACE_1, true),
      ];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();

      // The one match is in Crypto, which narrows nothing, so no space is offered — least of all the
      // Governance space, whose only claim is not a match.
      expect(queryFilterPill('Governance space')).toBeNull();
      expect(spacesOffered()).toBe(0);

      await showOpponentClaims();
      expect(await screen.findByText('A claim only Salina answered')).toBeInTheDocument();
      expect(spacesOffered()).toBe(2);
    });

    it('ends the list with a way to their other positions', async () => {
      threeClaims();
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();

      expect(screen.getByText('That’s every match.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'See Salina’s other positions' }));
      await settleTabSwap();

      expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();
    });

    /**
     * "Hide agreed": on their tab, the claims you hold the same side on are a dead end — there is
     * nothing to debate — so they are out of the way by default. Claims only they have answered
     * stay; existing matches are in Matches.
     */
    describe('Hide agreed', () => {
      const SWITCH = { name: 'Hide agreed' } as const;

      beforeEach(() => {
        localStorage.setItem('rematchHideAgreed', 'true');
      });

      it('is on by default and leaves out the claims you agree on', async () => {
        // Taken away rather than restored, so this is the atom's default and not the value above.
        localStorage.removeItem('rematchHideAgreed');
        threeClaims();
        render(<DebateRematchPageClient sessionId="rematch-1" />);
        await showOpponentClaims();

        expect(screen.getByRole('switch', SWITCH)).toHaveAttribute('aria-checked', 'true');
        expect(screen.queryByText('A claim both participants chose')).toBeNull();
        expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByText('A claim you both agree on')).toBeNull());
        // The badge counts what the tab shows.
        expect(within(screen.getByRole('button', { name: /^Their positions/ })).getByText('1')).toBeInTheDocument();
      });

      it('brings them back when it is turned off', async () => {
        threeClaims();
        render(<DebateRematchPageClient sessionId="rematch-1" />);
        await showOpponentClaims();

        fireEvent.click(screen.getByRole('switch', SWITCH));

        expect(await screen.findByText('A claim you both agree on')).toBeInTheDocument();
        expect(within(screen.getByRole('button', { name: /^Their positions/ })).getByText('2')).toBeInTheDocument();
      });

      it('is only on their tab', async () => {
        threeClaims();
        render(<DebateRematchPageClient sessionId="rematch-1" />);
        expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();

        expect(screen.queryByRole('switch', SWITCH)).toBeNull();
      });

      it('says so, with a way out, when you agree on everything of theirs', async () => {
        mocks.savedClaims = [];
        mocks.claims = [];
        mocks.entities = [{ ...sharedEntity(), id: AGREED, name: 'A claim you both agree on' }];
        mocks.positions = [
          position('profile-local', AGREED, SPACE_1, true),
          position('profile-remote', AGREED, SPACE_1, true),
        ];
        render(<DebateRematchPageClient sessionId="rematch-1" />);
        await showOpponentClaims();

        expect(await screen.findByText(/You and Salina agree on every claim here/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Show agreed claims' }));

        expect(await screen.findByText('A claim you both agree on')).toBeInTheDocument();
        expect(screen.getByRole('switch', SWITCH)).toHaveAttribute('aria-checked', 'false');
      });

      // Taking their side on the tab must not pull the card out from under the press — and the
      // side just taken may be one the viewer is about to flip.
      it('keeps a claim you agree with while it is on screen', async () => {
        mocks.savedClaims = [];
        mocks.claims = [];
        mocks.entities = [{ ...sharedEntity(), id: OPPONENT_ONLY, name: 'A claim only Salina answered' }];
        mocks.positions = [position('profile-remote', OPPONENT_ONLY, SPACE_1, true)];
        const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
        expect(await screen.findByText('A claim only Salina answered')).toBeInTheDocument();

        mocks.positions = [...mocks.positions, position('profile-local', OPPONENT_ONLY, SPACE_1, true)];
        rerender(<DebateRematchPageClient sessionId="rematch-1" />);
        await settleExit();

        expect(screen.getByText('A claim only Salina answered')).toBeInTheDocument();
      });

      // Their already-debated claims carry the same position control, so they get the same hold.
      it('keeps an already-debated claim you agree with while it is on screen', async () => {
        // geo-chat as well as the graph: agreement needs both, so both move together here.
        mocks.claims = [{ ...sharedClaim(), previously_debated: true, viewer_position: null }];
        mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
        const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
        await showOpponentClaims();
        fireEvent.click(screen.getByRole('button', { name: /Already debated with Salina/ }));
        expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();

        mocks.claims = [{ ...sharedClaim(), previously_debated: true, viewer_position: false }];
        mocks.positions = [...mocks.positions, position('profile-local', CLAIM_SHARED, SPACE_1, false)];
        rerender(<DebateRematchPageClient sessionId="rematch-1" />);
        await settleExit();

        expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
      });

      it('says so when it hides every debated claim and there are no new ones', async () => {
        mocks.claims = [{ ...sharedClaim(), previously_debated: true, viewer_position: false }];
        mocks.positions = [
          position('profile-local', CLAIM_SHARED, SPACE_1, false),
          position('profile-remote', CLAIM_SHARED, SPACE_1, false),
        ];
        render(<DebateRematchPageClient sessionId="rematch-1" />);
        await showOpponentClaims();

        expect(await screen.findByText(/You and Salina agree on every claim here\./)).toBeInTheDocument();
        expect(screen.queryByText(/hasn’t responded yet/)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Show agreed claims' }));

        expect(await screen.findByText('You and Salina have already debated every claim here.')).toBeInTheDocument();
      });

      // The new claims are all agreed, but a debated one is still listed below: "every claim here"
      // would be contradicted by the section under it.
      it('says it hid only the new ones when a debated claim is still listed', async () => {
        mocks.claims = [{ ...sharedClaim(), previously_debated: true }];
        mocks.entities = [sharedEntity(), { ...sharedEntity(), id: AGREED, name: 'A claim you both agree on' }];
        mocks.positions = [
          position('profile-local', CLAIM_SHARED, SPACE_1, true),
          position('profile-remote', CLAIM_SHARED, SPACE_1, false),
          position('profile-local', AGREED, SPACE_1, true),
          position('profile-remote', AGREED, SPACE_1, true),
        ];
        render(<DebateRematchPageClient sessionId="rematch-1" />);
        await showOpponentClaims();

        expect(
          await screen.findByText(
            'You and Salina agree on every claim here you haven’t debated. Turn off “Hide agreed” to see them.'
          )
        ).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Already debated with Salina/ })).toBeInTheDocument();
      });

      /**
       * A side switched somewhere else reaches geo-chat before the graph catches up. The card gates
       * Request debate on geo-chat's copy, so a claim the graph still reads as agreed is one the
       * viewer can request on — hiding it on the graph alone took a live button off the tab.
       */
      it('keeps a claim the graph still reads as agreed once geo-chat has the other side', async () => {
        mocks.savedClaims = [];
        // geo-chat: the viewer holds Agree (`sharedClaim`'s own participants). The graph: both Disagree.
        mocks.claims = [sharedClaim()];
        mocks.entities = [sharedEntity()];
        mocks.positions = [
          position('profile-local', CLAIM_SHARED, SPACE_1, false),
          position('profile-remote', CLAIM_SHARED, SPACE_1, false),
        ];
        render(<DebateRematchPageClient sessionId="rematch-1" />);
        await showOpponentClaims();

        expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
        expect(within(screen.getByRole('button', { name: /^Their positions/ })).getByText('1')).toBeInTheDocument();
      });

      // A space whose only claims are hidden would be offered with a count and empty the list.
      it('leaves the spaces of hidden claims out of the menu', async () => {
        threeClaims();
        mocks.entities = [sharedEntity(), publishedEntity(AGREED, 'A claim you both agree on')];
        mocks.positions = [
          position('profile-remote', CLAIM_SHARED, SPACE_1, false),
          position('profile-local', AGREED, SPACE_2, true),
          position('profile-remote', AGREED, SPACE_2, true),
        ];
        render(<DebateRematchPageClient sessionId="rematch-1" />);
        await showOpponentClaims();
        expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();

        // The one claim left is in Crypto, which narrows nothing; the hidden claim's space is not
        // offered either.
        expect(queryFilterPill('Governance space')).toBeNull();
        expect(spacesOffered()).toBe(0);

        fireEvent.click(screen.getByRole('switch', SWITCH));
        expect(await screen.findByText('A claim you both agree on')).toBeInTheDocument();
        expect(spacesOffered()).toBe(2);
      });
    });

    // A pair with no match land on their positions, but Matches is still in the strip — and when
    // it is opened it says why it is empty and where a match is made.
    it('says why it is empty and leads to their positions', async () => {
      mocks.savedClaims = [];
      mocks.claims = [];
      mocks.entities = [{ ...sharedEntity(), id: OPPONENT_ONLY, name: 'A claim only Salina answered' }];
      mocks.positions = [position('profile-remote', OPPONENT_ONLY, SPACE_1, true)];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      expect(await screen.findByText('A claim only Salina answered')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /^Matches/ }));
      await settleTabSwap();

      expect(await screen.findByText(/haven’t taken opposite sides on anything yet/)).toBeInTheDocument();
      expect(within(screen.getByRole('button', { name: /^Matches/ })).getByText('0')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'See Salina’s positions' }));

      expect(await screen.findByText('A claim only Salina answered')).toBeInTheDocument();
    });

    // No switch anywhere in the picker narrows to matches any more: the tab is the narrowing.
    it('leaves no "Matches only" switch behind', async () => {
      threeClaims();
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await screen.findByText('A claim both participants chose');
      expect(screen.queryByRole('switch', { name: 'Matches only' })).toBeNull();

      await showOpponentClaims();
      expect(screen.queryByRole('switch', { name: 'Matches only' })).toBeNull();
    });
  });

  // A curated claim the session hasn't heard of still has to render, so it joins the same pool the
  // browsed pages feed rather than being listed separately.
  it('drops a section whose claims all fall out of the filters', async () => {
    mocks.recommendedSections = [
      { id: 'block-1', name: 'Geopolitics & chips', claimIds: [CLAIM_SHARED] },
      { id: 'block-2', name: 'Open weight AI', claimIds: [CLAIM_MORE] },
    ];
    mocks.recommendedEntities = [sharedEntity(), publishedEntity()];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showRecommended();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search claims and topics' }), { target: { value: 'newly' } });

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Geopolitics & chips' })).toBeNull());
    expect(screen.getByRole('heading', { name: 'Open weight AI' })).toBeInTheDocument();
  });

  // No button to press any more; reaching the end of the list is what asks for the next page.
  it('does not offer a Keep looking button while the sentinel is still paging', async () => {
    mocks.entityQueryHasNextPage = true;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(screen.queryByRole('button', { name: 'Keep looking' })).toBeNull();
  });

  it('leaves the sentinel out once there is no page left to fetch', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(screen.queryByTestId('claims-scroll-sentinel')).toBeNull();
  });

  // Curated claims are picked by hand, so they can be ones the browsed pages never reach. They
  // have to land in the same pool, or a recommendation would head a section with nothing under it.
  it('renders a curated claim the browsed pages never returned', async () => {
    const CURATED = '019fedb59a8f7d728e556ab19c3e8841';
    mocks.recommendedSections = [{ id: 'block-1', name: 'Geopolitics & chips', claimIds: [CURATED] }];
    mocks.recommendedEntities = [publishedEntity(CURATED, 'A curated claim from elsewhere')];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showRecommended();

    expect(screen.getByText('A curated claim from elsewhere')).toBeInTheDocument();
    // And it goes into the id lookup, so the session can report positions on it.
    expect(mocks.rematchClaimIds.flat()).toContain(CURATED);
  });

  // The browsed scan reads every Claim in the graph and is the slowest thing here. The curated tab
  // draws nothing from it, so waiting on it was pure delay.
  it('shows curated sections without waiting on the browsed claim scan', async () => {
    mocks.entityQueryLoading = true;
    // The browsed half of the session lookup is still in flight too — the curated half is not,
    // and only stays independent while the two are asked for separately.
    mocks.browsedLookupLoading = true;
    mocks.curatedIds = [CLAIM_SHARED];
    // Not among the session's saved claims, so the curated lookup is its only source of positions.
    mocks.savedClaims = [];
    mocks.recommendedSections = [{ id: 'block-1', name: 'Geopolitics & chips', claimIds: [CLAIM_SHARED] }];
    mocks.recommendedEntities = [sharedEntity()];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showRecommended();

    expect(screen.getByRole('heading', { name: 'Geopolitics & chips' })).toBeInTheDocument();
    // Not just the card: its sides come from the graph, so nothing here waits on the browsed list.
    expect(await screen.findByRole('button', { name: 'Request debate' })).toBeInTheDocument();
  });

  /**
   * The curator names its claims in the graph's spelling; a row geo-chat supplied carries geo-chat's.
   * Joined raw, the section lost precisely the claims geo-chat had a row for — which is to say the
   * curated claims with any session history at all, the ones most worth showing.
   *
   * Latent until the session lookup itself was canonicalized: before that geo-chat's rows were never
   * found, so every row carried the entity's spelling and the two sides happened to agree. Making
   * one join work is what exposed the next one.
   */
  it('keeps a curated claim in its section when geo-chat spelled its id differently', async () => {
    // The graph's side of it — the curator's list and the entity — in bare hex, as the graph
    // answers. geo-chat's row for the same claim keeps its hyphens (`mocks.claims`, by default).
    const graphId = CLAIM_SHARED.replace(/-/g, '');
    mocks.curatedIds = [graphId];
    mocks.savedClaims = [];
    mocks.recommendedSections = [{ id: 'block-1', name: 'Geopolitics & chips', claimIds: [graphId] }];
    mocks.recommendedEntities = [{ ...sharedEntity(), id: graphId }];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showRecommended();

    expect(screen.getByRole('heading', { name: 'Geopolitics & chips' })).toBeInTheDocument();
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
  });

  // The session's own claims arrive in one round trip; they shouldn't sit behind the scan either.
  it('shows the opponent’s claims without waiting on the browsed claim scan', async () => {
    mocks.entityQueryLoading = true;
    mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    fireEvent.click(screen.getByRole('button', { name: /^Their positions/ }));

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
  });

  // GEO-2656. The badge counted a list that is empty until three dependent round trips land, so it
  // opened on `0` — which is not a placeholder but a claim, and a wrong one, on the one tab that is
  // about the opponent's positions.
  it('counts nothing until the opponent’s positions are actually known', async () => {
    // First load: in flight with nothing back yet. Both halves matter — the count is only unknown
    // while the query is running *and* has produced no rows.
    mocks.positions = [];
    mocks.positionsLoading = true;
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByLabelText('Counting positions')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Their positions/ })).not.toHaveTextContent('0');
  });

  // A failed lookup is an outage, not "none" — as My positions already shows it.
  it('counts nothing rather than zero on Matches and Their positions when positions failed', async () => {
    mocks.positions = [];
    mocks.positionsError = new Error('positions exploded');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.getByLabelText('Counting matches')).toBeInTheDocument();
    expect(screen.getByLabelText('Counting positions')).toBeInTheDocument();
    expect(screen.getByLabelText('Counting your positions')).toBeInTheDocument();
  });

  it('counts nothing rather than zero when the claims behind the opponent’s positions failed', async () => {
    mocks.votedByError = true;
    mocks.entityHydrationErrorFor = CLAIM_SHARED;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.getByLabelText('Counting matches')).toBeInTheDocument();
    expect(screen.getByLabelText('Counting positions')).toBeInTheDocument();
  });

  it('keeps the opponent’s counts when a refetch fails under them', async () => {
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    const matches = screen.getByRole('button', { name: /^Matches/ }).textContent;
    const theirs = screen.getByRole('button', { name: /^Their positions/ }).textContent;
    expect(matches).toMatch(/\d/);
    expect(theirs).toMatch(/\d/);

    // react-query keeps the data it has and reports the failure alongside it.
    mocks.positionsError = new Error('positions exploded');
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.queryByLabelText('Counting matches')).toBeNull();
    expect(screen.queryByLabelText('Counting positions')).toBeNull();
    expect(screen.getByRole('button', { name: /^Matches/ })).toHaveTextContent(matches!);
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveTextContent(theirs!);
  });

  it('shows the real counts once a failed load succeeds', async () => {
    const loaded = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
    mocks.positions = [];
    mocks.positionsError = new Error('positions exploded');
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    expect(screen.getByLabelText('Counting positions')).toBeInTheDocument();

    mocks.positions = loaded;
    mocks.positionsError = null;
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() => expect(screen.queryByLabelText('Counting positions')).toBeNull());
    expect(screen.queryByLabelText('Counting matches')).toBeNull();
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveTextContent('1');
  });

  /**
   * The same hole one step further out: the ids come from positions, and *which* rows of positions
   * belong to whom comes from the viewer's geo-chat id, which is exchanged over the wire when no
   * session is stored — a fresh tab, cleared storage, the first visit after signing in.
   *
   * In that window neither participant can be picked out, both id lists are empty, and every lookup
   * keyed on them is idle rather than loading. The landing tab then reported that the opponent had
   * not responded and drew a `0`, of a pair who may have been arguing all week.
   */
  it('counts nothing, and claims nothing, until it knows who the viewer is', async () => {
    mocks.currentUserId = null;
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByLabelText('Counting positions')).toBeInTheDocument();
    expect(screen.queryByText(/hasn’t responded yet/)).toBeNull();
  });

  // And it has to be a wait, not a permanent one: signed out the id never arrives, so a gate on its
  // absence alone would hold the tab for the whole visit rather than for a round trip.
  it('does not wait on an identity that is never coming', async () => {
    mocks.currentUserId = null;
    mocks.geoChatAuthenticated = false;
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.queryByLabelText('Counting positions')).toBeNull();
  });

  // The count is derived from ids that come *from* positions, so while that query is in flight the
  // id list is empty and the two claim lookups are disabled rather than loading. Nothing downstream
  // reports as pending, which is why the badge has to consult the positions query itself.
  it('shows the count once it is known', async () => {
    mocks.positionsLoading = false;
    mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.queryByLabelText('Counting positions')).toBeNull();
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveTextContent('1');
  });

  // A new response from the opponent restarts the lookups while `useLastSettled` still holds a list
  // that is right for every claim already on it. Dropping back to a skeleton would flicker the badge
  // on precisely the event that should be invisible.
  it('keeps showing a known count while a refetch is in flight', async () => {
    mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveTextContent('1');

    // Same instance, so `useLastSettled` is holding the list it already drew. A fresh render would
    // have no settled value to hold and would legitimately show the skeleton.
    mocks.entityHydrationLoading = true;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.queryByLabelText('Counting positions')).toBeNull();
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveTextContent('1');
  });

  /**
   * GEO-2656, the latency half. The claim entities are asked for by person (`votedBy`) now, so they
   * start with positions instead of waiting for the ids positions returns.
   */
  it('asks for the opponent’s claims while positions are still in flight', async () => {
    // As on a first load: nothing back yet, so there are no ids a by-id lookup could have used.
    mocks.positions = [];
    mocks.positionsLoading = true;
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(mocks.votedByLookups).toContain('profile-remote');
    expect(mocks.entityIdLookups.flat()).toHaveLength(0);
    expect(screen.getByLabelText('Counting positions')).toBeInTheDocument();
  });

  /**
   * And the number is still the rows, not a count of its own.
   *
   * A server count cannot match what the tab lists: it leaves out claims the session excludes,
   * claims in a space that cannot publish, and positions taken in a space the claim is not in, and
   * no filter can say any of that. Every one of those is in this fixture, with a claim that is not
   * a claim at all and one the `votedBy` answer is missing, so the badge has to be the list's length
   * for each of them to come out right.
   */
  describe('the opponent’s badge is the rows it lists', () => {
    const TOPPED_UP = '019fedb5-4a85-7d72-9e55-6ab19c2d8831';
    const ELSEWHERE = '019fedb6-5b96-7e83-9f66-7bc2ad4f9942';
    const PERSONAL_CLAIM = '019fedb8-6ca7-7f94-8a77-8cd3be5fa053';
    const NOT_A_CLAIM = '019fedb9-7db8-7aa5-9b88-9de4cf60b164';
    const RETRACTED = '019fedba-8ec9-7bb6-8c99-aef5d071c275';
    const PERSONAL_SPACE = '019fedae-72b6-7ab2-927a-df044d57c5bb';

    function claimIn(id: string, name: string, spaceId: string) {
      return {
        id,
        name,
        description: null,
        spaces: [spaceId],
        values: [{ property: { id: NAME_PROPERTY }, spaceId, value: name }],
        relations: [],
      };
    }

    function everyFilter() {
      mocks.spaceTypes = { [PERSONAL_SPACE]: 'PERSONAL' };
      mocks.entities = [
        sharedEntity(),
        claimIn(TOPPED_UP, 'A claim the votedBy answer is missing', SPACE_1),
        // The session's own claim, which it excludes.
        claimIn(CLAIM_SOURCE, 'The claim the pair just debated', SPACE_1),
        // Lives in Governance; the side was taken in Crypto.
        claimIn(ELSEWHERE, 'A claim answered in some other space', SPACE_2),
        claimIn(PERSONAL_CLAIM, 'A claim in a personal space', PERSONAL_SPACE),
        claimIn(RETRACTED, 'A claim they took their side back on', SPACE_1),
      ];
      mocks.positions = [
        position('profile-remote', CLAIM_SHARED, SPACE_1, false),
        position('profile-remote', TOPPED_UP, SPACE_1, true),
        position('profile-remote', CLAIM_SOURCE, SPACE_1, true),
        position('profile-remote', ELSEWHERE, SPACE_1, true),
        position('profile-remote', PERSONAL_CLAIM, PERSONAL_SPACE, true),
        position('profile-remote', NOT_A_CLAIM, SPACE_1, true),
      ];
      mocks.votedByMissing = [TOPPED_UP];
      mocks.votedByExtra = [RETRACTED];
    }

    const badge = () => {
      const text = screen.getByRole('button', { name: /^Their positions/ }).textContent ?? '';
      const digits = text.match(/\d+/);
      return digits ? Number(digits[0]) : null;
    };
    const rows = () => screen.queryAllByRole('article').length;

    it('counts exactly the rows the tab draws', async () => {
      everyFilter();
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      await waitFor(() => expect(screen.getByText('A claim the votedBy answer is missing')).toBeInTheDocument());
      expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
      expect(rows()).toBe(2);
      expect(badge()).toBe(rows());
      // The answer had every claim but one, so only that one went by id.
      expect(mocks.entityIdLookups.flat()).not.toContain(CLAIM_SHARED);
      expect(mocks.entityIdLookups).toContainEqual([TOPPED_UP, NOT_A_CLAIM]);
    });

    // GEO-3504: a source debate that does not count as debated leaves its claim on offer, and only
    // geo-chat knows which it is.
    it('lists the source debate’s claim when geo-chat does not exclude it', async () => {
      everyFilter();
      mocks.excludedClaimIds = [];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      await waitFor(() => expect(screen.getByText('The claim the pair just debated')).toBeInTheDocument());
      expect(rows()).toBe(3);
      expect(badge()).toBe(rows());
    });

    // The top-up is not waited for, so there is a moment with one row and not two — and the badge
    // has to say one then, rather than two early or a skeleton over a row.
    it('agrees with the rows while a top-up is still in flight, and after it lands', async () => {
      everyFilter();
      mocks.entityHydrationLoadingFor = TOPPED_UP;
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      expect(rows()).toBe(1);
      expect(badge()).toBe(1);

      mocks.entityHydrationLoadingFor = null;
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await waitFor(() => expect(rows()).toBe(2));
      expect(badge()).toBe(2);
    });

    // The `votedBy` read failing takes nothing with it: the by-id lookup it replaced answers the
    // whole list, and the badge still follows it.
    it('falls back to the by-id lookup when the votedBy read fails', async () => {
      everyFilter();
      mocks.votedByError = true;
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      await waitFor(() => expect(rows()).toBe(2));
      expect(badge()).toBe(2);
      expect(mocks.entityIdLookups.flat()).toEqual(expect.arrayContaining([CLAIM_SHARED, TOPPED_UP]));
    });

    // Positions decide which claims are rows; the `votedBy` answer only supplies the entities. A
    // side the opponent has since taken back can still be in a cached answer, and must not list.
    it('does not list a claim only the votedBy answer still names', async () => {
      everyFilter();
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      await waitFor(() => expect(rows()).toBe(2));
      expect(screen.queryByText('A claim they took their side back on')).toBeNull();
      expect(badge()).toBe(2);
    });
  });

  /**
   * GEO-2698. `shared_preference` is read off the session row, so taking a side on a claim the
   * opponent has already answered flips it — and the tab sorted matches to the top on every
   * recompute. The row the viewer had just acted on jumped out from under them, taking the rest of
   * the list with it.
   *
   * The sort is a load-time arrangement. It still decides where things start, and where a claim the
   * opponent answers next arrives; what it no longer does is rearrange rows the viewer is working.
   */
  describe('opponent tab ordering', () => {
    const FIRST_CLAIM = 'A claim both participants chose';
    const SECOND_CLAIM = 'A second claim they answered';
    const THIRD_CLAIM = 'A claim they answered just now';

    /**
     * A second claim of the opponent's, named in the same space they answered it in — `sidesOf`
     * keys on claim *and* space, so a row whose home space differs from its position's has no
     * participants and never reaches the tab.
     */
    function opponentEntity(id: string, name: string) {
      return {
        id,
        name,
        description: null,
        spaces: [SPACE_1],
        values: [{ property: { id: NAME_PROPERTY }, spaceId: SPACE_1, value: name }],
        relations: [],
      };
    }

    /** A session row for a claim the opponent answered, matched or not. */
    function sessionRow(id: string, claim: string, sharedPreference: boolean) {
      return { ...sharedClaim(), claim: claimSummary(id, claim), shared_preference: sharedPreference };
    }

    /** The opponent's two positions, neither a match yet, in the order the graph returns them. */
    function twoUnmatchedPositions() {
      mocks.positions = [
        position('profile-remote', CLAIM_SHARED, SPACE_1, false),
        position('profile-remote', CLAIM_MORE, SPACE_1, false),
      ];
      mocks.entities = [sharedEntity(), opponentEntity(CLAIM_MORE, SECOND_CLAIM)];
      mocks.claims = [sessionRow(CLAIM_SHARED, FIRST_CLAIM, false)];
    }

    const positionsTab = () => screen.getByRole('button', { name: /^Their positions/ });

    it('holds the order it loaded with when a position becomes a match', async () => {
      twoUnmatchedPositions();
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      expect(appearsBefore(FIRST_CLAIM, SECOND_CLAIM)).toBe(true);

      // The viewer takes a side on the second one: geo-chat's row comes back a match.
      mocks.claims = [sessionRow(CLAIM_SHARED, FIRST_CLAIM, false), sessionRow(CLAIM_MORE, SECOND_CLAIM, true)];
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleTabSwap();

      expect(appearsBefore(FIRST_CLAIM, SECOND_CLAIM)).toBe(true);
    });

    // The hold is on rows already shown, not on the arrangement itself: a claim the opponent
    // answers next has never been under the viewer's cursor, so the sort still places it.
    it('still puts a newly arrived match at the top', async () => {
      twoUnmatchedPositions();
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();
      expect(appearsBefore(FIRST_CLAIM, SECOND_CLAIM)).toBe(true);

      mocks.positions = [
        position('profile-remote', CLAIM_FRESH, SPACE_1, false),
        position('profile-remote', CLAIM_SHARED, SPACE_1, false),
        position('profile-remote', CLAIM_MORE, SPACE_1, false),
      ];
      mocks.entities = [
        opponentEntity(CLAIM_FRESH, THIRD_CLAIM),
        sharedEntity(),
        opponentEntity(CLAIM_MORE, SECOND_CLAIM),
      ];
      mocks.claims = [sessionRow(CLAIM_SHARED, FIRST_CLAIM, false), sessionRow(CLAIM_FRESH, THIRD_CLAIM, true)];
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleTabSwap();

      expect(appearsBefore(THIRD_CLAIM, FIRST_CLAIM)).toBe(true);
    });

    // GEO-3505. The pill hangs off the sticky filter block: a sticky of its own above the list
    // slid under that block once the list scrolled, so it showed only back at the top.
    it('holds a match that arrives while the list is in use, with the pill under the sticky filters', async () => {
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      const matches = await screen.findByRole('button', { name: /^Matches/ });
      await waitFor(() => expect(matches).toHaveAttribute('aria-pressed', 'true'));
      fireEvent.pointerMove(await screen.findByText(FIRST_CLAIM));

      mocks.positions = [
        ...mocks.positions,
        position('profile-local', CLAIM_FRESH, SPACE_1, true),
        position('profile-remote', CLAIM_FRESH, SPACE_1, false),
      ];
      mocks.entities = [...mocks.entities, opponentEntity(CLAIM_FRESH, THIRD_CLAIM)];
      mocks.claims = [...mocks.claims, sessionRow(CLAIM_FRESH, THIRD_CLAIM, true)];
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleTabSwap();

      const filters = screen.getByRole('group', { name: 'Claim picker filters' });
      expect(within(filters).getByTestId('new-matches-pill')).toHaveTextContent('1 new match');
      expect(screen.queryByText(THIRD_CLAIM)).toBeNull();

      // Once the viewer stops, it lands on top and the pill goes.
      await waitFor(() => expect(screen.queryByTestId('new-matches-pill')).toBeNull(), { timeout: 4_000 });
      expect(appearsBefore(THIRD_CLAIM, FIRST_CLAIM)).toBe(true);
    });

    /**
     * GEO-3527. Their claims are ordered by how debatable they are for them: here both are 9 to 1,
     * and they sit with the nine on the first and against them on the second.
     */
    function againstTheCrowdOnTheSecond() {
      twoUnmatchedPositions();
      // Both positions are disagreements, so the second claim's nine agreeing are the crowd.
      mocks.responseCounts.set(CLAIM_SHARED, { positive: 1, negative: 9 });
      mocks.responseCounts.set(CLAIM_MORE, { positive: 9, negative: 1 });
    }

    it('puts a claim they hold against the crowd above one they side with it on', async () => {
      againstTheCrowdOnTheSecond();
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      expect(appearsBefore(SECOND_CLAIM, FIRST_CLAIM)).toBe(true);
    });

    it('leaves an existing match out regardless of its debatability', async () => {
      againstTheCrowdOnTheSecond();
      // The viewer agrees with the first, which the opponent disagrees with: a match.
      mocks.positions = [position('profile-local', CLAIM_SHARED, SPACE_1, true), ...mocks.positions];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      expect(screen.queryByText(FIRST_CLAIM)).toBeNull();
      expect(screen.getByText(SECOND_CLAIM)).toBeInTheDocument();
    });

    it('waits for the counts before drawing the list, so the order it holds is the debatable one', async () => {
      againstTheCrowdOnTheSecond();
      mocks.responseCountsLoading = true;
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();
      expect(screen.queryByText(FIRST_CLAIM)).toBeNull();

      mocks.responseCountsLoading = false;
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleTabSwap();

      expect(appearsBefore(SECOND_CLAIM, FIRST_CLAIM)).toBe(true);
    });

    it('holds the order it loaded with when the counts move', async () => {
      againstTheCrowdOnTheSecond();
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();
      expect(appearsBefore(SECOND_CLAIM, FIRST_CLAIM)).toBe(true);

      // The crowd swings round on both while the viewer is working the list.
      mocks.responseCounts.set(CLAIM_SHARED, { positive: 9, negative: 1 });
      mocks.responseCounts.set(CLAIM_MORE, { positive: 1, negative: 9 });
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleTabSwap();

      expect(appearsBefore(SECOND_CLAIM, FIRST_CLAIM)).toBe(true);
    });

    /**
     * The route keeps this component when it moves from one rematch to another — nothing keys it on
     * the session — so the hold that carries a list through a refetch would otherwise carry it
     * across a session change too. That is the wrong list twice over: the previous rematch's claims
     * on screen while the new one loads, and their order seeding the new session's.
     */
    it('does not carry the previous session’s claims into a new one', async () => {
      twoUnmatchedPositions();
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();
      expect(within(positionsTab()).getByText('2')).toBeInTheDocument();

      // The new session's lookups are in flight: nothing of its own to show yet.
      mocks.entityHydrationLoading = true;
      rerender(<DebateRematchPageClient sessionId="rematch-2" />);

      // Asserted on the tab's own count rather than on the claims: the same rows also reach the
      // Claims tab, so searching the document would find them whichever list they came from. And on
      // the skeleton specifically — "not 2" would be satisfied by a confident `0`, which is the
      // wrong answer rather than an absent one.
      expect(screen.getByLabelText('Counting positions')).toBeInTheDocument();
      expect(within(positionsTab()).queryByText('2')).not.toBeInTheDocument();
    });

    /**
     * The window the session change opens: participants come from the session, positions from
     * participants, the claim lookups from positions. While the session is in flight the whole
     * chain is disabled rather than loading, so nothing downstream says "pending" — and the badge
     * would answer `0` for a session it has not read yet. Zero is a claim about the opponent, not a
     * placeholder.
     */
    it('does not answer zero positions for a session it has not read yet', async () => {
      twoUnmatchedPositions();
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();
      expect(within(positionsTab()).getByText('2')).toBeInTheDocument();

      // Only the session is loading, and it has not returned yet — so everything keyed on what it
      // returns is disabled, reporting `isLoading: false` while having nothing to say.
      mocks.sessionLoading = true;
      mocks.session = null;
      rerender(<DebateRematchPageClient sessionId="rematch-2" />);

      expect(screen.getByLabelText('Counting positions')).toBeInTheDocument();
      expect(screen.queryByText('0')).not.toBeInTheDocument();
    });
  });

  /**
   * And nothing waits on that lookup any more.
   *
   * The tab used to hold its list until the curated one settled, because the landing source depended
   * on the answer — a wait every viewer paid for a page most pairs have nothing in. All claims does
   * not depend on it, so the list starts immediately and Recommended simply appears at the top of
   * the menu if it turns out to exist.
   */
  it('does not hold its list for the curated lookup', async () => {
    mocks.recommendedLoading = true;
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showExplore();

    expect(screen.getByRole('button', { name: 'Explore' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();

    // And the option arrives when the lookup does, without moving the list under the viewer.
    mocks.recommendedLoading = false;
    mocks.recommendedSections = [{ id: 'block-1', name: 'Geopolitics & chips', claimIds: [CLAIM_MORE] }];
    mocks.recommendedEntities = [publishedEntity()];
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Geopolitics & chips' })).toBeNull();
  });

  // A viewer who has picked a source keeps it: the curated lookup settling afterwards is not a
  // reason to move the list under them.
  it('keeps the source the viewer picked when the curated lookup settles later', async () => {
    mocks.recommendedLoading = true;
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);

    // Explicitly, rather than leaning on where the picker happens to land: the subject here is what
    // Explore does when a curated page arrives after the viewer is already looking at something.
    await showAllClaims();
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();

    mocks.recommendedLoading = false;
    mocks.recommendedSections = [{ id: 'block-1', name: 'Geopolitics & chips', claimIds: [CLAIM_MORE] }];
    mocks.recommendedEntities = [publishedEntity()];
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.queryByRole('heading', { name: 'Geopolitics & chips' })).toBeNull();
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
  });

  // A claim either side turned down recently still lists — with its request disabled and saying
  // why — whether the row came from geo-chat or from the hub's index, which knows nothing of it.
  it('keeps a recently rejected claim listed with its request disabled', async () => {
    mocks.claims = [];
    mocks.session = session({ recently_rejected_claim_ids: [CLAIM_SHARED] });
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.getByText('Recently rejected')).toBeInTheDocument();
    // Nothing pressable, whatever the control is currently called. With `mocks.claims` empty this
    // claim lists off the session's rejected ids alone, so geo-chat has no row for it and the gate
    // is shut on the position as well as the rejection (GEO-2808) — asserting the enabled state
    // rather than one label keeps this test about the rejection it is named for.
    for (const button of screen.getAllByRole('button', { name: /Request debate|your position/ })) {
      expect(button).toBeDisabled();
    }
    // Either participant can take it back (GEO-4007), sending the id as the session spells it.
    mocks.restoreMutate.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Make available' }));
    expect(mocks.restoreMutate).toHaveBeenCalledWith({ sessionId: 'rematch-1', claimId: CLAIM_SHARED });
  });

  // GEO-4007. A refused restore says why while the claim is still rejected, and goes once it isn't:
  // the other participant may have made it available since, and the retry button is gone with it.
  it('drops a refused restore once the claim is no longer rejected', async () => {
    mocks.claims = [];
    mocks.session = session({ recently_rejected_claim_ids: [CLAIM_SHARED] });
    mocks.restoreError = new Error('The rematch is no longer open.');
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();
    expect(screen.getByText('The rematch is no longer open.')).toBeInTheDocument();

    mocks.claims = [sharedClaim()];
    mocks.session = session({ recently_rejected_claim_ids: [] });
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.queryByText('The rematch is no longer open.')).toBeNull();
  });

  // GEO-4007. The session is what a restore's `debate.rematch_changed` reaches first; a geo-chat row
  // fetched before it must not hold the label up for the other participant.
  it('reads recently rejected from the session over a stale geo-chat row', async () => {
    mocks.claims = [{ ...sharedClaim(), recently_rejected: true }];
    mocks.session = session({ recently_rejected_claim_ids: [] });
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.queryByText('Recently rejected')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Make available' })).toBeNull();
  });

  // On a phone the three tabs are wider than the screen. They were laid out in a row that could
  // neither shrink them nor scroll, inside a layer that could scroll sideways — so a swipe at the
  // tabs panned the whole session instead of moving the tabs.
  describe('tab strip overflow', () => {
    /** The scroller holding the tab buttons. */
    function tabStrip() {
      const strip = screen.getByRole('button', { name: 'Explore' }).closest('.overflow-x-auto');
      expect(strip).not.toBeNull();
      return strip!;
    }

    it('scrolls the tabs on their own rather than the page', async () => {
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      expect(tabStrip().className).toContain('overflow-x-auto');
      // The tabs sit in a `w-max` row inside it, so they keep their width and the row scrolls.
      expect(screen.getByRole('button', { name: 'Explore' }).parentElement?.className).toContain('w-max');
    });

    // A swipe that reaches the end of the strip would otherwise chain outward, which on iOS is the
    // browser's back gesture — leaving the debate.
    it('keeps an overscrolling swipe inside the strip', async () => {
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      expect(tabStrip().className).toContain('overscroll-x-contain');
    });

    // The tabs have to keep their own width for the strip to have anything to scroll; squeezed
    // flex children just get narrower and stay on screen.
    it('lets each tab keep its natural width', async () => {
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      for (const name of ['Explore', /^Their positions/]) {
        expect(screen.getByRole('button', { name }).className).toContain('shrink-0');
      }
    });

    // `overflow-y-auto` alone leaves the other axis computing to `auto`, which is what let the
    // whole fixed layer pan sideways.
    it('does not let the page itself scroll sideways', async () => {
      const { container } = render(<DebateRematchPageClient sessionId="rematch-1" />);

      const shell = container.querySelector('.fixed.inset-0');
      expect(shell).not.toBeNull();
      expect(shell!.className).toContain('overflow-x-hidden');
    });
  });

  // The header carries the full name; the tab carries none, and the buttons that name the
  // opponent use their first name only.
  it('keeps the opponent’s surname out of the tabs and buttons', async () => {
    const base = session();
    mocks.session = session({
      participants: [base.participants[0], { ...base.participants[1], display_name: 'Salina Okonkwo' }],
    });
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByRole('button', { name: /^Their positions/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Okonkwo/ })).toBeNull();
  });

  it('lists every eligible claim on the All tab', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Their positions/ }));

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('A newly published claim')).toBeNull());
  });

  it('shows the opponent-specific empty state when no claim is debate-ready', async () => {
    mocks.claims = [];
    mocks.positions = [];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(screen.getByText(/Salina hasn’t responded yet/)).toBeInTheDocument();
  });

  it('narrows the list to the selected topic', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    toggleFilter('Governance');

    // Only the Governance-tagged published claim survives; the untagged shared claim drops out.
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
  });

  // GEO-2798 review. On a graph-filtered source the topic menu is its own query, separate from the
  // catalog — so `tabIsLoading`, which watches the catalog, says "settled" while the facet is still
  // out. Switching back to a source whose page is already cached hits that gap every time, and the
  // menu it hands over there is empty for the same reason an outage's is: reconciling against it
  // reads "your topic no longer exists" and takes the selection permanently.
  it('keeps a picked topic through a gap in the facet, so it is still there when it returns', async () => {
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    toggleFilter('Governance');
    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());

    // The catalog stays answered and only the menu goes away, which is the divergence. With no
    // options the menu is not drawn at all, so nothing is assertable *during* the gap — which is
    // also why this went unnoticed: on screen it looks like the filter row simply thinned out.
    mocks.topicFacetSettled = false;
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await waitFor(() => expect(queryFilterPill('Governance')).toBeNull());

    // What the guard is actually for: the *selection* outlived the gap, so the menu coming back
    // restores the chip rather than the viewer finding their filter quietly cleared.
    mocks.topicFacetSettled = true;
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() => expect(queryFilterPill('Governance')).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.queryByText('A claim both participants chose')).toBeNull();
  });

  it('matches the topic filter on any of a claim topics, not just the first', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    // The published claim is tagged Governance and Ethics; filtering on the second still matches.
    toggleFilter('Ethics');

    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
  });

  // GEO-2653. The space and topic menus were both fed by a ref that only ever accumulated, so a
  // topic stayed on offer after its claims had been filtered away — and picking it could only
  // ever produce an empty list. Spaces still accumulate: the space filter runs in the browsed
  // query, so a menu built from the loaded corpus would strand the viewer in whatever space they
  // picked. The topic filter runs client-side and has no such problem to solve.
  it('drops the topics that have no claims in the selected space', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    // Governance and Ethics belong to the published claim, which lives in the Governance space.
    toggleFilter('Crypto');
    await waitFor(() => expect(screen.queryByText('A newly published claim')).toBeNull());

    expect(getFilterPill('Crypto')).toHaveAttribute('aria-pressed', 'true');
    expect(queryFilterPill('Governance')).toBeNull();
    expect(queryFilterPill('Ethics')).toBeNull();
  });

  // GEO-2798 review. `sessionRowsByClaimId` is keyed on the claim alone, because geo-chat answers
  // per session rather than per space — so a claim tagged in two spaces comes back once, under
  // whichever space it was recorded in. Taking that row whole drew an A-space card under a B-space
  // filter, and a debate requested from it would have published into A.
  it('draws the picked space’s card, not the one geo-chat happened to record', async () => {
    // Tagged in both spaces; geo-chat's session row names Crypto. The shared claim is listed beside
    // it so the Governance space narrows the list, which is what puts it in the row.
    mocks.debateTagClaims = [
      debateTag(CLAIM_MORE, 'A newly published claim', SPACE_1),
      debateTag(),
      debateTag(CLAIM_SHARED, 'A claim both participants chose', SPACE_1, 2),
    ];
    mocks.entities = [sharedEntity(), { ...publishedEntity(), spaces: [SPACE_1, SPACE_2] }];
    mocks.claims = [
      { ...sharedClaim(), claim: { ...sharedClaim().claim, claim_entity_id: CLAIM_MORE, space_id: SPACE_1 } },
    ];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    toggleFilter('Governance space');

    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
    await waitFor(() => expect(screen.getByText('A newly published claim')).toBeInTheDocument());
    // The filter chip says "Governance space" too, so the discriminator is the space the card is
    // *not* drawn in: with the row taken whole, this card wore Crypto under a Governance filter.
    expect(screen.queryByText('Crypto')).toBeNull();
  });

  // The report that reopened GEO-2653: the menu was built from the claims paged in so far, so a
  // space whose first page carried no topics looked like a space with none. The facet describes the
  // whole filtered set, so a topic shows up without the viewer scrolling to reach its claim.
  //
  // GEO-2771 made this briefly untestable — the tag was handed over whole, so every topic in the
  // menu came off a row already in hand — and GEO-2798 made it live again by paging the tag. Both
  // halves are covered now: a topic on a listed claim, and a topic the aggregate knows only from a
  // claim on a later page, which is the one that fails if the menu is ever rebuilt from the rows.
  it('offers a topic the facet knows about before its claim has been paged in', async () => {
    // Under the list's total, so it narrows and the row offers it.
    mocks.facetOnlyTopics = [{ id: 'topic-unpaged', name: 'Not yet paged', count: 1 }];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    await waitFor(() => expect(queryFilterPill('Not yet paged')).toBeInTheDocument());
  });

  it('offers a topic carried by any claim on the list', async () => {
    const OTHER = '019fedc2-3333-7000-8000-000000000003';
    mocks.debateTagClaims = [debateTag(), debateTag(OTHER, 'A claim carrying a topic of its own')];
    mocks.entities = [
      sharedEntity(),
      { ...publishedEntity(), relations: [] },
      {
        ...publishedEntity(OTHER, 'A claim carrying a topic of its own'),
        relations: [
          { type: { id: TOPICS_PROPERTY_ID }, toEntity: { id: 'topic-later', name: 'Later' }, isDeleted: false },
        ],
      },
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    await waitFor(() => expect(screen.getByText('A newly published claim')).toBeInTheDocument());

    expect(getFilterPill('Later')).toBeInTheDocument();
  });

  // The same scope the rows are gated by has to reach the query, and it isn't known until the
  // allowlist, the acceptor's editor spaces and the space types have all landed. Asked before
  // then, geo-chat answers about every space it knows: `browsedRows` drops those rows, but a
  // topic facet has no space on it to drop it by, so the menu kept offering them.
  it('offers no topics until the scope it is about to apply is known', async () => {
    mocks.matchmakingClaims = [
      { ...matchmakingClaim(), topics: [] },
      {
        ...matchmakingClaim(CLAIM_SOURCE, 'A claim only the facet knows about'),
        topics: [{ id: 'topic-later', name: 'Later' }],
      },
    ];
    // The tagged facet's half of the same hazard: a topic it would name, were it asked yet.
    mocks.facetOnlyTopics = [{ id: 'topic-later', name: 'Later', count: 1 }];
    mocks.spaceAllowlist = null;
    mocks.allowlistLoading = true;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(queryFilterPill('Later')).toBeNull();
  });

  // The held order is released for a new search or space because those change what the server
  // ranked. Topic does now too — it goes out as `topic_id` — so without it in the key the rows
  // that survive the change keep the ranking of the query before it, and the newly ranked list
  // arrives arranged by an order the viewer already left. The Claims tab resets on it already.
  it('takes the new ranking when the topic changes, rather than holding the old one', async () => {
    const FIRST = '019fedc1-1111-7000-8000-000000000001';
    const SECOND = '019fedc1-2222-7000-8000-000000000002';
    const govOnly = (id: string, name: string) => ({
      ...publishedEntity(id, name),
      relations: [
        { type: { id: TOPICS_PROPERTY_ID }, toEntity: { id: 'topic-gov', name: 'Governance' }, isDeleted: false },
      ],
    });
    // The shared claim carries no topics, so Governance narrows the list and the row offers it.
    mocks.debateTagClaims = [
      debateTag(FIRST, 'Ranked first when unfiltered'),
      debateTag(SECOND, 'Ranked first once filtered'),
      debateTag(CLAIM_SHARED, 'A claim both participants chose', SPACE_1, 2),
    ];
    mocks.entities = [
      sharedEntity(),
      govOnly(FIRST, 'Ranked first when unfiltered'),
      govOnly(SECOND, 'Ranked first once filtered'),
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    await waitFor(() => expect(appearsBefore('Ranked first when unfiltered', 'Ranked first once filtered')).toBe(true));

    // A re-ranked catalog, which is what a refetch can hand back. The hold on list order has to
    // release when the topic changes, or the new arrangement is drawn in the old one's order.
    mocks.debateTagClaims = [...mocks.debateTagClaims].reverse();
    toggleFilter('Governance');

    await waitFor(() => expect(appearsBefore('Ranked first once filtered', 'Ranked first when unfiltered')).toBe(true));
  });

  // `useSpacesByIds` keeps the ids it already resolved on screen while a new one loads. The picker
  // reads the map for ids that may not be in it yet — one just added to the allowlist — and a
  // missing type reads as publishable, so the personal space this gate exists to exclude is
  // exactly what an unresolved id lets through.
  it('waits out an unresolved space lookup rather than trusting what it does not contain', async () => {
    mocks.matchmakingClaims = [
      { ...matchmakingClaim(), topics: [] },
      {
        ...matchmakingClaim(CLAIM_SOURCE, 'A claim only the facet knows about'),
        topics: [{ id: 'topic-later', name: 'Later' }],
      },
    ];
    mocks.spacesPending = true;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(queryFilterPill('Later')).toBeNull();
  });

  // The browsed query runs on every tab, so its answer must not vouch for rows another tab drew
  // from the graph — least of all under the previous topic selection. Here the opponent's claim
  // carries no topics and has to go the moment one is picked; it is also in the browsed pages,
  // which are held on the selection before this one.
  it('filters the opponent tab on its own topics, not a held browsed answer', async () => {
    mocks.positions = [
      position('profile-local', CLAIM_SHARED, SPACE_1, true),
      position('profile-remote', CLAIM_SHARED, SPACE_1, false),
      position('profile-remote', CLAIM_MORE, SPACE_2, false),
    ];
    mocks.matchmakingClaims = [matchmakingClaim(), matchmakingClaim(CLAIM_SHARED, 'A claim both participants chose')];
    mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();
    await waitFor(() => expect(screen.getByText('A claim both participants chose')).toBeInTheDocument());

    mocks.scopeHeldOver = true;
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    toggleFilter('Governance');

    // The shared claim carries no topics at all, so nothing about it survives the filter.
    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
  });

  // The rows are one page; the facet counts the whole tag. So a space whose only tagged claim is on
  // a later page reaches the *menu* without ever reaching the space-type lookup — which is keyed on
  // the loaded entities — and an unresolved type reads as publishable. That is how a personal space,
  // the one thing that gate exists to exclude, could be offered before its page arrived.
  it('knows the type of a space the facet offers but no loaded claim names', async () => {
    const PERSONAL_SPACE = '019fedae-72b6-7ab2-927a-df044d57c5aa';
    mocks.spaceTypes = { [PERSONAL_SPACE]: 'PERSONAL' };
    mocks.facetOnlySpaces = [{ id: PERSONAL_SPACE, count: 4 }];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    await waitFor(() => expect(queryFilterPill('Crypto')).toBeInTheDocument());
    // An unlabelled space draws under the fallback name "Space".
    expect(queryFilterPill('Space')).toBeNull();
    expect(spacesOffered()).toBe(2);
  });

  // This menu's options accumulate from rows as they arrive, so they are pickable before the seed
  // is ready. A default that overwrote that choice would be a policy, not a default.
  it('does not overwrite a space the viewer picked before the default was ready', async () => {
    // Their memberships are not known yet, so the seed cannot have fired.
    mocks.memberSpaceIds = null;
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    // Governance is SPACE_2 — not one of theirs, which is the point.
    await waitFor(() => expect(queryFilterPill('Governance space')).toBeInTheDocument());
    toggleFilter('Governance space');
    await waitFor(() => expect(getFilterPill('Governance space')).toHaveAttribute('aria-pressed', 'true'));

    // Now they land, and the seed becomes possible.
    mocks.memberSpaceIds = new Set([SPACE_1.replace(/-/g, '')]);
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    // Still their pick, not the default.
    await waitFor(() => expect(getFilterPill('Governance space')).toHaveAttribute('aria-pressed', 'true'));
    expect(queryFilterPill('Crypto')?.getAttribute('aria-pressed') ?? 'false').toBe('false');
  });

  it('opens on everything when the viewer belongs to none of the spaces on offer', async () => {
    mocks.memberSpaceIds = new Set();
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    await waitFor(() => expect(queryFilterRow()).toBeInTheDocument());
    expect(within(queryFilterRow()!).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not offer a space no debate can be published into', async () => {
    mocks.publishableSpaceIds = new Set([SPACE_1.replace(/-/g, '')]);
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    // SPACE_2 holds the published claim and is on the server's space facet; it is not somewhere
    // this pairing can debate, so picking it could only ever empty the list.
    await waitFor(() => expect(queryFilterPill('Crypto')).toBeInTheDocument());
    expect(queryFilterPill('Governance space')).toBeNull();
  });

  // The publishability lookup answers `true` while it is still resolving, so the first render
  // admits every space the facet names. The menu accumulates, so gating only the writes would
  // never take those back — it has to re-check what it already holds.
  it('drops an unpublishable space from the menu once the lookup resolves', async () => {
    mocks.publishableSpaceIds = null;
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    await waitFor(() => expect(queryFilterPill('Governance space')).toBeInTheDocument());

    mocks.publishableSpaceIds = new Set([SPACE_1.replace(/-/g, '')]);
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() => expect(queryFilterPill('Governance space')).toBeNull());
  });

  // The opponent and curated tabs are deliberately not narrowed by the viewer's allowlist, so a
  // claim of theirs in a space the viewer has never joined stays on screen. Its space has to stay
  // in the menu with it, or the row is visible and unfilterable.
  it('keeps a graph-tab space in the menu even when the allowlist excludes it', async () => {
    mocks.spaceAllowlist = new Set([SPACE_2.replace(/-/g, '')]);
    // A second claim of theirs in the Governance space, so Crypto narrows their list and the row
    // has a reason to offer it.
    mocks.positions = [...mocks.positions, position('profile-remote', CLAIM_MORE, SPACE_2, false)];
    mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    // The shared claim sits in Crypto, which the allowlist above leaves out.
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();

    await waitFor(() => expect(queryFilterPill('Crypto')).toBeInTheDocument());
  });

  // A claim can carry the Debate tag in more than one space, and the catalog returns a row for each.
  //
  // The hub cuts by the picked space and *then* collapses to one row per claim. The picker
  // collapsed first, which pinned the claim to whichever tag row came back first — so filtering to
  // the other space it is tagged in hid it, and the two surfaces answered the same question
  // differently.
  it('keeps a claim tagged in two spaces when the second one is picked', async () => {
    mocks.entities = [sharedEntity(), { ...publishedEntity(), spaces: [SPACE_1, SPACE_2] }];
    // SPACE_1 first, so the collapse would settle on it and the pick below would be the other one.
    mocks.debateTagClaims = [
      {
        claimEntityId: CLAIM_MORE,
        spaceId: SPACE_1,
        name: 'A newly published claim',
        description: null,
        rankingScore: 2,
      },
      {
        claimEntityId: CLAIM_MORE,
        spaceId: SPACE_2,
        name: 'A newly published claim',
        description: null,
        rankingScore: 2,
      },
      // Listed beside it in Crypto only, so the Governance space narrows the list and is offered.
      debateTag(CLAIM_SHARED, 'A claim both participants chose', SPACE_1, 2),
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    await waitFor(() => expect(screen.getByText('A newly published claim')).toBeInTheDocument());

    toggleFilter('Governance space');

    // The SPACE_1 row going is what says the filter landed — without it this would assert nothing.
    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
  });

  // A space can be picked while the gates are still passing everything. Once they reject it the
  // menu drops it, and leaving it selected keeps it going out on every request.
  it('lets go of a picked space the settled gates reject', async () => {
    mocks.publishableSpaceIds = null;
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    toggleFilter('Governance space');
    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());

    mocks.publishableSpaceIds = new Set([SPACE_1.replace(/-/g, '')]);
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() =>
      expect(within(queryFilterRow()!).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
    );
  });

  // GEO-2696: topics intersect now, and the menu answers "what appears alongside what I picked".
  // The pinned rows are the half geo-chat has no facet for, so the rule is applied here — the two
  // halves of one menu must not disagree about what a second topic does.
  //
  // Built so the old union rule and the new one differ: `Pinned only` shares no claim with Ethics,
  // so under union it stayed on offer and led to an empty list.
  it('offers only the topics that co-occur with the picked one', async () => {
    // The default tagged claim carries Governance and Ethics; this adds a pinned row carrying a
    // topic that appears on nothing else.
    //
    // `publishedEntity` stays in the list. The tagged claim's topics come off its entity now, where
    // the paged row used to carry them itself — so replacing the entities wholesale would take the
    // claim this test compares against with them.
    mocks.entities = [
      {
        ...sharedEntity(),
        relations: [
          { type: { id: TOPICS_PROPERTY_ID }, toEntity: { id: 'topic-pinned', name: 'Pinned only' }, isDeleted: false },
        ],
      },
      publishedEntity(),
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    await waitFor(() => expect(queryFilterPill('Pinned only')).toBeInTheDocument());

    toggleFilter('Ethics');

    // No claim carries both, so adding it could only ever empty the list.
    await waitFor(() => expect(queryFilterPill('Pinned only')).toBeNull());
    expect(getFilterPill('Ethics')).toHaveAttribute('aria-pressed', 'true');
  });

  // Not reachable by picking a topic and then a space it has nothing in: each menu is narrowed by
  // the other, so such a space is never on offer. It is reachable by the corpus moving under a
  // selection that was valid when it was made.
  it('lets go of a selected topic once the space no longer has claims for it', async () => {
    // A second claim in the Governance space, carrying no topics, so that once the space is picked
    // Ethics still narrows the list and the row still offers it.
    const untagged = { ...publishedEntity(CLAIM_FRESH, 'Another published claim'), relations: [] };
    mocks.entities = [sharedEntity(), publishedEntity(), untagged];
    mocks.debateTagClaims = [
      debateTag(),
      debateTag(CLAIM_SHARED, 'A claim both participants chose', SPACE_1, 2),
      debateTag(CLAIM_FRESH, 'Another published claim', SPACE_2, 3),
    ];
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    toggleFilter('Governance space');
    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
    toggleFilter('Ethics');
    await waitFor(() => expect(getFilterPill('Ethics')).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(screen.queryByText('Another published claim')).toBeNull());

    // The one Ethics claim in that space is answered, published elsewhere, or otherwise leaves the
    // candidate set, so the row stops naming the topic. Its topics come off the entity now.
    mocks.entities = [
      sharedEntity(),
      {
        ...publishedEntity(),
        relations: [
          { type: { id: TOPICS_PROPERTY_ID }, toEntity: { id: 'topic-gov', name: 'Governance' }, isDeleted: false },
        ],
      },
      untagged,
    ];
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    // Held, it would filter the list by a chip that is no longer in the row to unpick — and empty
    // it, since no claim carries Ethics any more.
    await waitFor(() => expect(queryFilterPill('Ethics')).toBeNull());
    expect(await screen.findByText('Another published claim')).toBeInTheDocument();
    expect(getFilterPill('Governance space')).toHaveAttribute('aria-pressed', 'true');
  });

  it('narrows the list to the selected space', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    // The shared claim sits in Crypto; the published one is in Governance space.
    toggleFilter('Crypto');

    // The filter may restart the gallery transition; wait for the retained claim to render.
    expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('A newly published claim')).toBeNull());
  });

  // Featured spaces plus the ones the viewer belongs to. The picker browses the whole published
  // corpus, so without this it offers claims from spaces the viewer has nothing to do with.
  it('drops claims from spaces outside the viewer’s allowed set', async () => {
    mocks.spaceAllowlist = new Set([SPACE_1.replace(/-/g, '')]);
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    // The shared claim sits in Crypto (allowed); the published one is in Governance space.
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('A newly published claim')).toBeNull());
  });

  // Applied to the All tab alone. The opponent's tab is bounded by one person's own responses, and
  // a debater's claims live in their personal space, which nobody else is a member of — narrowing
  // it by the viewer's own memberships emptied the tab, and zeroed its count, for everyone but the
  // debater who published the claims.
  it('keeps the opponent’s claims from spaces outside the viewer’s allowed set', async () => {
    mocks.claims = [sharedClaim()];
    mocks.spaceAllowlist = new Set([SPACE_2.replace(/-/g, '')]);
    mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    const tab = screen.getByRole('button', { name: /^Their positions/ });
    expect(within(tab).getByText('1')).toBeInTheDocument();
  });

  // Same reasoning, and the case that made it visible: a curator's page is trusted by the space it
  // was published in, so the claims on it are vouched for wherever they live. The other debater
  // saw the tab with nothing under it.
  it('keeps curated claims from spaces outside the viewer’s allowed set', async () => {
    mocks.recommendedSections = [{ id: 'block-1', name: 'Politics', claimIds: [CLAIM_MORE] }];
    mocks.recommendedEntities = [publishedEntity()];
    mocks.curatedIds = [CLAIM_MORE];
    mocks.spaceAllowlist = new Set([SPACE_1.replace(/-/g, '')]);
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showRecommended();

    // The published claim sits in Governance space, which the allowlist leaves out.
    expect(await screen.findByText('A newly published claim')).toBeInTheDocument();
    expect(screen.getByText('Politics')).toBeInTheDocument();
  });

  // A debate is published into the claim's home space by the acceptor, and editor rights on a
  // personal space belong to its owner alone — so a claim living in one can never carry a published
  // debate. Offering it spends a debate on a result that evaporates, which is worse than leaving it
  // out. Unlike the allowlist this is a property of the claim, so both debaters see the same answer.
  describe('when a claim’s home space could never receive the published debate', () => {
    it('leaves it out of the opponent’s tab, and out of the count', async () => {
      mocks.claims = [sharedClaim()];
      mocks.spaceTypes = { [SPACE_1]: 'PERSONAL' };
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
      const tab = screen.getByRole('button', { name: /^Their positions/ });
      expect(within(tab).getByText('0')).toBeInTheDocument();
    });

    it('leaves it out of the curated tab', async () => {
      mocks.recommendedSections = [{ id: 'block-1', name: 'Politics', claimIds: [CLAIM_MORE] }];
      mocks.recommendedEntities = [publishedEntity()];
      mocks.curatedIds = [CLAIM_MORE];
      mocks.spaceTypes = { [SPACE_2]: 'PERSONAL' };
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      // The section would have been the only one, so the tab has nothing left to head.
      await waitFor(() => expect(screen.queryByText('A newly published claim')).toBeNull());
      expect(screen.queryByText('Politics')).toBeNull();
    });

    it('leaves it out of the All tab', async () => {
      mocks.spaceTypes = { [SPACE_2]: 'PERSONAL' };
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showAllClaims();

      await waitFor(() => expect(screen.queryByText('A newly published claim')).toBeNull());
    });

    // A curated page holding some claims in a personal space and some in a public one keeps the
    // public ones. The filter is per claim, on that claim's own home space — a section drops out
    // only when every claim in it was unpublishable.
    it('keeps the publishable claims in a mixed section and drops only the rest', async () => {
      const PERSONAL_CLAIM = '019fedb8-6ca7-7f94-a077-8cd3be5a0a64';
      mocks.recommendedSections = [{ id: 'block-1', name: 'Politics', claimIds: [PERSONAL_CLAIM, CLAIM_MORE] }];
      mocks.recommendedEntities = [
        { ...publishedEntity(PERSONAL_CLAIM, 'A claim in someone’s own space'), spaces: [SPACE_1] },
        publishedEntity(),
      ];
      mocks.curatedIds = [PERSONAL_CLAIM, CLAIM_MORE];
      mocks.spaceTypes = { [SPACE_1]: 'PERSONAL' };
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showRecommended();

      expect(await screen.findByText('A newly published claim')).toBeInTheDocument();
      expect(screen.getByText('Politics')).toBeInTheDocument();
      expect(screen.queryByText('A claim in someone’s own space')).toBeNull();
    });

    // A debater publishes a claim into their own space; a curator later adds it to a shared one, so
    // it is named in both. The space ranking has no opinion between them — neither is in its table,
    // so the tie falls to array order — and picking the personal one would lose a claim that is
    // perfectly debatable in the public space, since the home space is what decides where the
    // debate is published.
    it('resolves a claim named in both a personal and a public space to the public one', async () => {
      const BOTH = '019fedb9-7db8-70a5-b188-9de4cf6b1b75';
      mocks.recommendedSections = [{ id: 'block-1', name: 'Politics', claimIds: [BOTH] }];
      mocks.recommendedEntities = [
        {
          ...publishedEntity(BOTH, 'A claim in two spaces'),
          // Personal space first, so array order alone would have picked it: neither id is in the
          // ranking table, so the tie falls through to order.
          spaces: [SPACE_1, SPACE_2],
          values: [
            { property: { id: NAME_PROPERTY }, spaceId: SPACE_1, value: 'A claim in two spaces' },
            { property: { id: NAME_PROPERTY }, spaceId: SPACE_2, value: 'A claim in two spaces' },
          ],
        },
      ];
      mocks.curatedIds = [BOTH];
      mocks.spaceTypes = { [SPACE_1]: 'PERSONAL' };
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showRecommended();

      // Resolving to the personal space would have filtered it out entirely.
      expect(await screen.findByText('A claim in two spaces')).toBeInTheDocument();
    });

    // Preston's refinement, on top of the space-type test: the authoritative constraint is the
    // set of spaces the acceptor is an *editor* of, which is the same set the publish sweep works
    // from. This catches an ordinary public space the acceptor simply does not edit — invisible to
    // the type test, and a debate there fails on-chain exactly as a personal space does.
    it('drops a claim from a public space the acceptor does not edit', async () => {
      mocks.claims = [sharedClaim()];
      mocks.spaceTypes = { [SPACE_1]: 'DAO' };
      mocks.publishableSpaceIds = new Set([SPACE_2.replace(/-/g, '')]);
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
    });

    it('keeps a claim from a space the acceptor does edit', async () => {
      mocks.claims = [sharedClaim()];
      mocks.spaceTypes = { [SPACE_1]: 'DAO' };
      mocks.publishableSpaceIds = new Set([SPACE_1.replace(/-/g, '')]);
      mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    });

    // The two gates fail differently, which is why both are kept. With the editor list unknown,
    // the type test still rules out the case that actually caused the incident.
    it('still drops a personal-space claim when the editor list is unknown', async () => {
      mocks.claims = [sharedClaim()];
      mocks.spaceTypes = { [SPACE_1]: 'PERSONAL' };
      mocks.publishableSpaceIds = null;
      render(<DebateRematchPageClient sessionId="rematch-1" />);

      await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
    });

    it('keeps a claim in a DAO space, which the acceptor can publish into', async () => {
      mocks.claims = [sharedClaim()];
      mocks.spaceTypes = { [SPACE_1]: 'DAO' };
      mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    });

    // Same convention as the allowlist: filtering on a half-resolved lookup would list the claim
    // and then pull it back out from under the viewer.
    it('keeps a claim whose space type has not resolved yet', async () => {
      mocks.claims = [sharedClaim()];
      mocks.spaceTypes = {};
      mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    });
  });

  // Listing a pool and trimming it once the allowlist lands means claims appear and then vanish
  // under the viewer. The All tab, which the allowlist narrows, waits for it. The other two don't
  // narrow on it any more, so they have nothing to wait for — and the opponent's list arriving in
  // one round trip is the whole point of not holding it behind a lookup it doesn't use.
  it('holds the browsed list, but not the opponent’s, while the allowlist is still resolving', async () => {
    mocks.spaceAllowlist = null;
    mocks.allowlistLoading = true;
    mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: /^Their positions/ })).getByText('1')).toBeInTheDocument();

    await showAllClaims();
    await waitFor(() => expect(screen.queryByText('A newly published claim')).toBeNull());
  });

  // A new response from the opponent adds an id to the list, and the lookups keyed on that list
  // start over. Dropping the tab to nothing — and its count to zero — while they catch up read as
  // the opponent's positions vanishing every time they took another one.
  it('keeps the opponent’s list and count up while a new response is being looked up', async () => {
    const FRESH = '019fedb7-5b96-7e83-9f66-7bc2ad4f9953';
    mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();

    // The graph reports another side; the id-keyed lookups are back in flight.
    mocks.positions = [...mocks.positions, position('profile-remote', FRESH, SPACE_1, true)];
    mocks.browsedLookupLoading = true;
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    const tab = screen.getByRole('button', { name: /^Their positions/ });
    expect(within(tab).getByText('1')).toBeInTheDocument();

    // They land, and the new claim joins the list.
    mocks.browsedLookupLoading = false;
    mocks.entities = [...mocks.entities, { ...sharedEntity(), id: FRESH, name: 'A claim Salina just answered' }];
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByText('A claim Salina just answered')).toBeInTheDocument();
    expect(within(tab).getByText('2')).toBeInTheDocument();
  });

  // Same for the session's exclusions: the source debate's claim and a recently rejected one are
  // known only once geo-chat answers for the opponent's ids, and listing them first would flash.
  it('holds the opponent’s list until the session’s exclusions are known', async () => {
    mocks.browsedLookupLoading = true;
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.queryByText('A claim both participants chose')).toBeNull();
  });

  // A lookup that settles without an answer must not leave the picker permanently empty.
  it('falls through to the unfiltered list when the allowlist lookup comes back empty', async () => {
    mocks.spaceAllowlist = null;
    mocks.allowlistLoading = false;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(await screen.findByText('A newly published claim')).toBeInTheDocument();
  });

  it('searches claim text, and keeps searching across a tab switch', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search claims and topics' }), {
      target: { value: 'newly published' },
    });

    // The Claims tab searches on the server now, so the term narrows the list a round trip later
    // rather than on the same frame.
    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();

    // The opponent's tab is their own positions, fetched by id and filtered here rather than by a
    // query — so the term carries across the switch and narrows that list too, keeping what matches
    // and dropping what does not.
    fireEvent.click(screen.getByRole('button', { name: /^Their positions/ }));
    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
  });

  // Following a link to the entity page would navigate out of the app shell and abandon the live
  // session, so the claim opens beside the picker instead.
  it('opens a claim in the side panel rather than navigating to it', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();

    const claim = screen.getByText('A claim both participants chose');
    expect(claim.closest('a')).toBeNull();

    fireEvent.click(claim);

    expect(mocks.openSidePanel).toHaveBeenCalledWith(CLAIM_SHARED, SPACE_1, false, { forceRequestedSpace: true });
  });

  // geo-chat now carries readiness on the rematch claims themselves — the rows the picker already
  // asked for. The per-space lookup used to cost one request per space on screen; when the rematch
  // response has the answer, that fan-out must not run at all.
  describe('when the rematch response carries readiness', () => {
    it('skips the per-space lookup when the rematch response carries readiness', async () => {
      mocks.claims = [{ ...sharedClaim(), viewer_debate_ready: true, readiness_disabled_reason: null }];
      // Left empty on purpose: if the card read this the switch would be off.
      mocks.claimReadiness = [];

      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();

      expect(mocks.perSpaceReadinessGroups.every(groups => groups.length === 0)).toBe(true);
    });

    // The per-space lookup used to be what retained the gateway's space scopes, and
    // `debate.claims_changed` is delivered per space: skip the lookup without keeping the scopes
    // and the opponent's responses only ever show up after a reconnect.
    //
    // Every list's spaces, not the visible tab's — keyed on the tab, switching tabs dropped the
    // scopes the other lists depend on — plus both participants' personal spaces, which is where a
    // debater's own claims live and the only way to hear about their *first* position: the tab is
    // empty then, so there is no claim to derive a scope from.
    it('holds a gateway scope on every list’s spaces and both debaters’ own', async () => {
      mocks.claims = [{ ...sharedClaim(), viewer_debate_ready: true, readiness_disabled_reason: null }];
      mocks.claimReadiness = [];

      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showOpponentClaims();
      const scoped = () => mocks.gatewaySpaceScopes.filter(scope => scope.enabled).at(-1)?.spaceIds;
      // The opponent's tab: their claims' space and both debaters' own.
      expect(scoped()).toEqual([SPACE_1, 'profile-local', 'profile-remote']);

      // The All tab brings its own claims' space with it. The scope follows the tab now, because
      // every source is tab-gated — Featured always was, and GEO-2771 put All on the same footing
      // by replacing the index query, which ran on every tab and so kept its spaces scoped from
      // anywhere. Nothing is lost by the narrowing: a scope exists to have updates pushed for rows
      // on screen, and these rows are not.
      await showAllClaims();
      expect(scoped()).toEqual([SPACE_1, SPACE_2, 'profile-local', 'profile-remote']);
    });
  });

  // geo-chat answers the browsed lookup in id-sorted batches, so a list laid out in response order
  // would reshuffle every time a new page's ids landed in the middle of the sorted range.
  it('keeps the All tab in the order the tag ranked the claims', async () => {
    const FIRST = '019fedb4-3f74-7c61-8d44-5fa08b1e7a01';
    const SECOND = '019fedb4-3f74-7c61-8d44-5fa08b1e7a02';
    const THIRD = '019fedb4-3f74-7c61-8d44-5fa08b1e7a03';
    // Ranked by the graph now rather than paged by geo-chat, and `fetchTaggedClaims` has already
    // sorted before this list sees it — so what is pinned here is that nothing downstream re-sorts,
    // which is the same guarantee the paged version needed.
    mocks.debateTagClaims = [
      debateTag(FIRST, 'Ordered claim one'),
      debateTag(SECOND, 'Ordered claim two'),
      debateTag(THIRD, 'Ordered claim three'),
    ];
    mocks.entities = [
      sharedEntity(),
      publishedEntity(FIRST, 'Ordered claim one'),
      publishedEntity(SECOND, 'Ordered claim two'),
      publishedEntity(THIRD, 'Ordered claim three'),
    ];
    mocks.savedClaims = [];
    mocks.claims = [
      { ...sharedClaim(), shared_preference: false, claim: claimSummary(THIRD, 'Ordered claim three') },
      { ...sharedClaim(), shared_preference: false, claim: claimSummary(FIRST, 'Ordered claim one') },
    ];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    const names = screen.getAllByText(/^Ordered claim/).map(element => element.textContent);
    expect(names).toEqual(['Ordered claim one', 'Ordered claim two', 'Ordered claim three']);
  });

  // GEO-2684. This page's sticky block is its own implementation rather than the hub's shared
  // helper, so nothing else covers it. Its tabs scroll with the page, unlike the panel's, which is
  // why they are pinned alongside the filters — pinning the filters alone would float them over a
  // tab strip sliding past behind them.
  it('pins the tabs, filters and search together, leaving the list to scroll', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    const pinned = screen.getByRole('textbox', { name: 'Search claims and topics' }).closest('.sticky');
    expect(pinned).not.toBeNull();
    expect(pinned?.className).toContain('top-0');

    // The tab strip rides in the same block rather than scrolling out from under the controls.
    expect(screen.getByRole('button', { name: 'Explore' }).closest('.sticky')).toBe(pinned);
    expect(screen.getByRole('group', { name: 'Filter claims' }).closest('.sticky')).toBe(pinned);

    // And the list is outside it, or it would be pinned too and never scroll. Anchored on a claim
    // row: the scroll sentinel used to stand for the list here, and nothing pages any more.
    expect(screen.getByText('A newly published claim').closest('.sticky')).toBeNull();
  });

  // Leaving is not the only way out. The other person leaving ends the session too, and it reaches
  // this page as a status change with no mutation of ours behind it — so a header that only knew
  // about our own Leave button rebuilt itself in the render before the redirect landed.
  it('tells the header it is on its way out however the session ended', async () => {
    for (const status of ['ended', 'expired'] as const) {
      mocks.session = session({ status });
      const { unmount } = render(<DebateRematchPageClient sessionId="rematch-1" />);

      expect(screen.getByTestId('rematch-pair-header')).toHaveAttribute('data-exiting', 'true');
      unmount();
    }
  });

  // And a request being accepted, which walks the pair into the debate room.
  it('tells the header it is on its way out when the session converts to a debate', async () => {
    mocks.session = session({ status: 'converted', converted_debate_id: 'debate-9' });
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByTestId('rematch-pair-header')).toHaveAttribute('data-exiting', 'true');
  });

  // The ordinary case stays ordinary: nothing is exiting, so nothing is frozen.
  it('does not tell the header it is exiting while the session is live', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByTestId('rematch-pair-header')).not.toHaveAttribute('data-exiting');
  });

  // This page is a `fixed inset-0` layer over the whole app, and Leave is the only way off it.
  // Moving it into the pair header put it behind `session && currentUserId` for a release —
  // signed out, mid identity exchange, or on a failed session lookup the picker covered the screen
  // with no exit at all.
  it('draws Leave even when there is no pair to draw', async () => {
    mocks.session = null;
    mocks.sessionLoading = true;
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.queryByTestId('rematch-pair-header')).toBeNull();
    expect(screen.getByRole('button', { name: 'Leave' })).toBeInTheDocument();
  });

  // GEO-2992. The unmute control used to live in a 200px dock fixed to the bottom-right of the
  // viewport — outside the content column, and a scroll away from everything the viewer was reading.
  // Keep it above the tabs in the reading order; the full cards now scroll naturally.
  it('places the full pair header above the sticky claim filters', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    const header = screen.getByTestId('rematch-pair-header');
    const pinned = screen.getByRole('textbox', { name: 'Search claims and topics' }).closest('.sticky');
    expect(header.closest('.sticky')).toBeNull();
    expect(pinned).not.toBeNull();

    // Inside the column, not floating over the viewport: the dock's `fixed` shell is gone.
    expect(header.closest('main')).not.toBeNull();
    expect(header.closest('.fixed')).toBe(header.closest('[data-rematch-scroll]'));

    // Above the tabs, which is the reading order the header is for: who you are with, then what
    // you can pick.
    const tabs = screen.getByRole('button', { name: 'Explore' });
    expect(header.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // GEO-2863 promoted the hub's "My positions" out of Explore's source menu and into a tab of its
  // own; this does the same here, so the two surfaces name the same lists the same way.
  it('gives the viewer’s own positions a tab rather than a source', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    const positions = screen.getByRole('button', { name: /^My positions/ });
    expect(positions).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(positions);
    await settleTabSwap();

    expect(screen.getByRole('button', { name: /^My positions/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Explore' })).toHaveAttribute('aria-pressed', 'false');
    // And it is no longer reachable as a source, from Explore or anywhere else.
    expect(screen.queryByRole('button', { name: 'My positions' })).toBeNull();
  });

  // The tab draws the same list the source did — the viewer's own side of the lookup the opponent's
  // tab reads — so the promotion is a move, not a rewrite.
  it('lists the claims the viewer holds a side on under My positions', async () => {
    mocks.positions = [
      position('profile-local', CLAIM_SHARED, SPACE_1, true),
      position('profile-remote', CLAIM_MORE, SPACE_1, false),
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMyPositions();

    expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
    // `waitFor`: the tab the picker landed on lists Salina's claim, and leaves on an exit animation.
    await waitFor(() => expect(screen.queryByText('A newly published claim')).toBeNull());
  });

  // The hub panel's tab row, reused (GEO-2992): two surfaces doing the same job had two different
  // tab treatments.
  // GEO-3148: whose positions each tab lists, said on the tab. The opponent's name is in the header,
  // with their face next to it, so a fixed label keeps the strip from reflowing when the name lands.
  it('names the tabs for whose positions they list, in the hub panel\u2019s styles', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    const matches = await screen.findByRole('button', { name: /^Matches/ });
    await waitFor(() => expect(matches).toHaveAttribute('aria-pressed', 'true'));
    const theirs = screen.getByRole('button', { name: /^Their positions/ });
    const mine = screen.getByRole('button', { name: /^My positions/ });
    const explore = screen.getByRole('button', { name: 'Explore' });
    expect(screen.queryByRole('button', { name: /^Lobby/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Positions/ })).toBeNull();

    expect(matches.className).toContain('text-quoteMedium');
    expect(matches.className).toContain('text-text');
    for (const tab of [theirs, mine, explore]) expect(tab.className).toContain('text-grey-04');

    // The active tab draws its own 1px marker over the row's baseline rule.
    expect(matches.querySelector('span.h-px.bg-text')).not.toBeNull();
    expect(explore.querySelector('.bg-text')).toBeNull();

    // And each tells the warehouse which tab was clicked.
    expect(theirs).toHaveAttribute('data-geo-analytics-label', 'Debate rematch Their positions tab');
    expect(theirs).toHaveAttribute('data-geo-analytics-intent', 'navigate_debate_rematch');
  });

  // The paging skeleton and the sentinel it followed are both gone (GEO-2771): the tag hands the
  // list over whole, so there is never a next page to wait on. Pinned as their absence, because
  // leaving either behind would page a corpus nothing reads.
  /**
   * GEO-2771. The All source is the graph's Debate tag, not geo-chat's paged corpus.
   *
   * What stays merged into it is the session's own: saved, opponent and curated rows, tag or no
   * tag. Those three are already exceptions to whatever the corpus is, and a rematch that dropped
   * the very claim the pair had been arguing — because nobody had tagged it — is the one failure
   * this list cannot afford.
   */
  it('reads the Debate tag, not Featured’s', async () => {
    // Two tags, two catalogs, two claims. The row's text comes from the *entity*, so each needs one.
    const ONLY_FEATURED = '019fedc3-4444-7000-8000-000000000004';
    mocks.featuredClaims = [debateTag(ONLY_FEATURED, 'Only featured')];
    mocks.debateTagClaims = [debateTag()];
    mocks.entities = [sharedEntity(), publishedEntity(), publishedEntity(ONLY_FEATURED, 'Only featured')];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(mocks.taggedClaimsAskedFor).toContain('55c95b2626f8482cb9739ea99dfde438');
    // `waitFor`, because the picker animates the outgoing list out and jsdom never finishes an
    // exit animation — Featured's row is still mounted on the tick the source changes.
    await waitFor(() => expect(screen.queryByText('Only featured')).toBeNull());
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
  });

  // Every other entity lookup on this page is gated by the source that shows its rows. Ungated, this
  // one fanned out graph batches behind the opponent's tab and Recommended, which never list them.
  it('does not hydrate the saved claims on tabs that do not show them', async () => {
    mocks.positions = [];
    // The All tab is the Debate tag and nothing else now (GEO-2798). What the merge used to put
    // there — the session's own claims — has to be tagged to be there, which is what the default
    // corpus says: the claim both debaters answered, and a published one they have not.
    mocks.debateTagClaims = [
      {
        claimEntityId: CLAIM_SHARED,
        spaceId: SPACE_1,
        name: 'A claim both participants chose',
        description: null,
        rankingScore: 2,
      },
      {
        claimEntityId: CLAIM_MORE,
        spaceId: SPACE_2,
        name: 'A newly published claim',
        description: null,
        rankingScore: 1,
      },
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(mocks.entityIdLookups.flat()).not.toContain(CLAIM_SHARED);
  });

  // GEO-2798 review. This asserted GEO-2771's "nothing pages" behaviour, which stopped being true
  // when the All source moved onto the paged tagged query — and it asked for `claims-scroll-sentinel`
  // where this page renders `rematch-claims-scroll-sentinel`, so it passed whatever the picker did.
  // Both halves now, since either alone reads as correct: a page to fetch, and a last page.
  it('pages the tagged list when the sentinel comes into view', async () => {
    mocks.taggedHasNextPage = true;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(screen.getByTestId('rematch-claims-scroll-sentinel')).toBeInTheDocument();

    act(() => mocks.observerTriggers.forEach(trigger => trigger()));

    expect(mocks.fetchNextTaggedPage).toHaveBeenCalled();
  });

  it('places no sentinel once the tagged list has no page left', async () => {
    mocks.taggedHasNextPage = false;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(screen.queryByTestId('rematch-claims-scroll-sentinel')).toBeNull();
  });

  // GEO-2647. A shared preference used to be pinned to the top of the All tab, which put it ahead
  // of what the viewer had typed and pushed their search results down. Matched claims stay
  // legible without the pin — they are the ones offering "Request debate", and the Matches tab
  // lists them on their own.
  it('leaves a matched claim where the ranking put it rather than pinning it first', async () => {
    const FIRST = '019fedb4-3f74-7c61-8d44-5fa08b1e7a01';
    const SECOND = '019fedb4-3f74-7c61-8d44-5fa08b1e7a02';
    const MATCHED = '019fedb4-3f74-7c61-8d44-5fa08b1e7a03';
    mocks.debateTagClaims = [
      debateTag(FIRST, 'Ordered claim one'),
      debateTag(SECOND, 'Ordered claim two'),
      debateTag(MATCHED, 'Ordered claim three'),
    ];
    mocks.entities = [
      sharedEntity(),
      publishedEntity(FIRST, 'Ordered claim one'),
      publishedEntity(SECOND, 'Ordered claim two'),
      publishedEntity(MATCHED, 'Ordered claim three'),
    ];
    mocks.savedClaims = [];
    // The last of the three is the one both participants have answered.
    mocks.claims = [{ ...sharedClaim(), shared_preference: true, claim: claimSummary(MATCHED, 'Ordered claim three') }];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    const names = screen.getAllByText(/^Ordered claim/).map(element => element.textContent);
    expect(names).toEqual(['Ordered claim one', 'Ordered claim two', 'Ordered claim three']);
  });

  it('marks the requester as entering the debate before routing into the room', async () => {
    mocks.session = session({ status: 'converted', converted_debate_id: 'debate-9' });

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE_1}/debates/debate-9`));
    expect(mocks.markEnteringDebate).toHaveBeenCalledWith('debate-9');
    expect(mocks.markEnteringDebate.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.replace.mock.invocationCallOrder[0]!
    );
  });

  // GEO-3149. Every tab on the picker sees the conversion; only one may walk into the room.
  describe('with the picker open in more than one tab', () => {
    afterEach(() => {
      delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
    });

    it('stays put and offers the way in when another tab already took the debate', async () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      localStorage.setItem(
        'geo:debate-tab-claim:debate:debate-9',
        JSON.stringify({ tabId: 'the-other-tab', at: Date.now() })
      );
      mocks.session = session({ status: 'converted', converted_debate_id: 'debate-9' });

      render(<DebateRematchPageClient sessionId="rematch-1" />);

      expect(
        await screen.findByText('Your debate is open in another tab.', {}, { timeout: 3_000 })
      ).toBeInTheDocument();
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(mocks.markEnteringDebate).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Open it here' }));
      expect(mocks.markEnteringDebate).toHaveBeenCalledWith('debate-9');
      expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE_1}/debates/debate-9`);
    });

    it('walks in from the focused tab even when another tab claimed the debate', async () => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      localStorage.setItem(
        'geo:debate-tab-claim:debate:debate-9',
        JSON.stringify({ tabId: 'the-other-tab', at: Date.now() })
      );
      mocks.session = session({ status: 'converted', converted_debate_id: 'debate-9' });

      render(<DebateRematchPageClient sessionId="rematch-1" />);

      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE_1}/debates/debate-9`));
      expect(screen.queryByText('Your debate is open in another tab.')).not.toBeInTheDocument();
    });
  });

  // geo-chat stores `debates` as the source space of every room session and every profile
  // challenge. It is a sentinel, so routing on it 404s; the claim carries the real space.
  it('routes to the claim space when the session has no real source space', async () => {
    mocks.session = session({
      status: 'converted',
      converted_debate_id: 'debate-9',
      source_space_id: 'debates',
      request: {
        id: 'request-1',
        status: 'accepted',
        claim: claimSummary(CLAIM_SHARED, 'A claim both participants chose'),
        requester_user_id: 'user-remote',
        recipient_user_id: 'user-local',
        requester_position: false,
        recipient_position: true,
        turn_format_id: 'standard',
        created_at: '2026-07-10T10:00:00.000Z',
        expires_at: '2026-07-10T10:02:00.000Z',
      },
    });

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE_1}/debates/debate-9`));
  });

  // The component is reused across sessions rather than remounted, so a remembered space has to
  // name the session it came from.
  it('will not send one session to the space another session was about', async () => {
    mocks.session = session({
      request: {
        id: 'request-1',
        status: 'accepted',
        claim: claimSummary(CLAIM_SHARED, 'A claim both participants chose'),
        requester_user_id: 'user-remote',
        recipient_user_id: 'user-local',
        requester_position: false,
        recipient_position: true,
        turn_format_id: 'standard',
        created_at: '2026-07-10T10:00:00.000Z',
        expires_at: '2026-07-10T10:02:00.000Z',
      },
    });
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);

    // A different session, converted, with nothing of its own to resolve a space from.
    mocks.session = session({
      id: 'rematch-2',
      status: 'converted',
      converted_debate_id: 'debate-9',
      source_space_id: 'debates',
      request: null,
    });
    rerender(<DebateRematchPageClient sessionId="rematch-2" />);

    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('stays put rather than routing somewhere that cannot exist', async () => {
    mocks.session = session({
      status: 'converted',
      converted_debate_id: 'debate-9',
      source_space_id: 'debates',
      request: null,
    });

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(mocks.replace).not.toHaveBeenCalled();
  });

  // A backend that predates the fields answers `undefined`, and the picker must keep working
  // exactly as before against it.
  it('falls back to the per-space lookup when the rematch response has no readiness', async () => {
    mocks.claimReadiness = [
      { claim_entity_id: CLAIM_SHARED, viewer_debate_ready: true, readiness_disabled_reason: null },
    ];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(mocks.perSpaceReadinessGroups.some(groups => groups.length > 0)).toBe(true);
  });

  // Waiting for geo-chat to echo the response back would leave the side you just picked
  // unhighlighted and Request debate missing for seconds.
  it('reflects a just-picked side and offers the debate straight away', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: null, position_label: null },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();

    const card = screen.getByText('A claim both participants chose').closest('article');
    expect(within(card!).getByRole('button', { name: /^Agree/ })).toHaveAttribute('aria-pressed', 'true');
  });

  // geo-chat rejects a request for a claim it has no position for — "respond to this claim before
  // requesting a rematch" — so the request waits for geo-chat's copy, not the optimistic one.
  // GEO-2697: it waits as a pending button rather than by hiding, so the wait sits on the control
  // it is blocking instead of beside a button that isn't on screen.
  it('holds the request unpressable until geo-chat has the position it will be validated against', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: null, position_label: null },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    // Needed since the Featured tab landed: this asserts the control is *present*, so the claim
    // has to actually render. The version this replaces only checked for absence, which a tab
    // showing no claims satisfies for free.
    await showOpponentClaims();

    const button = screen.getByRole('button', { name: 'Publishing your position…' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    // The old separate spinner line is gone: there is one element, not a message beside a gap.
    expect(screen.queryByRole('button', { name: 'Request debate' })).not.toBeInTheDocument();
  });

  // Request errors are rendered on the claim card that initiated the mutation.
  it('reports a refused request on the card it was sent from', async () => {
    // Through the press, so the claim the error is keyed to is the one the mutation was actually
    // sent for — `variables` is react-query's record of that call, not a value this test picks.
    mocks.mutate.mockImplementation((variables: { claim_id: string; source_space_id: string }) => {
      mocks.requestVariables = variables;
    });
    mocks.requestError = new Error('respond to this claim before requesting a rematch');
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();

    const card = screen.getByText('A claim both participants chose').closest('article');
    fireEvent.click(within(card!).getByRole('button', { name: 'Request debate' }));
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(mocks.requestVariables?.claim_id).toBe(CLAIM_SHARED);
    expect(within(card!).getByRole('alert')).toHaveTextContent('respond to this claim before requesting a rematch');
    // One report, not one per surface.
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  // The shared mutation must not expose one claim's error on other cards — and the card it belongs
  // to can leave the list (a tab swap, a search, a filter), so the page keeps the fallback rather
  // than letting the message go down with it.
  it('keeps a refusal on the page when its card is not on screen', async () => {
    mocks.requestError = new Error('respond to this claim before requesting a rematch');
    mocks.requestVariables = { claim_id: 'a-claim-this-tab-does-not-show', source_space_id: SPACE_1 };
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();

    const card = screen.getByText('A claim both participants chose').closest('article');
    expect(within(card!).queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('respond to this claim before requesting a rematch');
  });

  describe('a refusal for a claim in a collapsed section', () => {
    const REFUSAL = 'respond to this claim before requesting a rematch';

    function recordRequests() {
      mocks.mutate.mockImplementation((variables: { claim_id: string; source_space_id: string }) => {
        mocks.requestVariables = variables;
      });
    }

    function requestFrom(claimName: string) {
      const card = screen.getByText(claimName).closest('article');
      fireEvent.click(within(card!).getByRole('button', { name: 'Request debate' }));
    }

    function expectOneRefusalOnItsCard(claimName: string) {
      const card = screen.getByText(claimName).closest('article');
      expect(within(card!).getByRole('alert')).toHaveTextContent(REFUSAL);
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    }

    function expectOneRefusalOnThePage() {
      const alerts = screen.getAllByRole('alert');
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toHaveTextContent(REFUSAL);
      expect(alerts[0].closest('article')).toBeNull();
    }

    beforeEach(() => {
      mocks.recommendedSections = [
        { id: 'block-1', name: 'Geopolitics & chips', claimIds: [CLAIM_SHARED] },
        { id: 'block-2', name: 'Open weight AI', claimIds: [CLAIM_MORE] },
      ];
      mocks.recommendedEntities = [sharedEntity(), publishedEntity()];
    });

    it('shows it on the page when its Recommended section was collapsed first', async () => {
      recordRequests();
      const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showRecommended();

      requestFrom('A claim both participants chose');
      fireEvent.click(screen.getByRole('button', { name: /Geopolitics & chips/ }));
      mocks.requestError = new Error(REFUSAL);
      view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

      expect(mocks.requestVariables?.claim_id).toBe(CLAIM_SHARED);
      expect(screen.queryByText('A claim both participants chose')).toBeNull();
      expectOneRefusalOnThePage();
    });

    it('moves it back onto the card, once, when the section is reopened', async () => {
      recordRequests();
      const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showRecommended();

      requestFrom('A claim both participants chose');
      const toggle = screen.getByRole('button', { name: /Geopolitics & chips/ });
      fireEvent.click(toggle);
      mocks.requestError = new Error(REFUSAL);
      view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      fireEvent.click(toggle);

      expectOneRefusalOnItsCard('A claim both participants chose');
    });

    it('keeps it on the card, once, while the section stays open', async () => {
      recordRequests();
      const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showRecommended();

      requestFrom('A claim both participants chose');
      mocks.requestError = new Error(REFUSAL);
      view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

      expectOneRefusalOnItsCard('A claim both participants chose');
    });

    it('is not moved to the page by collapsing a different section', async () => {
      recordRequests();
      const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await showRecommended();

      requestFrom('A claim both participants chose');
      fireEvent.click(screen.getByRole('button', { name: /Open weight AI/ }));
      mocks.requestError = new Error(REFUSAL);
      view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

      expectOneRefusalOnItsCard('A claim both participants chose');
    });

    describe('in the already-debated section', () => {
      beforeEach(() => {
        mocks.recommendedSections = [];
        mocks.recommendedEntities = [];
        mocks.claims = [{ ...sharedClaim(), previously_debated: true }];
      });

      const toggle = () => screen.getByRole('button', { name: /Already debated with Salina/ });

      it('shows it on the page when the section was closed again first', async () => {
        recordRequests();
        const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
        await showOpponentClaims();

        fireEvent.click(toggle());
        await waitFor(() => expect(screen.getByRole('button', { name: 'Request debate' })).toBeEnabled());
        requestFrom('A claim both participants chose');
        fireEvent.click(toggle());
        mocks.requestError = new Error(REFUSAL);
        view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

        expect(mocks.requestVariables?.claim_id).toBe(CLAIM_SHARED);
        expect(toggle()).toHaveAttribute('aria-expanded', 'false');
        expectOneRefusalOnThePage();

        fireEvent.click(toggle());
        expectOneRefusalOnItsCard('A claim both participants chose');
      });

      it('keeps it on the card, once, while the section is open', async () => {
        recordRequests();
        const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
        await showOpponentClaims();

        fireEvent.click(toggle());
        await waitFor(() => expect(screen.getByRole('button', { name: 'Request debate' })).toBeEnabled());
        requestFrom('A claim both participants chose');
        mocks.requestError = new Error(REFUSAL);
        view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

        expectOneRefusalOnItsCard('A claim both participants chose');
      });
    });
  });

  it('keeps a refusal for the same claim in another space off this card', async () => {
    mocks.requestError = new Error('Other space request failed');
    mocks.requestVariables = { claim_id: CLAIM_SHARED, source_space_id: 'another-space' };
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();
    const card = screen.getByText('A claim both participants chose').closest('article');
    expect(within(card!).queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Other space request failed');
  });

  // GEO-2652. The wait is real — a publish, an index and a notification — so it is named rather
  // than left as an inert control. A disabled button nobody is focused on announces nothing, so the
  // wait is still a `status` for screen readers even though it is no longer drawn as one.
  it('announces what it is waiting for while the position is being confirmed', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: null, position_label: null },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(screen.getByRole('status')).toHaveTextContent('Publishing your position…');
  });

  // The machine's own signal that this is running long, and a different phase: `delayed` is only
  // reached after the publish succeeded, so the label stops claiming to be publishing. It matters
  // more now that it is the button's own text — under GEO-2687 it can sit there for half a minute.
  it('says the wait is running long on the button itself', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: null, position_label: null },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    mocks.responseIndexingDelayed = true;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(screen.getByRole('button', { name: 'Still confirming your position…' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Still confirming your position…');
  });

  // The point of the ticket: one element, not two. Asserted across the transition rather than on
  // a settled render — the same DOM node has to go from pending to pressable, which is what
  // distinguishes this from a spinner disappearing and a button appearing somewhere else.
  it('turns the same button pressable once the position settles', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: null, position_label: null },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    const pending = screen.getByRole('button', { name: 'Publishing your position…' });
    expect(pending).toBeDisabled();

    // geo-chat catches up with the side already on screen. The graph is deliberately left
    // behind: that is the whole point of the gate moving off it (GEO-2808).
    mocks.optimisticResponses.delete(CLAIM_SHARED);
    mocks.positions = [
      position('profile-local', CLAIM_SHARED, SPACE_1, true),
      position('profile-remote', CLAIM_SHARED, SPACE_1, false),
    ];
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: true, position_label: 'Agree' },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    const settled = await screen.findByRole('button', { name: 'Request debate' });
    expect(settled).toBeEnabled();
    expect(settled).not.toHaveAttribute('aria-busy');
    expect(screen.queryByRole('status')).toBeNull();
    // Same node — not a second control that replaced the first.
    expect(settled).toBe(pending);
  });

  // And nothing is said before the viewer has taken a side — there is nothing being confirmed, so a
  // spinner would be claiming work that is not happening.
  it('says nothing while the viewer has taken no side', async () => {
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.queryByText('Publishing your position…')).not.toBeInTheDocument();
  });

  it('sends the request once geo-chat agrees with the side on screen', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: true, position_label: 'Agree' },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMatches();

    const request = await screen.findByRole('button', { name: 'Request debate' });
    expect(request).toBeEnabled();
    fireEvent.click(request);
    expect(mocks.mutate).toHaveBeenCalled();
  });

  /**
   * GEO-2808, and the point of the change. geo-chat is the only thing that can reject an early
   * request, and since #2348 it learns the position while the write is still in flight — so once it
   * agrees there is nothing left to wait for, however far behind the indexer is.
   *
   * The graph is deliberately given *nothing* here: under the old gate this rendered
   * "Publishing your position…" and stayed there for `web.write.entity_response` (p50 9.9s).
   */
  it('opens the request as soon as geo-chat agrees, without waiting for the graph', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: true, position_label: 'Agree' },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    // The indexer has not seen the viewer's side at all.
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    const request = await screen.findByRole('button', { name: 'Request debate' });
    expect(request).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Publishing your position…' })).not.toBeInTheDocument();
    fireEvent.click(request);
    expect(mocks.mutate).toHaveBeenCalled();
  });

  /**
   * Reported from the browser after the previous fix: the position stays, but the Request debate
   * button does not.
   *
   * One snapshot, two thresholds. `optimisticResponse` goes undefined outside
   * `reconciling`/`delayed`, while the card treats anything but `idle` as still in flight — so at
   * `indexed` the pill stays lit and the gate sees nothing. With geo-chat not having echoed the
   * write yet, `opposing` collapsed and unmounted the footer under a pill that was still on. The
   * button did not change label; it left.
   */
  it('keeps the request control mounted while the snapshot sits at indexed', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          // geo-chat has not echoed the viewer's write back yet.
          { user_id: 'user-local', position: null, position_label: null },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
    // The snapshot has reached `indexed`: the card still treats that as in flight, while
    // `optimisticResponse` has already gone undefined.
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    mocks.responseIndexingStatus = 'indexed';
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    const card = screen.getByText('A claim both participants chose').closest('article')!;
    expect(within(card).getByRole('button', { name: /^Agree/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Publishing your position…' })).toBeDisabled();
  });

  /**
   * Reported from the browser: take a position, it says publishing, then the position itself
   * disappears and does not come back — until you answer a second time, which sticks.
   *
   * The card falls back to `readiness.viewer_response` the moment the indexing snapshot clears, and
   * that field was built from `claim.participants` — sides the assembly upstream had already
   * overwritten with the graph's. So the fallback was an indexer that had not caught up, and the
   * viewer's own side vanished for as long as it took (p95 48.6s). The second answer worked because
   * by then the first had landed.
   */
  it('keeps the viewer side on the card when the optimistic answer clears before the graph', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: true, position_label: 'Agree' },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    // The indexer has nothing for the viewer, which is the state that used to blank the pill.
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    const card = () => screen.getByText('A claim both participants chose').closest('article')!;
    expect(within(card()).getByRole('button', { name: /^Agree/ })).toHaveAttribute('aria-pressed', 'true');

    // The mutation settles and the optimistic answer goes away. geo-chat still holds the side.
    mocks.optimisticResponses.delete(CLAIM_SHARED);
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(within(card()).getByRole('button', { name: /^Agree/ })).toHaveAttribute('aria-pressed', 'true');
  });

  /**
   * The optimistic answer clears when the mutation settles, and the graph is still ten seconds
   * behind it. A gate that fell back to the graph there shut again and re-announced a publish that
   * had already landed — the control flickered ready → publishing → ready.
   *
   * Asserted across the transition rather than on a settled render: both ends were already green,
   * and it is the middle that was wrong.
   */
  it('stays pressable when the optimistic answer clears before the graph catches up', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: true, position_label: 'Agree' },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(await screen.findByRole('button', { name: 'Request debate' })).toBeEnabled();

    // The mutation settles. geo-chat still holds the side; the indexer still does not.
    mocks.optimisticResponses.delete(CLAIM_SHARED);
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: 'Request debate' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Publishing your position…' })).not.toBeInTheDocument();
  });

  /**
   * geo-chat's rematch row reports the position slightly before its request endpoint will honour a
   * request against it, so a request sent the instant the gate opens can still come back
   * `claim_response_required`. That race is unaddressed here and belongs on the backend — a client
   * timer large enough to cover it is large enough for a reader to feel.
   */
  it('offers the debate once geo-chat agrees', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          { user_id: 'user-local', position: true, position_label: 'Agree' },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(await screen.findByRole('button', { name: 'Request debate' })).toBeEnabled();
  });

  /**
   * GEO-2825. The offer now rides the card's own end slot rather than a footer of its own, so it
   * has to appear on the same terms the side panel's does — only when there is something to offer.
   * Rendering it unconditionally put a dead disabled button on every card in the list.
   */
  it('offers no request on a claim with nothing to offer', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          // Both on the same side, so there is no opposing pair to request a debate against.
          { user_id: 'user-local', position: true, position_label: 'Agree' },
          { user_id: 'user-remote', position: true, position_label: 'Agree' },
        ],
      },
    ];
    mocks.positions = [
      position('profile-local', CLAIM_SHARED, SPACE_1, true),
      position('profile-remote', CLAIM_SHARED, SPACE_1, true),
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request debate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publishing your position…' })).not.toBeInTheDocument();
  });

  // Switching sides leaves geo-chat holding the side you just moved off, which is no more valid to
  // request against than holding none.
  it('withholds the request while a side switch is still publishing', async () => {
    mocks.claims = [
      {
        ...sharedClaim(),
        participants: [
          // geo-chat still holds the side the viewer just moved off.
          { user_id: 'user-local', position: false, position_label: 'Disagree' },
          { user_id: 'user-remote', position: false, position_label: 'Disagree' },
        ],
      },
    ];
    mocks.positions = [
      position('profile-local', CLAIM_SHARED, SPACE_1, false),
      position('profile-remote', CLAIM_SHARED, SPACE_1, false),
    ];
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    // Asserted on the disabled state rather than the button's absence: since GEO-2697 the control
    // is on screen throughout, and it is only *named* differently while it waits. Checking the
    // name alone would pass for a button that had become pressable under a new label.
    const button = screen.getByRole('button', { name: 'Publishing your position…' });
    expect(button).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Request debate' })).not.toBeInTheDocument();
  });
});

/** The latest arguments the picker handed its browsed-claims page query. */

/** The picker opens on the opponent's positions; most assertions want the unfiltered list. */
/**
 * The tab region cross-fades with `mode="wait"`, so the incoming list is not in the DOM until the
 * outgoing one has finished leaving. Comfortably longer than the 100ms swap.
 */
async function settleTabSwap() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 200));
  });
}

/**
 * Waits out a collapsing card before asserting that a row is still on screen.
 *
 * A row leaving stays in the DOM while it fades, so `findByText` resolves on the ghost of one on
 * its way out — and a case asserting "this must not leave" passes on the very thing it exists to
 * catch. Only the "still here" assertions need it; "gone" ones are `waitFor`'d instead, which
 * waits for the removal rather than racing it.
 */
async function settleExit() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, HUB_CARD_EXIT_TRANSITION.duration * 1000 + 150));
  });
}

/** Opens the source menu on whichever option it is currently showing. */
function openSourceMenu() {
  // The picker opens on the opponent's positions now (GEO-2861), where there is no source menu —
  // that tab is one fixed list. Anything reaching for a source is asking about Explore, so this
  // goes there first. Idempotent: a test already on Explore clicks a tab it is on.
  const explore = screen.queryByRole('button', { name: 'Explore' });
  if (explore && explore.getAttribute('aria-pressed') !== 'true') fireEvent.click(explore);

  const label = (['Recommended', 'All claims'] as const).find(
    name => screen.queryAllByRole('button', { name }).length > 0
  );
  fireEvent.click(screen.getAllByRole('button', { name: label! })[0]!);
}

/**
 * GEO-2861 moved the landing tab to the opponent's positions, so anything asserting on the browse
 * list starts by going next door. Explore is where every source lives now.
 */
async function showExplore() {
  fireEvent.click(screen.getByRole('button', { name: 'Explore' }));
  await settleTabSwap();
}

/**
 * Picks a source out of Explore's menu. The last match, not the only one: the trigger carries the current
 * source's own label and is rendered ahead of the menu it opened, so picking the source already
 * showing — which `showAllClaims` does, since Explore opens on it — matches twice.
 */
async function chooseSource(next: string) {
  openSourceMenu();
  fireEvent.click(screen.getAllByRole('button', { name: next }).at(-1)!);
  await settleTabSwap();
}

/** Explore opens on All claims whatever else is offered, so the curated cases have to pick it. */
async function showRecommended() {
  fireEvent.click(screen.getByRole('button', { name: 'Explore' }));
  await chooseSource('Recommended');
}

/**
 * The picker opens on the opponent's positions (GEO-2861); most assertions want the browse index.
 *
 * One click now. Explore is a single list unless a curator has made a page for this pairing, which
 * is the only thing left in its menu.
 */
async function showAllClaims() {
  fireEvent.click(screen.getByRole('button', { name: 'Explore' }));
  await settleTabSwap();
}

/** The viewer's own backlog, a tab of its own since it left Explore's menu. */
async function showMyPositions() {
  fireEvent.click(screen.getByRole('button', { name: /^My positions/ }));
  await settleTabSwap();
}

/** Existing matches are listed separately from Their positions. */
async function showMatches() {
  fireEvent.click(screen.getByRole('button', { name: /^Matches/ }));
  await settleTabSwap();
}

/** The opponent's own responses, which are a tab of their own rather than a source of Explore. */
async function showOpponentClaims() {
  fireEvent.click(screen.getByRole('button', { name: /^Their positions/ }));
  await settleTabSwap();
}

/** Whether `first` is rendered ahead of `second` in the document. */
function appearsBefore(first: string, second: string) {
  const a = screen.getByText(first);
  const b = screen.getByText(second);
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
}

/**
 * GEO-3223. The space and topic filters: one row of pills, a toggle `button` per space and per topic.
 * Absent when nothing on offer could narrow the list.
 */
function queryFilterRow() {
  return screen.queryByRole('group', { name: 'Filter claims' });
}

/**
 * A space or topic pill's accessible name, which runs straight on into its count. Anchored on that
 * count so the Governance topic does not also answer for the Governance space.
 */
function filterPillName(name: string) {
  return new RegExp(`^${name}\\s?\\d`);
}

/** The pill offering `name`, or `null` when the row does not offer it (or is not drawn at all). */
function queryFilterPill(name: string) {
  const row = queryFilterRow();
  return row ? within(row).queryByRole('button', { name: filterPillName(name) }) : null;
}

function getFilterPill(name: string) {
  return within(screen.getByRole('group', { name: 'Filter claims' })).getByRole('button', {
    name: filterPillName(name),
  });
}

/**
 * How many spaces the row offers. Counted inside the row and by the pill's analytics label: the
 * position pills on every card carry `aria-pressed` too, and a topic pill is a button like a space's.
 */
function spacesOffered() {
  const row = queryFilterRow();
  if (!row) return 0;
  return within(row)
    .queryAllByRole('button')
    .filter(button => button.getAttribute('data-geo-analytics-label') === 'Debate rematch Space pill').length;
}

/** Picks a space or topic from the row, or unpicks it when it is already picked. */
function toggleFilter(name: string) {
  fireEvent.click(getFilterPill(name));
}

function session(overrides: Partial<DebateRematchSession> = {}): DebateRematchSession {
  return {
    id: 'rematch-1',
    source_debate_id: 'debate-1',
    source_space_id: SPACE_1,
    status: 'browsing',
    participants: [
      {
        user_id: 'user-local',
        profile_space_id: 'profile-local',
        display_name: 'You',
        avatar_cid: null,
        participant_slot: 1,
        consented_at: '2026-07-10T10:00:00.000Z',
      },
      {
        user_id: 'user-remote',
        profile_space_id: 'profile-remote',
        display_name: 'Salina',
        avatar_cid: null,
        participant_slot: 2,
        consented_at: '2026-07-10T10:00:01.000Z',
      },
    ],
    decision_expires_at: '2026-07-10T10:00:20.000Z',
    browsing_expires_at: null,
    request: null,
    converted_debate_id: null,
    recently_rejected_claim_ids: [],
    created_at: '2026-07-10T10:00:00.000Z',
    updated_at: '2026-07-10T10:00:01.000Z',
    ...overrides,
  };
}

function sharedClaim(): DebateRematchClaim {
  return {
    claim: claimSummary(CLAIM_SHARED, 'A claim both participants chose'),
    response_kind: 'stance',
    participants: [
      { user_id: 'user-local', position: true, position_label: 'Agree' },
      { user_id: 'user-remote', position: false, position_label: 'Disagree' },
    ],
    shared_preference: true,
    recently_rejected: false,
    previously_debated: false,
  };
}

/** The shared claim as the graph holds it: named in Crypto, where both sides responded. */
function sharedEntity() {
  return {
    id: CLAIM_SHARED,
    name: 'A claim both participants chose',
    description: null,
    spaces: [SPACE_1],
    values: [{ property: { id: NAME_PROPERTY }, spaceId: SPACE_1, value: 'A claim both participants chose' }],
    relations: [],
  };
}

function position(profileSpaceId: string, claimId: string, spaceId: string, side: boolean): ParticipantPosition {
  return { profileSpaceId, claimId, spaceId, responseKind: 'stance', position: side };
}

/**
 * The published claim as the hub's claims query lists it: in Governance space, tagged twice.
 *
 * geo-chat replicates topics from the Knowledge Graph as of GEO-2659, so its rows carry them
 * again. They were briefly empty here to match a server that sent `topics: vec![]` on every row,
 * which is what forced the picker to hydrate these rows from the graph itself.
 */
function matchmakingClaim(id = CLAIM_MORE, claim = 'A newly published claim'): MatchmakingClaim {
  return {
    claim: { id, space_id: SPACE_2, claim_entity_id: id, claim, description: null },
    response_kind: 'stance',
    viewer_response: null,
    viewer_debate_ready: false,
    readiness_disabled_reason: null,
    viewer_position: null,
    topics: [
      { id: 'topic-gov', name: 'Governance' },
      { id: 'topic-eth', name: 'Ethics' },
    ],
    positions: [],
    score: 0,
    active_debate: false,
  };
}

/**
 * A claim carrying the Debate tag, which is where the All tab's corpus comes from since GEO-2771.
 *
 * Pairs with `publishedEntity`: same id, same space, and the topics the menus are built from. The
 * tag says *which* claims are on the list; the entity says everything else about them. Both are
 * needed, the way the two lookups behind this list need them.
 */
function debateTag(id = CLAIM_MORE, name = 'A newly published claim', spaceId = SPACE_2, rankingScore = 1) {
  return { claimEntityId: id, spaceId, name, description: null, rankingScore };
}

function publishedEntity(id = CLAIM_MORE, name = 'A newly published claim') {
  return {
    id,
    name,
    description: null,
    spaces: [SPACE_2],
    relations: [
      { type: { id: TOPICS_PROPERTY_ID }, toEntity: { id: 'topic-gov', name: 'Governance' }, isDeleted: false },
      { type: { id: TOPICS_PROPERTY_ID }, toEntity: { id: 'topic-eth', name: 'Ethics' }, isDeleted: false },
    ],
  };
}

function claimSummary(id: string, claim: string) {
  return { id, space_id: SPACE_1, claim_entity_id: id, claim, description: null };
}

/**
 * "Hide my positions" (GEO-2863).
 *
 * The hub collapses answered claims outright; this page offers it as a switch, because here the
 * same fact means the opposite. `debateRequestGate` refuses a request from someone holding no
 * position, so an answered claim is the one this page can act on — hiding them by default would
 * empty it of everything it exists for, and strand any claim the viewer answered and the opponent
 * did not, which is on no other tab in the flow.
 *
 * What made it worth offering is the complaint behind it: a reader with a long history of positions
 * scrolls past all of them to reach anything new.
 */
describe('Hide my positions', () => {
  const SWITCH = { name: 'Hide my positions' } as const;

  /** The row the browse list carries for a claim, with the viewer's side on it or without. */
  function browsedClaim(viewerPosition: boolean | null) {
    return {
      ...sharedClaim(),
      claim: {
        id: CLAIM_MORE,
        space_id: SPACE_2,
        claim_entity_id: CLAIM_MORE,
        claim: 'A newly published claim',
        description: null,
      },
      // Emptied so the viewer's side comes from `viewer_position` alone, the way geo-chat's own row
      // carries it — `sharedClaim` fills this in for both participants.
      participants: [],
      viewer_position: viewerPosition,
    };
  }

  // The outer fixture turns both standing preferences off so the rest of the suite sees whole
  // lists; these cases are the ones about the shipped default, so they put it back.
  beforeEach(() => {
    localStorage.setItem('rematchHideMyPositions', 'true');
  });

  it('is on by default', async () => {
    // Not merely restored from storage. The enclosing setup writes this key so the rest of the
    // cases run against the shipped behaviour; a case about the *default* has to take it away
    // again, or it passes on a value it wrote itself and would keep passing if the atom flipped.
    localStorage.removeItem('rematchHideMyPositions');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(await screen.findByText('A newly published claim')).toBeInTheDocument();
    expect(screen.getByRole('switch', SWITCH)).toHaveAttribute('aria-checked', 'true');
  });

  it('brings the answered claims back when it is turned off', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    fireEvent.click(screen.getByRole('switch', SWITCH));

    expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
  });

  it('drops the claims the viewer has already answered', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
    // Kept, and not by luck: geo-chat holds no row for this one, which is what a claim nobody has
    // answered looks like. A switch that read that as an answer would hide the whole corpus.
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
  });

  /**
   * A failed row lookup must not brick the tab.
   *
   * That lookup is metadata — `tabError` deliberately survives it, because the claims themselves
   * came from the graph and read perfectly well without it. But the flag saying it had *settled*
   * also carried whether it had settled *successfully*, and the gates about waiting were driven off
   * the same value: so a failure left every unclassified claim held back behind a "Looking for
   * claims…" that could never finish, with nothing on screen and no way out but a reload.
   *
   * Trust and in-flight are two questions. A failure knows nothing, so its rows stay unknown and
   * are never hidden — and a list that is too wide beats one that never fills.
   */
  it('shows the claims when the row lookup fails, rather than waiting forever', async () => {
    mocks.browsedLookupError = new Error('rows exploded');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(await screen.findByText('A newly published claim')).toBeInTheDocument();
    expect(screen.queryByText(/Looking for claims/)).toBeNull();
  });

  /**
   * A 503 from the claims lookup (geo-chat `claim_lookup_failed`) stays on the picker as an error
   * with a retry. Leaving the picker ends the rematch for both people, so a lookup failure must
   * never be what takes someone out of it.
   */
  it('shows a retryable error on a failed claims lookup and stays on the picker', async () => {
    mocks.positionsError = new Error('claim_lookup_failed');
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    await settleExit();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.back).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  /**
   * The case the hold is actually for, and the one a row-present fixture misses.
   *
   * Most of a tag catalogue has no geo-chat row at all — a row appears when somebody answers. So
   * the claim a viewer browses to, takes a side on, and is then a press away from requesting a
   * debate on goes *straight* from "no row" to answered. Read as unknown, that transition was never
   * recorded as on-screen-unanswered, and the row was dropped the instant it was answered.
   */
  it('keeps a claim that had no row at all until the viewer answered it', async () => {
    mocks.claims = [sharedClaim()];
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    expect(await screen.findByText('A newly published claim')).toBeInTheDocument();

    mocks.claims = [sharedClaim(), browsedClaim(true)];
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    await settleExit();

    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
  });

  /**
   * The half that makes the switch safe to offer.
   *
   * Answering here is the first move of requesting a debate rather than the end of an interaction,
   * so the row the viewer has just acted on must stay — folding it away would take the "Request
   * debate" button they were reaching for with it.
   *
   * That it stays *for good* rather than for a moment is `useCollapseAnswered`'s own suite, which
   * owns the clock. This asserts the half that is this page's: the row does not leave on the answer.
   */
  it('keeps a position the viewer takes while it is on', async () => {
    mocks.claims = [sharedClaim(), browsedClaim(null)];
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());

    mocks.claims = [sharedClaim(), browsedClaim(true)];
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleExit();

    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
  });

  /**
   * A list the switch emptied says so, rather than blaming the corpus.
   *
   * The only empty state here that is true of a list *with rows in it*. Without it, Explore told a
   * viewer there were no other eligible claims when what had happened is that they had answered the
   * ones there are — and under a filter it offered "Clear filters" for rows no filter was hiding.
   */
  it('says the viewer answered these rather than that there are none', async () => {
    // Every tagged claim answered, so the catalogue has rows and the switch hides all of them.
    mocks.claims = [sharedClaim(), browsedClaim(true)];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(await screen.findByText(/You’ve answered every claim here/)).toBeInTheDocument();
    expect(screen.queryByText(/No other eligible claims/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Show my positions' })).toBeInTheDocument();
  });

  // And the way out actually works: the rows were there the whole time.
  it('brings them back from that empty state', async () => {
    mocks.claims = [sharedClaim(), browsedClaim(true)];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    fireEvent.click(await screen.findByRole('button', { name: 'Show my positions' }));

    expect(await screen.findByText('A newly published claim')).toBeInTheDocument();
  });

  /**
   * The backlog is left out by the server (GEO-2894), so a page of the tag is rows that can be shown.
   *
   * Asked by the viewer's own personal space, which is what a vote's `userId` is — the participant
   * row's `profile_space_id`, not their geo-chat user id.
   */
  it('asks the server to leave out what the viewer has answered', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    await screen.findByText('A newly published claim');

    expect(mocks.taggedFiltersAskedFor.at(-1).excludeAnsweredBy).toBe('profile-local');
  });

  it('asks for everything once it is turned off', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    fireEvent.click(screen.getByRole('switch', SWITCH));

    await waitFor(() => expect(mocks.taggedFiltersAskedFor.at(-1).excludeAnsweredBy).toBeNull());
  });

  // The server left every claim out, so the catalogue arrives empty rather than collapsed — and it
  // is the same statement, with the same way out.
  it('says the viewer answered these when the server leaves nothing', async () => {
    mocks.debateTagClaims = [];
    mocks.graphAnsweredCount = 2;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(await screen.findByText(/You’ve answered every claim here/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show my positions' })).toBeInTheDocument();
  });

  // And an empty catalogue with nothing left out is just empty.
  it('does not blame the switch for a catalogue that is simply empty', async () => {
    mocks.debateTagClaims = [];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(await screen.findByText(/No other eligible claims/)).toBeInTheDocument();
    expect(screen.queryByText(/You’ve answered every claim here/)).toBeNull();
  });

  // It is that backlog by definition, so the switch could only ever empty it — a broken tab rather
  // than a filter. Not drawn rather than drawn and ignored, so the state cannot be set from a tab
  // where it does nothing.
  it('is not offered on My positions', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showExplore();
    await showMyPositions();

    expect(screen.queryByRole('switch', SWITCH)).toBeNull();
  });

  // Explore's alone. Everything on the opponent's tab is a claim they answered — hiding the ones
  // the viewer answered too would take the matches away.
  it('is not offered on their positions or on Matches', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('A claim both participants chose');
    expect(screen.queryByRole('switch', SWITCH)).toBeNull();

    await showOpponentClaims();
    expect(screen.queryByRole('switch', SWITCH)).toBeNull();
  });
});

/**
 * GEO-3148. Where a pair land: the first of Matches, Related and their positions
 * with something in it, and Explore when none has. Decided once, after every earlier tab has
 * answered, so a later answer never moves someone already reading a list.
 */
describe('where the pair land', () => {
  const OPPONENT_ONLY = '019fedb7-5b96-7e83-9f66-7bc2ad4f9953';

  /** One position of theirs and none of the viewer's: nothing to go again on, something to show. */
  function nothingToRematch() {
    mocks.savedClaims = [];
    mocks.claims = [];
    mocks.entities = [{ ...sharedEntity(), id: OPPONENT_ONLY, name: 'A claim only Salina answered' }];
    mocks.positions = [position('profile-remote', OPPONENT_ONLY, SPACE_1, true)];
  }

  const pressedTab = () =>
    screen
      .getAllByRole('button')
      .filter(button => button.getAttribute('aria-pressed') === 'true' && button.hasAttribute('data-tab-active'))
      .map(button => button.getAttribute('data-geo-analytics-label'));

  it('takes the first tab with something in it, and Explore when none has', () => {
    expect(
      resolveLandingTab([
        ['matches', 'empty'],
        ['related', 'filled'],
      ])
    ).toBe('related');
    expect(
      resolveLandingTab([
        ['matches', 'empty'],
        ['related', 'empty'],
      ])
    ).toBe('explore');
  });

  it('waits on an earlier tab that has not answered, even with a later one filled', () => {
    expect(
      resolveLandingTab([
        ['matches', 'pending'],
        ['related', 'filled'],
      ])
    ).toBeNull();
    // A later tab still out does not hold up an earlier one that is filled.
    expect(
      resolveLandingTab([
        ['matches', 'filled'],
        ['related', 'pending'],
      ])
    ).toBe('matches');
  });

  it('lands on their positions when there is no match', async () => {
    nothingToRematch();
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByText('A claim only Salina answered')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('skips the hidden previous-debate claims and lands on their positions when there is no match', async () => {
    nothingToRematch();
    const extractedClaimId = 'd4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4';
    // Published, so the tab has a card with controls to land on (GEO-3312).
    mocks.entities.push({
      ...sharedEntity(),
      id: extractedClaimId,
      name: 'Coffee dates save everyone’s time',
    });
    mocks.extractedClaims = {
      turns: [],
      claims: [
        {
          text: 'Coffee dates save everyone’s time',
          is_factual: false,
          turn_index: 0,
          existing_entity_id: null,
          entity_id: extractedClaimId,
          is_contestable: true,
        },
      ],
    };
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByText('A claim only Salina answered')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /^From this debate/ })).toBeNull();
    expect(screen.queryByText('Coffee dates save everyone’s time')).toBeNull();
    expect(mocks.entityIdLookups.flat()).not.toContain(extractedClaimId);
  });

  /**
   * Two ways an answer looks settled and is not, and `isLoading` is false for both: a new pair
   * served the last pair's rows, and a returning pair served its own cached rows while the mount
   * refetch runs. The landing sticks, so either would put the pair somewhere for good.
   */
  it('does not land while the positions are still being replaced', async () => {
    mocks.positionsFetching = true;
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(pressedTab()).toEqual([]);
    expect(screen.queryByText('A claim both participants chose')).toBeNull();

    mocks.positionsFetching = false;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() => expect(pressedTab()).toEqual(['Debate rematch Matches tab']));
  });

  /** A tab whose answer arrives after the landing is not a reason to move anyone. */
  it('keeps the landing when a match turns up afterwards', async () => {
    nothingToRematch();
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    expect(await screen.findByText('A claim only Salina answered')).toBeInTheDocument();

    // The viewer takes the other side: it is a match now.
    mocks.positions = [...mocks.positions, position('profile-local', OPPONENT_ONLY, SPACE_1, false)];
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await waitFor(() =>
      expect(within(screen.getByRole('button', { name: /^Matches/ })).getByText('1')).toBeInTheDocument()
    );

    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'true');
  });

  /**
   * A failed lookup cannot say whether there are matches. Their tab draws the failure with its
   * retry, where landing on Explore would hide it behind a list that cannot explain itself.
   */
  it('lands on their positions, with the failure, when the lookup failed', async () => {
    nothingToRematch();
    mocks.positionsError = new Error('positions exploded');
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'true')
    );
    expect(screen.getByRole('button', { name: 'Explore' })).toHaveAttribute('aria-pressed', 'false');
  });

  /** The route reuses this component between sessions, so the landing is keyed on the session. */
  it('lands again for the next rematch rather than carrying the last one’s answer', async () => {
    nothingToRematch();
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('A claim only Salina answered');
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'true');

    // The next pair does have a match — the default fixture's opposed positions.
    mocks.entities = [sharedEntity()];
    mocks.positions = [
      position('profile-local', CLAIM_SHARED, SPACE_1, true),
      position('profile-remote', CLAIM_SHARED, SPACE_1, false),
    ];
    rerender(<DebateRematchPageClient sessionId="rematch-2" />);

    expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true')
    );
  });

  // The last rung. No match and no positions of theirs to make one out of, and nothing from the
  // debate or around it either — Explore is the corpus rather than this pair.
  it('lands on Explore when nothing about the pair has anything in it', async () => {
    mocks.savedClaims = [];
    mocks.claims = [];
    mocks.entities = [];
    mocks.positions = [];
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: 'Explore' })).toHaveAttribute('aria-pressed', 'true');
  });

  /**
   * The report is guarded once per session (its Strict Mode guard is proven in `use-effect-once`),
   * and the route reuses this page between rematches — so the next session reports its own landing.
   */
  it('reports the next rematch’s landing as well', async () => {
    nothingToRematch();
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('A claim only Salina answered');

    rerender(<DebateRematchPageClient sessionId="rematch-2" />);
    await settleTabSwap();

    const landings = mocks.capture.mock.calls
      .filter(
        ([event, properties]) => event === 'feature_exposed' && properties?.feature_id === 'debate-rematch-landing-tab'
      )
      .map(([, properties]) => properties.rematch_session_id);
    expect(landings).toEqual(['rematch-1', 'rematch-2']);
  });

  // GEO-3495: a tab press is recorded as leaving the list on screen. Before the landing there is
  // none, only the skeleton, so the first press names nothing it left.
  it('records a tab press from the list on screen, and none from the skeleton', async () => {
    mocks.positionsFetching = true;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    mocks.capture.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Explore' }));
    await settleTabSwap();
    fireEvent.click(screen.getByRole('button', { name: /^Matches/ }));

    const presses = mocks.capture.mock.calls
      .filter(([event, properties]) => event === 'action_completed' && properties?.target_type === 'tab')
      .map(([, properties]) => [properties.list_id, properties.target_id]);
    expect(presses).toEqual([['rematch_explore', 'rematch_matches']]);
  });

  it('reports where it landed, once, with what each earlier tab held', async () => {
    nothingToRematch();
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('A claim only Salina answered');
    await settleTabSwap();

    const landings = mocks.capture.mock.calls.filter(
      ([event, properties]) => event === 'feature_exposed' && properties?.feature_id === 'debate-rematch-landing-tab'
    );
    expect(landings).toHaveLength(1);
    expect(landings[0][1]).toMatchObject({
      rematch_session_id: 'rematch-1',
      landing_tab: 'their_positions',
      chose_before_landing: false,
      matches_count: 0,
      from_this_debate_count: 0,
      related_count: 0,
      their_positions_count: 1,
    });
    expect(landings[0][1].exposure_id).toEqual(expect.any(String));
  });
});

/**
 * GEO-2758. The Related tab: claims sharing a topic with the one this pair just argued, and where
 * they land when there is one.
 *
 * A tab rather than an Explore source (GEO-2861 review): Explore's sources are four answers to
 * "which claims?", and this is not a way of browsing — it is the continuation of the debate that
 * just happened.
 */
describe('the Related tab', () => {
  const RELATED = '019fedb9-7db8-7a05-9b88-9de4cf60bb75';
  const GOV_TOPIC = { id: 'topic-gov', name: 'Governance' };

  function topicEntity(id: string, name: string, topic = GOV_TOPIC) {
    return {
      id,
      name,
      description: null,
      spaces: [SPACE_1],
      values: [{ property: { id: NAME_PROPERTY }, spaceId: SPACE_1, value: name }],
      relations: [
        { type: { id: TOPICS_PROPERTY_ID }, spaceId: SPACE_1.replace(/-/g, ''), toEntity: topic, isDeleted: false },
      ],
    };
  }

  /** The graph's spelling of an id geo-chat writes with hyphens. */
  const bareHex = (id: string) => id.replace(/-/g, '');

  /** The claim the pair just argued, carrying the topic its neighbours are found by. */
  const sourceClaimEntity = () => topicEntity(CLAIM_SOURCE, 'The claim just debated');
  /** A neighbour in the same space on the same topic. */
  const relatedEntity = (id = RELATED, name = 'A claim on the same topic') => topicEntity(id, name);

  /**
   * The graph returns the debated claim in its own related list — it holds the topics the clause
   * matches on — so a fixture without it describes a result the query cannot produce.
   */
  function debateWithRelated() {
    mocks.entities = [sharedEntity(), sourceClaimEntity(), relatedEntity()];
    mocks.relatedEntities = [sourceClaimEntity(), relatedEntity()];
  }

  // GEO-3148. A match would land the pair on Matches, ahead of Related, and these are about where
  // Related sits — so the opponent holds the shared claim and the viewer has not answered it.
  beforeEach(() => {
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];
  });

  /**
   * "Hide my positions" is Explore's, and Related must not draw it.
   *
   * `hidesAnswered` is gated on the Explore tab, so the switch fell through onto this one and drew
   * a control that could not change a single row under it — the same fault as drawing it over a
   * list it would empty, from the other direction.
   */
  it('does not draw Explore’s switch, which could not narrow this list', async () => {
    debateWithRelated();
    localStorage.setItem('rematchHideMyPositions', 'true');

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('A claim on the same topic');

    expect(screen.queryByRole('switch', { name: 'Hide my positions' })).toBeNull();
  });

  it('lands the pair on Related when the claim they argued has neighbours', async () => {
    debateWithRelated();

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: 'Related' })).toBeInTheDocument();
    expect(await screen.findByText('A claim on the same topic')).toBeInTheDocument();
  });

  // The GEO-2861 landing place, and still right when there is no debate to continue from.
  it('lands on the opponent’s positions when there are no neighbours', async () => {
    mocks.entities = [sharedEntity(), sourceClaimEntity()];
    // Only the debated claim comes back, which is what "no neighbours" looks like.
    mocks.relatedEntities = [sourceClaimEntity()];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Their positions/ })).toBeInTheDocument();
  });

  // A tab that leads to an empty list is worse than no tab: the strip is not where someone should
  // learn a lookup came back empty.
  it('does not offer the tab at all without neighbours', async () => {
    mocks.entities = [sharedEntity()];
    mocks.relatedEntities = [];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
  });

  /**
   * Discovery is three serial requests, and the tab does not wait for them.
   *
   * It used to: the strip rendered without Related, the pair started on the opponent's positions,
   * and a moment later the tab appeared and moved them — on every rematch out of a debate. Holding
   * the slot instead costs a tab that goes away when the claim turns out to have no neighbours,
   * which is the rarer case. The room warms the same query while the debate runs, so this window is
   * usually not reached at all.
   */
  it('holds the tab’s place while the count is still out', async () => {
    debateWithRelated();
    mocks.relatedEntitiesLoading = true;

    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);

    const related = await screen.findByRole('button', { name: 'Related' });
    // Not landed yet (GEO-3148): Related is ahead of their positions, so the landing waits for it
    // rather than putting the pair on their positions and moving them a moment later.
    expect(related).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'false');

    mocks.relatedEntitiesLoading = false;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Related' })).toHaveAttribute('aria-pressed', 'true')
    );
  });

  /**
   * The slot is held for a session still counting its neighbours, not for every session — and what
   * separates them is that a session from a profile challenge has no debated claim, so discovery
   * never starts and there is nothing to hold a place for. Asserted because the reservation is the
   * one place this tab gets ahead of what is known, and getting ahead of it here would mean a tab
   * appearing and vanishing on a session that could never have had one.
   */
  /**
   * And not even while the page-wide allowlist is in flight. That request runs whatever the session
   * is, so counting it as pending here invented a tab on a session that can never have one — the
   * allowlist only decides something where there is a claim for it to decide about.
   */
  it('holds no place for a challenge session while the allowlist is still out', async () => {
    mocks.session = session({ source_debate_id: null });
    debateWithRelated();
    mocks.publishableSpacesLoading = true;

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
  });

  it('holds no place for a session with no debate behind it', async () => {
    mocks.session = session({ source_debate_id: null });
    debateWithRelated();
    mocks.relatedEntitiesLoading = true;

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() => expect(screen.getByRole('button', { name: /^Their positions/ })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
  });

  // GEO-3148. Left to right in the order the pair land on them.
  it('orders the tabs the way the pair land on them', async () => {
    debateWithRelated();

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: 'Related' });

    // The strip's tabs are the buttons carrying a selected state; Leave is the only other button
    // in the header and carries none.
    const tabs = screen
      .getAllByRole('button')
      .filter(button => button.hasAttribute('aria-pressed'))
      .map(button => button.textContent ?? '');
    expect(tabs[0]).toMatch(/^Matches/);
    expect(tabs[1]).toBe('Related');
    expect(tabs[2]).toMatch(/^Their positions/);
    expect(tabs[3]).toBe('Explore');
    expect(tabs[4]).toMatch(/^My positions/);
    expect(tabs).toHaveLength(5);
  });

  /**
   * The clause is shared with the claim page's Related gallery so the two surfaces cannot disagree
   * about what "related" means — and narrowed here to the Debate tag, because this tab asks what the
   * pair should argue next rather than where else a reader can go.
   *
   * Both relations carry the space: topics and tags are assigned per space, and `spaces` on the
   * entity only says the claim is *named* there.
   */
  it('asks the shared clause, tag-narrowed and scoped to the debated claim’s space', async () => {
    debateWithRelated();

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: 'Related' });

    const where = mocks.relatedWheres.at(-1) as {
      spaces: Array<{ equals: string }>;
      relations: Array<{ typeOf: { id: { equals: string } }; space?: { equals: string } }>;
    };
    expect(where.spaces).toEqual([{ equals: SPACE_1.replace(/-/g, '') }]);
    expect(where.relations.map(relation => relation.typeOf.id.equals)).toEqual([TOPICS_PROPERTY_ID, TAG_PROPERTY_ID]);
    for (const relation of where.relations) {
      expect(relation.space).toEqual({ equals: SPACE_1.replace(/-/g, '') });
    }
  });

  // The session is the head of the chain, and until it lands there is no `source_debate_id` to
  // disable discovery *with* — so an idle chain there says nothing, and reading it as "no
  // neighbours" drew the strip without Related and then moved the pair when the session arrived.
  it('holds the slot while the session itself is still loading', async () => {
    debateWithRelated();
    mocks.session = null;
    mocks.sessionLoading = true;

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: 'Related' })).toBeInTheDocument();
  });

  /**
   * The allowlist fails open — a null set reads as "don't filter" — so while it is in flight the
   * query runs for a space the response may go on to exclude. Treating that as a settled answer
   * offered the tab and then took it away, which is the one thing the reservation exists to avoid.
   */
  it('holds the slot while the publishable-space allowlist is still resolving', async () => {
    debateWithRelated();
    mocks.relatedEntities = [];
    mocks.publishableSpacesLoading = true;

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: 'Related' })).toBeInTheDocument();
  });

  /**
   * A tab can be picked while its slot is only reserved, and the count can then land empty. The
   * button goes, and a choice that outlived it left the viewer on a tab that was neither visible
   * nor reachable, showing nothing.
   */
  it('discards a chosen Related tab once it stops being offered', async () => {
    debateWithRelated();
    mocks.relatedEntitiesLoading = true;
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);

    // Picked while reserved, which is the only window in which this can happen.
    fireEvent.click(await screen.findByRole('button', { name: 'Related' }));

    // And the count lands empty: only the debated claim came back.
    mocks.relatedEntitiesLoading = false;
    mocks.relatedEntities = [sourceClaimEntity()];
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'true');
  });

  /**
   * `rowFromEntity` treats the space it is handed as a preference and falls back to the claim's own
   * ranking when a debate could not be published there. For every other source that fallback is a
   * reasonable second answer; here it is a wrong one — the topic and the Debate tag were satisfied
   * in the debated claim's space and nothing was asked about any other, so a row drawn elsewhere
   * rests on relations that may not exist there.
   */
  it('drops a neighbour that would be drawn in a space the clause never asked about', async () => {
    const elsewhere = {
      ...relatedEntity(),
      // Named in both — `claimHomeSpaceId` ranks the spaces a claim is *named* in, so a second
      // space it is merely listed under is not a home it can fall back to — and only the second can
      // carry a published debate.
      spaces: [SPACE_1, SPACE_2],
      values: [
        { property: { id: NAME_PROPERTY }, spaceId: SPACE_1, value: 'A claim on the same topic' },
        { property: { id: NAME_PROPERTY }, spaceId: SPACE_2, value: 'A claim on the same topic' },
      ],
    };
    mocks.entities = [sharedEntity(), sourceClaimEntity(), elsewhere];
    mocks.relatedEntities = [sourceClaimEntity(), elsewhere];
    // A personal space cannot carry a published debate, so the preference is refused and the row
    // would otherwise be drawn under SPACE_2.
    mocks.spaceTypes = { [SPACE_1]: 'PERSONAL' };

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByText('A claim on the same topic')).toBeNull();
  });

  /**
   * geo-chat spells a claim id as a hyphenated UUID and the graph as bare hex, and every list on
   * this page joins the two. The fixtures above use one spelling for both sides — as master's do —
   * so they cannot see that join fail; these two use the spellings production uses.
   *
   * Not a Related-specific hazard. The page keys its session rows, exclusions, rejected ids and
   * topics on geo-chat's spelling and reads all four back with a graph entity id, so this is the
   * whole page's join and these two tests stand for it.
   */
  it('flags a Related row geo-chat rejected under the other spelling of its id', async () => {
    mocks.entities = [sharedEntity(), sourceClaimEntity(), relatedEntity(bareHex(RELATED))];
    mocks.relatedEntities = [sourceClaimEntity(), relatedEntity(bareHex(RELATED))];
    // geo-chat's own spelling, as the session carries it.
    mocks.session = session({ recently_rejected_claim_ids: [RELATED] });

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: 'Related' });

    expect(await screen.findByText('A claim on the same topic')).toBeInTheDocument();
    expect(screen.getByText('Recently rejected')).toBeInTheDocument();
  });

  it('drops a Related row geo-chat excluded under the other spelling of its id', async () => {
    mocks.entities = [sharedEntity(), sourceClaimEntity(), relatedEntity(bareHex(RELATED))];
    mocks.relatedEntities = [sourceClaimEntity(), relatedEntity(bareHex(RELATED))];
    mocks.excludedClaimIds = [CLAIM_SOURCE, RELATED];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByText('A claim on the same topic')).toBeNull();
    // And the tab goes with it — see the test below.
    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
  });

  /**
   * The hook accepts a claim summary with no space, and a space is required rather than merely used:
   * hydrating unscoped asks for topics from every space at once, and discovery can never run without
   * a space anyway. Reported as loading, that pointless hydration reserved a tab that was always
   * going to vanish when it finished.
   */
  it('holds no slot for a source claim that arrived without a space', async () => {
    debateWithRelated();
    mocks.sourceDebate = { claim: { claim_entity_id: CLAIM_SOURCE, space_id: undefined } };
    mocks.entityHydrationLoading = true;

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
  });

  /**
   * The space filter is a selection made against whatever spelling the menu offered, and a row
   * carries whatever spelling its source used. Compared raw, switching to Related hid a row under a
   * filter naming that very space — the filter and the row agreeing about the space and disagreeing
   * about how to write it.
   */
  it('keeps a Related row under a filter naming its space in the other spelling', async () => {
    const hexSpace = SPACE_1.replace(/-/g, '');
    const hexSpaced = {
      ...relatedEntity(),
      spaces: [hexSpace],
      values: [{ property: { id: NAME_PROPERTY }, spaceId: hexSpace, value: 'A claim on the same topic' }],
    };
    mocks.entities = [sharedEntity(), sourceClaimEntity(), hexSpaced];
    mocks.relatedEntities = [sourceClaimEntity(), hexSpaced];

    // The selection is made over on Explore, against a menu built from rows geo-chat named with
    // hyphens, and it outlives the tab (GEO-2850) — which is how the two spellings meet.
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: 'Related' });
    await showAllClaims();
    toggleFilter('Crypto');
    await waitFor(() => expect(getFilterPill('Crypto')).toHaveAttribute('aria-pressed', 'true'));

    fireEvent.click(screen.getByRole('button', { name: 'Related' }));

    expect(await screen.findByText('A claim on the same topic')).toBeInTheDocument();
  });

  /**
   * A space reached through two sources is still one space. Rows carry whichever spelling their
   * source used — a Related row built from the graph carries bare hex, geo-chat's rows for the
   * opponent's claims carry the same space with hyphens — so a raw set counted it twice and opened
   * two gateway scopes on it, which is every event on that space delivered twice.
   */
  it('opens one scope on a space two sources spell differently', async () => {
    const hexSpace = SPACE_1.replace(/-/g, '');
    // The neighbour lives in the debated claim's space, spelled as the graph spells it.
    const hexSpaced = {
      ...relatedEntity(),
      spaces: [hexSpace],
      values: [{ property: { id: NAME_PROPERTY }, spaceId: hexSpace, value: 'A claim on the same topic' }],
    };
    mocks.entities = [sharedEntity(), sourceClaimEntity(), hexSpaced];
    mocks.relatedEntities = [sourceClaimEntity(), hexSpaced];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: 'Related' });

    const scoped = mocks.gatewaySpaceScopes.filter(scope => scope.enabled).at(-1)?.spaceIds ?? [];
    const canonical = scoped.map(spaceId => spaceId.replace(/-/g, ''));
    expect(canonical).toEqual([...new Set(canonical)]);
    // And the space is genuinely there, so this is a deduplication rather than a disappearance.
    expect(canonical).toContain(hexSpace);
  });

  /**
   * `publishabilityPending` is not this tab's own lookup — it covers every catalog source — so on a
   * session with no related claims at all another tab's space lookup was holding this one's slot
   * open. A phantom tab reached from the other end: not discovery saying "wait", but an unrelated
   * request that happened not to have finished.
   */
  it('holds no slot on another tab’s space lookup when discovery found nothing', async () => {
    mocks.entities = [sharedEntity(), sourceClaimEntity()];
    mocks.relatedEntities = [sourceClaimEntity()];
    mocks.spacesPending = true;

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
  });

  /**
   * A tab that exists and could not draw is an error where the rows would be, not a missing tab.
   * Reading availability off the row count collapsed the two: a cold failure leaves no rows and
   * nothing settling, which looked exactly like "no neighbours", so the failure was never reported
   * to anyone. What separates them is that discovery found ids.
   */
  it('keeps the tab and reports the failure when the rows could not be built', async () => {
    debateWithRelated();
    // The row projection fails for the neighbour discovery found.
    mocks.entityHydrationErrorFor = RELATED;

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.getByRole('button', { name: 'Related' })).toBeInTheDocument();
    expect(screen.queryByText('No related claims are left to debate.')).toBeNull();
  });

  /**
   * A failed discovery is not reliably an empty one. `useQueryEntities` falls back to whatever the
   * local store already matches when its fetch fails, so the count can be non-zero on a failure —
   * and the pair would be dropped onto a tab built from whatever the store happened to hold, which
   * is not the fallback this tab documents.
   */
  it('offers no tab when discovery failed, even holding rows it could draw', async () => {
    debateWithRelated();
    // Rows, as the local store would answer them, and a failure alongside.
    mocks.relatedEntitiesError = new Error('discovery failed');

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'true');
  });

  /**
   * An unresolved space type reads as publishable, deliberately, so a slow lookup does not empty a
   * list. Every other tab accepts that, because a viewer reaches those by choosing them. This is
   * the tab they are dropped onto, so a row drawn actionable before its type resolves is a debate
   * that can be requested and could never be published — and Related is the source most likely to
   * be the only one naming that space.
   */
  it('holds the slot rather than drawing rows whose spaces are still unresolved', async () => {
    debateWithRelated();
    mocks.spacesPending = true;

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    // The slot is kept — this is a wait, not an absence — and nothing actionable is drawn in it.
    expect(screen.getByRole('button', { name: 'Related' })).toBeInTheDocument();
    expect(screen.queryByText('A claim on the same topic')).toBeNull();
  });

  /**
   * Two gates sit between what discovery found and what the tab shows: the claims this session
   * excludes, and the ones whose space cannot carry a published debate. Whether the tab exists has
   * to be asked after them.
   *
   * Asked before, a single neighbour that either gate removes still read as "has neighbours", and
   * the pair were landed on a tab whose list was empty — the state the tab exists to avoid, arrived
   * at by the tab itself. The fallback for "nothing left to argue" only works if the count is of
   * what is left.
   */
  it('offers no tab when the only neighbour is one this session rules out', async () => {
    mocks.entities = [sharedEntity(), sourceClaimEntity(), relatedEntity()];
    // Discovery finds one, and the session has already ruled it out.
    mocks.relatedEntities = [sourceClaimEntity(), relatedEntity()];
    mocks.excludedClaimIds = [CLAIM_SOURCE, RELATED];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('No related claims are left to debate.')).toBeNull();
  });

  /**
   * A whole window can come back undrawable — the debated claim is in it, and so is every neighbour
   * whose name has not indexed — and the count of what is left decides whether the tab exists. So
   * discovery walks to the next window rather than reading an undrawable one as "no neighbours".
   *
   * Raised twice in review, and the second time with the right argument: the claim page's gallery
   * skips forward on exactly this data, so a tab that gave up where the gallery does not would have
   * been two surfaces disagreeing about the same claim.
   */
  it('walks past a window it cannot draw any of', async () => {
    // A full window of the debated claim and unnamed neighbours, with a drawable one behind it.
    const unnamed = Array.from({ length: 32 }, (_, index) => ({
      ...topicEntity(`019fedb9-7db8-7a05-9b88-9de4cf60bb${index.toString().padStart(2, '0')}`, 'unindexed'),
      name: null,
    }));
    mocks.entities = [sharedEntity(), sourceClaimEntity(), relatedEntity()];
    mocks.relatedEntities = [sourceClaimEntity(), ...unnamed, relatedEntity()];

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: 'Related' })).toBeInTheDocument();
    expect(await screen.findByText('A claim on the same topic')).toBeInTheDocument();
    // Anchored on the first window's end rather than restarting it, so the walk is a step forward.
    expect(mocks.relatedAfters.filter(Boolean)).toContain('33');
  });

  /**
   * The topics are part of the question, not just the claim. They arrive from hydration, so a first
   * window can be walked against a cached topic set and a later one replaces it — and a cursor from
   * the old result set anchors nothing in the new one. Kept, it starts the new query midway through
   * a result set it never saw the front of, silently skipping its first window.
   */
  it('walks from the start again when the claim’s topics arrive', async () => {
    const undrawable = Array.from({ length: 34 }, (_, index) => ({
      ...topicEntity(`019fedb9-7db8-7a05-9b88-9de4cf60bc${index.toString().padStart(2, '0')}`, 'unindexed'),
      name: null,
    }));
    mocks.entities = [sharedEntity(), sourceClaimEntity()];
    mocks.relatedEntities = undrawable;

    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    expect(mocks.relatedAfters.filter(Boolean)).toContain('33');

    // Hydration lands a different topic set for the same claim, so the query is a new question.
    const OTHER_TOPIC = { id: 'topic-eth', name: 'Ethics' };
    mocks.entities = [
      sharedEntity(),
      topicEntity(CLAIM_SOURCE, 'The claim just debated', OTHER_TOPIC),
      relatedEntity(),
    ];
    mocks.relatedEntities = [relatedEntity()];
    mocks.relatedAfters.length = 0;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    // Every window asked for since the topics changed starts at the front.
    expect(mocks.relatedAfters.filter(Boolean)).toEqual([]);
    // The pair landed before this neighbour turned up, and a later answer does not move them
    // (GEO-3148) — so it is on Related, a press away, rather than in front of them.
    fireEvent.click(await screen.findByRole('button', { name: 'Related' }));
    expect(await screen.findByText('A claim on the same topic')).toBeInTheDocument();
  });

  // The walk is bounded: each step is a request, and a topic whose claims are mostly unnamed would
  // otherwise spend an unbounded number of them on a tab nobody asked for.
  it('gives up after four further windows', async () => {
    const undrawable = Array.from({ length: 33 * 6 }, (_, index) => ({
      ...topicEntity(`019fedb9-7db8-7a05-9b88-9de4cf6${index.toString().padStart(5, '0')}`, 'unindexed'),
      name: null,
    }));
    // The debated claim is hydrated for its topics; without it discovery never starts, and a walk
    // that never began would pass this test for the wrong reason.
    mocks.entities = [sharedEntity(), sourceClaimEntity()];
    mocks.relatedEntities = undrawable;

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
    // Four steps past the first window, and no fifth.
    expect(mocks.relatedAfters.filter(Boolean)).toContain('132');
    expect(mocks.relatedAfters.filter(Boolean)).not.toContain('165');
  });

  /**
   * The debated claim is always in its own related list, and an unnamed neighbour cannot be drawn.
   * Both are dropped before the count that decides the tab exists — counting either makes a claim
   * with no neighbours look like a claim with one.
   */
  it('counts neither the debated claim nor an unnamed neighbour', async () => {
    mocks.entities = [sharedEntity(), sourceClaimEntity()];
    mocks.relatedEntities = [sourceClaimEntity(), { ...relatedEntity(), name: null }];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
  });

  /**
   * GEO-3120. Related claims are looked up in geo-chat by id like every other list, so they carry
   * its `previously_debated` flag. Spelled as production spells them: geo-chat's row hyphenated,
   * the graph's entity bare hex.
   */
  it('takes a neighbour the pair already debated out of the list, and the tab with it when it was the only one', async () => {
    mocks.entities = [sharedEntity(), sourceClaimEntity(), relatedEntity(bareHex(RELATED))];
    mocks.relatedEntities = [sourceClaimEntity(), relatedEntity(bareHex(RELATED))];
    mocks.claims = [
      sharedClaim(),
      { ...sharedClaim(), claim: claimSummary(RELATED, 'A claim on the same topic'), previously_debated: true },
    ];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: 'Related' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('folds a debated neighbour away under the new ones', async () => {
    const OTHER = '019fedb9-7db8-7a05-9b88-9de4cf60bb76';
    mocks.entities = [sharedEntity(), sourceClaimEntity(), relatedEntity(), relatedEntity(OTHER, 'Another neighbour')];
    mocks.relatedEntities = [sourceClaimEntity(), relatedEntity(), relatedEntity(OTHER, 'Another neighbour')];
    mocks.claims = [
      sharedClaim(),
      { ...sharedClaim(), claim: claimSummary(RELATED, 'A claim on the same topic'), previously_debated: true },
    ];

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByText('Another neighbour')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Related' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('A claim on the same topic')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Already debated with Salina/ }));

    expect(screen.getByText('A claim on the same topic')).toBeInTheDocument();
  });
});

describe('inside a debate room', () => {
  const inRoom = (children: React.ReactElement) => (
    <DebateRoomProvider roomId="room-1" presence={null}>
      {children}
    </DebateRoomProvider>
  );

  // GEO-3428: a scheduled room's Leave opens the People tab, who is free to debate now.
  it('keeps Leave when the room exits to the People tab despite a stored lobby', () => {
    rememberLobbyReturnDestination('lobby-1');
    render(inRoom(<DebateRematchPageClient sessionId="rematch-1" />));

    expect(screen.queryByRole('button', { name: 'Back to lobby' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));

    expect(mocks.push).toHaveBeenCalledWith(PEOPLE_TAB);
    expect(mocks.leaveMutate).not.toHaveBeenCalled();
  });

  // GEO-3433. On 21 Oct a debater pressed Leave twice before their scheduled start, and came straight
  // back both times.
  describe('Leave while the other person is coming or here', () => {
    const presenceOf = (state: DebateRoomPresenceState): DebateRoomPresence => ({
      state,
      opponentUserId: 'user-remote',
      opponentPresent: state === 'present',
    });
    const inRoomWith = (presence: DebateRoomPresence | null, children: React.ReactElement) => (
      <DebateRoomProvider roomId="room-1" presence={presence}>
        {children}
      </DebateRoomProvider>
    );
    const withPresence = (state: DebateRoomPresenceState, children: React.ReactElement) =>
      inRoomWith(presenceOf(state), children);
    const page = <DebateRematchPageClient sessionId="rematch-1" />;

    const openLeaveDialog = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
      return screen.findByRole('dialog', { name: 'Leave the room?' });
    };

    it.each([['arrived_early'], ['waiting'], ['waiting_elsewhere'], ['present']] as const)(
      'asks before leaving when %s, and Stay keeps you in the room',
      async state => {
        unmarkLocalRematchLeave('rematch-1');
        render(withPresence(state, <DebateRematchPageClient sessionId="rematch-1" />));

        const leaveButton = screen.getByRole('button', { name: 'Leave' });
        fireEvent.click(leaveButton);

        const dialog = await screen.findByRole('dialog', { name: 'Leave the room?' });
        expect(mocks.push).not.toHaveBeenCalled();
        expect(dialog).toHaveTextContent(state === 'present' ? /is here/ : /isn’t here yet/);

        fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mocks.push).not.toHaveBeenCalled();
        expect(leaveButton).toHaveFocus();
        // Not marked as left, or the opponent leaving this session later would go unannounced.
        expect(didLocallyLeaveRematch('rematch-1')).toBe(false);
      }
    );

    it('leaves for the People tab once confirmed', async () => {
      unmarkLocalRematchLeave('rematch-1');
      render(withPresence('waiting', <DebateRematchPageClient sessionId="rematch-1" />));

      fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
      const dialog = await screen.findByRole('dialog', { name: 'Leave the room?' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Leave room' }));

      expect(mocks.push).toHaveBeenCalledWith(PEOPLE_TAB);
      expect(mocks.leaveMutate).not.toHaveBeenCalled();
      expect(didLocallyLeaveRematch('rematch-1')).toBe(true);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('treats Escape as Stay, and hands focus back to Leave', async () => {
      render(withPresence('waiting', page));
      const dialog = await openLeaveDialog();

      fireEvent.keyDown(dialog, { key: 'Escape' });

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mocks.push).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Leave' })).toHaveFocus();
    });

    // jsdom does no hit-testing, so the structure is pinned as well: the card is the dialog and its
    // parent is the full-screen layer, which is what makes a press beside the card a press outside.
    it('treats a press beside the card as Stay', async () => {
      render(withPresence('waiting', page));
      const dialog = await openLeaveDialog();
      const overlay = dialog.parentElement as HTMLElement;
      expect(overlay).toHaveClass('fixed', 'inset-0');

      // Radix starts listening for outside presses a tick after opening.
      await act(() => new Promise(resolve => setTimeout(resolve, 0)));
      fireEvent.pointerDown(overlay, { button: 0 });
      fireEvent.click(overlay);

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mocks.push).not.toHaveBeenCalled();
    });

    // The real header swaps its subtree as voice connects, and remounts it on every reconnect.
    it('keeps an open dialog mounted when the header remounts', async () => {
      const { rerender } = render(withPresence('arrived_early', page));
      const dialog = await openLeaveDialog();

      mocks.headerEpoch += 1;
      try {
        rerender(withPresence('arrived_early', page));
        expect(screen.getByRole('dialog', { name: 'Leave the room?' })).toBe(dialog);
      } finally {
        mocks.headerEpoch = 0;
      }
    });

    it('closes when the other person leaves while it is open, rather than saying they never came', async () => {
      const { rerender } = render(withPresence('present', page));
      await openLeaveDialog();

      rerender(withPresence('left', page));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(screen.queryByText(/isn’t here yet/)).toBeNull();
      expect(mocks.push).not.toHaveBeenCalled();
    });

    it('does not reopen by itself when presence drops and comes back', async () => {
      const { rerender } = render(withPresence('waiting', page));
      await openLeaveDialog();

      rerender(inRoomWith(null, page));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      rerender(withPresence('waiting', page));

      await act(() => new Promise(resolve => setTimeout(resolve, 0)));
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    // Leaving is what's left to do once they've gone or never came, so it isn't asked.
    it.each([['left'], ['no_show']] as const)('leaves straight away when %s', state => {
      render(withPresence(state, <DebateRematchPageClient sessionId="rematch-1" />));

      fireEvent.click(screen.getByRole('button', { name: 'Leave' }));

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(mocks.push).toHaveBeenCalledWith(PEOPLE_TAB);
    });

    it('labels Leave and both answers for analytics', async () => {
      render(withPresence('waiting', <DebateRematchPageClient sessionId="rematch-1" />));

      const leaveButton = screen.getByRole('button', { name: 'Leave' });
      expect(leaveButton).toHaveAttribute('data-geo-analytics-label', 'Debate rematch Leave');

      fireEvent.click(leaveButton);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByRole('button', { name: 'Stay' })).toHaveAttribute(
        'data-geo-analytics-label',
        'Debate rematch Leave dialog stay'
      );
      expect(within(dialog).getByRole('button', { name: 'Leave room' })).toHaveAttribute(
        'data-geo-analytics-label',
        'Debate rematch Leave dialog leave room'
      );
    });
  });

  it('labels Back to lobby on the plain picker', () => {
    rememberLobbyReturnDestination('lobby-1');
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByRole('button', { name: 'Back to lobby' })).toHaveAttribute(
      'data-geo-analytics-label',
      'Debate rematch Back to lobby'
    );
  });

  // geo-chat expires a `browsing` session after 90s of either party being offline, which is what
  // waiting for someone looks like. Acting on it threw the waiting person out of the room.
  it.each([['ended'], ['expired']] as const)('does not navigate away on a %s session', async status => {
    mocks.session = session({ status });

    render(inRoom(<DebateRematchPageClient sessionId="rematch-1" />));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Leave' })).toBeInTheDocument());
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.back).not.toHaveBeenCalled();
  });

  /**
   * The exit freeze is about navigating, not about ending.
   *
   * Outside a room an ended session is a redirect one render away, so the pair header holds its
   * shape rather than rebuilding for a page nobody will see. In a room the same status is rejoined
   * in place — nothing navigates — and a header frozen on it would stay frozen over a session that
   * is coming back. A room's own Leave is a `router.push` with no mutation behind it, so there is
   * no window to hold open here either.
   */
  it.each([['ended'], ['expired']] as const)('does not freeze the header on a %s session', async status => {
    mocks.session = session({ status });

    render(inRoom(<DebateRematchPageClient sessionId="rematch-1" />));

    await waitFor(() => expect(screen.getByTestId('rematch-pair-header')).toBeInTheDocument());
    expect(screen.getByTestId('rematch-pair-header')).not.toHaveAttribute('data-exiting');
  });

  // Converted is not excepted: a request accepted in a room walks the pair into the debate the same
  // way it does anywhere else, so the header holds through that redirect as it always has.
  it('still freezes the header when the session converts to a debate', async () => {
    mocks.session = session({ status: 'converted', converted_debate_id: 'debate-9' });

    render(inRoom(<DebateRematchPageClient sessionId="rematch-1" />));

    expect(screen.getByTestId('rematch-pair-header')).toHaveAttribute('data-exiting', 'true');
  });

  const waitingFor = (children: React.ReactElement) => (
    <DebateRoomProvider
      roomId="room-1"
      presence={{ state: 'waiting', opponentUserId: 'user-remote', opponentPresent: false }}
    >
      {children}
    </DebateRoomProvider>
  );

  const presentWith = (rejoin: () => Promise<boolean>, children: React.ReactElement) => (
    <DebateRoomProvider
      roomId="room-1"
      presence={{ state: 'present', opponentUserId: 'user-remote', opponentPresent: true }}
      rejoin={rejoin}
    >
      {children}
    </DebateRoomProvider>
  );

  // geo-chat ends a room's session when someone goes offline long enough, and replaces it on the
  // next join. Someone still in the room never sends one, so the page asks, once.
  it('asks the room for a fresh session when its own has ended, once', async () => {
    const rejoin = vi.fn().mockResolvedValue(true);
    mocks.session = session({ status: 'expired' });

    const view = render(presentWith(rejoin, <DebateRematchPageClient sessionId="rematch-1" />));
    await waitFor(() => expect(rejoin).toHaveBeenCalledTimes(1));

    mocks.session = session({ status: 'expired' });
    view.rerender(presentWith(rejoin, <DebateRematchPageClient sessionId="rematch-1" />));
    expect(rejoin).toHaveBeenCalledTimes(1);
  });

  // Each rejoin already retries its request. When all of those fail, the session is still ended and
  // will not change, so nothing would ever ask again without this.
  it('tries a failed rejoin again, a bounded number of times', async () => {
    // Only the retry timers need to advance. Faking the animation clock can stall later tab swaps.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const rejoin = vi.fn().mockResolvedValue(false);
      mocks.session = session({ status: 'expired' });

      render(presentWith(rejoin, <DebateRematchPageClient sessionId="rematch-1" />));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(rejoin).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(rejoin).toHaveBeenCalledTimes(2);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(rejoin).toHaveBeenCalledTimes(3);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(rejoin).toHaveBeenCalledTimes(3);
    } finally {
      // Unmounted and flushed on the fake clock: a timer scheduled on it never fires once real timers
      // are back, and the cases after this one inherit whatever it was holding.
      cleanup();
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
  });

  it('keeps Request debate off while the room session has ended', async () => {
    mocks.session = session({ status: 'expired' });

    render(presentWith(vi.fn().mockResolvedValue(true), <DebateRematchPageClient sessionId="rematch-1" />));
    await showAllClaims();

    // Hidden or disabled are both fine; offered is not.
    await waitFor(() => expect(screen.getByText('A claim both participants chose')).toBeInTheDocument());
    const offered = screen
      .queryAllByRole('button', { name: 'Request debate' })
      .filter(button => !(button as HTMLButtonElement).disabled);
    expect(offered).toHaveLength(0);
  });

  it('offers Request debate on a live room session with the opponent here', async () => {
    mocks.session = session({ status: 'browsing' });

    render(presentWith(vi.fn().mockResolvedValue(true), <DebateRematchPageClient sessionId="rematch-1" />));
    await showAllClaims();

    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Request debate' })[0]).toBeEnabled());
  });

  it('names the opponent in the presence pill', async () => {
    mocks.session = session();

    render(waitingFor(<DebateRematchPageClient sessionId="rematch-1" />));

    await waitFor(() => expect(screen.getByText('Waiting for Salina')).toBeInTheDocument());
  });

  // The page's own name falls back to a raw profile id, which has no place in "Waiting for …".
  it('keeps the pill generic rather than showing an id when they have no name', async () => {
    const base = session();
    mocks.session = {
      ...base,
      participants: base.participants.map(participant =>
        participant.user_id === 'user-remote' ? { ...participant, display_name: null } : participant
      ),
    };

    const { container } = render(waitingFor(<DebateRematchPageClient sessionId="rematch-1" />));

    await waitFor(() => expect(container.querySelector('[data-room-presence]')).not.toBeNull());
    expect(container.querySelector('[data-room-presence]')?.textContent).not.toContain('profile-remote');
  });

  // Off a room the flow is unchanged: a terminal session still returns the viewer where they came
  // from.
  it('still navigates away outside a room', async () => {
    mocks.session = session({ status: 'ended' });

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    await waitFor(() => expect(mocks.replace.mock.calls.length + mocks.back.mock.calls.length).toBeGreaterThan(0));
    expect(screen.queryByText('This room has closed')).not.toBeInTheDocument();
  });
});

/**
 * GEO-3120. Claims this pair have already debated against each other, on any day, are kept apart
 * from the new ones: folded away under their own heading rather than offered as a fresh match, and
 * still requestable from there, since a pair may debate a claim again (GEO-2874). geo-chat's
 * `previously_debated` is the only source.
 */
describe('claims the pair have already debated', () => {
  const debated = (claim: DebateRematchClaim): DebateRematchClaim => ({ ...claim, previously_debated: true });

  function alreadyDebatedToggle() {
    return screen.getByRole('button', { name: /Already debated with Salina/ });
  }

  it('moves a debated claim out of the Lobby and into a folded section', async () => {
    mocks.claims = [debated(sharedClaim())];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(await screen.findByText('You and Salina have already debated every claim here.')).toBeInTheDocument();
    const toggle = alreadyDebatedToggle();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('A claim both participants chose')).toBeNull();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.getByText('Already debated')).toBeInTheDocument();
    // Still a choice they can make.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Request debate' })).toBeEnabled());
  });

  /**
   * GEO-3148. Their only position is one this pair already debated, and not a match. They have taken
   * a side — it is folded away under their tab, not missing — so an empty Matches must not say they
   * have not, and its way out is their tab rather than the catalogue.
   */
  it('explains an empty Matches by what is folded away, not by their having no positions', async () => {
    mocks.claims = [debated(sharedClaim())];
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Matches/ }));
    await settleTabSwap();

    expect(await screen.findByText(/Pick a side on one of their claims/)).toBeInTheDocument();
    expect(screen.queryByText(/Once Salina takes a side/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Explore claims' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'See Salina’s positions' }));
    await settleTabSwap();

    expect(screen.getByRole('button', { name: /^Their positions/ })).toHaveAttribute('aria-pressed', 'true');
    expect(alreadyDebatedToggle()).toBeInTheDocument();
  });

  /**
   * And the landing deliberately does not count that fold. Every landing rule counts what is new —
   * Matches and Related both leave debated claims out — and a tab whose only rows
   * are folded under "already debated every claim here" is the dead end the landing exists to skip.
   */
  it('lands past their positions when everything of theirs is already debated', async () => {
    mocks.claims = [debated(sharedClaim())];
    mocks.positions = [position('profile-remote', CLAIM_SHARED, SPACE_1, false)];

    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: 'Explore' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps it out of Explore’s new claims too, and leaves the rest listed', async () => {
    mocks.claims = [debated(sharedClaim())];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    expect(await screen.findByText('A newly published claim')).toBeInTheDocument();
    expect(screen.queryByText('A claim both participants chose')).toBeNull();

    fireEvent.click(alreadyDebatedToggle());

    // Below the new claims, never among them.
    expect(appearsBefore('A newly published claim', 'A claim both participants chose')).toBe(true);
    expect(
      within(screen.getByTestId('rematch-already-debated')).getByText('A claim both participants chose')
    ).toBeInTheDocument();
  });

  it('does the same on the viewer’s own Positions', async () => {
    mocks.claims = [debated(sharedClaim())];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showMyPositions();

    expect(screen.queryByText('A claim both participants chose')).toBeNull();
    fireEvent.click(alreadyDebatedToggle());
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
  });

  /** The flag is about the pair and the claim, so either spelling of the id carries it. */
  it('matches geo-chat’s row to the graph’s claim across the two id spellings', async () => {
    mocks.entities = [{ ...sharedEntity(), id: CLAIM_SHARED.replace(/-/g, '') }, publishedEntity()];
    mocks.positions = [
      position('profile-local', CLAIM_SHARED.replace(/-/g, ''), SPACE_1, true),
      position('profile-remote', CLAIM_SHARED.replace(/-/g, ''), SPACE_1, false),
    ];
    mocks.claims = [debated(sharedClaim())];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(await screen.findByText('You and Salina have already debated every claim here.')).toBeInTheDocument();
    expect(alreadyDebatedToggle()).toBeInTheDocument();
  });

  /**
   * The debate that opened this lobby is the session's exclusion, and geo-chat flags it as debated
   * as soon as it reaches `thanking`. It stays gone, rather than turning up in the folded section.
   */
  it('still drops the claim of the debate that opened the lobby entirely', async () => {
    mocks.entities = [
      sharedEntity(),
      publishedEntity(),
      { ...sharedEntity(), id: CLAIM_SOURCE, name: 'The claim the pair just debated' },
    ];
    mocks.positions = [...mocks.positions, position('profile-remote', CLAIM_SOURCE, SPACE_1, true)];
    mocks.claims = [
      sharedClaim(),
      debated({ ...sharedClaim(), claim: claimSummary(CLAIM_SOURCE, 'The claim the pair just debated') }),
    ];

    mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.queryByText('The claim the pair just debated')).toBeNull();
    expect(screen.queryByRole('button', { name: /Already debated with/ })).toBeNull();
  });

  /** A geo-chat that predates the flag sends `false` on every row, and the page is what it was. */
  it('changes nothing when no claim is flagged', async () => {
    mocks.positions = mocks.positions.filter(side => side.profileSpaceId !== 'profile-local');
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();

    expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Already debated with/ })).toBeNull();
    expect(screen.queryByText('Already debated')).toBeNull();

    await showAllClaims();

    expect(await screen.findByText('A newly published claim')).toBeInTheDocument();
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.queryByTestId('rematch-already-debated')).toBeNull();
  });

  it('narrows the folded section by the search the viewer typed', async () => {
    mocks.claims = [debated(sharedClaim())];

    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showOpponentClaims();
    expect(alreadyDebatedToggle()).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search claims and topics' }), {
      target: { value: 'nothing like it' },
    });

    await waitFor(() => expect(screen.queryByRole('button', { name: /Already debated with/ })).toBeNull());
  });
});

/** GEO-3585: previous-debate claims are hidden from the picker. */
describe('hidden previous-debate claims', () => {
  it.each([false, true])('keeps the tab hidden while extraction final is %s', async final => {
    mocks.extractedClaimsFinal = final;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: /^From this debate/ })).toBeNull();
    expect(mocks.extractedClaimsAskedFor.length).toBeGreaterThan(0);
    expect(mocks.extractedClaimsAskedFor.every(query => !query.enabled)).toBe(true);
    expect(screen.getByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true');
  });
});

/**
 * GEO-2870 phase 2. "From this debate": the claims geo-chat extracted from the debate this session
 * came out of, read from its fast path. A claim the graph already has is a full card; one it does
 * not have yet — a freshly minted id — is drawn without controls until the debate publishes.
 */
describe('From this debate', () => {
  const hex = (id: string) => id.replace(/-/g, '');
  const MINTED = 'd4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4';
  const MINTED_LATER = 'e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5';
  const turns = [
    { turn_index: 0, participant_slot: 1, attributed_space_id: 'profile-local', speaker_name: 'You', text: '…' },
    { turn_index: 1, participant_slot: 2, attributed_space_id: 'profile-remote', speaker_name: null, text: '…' },
  ];
  const extracted = (
    text: string,
    turn_index: number,
    ids: { existing?: string | null; minted?: string | null } = {},
    start_ms: number | null = null
  ) => ({
    text,
    is_factual: false,
    turn_index,
    start_ms,
    existing_entity_id: ids.existing ?? null,
    entity_id: ids.minted ?? null,
    is_contestable: true,
  });
  /** The shared claim as the graph spells it, matched by geo-chat to a claim from the debate. */
  const matchedEntity = () => ({ ...sharedEntity(), id: hex(CLAIM_SHARED) });
  /** The source debate as the room ran it: `count` turns of the standard format. */
  const roomTurns = (count: number) => {
    mocks.sourceDebate = {
      claim: { claim_entity_id: CLAIM_SOURCE, space_id: SPACE_1 },
      turn_format_id: 'standard',
      turn_durations_ms: Array.from({ length: count }, () => 60_000),
    };
  };
  /** The transcript's turns, alternating between the two speakers of `turns`. */
  const transcriptTurns = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ ...turns[index % 2], turn_index: index }));
  /** A minted claim from the debate, once the early publish has put it on the graph. */
  const publishedEntity = (id: string, name: string) => ({ ...sharedEntity(), id, name });

  async function openTab() {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^From this debate/ }));
    await settleTabSwap();
  }

  beforeEach(() => {
    mocks.previousDebateClaimsEnabled = true;
    roomTurns(turns.length);
    mocks.entities = [matchedEntity()];
    mocks.claims = [sharedClaim()];
    // The graph's own spelling throughout, as production has it: positions and entities are both
    // keyed by bare hex, and geo-chat's row by its hyphenated UUID.
    mocks.positions = [
      position('profile-local', hex(CLAIM_SHARED), SPACE_1, true),
      position('profile-remote', hex(CLAIM_SHARED), SPACE_1, false),
    ];
    mocks.extractedClaims = {
      turns,
      claims: [
        extracted('A claim both participants chose', 0, { existing: hex(CLAIM_SHARED), minted: MINTED_LATER }),
        extracted('Coffee dates save everyone’s time', 1, { minted: MINTED }),
      ],
    };
  });

  it('lands on higher-priority matches without waiting for flag hydration', async () => {
    mocks.featureFlagsHydrated = false;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true')
    );
  });

  it.each([false, true])(
    'waits for flag hydration before landing and reporting, preserving a manual choice: %s',
    async chooseManually => {
      // All queries are settled, including the cached extraction, before the stored flag is read.
      mocks.featureFlagsHydrated = false;
      mocks.positions = [];
      const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleTabSwap();
      const landingReports = () =>
        mocks.capture.mock.calls.filter(
          ([event, properties]) =>
            event === 'feature_exposed' && properties?.feature_id === 'debate-rematch-landing-tab'
        );

      expect(landingReports()).toHaveLength(0);
      expect(screen.getByRole('button', { name: 'Explore' })).toHaveAttribute('aria-pressed', 'false');
      if (chooseManually) {
        fireEvent.click(screen.getByRole('button', { name: 'Explore' }));
        await settleTabSwap();
      }

      mocks.featureFlagsHydrated = true;
      view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      await waitFor(() => expect(landingReports()).toHaveLength(1));
      expect(landingReports()[0][1]).toMatchObject({
        landing_tab: 'from_this_debate',
        chose_before_landing: chooseManually,
      });
      expect(screen.getByRole('button', { name: chooseManually ? 'Explore' : /^From this debate/ })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
    }
  );

  it('reads the source debate’s claims, and is offered only when there is a source debate', async () => {
    await openTab();

    expect(mocks.extractedClaimsAskedFor.at(-1)).toEqual({ debateId: 'debate-1', enabled: true });
    expect(screen.getByRole('button', { name: /^From this debate/ })).toHaveAttribute('aria-pressed', 'true');
    cleanup();

    mocks.session = session({ source_debate_id: null });
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    expect(screen.queryByRole('button', { name: /^From this debate/ })).toBeNull();
  });

  it('draws a published claim as a requestable card under the graph match’s id, with who said it', async () => {
    mocks.optimisticResponses.set(CLAIM_SHARED, 'positive');
    await openTab();

    // The graph match wins over the minted id, which is never asked about.
    const asked = mocks.entityIdLookups.flat();
    expect(asked).toContain(hex(CLAIM_SHARED));
    expect(asked).not.toContain(MINTED_LATER);
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.getByText('Said by You')).toBeInTheDocument();

    const request = await screen.findByRole('button', { name: 'Request debate' });
    expect(request).toBeEnabled();
    fireEvent.click(request);
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ claim_id: CLAIM_SHARED, source_space_id: SPACE_1 })
    );
  });

  it('leaves a claim the graph does not have yet out of the list, says it is coming, and keeps it out of geo-chat’s row lookup', async () => {
    // GEO-3312: drawn without controls it was a card nobody could act on, which then changed shape.
    await openTab();

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.queryByText('Coffee dates save everyone’s time')).toBeNull();
    expect(screen.getByTestId('from-this-debate-publishing')).toHaveTextContent(
      '1 more claim from this debate is publishing to Geo.'
    );
    expect(within(screen.getByRole('button', { name: /^From this debate/ })).getByText('1')).toBeInTheDocument();
    expect(mocks.entityIdLookups.flat()).toContain(MINTED);
    expect(mocks.rematchClaimIds.flat()).not.toContain(MINTED);
  });

  it('says the claims are publishing while none of them is on the graph yet', async () => {
    mocks.extractedClaims = { turns, claims: [extracted('Coffee dates save everyone’s time', 1, { minted: MINTED })] };
    await openTab();

    expect(screen.queryByText('Coffee dates save everyone’s time')).toBeNull();
    expect(
      screen.getByText('1 claim from this debate is publishing to Geo. It appears here in a minute or two.')
    ).toBeInTheDocument();
  });

  it('draws a claim with its controls and who said it once the graph has it, in the card’s meta row', async () => {
    mocks.entities = [matchedEntity(), publishedEntity(MINTED, 'Coffee dates save everyone’s time')];
    await openTab();

    expect(screen.getByText('Coffee dates save everyone’s time')).toBeInTheDocument();
    // No speaker name on the turn: the participant's own name stands in.
    expect(screen.getByText('Said by Salina')).toBeInTheDocument();
    expect(screen.queryByTestId('from-this-debate-publishing')).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Agree/ })).toHaveLength(2);
  });

  it('keeps asking the graph for the debate’s claims, so an unpublished one gains its controls once published', async () => {
    await openTab();

    // GEO-2870 option A: minted claims are published minutes after extraction, ahead of the debate.
    const lookups = mocks.entityIdLookups.map((ids, index) => ({ ids, options: mocks.entityIdLookupOptions[index] }));
    const ofTheDebate = lookups.filter(lookup => lookup.ids.includes(MINTED));
    expect(ofTheDebate.length).toBeGreaterThan(0);
    for (const lookup of ofTheDebate) expect(lookup.options?.pollMissingMs).toBeGreaterThan(0);
  });

  it('skips a claim with neither a graph match nor a minted id', async () => {
    mocks.extractedClaims = {
      turns,
      claims: [
        extracted('Written before ids were minted', 0),
        extracted('A claim both participants chose', 1, { existing: hex(CLAIM_SHARED) }),
      ],
    };
    await openTab();

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.queryByText('Written before ids were minted')).toBeNull();
    expect(screen.queryByTestId('from-this-debate-publishing')).toBeNull();
  });

  it('groups the claims by round, in the order they were said, as new ones arrive', async () => {
    roomTurns(4);
    mocks.entities = [
      matchedEntity(),
      publishedEntity(MINTED, 'Coffee dates save everyone’s time'),
      publishedEntity(MINTED_LATER, 'Dinner is a better first date'),
    ];
    mocks.extractedClaims = {
      turns: transcriptTurns(4),
      claims: [
        extracted('A claim both participants chose', 0, { existing: hex(CLAIM_SHARED) }, 20_000),
        extracted('Coffee dates save everyone’s time', 1, { minted: MINTED }, 70_000),
      ],
    };
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^From this debate/ }));
    await settleTabSwap();
    const order = () =>
      screen
        .getAllByText(
          /^(A claim both participants chose|Coffee dates save everyone’s time|Dinner is a better first date)$/
        )
        .map(node => node.textContent);
    const headings = () =>
      within(screen.getByTestId('from-this-debate-rounds'))
        .getAllByRole('heading')
        .map(heading => heading.textContent);
    const coffeeCard = () => screen.getByText('Coffee dates save everyone’s time').closest('article');
    expect(order()).toEqual(['A claim both participants chose', 'Coffee dates save everyone’s time']);
    expect(headings()).toEqual(['Round 1 · Opening']);
    const cardBefore = coffeeCard();

    // The final pass finds one said before everything listed, and moves one to the next round.
    mocks.extractedClaims = {
      turns: transcriptTurns(4),
      claims: [
        extracted('A claim both participants chose', 0, { existing: hex(CLAIM_SHARED) }, 20_000),
        extracted('Coffee dates save everyone’s time', 2, { minted: MINTED }, 130_000),
        extracted('Dinner is a better first date', 0, { minted: MINTED_LATER }, 5_000),
      ],
    };
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    await waitFor(() =>
      expect(order()).toEqual([
        'Dinner is a better first date',
        'A claim both participants chose',
        'Coffee dates save everyone’s time',
      ])
    );
    // Named the way the room named them, from the source debate's turn count.
    expect(headings()).toEqual(['Round 1 · Opening', 'Round 2 · Rebuttal']);
    // The same card, moved rather than remounted, so its own state — a failed response's error, a
    // response in flight — goes with it (Copilot, PR #2861).
    expect(coffeeCard()).toBe(cardBefore);
    // Turns 0 and 2 are both the viewer's.
    expect(screen.getAllByText('Said by You')).toHaveLength(3);
  });

  it('draws no round headings when the transcript’s turns do not line up with the room’s', async () => {
    // A silent turn: the transcript ran two turns where the room ran four, so its turn 1 is the
    // room's turn 3, a rebuttal, and calling it the opening would be wrong (Copilot, PR #2861).
    roomTurns(4);
    mocks.entities = [matchedEntity(), publishedEntity(MINTED, 'Coffee dates save everyone’s time')];
    await openTab();

    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expect(screen.getByText('Coffee dates save everyone’s time')).toBeInTheDocument();
    expect(within(screen.getByTestId('from-this-debate-rounds')).queryAllByRole('heading')).toHaveLength(0);
  });

  it('says extraction is still running while the payload is empty, and stops saying so once it is final', async () => {
    mocks.extractedClaims = { turns: [], claims: [] };
    mocks.extractedClaimsFinal = false;
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^From this debate/ }));
    await settleTabSwap();
    expect(screen.getByText(/Pulling the claims out of your debate/)).toBeInTheDocument();

    mocks.extractedClaimsFinal = true;
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    expect(screen.getByText('No claims from this debate are left to debate.')).toBeInTheDocument();
  });

  it('keeps a refused request on its card, in a round that cannot be collapsed out from under it', async () => {
    // A collapsed round unmounted its cards while the page still counted the target as on screen,
    // so a refusal landing after the collapse was shown nowhere (Copilot, PR #2861).
    mocks.requestError = new Error('respond to this claim before requesting a rematch');
    mocks.requestVariables = { claim_id: CLAIM_SHARED, source_space_id: SPACE_1 };
    await openTab();

    const rounds = screen.getByTestId('from-this-debate-rounds');
    expect(within(rounds).getByRole('heading', { name: 'Round 1 · Opening' })).toBeInTheDocument();
    expect(within(rounds).queryAllByRole('button', { expanded: true })).toHaveLength(0);
    const card = screen.getByText('A claim both participants chose').closest('article');
    expect(within(card!).getByRole('alert')).toHaveTextContent('respond to this claim before requesting a rematch');
  });

  it('says more are publishing when every published claim is already debated, rather than that none are left', async () => {
    // Shared is published and debated; the minted one is still on its way to the graph.
    mocks.claims = [{ ...sharedClaim(), previously_debated: true }];
    await openTab();

    expect(
      screen.getByText('1 claim from this debate is publishing to Geo. It appears here in a minute or two.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/already debated every claim here/)).toBeNull();
    // "None yet", not "none": the count holds its skeleton until a claim to debate arrives.
    expect(
      within(screen.getByRole('button', { name: /^From this debate/ })).getByLabelText(
        'Counting claims from this debate'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Already debated with Salina/ })).toBeInTheDocument();
  });

  it('folds a claim the pair already debated away, and leaves out one the viewer is not interested in', async () => {
    mocks.claims = [{ ...sharedClaim(), previously_debated: true }];
    mocks.notInterestedIds = [MINTED];
    await openTab();

    expect(screen.queryByText('A claim both participants chose')).toBeNull();
    expect(screen.queryByText('Coffee dates save everyone’s time')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Already debated with Salina/ }));
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
  });

  it('stops hydrating the retained list when the flag is turned off', async () => {
    mocks.entities = [matchedEntity(), publishedEntity(MINTED, 'Coffee dates save everyone’s time')];
    const view = render(<DebateRematchPageClient sessionId="rematch-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^From this debate/ }));
    await settleTabSwap();
    expect(screen.getByText('Coffee dates save everyone’s time')).toBeInTheDocument();

    const lookupsBefore = mocks.entityIdLookups.length;
    const rowsBefore = mocks.rematchClaimIds.length;
    mocks.previousDebateClaimsEnabled = false;
    view.rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    expect(screen.queryByRole('button', { name: /^From this debate/ })).toBeNull();
    expect(mocks.extractedClaimsAskedFor.at(-1)?.enabled).toBe(false);
    expect(mocks.entityIdLookups.slice(lookupsBefore).flat()).not.toContain(MINTED);
    expect(mocks.rematchClaimIds.slice(rowsBefore).flat()).not.toContain(MINTED);
  });
});

/**
 * GEO-3223. The space and topic menus are one row of pills, and the search box answers topics as
 * well as claims. A phone draws the same row; these cases run at a desktop's width.
 */
describe('desktop filter row', () => {
  beforeEach(() => {
    mocks.isPhone = false;
  });

  const pillRow = () => screen.queryByRole('group', { name: 'Filter claims' });
  const pill = (name: RegExp) => within(pillRow()!).queryByRole('button', { name });
  const searchBox = () => screen.getByRole('textbox', { name: 'Search claims and topics' });

  it('draws spaces and topics as one row of pills instead of menus', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    await waitFor(() => expect(pillRow()).toBeInTheDocument());
    expect(pill(/^Governance\s?\d/)).toBeInTheDocument();
    // Both of the list's spaces sit in the same row as the topics.
    expect(pill(/^Crypto/)).toBeInTheDocument();
    expect(pill(/^Governance space/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Any space/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Any topic/ })).toBeNull();
  });

  it('uses the same filter pills on a phone', async () => {
    mocks.isPhone = true;
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    await waitFor(() => expect(pillRow()).toBeInTheDocument());
    expect(pill(/^Governance\s?\d/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Any topic/ })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Hide my positions' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pick a claim to debate' })).toBeInTheDocument();
  });

  it('lists every space before any topic, whatever the counts', async () => {
    // Two claims in the Governance space carry Governance and Ethics, so those topics (2) outnumber
    // the Crypto space (1) — and still come after it.
    mocks.entities = [sharedEntity(), publishedEntity(), publishedEntity(CLAIM_FRESH, 'Another published claim')];
    mocks.debateTagClaims = [
      debateTag(),
      debateTag(CLAIM_SHARED, 'A claim both participants chose', SPACE_1, 2),
      debateTag(CLAIM_FRESH, 'Another published claim', SPACE_2, 3),
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    await waitFor(() => expect(pill(/^Governance\s?\d/)).toBeInTheDocument());

    const order = within(pillRow()!)
      .getAllByRole('button')
      .map(button => button.textContent ?? '');
    const lastSpace = Math.max(
      order.findIndex(text => text.startsWith('Crypto')),
      order.findIndex(text => text.startsWith('Governance space'))
    );
    const firstTopic = Math.min(
      order.findIndex(text => /^Governance\d/.test(text)),
      order.findIndex(text => text.startsWith('Ethics'))
    );
    expect(lastSpace).toBeLessThan(firstTopic);
  });

  it('puts the list switch under the search box', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    const toggle = await screen.findByText('Hide my positions');
    expect(searchBox().compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('narrows the list from a topic pill, as the menu did', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    fireEvent.click(pill(/^Governance\s?\d/)!);

    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
    expect(pill(/^Governance\s?\d/)).toHaveAttribute('aria-pressed', 'true');
  });

  it('treats spaces as AND: picking one leaves only what co-occurs with it', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    await waitFor(() => expect(pill(/^Governance\s?\d/)).toBeInTheDocument());

    // The untagged claim's space: picking it drops the other space and both topics, which only the
    // other claim carries.
    fireEvent.click(pill(/^Crypto/)!);

    await waitFor(() => expect(screen.queryByText('A newly published claim')).toBeNull());
    expect(pill(/^Crypto/)).toHaveAttribute('aria-pressed', 'true');
    expect(pill(/^Governance space/)).toBeNull();
    expect(pill(/^Governance\s?\d/)).toBeNull();

    // The picked pill stays in the row, so un-picking it is the way back, not only "All".
    fireEvent.click(pill(/^Crypto/)!);
    await waitFor(() => expect(pill(/^Governance space/)).toBeInTheDocument());
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
  });

  it('leaves out a topic every listed claim carries, since it cannot narrow anything', async () => {
    mocks.entities = [
      {
        ...sharedEntity(),
        relations: [
          { type: { id: TOPICS_PROPERTY_ID }, toEntity: { id: 'topic-gov', name: 'Governance' }, isDeleted: false },
        ],
      },
      publishedEntity(),
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    await waitFor(() => expect(pill(/Ethics/)).toBeInTheDocument());
    expect(pill(/^Governance\s?\d/)).toBeNull();
  });

  // A claim tagged in two spaces is counted under both space buckets, so adding those up overstates
  // the list — and a space every claim is in would still read as narrowing.
  it('counts a claim tagged in two spaces once when deciding what narrows', async () => {
    mocks.debateTagClaims = [
      debateTag(),
      debateTag(CLAIM_MORE, 'A newly published claim', SPACE_1, 1),
      debateTag(CLAIM_SHARED, 'A claim both participants chose', SPACE_1, 2),
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    await waitFor(() => expect(pill(/^Governance space/)).toBeInTheDocument());

    // Both claims are tagged in Crypto, so picking it would change nothing.
    expect(pill(/^Crypto/)).toBeNull();
  });

  it('leaves out the space when every listed claim is in it', async () => {
    mocks.debateTagClaims = [debateTag(), debateTag(CLAIM_SHARED, 'A claim both participants chose', SPACE_2, 2)];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    await waitFor(() => expect(pill(/^Governance\s?\d/)).toBeInTheDocument());
    expect(pill(/^Governance space/)).toBeNull();
  });

  it('opens unfiltered rather than ticking the spaces the viewer belongs to', async () => {
    mocks.memberSpaceIds = new Set([SPACE_1, SPACE_2]);
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    await waitFor(() => expect(pillRow()).toBeInTheDocument());
    expect(within(pillRow()!).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
  });

  it('suggests matching topics under the search box, and picks one in a press', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    fireEvent.change(searchBox(), { target: { value: 'gov' } });
    const suggestion = await screen.findByRole('button', { name: 'Filter by Governance' });
    expect(screen.getByRole('group', { name: 'Matching topics' })).toBeInTheDocument();

    fireEvent.click(suggestion);

    expect(searchBox()).toHaveValue('');
    expect(screen.queryByRole('group', { name: 'Matching topics' })).toBeNull();
    await waitFor(() => expect(pill(/^Governance\s?\d/)).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
  });

  it('finds a claim through a topic name, and says which topic it matched', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();

    // The claim's own text never says "ethics"; its Ethics topic does.
    fireEvent.change(searchBox(), { target: { value: 'ethics' } });

    await waitFor(() => expect(screen.queryByText('A claim both participants chose')).toBeNull());
    expect(screen.getByText('A newly published claim')).toBeInTheDocument();
    expect(screen.getByText('Ethics', { selector: 'p span' })).toBeInTheDocument();
    // Explore asks the server for it: the matched topic rides along with the search.
    expect(mocks.taggedFiltersAskedFor.at(-1)).toMatchObject({ search: 'ethics', searchTopicIds: ['topic-eth'] });
  });

  it('keeps every pill up while the search box has text', async () => {
    mocks.debateTagClaims = [debateTag(), debateTag(CLAIM_SHARED, 'A claim both participants chose', SPACE_2, 2)];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await showAllClaims();
    await waitFor(() => expect(pill(/^Governance\s?\d/)).toBeInTheDocument());
    const before = within(pillRow()!).getAllByRole('button').length;

    // Every listed claim is in one space, which leaves that space out; typing holds it still instead.
    fireEvent.change(searchBox(), { target: { value: 'newly' } });

    expect(within(pillRow()!).getAllByRole('button').length).toBeGreaterThan(before);
  });
});

/**
 * GEO-3433. Click analytics only see a control's `data-geo-analytics-label` (and its aria-label);
 * visible text is stripped before the warehouse. A room control without one is a click nobody can
 * name, so every control the room draws, on every tab and in its dialogs, has to carry a label.
 * The pair header is stubbed here; its controls are covered in rematch-voice.test.tsx.
 */
describe('click analytics labels in a debate room', () => {
  const CONTROLS = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="radio"]';

  const inLiveRoom = (children: ReactElement) => (
    <DebateRoomProvider
      roomId="room-1"
      presence={{ state: 'present', opponentUserId: 'user-remote', opponentPresent: true }}
      rejoin={vi.fn().mockResolvedValue(true)}
    >
      {children}
    </DebateRoomProvider>
  );

  /**
   * Every control on the page without a label and an intent, described by what it shows. Both, since
   * a label that travels without its intent drops out of every query that filters on the intent.
   */
  function unlabeledControls() {
    return [...document.body.querySelectorAll(CONTROLS)]
      .filter(
        control =>
          !control.getAttribute('data-geo-analytics-label')?.trim() ||
          !control.getAttribute('data-geo-analytics-intent')?.trim()
      )
      .map(control => `<${control.tagName.toLowerCase()}> ${control.textContent?.trim().slice(0, 60)}`);
  }

  function request(requesterUserId: string, recipientUserId: string) {
    return {
      id: 'request-1',
      status: 'pending' as const,
      claim: claimSummary(CLAIM_SHARED, 'A claim both participants chose'),
      requester_user_id: requesterUserId,
      recipient_user_id: recipientUserId,
      requester_position: true,
      requester_position_label: 'Agree',
      recipient_position: false,
      recipient_position_label: 'Disagree',
      response_kind: 'stance' as const,
      turn_format_id: 'standard',
      created_at: '2026-07-10T10:00:00.000Z',
      expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
  }

  it('labels every control on every tab, the already-debated fold included', async () => {
    mocks.isPhone = false;
    mocks.session = session();
    mocks.claims = [{ ...sharedClaim(), previously_debated: true }];
    mocks.positions = [
      position('profile-remote', CLAIM_SHARED, SPACE_1, false),
      position('profile-local', CLAIM_SHARED, SPACE_1, true),
    ];

    render(inLiveRoom(<DebateRematchPageClient sessionId="rematch-1" />));
    await settleTabSwap();

    for (const tab of [/^Their positions/, /^My positions/, /^Matches/, /^Explore/]) {
      fireEvent.click(screen.getByRole('button', { name: tab }));
      await settleTabSwap();
      const fold = screen.queryByRole('button', { name: /Already debated with Salina/ });
      if (fold?.getAttribute('aria-expanded') === 'false') fireEvent.click(fold);
      expect(unlabeledControls(), String(tab)).toEqual([]);
    }
    // Something was actually checked: a claim card's pills and its offer.
    expect(screen.getAllByRole('button', { name: 'Request debate' }).length).toBeGreaterThan(0);
  });

  it('labels the incoming request dialog', async () => {
    mocks.session = session({ status: 'request_pending', request: request('user-remote', 'user-local') });

    render(inLiveRoom(<DebateRematchPageClient sessionId="rematch-1" />));

    expect(await screen.findByRole('button', { name: 'Accept' })).toBeInTheDocument();
    expect(unlabeledControls()).toEqual([]);
  });

  it('labels the outbound request card', async () => {
    mocks.session = session({ status: 'request_pending', request: request('user-local', 'user-remote') });

    render(inLiveRoom(<DebateRematchPageClient sessionId="rematch-1" />));

    expect(await screen.findByTestId('rematch-outbound-request')).toBeInTheDocument();
    expect(unlabeledControls()).toEqual([]);
  });
});

/**
 * GEO-3489. Today's claims: the first tab, listing every space's newest Debate agenda under its
 * section headings.
 */
describe('Today’s claims', () => {
  const T_LULA = 'a1000000000000000000000000000001';
  const T_COURTS = 'a1000000000000000000000000000002';
  const T_AGE = 'a1000000000000000000000000000003';
  const T_PRISON = 'a1000000000000000000000000000004';
  const T_VOTE = 'a1000000000000000000000000000005';
  const T_OLD = 'a1000000000000000000000000000006';
  const T_OLD_DEBATED = 'a1000000000000000000000000000007';
  const bare = (id: string) => id.replace(/-/g, '').toLowerCase();

  function agendaEntity(id: string, name: string, spaceId: string, topic?: { id: string; name: string }) {
    return {
      id,
      name,
      description: null,
      spaces: [spaceId],
      values: [{ property: { id: NAME_PROPERTY }, spaceId, value: name }],
      relations: topic ? [{ type: { id: TOPICS_PROPERTY_ID }, toEntity: topic, isDeleted: false, spaceId }] : [],
    };
  }

  function section(id: string, spaceId: string, name: string, claimIds: string[]) {
    return {
      id,
      agendaId: `agenda-${spaceId}`,
      spaceId,
      name,
      claimIds,
      listedOn: '2026-10-28',
      listedAt: '2026-10-28T04:00:00+00:00',
    };
  }

  /** World affairs (SPACE_1) with two sections, U.S. Politics (SPACE_2) with one, and an older listing. */
  function twoAgendas() {
    todays.entities = [
      agendaEntity(T_LULA, 'Lula should be re-elected', SPACE_1, { id: 'topic-lula', name: 'Lula’s victory' }),
      agendaEntity(T_AGE, 'Lula is too old to govern', SPACE_1, { id: 'topic-lula', name: 'Lula’s victory' }),
      agendaEntity(T_COURTS, 'The courts are persecuting the Bolsonaros', SPACE_1, {
        id: 'topic-courts',
        name: 'Bolsonaro trials',
      }),
      agendaEntity(T_PRISON, 'Better reentry support reduces recidivism', SPACE_2),
      agendaEntity(T_VOTE, 'Released prisoners should keep the vote', SPACE_2),
      agendaEntity(T_OLD, 'A claim from Monday', SPACE_1),
      agendaEntity(T_OLD_DEBATED, 'A claim from Monday, debated since', SPACE_1),
    ];
    todays.agendas = {
      newestDay: '2026-10-28',
      spaces: [
        {
          spaceId: SPACE_1,
          listedOn: '2026-10-28',
          sections: [
            section('block-brazil', SPACE_1, 'Brazil election', [T_LULA, T_AGE]),
            section('block-bolsonaro', SPACE_1, 'The Bolsonaro family', [T_COURTS]),
          ],
        },
        {
          spaceId: SPACE_2,
          listedOn: '2026-10-28',
          sections: [section('block-prison', SPACE_2, 'Prisoner reintegration', [T_PRISON, T_VOTE])],
        },
      ],
      earlier: [
        {
          claimId: T_OLD,
          spaceId: SPACE_1,
          agendaId: 'agenda-old',
          listedOn: '2026-10-26',
          listedAt: '2026-10-26T04:00:00+00:00',
        },
        {
          claimId: T_OLD_DEBATED,
          spaceId: SPACE_1,
          agendaId: 'agenda-old',
          listedOn: '2026-10-26',
          listedAt: '2026-10-26T04:00:00+00:00',
        },
      ],
    };
    todays.counts = new Map([[T_OLD_DEBATED, 1]]);
  }

  const headings = () =>
    within(screen.getByTestId('todays-claims-sections'))
      .getAllByRole('heading')
      .map(heading => heading.textContent);

  const cards = () =>
    [T_LULA, T_AGE, T_COURTS, T_PRISON, T_VOTE, T_OLD, T_OLD_DEBATED]
      .map(id => todays.entities.find(entity => entity.id === id)!.name as string)
      .filter(name => screen.queryByText(name) !== null)
      .sort((a, b) => (appearsBefore(a, b) ? -1 : 1));

  beforeEach(() => {
    todays.agendas = { spaces: [], earlier: [], newestDay: null };
    todays.entities = [];
    todays.loading = false;
    todays.error = null;
    todays.counts = null;
    todays.countsAsked.length = 0;
    todays.members = {};
  });

  it('opens on Today’s claims, shared spaces first, sections in the agenda’s order', async () => {
    twoAgendas();
    // Both debaters are in U.S. Politics, neither in World affairs.
    todays.members = { [bare(SPACE_2)]: 2 };
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByText('Better reentry support reduces recidivism')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Today’s claims/ })).toHaveAttribute('aria-pressed', 'true');
    expect(headings()).toEqual([
      'Prisoner reintegration',
      'Brazil election',
      'The Bolsonaro family',
      'Earlier this week',
    ]);
    expect(cards()).toEqual([
      'Better reentry support reduces recidivism',
      'Released prisoners should keep the vote',
      'Lula should be re-elected',
      'Lula is too old to govern',
      'The courts are persecuting the Bolsonaros',
    ]);
  });

  it('puts the claims debated since the listing below the rest, fewest first, with nothing on the card', async () => {
    twoAgendas();
    todays.agendas.spaces[0]!.sections[0] = section('block-brazil', SPACE_1, 'Brazil election', [
      T_LULA,
      T_AGE,
      T_COURTS,
    ]);
    todays.agendas.spaces[0]!.sections.splice(1, 1);
    todays.counts = new Map([
      [T_LULA, 2],
      [T_AGE, 1],
    ]);
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    await screen.findByText('The courts are persecuting the Bolsonaros');
    expect(cards().slice(0, 3)).toEqual([
      'The courts are persecuting the Bolsonaros',
      'Lula is too old to govern',
      'Lula should be re-elected',
    ]);
    expect(screen.queryByText(/Debated/)).toBeNull();
    // Each claim's count is asked from its own listing.
    expect(todays.countsAsked.at(-1)).toEqual(
      expect.arrayContaining([
        { claimId: T_LULA, since: '2026-10-28T04:00:00+00:00' },
        { claimId: T_OLD, since: '2026-10-26T04:00:00+00:00' },
      ])
    );
  });

  it('keeps the order it opened with when a count changes while the picker is open', async () => {
    twoAgendas();
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('Lula should be re-elected');
    const opened = cards();

    todays.counts = new Map([[T_LULA, 3]]);
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(cards()).toEqual(opened);
  });

  it('folds Earlier this week, lists only its undebated claims, and remembers a section for the day', async () => {
    twoAgendas();
    const { unmount } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('Lula should be re-elected');

    expect(screen.queryByText('A claim from Monday')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Earlier this week/ }));
    expect(screen.getByText('A claim from Monday')).toBeInTheDocument();
    expect(screen.queryByText('A claim from Monday, debated since')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Brazil election/ }));
    expect(screen.queryByText('Lula should be re-elected')).toBeNull();

    // Back to the picker the same day: as the viewer left it.
    unmount();
    const again = render(<DebateRematchPageClient sessionId="rematch-2" />);
    await screen.findByText('The courts are persecuting the Bolsonaros');
    expect(screen.queryByText('Lula should be re-elected')).toBeNull();
    expect(screen.getByText('A claim from Monday')).toBeInTheDocument();

    // The next day's agenda opens every section at its default again.
    again.unmount();
    todays.agendas = { ...todays.agendas, newestDay: '2026-10-29' };
    render(<DebateRematchPageClient sessionId="rematch-3" />);
    expect(await screen.findByText('Lula should be re-elected')).toBeInTheDocument();
    expect(screen.queryByText('A claim from Monday')).toBeNull();
  });

  it('narrows with master’s pills, hiding a section that has nothing left', async () => {
    twoAgendas();
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('Lula should be re-elected');

    toggleFilter('Bolsonaro trials');

    await waitFor(() => expect(screen.queryByText('Lula should be re-elected')).toBeNull());
    expect(headings()).toEqual(['The Bolsonaro family']);
  });

  // A session that arrives after everything else would otherwise latch every space at 0 debaters.
  it('waits for the session before ordering spaces by who is in them', async () => {
    twoAgendas();
    todays.members = { [bare(SPACE_2)]: 2 };
    mocks.sessionLoading = true;
    mocks.session = null;
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    mocks.sessionLoading = false;
    mocks.session = session();
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    await screen.findByText('Better reentry support reduces recidivism');
    expect(headings()[0]).toBe('Prisoner reintegration');
  });

  // Anyone can publish the type; only a space that can carry a published debate has an agenda.
  it('ignores an agenda published in a personal space, and lands where master does', async () => {
    const PERSONAL = '019fedae-72b6-7ab2-927a-df044d57c599';
    mocks.spaceTypes[PERSONAL] = 'PERSONAL';
    todays.entities = [agendaEntity(T_LULA, 'Lula should be re-elected', SPACE_1)];
    todays.agendas = {
      newestDay: '2026-10-28',
      spaces: [
        { spaceId: PERSONAL, listedOn: '2026-10-28', sections: [section('block-x', PERSONAL, 'Read this', [T_LULA])] },
      ],
      earlier: [],
    };
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /^Today’s claims/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Read this' })).toBeNull();
  });

  it('lands where master does when nothing on the agendas can be debated by this pair', async () => {
    twoAgendas();
    mocks.excludedClaimIds = [CLAIM_SOURCE, T_LULA, T_AGE, T_COURTS, T_PRISON, T_VOTE, T_OLD, T_OLD_DEBATED];
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /^Today’s claims/ })).toBeNull();
  });

  it('reports the landing with what the tab lists', async () => {
    twoAgendas();
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('Lula should be re-elected');
    await settleTabSwap();

    const landing = mocks.capture.mock.calls.find(
      ([event, properties]) => event === 'feature_exposed' && properties?.feature_id === 'debate-rematch-landing-tab'
    );
    // Five on today's agendas and the one earlier claim nobody has debated since.
    expect(landing?.[1]).toMatchObject({ landing_tab: 'todays_claims', todays_claims_count: 6 });
  });

  // Every other tab lands on what can still be requested, not on the pair's already-debated fold.
  it('lands where master does when the pair have debated every claim on the agendas', async () => {
    twoAgendas();
    const ids = [T_LULA, T_AGE, T_COURTS, T_OLD, T_OLD_DEBATED].map(id => [id, SPACE_1] as const);
    mocks.claims = [...ids, [T_PRISON, SPACE_2] as const, [T_VOTE, SPACE_2] as const].map(([id, spaceId]) => ({
      ...sharedClaim(),
      claim: { id, space_id: spaceId, claim_entity_id: id, claim: 'x', description: null },
      shared_preference: false,
      previously_debated: true,
    }));
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true');
  });

  // Unknown reads as "every space allowed"; landing on rows that then vanish bounced the pair.
  it('waits for the acceptor’s spaces before landing on agendas they rule out', async () => {
    twoAgendas();
    todays.agendas = { ...todays.agendas, spaces: [todays.agendas.spaces[1]!], earlier: [] };
    mocks.publishableSpaceIds = null;
    mocks.publishableSpacesLoading = true;
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    mocks.publishableSpaceIds = new Set([bare(SPACE_1)]);
    mocks.publishableSpacesLoading = false;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Better reentry support reduces recidivism')).toBeNull();
  });

  // Every tab's spaces are judged by one lookup; another tab's arriving later must not reach in here.
  it('keeps its sections as the viewer left them while another tab’s spaces are looked up', async () => {
    twoAgendas();
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('Lula should be re-elected');
    fireEvent.click(screen.getByRole('button', { name: /Brazil election/ }));
    expect(screen.queryByText('Lula should be re-elected')).toBeNull();

    mocks.spacesPending = true;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.queryByText('Lula should be re-elected')).toBeNull();
    expect(screen.getByText('The courts are persecuting the Bolsonaros')).toBeInTheDocument();
    // A choice made in that window is still the day's.
    fireEvent.click(screen.getByRole('button', { name: /Earlier this week/ }));
    mocks.spacesPending = false;
    rerender(<DebateRematchPageClient sessionId="rematch-2" />);
    expect(await screen.findByText('A claim from Monday')).toBeInTheDocument();
    expect(screen.queryByText('Lula should be re-elected')).toBeNull();
  });

  it('keeps the tab and its list when a background refetch of the agendas fails', async () => {
    twoAgendas();
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('Lula should be re-elected');

    todays.error = new Error('graph unavailable');
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByRole('button', { name: /^Today’s claims/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Lula should be re-elected')).toBeInTheDocument();
  });

  it('lands where master does when only Earlier this week, folded, has anything to request', async () => {
    twoAgendas();
    mocks.excludedClaimIds = [CLAIM_SOURCE, T_LULA, T_AGE, T_COURTS, T_PRISON, T_VOTE];
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true');
    // Still one tap away.
    expect(screen.getByRole('button', { name: /^Today’s claims/ })).toBeInTheDocument();
  });

  // With every lookup answered on the first render, the landing is decided — and latched — at once.
  it('lands on Today’s claims when every lookup is already answered', async () => {
    twoAgendas();
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByText('Lula should be re-elected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Today’s claims/ })).toHaveAttribute('aria-pressed', 'true');
  });

  // An unresolved space reads as publishable, so the judgement must wait for the agendas' own spaces.
  it('waits for the agendas’ spaces to be judged before landing on them', async () => {
    const PERSONAL = '019fedae-72b6-7ab2-927a-df044d57c599';
    twoAgendas();
    todays.agendas = {
      newestDay: '2026-10-28',
      spaces: [
        { spaceId: PERSONAL, listedOn: '2026-10-28', sections: [section('block-x', PERSONAL, 'Read this', [T_LULA])] },
      ],
      earlier: [],
    };
    todays.loading = true;
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    // The agendas arrive; their space is still being looked up.
    todays.loading = false;
    mocks.spacesPending = true;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();

    mocks.spaceTypes[PERSONAL] = 'PERSONAL';
    mocks.spacesPending = false;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('heading', { name: 'Read this' })).toBeNull();
  });

  // A refetch of the counts — the gateway invalidates the whole `debates` root — must not take an
  // older claim out of Earlier this week while the picker is open.
  it('keeps Earlier this week as it opened when the counts are refetched', async () => {
    twoAgendas();
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('Lula should be re-elected');
    fireEvent.click(screen.getByRole('button', { name: /Earlier this week/ }));
    expect(screen.getByText('A claim from Monday')).toBeInTheDocument();

    todays.counts = new Map([
      [T_OLD_DEBATED, 1],
      [T_OLD, 1],
    ]);
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(screen.getByText('A claim from Monday')).toBeInTheDocument();
  });

  // GEO-3495: a section opened or closed is a filter choice on this list, by its data block.
  it('records a section toggle as a filter choice on the Today’s claims list', async () => {
    twoAgendas();
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByText('Lula should be re-elected');
    mocks.capture.mockClear();

    fireEvent.click(screen.getByRole('button', { name: /Brazil election/ }));
    fireEvent.click(screen.getByRole('button', { name: /Earlier this week/ }));

    const choices = mocks.capture.mock.calls
      .filter(([event, properties]) => event === 'action_completed' && properties?.target_type === 'section')
      .map(([, properties]) => [properties.list_id, properties.target_id, properties.filter_selected]);
    expect(choices).toEqual([
      ['todays_claims', 'block-brazil', false],
      ['todays_claims', 'earlier-this-week', true],
    ]);
  });

  it('lands where master does when no space has an agenda', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: /^Matches/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /^Today’s claims/ })).toBeNull();
  });
});

/**
 * GEO-3733. The picker offers only claims on a debate agenda: Matches and both positions tabs are
 * narrowed to them, and the tabs that draw from elsewhere are gone.
 */
describe('agenda-only picker', () => {
  const ON_AGENDA_THEIRS = '019fedb6-4a85-7d72-8e55-6ab19c2f8833';
  const OFF_AGENDA_MATCH = '019fedb7-5b96-7e83-9f66-7bc2ad4f9944';
  const OFF_AGENDA_THEIRS = '019fedb8-6ca7-7f94-a077-8cd3be509955';
  const OFF_AGENDA_MINE = '019fedb9-7db8-70a5-b188-9de4cf61aa66';

  function entity(id: string, name: string) {
    return {
      id,
      name,
      description: null,
      spaces: [SPACE_1],
      values: [{ property: { id: NAME_PROPERTY }, spaceId: SPACE_1, value: name }],
      relations: [],
    };
  }

  /** One agenda in SPACE_1 listing the shared claim and one only the opponent answered. */
  /** As the agendas hand ids out: normalised (`buildDebateAgendas`). */
  const bare = (id: string) => id.replace(/-/g, '').toLowerCase();

  function agendaListing(claimIds: string[]) {
    todays.agendas = {
      newestDay: '2026-11-13',
      spaces: [
        {
          spaceId: SPACE_1,
          listedOn: '2026-11-13',
          sections: [
            {
              id: 'block-today',
              agendaId: 'agenda-today',
              spaceId: SPACE_1,
              name: 'Today',
              claimIds: claimIds.map(bare),
              listedOn: '2026-11-13',
              listedAt: '2026-11-13T05:00:00+00:00',
            },
          ],
        },
      ],
      earlier: [],
    };
  }

  /**
   * Both on the agenda: a match (the shared claim) and one only the opponent answered. Off it: a
   * match, one only they answered, and one only the viewer answered. Every one of them would be
   * listed without the filter.
   */
  function mixedPositions() {
    mocks.entities = [
      sharedEntity(),
      entity(ON_AGENDA_THEIRS, 'On the agenda, theirs'),
      entity(OFF_AGENDA_MATCH, 'Off the agenda, a match'),
      entity(OFF_AGENDA_THEIRS, 'Off the agenda, theirs'),
      entity(OFF_AGENDA_MINE, 'Off the agenda, mine'),
    ];
    mocks.positions = [
      position('profile-local', CLAIM_SHARED, SPACE_1, true),
      position('profile-remote', CLAIM_SHARED, SPACE_1, false),
      position('profile-remote', ON_AGENDA_THEIRS, SPACE_1, true),
      position('profile-local', OFF_AGENDA_MATCH, SPACE_1, true),
      position('profile-remote', OFF_AGENDA_MATCH, SPACE_1, false),
      position('profile-remote', OFF_AGENDA_THEIRS, SPACE_1, true),
      position('profile-local', OFF_AGENDA_MINE, SPACE_1, true),
    ];
  }

  /** Waits for the room to land on a tab, whichever it is. */
  const landed = () =>
    waitFor(() =>
      expect(
        screen
          .getAllByRole('button')
          .some(button => button.getAttribute('aria-pressed') === 'true' && button.hasAttribute('data-tab-active'))
      ).toBe(true)
    );

  const OFF_AGENDA_NAMES = ['Off the agenda, a match', 'Off the agenda, theirs', 'Off the agenda, mine'];
  const expectNoOffAgendaClaims = () => {
    for (const name of OFF_AGENDA_NAMES) expect(screen.queryByText(name), name).toBeNull();
  };
  const tabButton = (name: RegExp) => screen.getByRole('button', { name });

  beforeEach(() => {
    pickerMode.agendaOnly = true;
    todays.agendas = { spaces: [], earlier: [], newestDay: null };
    todays.entities = [];
    todays.loading = false;
    todays.error = null;
    todays.counts = null;
    todays.countsAsked.length = 0;
    todays.members = {};
  });

  afterEach(() => {
    pickerMode.agendaOnly = false;
  });

  it('falls back to Today’s claims rather than Explore when no tab has anything', () => {
    expect(
      resolveLandingTab([
        ['todays', 'empty'],
        ['matches', 'empty'],
      ])
    ).toBe('todays');
  });

  it('lists only agenda claims on Matches, Their positions and My positions, and counts only those', async () => {
    mixedPositions();
    agendaListing([CLAIM_SHARED, ON_AGENDA_THEIRS]);
    todays.entities = [sharedEntity(), entity(ON_AGENDA_THEIRS, 'On the agenda, theirs')];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await landed();

    await showMatches();
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expectNoOffAgendaClaims();
    expect(tabButton(/^Matches/)).toHaveTextContent(/1$/);

    await showOpponentClaims();
    expect(screen.getByText('On the agenda, theirs')).toBeInTheDocument();
    expectNoOffAgendaClaims();

    await showMyPositions();
    expect(screen.getByText('A claim both participants chose')).toBeInTheDocument();
    expectNoOffAgendaClaims();
    expect(tabButton(/^My positions/)).toHaveTextContent(/1$/);
  });

  it('keeps Related and From this debate out of the strip, and asks for none of their data', async () => {
    mocks.previousDebateClaimsEnabled = true;
    agendaListing([CLAIM_SHARED]);
    todays.entities = [sharedEntity()];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await landed();

    expect(screen.queryByRole('button', { name: /^Related/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^From this debate/ })).toBeNull();
  });

  /** GEO-3775. Explore is back, narrowed to the agendas' claims by the server. */
  describe('Explore', () => {
    const stripOrder = () =>
      screen
        .getAllByRole('button')
        .filter(button => button.hasAttribute('data-tab-active') || button.hasAttribute('aria-pressed'))
        .map(button => button.textContent ?? '')
        .filter(label => /^(Their positions|Explore|My positions)/.test(label))
        .map(label => label.replace(/\d+$/, ''));

    it('sits between Their positions and My positions, and lists only agenda claims', async () => {
      agendaListing([CLAIM_SHARED]);
      todays.entities = [sharedEntity()];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await landed();
      expect(stripOrder()).toEqual(['Their positions', 'Explore', 'My positions']);

      await showExplore();
      expect(await screen.findByText('A claim both participants chose')).toBeInTheDocument();
      // On the tag, but on no agenda.
      expect(screen.queryByText('A newly published claim')).toBeNull();
      expect(mocks.taggedFiltersAskedFor.at(-1).onlyClaimIds).toEqual([bare(CLAIM_SHARED)]);
    });

    it('asks the tag for nothing until the agendas answer', async () => {
      todays.loading = true;
      const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
      await settleTabSwap();
      expect(mocks.featuredEnabledWith.length).toBeGreaterThan(0);
      expect(mocks.featuredEnabledWith.every(enabled => !enabled)).toBe(true);

      agendaListing([CLAIM_SHARED]);
      todays.entities = [sharedEntity()];
      todays.loading = false;
      rerender(<DebateRematchPageClient sessionId="rematch-1" />);
      // The warm-up runs once they are in, under the agenda-only key.
      await waitFor(() => expect(mocks.featuredEnabledWith).toContain(true));
      const asked = mocks.taggedFiltersAskedFor.filter((_, index) => mocks.featuredEnabledWith[index]);
      expect(asked.every(filters => filters.onlyClaimIds?.length === 1)).toBe(true);
    });

    it('calls an agenda outage an outage, not an empty list', async () => {
      todays.error = new Error('gaia unavailable');
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await landed();

      await showExplore();
      expect(screen.getByText('Something went wrong.')).toBeInTheDocument();
      expect(screen.queryByText('A newly published claim')).toBeNull();
      expect(mocks.featuredEnabledWith.every(enabled => !enabled)).toBe(true);
    });

    it('says so when the agendas list nothing', async () => {
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await landed();

      await showExplore();
      expect(
        await screen.findByText('No other claims on today’s agendas are available to debate yet.')
      ).toBeInTheDocument();
      expect(mocks.taggedFiltersAskedFor.at(-1).onlyClaimIds).toEqual([]);
    });

    it('attributes its cards to the agenda that lists them', async () => {
      agendaListing([CLAIM_SHARED]);
      todays.entities = [sharedEntity()];
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await landed();

      mocks.cardSurfaces.length = 0;
      await showExplore();
      await screen.findByText('A claim both participants chose');
      const card = [...mocks.cardSurfaces].reverse().find(surface => surface.claimId === CLAIM_SHARED);
      expect(card?.listId).toBe('rematch_explore');
      expect(card?.scope).toMatchObject({ agenda_id: 'agenda-today', agenda_date: '2026-11-13' });
    });
  });

  it('lands on Today’s claims when no agenda lists anything, and an empty Matches leads back to it', async () => {
    mixedPositions();
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: /^Today’s claims/, pressed: true })).toBeInTheDocument();
    expectNoOffAgendaClaims();

    await showMatches();
    expectNoOffAgendaClaims();
    fireEvent.click(screen.getByRole('button', { name: 'See today’s claims' }));
    await settleTabSwap();
    expect(tabButton(/^Today’s claims/)).toHaveAttribute('aria-pressed', 'true');
  });

  it('draws no position until the agendas are in, then only the agenda claims', async () => {
    mixedPositions();
    todays.loading = true;
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    expectNoOffAgendaClaims();
    // Counting, not a confident zero: the lists are not known until the agendas say what is on them.
    expect(screen.getByLabelText('Counting matches')).toBeInTheDocument();
    expect(screen.getByLabelText('Counting your positions')).toBeInTheDocument();

    agendaListing([CLAIM_SHARED, ON_AGENDA_THEIRS]);
    todays.entities = [sharedEntity(), entity(ON_AGENDA_THEIRS, 'On the agenda, theirs')];
    todays.loading = false;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await landed();

    await showOpponentClaims();
    expect(screen.getByText('On the agenda, theirs')).toBeInTheDocument();
    expectNoOffAgendaClaims();
  });

  it('lands without waiting on the feature flags that only From this debate needs', async () => {
    mixedPositions();
    mocks.featureFlagsHydrated = false;
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: /^Today’s claims/, pressed: true })).toBeInTheDocument();
  });

  it('calls an agenda outage an outage on the positions tabs, not an empty list', async () => {
    mixedPositions();
    todays.error = new Error('gaia unavailable');
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    expect(await screen.findByRole('button', { name: /^Today’s claims/, pressed: true })).toBeInTheDocument();

    // Not a confident zero on the badges either.
    expect(screen.getByLabelText('Counting matches')).toBeInTheDocument();

    await showOpponentClaims();
    expect(screen.getByText('Something went wrong.')).toBeInTheDocument();
    expectNoOffAgendaClaims();

    await showMyPositions();
    expect(screen.getByText('Something went wrong.')).toBeInTheDocument();
  });

  it('never offers Related, not even while the source debate is still loading', async () => {
    mocks.sourceDebateLoading = true;
    // The claim just argued carries a topic, so Related would search for neighbours if it ran.
    const withTopic = (id: string, name: string) => ({
      ...entity(id, name),
      relations: [
        {
          type: { id: TOPICS_PROPERTY_ID },
          spaceId: SPACE_1.replace(/-/g, ''),
          toEntity: { id: 'topic-gov', name: 'Governance' },
          isDeleted: false,
        },
      ],
    });
    mocks.entities = [sharedEntity(), withTopic(CLAIM_SOURCE, 'The claim just debated')];
    mocks.relatedEntities = [
      withTopic(CLAIM_SOURCE, 'The claim just debated'),
      withTopic(ON_AGENDA_THEIRS, 'A neighbour'),
    ];
    mocks.entityQueryEnabled.length = 0;
    mocks.recommendedAskedFor.length = 0;
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    expect(screen.queryByRole('button', { name: /^Related/ })).toBeNull();

    mocks.sourceDebateLoading = false;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^Today’s claims/, pressed: true });
    expect(screen.queryByRole('button', { name: /^Related/ })).toBeNull();
    // Neither Related's neighbour search nor the curated Recommended lookup is asked for anything.
    expect(mocks.entityQueryEnabled.every(enabled => enabled === false)).toBe(true);
    expect(mocks.recommendedAskedFor.every(ids => ids.length === 0)).toBe(true);
  });

  it('reports the landing under the GEO-3995 version', async () => {
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^Today’s claims/, pressed: true });

    expect(mocks.capture).toHaveBeenCalledWith(
      'feature_exposed',
      expect.objectContaining({
        feature_id: 'debate-rematch-landing-tab',
        feature_version: 'geo-3995-v1',
        landing_tab: 'todays_claims',
      })
    );
  });

  it('words the empty position tabs about today’s claims, not about every claim', async () => {
    mixedPositions();
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^Today’s claims/, pressed: true });

    await showMatches();
    expect(screen.getByText(/haven’t taken opposite sides on any of today’s claims yet/)).toBeInTheDocument();

    await showOpponentClaims();
    expect(screen.getByText(/hasn’t taken a side on any of today’s claims yet/)).toBeInTheDocument();

    await showMyPositions();
    expect(screen.getByText('You haven’t taken a position on any of today’s claims yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'See today’s claims' }));
    await settleTabSwap();
    expect(tabButton(/^Today’s claims/)).toHaveAttribute('aria-pressed', 'true');
  });

  it('attributes a positions card to the agenda that lists it, as a Today’s claims card is', async () => {
    mixedPositions();
    agendaListing([CLAIM_SHARED, ON_AGENDA_THEIRS]);
    todays.entities = [sharedEntity(), entity(ON_AGENDA_THEIRS, 'On the agenda, theirs')];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await landed();

    await showOpponentClaims();
    mocks.cardSurfaces.length = 0;
    await showMatches();
    await showOpponentClaims();
    const card = [...mocks.cardSurfaces].reverse().find(surface => surface.claimId === ON_AGENDA_THEIRS);
    expect(card?.listId).toBe('rematch_their_positions');
    expect(card?.scope).toMatchObject({
      agenda_id: 'agenda-today',
      agenda_date: '2026-11-13',
      list_section_id: 'block-today',
    });
  });

  /** A current section listing `claimIds` in `spaceId`'s agenda, named after the space. */
  function currentSection(spaceId: string, claimIds: string[]) {
    return {
      spaceId,
      listedOn: '2026-11-13',
      sections: [
        {
          id: `block-${spaceId}`,
          agendaId: `agenda-${spaceId}`,
          spaceId,
          name: `Agenda ${spaceId}`,
          claimIds: claimIds.map(bare),
          listedOn: '2026-11-13',
          listedAt: '2026-11-13T05:00:00+00:00',
        },
      ],
    };
  }

  /** The attribution of the last card drawn for `claimId` on `listId`. */
  const lastScope = (claimId: string, listId: string) =>
    [...mocks.cardSurfaces].reverse().find(surface => surface.claimId === claimId && surface.listId === listId)?.scope;

  it('credits a claim on two agendas to the one Today’s claims lists it under', async () => {
    mixedPositions();
    // gaia's order puts SPACE_2 first; Today's claims puts SPACE_1 first, where both debaters are members.
    todays.agendas = {
      newestDay: '2026-11-13',
      spaces: [currentSection(SPACE_2, [ON_AGENDA_THEIRS]), currentSection(SPACE_1, [ON_AGENDA_THEIRS])],
      earlier: [],
    };
    todays.members = { [SPACE_1.replace(/-/g, '').toLowerCase()]: 2 };
    todays.entities = [entity(ON_AGENDA_THEIRS, 'On the agenda, theirs')];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await landed();
    fireEvent.click(screen.getByRole('button', { name: /^Today’s claims/ }));
    await settleTabSwap();
    const todaysScope = lastScope(ON_AGENDA_THEIRS, 'todays_claims');
    expect(todaysScope).toMatchObject({ agenda_id: `agenda-${SPACE_1}` });

    await showOpponentClaims();
    expect(lastScope(ON_AGENDA_THEIRS, 'rematch_their_positions')).toMatchObject({
      agenda_id: todaysScope!.agenda_id,
      list_section_id: todaysScope!.list_section_id,
    });
  });

  it('credits a claim Today’s claims does not list to its current listing ahead of Earlier this week', async () => {
    const PERSONAL = '019fedae-72b6-7ab2-927a-df044d57c599';
    mocks.spaceTypes[PERSONAL] = 'PERSONAL';
    mixedPositions();
    // Current only in a space this pair cannot publish into; earlier in one they can, but debated
    // since, so Today's claims folds it away and the card falls back to the agendas themselves.
    todays.agendas = {
      newestDay: '2026-11-13',
      spaces: [currentSection(PERSONAL, [ON_AGENDA_THEIRS])],
      earlier: [
        {
          claimId: bare(ON_AGENDA_THEIRS),
          spaceId: SPACE_1,
          agendaId: 'agenda-old',
          listedOn: '2026-11-10',
          listedAt: '2026-11-10T05:00:00+00:00',
        },
      ],
    };
    todays.counts = new Map([[bare(ON_AGENDA_THEIRS), 1]]);
    todays.entities = [entity(ON_AGENDA_THEIRS, 'On the agenda, theirs')];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await landed();

    await showOpponentClaims();
    expect(lastScope(ON_AGENDA_THEIRS, 'rematch_their_positions')).toMatchObject({
      agenda_id: `agenda-${PERSONAL}`,
      agenda_date: '2026-11-13',
    });
  });

  it('still shows a request already made on a claim no agenda lists', async () => {
    mocks.session = session({
      status: 'request_pending',
      request: {
        id: 'request-1',
        status: 'pending',
        claim: claimSummary(CLAIM_SHARED, 'A claim both participants chose'),
        requester_user_id: 'user-remote',
        recipient_user_id: 'user-local',
        requester_position: true,
        requester_position_label: 'Agree',
        recipient_position: false,
        recipient_position_label: 'Disagree',
        response_kind: 'stance',
        turn_format_id: 'standard',
        created_at: '2026-07-10T10:00:00.000Z',
        expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      },
    });

    render(
      <DebateRoomProvider
        roomId="room-1"
        presence={{ state: 'present', opponentUserId: 'user-remote', opponentPresent: true }}
        rejoin={vi.fn().mockResolvedValue(true)}
      >
        <DebateRematchPageClient sessionId="rematch-1" />
      </DebateRoomProvider>
    );

    expect(await screen.findByRole('button', { name: 'Accept' })).toBeInTheDocument();
  });
});

/**
 * GEO-3995. "From the lobby": the highlights of the lobby the pair came from, read from its public
 * guest view, first in the strip and first to land on while the lobby is open.
 */
describe('From the lobby', () => {
  const L_TOP = 'b2000000000000000000000000000001';
  const L_NEXT = 'b2000000000000000000000000000002';
  const L_UNPUBLISHED = 'b2000000000000000000000000000003';
  const OFF_AGENDA_THEIRS = 'b2000000000000000000000000000004';
  const bare = (id: string) => id.replace(/-/g, '').toLowerCase();

  function entity(id: string, name: string) {
    return {
      id,
      name,
      description: null,
      spaces: [SPACE_1],
      values: [{ property: { id: NAME_PROPERTY }, spaceId: SPACE_1, value: name }],
      relations: [],
    };
  }

  function agendaListing(claimIds: string[]) {
    todays.agendas = {
      newestDay: '2026-12-09',
      spaces: [
        {
          spaceId: SPACE_1,
          listedOn: '2026-12-09',
          sections: [
            {
              id: 'block-today',
              agendaId: 'agenda-today',
              spaceId: SPACE_1,
              name: 'Today',
              claimIds: claimIds.map(bare),
              listedOn: '2026-12-09',
              listedAt: '2026-12-09T05:00:00+00:00',
            },
          ],
        },
      ],
      earlier: [],
    };
  }

  /** The guest view of an open lobby whose hosts highlighted these claims, top first. */
  function openLobby(claimIds: string[]) {
    lobbyGuest.view = {
      lobby: { call: null },
      claims: null,
      highlights: {
        lobby_id: 'lobby-1',
        as_of: null,
        highlights: claimIds.map((claimId, index) => ({
          claim: {
            id: `row-${claimId}`,
            space_id: SPACE_1,
            claim_entity_id: claimId,
            claim: claimId,
            description: null,
          },
          highlighted_by: null,
          highlighted_at: '2026-12-09T10:00:00Z',
          position: index,
        })),
        room_vote: null,
      },
    };
  }

  function closeLobby() {
    lobbyGuest.view = { lobby: { call: null }, claims: null, highlights: null };
  }

  const stripLabels = () =>
    screen
      .getAllByRole('button')
      .filter(button => button.hasAttribute('data-tab-active'))
      .map(button => (button.textContent ?? '').replace(/\d+$/, ''));

  const landingReport = () =>
    mocks.capture.mock.calls.find(
      ([event, properties]) =>
        event === 'feature_exposed' &&
        (properties as { feature_id?: string }).feature_id === 'debate-rematch-landing-tab'
    )?.[1] as Record<string, unknown> | undefined;

  beforeEach(() => {
    pickerMode.agendaOnly = true;
    todays.agendas = { spaces: [], earlier: [], newestDay: null };
    todays.entities = [];
    todays.loading = false;
    todays.error = null;
    todays.counts = null;
    todays.countsAsked.length = 0;
    todays.members = {};
    lobbyGuest.view = undefined;
    lobbyGuest.loading = false;
    lobbyGuest.error = null;
    lobbyGuest.asked.length = 0;
    mocks.session = session({ lobby_id: 'lobby-1' });
    agendaListing([CLAIM_SHARED]);
    todays.entities = [sharedEntity()];
    // L_UNPUBLISHED has no entity: the graph doesn't have it, so it can't be a card.
    mocks.entities = [
      sharedEntity(),
      entity(L_TOP, 'Highlighted first by the hosts'),
      entity(L_NEXT, 'Highlighted second by the hosts'),
      entity(OFF_AGENDA_THEIRS, 'Off the agenda, theirs, not highlighted'),
    ];
  });

  afterEach(() => {
    pickerMode.agendaOnly = false;
    lobbyGuest.view = undefined;
    lobbyGuest.error = null;
  });

  const debatedLobbyClaim = (claimId: string, name: string) => ({
    ...sharedClaim(),
    claim: claimSummary(claimId, name),
    previously_debated: true,
  });
  const lobbyTab = () => screen.queryByRole('button', { name: /^From the lobby/ });

  /**
   * The tab's first-load states, input → offered, landing, and what the tab draws. Each lands on
   * Today's claims (it has a claim) unless the lobby tab has one to debate.
   */
  it.each([
    {
      state: 'the guest view fails: read as no lobby, not as an error',
      arrange: () => {
        openLobby([L_TOP]);
        lobbyGuest.error = new Error('guest view failed');
      },
      offered: false,
      lands: 'todays',
      draws: null,
    },
    {
      state: 'the graph read fails with nothing held: offered with the error, not landed on',
      arrange: () => {
        openLobby([L_TOP]);
        mocks.entityHydrationErrorFor = L_TOP;
      },
      offered: true,
      lands: 'todays',
      draws: 'Something went wrong.',
    },
    {
      state: 'geo-chat’s rows fail but the graph answers: drawn, as geo-chat only refines them',
      arrange: () => {
        openLobby([L_TOP]);
        mocks.rematchLookupErrorFor = L_TOP;
      },
      offered: true,
      lands: 'lobby',
      draws: 'Highlighted first by the hosts',
    },
    {
      state: 'no highlight is usable: no tab',
      arrange: () => openLobby([L_UNPUBLISHED]),
      offered: false,
      lands: 'todays',
      draws: null,
    },
    {
      state: 'every usable highlight is already debated: offered empty, not landed on',
      arrange: () => {
        openLobby([L_TOP]);
        mocks.claims = [debatedLobbyClaim(L_TOP, 'Highlighted first by the hosts')];
      },
      offered: true,
      lands: 'todays',
      // The page's own copy for a list that is all "Already debated", as on every tab.
      draws: 'You and Salina have already debated every claim here.',
    },
  ])('on first load, when $state', async ({ arrange, offered, lands, draws }) => {
    arrange();
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', {
      name: lands === 'lobby' ? /^From the lobby/ : /^Today’s claims/,
      pressed: true,
    });
    await waitFor(() => expect(landingReport()).toBeDefined());
    if (!offered) {
      expect(lobbyTab()).toBeNull();
      return;
    }
    expect(lobbyTab()).not.toBeNull();
    if (lands !== 'lobby') fireEvent.click(lobbyTab()!);
    expect(await screen.findByText(draws!)).toBeInTheDocument();
    if (draws !== 'Something went wrong.') expect(screen.queryByText('Something went wrong.')).toBeNull();
  });

  it('keeps the count at 0, not a skeleton, while a host’s new highlight loads and every usable one is debated', async () => {
    openLobby([L_TOP]);
    mocks.claims = [debatedLobbyClaim(L_TOP, 'Highlighted first by the hosts')];
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^Today’s claims/, pressed: true });
    expect(lobbyTab()).toHaveTextContent(/0$/);

    mocks.entityHydrationLoadingFor = L_NEXT;
    openLobby([L_TOP, L_NEXT]);
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    expect(within(lobbyTab()!).queryByLabelText('Counting claims from the lobby')).toBeNull();
    expect(lobbyTab()).toHaveTextContent(/0$/);
  });

  it('stays out of the strip while a host’s new highlight loads when none so far is usable', async () => {
    openLobby([L_UNPUBLISHED]);
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^Today’s claims/, pressed: true });
    expect(lobbyTab()).toBeNull();

    mocks.entityHydrationLoadingFor = L_TOP;
    openLobby([L_UNPUBLISHED, L_TOP]);
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    expect(lobbyTab()).toBeNull();

    // And in once the new one's rows land.
    mocks.entityHydrationLoadingFor = null;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await waitFor(() => expect(lobbyTab()).not.toBeNull());
  });

  it('shows no error while geo-chat’s read has failed and the graph read is still out', async () => {
    openLobby([L_TOP]);
    mocks.entityHydrationLoadingFor = L_TOP;
    mocks.rematchLookupErrorFor = L_TOP;
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await waitFor(() => expect(lobbyTab()).not.toBeNull());
    fireEvent.click(lobbyTab()!);
    await settleTabSwap();
    expect(screen.queryByText('Something went wrong.')).toBeNull();

    mocks.entityHydrationLoadingFor = null;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    expect(await screen.findByText('Highlighted first by the hosts')).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong.')).toBeNull();
  });

  it('brings the tab in only with its rows when a guest view that failed first later names a claim', async () => {
    openLobby([L_TOP]);
    lobbyGuest.error = new Error('guest view failed');
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^Today’s claims/, pressed: true });

    lobbyGuest.error = null;
    mocks.entityHydrationLoadingFor = L_TOP;
    mocks.rematchLookupErrorFor = L_TOP;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    expect(lobbyTab()).toBeNull();

    mocks.entityHydrationLoadingFor = null;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await waitFor(() => expect(lobbyTab()).not.toBeNull());
    fireEvent.click(lobbyTab()!);
    expect(await screen.findByText('Highlighted first by the hosts')).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong.')).toBeNull();
  });

  it('leads the strip and the landing, lists the highlights in the hosts’ order and counts the usable ones', async () => {
    // Host order, not id order: the second id is on top.
    openLobby([L_NEXT, L_UNPUBLISHED, L_TOP]);
    render(<DebateRematchPageClient sessionId="rematch-1" />);

    const tab = await screen.findByRole('button', { name: /^From the lobby/, pressed: true });
    expect(tab).toHaveTextContent(/2$/);
    expect(stripLabels()[0]).toBe('From the lobby');

    const top = await screen.findByText('Highlighted second by the hosts');
    const next = screen.getByText('Highlighted first by the hosts');
    expect(top.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // No agenda filter here: neither is on today's agenda.
    expect(screen.queryByText('A claim both participants chose')).toBeNull();
    // Search only, no facet menus.
    expect(screen.getByRole('textbox', { name: 'Search claims' })).toBeInTheDocument();

    // Read from the public guest view, polled only while the lobby is open.
    expect(lobbyGuest.asked.at(-1)).toEqual({ lobbyId: 'lobby-1', enabled: true, poll: 'while-open' });
    await waitFor(() =>
      expect(landingReport()).toEqual(
        expect.objectContaining({
          feature_version: 'geo-3995-v1',
          landing_tab: 'from_the_lobby',
          from_the_lobby_count: 2,
        })
      )
    );
  });

  it('waits for the guest view before landing anywhere', async () => {
    lobbyGuest.loading = true;
    openLobby([L_TOP]);
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    // Today's claims has a claim, but the lobby comes first and has not answered.
    expect(screen.queryByRole('button', { name: /^Today’s claims/, pressed: true })).toBeNull();
    expect(landingReport()).toBeUndefined();

    lobbyGuest.loading = false;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^From the lobby/, pressed: true });
  });

  it('admits the highlights on the tabs the agendas narrow', async () => {
    openLobby([L_TOP]);
    mocks.positions = [
      position('profile-remote', L_TOP, SPACE_1, true),
      position('profile-remote', OFF_AGENDA_THEIRS, SPACE_1, true),
    ];
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^From the lobby/, pressed: true });

    await showOpponentClaims();
    expect(await screen.findByText('Highlighted first by the hosts')).toBeInTheDocument();
    expect(screen.queryByText('Off the agenda, theirs, not highlighted')).toBeNull();

    await showExplore();
    await waitFor(() =>
      expect(mocks.taggedFiltersAskedFor.at(-1).onlyClaimIds).toEqual([bare(CLAIM_SHARED), L_TOP].sort())
    );
  });

  it('asks Explore’s catalog only once the lobby’s highlights are known', async () => {
    lobbyGuest.loading = true;
    openLobby([L_TOP]);
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    // The warm-up would fill a key Explore never opens: the agendas' ids without the highlight.
    expect(mocks.featuredEnabledWith.some(Boolean)).toBe(false);

    lobbyGuest.loading = false;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^From the lobby/, pressed: true });
    await waitFor(() => expect(mocks.featuredEnabledWith.some(Boolean)).toBe(true));
    const asked = mocks.taggedFiltersAskedFor.filter(
      (_filters: unknown, index: number) => mocks.featuredEnabledWith[index]
    );
    for (const filters of asked) expect(filters.onlyClaimIds).toContain(L_TOP);
  });

  it('keeps “Already debated” open while a host’s new highlight loads', async () => {
    mocks.claims = [
      { ...sharedClaim(), claim: claimSummary(L_TOP, 'Highlighted first by the hosts'), previously_debated: true },
    ];
    openLobby([L_TOP, L_NEXT]);
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^From the lobby/, pressed: true });
    fireEvent.click(await screen.findByRole('button', { name: /Already debated with Salina/ }));
    expect(screen.getByRole('button', { name: /Already debated with Salina/ })).toHaveAttribute(
      'aria-expanded',
      'true'
    );

    // Another host highlights a claim; its rows are still on their way.
    mocks.entityHydrationLoadingFor = OFF_AGENDA_THEIRS;
    openLobby([L_TOP, L_NEXT, OFF_AGENDA_THEIRS]);
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    expect(screen.getByRole('button', { name: /Already debated with Salina/ })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(screen.getByText('Highlighted second by the hosts')).toBeInTheDocument();
  });

  it('keeps the list it holds when the read for a host’s new highlight fails', async () => {
    openLobby([L_TOP]);
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^From the lobby/, pressed: true });
    expect(await screen.findByText('Highlighted first by the hosts')).toBeInTheDocument();

    // Another host highlights a claim, and geo-chat's one-shot read for it fails.
    mocks.rematchLookupErrorFor = L_NEXT;
    openLobby([L_TOP, L_NEXT]);
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    expect(screen.getByText('Highlighted first by the hosts')).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong.')).toBeNull();
  });

  it('keeps the list it holds when the graph read for a host’s new highlight fails', async () => {
    openLobby([L_TOP]);
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^From the lobby/, pressed: true });
    expect(await screen.findByText('Highlighted first by the hosts')).toBeInTheDocument();

    // Another host highlights a claim. The graph batch is keyed on every id, so the failed read
    // answers nothing for the claims already drawn either.
    mocks.entityHydrationErrorFor = L_NEXT;
    openLobby([L_TOP, L_NEXT]);
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    expect(screen.getByText('Highlighted first by the hosts')).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong.')).toBeNull();
  });

  it('leaves the strip when the lobby closes, and the other tabs go back to the agendas alone', async () => {
    openLobby([L_TOP]);
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^From the lobby/, pressed: true });

    closeLobby();
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await waitFor(() => expect(screen.queryByRole('button', { name: /^From the lobby/ })).toBeNull());
    // Agenda-only, a tab that went falls back to Today's claims.
    expect(screen.getByRole('button', { name: /^Today’s claims/ })).toHaveAttribute('aria-pressed', 'true');

    await showExplore();
    await waitFor(() => expect(mocks.taggedFiltersAskedFor.at(-1).onlyClaimIds).toEqual([bare(CLAIM_SHARED)]));
  });

  it('is not in the strip for a lobby with nothing highlighted', async () => {
    openLobby([]);
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^Today’s claims/, pressed: true });
    expect(screen.queryByRole('button', { name: /^From the lobby/ })).toBeNull();
  });

  it('falls back to the source debate’s lobby only when geo-chat sends no lobby_id at all', async () => {
    // A geo-chat from before #408 (a rollback) has no `lobby_id` on the session.
    const { lobby_id: _omitted, ...withoutLobby } = session();
    mocks.session = withoutLobby;
    mocks.sourceDebate = { claim: { claim_entity_id: CLAIM_SOURCE, space_id: SPACE_1 }, lobby_id: 'lobby-1' };
    mocks.sourceDebateLoading = true;
    openLobby([L_TOP]);
    const { rerender } = render(<DebateRematchPageClient sessionId="rematch-1" />);
    await settleTabSwap();
    // The fallback is still loading: nothing lands before it says.
    expect(landingReport()).toBeUndefined();

    mocks.sourceDebateLoading = false;
    rerender(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^From the lobby/, pressed: true });
    expect(lobbyGuest.asked.at(-1)).toEqual({ lobbyId: 'lobby-1', enabled: true, poll: 'while-open' });
    cleanup();

    // An explicit null is geo-chat saying there is no lobby, whatever the debate says.
    mocks.session = session({ lobby_id: null });
    render(<DebateRematchPageClient sessionId="rematch-1" />);
    await screen.findByRole('button', { name: /^Today’s claims/, pressed: true });
    expect(screen.queryByRole('button', { name: /^From the lobby/ })).toBeNull();
  });

  it('changes nothing for a pair who did not come from a lobby', async () => {
    // Older geo-chat sends no `lobby_id` at all; a profile challenge sends null.
    for (const lobbyId of [undefined, null]) {
      mocks.capture.mockClear();
      const { lobby_id: _omitted, ...withoutLobby } = session();
      mocks.session = lobbyId === undefined ? withoutLobby : session({ lobby_id: lobbyId });
      openLobby([L_TOP]);
      render(<DebateRematchPageClient sessionId="rematch-1" />);
      await screen.findByRole('button', { name: /^Today’s claims/, pressed: true });

      expect(screen.queryByRole('button', { name: /^From the lobby/ })).toBeNull();
      expect(lobbyGuest.asked.every(asked => !asked.enabled)).toBe(true);
      await waitFor(() => expect(landingReport()).toBeDefined());
      expect(landingReport()).toEqual(expect.objectContaining({ feature_version: 'geo-3995-v1' }));
      expect(landingReport()).not.toHaveProperty('from_the_lobby_count');
      cleanup();
    }
  });
});
