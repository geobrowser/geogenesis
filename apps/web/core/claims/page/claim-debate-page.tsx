'use client';

import * as React from 'react';

import cx from 'classnames';
import { useSearchParams } from 'next/navigation';
import { preload } from 'react-dom';

import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { DEBATE_FEED_PARAM } from '~/core/debates/browse/debate-feed-url';
import { DEBATE_TIME_PARAM, parseDebateTimeParam } from '~/core/debates/debate-timecode';
import { useDebate } from '~/core/debates/hooks';
import { speakerStillContentUrl } from '~/core/debates/speaker-still';
import { ID } from '~/core/id';
import { RecentDebatesGallery } from '~/core/templates/primitives/recent-debates-gallery';

import { HideExploreArguments } from '~/partials/explore/explore-card/explore-arguments';
import { ExploreFeedCard } from '~/partials/explore/explore-feed-card';
import {
  ExploreFullscreenQueueProvider,
  type ExploreFullscreenQueueSnapshot,
} from '~/partials/explore/explore-fullscreen-queue';

import { ClaimArgumentPanel } from './claim-argument-panel';
import { RETURN_NONCE_PARAM, tagReturnEntry } from './claim-page-return';
import { ClaimPageSections } from './claim-page-sections';
import { CLAIM_PAGE_COLUMNS_CLASS, ClaimPageShell, LeftSkeleton } from './claim-page-shell';
import { arrivalStartAt, useClaimDebatePageData } from './use-claim-debate-page-data';
import { useRelatedDebates } from './use-related-debates';

/** The columns' width, for what sits below them: Related debates and the sections under it. */
const BELOW_DEBATE_COLUMN_CLASS = cx(
  'mx-auto w-[calc(100%-2*var(--gutter))] max-w-[1124px] [--gutter:clamp(18px,3.35cqw,40px)]',
  '@max-[840px]/claimpage:max-w-[520px] @max-[840px]/claimpage:[--gutter:16px]',
  '@max-[380px]/claimpage:[--gutter:9px]'
);

