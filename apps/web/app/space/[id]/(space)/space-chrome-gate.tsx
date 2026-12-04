'use client';

import * as React from 'react';

import { useAtomValue } from 'jotai';
import { usePathname, useSearchParams } from 'next/navigation';

import { defaultFeatureFlags } from '~/core/state/feature-flags';

import { EntityPageContentContainer } from '~/partials/entity-page/entity-page-content-container';
import { EntityPageSidebarLayout } from '~/partials/entity-page/entity-page-sidebar-layout';

import { spaceSidebarHasContentAtom } from '~/atoms';

const FULL_BLEED_ROUTE = /^(\/space\/[^/]+|\/root)\/(debates|claims)(\/|$)/;

/**
 * A full-bleed *index*, and nothing under it.
 *
 * `keepChrome` exists for a profile's Debates tab, which is a list read beside
 * the rest of a profile. Everything nested below it — a debate room, a
 * recording, a rematch — is still the full-screen surface the gate was written
 * for, and handing those the profile header and rail would frame a
 * viewport-filling player inside a page about a person.
 *
 * Claims is named here too, though a personal space has no Claims tab — it
 * keeps its claims at `/positions`. Defensive rather than load-bearing: the two
 * patterns are one rule expressed twice, and a profile that ever did reach
 * `/claims` should keep its header for the same reason its Debates tab does.
 */
const FULL_BLEED_INDEX_ROUTE = /^(\/space\/[^/]+|\/root)\/(debates|claims)\/?$/;

/**
 * The debates and claims surfaces are full-screen and edge-to-edge: no space
 * header, metadata, or tabs. This gate hides that chrome on any
 * `/space/<id>/debates...` or `/space/<id>/claims` route (and the `/root`
 * equivalents) while keeping it everywhere else.
 *
 * Both are browse surfaces reached from Overview's Activity card rather than
 * tabs of the space — debates as the TikTok-style player, claims as their own
 * ranked feed — and framing either inside the space's tab bar makes it read as
 * a section of the space page rather than the thing you navigated to.
 *
 * Except on a person's profile (GEO-2859), where Debates is a *tab* rather than
 * the whole surface. Stripping the chrome there removes the tab bar that got you
 * here and leaves no way back to the profile.
 */
export function SpaceChromeGate({ children, keepChrome = false }: { children: React.ReactNode; keepChrome?: boolean }) {
  const pathname = usePathname();
  const isFullBleedRoute = pathname != null && FULL_BLEED_ROUTE.test(pathname);
  // The exception is the tab, not everything beneath it.
  const keepsChromeHere = keepChrome && pathname != null && FULL_BLEED_INDEX_ROUTE.test(pathname);

  if (isFullBleedRoute && !keepsChromeHere) return null;

  // `Main` drops its own vertical padding on this route, for the feed that
  // normally fills it. A profile keeping its chrome has to put the top of that
  // padding back, or its cover image sits flush against the navbar on this one
  // tab and nowhere else. The bottom half belongs to the page's own content.
  if (isFullBleedRoute) return <div className="pt-8">{children}</div>;

  return <>{children}</>;
}

/** Community, for a space or `/root`. It mounts the space rail itself, so it always has one. */
const COMMUNITY_SEED_ROUTE = /^(\/space\/[^/]+|\/root)\/community\/?$/;

/** The homepage: a space's bare URL (Overview, or a topic space's Explore) and `/overview`. */
const HOMEPAGE_SEED_ROUTE = /^(\/space\/[^/]+|\/root)(\/overview)?\/?$/;

/**
 * Routes whose space rail the server renders, used ONLY to seed the header width before the rail has
 * reported its content on the client — so a hard load of a rail route paints at the right width
 * instead of flashing narrow → wide, and a non-rail tab (which never renders a rail on the server)
 * is never seeded wide. Once the rail reports via the atom, that takes over for whatever tab is
 * showing — see SpaceHeaderContentGate.
 *
 * The homepage's rail is behind `spaceHomepageSidePanel` (GEO-3908), and the server can't read a
 * flag kept in the browser, so the homepage seeds from the flag's *default*. Off, it seeds narrow
 * and paints narrow, and a browser that turns the flag on takes one narrow → wide step after
 * hydration. Reading the default rather than writing the routes out means turning it on for
 * everyone seeds the homepage wide again with no second change to remember.
 *
 * Root's homepage never seeds wide either way: `resolveSpaceSidebar` reports no rail for root,
 * whose Explore panel widens the header through the atom once it has content.
 */
