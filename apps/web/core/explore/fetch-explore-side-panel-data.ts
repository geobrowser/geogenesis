import { cache } from 'react';

import { readWalletSession } from '~/core/auth/server/wallet-session';
import { resolveMemberSpaceFromWalletSafe } from '~/core/browse/resolve-member-space-from-wallet';
import { type ExploreCall, fetchCommunityCallsForExplore } from '~/core/community-calls/fetch-community-calls';
import {
  type FeaturedRanking,
  fetchFeaturedRankings,
  mergeFeaturedRankings,
} from '~/core/io/subgraph/fetch-featured-rankings';
import {
  type FeaturedSpace,
  fetchFeaturedSpacesShared,
  peekLastFeaturedSpaces,
} from '~/core/io/subgraph/fetch-featured-spaces';
import { fetchActiveMemberRequest } from '~/core/io/subgraph/fetch-proposed-members';
import { mapWithConcurrency } from '~/core/utils/map-with-concurrency';
import { normId } from '~/core/utils/norm-id';
import { createPromiseTtlCache } from '~/core/utils/promise-ttl-cache';
import { resolveWithin } from '~/core/utils/resolve-within';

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

/**
 * Rankings get this long from the start of the panel load, then resolve empty so the rest of the
 * rail lands inside the containers' 5 s bound. The shared fetch keeps running and fills the cache
 * for the next view.
 */
export const RANKINGS_BUDGET_MS = 3_500;

/** `spaceIds` in display order, which the result follows, so the key keeps it. */
function fetchRankingsForSpaces(
  rankingsCache: typeof featuredRankingsCache,
  spaceIds: string[],
  options: { reportCap?: boolean } = {}
): Promise<FeaturedRanking[]> {
  const ids = [...new Set(spaceIds.map(normId))];
  if (ids.length === 0) return Promise.resolve([]);
  const key = ids.join(',');
  return rankingsCache.get(key, () => fetchFeaturedRankings(ids, options)).catch(() => [] as FeaturedRanking[]);
}

// No signal is passed: the promise is shared through the cache.
function withinRankingsBudget(startedAt: number, run: () => Promise<FeaturedRanking[]>): Promise<FeaturedRanking[]> {
  return resolveWithin(run, Math.max(0, RANKINGS_BUDGET_MS - (Date.now() - startedAt)), []);
}

export const fetchExploreSidePanelData = cache(async (): Promise<ExploreSidePanelData> => {
  const startedAt = Date.now();
  // Started before the wallet lookup, which they don't depend on.
  const featuredSpacesPromise = fetchFeaturedSpacesShared().catch(() => [] as FeaturedSpace[]);
  // Rankings only surface from spaces the panel shows: featured spaces, plus the reader's own below.
  // The last walked list lets them start without waiting on a refreshing walk.
  const lastFeaturedSpaces = peekLastFeaturedSpaces();
  const featuredRankingsPromise = withinRankingsBudget(startedAt, async () => {
    const spaces = lastFeaturedSpaces ?? (await featuredSpacesPromise);
    return fetchRankingsForSpaces(
      featuredRankingsCache,
      spaces.map(space => space.spaceId),
      { reportCap: true }
    );
  });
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
  const memberRankingsPromise = withinRankingsBudget(startedAt, () =>
    fetchRankingsForSpaces(
      memberRankingsCache,
      memberOrEditorSpaceIds.filter(id => !featuredSpaceIdSet.has(normId(id)))
    )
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
    // Rankings may have started from the previous walk's list; keep only spaces still featured.
    featuredRankings: mergeFeaturedRankings(
      featuredRankings.filter(ranking => featuredSpaceIdSet.has(normId(ranking.spaceId))),
      memberRankings
    ),
    pendingMembershipSpaceIds,
    memberOrEditorSpaceIds,
    communityCalls,
  };
});
