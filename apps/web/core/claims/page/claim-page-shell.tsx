'use client';

import * as React from 'react';

import cx from 'classnames';
import { useSetAtom } from 'jotai';
import { useRouter } from 'next/navigation';

import { EXPLORE_TITLE_CLASS_NAME as EXPLORE_DEBATE_CLAIM_CLASS_NAME } from '~/core/debates/browse/debate-claim-footer';

import { NavigationMenu } from '~/design-system/icons/navigation-menu';

import { EXPLORE_CARD_TITLE_CLASS_NAME } from '~/partials/explore/explore-card-title';
import { EXPLORE_CARD_SHELL_CLASS } from '~/partials/explore/explore-card/explore-card-shell';
import {
  EXPLORE_DEBATE_BELOW_CLAIM_CLASS,
  EXPLORE_DEBATE_CARD_STYLE,
  EXPLORE_DEBATE_MEDIA_BOX_CLASS,
} from '~/partials/explore/explore-card/explore-debate-card-size';
import { useLeftNavDrawer } from '~/partials/left-nav/left-nav-drawer-context';

import { goBackToExplorer } from './claim-page-return';
import { claimPageOwnsHeadAtom } from '~/atoms';

/**
 * The claim page's panel, its edge and its "← Explore" row: the page draws its columns inside it, and
 * so does the placeholder shown while the page's code loads, so nothing moves when the page arrives.
 */
export function ClaimPageShell({ label, children }: { label: string; children: React.ReactNode }) {
  const router = useRouter();
  const drawer = useLeftNavDrawer();

  // The page's "← Explore" head replaces the app's navbar, as the prototype's detail view has one
  // head and no space breadcrumb. A layout effect, so the navbar is never painted above it.
  const setOwnsHead = useSetAtom(claimPageOwnsHeadAtom);
  React.useLayoutEffect(() => {
    setOwnsHead(true);
    return () => setOwnsHead(false);
  }, [setOwnsHead]);

  return (
    <section
      aria-label={label}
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
        {/* Phones: the navbar is not drawn on this page, so its ☰ opens the drawer here, as Explore's
            head does: the way to search, the spaces and Log in. */}
        {drawer ? (
          <button
            ref={drawer.triggerRef}
            type="button"
            aria-label="Open browse menu"
            aria-haspopup="dialog"
            aria-expanded={drawer.open}
            aria-controls="mobile-browse-drawer"
            onClick={() => drawer.setOpen(true)}
            className="mr-1 -ml-1.5 hidden size-11 items-center justify-center rounded-lg text-grey-04 transition-colors hover:bg-grey-01 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text active:bg-divider mobile:flex"
          >
            <NavigationMenu />
          </button>
        ) : null}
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
      {children}
    </section>
  );
}

/** The two columns under the back row: the lead debate and the arguments panel (one column on phones). */
export const CLAIM_PAGE_COLUMNS_CLASS = cx(
  'relative mx-auto mt-[var(--gutter)] grid w-[calc(100%-2*var(--gutter))] max-w-[1124px] grid-cols-2 gap-[calc(2*var(--gutter))] border-b border-[#ececec] pb-[var(--gutter)] [--gutter:clamp(18px,3.35cqw,40px)]',
  "before:absolute before:top-0 before:bottom-[var(--gutter)] before:left-1/2 before:w-px before:bg-[#ececec] before:content-['']",
  '@max-[840px]/claimpage:max-w-[520px] @max-[840px]/claimpage:grid-cols-1 @max-[840px]/claimpage:gap-[22px] @max-[840px]/claimpage:[--claim-back-height:46px] @max-[840px]/claimpage:[--gutter:16px] @max-[840px]/claimpage:before:hidden',
  '@max-[380px]/claimpage:[--gutter:9px]'
);

/** What the page draws while its code loads (`next/dynamic`): the shell and the lead card's skeleton. */
export function ClaimPageLoading() {
  return (
    <ClaimPageShell label="Claim">
      <div className={CLAIM_PAGE_COLUMNS_CLASS}>
        <div className="min-w-0 [&_[data-claim-lead-skeleton-media]]:w-full">
          <LeftSkeleton claimName="" />
        </div>
        <div aria-busy="true" />
      </div>
    </ClaimPageShell>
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