/** The URL without the one-shot arrival params, or null when it carries none. */
export function strippedArrivalHref(href: string): string | null {
  const url = new URL(href);
  if (!url.searchParams.has(DEBATE_TIME_PARAM) && !url.searchParams.has(RETURN_NONCE_PARAM)) return null;
  url.searchParams.delete(DEBATE_TIME_PARAM);
  url.searchParams.delete(RETURN_NONCE_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The redesigned claim page (GEO-3974), behind `exploreRedesign`: a debate on this claim on the left
 * — the `?debate=` one, else the best-ranked, else the claim's own card — and the Supporting /
 * Opposing claims panel on the right. One column on phones, the panel under the debate.
 *
 * `t=` and `rt=` are read once on arrival and stripped: `t` opens the debate at that second and
 * plays it (the Explore card it came from was playing), `rt` tags this entry so "← Explore" can go
 * back to the feed (see `claim-page-return.ts`).
 */
export function ClaimDebatePage({ claimId, spaceId }: { claimId: string; spaceId: string }) {
  const searchParams = useSearchParams();
  const requestedDebateId = searchParams?.get(DEBATE_FEED_PARAM) || null;
  const [arrival] = React.useState(() => ({
    startAtSec: parseDebateTimeParam(searchParams?.get(DEBATE_TIME_PARAM)),
    nonce: searchParams?.get(RETURN_NONCE_PARAM) ?? null,
  }));

  React.useLayoutEffect(() => {
    tagReturnEntry(arrival.nonce, strippedArrivalHref(window.location.href));
  }, [arrival.nonce]);

  // A linked debate's read and stills start with the page; the lead's stills wait on it for their order.
  useDebate(requestedDebateId ?? '', requestedDebateId !== null);
  if (requestedDebateId) {
    for (const slot of [1, 2] as const) {
      preload(speakerStillContentUrl(requestedDebateId, slot), { as: 'image', fetchPriority: 'high' });
    }
  }
  const data = useClaimDebatePageData({ claimId, spaceId, requestedDebateId });
  const claimName = data.title ?? '';
  const topicIds = React.useMemo(
    () =>
      (data.entity?.relations ?? [])
        .filter(relation => relation.isDeleted !== true && ID.equals(relation.type.id, TOPICS_PROPERTY_ID))
        .map(relation => relation.toEntity.id),
    [data.entity?.relations]
  );
  // Only once the left side is settled, so the debate it leads with is never a card too.
  const { debates: relatedDebates, settled: relatedSettled } = useRelatedDebates({
    spaceId,
    topicIds,
    topicsReady: !data.isEntityLoading,
    sameClaimRows: data.debateRows,
    sameClaimSettled: data.left !== null,
    leadDebateId: data.leftDebateId,
  });
  const showRelated = relatedDebates.length > 0;

  // Full screen on the lead debate is the viewer Explore opens (GEO-3973), as the prototype's debate
  // page opens its own: it steps on through Related debates and closes back to this page. Read at the
  // click, so it has whatever Related debates have loaded by then.
  const leadItem = data.left?.kind === 'debate' ? data.left.item : null;
  const fullscreenSnapshot = React.useCallback(
    (): ExploreFullscreenQueueSnapshot => ({
      entries: [
        ...(leadItem ? [{ debateId: leadItem.entityId, spaceId: leadItem.spaceId }] : []),
        // Close on a Related debate lands on its page: this claim's leading it, or its own claim's.
        ...relatedDebates.map(debate => ({ debateId: debate.id, spaceId: debate.spaceId, closeHref: debate.href })),
      ],
      feed: null,
      returnHref: `${window.location.pathname}${window.location.search}`,
    }),
    [leadItem, relatedDebates]
  );
  const startAtSec = arrivalStartAt(data.left, requestedDebateId, arrival.startAtSec);

  // The panel lists every argument, so the cards here leave out "See more" (GEO-3975).
  return (
    <HideExploreArguments>
      <ClaimPageShell label={claimName || 'Claim'}>
        <div className={CLAIM_PAGE_COLUMNS_CLASS}>
          {/* The debate's media fills the card, as the prototype's stage does: the feed's height cap
              would pillarbox it in a short window, where this page scrolls instead. The skeleton's
              media box fills it the same way. */}
          <div className="min-w-0 [&_:is([data-debate-card-media],[data-claim-lead-skeleton-media])]:w-full">
            {data.left ? (
              <ExploreFullscreenQueueProvider enabled source="claim" snapshot={fullscreenSnapshot}>
                <ExploreFeedCard
                  item={data.left.item}
                  listId="claim_page"
                  itemPosition={1}
                  look="explore"
                  titleAs="h1"
                  titleLinked={false}
                  hideJoinButton
                  debateStartAtSec={startAtSec}
                  debatePlayOnMount={startAtSec !== null}
                  debateLead
                />
              </ExploreFullscreenQueueProvider>
            ) : data.isLeftMissing ? (
              <h1 className="m-0 text-[22px] leading-[1.25] font-semibold tracking-[-0.5px] text-[#151515]">
                {claimName}
              </h1>
            ) : (
              <LeftSkeleton claimName={claimName} />
            )}
          </div>
          <ClaimArgumentPanel claimId={claimId} claimName={claimName} spaceId={spaceId} />
        </div>

        {/* The page's bottom padding is on this box, which starts right under the columns and only
          grows: Related debates and the sections arrive inside it, and none of them carries the
          padding, so nothing on screen is pushed down when a later one lands (an empty sections
          box with the padding was, at 1440x900). */}
        <div className="pb-[clamp(48px,7cqw,100px)] @max-[840px]/claimpage:pb-10">
          {showRelated ? (
            // The Topic page's Recent debates carousel (GEO-3974), in the columns' width.
            <RecentDebatesGallery
              debates={relatedDebates}
              title="Related debates"
              id="related-debates"
              cardAnalyticsLabel="Claim page related debate"
              className={cx(BELOW_DEBATE_COLUMN_CLASS, 'pt-8 @max-[840px]/claimpage:pt-6')}
            />
          ) : null}

          {/* Topics, Sources, More claims in this topic (GEO-3993), loaded as the reader scrolls near.
            Drawn once Related debates has settled (or the page has no lead debate, so it has none),
            so they are never pushed down by it. */}
          <ClaimPageSections
            claimId={claimId}
            spaceId={spaceId}
            aboveSettled={relatedSettled || data.isLeftMissing}
            className={BELOW_DEBATE_COLUMN_CLASS}
          />
        </div>
      </ClaimPageShell>
    </HideExploreArguments>
  );
}
