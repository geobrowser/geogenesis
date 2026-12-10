'use client';

import * as React from 'react';

import { useAtomValue } from 'jotai';

import { useCachedBrowseSidebarData } from '~/core/browse/use-browse-sidebar-cache';
import { DEFAULT_EXPLORE_TYPE_IDS, EXPLORE_ENTITY_TYPES } from '~/core/explore/explore-constants';
import type { ExplorePageSort } from '~/core/explore/explore-feed-params';
import { EXPLORE_FEED_COLUMN_CLASS } from '~/core/explore/explore-layout';
import { MAX_EXPLORE_TOPIC_SELECTIONS } from '~/core/explore/explore-topic-ids';
import { type ExploreFeedView, defaultExploreFeedView, useExploreFeedView } from '~/core/explore/use-explore-feed-view';
import { useAwaitedSmartAccount } from '~/core/hooks/use-awaited-smart-account';
import { useLastSettled } from '~/core/hooks/use-last-settled';
import { usePastCallInterleave } from '~/core/space-calls/recording/explore-past-calls';
import { useFeatureFlag } from '~/core/state/feature-flags';
import { useFollowedTopics } from '~/core/topics/use-followed-topics';
import { normId } from '~/core/utils/norm-id';

import { EntityPageSidebarLayout } from '~/partials/entity-page/entity-page-sidebar-layout';
import { EntityFeed } from '~/partials/feed/entity-feed';

import { ExploreEmailCapturePopup } from './email-capture-popup';
import type { ExploreCardLook } from './explore-card/explore-card-shell';
import { type ExploreCategoryTab, ExploreCategoryTabs } from './explore-category-tabs';
import { EXPLORE_HEAD_SCOPE_CLASS, ExploreFeedHead } from './explore-feed-head';
import { ExploreFeedOptions } from './explore-feed-options';
import { ExploreLiveLobbiesBanner } from './explore-live-lobbies-banner';
import { ExploreTopicsFeed } from './explore-topics-feed';
import { ExploreWelcomeBanner } from './explore-welcome-banner';
import { ExploreWelcomeCard } from './explore-welcome-card';
import { ExploreSaveToGeoPrompt } from './save-to-geo-prompt';
import { feedTopicsAtom, heldTopicsFor } from '~/atoms/onboarding-feed-topics';

const FOR_YOU_SORT_OPTIONS: readonly ExplorePageSort[] = ['for-you', 'best', 'top', 'new'];
/** GEO-3966, decision A6: the top bar's sort menu, in the prototype's reading order. */
const REDESIGN_SORT_OPTIONS: readonly ExplorePageSort[] = ['best', 'new', 'top'];
const REDESIGN_FOR_YOU_SORT_OPTIONS: readonly ExplorePageSort[] = ['for-you', ...REDESIGN_SORT_OPTIONS];

// No space or type menus up front: the feed spans every space the reader may see and holds
// Explore's default types (Debate and Claim — see `DEFAULT_EXPLORE_TYPE_IDS`). "More filters" in the
// sort menu reveals both for readers who want to narrow or widen it.
const EXPLORE_FEED_PROPS = {
  apiEndpoint: '/api/explore/feed',
  preserveSession: true,
  initialTime: 'month',
  showSortFilter: true,
  showMoreFilters: true,
  showTopicFilter: true,
  // Exact topic counts from gaia's ranking table, so the dropdown number agrees with the feed.
  topicFacetEndpoint: '/api/explore/topic-facets',
  hideTopicCountsUnderTop: true,
  maxTopicSelections: MAX_EXPLORE_TOPIC_SELECTIONS,
  typeOptions: EXPLORE_ENTITY_TYPES,
  initialTypeIds: DEFAULT_EXPLORE_TYPE_IDS,
  compactHeader: true,
  dividerBeforeFeed: true,
  titleOpensSidePanel: true,
  claimCardVariant: 'debate-panel-mobile',
  feedTopSpacingClassName: '',
  sendIdentityToken: true,
  cdnFirstPage: true,
  snapCards: true,
} satisfies React.ComponentProps<typeof EntityFeed>;

