import { GEO_APPS_SIDEBAR_LINKS } from '~/core/browse/geo-apps-sidebar-src';
import { DEBATES_APP_ORIGIN } from '~/core/debates/debates-app-url';
import { NavUtils } from '~/core/utils/utils';

/** The prototype's nav icons (GEO-3965), 22px, from Valentin's release 20. */
export const LEFT_NAV_ICON = {
  search: '/images/nav/search.svg',
  explorer: '/images/nav/explorer.svg',
  bounties: '/images/nav/bounties.svg',
  docs: '/images/nav/docs.svg',
  debate: '/images/nav/debate.svg',
  more: '/images/nav/more.svg',
  profile: '/images/nav/profile.svg',
} as const;

/** The marketing site's terms page; `/terms` on the app's host is the marketing site too. */
export const TERMS_URL = 'https://www.geobrowser.io/terms';

export type LeftNavMoreLink = { label: string; href: string; external: boolean };

/**
 * What "More" holds (decision A9): the destinations the old sidebar listed that the six items
 * don't, plus the debates app, which "Debate" no longer opens (decision A8).
 */
export function leftNavMoreLinks({
  signedIn,
  showFeatureFlags,
}: {
  signedIn: boolean;
  showFeatureFlags: boolean;
}): LeftNavMoreLink[] {
  return [
    // The old sidebar showed Governance signed in only; it is a member's surface.
    ...(signedIn ? [{ label: 'Governance', href: NavUtils.toHome(), external: false }] : []),
    { label: 'Root', href: NavUtils.toRoot(), external: false },
    ...GEO_APPS_SIDEBAR_LINKS.map(link => ({ label: link.label, href: link.href, external: true })),
    { label: 'Debates app', href: `${DEBATES_APP_ORIGIN}/`, external: true },
    ...(showFeatureFlags ? [{ label: 'Feature flags', href: '/feature-flags', external: false }] : []),
    { label: 'Terms', href: TERMS_URL, external: true },
  ];
}
