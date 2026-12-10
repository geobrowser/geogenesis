'use client';

import * as React from 'react';

import cx from 'classnames';
import { useSetAtom } from 'jotai';
import { useRouter, useSearchParams } from 'next/navigation';

import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { EXPLORE_TITLE_CLASS_NAME as EXPLORE_DEBATE_CLAIM_CLASS_NAME } from '~/core/debates/browse/debate-claim-footer';
import { DEBATE_FEED_PARAM } from '~/core/debates/browse/debate-feed-url';
import { DEBATE_TIME_PARAM, parseDebateTimeParam } from '~/core/debates/debate-timecode';
import { ID } from '~/core/id';
import { RecentDebatesGallery } from '~/core/templates/primitives/recent-debates-gallery';

import { EXPLORE_CARD_TITLE_CLASS_NAME } from '~/partials/explore/explore-card-title';
import { HideExploreArguments } from '~/partials/explore/explore-card/explore-arguments';
import { EXPLORE_CARD_SHELL_CLASS } from '~/partials/explore/explore-card/explore-card-shell';
import {
  EXPLORE_DEBATE_BELOW_CLAIM_CLASS,
  EXPLORE_DEBATE_CARD_STYLE,
  EXPLORE_DEBATE_MEDIA_BOX_CLASS,
} from '~/partials/explore/explore-card/explore-debate-card-size';
import { ExploreFeedCard } from '~/partials/explore/explore-feed-card';
import {
  ExploreFullscreenQueueProvider,
  type ExploreFullscreenQueueSnapshot,
} from '~/partials/explore/explore-fullscreen-queue';

import { ClaimArgumentPanel } from './claim-argument-panel';
import { RETURN_NONCE_PARAM, goBackToExplorer, tagReturnEntry } from './claim-page-return';
import { ClaimPageSections } from './claim-page-sections';
import { arrivalStartAt, useClaimDebatePageData } from './use-claim-debate-page-data';
import { useRelatedDebates } from './use-related-debates';
import { claimPageOwnsHeadAtom } from '~/atoms';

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
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedDebateId = searchParams?.get(DEBATE_FEED_PARAM) || null;
  const [arrival] = React.useState(() => ({
    startAtSec: parseDebateTimeParam(searchParams?.get(DEBATE_TIME_PARAM)),
    nonce: searchParams?.get(RETURN_NONCE_PARAM) ?? null,
  }));

  React.useLayoutEffect(() => {
    tagReturnEntry(arrival.nonce, strippedArrivalHref(window.location.href));
  }, [arrival.nonce]);

  // The page's "← Explore" head replaces the app's navbar, as the prototype's detail view has one
  // head and no space breadcrumb. A layout effect, so the navbar is never painted above it.
  const setOwnsHead = useSetAtom(claimPageOwnsHeadAtom);
  React.useLayoutEffect(() => {
    setOwnsHead(true);
    return () => setOwnsHead(false);
  }, [setOwnsHead]);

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
        ...relatedDebates.map(debate => ({ debateId: debate.id, spaceId: debate.spaceId })),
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
      <section
        aria-label={claimName || 'Claim'}
        data-claim-page=""
        // No navbar above this page (see `claimPageOwnsHeadAtom`), so the app head is 0 tall here. The
        // phone back row's 46px is set on the header and the columns below, as the prototype does: this
        // section is the container, and a container query can't restyle the container itself.
        className={cx(
          // No w-full: the panel's side gutters are margins, so its width is what they leave.
          '@container/claimpage [--app-head-height:0px] [--claim-back-height:54px]',
          // The prototype's white panel (guest.css `main`), which Explore and this page share: 16px of
          // the nav's gray above and to the right (4px all round on phones), 20px top corners.
          'mt-[var(--claim-frame-top)] mr-[var(--claim-frame-right)] ml-[var(--claim-frame-left)] min-h-[calc(100dvh-var(--claim-frame-top))] bg-white',
          '[--claim-frame-left:0px] [--claim-frame-radius:20px] [--claim-frame-right:16px] [--claim-frame-top:16px]',
          'max-[700px]:[--claim-frame-left:4px] max-[700px]:[--claim-frame-radius:17px] max-[700px]:[--claim-frame-right:4px] max-[700px]:[--claim-frame-top:4px]',
          // When the app frame draws that panel around the page column (`AppFrameMat`, GEO-3965), the
          // column already sits inside the gutters: this page adds none and draws no mat of its own,
          // and its header sticks at the frame's top.
          '[:root:has([data-app-frame])_&]:m-0 [:root:has([data-app-frame])_&]:[--claim-frame-top:var(--app-frame-top,16px)]'
        )}
      >
        <ClaimPageFrame />
        <header
          data-claim-back-header=""
          // Sticks at the panel's top edge, under the app's head: none on this page (the var is 0).
          className="sticky top-[calc(var(--app-head-height,44px)+var(--claim-frame-top,0px))] z-[5] flex h-[var(--claim-back-height)] items-center border-b border-[#ececec] bg-white px-6 @max-[840px]/claimpage:px-4 @max-[840px]/claimpage:[--claim-back-height:46px]"
        >
          <button
            type="button"
            onClick={() => goBackToExplorer(router)}
            aria-label="Back to Explore"
            data-geo-analytics-label="Back to Explore"
            data-geo-analytics-intent="back_to_explore"
            className="group/back inline-flex min-h-11 items-center gap-1 text-[16px] font-[450] tracking-[-0.35px] text-[#565656] hover:text-[#151515]"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              className="size-[19px] transition-transform duration-[160ms] group-hover/back:-translate-x-0.5 motion-reduce:transition-none"
            >
              <path
                d="m12 4-6 6 6 6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Explore
          </button>
        </header>

        <div
          className={cx(
            'relative mx-auto mt-[var(--gutter)] grid w-[calc(100%-2*var(--gutter))] max-w-[1124px] grid-cols-2 gap-[calc(2*var(--gutter))] border-b border-[#ececec] pb-[var(--gutter)] [--gutter:clamp(18px,3.35cqw,40px)]',
            "before:absolute before:top-0 before:bottom-[var(--gutter)] before:left-1/2 before:w-px before:bg-[#ececec] before:content-['']",
            '@max-[840px]/claimpage:max-w-[520px] @max-[840px]/claimpage:grid-cols-1 @max-[840px]/claimpage:gap-[22px] @max-[840px]/claimpage:[--claim-back-height:46px] @max-[840px]/claimpage:[--gutter:16px] @max-[840px]/claimpage:before:hidden',
            '@max-[380px]/claimpage:[--gutter:9px]'
          )}
        >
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
      </section>
    </HideExploreArguments>
  );
}

