'use client';

import * as React from 'react';

import cx from 'classnames';
import { useAtomValue } from 'jotai';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';

import { browseSidebarShownAtom } from '~/core/state/browse-sidebar-state';
import { usePrivy } from '~/core/wallet/auth-hooks';

import { ClientOnly } from '~/design-system/client-only';

import { isFramedPath } from './app-frame';
import {
  ACCOUNT_CLUSTER_HEIGHT_VAR,
  ACCOUNT_CLUSTER_WIDTH_VAR,
  LEFT_NAV_RAIL_WIDTH_PX,
  LEFT_NAV_WIDTH_PX,
  LeftNavLoginPill,
} from './left-nav';

const CreateEntityDropdown = dynamic(
  () => import('~/partials/create-entity/create-entity-dropdown').then(m => ({ default: m.CreateEntityDropdown })),
  { ssr: false }
);

const NavbarAccountActions = dynamic(
  () => import('~/partials/navbar/navbar-account-actions').then(m => ({ default: m.NavbarAccountActions })),
  { ssr: false }
);

/**
 * The account controls with `exploreRedesign` on (GEO-3965): one instance, always mounted, placed by
 * CSS alone. On desktop it sits over the left nav's foot; on phones, at the top right of the head. A
 * profile save, the debates hub's request polling, the bell and an open menu all live in here, so a
 * route change or a resize across the breakpoint must move it, never remount it.
 *
 * | | Desktop (left nav foot) | Phone (head, top right) |
 * |---|---|---|
 * | Signed out | "Login or Sign up" pill | nothing: the drawer has the pill (decision A11, reversed 8 Dec) |
 * | Signed in | Create, Debate, bell, avatar (a row; a column on the rail) | Debate, bell, avatar |
 *
 * Tab order: AppChrome renders this straight after the head and before the page, so on a phone focus
 * goes ☰ → these → content, the order they read in. On desktop it comes after the nav and the head's
 * breadcrumb, before the content.
 *
 * `hidden` (where AppChrome hides the nav: fullscreen, the graph explorer) hides it with CSS and keeps
 * it mounted, so a save that is under way still finishes. `hiddenOnPhones` does the same on phones
 * only, for a page that draws its own phone head (the claim page's back row): on desktop the cluster
 * is the nav's foot, and "Login or Sign up" must stay there on every route.
 */
export function AccountCluster({
  hidden = false,
  hiddenOnPhones = false,
  framed: framedProp,
}: {
  hidden?: boolean;
  hiddenOnPhones?: boolean;
  /** Whether the page sits in the framed panel; AppChrome's call. Defaults to the framed paths. */
  framed?: boolean;
}) {
  const shown = useAtomValue(browseSidebarShownAtom);
  const rail = !shown;
  const pathname = usePathname();
  // Explore's panel draws its own left edge on the gray, so the nav's divider would double it.
  const framed = framedProp ?? isFramedPath(pathname);
  const { authenticated } = usePrivy();
  const ref = React.useRef<HTMLDivElement>(null);

  // Publishes its height, so the nav's scroll area pads by it and the spaces list scrolls clear of
  // it rather than under it on a short screen; and its width, so the phone head's breadcrumb stops
  // short of it.
  React.useEffect(() => {
    const element = ref.current;
    const root = document.documentElement;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const publish = () => {
      root.style.setProperty(ACCOUNT_CLUSTER_HEIGHT_VAR, `${element.offsetHeight}px`);
      root.style.setProperty(ACCOUNT_CLUSTER_WIDTH_VAR, `${element.offsetWidth}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty(ACCOUNT_CLUSTER_HEIGHT_VAR);
      root.style.removeProperty(ACCOUNT_CLUSTER_WIDTH_VAR);
    };
  }, []);

  return (
    <div
      ref={ref}
      data-account-cluster
      className={cx(
        'fixed bottom-0 left-0 z-[51] flex flex-col border-r bg-[#f9f9f9] pt-3 pb-4 font-redesign transition-[width,padding] duration-300 motion-reduce:transition-none',
        rail ? 'px-2' : 'px-4',
        framed ? 'border-transparent' : 'border-divider',
        // Phones: the head's top right, over the navbar's empty right side, level with the navbar,
        // which a framed page (Explore's panel) holds below its top gutter. On /explore it is centered
        // in the feed head's 60px row under the panel's 4px gutter (GEO-3966). Above the sticky head
        // (z-60) it sits on. Signed out there is nothing here on a phone: sign-in is in the drawer.
        'mobile:right-0 mobile:bottom-auto mobile:left-auto mobile:z-[61] mobile:h-11 mobile:w-auto! mobile:flex-row mobile:items-center mobile:border-0 mobile:bg-transparent mobile:p-0 mobile:pr-4',
        framed ? 'mobile:top-3' : 'mobile:top-[var(--app-frame-top,0px)]',
        !authenticated && 'mobile:hidden',
        hidden && 'hidden',
        hiddenOnPhones && 'mobile:hidden'
      )}
      style={{ width: rail ? LEFT_NAV_RAIL_WIDTH_PX : LEFT_NAV_WIDTH_PX }}
    >
      <ClientOnly>
        {authenticated ? null : <LeftNavLoginPill rail={rail} className="mobile:hidden" />}
        <div
          className={cx(
            'flex items-center gap-2',
            // On the rail the hub's "Debate" pill has no room; the nav's Debate item stands in for it
            // (hidden, not unmounted: it carries the lobby reminder replay).
            rail ? 'flex-col min-[640px]:[&_[data-debates-hub-opener]]:hidden' : 'flex-row flex-wrap justify-between',
            'mobile:flex-row mobile:flex-nowrap',
            // Signed out the pill is the whole cluster on desktop, and phones show none of it (the
            // drawer has the pill). The controls stay mounted: the hub's reminder replay is inside.
            !authenticated && 'hidden'
          )}
        >
          {authenticated ? (
            <div className="mobile:hidden">
              <CreateEntityDropdown />
            </div>
          ) : null}
          <NavbarAccountActions />
        </div>
      </ClientOnly>
    </div>
  );
}
