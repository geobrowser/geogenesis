'use client';

import * as React from 'react';

import cx from 'classnames';

import { NavigationMenu } from '~/design-system/icons/navigation-menu';

import { useLeftNavDrawer } from '~/partials/left-nav/left-nav-drawer-context';

/**
 * The scope Explore's head sits over: wrap the head and the feed in an element with this class and
 * `--app-head-height` is how much of the top of the window covers the feed everywhere inside it (the
 * cards' `scroll-margin-top`, the debate card's media fit). On desktop the head scrolls away with the
 * feed, as the prototype's does, so that is only the panel's top gutter (`--app-frame-top`, 16px). At
 * `md:` and below the head is one sticky 60px row (3.75rem, so a larger browser font size grows the
 * head and the variable together) under the gutter.
 *
 * `display: contents` adds no box, so the sticky head keeps its containing block. Anything portaled to
 * `<body>` (the entity side panel, menus) is outside the scope and keeps `:root`'s 44px.
 */
export const EXPLORE_HEAD_SCOPE_CLASS =
  'contents [--app-head-height:var(--app-frame-top,0px)] md:[--app-head-height:calc(3.75rem+var(--app-frame-top,0px))]';

/**
 * GEO-3966. Explore's head under `exploreRedesign` (prototype `.feed-head` and `.feed-options-anchor`).
 *
 * Desktop: a 74px row with the category tabs centered, which scrolls away with the feed; the sort and
 * filter icons are not in it but in a zero-height sticky anchor before it, so they stay pinned at the
 * panel's top right while the tabs go.
 *
 * At `md:` and below: one sticky 60px row, ☰ (phones, where the navbar is not drawn on /explore and the
 * drawer is the way to the nav), the tabs scrolling sideways, then sort and filter, left of the account
 * cluster when a signed-in reader has one there. No Log in: signed out, sign-in is in the drawer.
 * With no drawer (the debates app's tab bar) there is no ☰, and the tabs start at the edge.
 */
export function ExploreFeedHead({ tabs, options }: { tabs: React.ReactNode; options: React.ReactNode }) {
  const drawer = useLeftNavDrawer();

  // `md:` rules are emitted after `mobile:` ones, so on a phone an `md:` utility beats a `mobile:` one
  // for the same property. Nothing here sets one property under both: the options box centers itself in
  // the 60px row at every `md:` size (44px icons on phones and touch, 36px otherwise), and the head's
  // 94px right padding is scoped to 640px and up, so on a phone the signed-in cluster's width counts.
  return (
    <>
      <div
        data-explore-feed-options
        className="pointer-events-none sticky top-[var(--app-frame-top,0px)] z-[61] h-0 w-full"
      >
        <div className="absolute top-[19px] right-[19px] flex mobile:right-[calc(var(--account-cluster-width,0px)+4px)] md:top-0 md:h-15 md:items-center lg:min-[640px]:right-3">
          {options}
        </div>
      </div>
      <header
        className={cx(
          'pointer-events-none relative flex h-[74px] w-full items-center justify-center bg-white mobile:pr-[calc(var(--account-cluster-width,0px)+94px)] md:sticky md:top-[var(--app-frame-top,0px)] md:z-60 md:h-15 md:min-[640px]:pr-[94px]',
          drawer ? 'mobile:pl-[50px]' : 'mobile:pl-2'
        )}
      >
        <div className="pointer-events-auto absolute left-3 z-1 flex items-center mobile:left-1">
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
          <h1 className="sr-only">Explore</h1>
        </div>
        {tabs}
      </header>
    </>
  );
}
