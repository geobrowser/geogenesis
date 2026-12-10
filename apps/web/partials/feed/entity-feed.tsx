'use client';

import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';

import * as React from 'react';

import cx from 'classnames';
import { useAtom } from 'jotai';

import { getCachedIdentityToken } from '~/core/auth/identity-token';
import { browseSidebarVisibleSpaces } from '~/core/browse/fetch-browse-sidebar-data';
import { useCachedBrowseSidebarData } from '~/core/browse/use-browse-sidebar-cache';
import { keepSelectableSpaces } from '~/core/debates/claim-space-allowlist';
import { DebateFeedAutoplay } from '~/core/debates/debate-playback-gate';
import { isDebateEntity } from '~/core/debates/is-debate-entity';
import { type HubFilterOption, HubMultiFilterMenu, pickerLabel } from '~/core/debates/matchmaking/hub-filter-menu';
import { keepSelectableTopics, orderFacetOptions, toggleId } from '~/core/debates/matchmaking/topic-facets';
import { FEED_SESSION_GC_MS } from '~/core/explore/explore-constants';
import { EXPLORE_SORT_LABELS, EXPLORE_TIME_OPTIONS } from '~/core/explore/explore-feed-labels';
import { type ExplorePageSort, PUBLIC_FEED_PARAM } from '~/core/explore/explore-feed-params';
import {
  type FeedQueryParams,
  buildFeedQuery,
  exploreFeedQueryKey,
  exploreFeedQueryOptions,
  exploreMixApplies,
  fetchFeedPage,
} from '~/core/explore/explore-feed-query';
import { type ExploreFormat, exploreFormatTypeIds } from '~/core/explore/explore-format';
import { ExploreFormatContext } from '~/core/explore/explore-format-context';
import { EXPLORE_INSERTS_REQUEST_TIMEOUT_MS, exploreInsertsQueryOptions } from '~/core/explore/explore-inserts-query';
import { EXPLORE_FEED_COLUMN_CLASS } from '~/core/explore/explore-layout';
import {
  composeExploreRows,
  emptyExploreRowLedger,
  exploreDebateOrder,
  exploreInsertsNeededPerPage,
  isExploreDebate,
  readExploreRowLedger,
  writeExploreRowLedger,
} from '~/core/explore/explore-rows';
import type { ExploreFeedResult, ExploreTime } from '~/core/explore/fetch-explore-feed';
import { composeSeenPages } from '~/core/explore/seen-demotion/hide-seen';
import { readSeenDemotionPageConfig } from '~/core/explore/seen-demotion/seen-demotion-config';
import { isSeenWithoutEngagement, seenStore } from '~/core/explore/seen-demotion/seen-store';
import { useFeedViewer } from '~/core/hooks/use-awaited-smart-account';
import { exploreMoreFiltersOpenAtom } from '~/core/state/explore-more-filters';
import { normId } from '~/core/utils/norm-id';

import { ChevronDownSmall } from '~/design-system/icons/chevron-down-small';
import { Menu, MenuItem } from '~/design-system/menu';
import { Skeleton } from '~/design-system/skeleton';

import type { ClaimCardVariant } from '~/partials/explore/claim-explore-feed-card';
import type { ExploreCardLook } from '~/partials/explore/explore-card/explore-card-shell';
import { ExploreFeedCard } from '~/partials/explore/explore-feed-card';
import { ExploreFeedEmpty } from '~/partials/explore/explore-feed-empty';
import {
  ExploreFullscreenQueueProvider,
  type ExploreFullscreenQueueSnapshot,
} from '~/partials/explore/explore-fullscreen-queue';
import { ExploreTrendingTopics } from '~/partials/explore/explore-trending-topics';

import { ExploreTypeFilterMenu } from './explore-type-filter-menu';
import { feedEditionKey } from './feed-edition-key';
import {
  EXPLORE_DEBATE_SNAP_CLASS_NAME,
  EXPLORE_INTERLEAVED_SNAP_CLASS_NAME,
  FEED_SNAP_END_CLASS_NAME,
  FEED_SNAP_ITEM_CLASS_NAME,
  useFeedSnap,
} from './use-feed-snap';
import { useFullscreenReturnScroll } from './use-fullscreen-return-scroll';

/**
 * Cards drawn in full on the first render, whatever the viewport. The rest wait until they are near
 * it (see `ExploreFeedCard`'s `deferUntilNearViewport`). Enough to fill a desktop screen without
 * waiting on the observer, so the cards a reader sees first — and the lead card's poster, which is
 * the page's largest paint — never pass through a placeholder.
 */
const EAGER_CARD_COUNT = 4;

const EMPTY_QUEUE_SNAPSHOT: ExploreFullscreenQueueSnapshot = { entries: [], feed: null, returnHref: '/explore' };

/** GEO-3964. Inserts requests per debate page: the one that keeps the queue a page ahead, plus 3 top-ups. */
const MAX_INSERT_FETCHES_PER_DEBATE_PAGE = 4;

// A refetch rebuilds every loaded page from a re-ranked page one, so pages never go stale by age.
// A failed first load has no data and stays stale, so focus and reconnect still retry it.
const FEED_SESSION_OPTIONS = { staleTime: Infinity, gcTime: FEED_SESSION_GC_MS } as const;

// A reader still within a screen of the top gets a fresh feed on return; one who has scrolled keeps theirs.
// The age matches the app's default staleTime (`core/query-client.tsx`).
const TOP_REFRESH_AFTER_MS = 30_000;
function readerNearTop(): boolean {
  return window.scrollY < window.innerHeight;
}
function refreshAtTop(query: { state: { data: unknown; dataUpdatedAt: number } }): boolean | 'always' {
  if (query.state.data === undefined) return true;
  return readerNearTop() && Date.now() - query.state.dataUpdatedAt > TOP_REFRESH_AFTER_MS ? 'always' : false;
}

type AppliedFollows = { ids: readonly string[] | null; pending: boolean; viewer: string | null };
function followsKey(ids: readonly string[] | null, pending: boolean): string | null {
  return ids === null ? null : `${ids.join(',')}|${pending}`;
}

const FEED_PAGES_SESSION_OPTIONS = {
  ...FEED_SESSION_OPTIONS,
  refetchOnWindowFocus: refreshAtTop,
  refetchOnReconnect: refreshAtTop,
} as const;

function LoadingSkeleton() {
  return (
    <div className="space-y-4 rounded-lg border border-grey-02 p-4">
      <div className="space-y-2">
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-4 w-20" />
      </div>
      <Skeleton className="h-5 w-48" />
    </div>
  );
}

const DEFAULT_SORT_OPTIONS: readonly ExplorePageSort[] = ['best', 'new', 'top'];

/** GEO-3144. Read by the server too: Explore pages are interleaved for experiment groups only when set. */
const FEED_INTERLEAVING_ENABLED = process.env.NEXT_PUBLIC_FEED_INTERLEAVING_ENABLED === 'true';

/**
 * The sorts a time range applies to.
 *
 * "Top" is the only one that asks "of when?" — it ranks by score, so the window is what makes the
 * answer mean anything. "Best" is ranked server-side and "New" is ordered by recency already, so a
 * window over either is a filter the viewer never asked for and can't see they have. The dropdown
 * is hidden for those, and the range leaves the request with it.
 *
 * There is now a performance reason not to widen this without measuring, on top of the product one:
 * Explore's debate-tag clause roughly doubles a query that also carries a `createdAt` window, and
 * Top is unaffected only because its own window happens not to hit that path. See
 * `explore-debate-tag-filter` for the numbers.
 */
const SORTS_WITH_TIME_RANGE: readonly ExplorePageSort[] = ['top'];