/**
 * GEO-3140. The For you tab for everyone, set per deployment and off unless set. Without it the tab
 * is still reachable through the `forYouFeed` feature flag, for testing before launch.
 */
const FOR_YOU_ENABLED_FOR_EVERYONE = process.env.NEXT_PUBLIC_FOR_YOU_ENABLED === 'true';

/**
 * GEO-3083. Its own component so the follow query only runs with the flag on, and so the feed
 * remounts, opening on For you, when the flag turns on after hydration.
 */
function ExploreForYouFeed({
  walletAddress,
  interleave,
  entryEntityId,
  mix,
  sortOptions = FOR_YOU_SORT_OPTIONS,
  view,
  onResetView,
  cardLook,
  fullscreenQueue = false,
}: {
  cardLook: ExploreCardLook;
  fullscreenQueue?: boolean;
  walletAddress: string | null;
  entryEntityId: string | null;
  interleave: React.ComponentProps<typeof EntityFeed>['interleave'];
  mix: boolean;
  sortOptions?: readonly ExplorePageSort[];
  view?: React.ComponentProps<typeof EntityFeed>['view'];
  onResetView?: () => void;
}) {
  const { topicIds, isLoading } = useFollowedTopics();
  // Before Privy restores the wallet, the account reads as signed out and the follows as empty.
  // `walletAddress` comes from the httpOnly wallet cookie, so wait for the account rather than serve Best.
  const { smartAccountAddress, awaitingAccount } = useAwaitedSmartAccount(walletAddress !== null);

  // Onboarding picks count as followed while their Interested actions are pending.
  const heldPicks = heldTopicsFor(useAtomValue(feedTopicsAtom), smartAccountAddress);

  const followedTopicIds = React.useMemo(
    () =>
      isLoading || awaitingAccount
        ? null
        : [...new Set([...topicIds, ...heldPicks.map(topic => normId(topic.id))])].sort(),
    [awaitingAccount, isLoading, topicIds, heldPicks]
  );

  return (
    <EntityFeed
      {...EXPLORE_FEED_PROPS}
      initialSort={entryEntityId ? 'best' : 'for-you'}
      entryEntityId={entryEntityId}
      sortOptions={sortOptions}
      followedTopicIds={followedTopicIds}
      pendingTopicFollows={heldPicks.length > 0}
      walletAddress={walletAddress}
      interleave={interleave}
      mix={mix}
      view={view}
      onResetView={onResetView}
      cardLook={cardLook}
      fullscreenQueue={fullscreenQueue}
    />
  );
}

type Props = {
  /**
   * The rail, rendered by the route as a streamed server component (`ExploreSidePanelContainer`
   * inside Suspense) so its data never holds up the page.
   */
  sidePanel: React.ReactNode;
  /** The wallet cookie the request carried, if any. */
  walletAddress?: string | null;
  entryEntityId?: string | null;
  /** The view's query string (`tab`, `sort`, `time`, `format`) the server rendered with. */
  feedSearch?: string;
};

