import { cache } from 'react';

import { readWalletSession } from '~/core/auth/server/wallet-session';
import { resolveMemberSpaceFromWalletSafe } from '~/core/browse/resolve-member-space-from-wallet';
import { type ExploreCall, fetchCommunityCallsForExplore } from '~/core/community-calls/fetch-community-calls';
import {
  type FeaturedRanking,
  fetchFeaturedRankings,
  mergeFeaturedRankings,
} from '~/core/io/subgraph/fetch-featured-rankings';
import { type FeaturedSpace, fetchFeaturedSpacesShared } from '~/core/io/subgraph/fetch-featured-spaces';
import { fetchActiveMemberRequest } from '~/core/io/subgraph/fetch-proposed-members';
import { mapWithConcurrency } from '~/core/utils/map-with-concurrency';
import { normId } from '~/core/utils/norm-id';
import { createPromiseTtlCache } from '~/core/utils/promise-ttl-cache';

import { getGovernanceHomeSpaceContext } from '~/app/home/governance-home-space-ids';

export type ExploreSidePanelData = {
  featuredSpaces: FeaturedSpace[];
  featuredRankings: FeaturedRanking[];
  pendingMembershipSpaceIds: string[];
  memberOrEditorSpaceIds: string[];
  communityCalls: ExploreCall[];
};

/**
 * Rankings and calls are the same for every reader, so one load serves a minute of visitors rather
 * than each page view repeating it. Featured spaces already share theirs (`fetchFeaturedSpacesShared`).
 * Only the reader's own membership and pending requests below stay per request.
 */
const SHARED_SIDE_PANEL_TTL_MS = 60_000;
const featuredRankingsCache = createPromiseTtlCache<FeaturedRanking[]>({
  ttlMs: SHARED_SIDE_PANEL_TTL_MS,
  maxEntries: 1,
});
// Rankings in the reader's own spaces outside the featured set, keyed by that space set.
const memberRankingsCache = createPromiseTtlCache<FeaturedRanking[]>({
  ttlMs: SHARED_SIDE_PANEL_TTL_MS,
  maxEntries: 100,
});
const communityCallsCache = createPromiseTtlCache<ExploreCall[]>({ ttlMs: SHARED_SIDE_PANEL_TTL_MS, maxEntries: 1 });

function fetchRankingsForSpaces(
  rankingsCache: typeof featuredRankingsCache,
  spaceIds: string[]
): Promise<FeaturedRanking[]> {
  const ids = [...new Set(spaceIds.map(normId))].sort();
  if (ids.length === 0) return Promise.resolve([]);
  return rankingsCache.get(ids.join(','), () => fetchFeaturedRankings(ids)).catch(() => [] as FeaturedRanking[]);
}

export const fetchExploreSidePanelData = cache(async (): Promise<ExploreSidePanelData> => {
  // Started before the wallet lookup, which they don't depend on.
  const featuredSpacesPromise = fetchFeaturedSpacesShared().catch(() => [] as FeaturedSpace[]);
  // Rankings only surface from spaces the panel shows: featured spaces, plus the reader's own below.
  const featuredRankingsPromise = featuredSpacesPromise.then(spaces =>
    fetchRankingsForSpaces(
      featuredRankingsCache,
      spaces.map(space => space.spaceId)
    )
  );
  const communityCallsPromise = communityCallsCache
    .get('explore', fetchCommunityCallsForExplore)
    .catch(() => [] as ExploreCall[]);
  const wallet = await readWalletSession();
  let memberSpaceId: string | null;
  try {
    memberSpaceId = wallet ? await resolveMemberSpaceFromWalletSafe(wallet) : null;
  } catch {
    memberSpaceId = null;
  }

  const governancePromise = memberSpaceId
    ? getGovernanceHomeSpaceContext(memberSpaceId).catch(() => null)
    : Promise.resolve(null);

  const [featuredSpaces, communityCalls, governance] = await Promise.all([
    featuredSpacesPromise,
    communityCallsPromise,
    governancePromise,
  ]);

  const memberOrEditorSpaceIds: string[] = memberSpaceId
    ? governance
      ? [...new Set([...governance.editorIds, ...governance.myProposalSpaceIds, memberSpaceId])]
      : [memberSpaceId]
    : [];

  const featuredSpaceIdSet = new Set(featuredSpaces.map(space => normId(space.spaceId)));
  const memberRankingsPromise = fetchRankingsForSpaces(
    memberRankingsCache,
    memberOrEditorSpaceIds.filter(id => !featuredSpaceIdSet.has(normId(id)))
  );

  let pendingMembershipSpaceIds: string[] = [];
  if (memberSpaceId) {
    const memberOrEditorSet = new Set(memberOrEditorSpaceIds.map(normId));
    const candidateIds = new Map<string, string>();
    for (const s of featuredSpaces) {
      const normalized = normId(s.spaceId);
      if (memberOrEditorSet.has(normalized) || candidateIds.has(normalized)) continue;
      candidateIds.set(normalized, s.spaceId);
    }
    const checks = await mapWithConcurrency([...candidateIds.values()], 8, async spaceId => {
      try {
        const req = await fetchActiveMemberRequest(spaceId, memberSpaceId!);
        return req != null && !req.isVotingEnded ? spaceId : null;
      } catch {
        return null;
      }
    });
    pendingMembershipSpaceIds = checks.filter((id): id is string => id !== null);
  }

  const [featuredRankings, memberRankings] = await Promise.all([featuredRankingsPromise, memberRankingsPromise]);

  return {
    featuredSpaces,
    featuredRankings: mergeFeaturedRankings(featuredRankings, memberRankings),
    pendingMembershipSpaceIds,
    memberOrEditorSpaceIds,
    communityCalls,
  };
});