type EntityFeedProps = {
  /** REST endpoint this feed fetches from (e.g. `/api/explore/feed` or `/api/activity/feed`). */
  apiEndpoint: string;
  /** Explicit selection from a marketing card. Only shown while the original feed remains unfiltered. */
  entryEntityId?: string | null;
  /** Explore's resume policy: loaded pages stay put, refreshing on return only near the top. Explore opts in. */
  preserveSession?: boolean;
  /** When set, the feed is pinned to this space. */
  lockedSpaceId?: string;
  /** Initial value for the time dropdown. Defaults to "week". */
  initialTime?: ExploreTime;
  /** Initial value for the sort dropdown. Defaults to "new". */
  initialSort?: ExplorePageSort;
  /** Sorts offered in the dropdown, in order. Defaults to Best, New, Top. */
  sortOptions?: readonly ExplorePageSort[];
  /**
   * The viewer's followed topics, for the For you sort (GEO-3083), or null while they load. For
   * you waits for them rather than serving Best first and then swapping the feed underneath.
   */
  followedTopicIds?: readonly string[] | null;
  /** Use the topic stream until onboarding's account-owned follow submissions finish. For you only. */
  pendingTopicFollows?: boolean;
  /** Whether to render the time-range dropdown. Defaults to true. */
  showTimeFilter?: boolean;
  /** Whether to render the sort dropdown (Best / New / Top). Defaults to false. */
  showSortFilter?: boolean;
  /** Use quiet pill controls and a tighter divider gap for the Explore header. */
  compactHeader?: boolean;
  /** Whether to render the type checklist. Defaults to false. */
  showTypeFilter?: boolean;
  /**
   * Offer a "More filters" entry at the foot of the sort menu that reveals the type and space
   * menus. Explore keeps them out of the way of new readers this way (#2628) while advanced ones can
   * still narrow the feed. `typeOptions` and `initialTypeIds` feed the revealed type menu.
   */
  showMoreFilters?: boolean;
  /** Initial type selection. */
  initialTypeIds?: readonly string[];
  /** Type checklist options. */
  typeOptions?: readonly { id: string; label: string }[];
  /** Counts for this contextual feed's unfiltered population, shown beside each type. */
  typeCounts?: readonly { id: string; count: number }[];
  /** Whether contextual type counts are still loading. */
  typeCountsPending?: boolean;
  /** Start contextual feeds on only the types whose population count is non-zero. */
  selectTypesWithResultsByDefault?: boolean;
  /** Optional endpoint that counts and prunes Topic options against this feed's current filters. */
  topicFacetEndpoint?: string;
  /** Keep the Topic picker visible while its options load or when the default list is empty. */
  showTopicFilter?: boolean;
  /** Drop the Topic counts under Top. */
  hideTopicCountsUnderTop?: boolean;
  /** Stable query parameters owned by a contextual feed, such as the page Topic and route space. */
  fixedParams?: Record<string, string>;
  /** Optional bound for contextual AND-composed Topic selections. */
  maxTopicSelections?: number;
  /** Override the spacing between the filter row and the feed. Defaults to `mt-8`. */
  feedTopSpacingClassName?: string;
  /** When true, renders a divider line between the filter row and the first feed card. */
  dividerBeforeFeed?: boolean;
  /** Presentation used for Claim rows; the main Explore route uses the mobile panel variant. */
  claimCardVariant?: ClaimCardVariant;
  /**
   * Which rendition of the cards to draw (see `ExploreCardLook`). Explore passes `'explore'` while
   * `exploreRedesign` is on (GEO-3963); the cards are then separate framed boxes in a column with a
   * gap between them, rather than rows with a rule under each. Every other feed keeps `'default'`.
   */
  cardLook?: ExploreCardLook;
  /**
   * Whether a card's entity name opens the side panel instead of navigating (GEO-2757). Explore
   * turns this on. Off for the space activity tab, which is a feed inside a space rather than the
   * cross-space browsing surface the panel was asked for.
   */
  titleOpensSidePanel?: boolean;
  /**
   * Send the signed-in viewer's Privy identity token with each page request (GEO-3140), so the
   * server can personalize For you for a person it has verified rather than one the client names.
   * Explore only; harmless where the server does not personalize.
   */
  sendIdentityToken?: boolean;
  /**
   * The wallet cookie the page was rendered with, if any. It keys the first page from hydration on
   * (see `useFeedViewer`), rather than the page being fetched anonymously and then again once the
   * smart account resolves.
   */
  walletAddress?: string | null;
  /**
   * Fetch the signed-out first page of Best from the CDN-cached anonymous URL (Explore only). Used
   * only when nobody is signed in and the request is the plain first Best page; anything else keeps
   * the personal URL, because the CDN ignores cookies.
   */
  cdnFirstPage?: boolean;
  /** Extra cards between the feed's own (GEO-3421's past calls). Only on an unfiltered feed. */
  interleave?: FeedInterleave;
  /**
   * GEO-3964 (`exploreRedesign`). Place claims and topics from `/api/explore/feed/inserts` between the
   * debates, never in their place, and hide the old topic, type and space menus (the new top bar
   * replaces them). Off, the feed is exactly what it was.
   */
  mix?: boolean;
  /**
   * GEO-3966 (`exploreRedesign`). Explore's top bar owns the sort, Top's range, the tab's space and the
   * format; the feed follows them and draws no filter row of its own. A null `time` is Top's default
   * range (`initialTime`).
   */
  view?: ExploreFeedControlledView;
  /** With `view`: the empty state's "See featured debates". */
  onResetView?: () => void;
  /**
   * GEO-3973 (`exploreRedesign`, Explore only). A debate card's full-screen link records the debates
   * this feed shows, in order, so full screen can step through them; coming back brings the card
   * of the debate last watched into view. Off, the link opens the single debate as before.
   */
  fullscreenQueue?: boolean;
  /** Scroll a card at a time, each resting in the middle of the screen (Explore). See `useFeedSnap`. */
  snapCards?: boolean;
};

export type ExploreFeedControlledView = {
  sort: ExplorePageSort;
  time: ExploreTime | null;
  spaceId: string | null;
  format: ExploreFormat;
};

/**
 * Extra cards by the index of the card they follow. `replaces` holds the feed cards (by
 * `feedEditionKey`) a placed card stands for, left out so a thing shows once.
 */
export type FeedInterleave = (feedLength: number) => {
  cards: ReadonlyMap<number, React.ReactNode>;
  replaces: ReadonlySet<string>;
};

// Moved to `core/explore/explore-feed-query` (GEO-3964) so full screen can page the same query
// without this component; re-exported for the callers and tests that import them from here.
export { buildFeedQuery, FEED_REQUEST_TIMEOUT_MS } from '~/core/explore/explore-feed-query';

/** GEO-3703. A feed that failed says so and can be asked again, rather than leaving the reader stuck. */
function FeedRetry({
  children,
  onRetry,
  retrying,
  className,
}: {
  children: React.ReactNode;
  onRetry: () => void;
  retrying: boolean;
  className?: string;
}) {
  return (
    <p role="alert" className={cx('text-browseMenu text-red-01', className)}>
      {children}{' '}
      <button
        type="button"
        onClick={onRetry}
        disabled={retrying}
        className="text-ctaPrimary transition-colors hover:text-ctaHover disabled:text-grey-04"
      >
        {retrying ? 'Trying again…' : 'Try again'}
      </button>
    </p>
  );
}

/** `items` with the card `leadId` names moved to the front, when it is there. */
export function leadFirst<T extends { entityId: string }>(items: T[], leadId: string | null): T[] {
  if (leadId === null) return items;
  const index = items.findIndex(item => normId(item.entityId) === normId(leadId));
  if (index <= 0) return items;
  return [items[index]!, ...items.slice(0, index), ...items.slice(index + 1)];
}

function sameFeedOtherThanAccount(a: readonly unknown[], b: readonly unknown[]) {
  return a.length === b.length && a.slice(0, -1).every((part, i) => part === b[i]);
}