/**
 * The panel's edge. The page scrolls the window, not a fixed panel as the prototype's `main` does,
 * so the edge is drawn by an overlay that sticks at the panel's top: a transparent box with the
 * panel's border and top corners whose spread shadow paints the gutters around it in the nav's
 * gray, clipped to the gutters so it never covers the nav. Content scrolls under the top gutter as
 * it would under the prototype's panel edge. It takes no pointer events. `AppFrameMat` (GEO-3965)
 * draws the same edge for the whole column; under it this one is hidden.
 */
function ClaimPageFrame() {
  return (
    <div
      aria-hidden="true"
      data-claim-page-frame=""
      className="pointer-events-none sticky top-[var(--claim-frame-top)] z-[62] h-0 [:root:has([data-app-frame])_&]:hidden"
    >
      <div
        className={cx(
          'absolute inset-x-0 top-0 h-[100dvh] rounded-t-[var(--claim-frame-radius)] border border-b-0 border-[#ececec] shadow-[0_0_0_100vmax_#f9f9f9]',
          '[clip-path:inset(calc(-1*var(--claim-frame-top))_calc(-1*var(--claim-frame-right))_0_calc(-1*var(--claim-frame-left)))]'
        )}
      />
    </div>
  );
}

/**
 * Holds the lead debate card's place until the page knows which debate leads. It is the card's own
 * box, as Explore's placeholder for a debate card is (`ExploreFeedCardPlaceholder`): the shell, the
 * media at the card's aspect and width, the claim in the card's claim type, the vote row. On phones
 * the Supporting / Opposing panel sits under this, so a skeleton of any other height moved the panel
 * when the card replaced it (67px on a 390x844 phone). The card's heading is the page's own claim, so
 * the skeleton sets it out the same way, and holds one line until the claim has loaded.
 */
export function LeftSkeleton({ claimName }: { claimName: string }) {
  return (
    <div
      aria-busy="true"
      data-claim-lead-skeleton=""
      className={cx(EXPLORE_CARD_SHELL_CLASS, 'max-w-full')}
      style={EXPLORE_DEBATE_CARD_STYLE}
    >
      <div
        data-claim-lead-skeleton-media=""
        className={cx(EXPLORE_DEBATE_MEDIA_BOX_CLASS, 'animate-pulse rounded-[20px] bg-grey-02')}
      />
      <div className={cx('mt-[var(--card-pad,20px)]', EXPLORE_DEBATE_CLAIM_CLASS_NAME)}>
        {claimName ? (
          <h1 className={EXPLORE_CARD_TITLE_CLASS_NAME}>{claimName}</h1>
        ) : (
          <h2 aria-hidden className={cx(EXPLORE_CARD_TITLE_CLASS_NAME, 'relative')}>
            <span className="invisible">{'\u00a0'}</span>
            <span className="absolute inset-y-0.5 left-0 w-3/4 animate-pulse rounded bg-grey-02" />
          </h2>
        )}
      </div>
      <div className={cx(EXPLORE_DEBATE_BELOW_CLAIM_CLASS, 'animate-pulse rounded-[32px] bg-grey-02')} />
    </div>
  );
}
