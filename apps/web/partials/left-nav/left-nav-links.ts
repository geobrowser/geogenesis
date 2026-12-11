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

export type LeftNavMoreLink = { label: string; href: string; external: boolean };

/**
 * What "More" holds under its spaces: Governance, signed in only (it is a member's surface).
 * Preston, 10 Dec: Root, the Geo apps, the debates app, Feature flags and Terms are gone from More.
 */
export function leftNavMoreLinks({ signedIn }: { signedIn: boolean }): LeftNavMoreLink[] {
  return signedIn ? [{ label: 'Governance', href: NavUtils.toHome(), external: false }] : [];
}
