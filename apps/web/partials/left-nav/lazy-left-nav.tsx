'use client';

import { useAtomValue } from 'jotai';
import dynamic from 'next/dynamic';

import { browseSidebarShownAtom } from '~/core/state/browse-sidebar-state';

import { LEFT_NAV_RAIL_WIDTH_PX, LEFT_NAV_WIDTH_PX } from './left-nav-widths';

/*
 * The `exploreRedesign` chrome (GEO-3965): the left nav, its phone drawer and the account cluster,
 * loaded only with the flag on, so today's chrome leaves their code out. Started as the app loads
 * when the flag is on, before hydration reads it.
 */
const loadLeftNav = () => import('./left-nav');
const loadDrawer = () => import('./left-nav-drawer');
const loadCluster = () => import('./account-cluster');

/** The nav's slot, at its width, while its code loads: the page beside it does not move when it lands. */
function LeftNavPlaceholder() {
  const shown = useAtomValue(browseSidebarShownAtom);
  return (
    <div
      aria-hidden="true"
      className="sticky top-0 h-dvh shrink-0 bg-[#f9f9f9]"
      style={{ width: shown ? LEFT_NAV_WIDTH_PX : LEFT_NAV_RAIL_WIDTH_PX }}
    />
  );
}

export const LeftNav = dynamic(() => loadLeftNav().then(module => module.LeftNav), { loading: LeftNavPlaceholder });
export const LeftNavDrawer = dynamic(() => loadDrawer().then(module => module.LeftNavDrawer));
export const AccountCluster = dynamic(() => loadCluster().then(module => module.AccountCluster));

if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-explore-redesign')) {
  void loadLeftNav();
  void loadDrawer();
  void loadCluster();
}
