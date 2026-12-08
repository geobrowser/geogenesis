'use client';

import { type InfiniteData, useInfiniteQuery, useQuery } from '@tanstack/react-query';

import * as React from 'react';

import { useQueryEntity } from '~/core/sync/use-store';
import { useViewerSpaceId } from '~/core/templates/adapters/use-viewer-sources';
import { normId } from '~/core/utils/norm-id';

import {
  type ClaimStanceCounts,
  type ClaimStancePage,
  type ClaimStanceRow,
  type ClaimStanceSide,
  claimStanceSpaceIds,
  curatedStanceRows,
  fetchClaimStanceCounts,
  fetchClaimStancePage,
  idsKey,
} from './claim-stance-query';

export type { ClaimStanceRow, ClaimStanceSide } from './claim-stance-query';

const STANCE_STALE_TIME = 60_000;

/** Where the scope (page + viewer space ids) sits in both query keys below. */
const SCOPE_KEY_INDEX = 3;

/**
 * Keep showing the previous answer while only the scope changed: a signed-in reader's personal
 * space arrives after the first fetch (`useViewerSpaceId` is null until it does), which re-keys the
 * query. Without this the list drops to its skeleton and the tab counts vanish for that refetch.
 * Any other key change (another claim, side, page size or curated set) never borrows it.
 */
export function keepWhileRescoping<T>(queryKey: readonly unknown[]) {
  return (previous: T | undefined, previousQuery: { queryKey: readonly unknown[] } | undefined): T | undefined => {
    if (previous === undefined || !previousQuery || previousQuery.queryKey.length !== queryKey.length) return undefined;
    const sameButScope = queryKey.every(
      (part, index) => index === SCOPE_KEY_INDEX || previousQuery.queryKey[index] === part
    );
    return sameButScope ? previous : undefined;
  };
}

/**
 * The claim's curated Supported by / Opposed by rows, from the claim entity itself. `ready` once the
 * entity has been asked for, so the counts subtract the right rows rather than none.
 */
function useCuratedStanceRows({ claimId, spaceId, enabled }: { claimId: string; spaceId: string; enabled: boolean }) {
  const { entity, isLoading } = useQueryEntity({ id: claimId, spaceId, enabled });
  const supporting = React.useMemo(() => curatedStanceRows(entity, 'supporting', spaceId), [entity, spaceId]);
  const opposing = React.useMemo(() => curatedStanceRows(entity, 'opposing', spaceId), [entity, spaceId]);
  return { supporting, opposing, ready: enabled && !isLoading };
}

function useStanceScope(spaceId: string) {
  const viewerSpaceId = useViewerSpaceId(spaceId);
  const spaceIds = React.useMemo(() => claimStanceSpaceIds(spaceId, viewerSpaceId), [spaceId, viewerSpaceId]);
  return { spaceIds, spaceKey: idsKey(spaceIds) };
}

/**
 * How many claims each side of `claimId` lists — counted with the same scope the list pages through
 * (GEO-3963 C9): Claim entities in the page or the viewer's space whose Supports / Opposes relation
 * comes from any space, distinct, plus the curated rows the list puts on top that the incoming set
 * does not already hold. Null while loading and when the count fails (draw no number then).
 *
 * `enabled` is the caller's gate (contract-BC 3): the Explore card's See more turns this on only
 * after a vote cast in this session or a tap on See more — never at feed load.
 */
export function useClaimStanceCounts({
  claimId,
  spaceId,
  enabled = true,
}: {
  claimId: string;
  spaceId: string;
  enabled?: boolean;
}): { supporting: number | null; opposing: number | null } {
  const curated = useCuratedStanceRows({ claimId, spaceId, enabled });
  const { spaceIds, spaceKey } = useStanceScope(spaceId);
  const curatedIds = React.useMemo(
    () => ({
      supporting: curated.supporting.map(row => row.entityId),
      opposing: curated.opposing.map(row => row.entityId),
    }),
    [curated.opposing, curated.supporting]
  );

  const countsKey = [
    'claim-stance',
    'counts',
    normId(claimId),
    spaceKey,
    idsKey(curatedIds.supporting),
    idsKey(curatedIds.opposing),
  ];
  const counts = useQuery<ClaimStanceCounts>({
    queryKey: countsKey,
    enabled: enabled && curated.ready,
    queryFn: ({ signal }) => fetchClaimStanceCounts({ claimId, spaceIds, curatedIds, signal }),
    placeholderData: keepWhileRescoping<ClaimStanceCounts>(countsKey),
    staleTime: STANCE_STALE_TIME,
  });

  return {
    supporting: counts.data?.supporting ?? null,
    opposing: counts.data?.opposing ?? null,
  };
}

/**
 * One side of a claim's stance list, newest first with the claim's curated rows on top (GEO-3963
 * C7), paged by cursor.
 *
 * Written once for the claim page's panel and for the Explore card's See more (B7), which asks for
 * `pageSize: 3` and the same `enabled` gate as {@link useClaimStanceCounts}.
 *
 * `groups` holds the rows as they arrived — the curated rows, then each fetched page, each deduped
 * against everything before it — so a list can give each group its own vote batch: loading page 3
 * never changes page 1's batch and never remounts its rows.
 */
export function useClaimStanceClaims({
  claimId,
  spaceId,
  side,
  pageSize = 20,
  enabled = true,
}: {
  claimId: string;
  spaceId: string;
  side: ClaimStanceSide;
  pageSize?: number;
  enabled?: boolean;
}) {
  const curated = useCuratedStanceRows({ claimId, spaceId, enabled });
  const { spaceIds, spaceKey } = useStanceScope(spaceId);
  const counts = useClaimStanceCounts({ claimId, spaceId, enabled });

  const listKey = ['claim-stance', 'claims', normId(claimId), spaceKey, side, pageSize];
  const list = useInfiniteQuery({
    queryKey: listKey,
    enabled,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      fetchClaimStancePage({ claimId, side, spaceIds, first: pageSize, after: pageParam, signal }),
    getNextPageParam: page => (page.hasNextPage ? page.endCursor : undefined),
    placeholderData: keepWhileRescoping<InfiniteData<ClaimStancePage, string | null>>(listKey),
    staleTime: STANCE_STALE_TIME,
  });

  const curatedRows = side === 'supporting' ? curated.supporting : curated.opposing;
  const groups = React.useMemo(() => {
    const seen = new Set<string>([normId(claimId)]);
    const take = (rows: readonly ClaimStanceRow[]) =>
      rows.filter(row => {
        const id = normId(row.entityId);
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    const out: ClaimStanceRow[][] = [take(curatedRows)];
    for (const page of list.data?.pages ?? []) out.push(take(page.rows));
    return out;
  }, [claimId, curatedRows, list.data?.pages]);

  const rows = React.useMemo(() => groups.flat(), [groups]);

  const { fetchNextPage: fetchNext, hasNextPage, isFetchingNextPage } = list;
  const fetchNextPage = React.useCallback(() => {
    if (!hasNextPage || isFetchingNextPage) return;
    void fetchNext();
  }, [fetchNext, hasNextPage, isFetchingNextPage]);

  return {
    rows,
    groups,
    totalCount: side === 'supporting' ? counts.supporting : counts.opposing,
    hasNextPage: Boolean(hasNextPage),
    fetchNextPage,
    isFetchingNextPage,
    /** A next page failed; `fetchNextPage` retries it. */
    isFetchNextPageError: list.isFetchNextPageError,
    status: list.status,
    error: list.error,
    refetch: list.refetch,
  };
}
