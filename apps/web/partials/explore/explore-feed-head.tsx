'use client';

import * as React from 'react';

import { NavigationMenu } from '~/design-system/icons/navigation-menu';

import { useLeftNavDrawer } from '~/partials/left-nav/left-nav-drawer-context';

/**
 * The scope Explore's head sits over: wrap the head and the feed in an element with this class and
 * `--app-head-height` is the head's height everywhere inside it (the cards' `scroll-margin-top`, the
 * debate card's media fit). The head takes its height from the same variable, so the two cannot
 * disagree. One 74px row on desktop; at `md:` and below two rows, the 44px top row and the 44px tab row
 * (`h-11` tabs that scroll sideways and never wrap) plus 6px under it, in rem because those rows are
 * rem, so a larger browser font size grows the head and the variable together.
 *
 * `display: contents` adds no box, so the sticky head keeps its containing block. Anything portaled to
 * `<body>` (the entity side panel, menus) is outside the scope and keeps `:root`'s 44px.
 */
export const EXPLORE_HEAD_SCOPE_CLASS = 'contents [--app-head-height:74px] md:[--app-head-height:5.875rem]';

/**
 * GEO-3966. Explore's head under `exploreRedesign` (prototype `.feed-head`): the category tabs
 * centered, the sort and filter icons pinned right, and on phones the ☰ that opens the left nav's
 * drawer, since the navbar is not drawn on /explore. Sticky, and as tall as `--app-head-height`,
 * which `EXPLORE_HEAD_SCOPE_CLASS` declares around it and the feed; the feed's cards take that as their
 * `scroll-margin-top` (explore-page.tsx), so a card scrolled into view lands under it.
 *
 * At `md:` and below it is two rows: ☰, the icons and (on phones) the account cluster in the top 44px
 * row, the icons left of the cluster (`--account-cluster-width`); the tab row full width under it,
 * centered while it fits and scrolling when it doesn't.
 */
export function ExploreFeedHead({ tabs, options }: { tabs: React.ReactNode; options: React.ReactNode }) {
  const drawer = useLeftNavDrawer();

  return (
    <header className="pointer-events-none sticky top-0 z-60 flex h-[var(--app-head-height)] w-full items-center justify-center bg-white md:flex-col md:px-2.5 md:pt-11 md:pb-1.5">
      <div className="pointer-events-auto absolute left-3 z-1 flex items-center mobile:left-1 md:top-0 md:h-11">
        {drawer ? (
          <button
            ref={drawer.triggerRef}
            type="button"
            aria-label="Open browse menu"
            aria-haspopup="dialog"
            aria-expanded={drawer.open}
            aria-controls="mobile-browse-drawer"
            onClick={() => drawer.setOpen(true)}
            className="hidden size-11 items-center justify-center rounded-lg text-grey-04 transition-colors hover:bg-grey-01 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text active:bg-divider mobile:flex"
          >
            <NavigationMenu />
          </button>
        ) : null}
        <h1 className="sr-only">Explorer</h1>
      </div>
      {tabs}
      <div className="absolute top-1/2 right-[19px] z-1 -translate-y-1/2 mobile:right-[calc(var(--account-cluster-width,0px)+4px)] md:top-0 md:flex md:h-11 md:translate-y-0 md:items-center lg:min-[640px]:right-3">
        {options}
      </div>
    </header>
  );
}
