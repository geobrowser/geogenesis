import { readWalletSession } from '~/core/auth/server/wallet-session';
import type { BrowseSidebarData } from '~/core/browse/fetch-browse-sidebar-data';
import { browseSidebarVisibleSpaces, fetchBrowseSidebarData } from '~/core/browse/fetch-browse-sidebar-data';
import { resolveMemberSpaceFromWalletSafe } from '~/core/browse/resolve-member-space-from-wallet';
import { canonicalFeedSpaceRows } from '~/core/explore/canonical-feed-spaces';
import { normId } from '~/core/utils/norm-id';

import { getGovernanceHomeSpaceContext } from '~/app/home/governance-home-space-ids';

/**
 * What a reader can see when we could not find out what they can see.
 *
 * `featuredError` is the part that matters rather than the empty rows: for a signed-out reader the
 * Featured list is the whole of Explore's space scope, so an empty one here is not "you belong to
 * nothing" but "we do not know", and `fetchExploreFeed` has to be able to tell those apart before
 * it decides whether an empty feed is an honest answer.
 */
const EMPTY_BROWSE: BrowseSidebarData = {
  featured: [],
  editorOf: [],
  memberOf: [],
  documentationImage: null,
  personalSpaceId: null,
  featuredError: true,
};

/** Auth, memberships, and visible spaces shared by Explore and contextual Topic feeds. */
export async function resolveExploreFeedRequestContext(routeSpaceId?: string, options: { anonymous?: boolean } = {}) {
  // `anonymous` never looks at the cookie jar, so a response built here cannot depend on who asked.
  // The CDN keys on the URL alone and ignores cookies, so a cacheable page must come from here.
  const walletAddress = options.anonymous ? null : await readWalletSession();
  let personalMemberSpaceId: string | null = null;
  let memberOrEditorSpaceIds: string[] = [];

  if (walletAddress) {
    personalMemberSpaceId = await resolveMemberSpaceFromWalletSafe(walletAddress);
  }

  // Both need only the member space, so they run side by side: in sequence they were two graph
  // round trips ahead of every signed-in feed page.
  const [membership, fetchedBrowse] = await Promise.allSettled([
    personalMemberSpaceId ? getGovernanceHomeSpaceContext(personalMemberSpaceId) : Promise.resolve(null),
    fetchBrowseSidebarData(personalMemberSpaceId),
  ]);
  if (personalMemberSpaceId) {
    memberOrEditorSpaceIds =
      membership.status === 'fulfilled' && membership.value
        ? [...new Set([...membership.value.editorIds, ...membership.value.myProposalSpaceIds, personalMemberSpaceId])]
        : [personalMemberSpaceId];
  }

  let browse: BrowseSidebarData;
  if (fetchedBrowse.status === 'fulfilled') {
    browse = fetchedBrowse.value;
  } else if (personalMemberSpaceId) {
    try {
      browse = await fetchBrowseSidebarData(null);
    } catch {
      browse = EMPTY_BROWSE;
    }
  } else {
    browse = EMPTY_BROWSE;
  }

  // GEO-3953 stop gap: a walk that answered with no Featured spaces would leave a signed-out reader
  // nothing to search, so the canonical spaces stand in. A failed walk keeps `featuredError` instead.
  if (!browse.featuredError && browse.featured.length === 0) {
    console.warn('explore feed: no Featured spaces in Root, scoping to the canonical spaces (GEO-3953)');
    browse = { ...browse, featured: await canonicalFeedSpaceRows() };
  }

  if (routeSpaceId) {
    const visibleSpaceIds = new Set(browseSidebarVisibleSpaces(browse).map(space => normId(space.id)));
    if (!visibleSpaceIds.has(normId(routeSpaceId))) {
      browse = {
        ...browse,
        featured: [{ id: routeSpaceId, name: routeSpaceId.slice(0, 8), image: null }, ...browse.featured],
      };
    }
  }

  return { browse, memberOrEditorSpaceIds, walletAddress, personalMemberSpaceId };
}