type TopicFacetResult = { topics: Array<{ id: string; name: string | null; count: number }> };

async function fetchTopicFacets(
  endpoint: string,
  params: {
    selectedTopicIds: readonly string[];
    typeIds: readonly string[] | undefined;
    spaceIds: readonly string[];
    fixedParams: Record<string, string>;
    signal?: AbortSignal;
  }
): Promise<TopicFacetResult> {
  const response = await fetch(endpoint, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      selectedTopicIds: params.selectedTopicIds,
      typeIds: params.typeIds,
      spaceIds: params.spaceIds,
      fixedParams: params.fixedParams,
    }),
    signal: params.signal,
  });
  if (!response.ok) throw new Error('Topic facets failed');
  return response.json() as Promise<TopicFacetResult>;
}

/**
 * Generic entity-feed surface: sort, time, type and topic filters, auth-aware infinite scroll,
 * skeleton loaders. Explore, activity and Topic feeds are thin wrappers around this.
 */
export function EntityFeed({
  apiEndpoint,
  preserveSession = false,
  lockedSpaceId,
  initialTime = 'week',
  initialSort = 'new',
  sortOptions = DEFAULT_SORT_OPTIONS,
  followedTopicIds = [],
  pendingTopicFollows = false,
  showTimeFilter = true,
  showSortFilter = false,
  compactHeader = false,
  showTypeFilter = false,
  showMoreFilters: showMoreFiltersProp = false,
  initialTypeIds = [],
  typeOptions = [],
  typeCounts,
  typeCountsPending = false,
  selectTypesWithResultsByDefault = false,
  topicFacetEndpoint: topicFacetEndpointProp,
  showTopicFilter: showTopicFilterProp = false,
  hideTopicCountsUnderTop = false,
  fixedParams = {},
  maxTopicSelections,
  feedTopSpacingClassName,
  dividerBeforeFeed = false,
  titleOpensSidePanel = false,
  claimCardVariant = 'feed',
  cardLook = 'default',
  sendIdentityToken = false,
  walletAddress = null,
  cdnFirstPage = false,
  interleave,
  entryEntityId = null,
  mix = false,
  view,
  onResetView,
  snapCards = false,
  fullscreenQueue = false,
}: EntityFeedProps) {
  const controlled = view !== undefined;
  // With the mix on the old topic, type and space menus are hidden; the new top bar replaces them.
  const showMoreFilters = showMoreFiltersProp && !mix;
  const showTopicFilter = showTopicFilterProp && !mix;
  const topicFacetEndpoint = mix ? undefined : topicFacetEndpointProp;
  const [timeState, setTime] = React.useState<ExploreTime>(initialTime);
  const [sortState, setSort] = React.useState<ExplorePageSort>(initialSort);
  const time = view ? (view.time ?? initialTime) : timeState;
  const sort = view ? view.sort : sortState;
  const [sortMenuOpen, setSortMenuOpen] = React.useState(false);
  const [timeMenuOpen, setTimeMenuOpen] = React.useState(false);
  const [selectedTypeIds, setSelectedTypeIds] = React.useState<string[]>([...initialTypeIds]);
  const [selectedTopicIds, setSelectedTopicIds] = React.useState<string[]>([]);
  const [selectedSpaceIds, setSelectedSpaceIds] = React.useState<string[]>([]);
  const [moreFiltersOpen, setMoreFiltersOpen] = useAtom(exploreMoreFiltersOpenAtom);
  const moreFiltersRevealed = showMoreFilters && moreFiltersOpen;
  const typeFilterVisible = showTypeFilter || moreFiltersRevealed;
  const spaceFilterVisible = moreFiltersRevealed && lockedSpaceId == null;
  const topicFilterVisible = showMoreFilters
    ? showTopicFilter && moreFiltersRevealed
    : showTopicFilter || Boolean(topicFacetEndpoint);
  const typeSelectionTouchedRef = React.useRef(false);
  const contextualTypeDefaultAppliedRef = React.useRef(false);
  const [defaultTypeIds, setDefaultTypeIds] = React.useState<string[] | null>(null);
  // A locked space is the whole filter; otherwise whatever the revealed space menu has ticked, and
  // nothing ticked (or the menu put away) means every space the reader may see.
  const viewSpaceId = view?.spaceId ?? null;
  const requestedSpaceIds = React.useMemo(
    () =>
      lockedSpaceId
        ? [lockedSpaceId]
        : controlled
          ? viewSpaceId
            ? [viewSpaceId]
            : []
          : spaceFilterVisible
            ? selectedSpaceIds
            : [],
    [controlled, lockedSpaceId, selectedSpaceIds, spaceFilterVisible, viewSpaceId]
  );
  const spaceIdsKey = requestedSpaceIds.join(',');
  const nonEmptyTypeIds = React.useMemo(() => {
    if (!typeCounts || typeCountsPending) return null;
    const countById = new Map(typeCounts.map(type => [normId(type.id), type.count]));
    return typeOptions.filter(type => (countById.get(normId(type.id)) ?? 0) > 0).map(type => type.id);
  }, [typeCounts, typeCountsPending, typeOptions]);
  const visibleTypeOptions = React.useMemo(() => {
    if (!selectTypesWithResultsByDefault || !nonEmptyTypeIds) return typeOptions;
    const nonEmptyTypeIdSet = new Set(nonEmptyTypeIds.map(normId));
    return typeOptions.filter(type => nonEmptyTypeIdSet.has(normId(type.id)));
  }, [nonEmptyTypeIds, selectTypesWithResultsByDefault, typeOptions]);
  const selectedTypeIdSet = React.useMemo(() => new Set(selectedTypeIds.map(normId)), [selectedTypeIds]);
  const visibleSelectedTypeIds = React.useMemo(
    () => visibleTypeOptions.filter(type => selectedTypeIdSet.has(normId(type.id))).map(type => type.id),
    [selectedTypeIdSet, visibleTypeOptions]
  );
  const selectsWholePopulation = React.useMemo(() => {
    if (selectedTypeIds.length === typeOptions.length) return true;
    const population = defaultTypeIds ?? nonEmptyTypeIds;
    if (!selectTypesWithResultsByDefault || !population || population.length === 0) return false;
    return (
      selectedTypeIds.length === population.length && population.every(typeId => selectedTypeIdSet.has(normId(typeId)))
    );
  }, [
    defaultTypeIds,
    nonEmptyTypeIds,
    selectTypesWithResultsByDefault,
    selectedTypeIdSet,
    selectedTypeIds.length,
    typeOptions.length,
  ]);
  // Two different rules for when the selection goes on the wire, because the two kinds of caller
  // read a missing parameter differently. A contextual feed's route reads it as "every type", so it
  // is omitted when every type is ticked. Explore's route reads it as its *default* types (Debate +
  // Claim), so omitting it for "every type" would hand the reader two types after they ticked all
  // of them — there it is omitted only when the selection *is* the default, which keeps revealing
  // the menus from refetching a feed that has not changed.
  const typeIds = view
    ? exploreFormatTypeIds(view.format)
    : showTypeFilter
      ? selectsWholePopulation
        ? undefined
        : selectedTypeIds
      : moreFiltersRevealed && selectedTypeIds.join(',') !== initialTypeIds.join(',')
        ? selectedTypeIds
        : undefined;
  const typeIdsKey = typeIds?.join(',') ?? null;
  const topicIdsKey = selectedTopicIds.join(',');
  const fixedParamsKey = Object.entries(fixedParams)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}:${value}`)
    .join('|');
  // One condition behind both the dropdown and the request, so what the viewer can see and what
  // the feed is filtered by cannot drift apart. `time` state is left alone while hidden, so
  // returning to Top restores the range the viewer last picked rather than resetting it.
  const timeRangeApplies = showTimeFilter && SORTS_WITH_TIME_RANGE.includes(sort);
  const requestedTime = timeRangeApplies ? time : undefined;

  // Read off the browse sidebar's cache, which `BrowseSidebar` fills on every page, so the menu
  // costs no request of its own.
  const browseSidebar = useCachedBrowseSidebarData();
  const spaceOptions = React.useMemo<HubFilterOption<string>[]>(
    () =>
      browseSidebar ? browseSidebarVisibleSpaces(browseSidebar).map(row => ({ value: row.id, label: row.name })) : [],
    [browseSidebar]
  );

  const browseSidebarSettled = browseSidebar !== null && !browseSidebar.featuredError;

  const topicFacets = useQuery({
    queryKey: [
      'entity-feed-topic-facets',
      topicFacetEndpoint ?? null,
      topicIdsKey,
      typeIdsKey,
      spaceIdsKey,
      fixedParamsKey,
    ],
    enabled: Boolean(topicFacetEndpoint) && topicFilterVisible,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchTopicFacets(topicFacetEndpoint!, {
        selectedTopicIds,
        typeIds,
        spaceIds: requestedSpaceIds,
        fixedParams,
        signal,
      }),
    staleTime: 60_000,
  });
  // A picker whose endpoint has not arrived yet is pending, not empty: a topic page keeps the
  // control showing a loading state until its space scope resolves rather than offering no topics.
  const topicCountsPending = topicFacetEndpoint
    ? topicFacets.isLoading || topicFacets.isPlaceholderData
    : showTopicFilter;
  const topicFacetFailed = Boolean(topicFacetEndpoint) && topicFacets.isError && !topicFacets.data;
  const topicCountsExact = hideTopicCountsUnderTop ? sort !== 'top' : true;
  const availableTopicOptions = React.useMemo<HubFilterOption<string>[]>(() => {
    if (!topicFacetEndpoint) return [];
    return orderFacetOptions(topicFacets.data?.topics ?? [], selectedTopicIds).map(topic => ({
      value: topic.id,
      label: topic.name?.trim() || 'Topic',
      ...(topicCountsExact ? { count: topic.count } : {}),
    }));
  }, [topicFacetEndpoint, topicFacets.data?.topics, selectedTopicIds, topicCountsExact]);

  // A topic that drops to zero and is not selected leaves the menu; a still-loading or failed
  // payload keeps the selection rather than discarding one mid-flight. Only the settled REST
  // payload prunes — a feed with no endpoint yet has nothing to reconcile against.
  React.useEffect(() => {
    if (!topicFacetEndpoint || topicFacets.isPlaceholderData || topicFacets.error || !topicFacets.data) return;
    setSelectedTopicIds(current => keepSelectableTopics(current, topicFacets.data.topics, true));
  }, [topicFacetEndpoint, topicFacets.data, topicFacets.error, topicFacets.isPlaceholderData]);

  const showFilterRow = !controlled && (showSortFilter || timeRangeApplies || typeFilterVisible || topicFilterVisible);

  const toggleMoreFilters = React.useCallback(() => {
    // Putting the menus away puts their filters away too, so the feed never stays narrowed by a
    // menu the viewer can no longer see.
    if (moreFiltersOpen) {
      setSelectedTypeIds([...initialTypeIds]);
      setSelectedSpaceIds([]);
      setSelectedTopicIds([]);
    }
    setMoreFiltersOpen(!moreFiltersOpen);
  }, [initialTypeIds, moreFiltersOpen, setMoreFiltersOpen]);

  const toggleSpace = React.useCallback((spaceId: string) => {
    setSelectedSpaceIds(current => toggleId(current, spaceId));
  }, []);

  // The options follow the account: signing out or switching accounts swaps the sidebar payload,
  // and a member space ticked under the old one is not on the new menu. Left selected, it would keep
  // going out while the route drops it as a space this reader cannot see — the trigger saying
  // "1 space" over an unfiltered feed. Only a settled payload prunes; a key still loading keeps the
  // selection rather than throwing away one about to be valid.
  //
  // A payload whose Featured traversal failed is not settled either. It still arrives — with the
  // featured rows empty and `featuredError` set — so reading it as an answer would untick every
  // featured space on one transient failure, when the route's own lookup may well have succeeded.
  const spaceOptionsSettled = browseSidebarSettled;
  React.useEffect(() => {
    setSelectedSpaceIds(current =>
      keepSelectableSpaces(
        current,
        spaceOptions.map(option => option.value),
        spaceOptionsSettled
      )
    );
  }, [spaceOptions, spaceOptionsSettled]);

  React.useEffect(() => {
    if (
      !showTypeFilter ||
      !selectTypesWithResultsByDefault ||
      !nonEmptyTypeIds ||
      contextualTypeDefaultAppliedRef.current
    ) {
      return;
    }
    contextualTypeDefaultAppliedRef.current = true;
    setDefaultTypeIds(nonEmptyTypeIds);
    if (!typeSelectionTouchedRef.current) setSelectedTypeIds(nonEmptyTypeIds);
  }, [nonEmptyTypeIds, selectTypesWithResultsByDefault, showTypeFilter]);

  const toggleType = React.useCallback(
    (typeId: string) => {
      typeSelectionTouchedRef.current = true;
      setSelectedTypeIds(current => {
        const selected = new Set(current);
        if (selected.has(typeId)) selected.delete(typeId);
        else selected.add(typeId);
        return typeOptions.map(type => type.id).filter(id => selected.has(id));
      });
    },
    [typeOptions]
  );

  const toggleAllTypes = React.useCallback(() => {
    typeSelectionTouchedRef.current = true;
    setSelectedTypeIds(current => {
      const currentSet = new Set(current.map(normId));
      const allVisibleSelected =
        visibleTypeOptions.length > 0 && visibleTypeOptions.every(type => currentSet.has(normId(type.id)));
      return allVisibleSelected ? [] : visibleTypeOptions.map(type => type.id);
    });
  }, [visibleTypeOptions]);

  const toggleTopic = React.useCallback(
    (topicId: string) => {
      setSelectedTopicIds(current => {
        if (current.includes(topicId)) return current.filter(id => id !== topicId);
        if (maxTopicSelections !== undefined && current.length >= maxTopicSelections) return current;
        return [...current, topicId];
      });
    },
    [maxTopicSelections]
  );

  const isForYou = sort === 'for-you';
  // Only where the server can use it, so no other page waits on Privy for a token: For you, and
  // Best while interleaving is on (GEO-3144), which needs to know who is reading.
  const usesIdentityToken = sendIdentityToken && (isForYou || (sort === 'best' && FEED_INTERLEAVING_ENABLED));
  // Key the query on the wallet the server route will read from the cookie: the smart-account
  // address once it resolves (that hook writes the cookie), and the cookie's own value until then.
  // Privy's user.id updates earlier (before the cookie is set), which caused refetches to return
  // anonymous data on sign-in and leave "Join space" buttons stuck for a few seconds.
  const { viewerAddress, awaitingIdentityToken } = useFeedViewer(walletAddress, usesIdentityToken);
  // Keyed on what is actually sent: two Best feeds differing only in a hidden range are the same
  // request, and caching them apart would refetch on a change the viewer never made.
  const [appliedFollows, setAppliedFollows] = React.useState<AppliedFollows>(() => ({
    ids: followedTopicIds,
    pending: pendingTopicFollows,
    viewer: viewerAddress,
  }));
  const incomingFollowsKey = followsKey(followedTopicIds, pendingTopicFollows);
  const followsHeld = followsKey(appliedFollows.ids, appliedFollows.pending) !== incomingFollowsKey;
  const applyFollows = () =>
    setAppliedFollows({ ids: followedTopicIds, pending: pendingTopicFollows, viewer: viewerAddress });
  if (
    (followsHeld || appliedFollows.viewer !== viewerAddress) &&
    (!isForYou || appliedFollows.ids === null || followedTopicIds === null || appliedFollows.viewer !== viewerAddress)
  ) {
    applyFollows();
  }
  const requestedFollowedTopicIds = isForYou ? (appliedFollows.ids ?? []) : [];
  const wantsIdentityToken = usesIdentityToken && viewerAddress !== null;
  const feedParams = {
    sort,
    time: requestedTime,
    spaceIds: requestedSpaceIds,
    typeIds,
    topicIds: selectedTopicIds,
    followedTopicIds: requestedFollowedTopicIds,
    pendingTopicFollows: isForYou && appliedFollows.pending,
    fixedParams,
  } satisfies Omit<FeedQueryParams, 'cursor'>;
  // For you's follows only on For you, and `mix` only with the flag on, so every other feed's key,
  // and so its cache, is unchanged. The viewer is last, so `placeholderData` below can tell a change
  // of account from a change of filter.
  const feedQueryInput = { apiEndpoint, ...feedParams, mix };
  const queryKey = exploreFeedQueryKey(feedQueryInput, viewerAddress);
  // GEO-3964. Text cards are mixed in from their own query, and the debate query then serves
  // debates only (`exploreFeedQueryOptions` asks for them), so no claim comes from both.
  const mixActive = exploreMixApplies(feedQueryInput);

  // A signed-in reader's plain first Best page is built for them, which takes most of a second
  // after Privy hands over a token. The CDN-cached public page is the same feed bar a few
  // member-space cards and flags, and the route preloads it for everyone, so it paints first and the
  // reader's own page replaces it when it lands.
  const paintsFromPublicPage =
    cdnFirstPage &&
    viewerAddress !== null &&
    buildFeedQuery({ ...feedParams, cursor: undefined, anonymous: true }).includes(`${PUBLIC_FEED_PARAM}=1`);
  // Only a placeholder until the reader's own page lands, so it is never refreshed automatically.
  // The mixed feed's public page is debates only, a different URL, so it is cached apart.
  const publicFirstPage = useQuery({
    ...(preserveSession ? FEED_SESSION_OPTIONS : {}),
    queryKey: [apiEndpoint, PUBLIC_FEED_PARAM, ...(mixActive ? ['mix'] : [])],
    queryFn: ({ signal }) =>
      fetchFeedPage(apiEndpoint, {
        ...feedParams,
        cursor: undefined,
        anonymous: true,
        signal,
        ...(mixActive ? { debatesOnly: true } : {}),
      }),
    enabled: paintsFromPublicPage,
    retry: false,
  });
  const publicPlaceholder = paintsFromPublicPage ? publicFirstPage.data : undefined;

  const {
    data,
    isLoading,
    isFetching,
    isFetchingNextPage,
    isFetchNextPageError,
    isPlaceholderData,
    fetchNextPage,
    hasNextPage,
    error,
    refetch,
  } = useInfiniteQuery({
    ...(preserveSession ? FEED_PAGES_SESSION_OPTIONS : {}),
    ...exploreFeedQueryOptions(feedQueryInput, {
      viewerAddress,
      identityToken: wantsIdentityToken ? getCachedIdentityToken : null,
      anonymousFirstPage: cdnFirstPage && viewerAddress === null && !wantsIdentityToken,
    }),
    enabled: !awaitingIdentityToken && (!isForYou || appliedFollows.ids !== null),
    // When only the account changed (signing in on the page, or an account that arrived after the
    // wait gave up), keep the cards up while the new page loads instead of dropping to skeletons.
    // Otherwise a signed-in reader sees the public page meanwhile.
    placeholderData: (previous, previousQuery) => {
      if (previousQuery && sameFeedOtherThanAccount(previousQuery.queryKey, queryKey)) return previous;
      return publicPlaceholder ? { pages: [publicPlaceholder], pageParams: [undefined] } : undefined;
    },
    retry: 2,
    retryDelay: attemptIndex => Math.min(1000 * 2 ** attemptIndex, 8000),
  });

  const feedOnScreen = data !== undefined && !isPlaceholderData;
  const applyHeldFollows = React.useEffectEvent(() => {
    if (!feedOnScreen || readerNearTop()) applyFollows();
  });
  React.useEffect(() => {
    if (!followsHeld) return;
    applyHeldFollows();
    const onScroll = () => applyHeldFollows();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [followsHeld, feedOnScreen, incomingFollowsKey]);

  const sentinelRef = React.useRef<HTMLDivElement | null>(null);

  // GEO-3234. Load what this browser has already shown, once, while the first page is in flight.
  const isBest = sort === 'best';
  React.useEffect(() => {
    if (isBest) seenStore().prime();
  }, [isBest]);
  const [mountedAtSec] = React.useState(() => Math.floor(Date.now() / 1000));
  // Keyed on the feed so a pin never follows the reader onto another sort or filter.
  const feedKey = JSON.stringify(queryKey.slice(0, -1));
  const [pin, setPin] = React.useState<{ feedKey: string; entityId: string } | null>(null);
  const pinnedLeadId = pin?.feedKey === feedKey ? pin.entityId : null;
  const setPinnedLeadId = React.useCallback((entityId: string) => setPin({ feedKey, entityId }), [feedKey]);

  const unfiltered = requestedSpaceIds.length === 0 && typeIds === undefined && selectedTopicIds.length === 0;
  const showEntry = sort === initialSort && unfiltered;
  const entryQuery = useQuery({
    queryKey: ['explore-entry', entryEntityId, viewerAddress],
    enabled: Boolean(entryEntityId) && showEntry,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/explore/entry?entityId=${entryEntityId}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw new Error('Could not load the selected card');
      return ((await response.json()) as { item: ExploreFeedResult['items'][number] | null }).item;
    },
    staleTime: Infinity,
    retry: 1,
  });
  const entryItem = showEntry ? entryQuery.data : null;
  const awaitingEntry = showEntry && Boolean(entryEntityId) && entryQuery.isPending;

  React.useEffect(() => {
    const el = sentinelRef.current;
    // A placeholder's cursor belongs to another feed: its next page would be fetched against this
    // one's key. Wait for the real first page.
    // A failed next page waits for the reader's Try again; the sentinel would otherwise re-ask on
    // every scroll past it.
    if (!el || !hasNextPage || isPlaceholderData || awaitingEntry || isFetchNextPageError) return;
    const io = new IntersectionObserver(
      entries => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { rootMargin: '8000px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, isPlaceholderData, awaitingEntry, isFetchNextPageError]);

  const items = React.useMemo(() => {
    // GEO-3234. Best's pages composed together for this visitor: seen cards hidden, gaps filled from
    // each page's reserve, nothing shown twice. Pages without the config pass through.
    const flat = composeSeenPages(
      (data?.pages ?? []).map(p => ({
        items: p.items,
        reserve: p.reserve,
        config: readSeenDemotionPageConfig(p.seenDemotion),
      })),
      { snapshot: seenStore().snapshot(), nowSec: mountedAtSec }
    );
    if (entryItem) return [entryItem, ...flat.filter(item => normId(item.entityId) !== normId(entryItem.entityId))];
    if (!isForYou) return leadFirst(flat, pinnedLeadId);
    // For you pages two streams that overlap, so an item served from one can come back later from
    // the other. The first appearance stays.
    const seen = new Set<string>();
    return flat.filter(item => {
      const id = normId(item.entityId);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }, [data?.pages, isForYou, mountedAtSec, pinnedLeadId, entryItem]);

  // The public page's lead is already playing when the reader's own page replaces it, so it stays on
  // top if that page has it too, rather than the card sliding away under them.
  const placeholderLeadId = isPlaceholderData && publicPlaceholder ? (items[0]?.entityId ?? null) : null;
  React.useEffect(() => {
    if (placeholderLeadId !== null) setPinnedLeadId(placeholderLeadId);
  }, [placeholderLeadId, setPinnedLeadId]);

  // Slots follow the unfiltered list, so leaving a replaced card out cannot move them.
  const interleaved = unfiltered ? interleave?.(items.length) : undefined;
  // Only once there are cards to rest on: with none, mandatory snapping has nowhere but the top.
  // The end sentinel is inside Explore's head scope, so it reads the head the cards rest under.
  useFeedSnap(snapCards && items.length > 0, sentinelRef);

  // GEO-3964. Text cards between the debates, from their own query: the debate rows never wait for
  // them, and the debate query's refetches never touch them. Nothing is inserted into a feed narrowed
  // by the old menus (`mixActive`, above).
  const insertsOptions = exploreInsertsQueryOptions({
    sort,
    time: requestedTime,
    spaceId: requestedSpaceIds[0] ?? null,
  });
  const inserts = useInfiniteQuery({ ...insertsOptions, enabled: mixActive });
  // GEO-3970. The trending strip is the Featured tab's, on Best and For you with every format
  // (decision A3); undefined tells the composer this view has none.
  const showsTrending =
    mixActive &&
    (view?.format ?? 'all') === 'all' &&
    requestedSpaceIds.length === 0 &&
    (sort === 'best' || sort === 'for-you');
  const trendingTopics = showsTrending ? (inserts.data?.pages[0]?.trending ?? null) : undefined;
  const insertStreams = React.useMemo(
    () => ({
      claims: (inserts.data?.pages ?? []).flatMap(page => page.claims ?? []),
      topics: (inserts.data?.pages ?? []).flatMap(page => page.topics ?? []),
    }),
    [inserts.data?.pages]
  );
  // The approved hold (rows 2+ of page 1 wait for the first inserts) ends at the client timeout
  // whatever happens to the request: on its first failure (not after the retry), and on a timer for
  // browsers without `AbortSignal.timeout`, where the request itself has no client deadline.
  const insertsKey = JSON.stringify(insertsOptions.queryKey);
  const [insertsHoldExpiredFor, setInsertsHoldExpiredFor] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!mixActive) return;
    const timer = setTimeout(() => setInsertsHoldExpiredFor(insertsKey), EXPLORE_INSERTS_REQUEST_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [mixActive, insertsKey]);
  const insertsSettled =
    inserts.status !== 'pending' || inserts.failureCount > 0 || insertsHoldExpiredFor === insertsKey;
  // Rule (c): a card this browser has seen is skipped where seen demotion hides seen cards.
  const seenDemotionConfig = readSeenDemotionPageConfig(data?.pages[0]?.seenDemotion);
  const isSeenInsert = React.useMemo(() => {
    const snapshot = seenDemotionConfig ? seenStore().snapshot() : null;
    if (!seenDemotionConfig || !snapshot) return undefined;
    return (entityId: string) => isSeenWithoutEngagement(snapshot, entityId, seenDemotionConfig, mountedAtSec);
    // The config is rebuilt per render; what it says is keyed by its JSON.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(seenDemotionConfig), mountedAtSec]);
  // The row ledger (A/C contract item 2): a gap decided once stays decided while the rows beside it
  // are the ones it was decided on, so rendered rows never change or move. It belongs to one feed,
  // whoever reads it: signing in or out keeps it, and the reader's own rows are checked against it
  // (the composer decides again only from the first row that differs). Kept beside the query cache
  // rather than in this component, so Back to Explore and a tab round trip find the same rows. The
  // key is the feed's query key less the viewer, so whatever picks the request (sort, range, tab,
  // the format's types, the mix) picks the ledger too. Not on the server: requests share modules.
  const ledgerKey = feedKey;
  // A past call sits after these rows; it counts as text, so no text card shares its gap.
  const callGapsKey = interleaved ? [...interleaved.cards.keys()].join(',') : '';
  const closedGaps = React.useMemo(() => {
    if (!callGapsKey) return undefined;
    const gaps = new Set(callGapsKey.split(',').map(Number));
    return (index: number) => gaps.has(index);
  }, [callGapsKey]);
  const composed = React.useMemo(() => {
    if (!mix) return null;
    const onServer = typeof window === 'undefined';
    const previous = (onServer ? null : readExploreRowLedger(ledgerKey)) ?? emptyExploreRowLedger(ledgerKey);
    const result = composeExploreRows({
      feed: items,
      inserts: insertStreams,
      // A placeholder (the public page, or another account's pages) is replaced by the reader's own
      // rows: only the gap after the pinned lead is decided on it, the rest wait like the inserts hold.
      insertsSettled: insertsSettled && !isPlaceholderData,
      ledger: previous,
      isSeen: isSeenInsert,
      trending: trendingTopics,
      // Nothing is decided on rows the reader can't see yet: an `?entry=` card still loading would
      // shift every index under the decided gaps.
      enabled: mixActive && !awaitingEntry,
      closedGaps,
    });
    // Idempotent: composing the same inputs again decides nothing new, so a discarded render that
    // wrote here leaves the next one the same rows.
    if (!onServer) writeExploreRowLedger(result.ledger);
    // Each row's item position: strips are not cards, so the cards keep the positions they had without them.
    let position = 0;
    const positions = result.rows.map(row => (row.kind === 'trending' ? position : position++));
    return { ...result, positions };
  }, [
    mix,
    ledgerKey,
    items,
    insertStreams,
    insertsSettled,
    isPlaceholderData,
    isSeenInsert,
    mixActive,
    awaitingEntry,
    trendingTopics,
    closedGaps,
  ]);

  // Keep the queue one debate page ahead: once a page is composed, fetch more inserts while either
  // stream has fewer unused cards than the next page needs. Bounded per debate page, so a stream that
  // has run dry (or a returner who has seen it all) cannot loop.
  const debatePageCount = data?.pages.length ?? 0;
  const insertTopUps = React.useRef({ page: -1, count: 0 });
  const remainingClaims = composed?.remaining.claims ?? 0;
  const remainingTopics = composed?.remaining.topics ?? 0;
  const {
    isFetching: insertsFetching,
    data: insertsData,
    isError: insertsFailed,
    hasNextPage: insertsHaveMore,
    refetch: refetchInserts,
    fetchNextPage: fetchMoreInserts,
  } = inserts;
  React.useEffect(() => {
    if (!mixActive || debatePageCount === 0 || insertsFetching) return;
    if (insertTopUps.current.page !== debatePageCount) insertTopUps.current = { page: debatePageCount, count: 0 };
    if (insertTopUps.current.count >= MAX_INSERT_FETCHES_PER_DEBATE_PAGE) return;
    if (!insertsData) {
      // The first request failed: ask again once per debate page, so a later page can still mix.
      if (!insertsFailed) return;
      insertTopUps.current.count = MAX_INSERT_FETCHES_PER_DEBATE_PAGE;
      void refetchInserts();
      return;
    }
    const need = exploreInsertsNeededPerPage();
    // A stream that has ended counts as enough: the composer fills its slots from the other one.
    const ended = insertsData.pages.at(-1)?.ended;
    const claimsEnough = remainingClaims >= need || ended?.claims === true;
    const topicsEnough = remainingTopics >= need || ended?.topics === true;
    if (!insertsHaveMore || (claimsEnough && topicsEnough)) return;
    insertTopUps.current.count += 1;
    void fetchMoreInserts();
  }, [
    mixActive,
    debatePageCount,
    insertsFetching,
    insertsData,
    insertsFailed,
    insertsHaveMore,
    refetchInserts,
    fetchMoreInserts,
    remainingClaims,
    remainingTopics,
  ]);

  const timeLabel = EXPLORE_TIME_OPTIONS.find(o => o.value === time)?.label ?? time;
  const sortLabel = EXPLORE_SORT_LABELS[sort];

  // Each drawn debate's position among the drawn debates, which Explore's Save to Geo prompt reads
  // off the cards (GEO-3972). A card an interleaved one stands in for is not drawn and not counted.
  const debateOrdinals = React.useMemo(() => {
    const ordinals = new Map<string, number>();
    for (const item of items) {
      if (!isDebateEntity(item.types)) continue;
      const key = feedEditionKey(item.spaceId, item.entityId);
      if (interleaved?.replaces.has(key)) continue;
      ordinals.set(key, ordinals.size + 1);
    }
    return ordinals;
  }, [items, interleaved?.replaces]);

  // GEO-3973. Read when a card opens full screen, so it is what the reader saw at that moment: the
  // rows on screen (a card an interleaved one stands in for is not), and the cursor after them. A
  // placeholder page's cursor belongs to another feed, so full screen does not page on from it.
  const fullscreenSnapshot = React.useRef<() => ExploreFullscreenQueueSnapshot>(() => EMPTY_QUEUE_SNAPSHOT);
  React.useLayoutEffect(() => {
    fullscreenSnapshot.current = () => {
      const shown = interleaved
        ? items.filter(item => !interleaved.replaces.has(feedEditionKey(item.spaceId, item.entityId)))
        : items;
      // The order the reader sees: the mixed feed's rows when it is composed, else the debates as drawn.
      const entries = (composed ? exploreDebateOrder(composed.rows) : shown.filter(isExploreDebate)).map(item => ({
        debateId: item.entityId,
        spaceId: item.spaceId,
      }));
      const lastPage = data?.pages.at(-1);
      return {
        entries,
        returnHref: `${window.location.pathname}${window.location.search}`,
        feed:
          isPlaceholderData || !data
            ? null
            : {
                // With the mix: its cursor counts debates only, so the next page has to ask for them.
                input: feedQueryInput,
                viewerAddress,
                sendIdentityToken: wantsIdentityToken,
                nextPageParam: hasNextPage ? (lastPage?.nextCursor ?? null) : null,
              },
      };
    };
  });
  const readFullscreenSnapshot = React.useCallback(() => fullscreenSnapshot.current(), []);
  useFullscreenReturnScroll(fullscreenQueue, items);

  const filterTriggerClassName = cx(
    'flex items-center gap-1.5 text-metadata text-grey-04 transition-colors duration-150',
    compactHeader
      ? 'h-8 rounded-full px-2.5 hover:bg-grey-01 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text data-[state=open]:bg-grey-01'
      : 'h-6 rounded border border-grey-02 pr-2 pl-1.5 shadow-button focus-within:border-text'
  );
  const spaceLabel = pickerLabel(
    selectedSpaceIds.length,
    'Any space',
    () => spaceOptions.find(option => option.value === selectedSpaceIds[0])?.label ?? '1 space',
    count => `${count} spaces`
  );
  const topicLabel = pickerLabel(
    selectedTopicIds.length,
    'Any topic',
    () =>
      topicFacets.data?.topics.find(topic => normId(topic.id) === normId(selectedTopicIds[0]))?.name ??
      availableTopicOptions.find(option => normId(option.value) === normId(selectedTopicIds[0]))?.label ??
      '1 topic',
    count => `${count} topics`
  );

  const feed = (
    // Cards read the format from here: under Clips a debate opens in its Moments view (decision A7).
    <ExploreFormatContext.Provider value={view?.format ?? 'all'}>
      <div className={controlled ? EXPLORE_FEED_COLUMN_CLASS : 'mx-auto w-full max-w-[880px]'}>
        {showFilterRow ? (
          <div className="flex flex-wrap items-center gap-3">
            {showSortFilter ? (
              <Menu
                asChild
                open={sortMenuOpen}
                onOpenChange={setSortMenuOpen}
                sideOffset={8}
                className="max-w-60 bg-white"
                trigger={
                  <button type="button" aria-label={`Sort: ${sortLabel}`} className={filterTriggerClassName}>
                    <span>{sortLabel}</span>
                    <span className={cx('inline-flex transition-transform duration-200', sortMenuOpen && 'rotate-180')}>
                      <ChevronDownSmall color="grey-04" />
                    </span>
                  </button>
                }
              >
                {sortOptions.map(option => (
                  <MenuItem
                    key={option}
                    active={option === sort}
                    onClick={() => {
                      setSort(option);
                      setSortMenuOpen(false);
                    }}
                  >
                    {EXPLORE_SORT_LABELS[option]}
                  </MenuItem>
                ))}
                {showMoreFilters ? (
                  <MenuItem
                    className="border-t border-grey-02"
                    onClick={() => {
                      toggleMoreFilters();
                      setSortMenuOpen(false);
                    }}
                  >
                    {moreFiltersOpen ? 'Hide filters' : 'More filters'}
                  </MenuItem>
                ) : null}
              </Menu>
            ) : null}
            {timeRangeApplies ? (
              <Menu
                asChild
                open={timeMenuOpen}
                onOpenChange={setTimeMenuOpen}
                sideOffset={8}
                className="max-w-60 bg-white"
                trigger={
                  <button type="button" aria-label={`Time range: ${timeLabel}`} className={filterTriggerClassName}>
                    <span>{timeLabel}</span>
                    <span className={cx('inline-flex transition-transform duration-200', timeMenuOpen && 'rotate-180')}>
                      <ChevronDownSmall color="grey-04" />
                    </span>
                  </button>
                }
              >
                {EXPLORE_TIME_OPTIONS.map(o => (
                  <MenuItem
                    key={o.value}
                    active={o.value === time}
                    onClick={() => {
                      setTime(o.value);
                      setTimeMenuOpen(false);
                    }}
                  >
                    {o.label}
                  </MenuItem>
                ))}
              </Menu>
            ) : null}
            {typeFilterVisible || spaceFilterVisible || topicFilterVisible ? (
              <div className="ml-auto flex items-center gap-3">
                {spaceFilterVisible ? (
                  <HubMultiFilterMenu
                    label={spaceLabel}
                    options={spaceOptions}
                    values={selectedSpaceIds}
                    onToggle={toggleSpace}
                    onClear={() => setSelectedSpaceIds([])}
                    clearLabel="Any space"
                    showImages={false}
                    searchPlaceholder="Search spaces"
                    searchEmptyLabel="No spaces found"
                  />
                ) : null}
                {typeFilterVisible ? (
                  <ExploreTypeFilterMenu
                    selectedTypeIds={visibleSelectedTypeIds}
                    typeOptions={visibleTypeOptions}
                    typeCounts={typeCounts}
                    countsPending={typeCountsPending}
                    onToggleType={toggleType}
                    onToggleAll={toggleAllTypes}
                  />
                ) : null}
                {topicFilterVisible ? (
                  <HubMultiFilterMenu
                    label={topicLabel}
                    options={availableTopicOptions}
                    values={selectedTopicIds}
                    onToggle={toggleTopic}
                    onClear={() => setSelectedTopicIds([])}
                    clearLabel="Any topic"
                    showImages={false}
                    searchPlaceholder="Search topics"
                    searchEmptyLabel="No topics found"
                    emptyLabel={topicFacetFailed ? 'Couldn’t load topics' : undefined}
                    countsPending={topicCountsPending}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {dividerBeforeFeed && !controlled ? (
          <hr className={cx('border-t border-divider', compactHeader ? 'mt-2' : 'mt-5')} />
        ) : null}
        <div className={feedTopSpacingClassName ?? (showFilterRow ? 'mt-8' : '-mt-1')}>
          {error && items.length === 0 ? (
            <FeedRetry onRetry={() => void refetch()} retrying={isFetching}>
              Could not load the feed.
            </FeedRetry>
          ) : awaitingEntry ||
            (!entryItem && isLoading) ||
            (!entryItem && awaitingIdentityToken) ||
            (isForYou && appliedFollows.ids === null) ? (
            <div className="space-y-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <LoadingSkeleton key={i} />
              ))}
            </div>
          ) : items.length === 0 ? (
            onResetView ? (
              <ExploreFeedEmpty onReset={onResetView} />
            ) : (
              <p className="text-browseMenu text-grey-04">No entities match these filters yet.</p>
            )
          ) : composed ? (
            <ExploreCardColumn look={cardLook}>
              {composed.rows.map((row, index) => {
                // A strip is not a card: it takes no item position.
                const rowIndex = composed.positions[index]!;
                return row.kind === 'trending' ? (
                  <FeedSnapSlot key={`trending-${row.afterIndex}`} snap={null}>
                    <ExploreTrendingTopics topics={row.topics} />
                  </FeedSnapSlot>
                ) : row.kind === 'text' ? (
                  <FeedSnapSlot
                    key={`text-${row.item.entityId}`}
                    snap={snapCards ? feedSnapFor(cardLook, false) : null}
                  >
                    <ExploreFeedCard
                      itemPosition={rowIndex + 1}
                      item={row.item}
                      hideSpaceLink={lockedSpaceId != null}
                      hideJoinButton={lockedSpaceId != null}
                      titleOpensSidePanel={titleOpensSidePanel}
                      claimCardVariant={claimCardVariant}
                      deferUntilNearViewport={rowIndex >= EAGER_CARD_COUNT}
                      look={cardLook}
                    />
                  </FeedSnapSlot>
                ) : (
                  <React.Fragment key={`${row.item.entityId}-${row.item.spaceId}`}>
                    {fullscreenQueue ? <FeedAnchor entityId={row.item.entityId} look={cardLook} /> : null}
                    {interleaved?.replaces.has(feedEditionKey(row.item.spaceId, row.item.entityId)) ? null : (
                      <FeedSnapSlot snap={snapCards ? feedSnapFor(cardLook, isDebateEntity(row.item.types)) : null}>
                        <DebateFeedAutoplay>
                          <ExploreFeedCard
                            itemPosition={rowIndex + 1}
                            item={row.item}
                            mixed={row.mixed}
                            hideSpaceLink={lockedSpaceId != null}
                            hideJoinButton={lockedSpaceId != null}
                            titleOpensSidePanel={titleOpensSidePanel}
                            claimCardVariant={claimCardVariant}
                            deferUntilNearViewport={rowIndex >= EAGER_CARD_COUNT}
                            look={cardLook}
                            debateOrdinal={debateOrdinals.get(feedEditionKey(row.item.spaceId, row.item.entityId))}
                          />
                        </DebateFeedAutoplay>
                      </FeedSnapSlot>
                    )}
                    {interleaved?.cards.has(row.index) ? (
                      <FeedSnapSlot snap={snapCards ? feedSnapForInterleaved(cardLook) : null}>
                        {interleaved.cards.get(row.index)}
                      </FeedSnapSlot>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </ExploreCardColumn>
          ) : (
            <ExploreCardColumn look={cardLook}>
              {items.map((item, index) => (
                <React.Fragment key={`${item.entityId}-${item.spaceId}`}>
                  {/* A feed, so its debates play as they come into view; nowhere else does (GEO-3812).
                  Around the card only, not what is interleaved between them. */}
                  {fullscreenQueue ? <FeedAnchor entityId={item.entityId} look={cardLook} /> : null}
                  {interleaved?.replaces.has(feedEditionKey(item.spaceId, item.entityId)) ? null : (
                    <FeedSnapSlot snap={snapCards ? feedSnapFor(cardLook, isDebateEntity(item.types)) : null}>
                      <DebateFeedAutoplay>
                        <ExploreFeedCard
                          itemPosition={index + 1}
                          item={item}
                          hideSpaceLink={lockedSpaceId != null}
                          hideJoinButton={lockedSpaceId != null}
                          titleOpensSidePanel={titleOpensSidePanel}
                          claimCardVariant={claimCardVariant}
                          deferUntilNearViewport={index >= EAGER_CARD_COUNT}
                          look={cardLook}
                          debateOrdinal={debateOrdinals.get(feedEditionKey(item.spaceId, item.entityId))}
                        />
                      </DebateFeedAutoplay>
                    </FeedSnapSlot>
                  )}
                  {interleaved?.cards.has(index) ? (
                    <FeedSnapSlot snap={snapCards ? feedSnapForInterleaved(cardLook) : null}>
                      {interleaved.cards.get(index)}
                    </FeedSnapSlot>
                  ) : null}
                </React.Fragment>
              ))}
            </ExploreCardColumn>
          )}
          <div ref={sentinelRef} className={cx('h-4 w-full', snapCards && FEED_SNAP_END_CLASS_NAME)} aria-hidden />
          {isFetchNextPageError && !isFetchingNextPage && items.length > 0 ? (
            <FeedRetry className="mt-4" onRetry={() => void fetchNextPage()} retrying={false}>
              Could not load more.
            </FeedRetry>
          ) : null}
          {isFetchingNextPage ? (
            <div className="mt-4 space-y-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <LoadingSkeleton key={i} />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </ExploreFormatContext.Provider>
  );

  // Always the same tree: `fullscreenQueue` reads a flag that settles after mount.
  return (
    <ExploreFullscreenQueueProvider enabled={fullscreenQueue} snapshot={readFullscreenSnapshot}>
      {feed}
    </ExploreFullscreenQueueProvider>
  );
}

/**
 * Where Explore scrolls back to on returning from full screen (GEO-3973): the card itself may still be
 * a placeholder then. In the explore look the column's gap sits either side of a zero-height item, so
 * its margin takes one of them back.
 */
function FeedAnchor({ entityId, look }: { entityId: string; look: ExploreCardLook }) {
  return (
    <span
      className={cx('block h-0 scroll-mt-20', look === 'explore' && '-mb-6 md:-mb-[18px]')}
      data-feed-anchor={normId(entityId)}
    />
  );
}

/**
 * The explore look's cards are framed boxes, so they stand in a column with the prototype's gap
 * between them (24px, 18px on phones). Today's cards are rows divided by their own rules and get no
 * wrapper at all, so nothing about their DOM changes.
 */
function ExploreCardColumn({ look, children }: { look: ExploreCardLook; children: React.ReactNode }) {
  if (look !== 'explore') return <>{children}</>;
  return (
    <div data-explore-card-column="" className="flex flex-col gap-6 md:gap-[18px]">
      {children}
    </div>
  );
}

/**
 * Where a feed card rests when the feed snaps (GEO-3867). Today's look centers every card. The
 * explore look rests a debate by its top, a column gap under the navbar, and never lets a swipe pass
 * it, so the vote row that grows under it moves nothing above; claims and topics rest by their top
 * with the same gap but are stops a fast swipe passes (GEO-3967, Preston's B2 snap decision).
 */
function feedSnapFor(look: ExploreCardLook, isDebate: boolean): string {
  if (look !== 'explore') return FEED_SNAP_ITEM_CLASS_NAME;
  return isDebate ? EXPLORE_DEBATE_SNAP_CLASS_NAME : EXPLORE_INTERLEAVED_SNAP_CLASS_NAME;
}

/**
 * What the feed puts between its cards (past calls). The explore look treats it like a claim or
 * topic: a stop by its top (with the debate's gap) that a fast swipe passes, so a slow scroll can rest
 * on a call a tall debate above would otherwise keep off screen. Today's look keeps it a centered stop.
 */
function feedSnapForInterleaved(look: ExploreCardLook): string {
  return look === 'explore' ? EXPLORE_INTERLEAVED_SNAP_CLASS_NAME : FEED_SNAP_ITEM_CLASS_NAME;
}

/**
 * A card's place in the feed: a snap target (`snap` = its snap classes) where the feed snaps, and no
 * element where it does not or where the item is not a stop.
 */
function FeedSnapSlot({ snap, children }: { snap: string | null; children: React.ReactNode }) {
  return snap ? <div className={snap}>{children}</div> : <>{children}</>;
}
