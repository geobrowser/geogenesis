'use client';

import { useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import cx from 'classnames';
import { useAtom, useAtomValue } from 'jotai';

import { DEBATE_TAG_ID } from '~/core/debates/ontology';
import { useInfiniteScrollSentinel } from '~/core/hooks/use-infinite-scroll-sentinel';
import { usePersonalSpaceId } from '~/core/hooks/use-personal-space-id';
import { usePrivySignIn } from '~/core/hooks/use-privy-sign-in';
import { spaceLabel, useSpaceLabels } from '~/core/hooks/use-space-labels';
import { normId } from '~/core/utils/norm-id';

import { Input } from '~/design-system/input';

import type { MatchmakingClaim, MatchmakingClaimsFilter, MatchmakingClaimsQuery } from '../api';
import { eligibleClaimSpaceIds, isClaimSpaceAllowed } from '../claim-space-allowlist';
import {
  DebateClaimCardSurface,
  type DebateClaimListId,
  type DrawnHubList,
  type HubTabName,
  useRecordClaimFilter,
  useRecordedSpaceTopicFilters,
  useReportDrawnHubList,
} from '../debate-claim-card-surface';
import { useDebateActivity, useDebateClaimsBySpaces, useGeoChatAuth } from '../hooks';
import {
  type TaggedClaim,
  type TaggedClaimFilters,
  tagDisplaySpaceId,
  useTaggedAnsweredCount,
  useTaggedClaims,
  useTaggedSpaceFacet,
  useTaggedTopicFacet,
} from '../tagged-claims';
import { type AgendaClaimFilter, INACTIVE_AGENDA_FILTER, hubCardScope } from '../todays-claims/agenda-claim-filter';
import { useClaimSpaceAllowlist } from '../use-claim-space-allowlist';
import { isSpaceDebatePublishable, useDebatePublishableSpaces } from '../use-debate-publishable-spaces';
import { claimRowKey } from './claim-row-key';
import { fromClaimsFilterSearch } from './claims-filter-params';
import { type AnsweredState, useCollapseAnswered } from './collapse-answered';
import { DebateHoursNote } from './debate-hours-note';
import { useDebateRequests } from './hooks';
import type { DebateAnalyticsSurface } from './hub-analytics';
import { HubFacetRail } from './hub-facet-rail';
import { type HubFilterOption, HubMultiFilterMenu, pickerLabel } from './hub-filter-menu';
import { PanelFiltersBar, type PanelListFilters } from './hub-filters';
import { HubCardList } from './hub-motion';
import { useHubScrollSelector } from './hub-scroll';
import { HubQueryState, HubSkeleton, exploreClaimsAction } from './hub-states';
import { HideMyPositionsSwitch } from './matches-only-switch';
import { MatchmakingClaimCard } from './matchmaking-claim-card';
import { OutboundRequestCard } from './outbound-request-card';
import {
  claimRowGroups,
  placedAnswersReady,
  placedClaimKey,
  rowsByPlacedClaim,
  taggedClaimEntry,
} from './tagged-claim-entry';
import { countBy, inEverySpace, keepSelectableTopics, keepSelectedVisible, orderFacetOptions } from './topic-facets';
import { useClaimRowTopics, useHeldClaimRows, useRowTopicFacet } from './use-claim-rows';
import { useDebouncedSearch } from './use-debounced-search';
import { useDebouncedSelection } from './use-debounced-selection';
import { useScopedMatchmakingClaims } from './use-scoped-claims';
import { useSpaceFilterMenu } from './use-space-filter-selection';
import {
  type DebatesHubTab,
  debatesHubExploreSearchAtom,
  debatesHubExploreSpaceIdsAtom,
  debatesHubExploreSpaceSeedSpentAtom,
  debatesHubExploreTopicIdsAtom,
  debatesHubHideMyPositionsAtom,
  debatesHubLobbySearchAtom,
  debatesHubLobbySpaceIdsAtom,
  debatesHubLobbySpaceSeedSpentAtom,
  debatesHubLobbyTopicIdsAtom,
  debatesHubPanelExploreSearchAtom,
  debatesHubPanelExploreSpaceIdsAtom,
  debatesHubPanelExploreSpaceSeedSpentAtom,
  debatesHubPanelExploreTopicIdsAtom,
  debatesHubPanelMatchesSearchAtom,
  debatesHubPanelMatchesSpaceIdsAtom,
  debatesHubPanelMatchesSpaceSeedSpentAtom,
  debatesHubPanelMatchesTopicIdsAtom,
  debatesHubPositionsSearchAtom,
  debatesHubPositionsSpaceIdsAtom,
  debatesHubPositionsSpaceSeedSpentAtom,
  debatesHubPositionsTopicIdsAtom,
  lobbyExploreSearchAtom,
  lobbyExploreSpaceIdsAtom,
  lobbyExploreSpaceSeedSpentAtom,
  lobbyExploreTopicIdsAtom,
} from '~/atoms';

/**
 * Which list a surface is showing.
 *
 * `all` is the tab's own rather than geo-chat's: the index has no notion of that tag, so it swaps
 * the list's *source* for the knowledge graph rather than changing a query param (GEO-2771).
 *
 * `mine` and `debate_now` stay geo-chat's. Both are viewer-relative and scored on who is available
 * and who this viewer is already pair-blocked with, which is not in the graph at any price.
 */
type ClaimsTabFilter = 'all' | 'mine' | 'debate_now';

/**
 * The one filter the graph answers, and the tag it asks for.
 *
 * Absent from this map means geo-chat's index answers instead — which is the whole of the branching
 * in this file, so it is stated once here rather than tested per call site.
 */
const TAG_FOR_FILTER: Partial<Record<ClaimsTabFilter, string>> = {
  all: DEBATE_TAG_ID,
};

/** What an empty list means, which differs by where the list came from. */
const NOTHING_HERE: Record<ClaimsTabFilter, string> = {
  all: 'No claims have been tagged for debate yet.',
  mine: 'You haven’t taken a position on any claims yet.',
  debate_now: 'Nobody is ready to debate you on a claim right now.',
};

/** The same, on a list narrowed to the agendas' claims (GEO-3775). */
const AGENDA_NOTHING_HERE: Record<ClaimsTabFilter, string> = {
  all: 'No claims are on today’s agendas yet.',
  mine: 'You haven’t taken a position on any of today’s claims yet.',
  debate_now: 'Nobody is ready to debate you on one of today’s claims right now.',
};

/**
 * Key prefixes for the two lookups behind the graph-sourced list, so "Try again" can reach them.
 *
 * Written out rather than derived, because both are keyed per batch — by id chunk and by space —
 * and the retry has to cover every batch rather than the one that happened to fail. Kept in step
 * with `claimPickerEntitiesQueryKey` and `debateQueryKeys.claims`.
 */
const CLAIM_ENTITIES_QUERY_PREFIX = ['claim-picker', 'entities'] as const;

const DEBATE_CLAIMS_QUERY_PREFIX = ['debates', 'claims'] as const;

/**
 * Cross-space claim discovery. Search, the space, topic and position filters, and the sort (people
 * available now → total positions → recency) all run server-side, and the response carries a facet
 * for each filter dimension describing the whole filtered corpus rather than the pages walked so
 * far (GEO-2659). The viewer's eligible spaces go out as `space_ids` and the picked topics as
 * `topic_ids`, so neither is a page-local filter any more and the list is whatever the index says.
 *
 * The server still returns `topics: []` on every row, which is not the contradiction it looks
 * like: the rows are filtered, and the topic answer rides in the facet beside them. Only Explore
 * resolves topics itself, because its list comes from the knowledge graph and the index has never
 * seen it.
 */
/**
 * Which surface is drawing this list (GEO-2861).
 *
 * Each variant is fixed to one list: Lobby is `debate_now`, Explore the Debate tag, Positions the
 * viewer's own. The panel gives each a tab (Lobby also has a Matches toggle); the workspace picks
 * among them with the menu beside search.
 *
 * They hold their filter selections apart — narrowing what you can debate right now is a different
 * act from narrowing what you are browsing, and from narrowing what you have already answered — so
 * the atoms come from here rather than being read directly.
 */
export type ClaimsTabVariant = 'explore' | 'lobby' | 'positions';

/** Every list the tab draws: the hub's, plus the debate lobby's Explore tab (`lobbyExplore`). */
export type ClaimsListVariant = ClaimsTabVariant | 'lobbyExplore';

/** Every value the `list` param may name, for validating one that arrived from outside. */
export const CLAIMS_TAB_VARIANTS: readonly ClaimsTabVariant[] = ['explore', 'lobby', 'positions'];

export const DEFAULT_WORKSPACE_LIST: ClaimsTabVariant = 'explore';

/**
 * The seed a variant should apply for a query, or null when the link names a different list.
 *
 * No spent marker any more. It used to hold a module-level set of `(list, query)` pairs so a second
 * mount could not re-apply a link — but the workspace is the only caller now, and it does not
 * remount on a query change, so that guard belongs there instead. Worse, the marker refused a
 * genuine re-navigation: Back and then Forward to a URL already visited read as spent, and the
 * filters it named never came back.
 *
 * Pure, so the caller decides when to ask and what "already applied" means.
 */
export function readUrlSeed(variant: ClaimsTabVariant, query: string) {
  const seed = fromClaimsFilterSearch(new URLSearchParams(query), CLAIMS_TAB_VARIANTS);

  if ((seed.list ?? DEFAULT_WORKSPACE_LIST) !== variant) return null;

  return seed;
}

/**
 * Which surface is drawing it, which is a different question from which list it draws (GEO-2726).
 *
 * `variant` picks the question and the selections; this picks the furniture. The workspace has room
 * for an open facet rail where the panel has 400px and menus, and both arrangements ask the same
 * thing of the same atoms — so the two are orthogonal and compose, rather than one being a third
 * variant.
 */
export type ClaimsLayout = 'panel' | 'workspace';

/**
 * `workspace`: facet rail + list; panel menus are the narrow fallback.
 *
 * Keyed by variant, and these are full screen's. The side panel reads its own (`PANEL_ATOMS`), since
 * it narrows by every pick where full screen takes any of them and seeds member spaces (GEO-3463).
 *
 * So the expand link is how a panel selection reaches the workspace: it carries it in the URL, and
 * the workspace seeds from it on mount — the same way a shared or reopened `/matchmaking?…` arrives.
 * The workspace writes changes back to the URL (GEO-3298) so the address bar stays a link to what is
 * on screen; the panel does not.
 */
export const VARIANT_ATOMS = {
  explore: {
    spaceIds: debatesHubExploreSpaceIdsAtom,
    topicIds: debatesHubExploreTopicIdsAtom,
    search: debatesHubExploreSearchAtom,
    seedSpent: debatesHubExploreSpaceSeedSpentAtom,
  },
  positions: {
    spaceIds: debatesHubPositionsSpaceIdsAtom,
    topicIds: debatesHubPositionsTopicIdsAtom,
    search: debatesHubPositionsSearchAtom,
    seedSpent: debatesHubPositionsSpaceSeedSpentAtom,
  },
  lobby: {
    spaceIds: debatesHubLobbySpaceIdsAtom,
    topicIds: debatesHubLobbyTopicIdsAtom,
    // Shared with the matches list, so flipping "Matches only" narrows what the viewer typed
    // rather than discarding it — the same reason the two selections above are shared.
    search: debatesHubLobbySearchAtom,
    seedSpent: debatesHubLobbySpaceSeedSpentAtom,
  },
  lobbyExplore: {
    spaceIds: lobbyExploreSpaceIdsAtom,
    topicIds: lobbyExploreTopicIdsAtom,
    search: lobbyExploreSearchAtom,
    seedSpent: lobbyExploreSpaceSeedSpentAtom,
  },
} as const satisfies Record<ClaimsListVariant, unknown>;

/**
 * The side panel's selections, one per tab (GEO-3463): Matches' and Explore's, each kept across the
 * lists that tab swaps between. Apart from full screen's above, which read picks differently.
 */
export const PANEL_ATOMS = {
  panelMatches: {
    spaceIds: debatesHubPanelMatchesSpaceIdsAtom,
    topicIds: debatesHubPanelMatchesTopicIdsAtom,
    search: debatesHubPanelMatchesSearchAtom,
    seedSpent: debatesHubPanelMatchesSpaceSeedSpentAtom,
  },
  panelExplore: {
    spaceIds: debatesHubPanelExploreSpaceIdsAtom,
    topicIds: debatesHubPanelExploreTopicIdsAtom,
    search: debatesHubPanelExploreSearchAtom,
    seedSpent: debatesHubPanelExploreSpaceSeedSpentAtom,
  },
} as const;

export type PanelAtomsKey = keyof typeof PANEL_ATOMS;

/** Whose search and selection a list reads: a list's own, or a panel tab's. */
export type FilterAtomsKey = ClaimsListVariant | PanelAtomsKey;

export const FILTER_ATOMS = { ...VARIANT_ATOMS, ...PANEL_ATOMS } as const satisfies Record<FilterAtomsKey, unknown>;

/**
 * Where each list reports, and whether it hides the viewer's answered claims. `lobbyExplore` reads the
 * Debate tag like `explore`, but its cards offer requests only on a side taken, so it keeps them.
 */
const LIST_SURFACE: Record<ClaimsListVariant, { analyticsSurface: DebateAnalyticsSurface; hidesAnswered: boolean }> = {
  explore: { analyticsSurface: 'hub', hidesAnswered: true },
  lobby: { analyticsSurface: 'hub', hidesAnswered: true },
  positions: { analyticsSurface: 'hub', hidesAnswered: true },
  lobbyExplore: { analyticsSurface: 'lobby', hidesAnswered: false },
};

/** GEO-3495. Each list, as claim card impressions, requests and filter choices name it. */
const CLAIMS_LIST_IDS: Record<ClaimsListVariant, DebateClaimListId> = {
  explore: 'hub_explore',
  lobby: 'hub_lobby',
  positions: 'hub_my_positions',
  lobbyExplore: 'lobby_explore',
};

/** GEO-3495. The hub tabs that are claim lists, by the name a press on them records. */
const HUB_TAB_NAMES: Partial<Record<DebatesHubTab, HubTabName>> = {
  lobby: 'matches',
  explore: 'explore',
  positions: 'my_positions',
};

/**
 * GEO-3495. Records a press from `shown`, the hub tab a host is drawing, onto another claim tab: for
 * the side panel's tab row and full screen's list picker alike. It names the tab pressed, not a
 * list: which list a hub tab draws is decided by its own filters once it is open. It is recorded as
 * leaving the list on screen, which that list reports itself (`useReportDrawnHubList`); a press from
 * People or Requests left no list.
 */
export function useRecordHubTabPress(shown: DebatesHubTab, drawn: DrawnHubList) {
  const recordFilter = useRecordClaimFilter('debate_matchmaking');
  const drawnList = useAtomValue(drawn);
  return (to: DebatesHubTab) => {
    const name = HUB_TAB_NAMES[to];
    if (to === shown || !name) return;
    recordFilter(HUB_TAB_NAMES[shown] ? drawnList : null, { kind: 'hub_tab', value: name });
  };
}

/** What the tab would hand its own card, for a host drawing the card itself. */
export type ClaimCardDefaults = { answersReady: boolean; allowsSignedOutVotes: boolean };

const NO_KEPT_ROWS: MatchmakingClaim[] = [];

export function ClaimsTab({
  variant = 'explore',
  renderClaim,
  onVisibleClaims,
  stickyTopClassName,
  trailing,
  warm = false,
  listId: listIdOverride,
  onSettledEmpty,
  onTabChange,
  layout = 'panel',
  scopePicker,
  atomsFrom,
  panelFilters,
  notice,
  keepClaim,
  agendaFilter = INACTIVE_AGENDA_FILTER,
  collapsesAnswered: collapsesAnsweredOverride,
}: {
  variant?: ClaimsListVariant;
  /**
   * Whose search and space/topic selection this list reads, when not its own variant's (GEO-3463).
   * The panel's Explore swaps between three lists under its Show control and Matches between two,
   * and what the viewer typed or picked should not change when the list under it does — so each
   * panel tab reads its own (`PANEL_ATOMS`), never full screen's.
   */
  atomsFrom?: FilterAtomsKey;
  /**
   * The side panel's one search field and Filters button in place of the menus row (GEO-3463), with
   * this tab's Sort and switches. Panel layout only; the workspace keeps its rail.
   */
  panelFilters?: PanelListFilters;
  /**
   * Above the list, under the filters: what the panel wants said about this list (GEO-3463). As a
   * function, told whether the list has rows, for a line about the rows that must not sit over the
   * list's own empty state, and whether a search, space or topic narrows it (GEO-3995: the lobby's
   * highlights stand above an unnarrowed list only).
   */
  notice?: React.ReactNode | ((listHasRows: boolean, narrowed: boolean) => React.ReactNode);
  /** Leaves out rows the list's source cannot narrow by itself, e.g. claims with nobody on the other side. */
  keepClaim?: (entry: MatchmakingClaim) => boolean;
  /**
   * GEO-3775. Only claims a debate agenda lists, from the surface's one filter. The tag is narrowed
   * by the server (`onlyClaimIds`); geo-chat's lists are asked for the agendas' spaces only and
   * narrowed by claim here, with their space and topic counts taken from the rows in hand. Nothing
   * is drawn or asked for until the agendas answer. Unset, the list is unchanged (the lobby's).
   */
  agendaFilter?: AgendaClaimFilter;
  /**
   * Fold away the claims the viewer has answered, with the usual hold on one answered in front of
   * them, on a list that would not otherwise (the panel's Explore reading `debate_now` under Not
   * answered, GEO-3463). Unset, the variant decides as it always has.
   */
  collapsesAnswered?: boolean;
  /** Draws each claim in place of the default card, for a host with its own offer (the lobby). */
  renderClaim?: (entry: MatchmakingClaim, card: ClaimCardDefaults) => React.ReactElement;
  /** The claims on screen, after each change. */
  onVisibleClaims?: (entries: MatchmakingClaim[]) => void;
  /** Where the pinned controls stop, for a host scrolling the page under a fixed bar. */
  stickyTopClassName?: string;
  /** Rendered at the end of the filter row. Lobby passes its "Matches only" switch. */
  trailing?: React.ReactNode;
  /**
   * Called once when this list settles with nothing in it *and nothing narrowing it* — no search,
   * no spaces, no topics. The corpus is empty for this viewer, not their filters.
   *
   * For the caller that wants to send them somewhere with something in it; see Lobby. Deliberately
   * not fired for a filtered empty list, which is a question the viewer asked and got an answer to.
   */
  onSettledEmpty?: () => void;
  /**
   * Only reached from an empty, unfiltered list's action, as on Matches and People. Lobby passes it:
   * with nobody ready to debate, the corpus is the one list that always has something on it.
   */
  onTabChange?: (tab: DebatesHubTab) => void;
  /**
   * Run the queries, draw nothing (GEO-2863).
   *
   * Explore is four waits deep before it can draw a page it will not immediately take back: the
   * space gates, the tagged catalog and its facet menus, the *second* catalog fetch once those
   * facets have seeded the space filter, and geo-chat's rows for the claims that came back. They
   * are strictly serial — each one's query key is built from the answer before it — and none of
   * them start until the tab is on screen, so the whole chain is spent with the viewer watching
   * skeletons.
   *
   * The hub keeps one of these mounted behind whichever tab is open, so the chain runs while the
   * viewer is reading the Lobby and arriving at Explore lands on a warm cache. Every hook runs and
   * only the markup is skipped, which is the point: a warmer written as its own hook would have to
   * restate the atoms, the debounce, the eligible-space derivation and the seed to arrive at the
   * same query keys, and a warmer that gets a key wrong doesn't warm anything — it silently doubles
   * the requests instead. Being the same component is what makes that impossible.
   */
  warm?: boolean;
  /**
   * GEO-3495: the list id its cards, requests and filters record, where the variant's own would name
   * a different list. The panel's Matches draws your positions with someone on the other side, which
   * is not Explore's My positions.
   */
  listId?: DebateClaimListId;
  layout?: ClaimsLayout;
  scopePicker?: React.ReactNode;
} = {}) {
  const isLobby = variant === 'lobby';
  const atoms = FILTER_ATOMS[atomsFrom ?? variant];
  const { analyticsSurface, hidesAnswered } = LIST_SURFACE[variant];
  const workspace = layout === 'workspace';
  const panelMode = panelFilters !== undefined && !workspace;
  const queryClient = useQueryClient();
  const { authenticated, accountKey } = useGeoChatAuth();
  // A signed-out viewer gets Privy rather than a dead pill, the same hook and for the same reason
  // the claim page and the entity vote arrows use it. Passed as `undefined` when signed in so the
  // card keeps publishing directly.
  const promptSignIn = usePrivySignIn(undefined, {
    analytics: {
      component: 'debate_matchmaking',
      auth_control: 'browse_claims',
      auth_continuation: 'repeat',
      auth_intent: 'start_debate',
    },
  });
  const onRequireSignIn = authenticated ? undefined : promptSignIn;

  // The account's open request, from the same two sources the matches list reads it from — the
  // requests lookup, or the activity payload where that has not landed. Gated on being signed in:
  // a signed-out visitor has no request to have sent.
  const requestsQuery = useDebateRequests(authenticated);
  const { data: activity } = useDebateActivity(authenticated);
  const outbound = requestsQuery.data?.outbound ?? activity?.outbound_request ?? null;

  const [search, setSearch] = useAtom(atoms.search);
  const { value: debouncedSearch, pending: searchSettling } = useDebouncedSearch(search);
  // Explore's own switch (GEO-2863). Stored rather than session-scoped, and on by default: it is
  // the collapse this tab already did, with something on screen to say it is doing it.
  const [hideMyPositions, setHideMyPositions] = useAtom(debatesHubHideMyPositionsAtom);
  // One list per surface, decided by which surface this is rather than by a menu. Explore is the
  // tagged corpus, Positions is the viewer's own, Lobby is `debate_now` — and each of the two
  // viewer-relative ones is a tab that `SIGNED_OUT_TABS` keeps off the signed-out hub, which is
  // what used to be a coercion here.
  const filter: ClaimsTabFilter = variant === 'lobby' ? 'debate_now' : variant === 'positions' ? 'mine' : 'all';
  // Held outside this component so they survive it. The hub closes on any outside pointer-down,
  // so dismissing a dropdown by clicking away unmounts this tab — and with `useState` that took
  // the viewer's selection with it (GEO-2850).
  const [spaceIds, setSpaceIds] = useAtom(atoms.spaceIds);
  const [topicIds, setTopicIds] = useAtom(atoms.topicIds);
  const [spaceSeedSpent, setSpaceSeedSpent] = useAtom(atoms.seedSpent);

  const {
    allowlist: spaceAllowlist,
    memberSpaceIds,
    isLoading: allowlistLoading,
    isSettlingMemberships,
  } = useClaimSpaceAllowlist();

  // Until the allowlist settles there is no telling an allowed space from one the viewer has
  // nothing to do with, so the tab waits instead of showing the unfiltered set and trimming it
  // under the viewer a moment later — which put spaces in the menu that then vanished, and offered
  // picks that were never the viewer's to make.
  //
  // Only while it is genuinely still resolving. A lookup that settled without an answer leaves
  // this false and falls through to the unfiltered list: a list that is too wide beats a panel
  // that never fills.
  const allowlistPending = spaceAllowlist === null && allowlistLoading;

  // GEO-2649. Two independent questions, and a claim has to pass both: the allowlist above asks
  // whether this *viewer* may see the space, and this asks whether a debate there could ever be
  // published — the acceptor has to be an editor of it, or the debate fails on-chain at the end.
  // Offering a claim that cannot carry a debate is offering a dead end.
  //
  // Same "wait rather than trim under the viewer" rule, for the same reason: `null` means unknown
  // and deliberately does not filter, so without this the tab would list the unfiltered set and
  // pull claims out of it a moment later.
  const { publishableSpaceIds, isLoading: publishableLoading } = useDebatePublishableSpaces();
  const publishablePending = publishableSpaceIds === null && publishableLoading;
  const spacesPending = allowlistPending || publishablePending;

  const spaceShowsClaims = React.useCallback(
    (candidateSpaceId: string) =>
      isClaimSpaceAllowed(candidateSpaceId, spaceAllowlist) &&
      isSpaceDebatePublishable(candidateSpaceId, publishableSpaceIds),
    [publishableSpaceIds, spaceAllowlist]
  );

  // Scopes the query — and so the facets it returns — to the spaces this viewer can actually be
  // shown claims from. Without it the topic facet describes every space geo-chat knows, and a
  // topic living only outside this set is offered over a list the gates below then empty.
  //
  // The allowlist can settle without an answer, which deliberately does not filter — a list that
  // is too wide beats a panel that never fills. That is a reason to stop narrowing by *it*, not a
  // reason to stop narrowing: the publishable set is a different question, and when it has an
  // answer it still bounds which spaces can be shown. Falling through to it keeps the facets over
  // the same spaces the rows are drawn from, rather than over everything geo-chat knows.
  const candidateSpaceIds = spaceAllowlist ?? publishableSpaceIds;
  const eligibleSpaceIds = React.useMemo(
    () => eligibleClaimSpaceIds(candidateSpaceIds, spaceShowsClaims),
    [candidateSpaceIds, spaceShowsClaims]
  );

  // Which tag this filter reads, and whether it reads one at all.
  //
  // `claimsTagId` is always a real tag so the graph query has a stable key per filter — moving
  // between filters lands on each one's own cached catalog rather than refetching. Whether that
  // catalog is *used* is `graphSourced`, which is also what holds the index query off.
  const claimsTagId = TAG_FOR_FILTER[filter] ?? DEBATE_TAG_ID;
  const graphSourced = TAG_FOR_FILTER[filter] !== undefined;

  // A graph-sourced filter draws its own list, so the index isn't asked for one. The query keeps
  // saying `all` rather than going undefined: switching to one of those and back then lands on the
  // pages already cached instead of paging the corpus again from the top.
  // Debounced like the search box, and for the same reason: the menu stays open across ticks, so
  // picking three topics in a row fires three requests and throws two away. The menu still
  // reflects each tick instantly; only the request waits.
  const { value: debouncedTopicIds, pending: topicsSettling } = useDebouncedSelection(topicIds);
  const { value: debouncedSpaceIds, pending: spacesSettling } = useDebouncedSelection(spaceIds);

  const query = React.useMemo<Omit<MatchmakingClaimsQuery, 'spaceIds' | 'spaceId'>>(
    () => ({
      search: debouncedSearch || null,
      topicIds: debouncedTopicIds,
      // Narrowed to what geo-chat understands: `all` is this tab's own source, and the query is
      // disabled for it anyway.
      filter: graphSourced ? 'all' : (filter as MatchmakingClaimsFilter),
    }),
    [debouncedSearch, debouncedTopicIds, graphSourced, filter]
  );

  // Agenda-only, geo-chat is asked for the agendas' spaces alone (GEO-3775): it takes no claim ids,
  // and every agenda claim has a row in one of those spaces (measured 16 Nov). The rows are then
  // narrowed by claim below. Held while the agendas are out, or failed with nothing to ask for.
  const agendaPending = agendaFilter.pending || Boolean(agendaFilter.error);
  const scope = React.useMemo(() => {
    const agendaSpaces = agendaFilter.spaceIds;
    if (agendaSpaces === null) return { spaceIds: eligibleSpaceIds, pending: spacesPending };
    const inAgendas = new Set(agendaSpaces);
    return {
      spaceIds: (eligibleSpaceIds ?? agendaSpaces).filter(spaceId => inAgendas.has(normId(spaceId))),
      pending: spacesPending || agendaPending,
    };
  }, [agendaFilter.spaceIds, agendaPending, eligibleSpaceIds, spacesPending]);

  // Every way the pages can describe a wider corpus than this tab will show is handled in there,
  // once, for both pickers — see `useScopedMatchmakingClaims`. Explore passes `unusable`: it draws
  // its own list, so there is nothing worth asking the index for, and the masking that comes with
  // it also keeps the paging sentinel off a list that has no next page.
  const claimsQuery = useScopedMatchmakingClaims(query, scope, debouncedSpaceIds, graphSourced);
  const { pages, facets } = claimsQuery;

  // The debounce is part of the staleness, not separate from it. For those milliseconds no request
  // has been made yet, so React Query is idle and `countsPending` is false on its own — while the
  // menu already shows the new selection against the previous selection's counts. That is the
  // state the flag exists to cover, so the settling window has to be folded in.
  //
  // The source gate covers the selections and the query, and deliberately not the search.
  //
  // Explore builds both menus from the live space and topic selections over a list it already
  // holds, so those are right on the same render as the tick and there is nothing to wait for. The
  // debounce still runs there, feeding a query Explore never makes, so ungated it would drop
  // skeletons over numbers that were already correct.
  //
  // Search is the exception, because Explore filters by `debouncedSearch` like the index-sourced
  // filters do — see `taggedSearched`. Its counts really do describe the pre-typing query for as long
  // as the box is unsettled, so that window has to cover the counts wherever they came from.
  //
  // The graph path is folded in below, once its facets exist to be asked — see `countsPending`.
  const indexedCountsPending = !graphSourced && (claimsQuery.countsPending || topicsSettling || spacesSettling);

  const serverClaims = React.useMemo(
    () =>
      pages
        .flatMap(page => page.claims)
        .filter(entry => spaceShowsClaims(entry.claim.space_id) && agendaFilter.has(entry.claim.claim_entity_id)),
    [agendaFilter, pages, spaceShowsClaims]
  );

  // Both graph-sourced lists, from one hook and one tag apiece.
  //
  // A curation tag lives in the knowledge graph and geo-chat indexes neither of them — so unlike the
  // position filter this can't be a query param, and unlike the old client-side topic cut it can't
  // run over the loaded pages either: tagged claims are a couple of thousand out of a corpus of
  // thousands, so a page-local filter would page for a very long time before it found one.
  //
  // GEO-2771 moved `all` here from the index for one more reason: the graph already knows which
  // claims are meant for debating, so replicating that into geo-chat only to filter on it is a trip
  // with nothing at the end of it. What geo-chat still answers is everything *about* these claims
  // — see the row lookup below.
  //
  // The list comes from the graph: one ranked, filtered page at a time (GEO-2798). Search, topics
  // and spaces are all applied by the server, so what arrives is what the viewer asked for and the
  // page is the whole of it.
  //
  // `eligibleSpaceIds` above goes out with it, so the rows *and* both facet menus describe the same
  // set. Without that a topic living only in a space the viewer cannot see is still offered, and
  // picking it returns rows the client then removes — an option that can only produce an empty list
  // (GEO-2653). It is the same list geo-chat's own query is scoped by, for the same reason.
  //
  // "Hide my positions" goes out with it too (GEO-2894): the server leaves out what this account has
  // answered, so a page arrives as fifty claims the viewer can see and both facets count the same
  // set. Only on the surface that hides anything — Explore, signed in, switch on — and keyed on the
  // stored preference rather than on anything about the answers, so the query does not change when
  // they land.
  const { personalSpaceId, isLoading: personalSpaceLoading } = usePersonalSpaceId();
  const excludesAnswered = graphSourced && !isLobby && hidesAnswered && authenticated && hideMyPositions;
  const excludeAnsweredBy = excludesAnswered ? personalSpaceId : null;
  // Until the account's space is known there is no telling which claims to leave out, and asking
  // without it would draw the answered ones and then take them back.
  const excludePending = excludesAnswered && personalSpaceId === null && personalSpaceLoading;

  const taggedFilters = React.useMemo<TaggedClaimFilters>(
    () => ({
      search: debouncedSearch,
      topicIds: debouncedTopicIds,
      spaceIds,
      eligibleSpaceIds,
      excludeAnsweredBy,
      order: panelFilters?.graphOrder,
      // In the panel spaces narrow like topics, AND, with the pills counting co-occurrence — the
      // debate again picker's arrangement (GEO-3223). Full screen keeps "any of these".
      spaceMatch: panelMode ? 'all' : undefined,
      onlyClaimIds: agendaFilter.ids,
    }),
    [
      agendaFilter.ids,
      debouncedSearch,
      debouncedTopicIds,
      eligibleSpaceIds,
      excludeAnsweredBy,
      panelFilters?.graphOrder,
      panelMode,
      spaceIds,
    ]
  );

  // Held while the space gates are still resolving: they pass everything until they land, so asking
  // now would fetch and cache a page scoped to every space and then narrow it under the viewer.
  const taggedEnabled = graphSourced && !spacesPending && !excludePending && !agendaPending;
  const {
    claims: taggedClaims,
    isLoading: taggedLoading,
    error: taggedError,
    hasNextPage: taggedHasNextPage,
    fetchNextPage: fetchNextTaggedPage,
    isFetchingNextPage: taggedFetchingNextPage,
    refetch: refetchTagged,
  } = useTaggedClaims(claimsTagId, taggedFilters, taggedEnabled);

  const topicFacet = useTaggedTopicFacet(claimsTagId, taggedFilters, taggedEnabled);
  const spaceFacet = useTaggedSpaceFacet(claimsTagId, taggedFilters, taggedEnabled);

  const displaySpaceFor = React.useCallback(
    (claim: TaggedClaim) => tagDisplaySpaceId(claim, spaceIds, spaceShowsClaims),
    [spaceIds, spaceShowsClaims]
  );

  // The page, paired with the space each row is drawn for. A claim whose every tagged space is one
  // the viewer cannot be shown drops out here — the server filter already narrows to the eligible
  // set, so this only catches the publishability gate, which it does not model.
  const taggedPage = React.useMemo(() => {
    if (!graphSourced) return [];
    return taggedClaims.flatMap(claim => {
      const spaceId = displaySpaceFor(claim);
      return spaceId ? [{ claim, spaceId }] : [];
    });
  }, [displaySpaceFor, graphSourced, taggedClaims]);

  // geo-chat, for the rows on screen rather than the whole tag.
  //
  // What it still answers is what only it knows: who is standing ready to argue each side, whether
  // this viewer is, and whether a debate is already running. The sides themselves come from the
  // graph. Scoped to the loaded page, so this is a handful of requests bounded by the spaces those
  // rows live in rather than a fan-out over every space the tag reaches — which is what made the
  // list flicker as batches landed one by one, and what let a stale answer sit under a key the
  // signed-in fetch would read.
  //
  // Nothing is asked for until the viewer is known — signed out, *or* signed in with the account
  // not yet resolved. `fetchDebateClaims` sends `auth: 'optional'` when it has no account, so a
  // request in that window succeeds and comes back with every viewer field null; the rows still
  // carry the public ones, so the card drew its avatars while reporting no response from the viewer.
  const taggedGroups = React.useMemo(
    () =>
      authenticated && accountKey
        ? claimRowGroups(taggedPage.map(({ claim, spaceId }) => ({ spaceId, claimId: claim.entity.id })))
        : [],
    [accountKey, authenticated, taggedPage]
  );
  const taggedRows = useDebateClaimsBySpaces(taggedGroups);

  // The page in the shape the rest of the tab already speaks. geo-chat has a row for a claim only
  // once someone has taken a side on it, so everything it would carry has a graph-derived fallback:
  // a claim nobody has answered still lists, with no sides and the response kind its own
  // "Is factual" value implies.
  const taggedEntries = React.useMemo<MatchmakingClaim[]>(() => {
    if (!graphSourced) return [];
    // Keyed by space *and* claim. The row lookup asks geo-chat per space, so a claim tagged in two
    // of them comes back twice — once per space, each with that space's sides, readiness and live
    // debate. Keyed on the claim alone the map keeps whichever arrived last, and would draw one
    // space's answers onto another space's card and publish into the second.
    const rowsBySpaceAndClaim = rowsByPlacedClaim(taggedRows.claims);

    return taggedPage.map(({ claim, spaceId }) =>
      taggedClaimEntry(
        claim.entity,
        spaceId,
        rowsBySpaceAndClaim.get(placedClaimKey({ spaceId, claimId: claim.entity.id }))
      )
    );
  }, [graphSourced, taggedPage, taggedRows.claims]);

  // Whether a card may be answered at all.
  //
  // Two things have to have landed before a press means what it looks like it means, and the card
  // says so itself: the vocabulary, or the pills publish a stance response against a claim that
  // wants Verify/Dispute; and the viewer's own side, or the side they already hold is drawn
  // unselected and pressing it republishes instead of clearing.
  //
  // The vocabulary now arrives *with the claim* — the page carries its "Is factual" value — so only
  // the side is outstanding, and that rides on this space's geo-chat row. Settled rather than
  // answered: a claim with no row genuinely has no side recorded, and a signed-out viewer never
  // runs the query at all, so it settles immediately and correctly reports the side they lack.
  // A failed lookup is not an answered one: react-query drops `isLoading` on error, and the side
  // the viewer already holds would be drawn unselected — so a press would republish it rather than
  // clear it. The card's own contract asks for the side, not merely for the wait to be over.
  //
  // Signed in but without an account key yet is *not* an answer. Privy reports `authenticated`
  // before the key rehydrates, and `taggedGroups` is held empty until both are known — so the
  // lookup runs no queries at all and reports neither loading nor error, which read as "settled
  // with no side". The pills would go live over a viewer whose existing side is still unknown, and
  // a press on the side they already hold republishes it instead of clearing it. Signed *out* is a
  // real answer: they have no side, and their press opens the sign-in prompt.
  //
  //
  // Per space rather than over the whole fan-out. The panel spans every space the viewer may read,
  // and geo-chat refuses rows for one they have no access to — a refusal that never resolves. Read
  // as one flag, that left every pill in the panel dead, in spaces that had answered as well as the
  // one that had not, while the same claims in the main feed stayed pressable because that surface
  // resolves each claim from its own row. A card asks about *its* claim, so that is what it gets.
  const taggedAnswersReadyFor = React.useCallback(
    (entry: MatchmakingClaim) =>
      !graphSourced ||
      placedAnswersReady({ authenticated, accountKey }, taggedRows.unresolvedSpaceIds, entry.claim.space_id),
    [accountKey, authenticated, graphSourced, taggedRows.unresolvedSpaceIds]
  );

  // The same question asked about the list as a whole, which is what the collapse needs: it folds
  // rows against each other, so a partial answer is not one it can act on.
  const taggedAnswersReady =
    !graphSourced || (authenticated ? Boolean(accountKey) && !taggedRows.isLoading && !taggedRows.isError : true);

  // The space menu, from the server's own count over the tag — narrowed by the search and the
  // topics, never by the space selection, which is what lets a picked space be un-picked and what
  // makes a count answer "how many of what I have chosen so far are in here".
  //
  // Filtered by the publishability gate on the way out: the server knows the viewer's allowlist,
  // because it was sent, but not which spaces can carry a published debate.
  //
  // Split from `facetSpaces` below because the default is seeded from exactly this list, before the
  // viewer's own selection is folded back in — and from this list rather than the eligible set,
  // which is the wider and more obvious source.
  //
  // Not for the id shapes: those agreed once GEO-2798 normalized the facet's keys, and `normId` and
  // `uuidToHex` are the same function. It is that this list is the spaces that actually *have*
  // claims. Seeding from the eligible set would tick a space the viewer belongs to and the tag has
  // nothing in, landing them on an empty list behind a filter they never set. The cost is a second
  // request — the list loads unfiltered, then again narrowed — which is the price of not defaulting
  // to nothing.
  const offeredSpaces = React.useMemo(
    () =>
      graphSourced
        ? spaceFacet.spaces.filter(space => spaceShowsClaims(space.id)).map(space => ({ ...space, name: null }))
        : (facets?.space_facets ?? []).filter(facet => spaceShowsClaims(facet.id)),
    [facets?.space_facets, graphSourced, spaceFacet.spaces, spaceShowsClaims]
  );

  // Settled when the *counts* have answered, which is what a selection is reconciled against — the
  // names arrive separately and a topic does not stop existing while its label is in flight.
  //
  // A failed lookup is not a settled one: an error leaves the menu empty while `isLoading` goes
  // false, and the reconciliation below reads a settled, empty menu as "these topics no longer
  // exist" and drops the viewer's selection. Held unsettled instead, so an outage costs the list
  // rather than the selection. `spacesPending` for the same reason at the other end: the query is
  // not made at all while the gates resolve.
  const facetsSettled = graphSourced
    ? !spacesPending && topicFacet.settled && spaceFacet.settled
    : claimsQuery.facetsSettled;

  /**
   * And whether those counts cover everything that matched, which is a different question with a
   * different answer while a text search is paging — see the note above the facet hooks in `tagged-claims`. Drawing a menu wants
   * the flag above; reconciling a selection against one wants this.
   *
   * geo-chat's own facets answer both with one flag: its counts are over the whole result, so there
   * is no prefix to distinguish.
   */
  const facetsComplete = graphSourced
    ? !spacesPending && topicFacet.complete && spaceFacet.complete
    : claimsQuery.facetsSettled;

  // The menu, and the handlers that drive it. Defaults to the spaces the viewer belongs to
  // (GEO-2789) and is held until the menu has finished arriving as well as the gates: the seed
  // fires once, so taking it against a half-built list leaves a member space that turned up a
  // moment later unselected for the visit.
  const { facetSpaces, onSpaceToggle, onSpacesClear } = useSpaceFilterMenu({
    offeredSpaces,
    spaceIds,
    setSpaceIds,
    memberSpaceIds,
    // The menu *and* the viewer's spaces, both. Sign-up sends one membership proposal per picked
    // space and they land seconds apart, so the first non-empty answer is a fraction of what the
    // reader chose — and the seed fires once. Same reason the explore feed reports it (GEO-2834).
    // `facetsComplete`, because the seed fires once: spending it against a menu that is still only a
    // prefix of the search leaves the viewer with whichever spaces happened to be on the first page.
    pending: spacesPending || !facetsComplete || isSettlingMemberships,
    // The selection now outlives this mount, so the seed has to as well. Without this, closing the
    // panel and reopening it would re-seed the member spaces over a filter the viewer had cleared
    // on purpose — deciding they meant something other than what they asked for, which is the one
    // thing GEO-2789 says a default must never do.
    //
    // The panel never seeds (GEO-3463): every pick there narrows (AND), so a default of all the
    // viewer's spaces would be a filter nobody set that empties the list. It opens on All.
    seedSpent: panelMode || spaceSeedSpent,
    onSeedSpend: () => setSpaceSeedSpent(true),
  });

  // GEO-3495. The viewer's own filter presses, by what they chose; the seed above is not one.
  const listId = listIdOverride ?? CLAIMS_LIST_IDS[variant];
  // The warm instance draws nothing, and a lobby's own Explore is not the hub.
  useReportDrawnHubList(listId, !warm && variant !== 'lobbyExplore');
  const recordedFilters = useRecordedSpaceTopicFilters(listId, {
    spaceIds,
    onSpaceToggle,
    onSpacesClear,
    topicIds,
    setTopicIds,
  });

  // The server re-sorts on every readiness change, so hold the order the user is looking at until
  // they ask for a different list.
  // What the viewer asked for, as one value. A change to any of it is a different list: a different
  // order to hold, and a different set of answers to wait for.
  //
  // The *debounced* topics, because this has to name the list the queries are actually fetching.
  // Read from the live selection it moved on the tick the viewer clicked, while the catalog was
  // still out on the previous one — so the answers latch below closed on the new key against the
  // old query's rows, and the claims the viewer had answered painted and then vanished, which is
  // the first-paint bug this PR fixed arriving by a second route.
  //
  // Spaces follow whichever query this surface is actually making, which is not the same answer for
  // both. The tagged query takes the live selection (`taggedFilters`); the index query takes the
  // debounced one (`useScopedMatchmakingClaims`, above).
  //
  // The rule this key exists to keep is that it names the list the queries are fetching. That is a
  // rule about each query, not a property of any one field.
  //
  // The *eligible* set too, which is not something the viewer picks. It goes out with the query, so
  // a membership landing or a space ceasing to be publishable makes this a different corpus — and
  // everything keyed on "which list is this" has to hear about it.
  //
  // Not the "Hide my positions" switch, though it goes out with the query too. The order is held so
  // the list does not rearrange under someone reading it, and the switch changes which rows show
  // rather than which list this is: keyed on it, pressing the switch would re-sort every surviving
  // row to the server's current ranking.
  const keyedSpaceIds = graphSourced ? spaceIds : debouncedSpaceIds;
  const listKey = `${debouncedSearch}|${keyedSpaceIds.join(',')}|${debouncedTopicIds.join(',')}|${filter}|${eligibleSpaceIds === null ? 'any' : eligibleSpaceIds.join(',')}|${taggedFilters.order ?? 'best'}|${agendaFilter.key}`;

  // The panel's Sort, for lists geo-chat orders its own way (GEO-3463). Sorted before the hold, so a
  // page arriving or a live count changing does not move rows already placed; see `useHeldClaimRows`.
  const clientSort = panelFilters?.clientSort;
  const claims = useHeldClaimRows(graphSourced ? taggedEntries : serverClaims, clientSort, listKey, {
    appendNew: true,
  });

  /**
   * Explore hides the claims the viewer has already answered (GEO-2863).
   *
   * The list is ordered by the server's ranking score and does not move when you answer something,
   * so every claim you have taken a side on stays exactly where it was, between you and the next one
   * you haven't — for as long as you keep using the product.
   *
   * On by default, with the "Hide my positions" switch at the end of the filter row to say so and
   * to turn it off. It ran silently at first, and silently is how correct behaviour read as the
   * list discarding rows. Going and *looking* at them is the Positions tab.
   *
   * The backlog is left out by the server — see `excludeAnsweredBy` — so what this collapses is
   * what the graph does not know yet: a claim answered while the viewer is looking at it, and one
   * answered moments before, still inside the indexer lag. `viewer_response` is the predicate for
   * both. geo-chat records a position the moment the write starts, so it answers promptly — it is
   * the *graph* that waits on the indexer, which is why the card reconciles against that separately.
   *
   * Not while `taggedAnswersReady` is false, which is the same signal that decides whether a card
   * may be pressed at all: until the per-space rows land, `viewer_response` reads `null` for "holds
   * no position" and for "nobody has asked yet" alike, and folding on the second takes a row away
   * from under someone before anyone knew whether they had answered it.
   */
  // Lobby is a different question: "what can I debate right now" is not a browse list, and the
  // claims you have answered are exactly the ones a match can be waiting on. And "My positions" is
  // by definition all answered, so collapsing it leaves an empty tab rather than a filtered one.
  // Signed out there are no positions to hide — geo-chat answers every `viewer_response` null for
  // a viewer it has no account for — so the collapse is a no-op and the switch is a control that
  // cannot do anything. Both go, rather than leaving one drawn over the other's nothing.
  const hidesMyPositions = hidesAnswered && authenticated && hideMyPositions;

  /**
   * And not when the answers cannot be had at all, which is a different thing from not having them
   * yet.
   *
   * A brand new account is the case this is for: geo-chat refuses every viewer-relative read until
   * it has registered them, so the per-space rows 401 and `viewer_response` never arrives for any
   * claim. The collapse then sits in `classifying` forever, and everything downstream of it follows
   * — the tab holds its skeleton on `answersSettled`, `stillPaging` reads an empty list, the
   * sentinel advances looking for rows the hold is what is keeping off screen, and the next page
   * puts another lookup in flight to be held on in turn. The viewer watches it cycle: skeleton, a
   * screenful of un-pressable cards, "looking for claims you haven't answered yet", skeleton again.
   *
   * Turning the collapse off is not a fallback, it is the correct answer: a viewer whose account
   * does not exist yet holds no positions, so there is nothing to hide, and a lookup that failed
   * cannot be the reason a row disappears. The same reasoning is already written into
   * `taggedAnswersReady` and into `answersInFlight` below — this is the one place that had not
   * agreed with it.
   *
   * Latched, because `isError` clears the moment a later page's batch goes out and comes back true
   * when it fails in turn. Read live, the collapse would switch off and on with it and take the
   * rows away again on each swing.
   *
   * Released again on a clean settle, which is not the same as reading it live: a lookup in flight
   * leaves the latch where it is, so only an answer moves it. That matters because the refusal this
   * is for ends — the rows query polls while it is being refused, so the answers do arrive a few
   * seconds after geo-chat registers the account, and a latch that only ever closed would leave
   * "Hide my positions" switched on and doing nothing for the rest of the visit. The one fold when
   * they land is the correct list finally being drawn, not a screenful being taken back.
   */
  const answersFailed = graphSourced && authenticated && taggedRows.isError;
  const answersArrived = graphSourced && authenticated && !taggedRows.isError && !taggedRows.isLoading;
  const answersUnavailableForRef = React.useRef<string | null>(null);
  if (answersFailed) answersUnavailableForRef.current = listKey;
  else if (answersArrived) answersUnavailableForRef.current = null;
  const answersUnavailable = answersUnavailableForRef.current === listKey;

  const collapsesAnswered =
    (collapsesAnsweredOverride ?? (!isLobby && filter !== 'mine' && hidesMyPositions)) && !answersUnavailable;
  const answeredStateOf = React.useCallback(
    (entry: MatchmakingClaim): AnsweredState =>
      !taggedAnswersReady ? 'unknown' : entry.viewer_response !== null ? 'answered' : 'unanswered',
    [taggedAnswersReady]
  );
  /**
   * Whether the answers behind *this* list have landed once, which is what the tab waits for before
   * drawing anything at all.
   *
   * Without it the first paint is wrong and then corrects itself in the worst possible way. The
   * catalog lands a hop before the per-space rows, so every claim renders while its side is still
   * unknown — kept, because folding on "nobody has asked yet" is the thing the collapse must never
   * do — and then the rows arrive and a dozen of them vanish at once. They vanish without the hold,
   * too, and rightly: the hold is for a claim the viewer answered while looking at it, and these
   * were answered weeks ago. So it reads as the list throwing away a screenful for no reason.
   *
   * Latched per list rather than read live, because `taggedRows.isLoading` goes true again on every
   * page: re-gating on it would send the whole tab back to a skeleton each time the viewer reached
   * the bottom. A new list — a different source, space, topic or search — is a new wait.
   *
   * The wait is on the lookup being *in flight*, not on `taggedAnswersReady`. That flag is also
   * false for a viewer whose account key has not arrived — and in that state nothing is asked for,
   * so nothing would ever settle and the tab would hold a skeleton for the whole visit. It is false
   * on a failed lookup too, for the same reason. Neither can hide a claim, because the collapse
   * folds nothing it does not know about, so the honest thing in both is to draw the list.
   *
   * `taggedLoading` has to be in it as well, or the latch closes before it has anything to wait for:
   * until the catalog lands there are no ids to look up, so the rows query is idle rather than
   * pending, and a latch reading only the rows would settle on the empty list and then let the real
   * one through unfiltered.
   *
   * Latched during render rather than in an effect, and that is not a shortcut. An effect settles a
   * commit later, so there would be one render where the answers are in and the tab is still drawing
   * a skeleton — and on the render after it, the whole list appearing at once. Written here it flips
   * on the same render the answers arrive, so the first list the viewer sees is the right one. The
   * write is a monotonic latch over values already in hand, so a repeated render reaches the same
   * answer.
   */
  const answersInFlight = graphSourced && authenticated && Boolean(accountKey) && taggedRows.isLoading;
  const answersSettledForRef = React.useRef<string | null>(null);
  if (answersSettledForRef.current !== listKey && !taggedLoading && !answersInFlight) {
    answersSettledForRef.current = listKey;
  }
  const answersSettled = answersSettledForRef.current === listKey;

  const collapsedClaims = useCollapseAnswered(claims, {
    keyOf: claimRowKey,
    answeredStateOf,
    enabled: collapsesAnswered,
    // A page arriving brings rows whose answers are one round trip behind them. Drawn now, the
    // answered ones are taken back a moment later — the first-paint problem again, one page down.
    classifying: answersInFlight,
  });

  // The panel's own narrowing on top of the source's (GEO-3463): what the source cannot be asked for.
  const visibleClaims = React.useMemo(() => {
    // geo-chat's lists take spaces as "any of these", and each of their rows sits in one space. The
    // panel's picks are AND, so a row has to be in every one picked.
    const inPickedSpaces =
      panelMode && !graphSourced && spaceIds.length > 1
        ? collapsedClaims.filter(entry => inEverySpace(spaceIds, entry.claim.space_id))
        : collapsedClaims;
    return keepClaim ? inPickedSpaces.filter(keepClaim) : inPickedSpaces;
  }, [collapsedClaims, graphSourced, keepClaim, panelMode, spaceIds]);

  // The topic menu, from the server's count over the tag. It describes every claim the current
  // filters allow rather than the pages loaded so far — which is what a client-side version could
  // never do: it read topics off the loaded claims, so the menu grew as the viewer scrolled and a
  // space whose first page happened to carry none looked like a space with no topics (GEO-2653).
  //
  // With one exception since GEO-2898, and it is the one this paragraph is about. A text search is
  // answered by `/search`, which hands back ids a page at a time and has no grouped counts to ask
  // for — so while a search is running these counts are over the ids in hand, and the menu does
  // grow as the viewer scrolls. Real counts of a prefix, which is why the facets report `complete`
  // separately from `settled`: the menu is drawn from the counts, and nothing reconciles a
  // selection against them until they cover the whole result.
  //
  // Co-occurrence, since topics intersect (GEO-2696): counted over the claims that already carry
  // every picked topic, so the menu answers "what else do these claims carry" and the picked ones
  // come back with the current result count, which is what lets them be un-picked.
  const facetTopics = React.useMemo(() => {
    const source = graphSourced ? topicFacet.topics : (facets?.topic_facets ?? []);
    return orderFacetOptions(source, topicIds);
  }, [facets?.topic_facets, graphSourced, topicFacet.topics, topicIds]);

  // What the menus are showing is a filter the viewer has moved on from, wherever the counts came
  // from. The paragraph above used to except the graph path on the grounds that its menus were
  // built from claims already in hand and so were right on the same render as the tick. GEO-2798
  // ended that: both facets are their own server requests, and `keepPreviousData` deliberately
  // keeps the previous filter's numbers on screen rather than blinking — which is exactly the
  // window this flag exists to mark, or the old counts read as current for a debounce plus a
  // request. `facetsSettled` is the same question these menus already answer with.
  // Under the tab's own narrowing (`keepClaim`) the server's facets count the source rather than the
  // rows on screen, so a count would not say what picking it leaves. The rows are geo-chat's and in
  // hand, so they are counted here instead: spaces off the rows, topics off the claim entities, as
  // the matches list counts its own.
  // Agenda-only geo-chat lists too (GEO-3775): their facets count the agendas' spaces, rows on no
  // agenda included.
  const clientFaceted = Boolean(keepClaim) || (agendaFilter.active && !graphSourced);
  const keptRows = clientFaceted ? visibleClaims : NO_KEPT_ROWS;
  const { topicsByClaimId: keptTopicsById } = useClaimRowTopics(keptRows);
  const keptFacetTopics = useRowTopicFacet(keptRows, keptTopicsById, topicIds);
  const panelFacetSpaces = React.useMemo(
    // A picked space stays at zero when the rows leave it, as the source's facets keep it, or its
    // pill (the way to un-pick it) and its name go.
    () =>
      clientFaceted
        ? keepSelectedVisible(countBy(keptRows.map(entry => ({ id: entry.claim.space_id, name: null }))), spaceIds)
        : facetSpaces,
    [clientFaceted, facetSpaces, keptRows, spaceIds]
  );
  const panelFacetTopics = clientFaceted ? keptFacetTopics : facetTopics;
  // Full screen's menus count the same rows when it is the agendas narrowing them.
  const railFacetSpaces = agendaFilter.active && !graphSourced ? panelFacetSpaces : facetSpaces;
  const railFacetTopics = agendaFilter.active && !graphSourced ? panelFacetTopics : facetTopics;
  // Whether those counts describe the rows on screen, which is what "does this pill still narrow"
  // compares them with. The source's facets count the rows before the client folded any away (the
  // answered ones, or a row outside one of the picked spaces), so then the listed count is unknown.
  const facetsCountListedRows = clientFaceted || visibleClaims.length === claims.length;

  const countsPending =
    searchSettling || indexedCountsPending || (graphSourced && (topicsSettling || spacesSettling || !facetsSettled));

  // The space is let go on the condition that actually means "not yours to pick" — the gates
  // stopped admitting it — rather than on its absence from the facet.
  //
  // Absence means something else here. `space_facets` is narrowed by the *topic* selection, the
  // mirror of the topic facet being narrowed by the space one: each dimension is counted without
  // narrowing itself, which is what makes a facet count answer "how many of what I have chosen so
  // far are in here". So a space drops out of it whenever the current combination is empty — a
  // topic with nothing in that space, or a search that matches nothing there. That is a reason to
  // show an empty list, not to revise an input the viewer chose. Clearing on it would discard the
  // space the moment a topic or a search emptied the pair, silently and without their asking.
  //
  // The topic goes the other way for the same reason, not despite it: it is the narrower of the
  // two, and a topic the space no longer carries is genuinely gone from the menu that offered it.
  // Held while the lookups are still out: until they land the gates pass everything, so a space
  // cleared against them would be cleared on nothing.
  React.useEffect(() => {
    if (spacesPending) return;
    setSpaceIds(current => {
      const kept = current.filter(spaceShowsClaims);
      return kept.length === current.length ? current : kept;
    });
  }, [setSpaceIds, spaceShowsClaims, spacesPending]);

  // Changing space with a topic held would otherwise leave the viewer filtered by a chip that is
  // no longer in the menu to unpick.
  //
  // Only against a facet that answers the selection in hand, which `topicsSettling` is the missing
  // half of. `facetTopics` is rebuilt whenever `topicIds` changes, so without this the effect
  // re-runs on its own output while the query is still debounced on the previous selection and
  // `facetsSettled` is still true from it — reconciling repeatedly against one stale answer and
  // draining the whole selection in a single tick, rather than one pick per server response.
  React.useEffect(() => {
    setTopicIds(current => keepSelectableTopics(current, facetTopics, facetsComplete && !topicsSettling));
  }, [facetTopics, facetsComplete, setTopicIds, topicsSettling]);

  // The variant is not counted as narrowing: it chooses which list is on screen rather than cutting
  // one down, so an empty list should say the list is empty — not that filters are hiding things —
  // and "Clear filters" should leave the viewer on the list they picked.
  // Two questions, and they had one answer.
  //
  // What the viewer has *narrowed* by decides what an empty list means: with nothing narrowing it,
  // the list is empty because there is nothing there, and saying "no claims match these filters" of
  // an untouched My positions blames filters the viewer never set.
  //
  // What "Clear filters" should undo is wider, and does include the position filter — resetting to
  // All claims is exactly what a viewer stuck on an empty My positions wants.
  // The list has rows and the viewer has answered all of them — which is the one empty state here
  // that is not about curation or about a filter, and reads wrongly as either.
  //
  // With the backlog left out by the server, "every claim here is answered" arrives as an empty
  // list rather than as rows collapsed away — the same shape as a corpus the filters leave nothing
  // in. The two want different ways out, the switch or the filters, so an empty excluded list asks
  // once how many it left out.
  const hasNextPage = graphSourced ? taggedHasNextPage : claimsQuery.hasNextPage;
  const excludedEmpty =
    Boolean(excludeAnsweredBy) && !taggedLoading && !taggedError && claims.length === 0 && !hasNextPage;
  const answeredHere = useTaggedAnsweredCount(claimsTagId, taggedFilters, taggedEnabled && excludedEmpty);
  const excludedEverything = excludedEmpty && (answeredHere.answeredCount ?? 0) > 0;
  // Counted before the tab's own narrowing: rows `keepClaim` took out were not answered, and "turn
  // off Hide my positions" would do nothing for them. That case has its own message, below.
  const collapsedEverything = collapsedClaims.length === 0 && (claims.length > 0 || excludedEverything);
  const predicateEmptied = Boolean(keepClaim) && visibleClaims.length === 0 && collapsedClaims.length > 0;
  const hasNarrowingFilters = Boolean(debouncedSearch || spaceIds.length || topicIds.length);

  React.useEffect(() => {
    onVisibleClaims?.(visibleClaims);
  }, [onVisibleClaims, visibleClaims]);

  // Reported once, and only from a settled, unnarrowed, working, *finished* list. Every one of
  // those matters: mid-load every list is empty, an error is not an answer about the corpus, a
  // filtered empty list is the viewer's own question rather than a dead end to be moved out of —
  // and with a page still to come this is the first page's answer, not the corpus's.
  //
  // The last one is the one that bites hardest, because the caller acts on it. The space and
  // publishability gates run over the loaded page, so a page can arrive with everything on it
  // removed while the corpus goes on — and Lobby would then walk the viewer off to Explore before
  // the sentinel had fetched the rows that would have kept them here.
  const listIsLoading =
    spacesPending || excludePending || agendaFilter.pending || (graphSourced ? taggedLoading : claimsQuery.isLoading);
  const listError = agendaFilter.error ?? (graphSourced ? taggedError : claimsQuery.error);
  // Whether the rows in hand are the answer to what is picked: not on a first load, and not while a
  // pick's previous rows are held over (`countsPending`), or "Show" would name the old count, or 0.
  const resultPending =
    listIsLoading || countsPending || answeredHere.isLoading || (collapsesAnswered && !answersSettled);
  // Not when the server left the viewer's answers out: an empty list then is their backlog, not an
  // empty corpus to be moved out of.
  const settledEmpty =
    !listIsLoading &&
    !listError &&
    !hasNarrowingFilters &&
    !hasNextPage &&
    claims.length === 0 &&
    !answeredHere.isLoading &&
    !excludedEverything;
  const reportedEmpty = React.useRef(false);
  React.useEffect(() => {
    if (!settledEmpty || reportedEmpty.current || !onSettledEmpty) return;
    reportedEmpty.current = true;
    onSettledEmpty();
  }, [onSettledEmpty, settledEmpty]);
  // Every surface's list is now fixed rather than chosen, so the only thing "Clear filters" can
  // undo is what the viewer narrowed. It used to also put Explore's source picker back to All
  // claims; with the picker gone there is no source to clear, and an empty tab offering to clear
  // one would be offering to undo something the viewer never set.
  const hasFilters = hasNarrowingFilters;

  const fetchNextPage = graphSourced ? fetchNextTaggedPage : claimsQuery.fetchNextPage;

  /**
   * The list does not fetch ahead until it has drawn once.
   *
   * These two were pulling against each other. The first-paint gate waits for a render where
   * nothing is in flight, so the tab never shows a screenful it is about to take back; the sentinel
   * fetches the next page as soon as the list is short, which — on an empty list, a page ahead of
   * the viewport — is immediately. So the catalog and the row lookups ran back to back, the quiet
   * render never came, and the gate held a skeleton up for as long as the paging lasted. Raising
   * the budget to its present size made that a minute.
   *
   * Paging waits for the gate instead. The first page paints, and everything after it arrives under
   * a list the viewer can already read — which is the only state in which fetching ahead is worth
   * anything to them anyway.
   *
   * And it waits for each page's answers as well. A page arrives, its rows are held back while they
   * are classified, the list stays short, and a sentinel a page ahead of the viewport would fire
   * again — putting the next lookup in flight before this one has let anything onto the screen.
   */
  const mayFetchAhead = hasNextPage && answersSettled && !answersInFlight;

  /**
   * Rows under the list while the next page is on its way.
   *
   * Only with claims already on screen: before that the tab is drawing its own loading state, and
   * two of them stacked would read as two lists. What this covers is the moment after the viewer
   * reaches the bottom, where an unmarked pause is indistinguishable from a list that has ended —
   * and this one can be a couple of seconds, because a page's rows are fetched and classified
   * before anything of it can be shown.
   */
  const loadingMore =
    visibleClaims.length > 0 &&
    hasNextPage &&
    ((graphSourced ? taggedFetchingNextPage : claimsQuery.isFetchingNextPage) || answersInFlight);

  const hubScrollSelector = useHubScrollSelector();
  const sentinelRef = useInfiniteScrollSentinel({
    hasNextPage: mayFetchAhead,
    isFetchingNextPage: graphSourced ? taggedFetchingNextPage : claimsQuery.isFetchingNextPage,
    fetchNextPage,
    // Further ahead than the default, because a page's rows are fetched and then classified before
    // any of it can be shown. Starting the next page a screenful or two early is what keeps that
    // from reading as a list that stops every time you reach the bottom.
    rootMargin: '1200px',
    rootSelector: hubScrollSelector,
  });

  /**
   * An empty screen with pages still to come is not an empty list.
   *
   * The empty states below all speak for the corpus — "you have answered every claim here", "no
   * claims match these filters" — and from the first page of it, none of them is a thing anyone
   * knows. So while the list is still advancing this says what is actually happening instead.
   *
   * A message rather than a skeleton, deliberately: the rows already found stay on screen while the
   * search goes on behind them, and a viewer watching it is told what it is doing rather than shown
   * a loading state that never resolves.
   */
  const stillPaging = visibleClaims.length === 0 && (mayFetchAhead || answersInFlight);

  // Lobby and Positions page too, and neither is hiding anything the viewer has answered — Positions
  // *is* what they have answered. Blaming their own positions for an empty page there is an
  // explanation of something that is not happening.
  const searchingMessage = collapsesAnswered
    ? 'Looking for claims you haven’t answered yet…'
    : 'Looking for more claims…';

  // Every hook above has run, so the cache is filled and the atoms are seeded; there is simply
  // nothing to draw. Placed here rather than early, which would break the rules of hooks.
  if (warm) return null;
  return (
    <HubListColumns
      workspace={workspace}
      rail={
        <HubFacetRail
          facetSpaces={railFacetSpaces}
          spaceIds={spaceIds}
          onSpaceToggle={recordedFilters.onSpaceToggle}
          onSpacesClear={recordedFilters.onSpacesClear}
          facetTopics={railFacetTopics}
          topicIds={topicIds}
          onTopicToggle={recordedFilters.onTopicToggle}
          onTopicsClear={recordedFilters.onTopicsClear}
        />
      }
    >
      <HubStickyControls workspaceStickyOffset={workspace} topClassName={stickyTopClassName}>
        {panelFilters && panelMode ? (
          <PanelFiltersBar
            analyticsSurface={analyticsSurface}
            filters={panelFilters}
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search claims"
            spaces={panelFacetSpaces}
            topics={panelFacetTopics}
            spaceIds={spaceIds}
            topicIds={topicIds}
            onSpaceToggle={onSpaceToggle}
            onSpacesClear={onSpacesClear}
            onTopicIdsChange={setTopicIds}
            onFilterChoice={recordedFilters.recordFilter}
            listedCount={hasNextPage || !facetsCountListedRows ? 0 : visibleClaims.length}
            // A tagged claim can sit in several spaces, so the others stay on offer after a pick.
            spacesAreExclusive={!graphSourced}
            resultCount={resultPending || hasNextPage ? null : visibleClaims.length}
            countsPending={!clientFaceted && countsPending}
          />
        ) : null}
        {/* Pinned above the filters, the way the matches list pins it. A request sent from here used
            to vanish the moment it was sent — the card that sent it looks exactly as it did before,
            and the only evidence was on another tab. It rides inside the sticky block rather than
            above it because two stickies would both claim `top-0` and overlap, and this one is
            conditional so the filters could not be offset by a known height. */}
        {/* The panel says all of this in the strip above the tabs instead (GEO-3463). */}
        {outbound && !panelMode ? <OutboundRequestCard request={outbound} /> : null}

        {panelMode ? null : (
          <Input
            withSearchIcon
            value={search}
            onChange={event => setSearch(event.currentTarget.value)}
            placeholder="Search claims"
            aria-label="Search claims"
          />
        )}

        {panelMode ? null : (
          <SpaceTopicFilters
            analyticsSurface={analyticsSurface}
            leading={scopePicker}
            menusClassName={workspace ? '@[72rem]/hub:hidden' : undefined}
            spaceIds={spaceIds}
            onSpaceToggle={recordedFilters.onSpaceToggle}
            onSpacesClear={recordedFilters.onSpacesClear}
            topicIds={topicIds}
            onTopicToggle={recordedFilters.onTopicToggle}
            onTopicsClear={recordedFilters.onTopicsClear}
            facetSpaces={railFacetSpaces}
            facetTopics={railFacetTopics}
            countsPending={countsPending}
            // Lobby passes its own ("Matches only"); Explore draws the one that hides answered claims.
            // Positions draws neither: it *is* the list of answered claims, so hiding them there
            // could only empty it — a broken tab rather than a filter — and the state cannot be set
            // from the one place it must not apply. Nor is it drawn signed out, where the viewer has
            // no positions for it to hide and it would be a switch with nothing behind it.
            //
            trailing={
              isLobby ? (
                trailing
              ) : filter === 'mine' || !authenticated || !hidesAnswered ? null : (
                <HideMyPositionsSwitch
                  analyticsSurface={analyticsSurface}
                  checked={hideMyPositions}
                  onChange={setHideMyPositions}
                />
              )
            }
          />
        )}
      </HubStickyControls>

      <div className="flex flex-col gap-3 px-4 py-3">
        {typeof notice === 'function'
          ? notice(visibleClaims.length > 0, Boolean(search.trim()) || hasNarrowingFilters)
          : notice}
        <HubQueryState
          analyticsSurface={analyticsSurface}
          // Plus the answers, where the list hides some of them. Drawing before they land shows a
          // screenful the tab is about to take back — see `answersSettled`.
          isLoading={
            spacesPending ||
            excludePending ||
            agendaFilter.pending ||
            answeredHere.isLoading ||
            (graphSourced ? taggedLoading : claimsQuery.isLoading) ||
            (collapsesAnswered && !answersSettled)
          }
          // The catalog only. It is the list — without it there is nothing to show, and an error is
          // the honest answer.
          //
          // The two lookups behind it are metadata, and their failure is deliberately *not* fatal.
          // `taggedRows` fans out one request per space in batches of fifty, so across a few hundred
          // tagged claims a single failing batch would blank a list that renders perfectly well
          // without it — which is exactly what it did the first time this was tried, in a browser.
          // The rows come from the catalog; the entity is optional in `taggedEntries`.
          //
          // Their consequences are handled where they land instead, and both are pinned by tests:
          // `facetsSettled` refuses to reconcile against a menu those lookups never filled, so the
          // viewer's topic selection is not spent, and `taggedKindResolvedFor` keeps a card
          // unpressable until its vocabulary and the viewer's own side have actually arrived. A
          // short list beats a blank one; a wrong publish beats neither, and is what those guard.
          // The agendas first: failed with none in hand, there is no list to ask for (GEO-3775).
          error={listError}
          // Only the index path has one: it is the viewer-relative read, and so the only one here a
          // warming-up account can refuse. The tagged catalog is the graph's and answers anybody.
          failureReason={graphSourced ? undefined : claimsQuery.failureReason}
          // Retries whatever failed, not just the catalog. The error above can come from either of
          // the two lookups behind the list, and neither is keyed on the catalog — so refetching
          // only that left the failed dependency untouched and the error state exactly where it
          // was. Invalidated by key rather than through a `refetch` handed back by those hooks:
          // both combine their results, and a fresh closure in a `combine` would be a new identity
          // on every render, which is the one thing those hooks document that they must not be.
          onRetry={() => {
            if (agendaFilter.error) {
              agendaFilter.refetch();
              return;
            }
            void (graphSourced
              ? Promise.all([
                  refetchTagged(),
                  queryClient.invalidateQueries({ queryKey: CLAIM_ENTITIES_QUERY_PREFIX }),
                  queryClient.invalidateQueries({ queryKey: DEBATE_CLAIMS_QUERY_PREFIX }),
                ])
              : claimsQuery.refetch());
          }}
          isEmpty={visibleClaims.length === 0}
          signInAction={
            onRequireSignIn
              ? { label: 'Sign in', message: 'Sign in to browse claims to debate.', onClick: onRequireSignIn }
              : undefined
          }
          // What an empty list means depends on where it came from. Explore is the graph-sourced
          // one, and empty there says nothing carries the Debate tag — a statement about curation,
          // not about the viewer's filters, so it only shows when no filter is narrowing anything.
          //
          // Answered-everything comes first, because it is the only one of the three that is true
          // of a list with rows in it. Saying "nothing carries the Debate tag" to someone who has
          // answered all of it is the collapse taking credit for an empty corpus (GEO-2863).
          emptyMessage={
            stillPaging
              ? searchingMessage
              : collapsedEverything
                ? panelMode
                  ? agendaFilter.active
                    ? 'You’ve answered every one of today’s claims here. Choose All under Show to see them, or pick another space or topic.'
                    : 'You’ve answered every claim here. Choose All under Show to see them, or pick another space or topic.'
                  : 'You’ve answered every claim here. Turn off “Hide my positions” to see them, or pick another space or topic.'
                : predicateEmptied
                  ? (panelFilters?.emptyPredicate?.message ?? 'No claims match these filters.')
                  : hasNarrowingFilters
                    ? 'No claims match these filters.'
                    : (agendaFilter.active ? AGENDA_NOTHING_HERE : NOTHING_HERE)[filter]
          }
          // "Debate now" is the only filter here scored on who is online, so it is the only one an
          // empty list means "nobody is around" for — Explore is a statement about curation, and My
          // positions is about the viewer. Withheld under a narrowing filter for
          // the same reason it is on the other tabs: that emptiness has a different cause
          // (GEO-2840).
          // `live` unconditionally: `SIGNED_OUT_HIDDEN_FILTERS` takes "Debate now" out of the menu
          // signed out, so reaching this note at all means holding the gateway scope.
          emptyNote={filter === 'debate_now' && !hasNarrowingFilters ? <DebateHoursNote live /> : undefined}
          // Answered-everything first, and it is the only one of these whose way out is the switch
          // rather than the filters: the rows are all there, and one press brings them back.
          emptyAction={
            stillPaging
              ? undefined
              : collapsedEverything
                ? // The panel has no switch: Show is how it hides them, and All is this.
                  { label: panelMode ? 'Show all' : 'Show my positions', onClick: () => setHideMyPositions(false) }
                : predicateEmptied && panelFilters?.emptyPredicate?.action
                  ? panelFilters.emptyPredicate.action
                  : hasFilters
                    ? {
                        label: 'Clear filters',
                        onClick: () => {
                          setSearch('');
                          recordedFilters.recordFilter({ kind: 'filters', value: 'all' });
                          // The menu's own clear row, so this counts as choosing the unfiltered
                          // list and the default cannot put its spaces back.
                          onSpacesClear();
                          setTopicIds([]);
                        },
                      }
                    : (panelFilters?.emptyAction ?? exploreClaimsAction(onTabChange))
          }
        >
          {/* One list, in the server's order. Splitting out the claims you'd already answered
            re-ranked the tab by something the Position filter in the dropdown already covers, and
            it moved a card between two sections the moment you took a side. */}
          <HubCardList>
            {visibleClaims.map((entry, index) => (
              // GEO-3495: the card's impression, and a request sent from it, name this list and place.
              <DebateClaimCardSurface
                key={claimRowKey(entry)}
                claimId={entry.claim.claim_entity_id}
                listId={listId}
                position={index + 1}
                // GEO-3775: agenda-only, each card is credited to the agenda that lists it.
                scope={hubCardScope(agendaFilter, entry.claim.claim_entity_id, Boolean(debouncedSearch))}
              >
                {renderClaim ? (
                  renderClaim(entry, {
                    answersReady: taggedAnswersReadyFor(entry),
                    allowsSignedOutVotes: !authenticated,
                  })
                ) : (
                  <MatchmakingClaimCard
                    claim={entry.claim}
                    positions={entry.positions}
                    readiness={entry}
                    activeDebate={entry.active_debate}
                    // The paged list is geo-chat's own, so every row carries its kind already; only the
                    // tagged list has to wait for one — and only for the space this claim is in.
                    answersReady={taggedAnswersReadyFor(entry)}
                    // And where it cannot, the indexed read answers for the side, the same way the main
                    // feed's cards do. geo-chat refusing this viewer used to leave the whole panel
                    // unpressable while those cards went on working.
                    answersMayComeFromIndex
                    allowsSignedOutVotes={!authenticated}
                  />
                )}
              </DebateClaimCardSurface>
            ))}
          </HubCardList>
        </HubQueryState>
        {/* Pages arrive as the viewer reaches the end of the list rather than on a button. Outside
          the empty state deliberately: the space allowlist and the topic filter both run over the
          loaded pages, so a page can arrive with nothing to show — and with the sentinel rendered
          only alongside results, the list would stop at the first such page and report "no claims"
          while the corpus still had matches in it. The sentinel only exists while there is a page
          left, so it can't sit in view asking for one that isn't there.

          Not while the allowlist is pending, though: the tab is showing a four-row skeleton then,
          so the sentinel sits in view under it and pages the corpus on the strength of a loading
          state being visible — reading "the viewer reached the end" off a list that isn't there. */}
        {loadingMore ? (
          // Its own breathing room rather than the column's. The cards above sit `gap-2` apart
          // inside their list, and this lands a rung further out on the column's `gap-3` — close
          // enough to read as one more card, clipped, rather than as the list saying it is still
          // working. Pushed clear, it reads as what it is.
          <div data-testid="claims-loading-more" className="pt-2">
            <HubSkeleton rows={2} />
          </div>
        ) : null}

        {mayFetchAhead ? <div ref={sentinelRef} data-testid="claims-scroll-sentinel" className="h-px" /> : null}
      </div>
    </HubListColumns>
  );
}

/**
 * The controls a tab pins above its list. Both hub surfaces page forever, so leaving search and
 * the filters at the top of the document meant scrolling back to the start to change either.
 *
 * Deliberately thin: the panel is narrow and short, so every pinned pixel is a claim the viewer
 * can't see. The tab row above it is already fixed — it sits outside the panel's scroll container
 * — so this is the only piece that needed pinning here.
 */
/**
 * The workspace's two columns: an open facet rail beside the list.
 */
export function HubListColumns({
  workspace,
  rail,
  children,
}: {
  workspace: boolean;
  rail: React.ReactNode;
  children: React.ReactNode;
}) {
  if (!workspace) return <div className="flex flex-col">{children}</div>;

  return (
    <div className="flex min-w-0 gap-8">
      <aside
        aria-label="Filters"
        className="sticky top-[7.5rem] hidden max-h-[calc(100dvh-8.5rem)] w-60 shrink-0 self-start overflow-y-auto @[72rem]/hub:block"
        data-testid="hub-facet-rail"
        data-hub-facet-rail-scroll
      >
        {rail}
      </aside>
      {/* `@container/claims` is containment for the cards' own queries (`claim-pills-wide`,
          `claim-card-narrow`), not a column grid. The list is one card per row at every width. */}
      <div className="@container/claims flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

export function HubStickyControls({
  children,
  workspaceStickyOffset = false,
  topClassName,
}: {
  children: React.ReactNode;
  workspaceStickyOffset?: boolean;
  topClassName?: string;
}) {
  return (
    <div
      className={cx(
        'sticky z-10 flex flex-col gap-3 border-b border-grey-02 bg-white px-4 py-3',
        topClassName ?? (workspaceStickyOffset ? 'top-[7.5rem]' : 'top-0')
      )}
      data-hub-sticky-controls
    >
      {children}
    </div>
  );
}

type SpaceTopicFiltersProps = {
  analyticsSurface: DebateAnalyticsSurface;
  spaceIds: string[];
  onSpaceToggle: (spaceId: string) => void;
  onSpacesClear: () => void;
  /** Omit the topic props to hide the topic menu — requests carry no topics to facet on. */
  topicIds?: string[];
  onTopicToggle?: (topicId: string) => void;
  onTopicsClear?: () => void;
  /** Ordered as they should be shown, and carrying the counts the rows display. */
  facetSpaces: { id: string; count: number }[];
  facetTopics?: { id: string; name: string | null; count: number }[];
  /**
   * Both menus' counts describe a filter the viewer has moved on from. Passed straight through to
   * {@link HubMultiFilterMenu}, which holds the old numbers for a grace period before replacing
   * them with skeletons rather than blanking them on the spot — see the prop there.
   */
  countsPending?: boolean;
  /** Rendered before the space filter — the debate-again flow puts its source picker here. */
  leading?: React.ReactNode;
  /**
   * Rendered at the far end of the row, past the menus. Lobby puts its "Matches only" switch here:
   * it is not a menu and does not narrow the same way they do, so it reads better as its own thing
   * at the edge than as a fourth pill in the run.
   */
  trailing?: React.ReactNode;
  menusClassName?: string;
};

/**
 * Space and topic options come from the backend's facets so they stay in sync with the sorted
 * result set; names and thumbnails come from {@link useSpaceLabels}, which answers off the browse
 * sidebar's already-loaded rows before falling back to the knowledge graph — the facets are
 * narrowed to the viewer's own spaces, which is exactly what the sidebar is holding.
 */
export function SpaceTopicFilters({
  analyticsSurface,
  spaceIds,
  onSpaceToggle,
  onSpacesClear,
  topicIds,
  onTopicToggle,
  onTopicsClear,
  facetSpaces,
  facetTopics,
  countsPending,
  leading,
  trailing,
  menusClassName,
}: SpaceTopicFiltersProps) {
  const menu = (node: React.ReactNode) => (menusClassName ? <div className={menusClassName}>{node}</div> : node);
  const facetSpaceIds = React.useMemo(() => facetSpaces.map(space => space.id), [facetSpaces]);

  const { labelsById, isLoading: labelsLoading } = useSpaceLabels(facetSpaceIds);

  const spaceOptions = React.useMemo<HubFilterOption<string>[]>(
    () =>
      facetSpaces.map(space => {
        const label = spaceLabel(labelsById, space.id);
        return {
          value: space.id,
          // A settled lookup that still can't name the space really does leave "Space" as the best
          // label there is; only a name still on its way draws as a skeleton.
          label: label?.name ?? 'Space',
          image: label?.image ?? null,
          pending: !label && labelsLoading,
          count: space.count,
        };
      }),
    [facetSpaces, labelsById, labelsLoading]
  );

  const topicOptions = React.useMemo<HubFilterOption<string>[]>(
    () => (facetTopics ?? []).map(topic => ({ value: topic.id, label: topic.name ?? 'Topic', count: topic.count })),
    [facetTopics]
  );

  const onlySpace = spaceIds.length === 1 ? spaceLabel(labelsById, spaceIds[0]) : undefined;
  const spaceMenuLabel = pickerLabel(
    spaceIds.length,
    'Any space',
    () => onlySpace?.name ?? 'Space',
    count => `${count} spaces`
  );
  const topicMenuLabel = pickerLabel(
    topicIds?.length ?? 0,
    'Any topic',
    () => facetTopics?.find(topic => topic.id === topicIds?.[0])?.name ?? 'Topic',
    count => `${count} topics`
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      {leading}
      {menu(
        <HubMultiFilterMenu
          // The hub is docked to the viewport's right, but this trigger starts at the panel's left.
          // Viewport-based alignment chooses the end there and hangs the menu over the page behind
          // the panel. This wrapper owns the debate filters, so unrelated profile/feed menus keep
          // their adaptive placement.
          align="start"
          label={spaceMenuLabel}
          analytics={{ name: 'Space', surface: analyticsSurface }}
          labelPending={spaceIds.length === 1 && !onlySpace && labelsLoading}
          options={spaceOptions}
          values={spaceIds}
          onToggle={onSpaceToggle}
          onClear={onSpacesClear}
          clearLabel="Any space"
          countsPending={countsPending}
          showImages
        />
      )}
      {facetTopics && topicIds && onTopicToggle && onTopicsClear
        ? // Beside the space menu, never pushed to the far end. The rematch picker used to do that
          // with the width it has spare, and once "Matches only" arrived at that end the two sat
          // together there — a menu and a switch, reading as one control. The menus belong with each
          // other; the switch is what the end of the row is for.
          menu(
            <HubMultiFilterMenu
              align="start"
              label={topicMenuLabel}
              analytics={{ name: 'Topic', surface: analyticsSurface }}
              options={topicOptions}
              values={topicIds}
              onToggle={onTopicToggle}
              onClear={onTopicsClear}
              clearLabel="Any topic"
              countsPending={countsPending}
              // Only this menu takes a query. The space menu is the handful of spaces the viewer
              // belongs to; the topic facet is every subject the corpus has been tagged with, which
              // is a scrolling list on any space that has been used for a while.
              searchPlaceholder="Search topics"
              searchEmptyLabel="No topics match"
            />
          )
        : null}
      {/* A growable gap rather than `ml-auto`, which is what lets this be right about both cases
          without anyone having to measure the label.

          `ml-auto` pushes the control to the end of whatever line it lands on — including a line it
          wrapped onto alone, where being pinned to the right margin reads as something stray rather
          than as the end of the filter row. The alternative was a container query, which only moved
          the problem: it needs a threshold, and the threshold is a guess about how wide "Hide my
          positions" renders next to two menus whose labels are the viewer's spaces.

          A zero-basis spacer needs none of that. It absorbs the slack on the menus' line, so the
          control sits at the far end while there is room for it; when there is not, the control
          wraps and the spacer stays behind — leaving it at the *start* of its own line, which is
          where a wrapped control belongs. Flex works out which of those is true, at every width,
          for whatever the label happens to be. */}
      {trailing ? (
        <>
          <div className="flex-1" aria-hidden />
          {trailing}
        </>
      ) : null}
    </div>
  );
}
