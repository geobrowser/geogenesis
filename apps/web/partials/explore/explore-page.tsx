'use client';

import * as React from 'react';

import { usePastCallInterleave } from '~/core/space-calls/recording/explore-past-calls';
import { useFeatureFlag } from '~/core/state/feature-flags';

import { EntityPageSidebarLayout } from '~/partials/entity-page/entity-page-sidebar-layout';
import { EntityFeed } from '~/partials/feed/entity-feed';

import { ExploreEmailCapturePopup } from './email-capture-popup';
import type { ExploreCardLook } from './explore-card/explore-card-shell';
import { ExploreLiveLobbiesBanner } from './explore-live-lobbies-banner';
import { EXPLORE_FEED_PROPS, ExploreForYouFeed } from './explore-page-feed';
import { ExploreWelcomeBanner } from './explore-welcome-banner';
import { ExploreRedesignPage } from './lazy-explore-redesign-page';
import { ExploreSaveToGeoPrompt } from './save-to-geo-prompt';

/**
 * GEO-3140. The For you tab for everyone, set per deployment and off unless set. Without it the tab
 * is still reachable through the `forYouFeed` feature flag, for testing before launch.
 */
const FOR_YOU_ENABLED_FOR_EVERYONE = process.env.NEXT_PUBLIC_FOR_YOU_ENABLED === 'true';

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
