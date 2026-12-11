'use client';

import * as React from 'react';

import { useCachedBrowseSidebarData } from '~/core/browse/use-browse-sidebar-cache';
import type { ExplorePageSort } from '~/core/explore/explore-feed-params';
import { EXPLORE_FEED_COLUMN_CLASS } from '~/core/explore/explore-layout';
import { type ExploreFeedView, defaultExploreFeedView, useExploreFeedView } from '~/core/explore/use-explore-feed-view';
import { useAppHydrated } from '~/core/hooks/use-app-hydrated';
import { useLastSettled } from '~/core/hooks/use-last-settled';
import { normId } from '~/core/utils/norm-id';

import { EntityPageSidebarLayout } from '~/partials/entity-page/entity-page-sidebar-layout';
import { EntityFeed } from '~/partials/feed/entity-feed';

import { ExploreEmailCapturePopup } from './email-capture-popup';
import type { ExploreCardLook } from './explore-card/explore-card-shell';
import { type ExploreCategoryTab, ExploreCategoryTabs } from './explore-category-tabs';
import { EXPLORE_HEAD_SCOPE_CLASS, ExploreFeedHead } from './explore-feed-head';
import { ExploreFeedOptions } from './explore-feed-options';
import { ExploreLiveLobbiesBanner } from './explore-live-lobbies-banner';
import { EXPLORE_FEED_PROPS, ExploreForYouFeed } from './explore-page-feed';
import { ExploreTopicsFeed } from './explore-topics-feed';
import { ExploreWelcomeCard } from './explore-welcome-card';
import { ExploreSaveToGeoPrompt } from './save-to-geo-prompt';

/** GEO-3966, decision A6: the top bar's sort menu, in the prototype's reading order. */
const REDESIGN_SORT_OPTIONS: readonly ExplorePageSort[] = ['best', 'new', 'top'];
const REDESIGN_FOR_YOU_SORT_OPTIONS: readonly ExplorePageSort[] = ['for-you', ...REDESIGN_SORT_OPTIONS];

/**
 * The redesigned Explore (GEO-3966): a sticky head with category tabs, sort and format over one 520px
 * column. The view lives in the URL, so a shared link or reload keeps the tab.
 */
export function ExploreRedesignPage({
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
  // A returning reader's tabs from their last visit until the list loads. Only drawn: a `?tab=` is
  // checked against the loaded list alone. Read after hydration, since the server can't see storage.
  const appHydrated = useAppHydrated();
  const storedTabs = React.useMemo(() => (appHydrated ? readStoredFeaturedTabs() : null), [appHydrated]);
  React.useEffect(() => {
    if (featured) writeStoredFeaturedTabs(featured.map(row => ({ id: normId(row.id), label: row.name })));
  }, [featured]);
  const featuredTabIds = React.useMemo(() => featured?.map(row => normId(row.id)) ?? null, [featured]);
  const tabs = React.useMemo<ExploreCategoryTab[]>(
    () => [
      { id: null, label: 'Featured' },
      ...(featured ? featured.map(row => ({ id: normId(row.id), label: row.name })) : (storedTabs ?? [])),
    ],
    [featured, storedTabs]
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
    <div data-explore-redesign-page="" className={`${EXPLORE_HEAD_SCOPE_CLASS} font-redesign`}>
      <ExploreFeedHead
        tabs={
          <ExploreCategoryTabs
            tabs={tabs}
            pending={featured === null && storedTabs === null}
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

const FEATURED_TABS_KEY = 'geo:explore-featured-tabs';

function readStoredFeaturedTabs(): ExploreCategoryTab[] | null {
  try {
    const raw = window.localStorage.getItem(FEATURED_TABS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return null;
    const tabs = parsed.filter(
      (tab): tab is { id: string; label: string } => typeof tab?.id === 'string' && typeof tab?.label === 'string'
    );
    return tabs.length > 0 ? tabs : null;
  } catch {
    return null;
  }
}

function writeStoredFeaturedTabs(tabs: { id: string; label: string }[]) {
  try {
    window.localStorage.setItem(FEATURED_TABS_KEY, JSON.stringify(tabs));
  } catch {
    /* Storage refused: the next visit waits for the list, as a first one does. */
  }
}
