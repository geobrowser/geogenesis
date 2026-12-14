'use client';

import * as React from 'react';

import cx from 'classnames';
import { useAtomValue } from 'jotai';
import { usePathname } from 'next/navigation';

import { useGraphExplorerActive } from '~/core/graph-explorer/use-graph-explorer-active';
import { useHydrated } from '~/core/hooks/use-hydrated';

import { EntityStickyHeaderHost } from '~/partials/entity-page/entity-sticky-header-host';
import { EXPLORE_REDESIGN_SWAP_PENDING_CLASS, appShellGutterClass } from '~/partials/left-nav/app-frame';
import { Main } from '~/partials/main';
import { Navbar } from '~/partials/navbar/navbar';

import { DebatesAccount } from './debates-account';
import { DebatesPanel } from './debates-panel';
import { DebatesPhoneHead } from './debates-phone-head';
import { DebatesTabBar } from './debates-tab-bar';
import { claimPageOwnsHeadAtom, rankingFullscreenActiveAtom } from '~/atoms';

const noop = () => {};

/**
 * The debates app's chrome with `exploreRedesign` on, in place of `AppChrome`'s: the browser app's
 * side panel from 900px and its tab bar below, and a plain white page beside them with no frame.
 * There is no drawer, so it provides no `LeftNavDrawerContext` and the page heads draw no ☰.
 */
export function DebatesShell({
  openSearch,
  search,
  children,
}: {
  openSearch: () => void;
  /** The search dialog, when open. */
  search: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const hydrated = useHydrated();
  const graphExplorerActive = useGraphExplorerActive();
  const fullscreenActive = useAtomValue(rankingFullscreenActiveAtom) || graphExplorerActive;
  const claimPageOwnsHead = useAtomValue(claimPageOwnsHeadAtom);
  const onExplore = pathname === '/explore';
  // A stored `exploreRedesign: false`: hidden until hydration swaps today's chrome in.
  const swapPending = !hydrated && EXPLORE_REDESIGN_SWAP_PENDING_CLASS;

  return (
    <>
      {fullscreenActive ? null : (
        <DebatesPanel onSearch={openSearch} className={cx('flex debates-phone:hidden', swapPending)} />
      )}
      <div
        data-debates-column
        className={cx(
          'flex min-w-0 flex-1 flex-col bg-white pb-[var(--app-tab-bar-height,0px)]',
          // The claim page draws its own back row. From 900px that replaces the navbar, as in
          // `AppChrome`; below, the navbar stays for search and the account, and scrolls away.
          'debates-wide:[&:has([data-claim-page])_[data-app-navbar]]:hidden',
          // No frame here: without this the claim page would draw its own.
          '[&_[data-claim-page-frame]]:hidden [&_[data-claim-page]]:m-0 [&_[data-claim-page]]:[--claim-frame-top:0px]',
          swapPending
        )}
      >
        {onExplore && !fullscreenActive ? <DebatesPhoneHead onSearch={openSearch} /> : null}
        {onExplore || graphExplorerActive ? null : (
          <Navbar
            redesign
            showBrowseButton={false}
            onBrowseClick={noop}
            onSearchClick={openSearch}
            logoClassName={fullscreenActive ? undefined : 'debates-wide:hidden'}
            className="debates-phone:pr-[calc(var(--debates-account-width,150px)+8px)]! debates-phone:[:root:has([data-claim-page])_&]:static"
          />
        )}
        {/* After the head and before the page, so focus order matches where it sits on a phone. */}
        <DebatesAccount onSearch={openSearch} onExplore={onExplore} hidden={fullscreenActive} />
        {search}
        <EntityStickyHeaderHost railInset={false} />
        <div
          className={cx(
            'min-w-0 flex-1',
            appShellGutterClass({ graphExplorerActive, pageOwnsHead: onExplore || claimPageOwnsHead }),
            !graphExplorerActive && 'has-[[data-claim-page]]:px-0'
          )}
        >
          <Main>{children}</Main>
        </div>
      </div>
      <DebatesTabBar />
    </>
  );
}