export function ExplorePage({ sidePanel, walletAddress = null, entryEntityId = null, feedSearch = '' }: Props) {
  // GEO-2914. Hidden, not removed: the panel and everything in it is still built and still fed by
  // the route's own queries, so turning the flag on restores it without a deploy — and the tickets
  // still open against its contents have somewhere to land.
  //
  // The layout needs nothing else. `auto-sidebar` widens the container through `has-[aside]:`, so
  // with no `<aside>` rendered the content falls back to the full-width variant on its own rather
  // than holding an empty column open.
  const sidePanelEnabled = useFeatureFlag('exploreSidePanel');
  // GEO-3083. Off, Explore is unchanged: Best, New, Top, opening on Best.
  const forYouFlag = useFeatureFlag('forYouFeed');
  const forYouEnabled = FOR_YOU_ENABLED_FOR_EVERYONE || forYouFlag;
  // GEO-3963. Off, every card is today's; on, Explore draws the redesigned cards.
  const cardLook: ExploreCardLook = useFeatureFlag('exploreRedesign') ? 'explore' : 'default';
  // GEO-3421. Published past calls between the cards; off, nothing is fetched or drawn.
  const pastCalls = usePastCallInterleave(useFeatureFlag('spaceCalls'), { look: cardLook });
  // GEO-3964. Claims and topics between the debates, behind the Explore redesign flag.
  const mix = useFeatureFlag('exploreRedesign');

  if (mix) {
    return (
      <ExploreRedesignPage
        sidePanel={sidePanelEnabled ? sidePanel : null}
        walletAddress={walletAddress}
        entryEntityId={entryEntityId}
        feedSearch={feedSearch}
        forYouEnabled={forYouEnabled}
        interleave={pastCalls}
        cardLook={cardLook}
      />
    );
  }

  return (
    <EntityPageSidebarLayout sidebar={sidePanelEnabled ? sidePanel : null}>
      {/* Fixed-position, so it sits outside the column rather than in the feed's flow — and ahead
          of it in the DOM, because that is where it is on screen. Mounted after the feed it was
          reachable only by tabbing an infinite list to the end, which for a keyboard reader is not
          reachable at all. It renders nothing until it is shown, so it costs the tab order
          nothing the rest of the time. */}
      <ExploreEmailCapturePopup />
      {/* The same corner, for the extension (GEO-3972). Never up together with the card above. */}
      <ExploreSaveToGeoPrompt />
      <main className="min-w-0 pt-2">
        <div className="mx-auto w-full max-w-[880px]">
          <ExploreWelcomeBanner />
          {/* Under the welcome note, which a first-time visitor needs to read before a lobby means
              anything to them; it is dismissed for good, and the lobby banner then leads. */}
          <ExploreLiveLobbiesBanner />
        </div>
        {forYouEnabled ? (
          <ExploreForYouFeed
            key={entryEntityId ?? 'default'}
            walletAddress={walletAddress}
            interleave={pastCalls}
            entryEntityId={entryEntityId}
            mix={mix}
            cardLook={cardLook}
          />
        ) : (
          <EntityFeed
            key={entryEntityId ?? 'default'}
            {...EXPLORE_FEED_PROPS}
            initialSort="best"
            entryEntityId={entryEntityId}
            walletAddress={walletAddress}
            interleave={pastCalls}
            mix={mix}
            cardLook={cardLook}
          />
        )}
      </main>
    </EntityPageSidebarLayout>
  );
}

/**
 * GEO-3966 (`exploreRedesign`). The top bar's Explore: a sticky head with the category tabs (Featured
 * and the featured spaces, decision A5), the sort menu (A6) and the format menu (A7), over one
 * centered 520px column. The view lives in the URL (`useExploreFeedView`), so a shared link or a
 * reload keeps the tab, and a switch costs no server round trip.
 */
