'use client';

import * as React from 'react';

import { NavigationMenu } from '~/design-system/icons/navigation-menu';

import { useLeftNavDrawer } from '~/partials/left-nav/left-nav-drawer-context';

/**
 * GEO-3966. Explore's head under `exploreRedesign` (prototype `.feed-head`): the category tabs
 * centered, the sort and filter icons pinned right, and on phones the ☰ that opens the left nav's
 * drawer, since the navbar is not drawn on /explore. Sticky, and the page's `data-app-head`, so
 * `--app-head-height` (AppChrome's `useAppHeadHeight`) follows it; `data-explore-feed-head` sets the
 * page's `scroll-padding-top` to that height (styles.css), so a card scrolled into view lands under it.
 *
 * At `md:` and below it is two rows: ☰, the icons and (on phones) the account cluster in the top 44px
 * row, the icons left of the cluster (`--account-cluster-width`); the tab row full width under it,
 * centered while it fits and scrolling when it doesn't.
 */
export function ExploreFeedHead({ tabs, options }: { tabs: React.ReactNode; options: React.ReactNode }) {
  const drawer = useLeftNavDrawer();

  return (
    <header
      data-app-head
      data-explore-feed-head
      className="pointer-events-none sticky top-0 z-60 flex h-[74px] w-full items-center justify-center bg-white md:h-auto md:flex-col md:px-2.5 md:pt-11 md:pb-1.5"
    >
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