export function isSidebarSeedRoute(pathname: string | null, homepageHasRail: boolean): boolean {
  if (pathname == null) return false;
  if (COMMUNITY_SEED_ROUTE.test(pathname)) return true;
  return homepageHasRail && HOMEPAGE_SEED_ROUTE.test(pathname);
}

function useIsSidebarSeedRoute() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  if (searchParams.get('tabId')) return false;
  return isSidebarSeedRoute(pathname, defaultFeatureFlags.spaceHomepageSidePanel);
}

type SpaceHeaderContentContainerProps = {
  children: React.ReactNode;
  hasSidebar: boolean;
};

/**
 * The profile rail, on the tabs that are a profile and not on the ones that are
 * not (GEO-2859).
 *
 * The twin of `SpaceChromeGate`, and it exists because splitting them let them
 * drift: the gate learned to keep the header only on the debates *index*, while
 * the layout went on wrapping every nested debate route in the rail and its
 * content width. So a debate room lost its header and kept its sidebar — worse
 * than either alone, since a full-screen player was left framed in a column with
 * nothing above it.
 *
 * Both now read the same two patterns, in one file, which is the only way two
 * route rules of this kind stay the same rule.
 */
export function ProfileRailGate({
  children,
  sidebar,
  isProfile,
}: {
  children: React.ReactNode;
  sidebar: React.ReactNode;
  isProfile: boolean;
}) {
  const pathname = usePathname();
  const isFullBleedRoute = pathname != null && FULL_BLEED_ROUTE.test(pathname);
  const isFullBleedIndex = pathname != null && FULL_BLEED_INDEX_ROUTE.test(pathname);

  if (!isProfile || (isFullBleedRoute && !isFullBleedIndex)) return <>{children}</>;

  return <EntityPageSidebarLayout sidebar={sidebar}>{children}</EntityPageSidebarLayout>;
}

export function SpaceHeaderContentContainer({ children, hasSidebar }: SpaceHeaderContentContainerProps) {
  return (
    <EntityPageContentContainer variant={hasSidebar ? 'with-sidebar' : 'content'}>
      {children}
    </EntityPageContentContainer>
  );
}

type SpaceHeaderContentGateProps = {
  children: React.ReactNode;
  serverHasSidebar: boolean;
  isExternalTopic: boolean;
  /**
   * A profile always has a rail, on every one of its tabs (GEO-2859).
   *
   * Not a hint: the rail is part of the page rather than something a route
   * might grow, so the header is the wider variant from the server render
   * onwards. Left to the signals below it, the header settled at content width
   * while the rail beside it kept the wider one, and the name and description
   * stopped short of a rail that ran past them.
   */
  alwaysHasSidebar?: boolean;
};

export function SpaceHeaderContentGate({
  children,
  serverHasSidebar,
  isExternalTopic,
  alwaysHasSidebar = false,
}: SpaceHeaderContentGateProps) {
  const sidebarContent = useAtomValue(spaceSidebarHasContentAtom);
  const isSeedRoute = useIsSidebarSeedRoute();

  // Content-driven on every tab: once the rail reports whether it has content (via
  // the atom, after hydration), that alone decides the header width for whichever
  // tab is showing — no hardcoded per-tab list, so any tab that grows a rail widens
  // the header automatically. Before the atom is set (SSR / first paint) fall back
  // to the server's per-space signal, but only on routes that actually render a rail,
  // so a non-rail tab is never seeded wide and a rail route never flashes.
  const hasSidebar =
    alwaysHasSidebar ||
    (!isExternalTopic && (sidebarContent !== null ? sidebarContent : serverHasSidebar && isSeedRoute));

  return <SpaceHeaderContentContainer hasSidebar={hasSidebar}>{children}</SpaceHeaderContentContainer>;
}