function ExploreRedesignPage({
  sidePanel,
  walletAddress,
  entryEntityId,
  feedSearch,
  forYouEnabled,
  interleave,
  cardLook,
}: {
  sidePanel: React.ReactNode;
  walletAddress: string | null;
  entryEntityId: string | null;
  feedSearch: string;
  forYouEnabled: boolean;
  interleave: React.ComponentProps<typeof EntityFeed>['interleave'];
  cardLook: ExploreCardLook;
}) {
  const sortOptions = forYouEnabled ? REDESIGN_FOR_YOU_SORT_OPTIONS : REDESIGN_SORT_OPTIONS;
  // A marketing card (`?entry=`) opens on Best, where it is pinned.
  const fallbackSort: ExplorePageSort = entryEntityId ? 'best' : forYouEnabled ? 'for-you' : 'best';

  const browse = useCachedBrowseSidebarData();
  // A failed Featured lookup arrives with no rows; it is not an answer to check a tab against.
  const loadedFeatured = browse && !browse.featuredError ? browse.featured : null;
  // The sidebar query is keyed on the account, which resolves in steps (none, the wallet, the personal
  // space), each starting empty. Featured is the same for everyone, so the tabs keep the last list
  // through those instead of dropping to Featured alone and refilling.
  const featured = useLastSettled(loadedFeatured, loadedFeatured === null, 'featured');
  const featuredTabIds = React.useMemo(() => featured?.map(row => normId(row.id)) ?? null, [featured]);
  const tabs = React.useMemo<ExploreCategoryTab[]>(
    () => [{ id: null, label: 'Featured' }, ...(featured ?? []).map(row => ({ id: normId(row.id), label: row.name }))],
    [featured]
  );

  const [view, setView] = useExploreFeedView({ initialSearch: feedSearch, fallbackSort, sortOptions, featuredTabIds });
  const changeView = (next: ExploreFeedView) => {
    setView(next);
    // A new view starts at its top, as the prototype's does.
    if (window.scrollY > 0) window.scrollTo({ top: 0 });
  };
  const resetView = () => changeView(defaultExploreFeedView(fallbackSort));

  const topTime = view.time ?? EXPLORE_FEED_PROPS.initialTime;
  const feedView = { sort: view.sort, time: view.time, spaceId: view.tab, format: view.format };

  return (
    <div className={EXPLORE_HEAD_SCOPE_CLASS}>
      <ExploreFeedHead
        tabs={
          <ExploreCategoryTabs
            tabs={tabs}
            pending={featured === null}
            selectedId={view.tab}
            onSelect={tab => changeView({ ...view, tab })}
          />
        }
        options={
          <ExploreFeedOptions
            sort={view.sort}
            sortOptions={sortOptions}
            time={topTime}
            format={view.format}
            onSortChange={sort => changeView({ ...view, sort, time: sort === 'top' ? view.time : null })}
            onTimeChange={time => changeView({ ...view, time })}
            onFormatChange={format => changeView({ ...view, format })}
          />
        }
      />
      <EntityPageSidebarLayout sidebar={sidePanel}>
        <ExploreEmailCapturePopup />
        <ExploreSaveToGeoPrompt />
        {/* A card scrolled into view (a debate's tap to play) lands under the sticky feed head, not
            behind it. A margin on the cards, not `scroll-padding-top` on the page: padding would also
            count the head's own ☰, tabs and icons as hidden behind it, so focusing one (the drawer
            handing focus back to ☰, Shift+Tab up from the feed) would scroll the page half a screen. */}
        <main className="min-w-0 pt-2 outline-none [&_article]:scroll-mt-[var(--app-head-height)]">
          <div className={EXPLORE_FEED_COLUMN_CLASS}>
            {/* GEO-3971. The redesign's welcome card is as wide as the feed's cards; dismissing either
                one dismisses both, as they share a notice id. */}
            <ExploreWelcomeCard />
            <ExploreLiveLobbiesBanner />
          </div>
          {view.format === 'topics' ? (
            <div className={EXPLORE_FEED_COLUMN_CLASS}>
              <ExploreTopicsFeed
                sort={view.sort}
                time={view.sort === 'top' ? topTime : undefined}
                spaceId={view.tab}
                onReset={resetView}
              />
            </div>
          ) : forYouEnabled ? (
            <ExploreForYouFeed
              key={entryEntityId ?? 'default'}
              walletAddress={walletAddress}
              interleave={interleave}
              entryEntityId={entryEntityId}
              mix
              cardLook={cardLook}
              fullscreenQueue
              sortOptions={sortOptions}
              view={feedView}
              onResetView={resetView}
            />
          ) : (
            <EntityFeed
              key={entryEntityId ?? 'default'}
              {...EXPLORE_FEED_PROPS}
              initialSort="best"
              sortOptions={sortOptions}
              entryEntityId={entryEntityId}
              walletAddress={walletAddress}
              interleave={interleave}
              mix
              cardLook={cardLook}
              fullscreenQueue
              view={feedView}
              onResetView={resetView}
            />
          )}
        </main>
      </EntityPageSidebarLayout>
    </div>
  );
}
