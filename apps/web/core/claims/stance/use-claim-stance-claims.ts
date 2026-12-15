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
  stanceCount,
} from './claim-stance-query';

export type { ClaimStanceRow, ClaimStanceSide } from './claim-stance-query';

const STANCE_STALE_TIME = 60_000;

/** Where the scope (page + viewer space ids) sits in both query keys below. */
const SCOPE_KEY_INDEX = 3;
/** Where each side's known ids (curated rows + this session's adds) sit in the counts key. */
const KNOWN_KEY_INDICES = [4, 5];

/** This session's published adds per side, which the list pins on top (the claim page passes them). */
export type ClaimStanceExtraIds = { supporting: readonly string[]; opposing: readonly string[] };
const NO_EXTRA_IDS: ClaimStanceExtraIds = { supporting: [], opposing: [] };

/**
 * Keep showing the previous answer while only the scope changed: a signed-in reader's personal
 * space arrives after the first fetch (`useViewerSpaceId` is null until it does), which re-keys the
 * query. Without this the list drops to its skeleton and the tab counts vanish for that refetch.
 * `alsoIgnored` names further key parts that may change too (the counts' known ids, so a publish
 * keeps its number on screen). Any other key change (another claim, side or page size) never borrows it.
 */
export function keepWhileRescoping<T>(queryKey: readonly unknown[], alsoIgnored: readonly number[] = []) {
  return (previous: T | undefined, previousQuery: { queryKey: readonly unknown[] } | undefined): T | undefined => {
    if (previous === undefined || !previousQuery || previousQuery.queryKey.length !== queryKey.length) return undefined;
    const sameButScope = queryKey.every(
      (part, index) =>
        index === SCOPE_KEY_INDEX || alsoIgnored.includes(index) || previousQuery.queryKey[index] === part
    );
    return sameButScope ? previous : undefined;
  };
}

/** `first`, then the ids of `extra` it does not already hold, each once. */
function unionIds(first: readonly string[], extra: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of [...first, ...extra]) {
    const key = normId(id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(id);
  }
  return out;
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
 * comes from any space, distinct, plus the rows the list puts on top that the incoming set does not
 * already hold: the curated rows and `extraIds`, this session's published adds. Whether the incoming
 * set holds each one is asked by id in the same request, so an add counts once before and after the
 * indexer has it. Null while loading and when the count fails (draw no number then).
 *
 * `enabled` is the caller's gate (contract-BC 3): the Explore card's See more turns this on only
 * after a vote cast in this session or a tap on See more — never at feed load.
 */
export function useClaimStanceCounts({
  claimId,
  spaceId,
  enabled = true,
  extraIds = NO_EXTRA_IDS,
}: {
  claimId: string;
  spaceId: string;
  enabled?: boolean;
  extraIds?: ClaimStanceExtraIds;
}): { supporting: number | null; opposing: number | null } {
  const curated = useCuratedStanceRows({ claimId, spaceId, enabled });
  const { spaceIds, spaceKey } = useStanceScope(spaceId);
  const knownIds = React.useMemo(
    () => ({
      supporting: unionIds(
        curated.supporting.map(row => row.entityId),
        extraIds.supporting
      ),
      opposing: unionIds(
        curated.opposing.map(row => row.entityId),
        extraIds.opposing
      ),
    }),
    [curated.opposing, curated.supporting, extraIds.opposing, extraIds.supporting]
  );

  // Without extra ids the known ids are the curated ones, so the key is the same as every other
  // caller's (one request for the page's list and its tabs, and for the Explore card's See more).
  const countsKey = [
    'claim-stance',
    'counts',
    normId(claimId),
    spaceKey,
    idsKey(knownIds.supporting),
    idsKey(knownIds.opposing),
  ];
  const counts = useQuery<ClaimStanceCounts>({
    queryKey: countsKey,
    enabled: enabled && curated.ready,
    queryFn: ({ signal }) => fetchClaimStanceCounts({ claimId, spaceIds, knownIds, signal }),
    placeholderData: keepWhileRescoping<ClaimStanceCounts>(countsKey, KNOWN_KEY_INDICES),
    staleTime: STANCE_STALE_TIME,
  });

  // Derived from the current known ids, so on the previous answer (a publish re-keys the query) the
  // new add already counts.
  const data = counts.data;
  return {
    supporting: data ? stanceCount(data.supporting, knownIds.supporting.length) : null,
    opposing: data ? stanceCount(data.opposing, knownIds.opposing.length) : null,
  };
}

/**
 * One side of a claim's stance list, newest first with the claim's curated rows on top (GEO-3963
 * C7), paged by cursor.
 *
 * Written once for the claim page's panel and for the Explore card's See more (B7), which asks for
 * `pageSize: 3` and the same `enabled` gate as {@link useClaimStanceCounts}.
 *
 * `extraIds` goes to the counts as in {@link useClaimStanceCounts}; pass the same ones there, so the
 * list's `totalCount` and the tabs share one request.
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
  extraIds,
}: {
  claimId: string;
  spaceId: string;
  side: ClaimStanceSide;
  pageSize?: number;
  enabled?: boolean;
  extraIds?: ClaimStanceExtraIds;
}) {
  const curated = useCuratedStanceRows({ claimId, spaceId, enabled });
  const { spaceIds, spaceKey } = useStanceScope(spaceId);
  const counts = useClaimStanceCounts({ claimId, spaceId, enabled, extraIds });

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
