'use client';

import { useQuery } from '@tanstack/react-query';

import * as React from 'react';

import { useClaimRecord } from '~/core/claims/browse/use-claim-record';
import { isDebateEntity } from '~/core/debates/is-debate-entity';
import { featuresUnfeaturedDebater } from '~/core/debates/unfeatured-debaters';
import { type ExploreFeedItem, type ExploreFeedRow, toExploreFeedItem } from '~/core/explore/explore-card-item';
import { spaceLabel, useSpaceLabels } from '~/core/hooks/use-space-labels';
import { fetchExploreRowsByIds } from '~/core/profile/explore-rows-by-ids';
import { useQueryEntity } from '~/core/sync/use-store';
import { normId } from '~/core/utils/norm-id';

const NO_TOPICS: string[] = [];

export type ClaimPageLeft = { kind: 'debate' | 'claim'; item: ExploreFeedItem };

/**
 * Which debate a claim page leads with (GEO-3974): the `?debate=` one when it argued this claim,
 * else the best-ranked of the claim's debates (GEO-3963 C2) that features nobody Geo never leads
 * with (`featuresUnfeaturedDebater`), else none (the claim card leads). Related debates leaves the
 * skipped debates out too; only an explicit `?debate=` puts one of them first.
 *
 * Pure so the rule can be tested without the queries around it. `requestedRow` is the requested
 * debate looked up by id — `undefined` while that lookup has not answered, `null` when it found no
 * debate of this claim.
 *
 * `heldId` is the debate already on the left in this page view. A fallback keeps it while it is
 * still among the claim's debates, so a refetch (window focus) that reorders Best does not swap the
 * debate out from under the reader.
 */
export function pickClaimPageDebate({
  claimId,
  requestedId,
  debateRows,
  debatesSettled,
  requestedRow,
  heldId = null,
}: {
  claimId: string;
  requestedId: string | null;
  debateRows: readonly ExploreFeedRow[];
  debatesSettled: boolean;
  requestedRow: ExploreFeedRow | null | undefined;
  heldId?: string | null;
}): { status: 'pending' } | { status: 'debate'; row: ExploreFeedRow } | { status: 'none' } {
  if (requestedId) {
    const listed = debateRows.find(row => normId(row.entityId) === normId(requestedId));
    if (listed) return { status: 'debate', row: listed };
    if (!debatesSettled || requestedRow === undefined) return { status: 'pending' };
    if (requestedRow && isClaimDebate(requestedRow, claimId)) return { status: 'debate', row: requestedRow };
  }
  if (!debatesSettled) return { status: 'pending' };
  const held = heldId ? debateRows.find(row => normId(row.entityId) === normId(heldId)) : undefined;
  const best = held ?? debateRows.find(row => !featuresUnfeaturedDebater(row.title));
  return best ? { status: 'debate', row: best } : { status: 'none' };
}

/**
 * The arrival seek (`t=`) for the left card: only when the left debate is the one `t` was measured
 * on. A fallback debate (the requested id was unrelated or unwatchable) opens as it would without
 * `t`, rather than at a second of another recording.
 */
export function arrivalStartAt(
  left: ClaimPageLeft | null,
  requestedDebateId: string | null,
  startAtSec: number | null
): number | null {
  if (startAtSec === null || !left || left.kind !== 'debate' || !requestedDebateId) return null;
  return normId(left.item.entityId) === normId(requestedDebateId) ? startAtSec : null;
}

/** A debate row whose Debate claims relation names this claim. */
export function isClaimDebate(row: ExploreFeedRow, claimId: string): boolean {
  return isDebateEntity(row.types) && row.debateClaim !== null && normId(row.debateClaim.entityId) === normId(claimId);
}

/**
 * The claim page's own reads, and nothing the redesigned page does not draw: the claim entity and
 * its debates' first page (Best). No quotes, sources, topics, related claims or counts — the claim
 * template's adapter loads all of those, and several are 1–9 s queries on large spaces. The stance
 * lists and their counts are the panel's (`useClaimStanceClaims`).
 *
 * Two reads more only when needed: the `?debate=` debate by id when it is not on the first page
 * (past row 20, or argued from another space), and the claim's own card row when it has no debate.
 */
export function useClaimDebatePageData({
  claimId,
  spaceId,
  requestedDebateId,
}: {
  claimId: string;
  spaceId: string;
  requestedDebateId: string | null;
}) {
  const { entity, isLoading: isEntityLoading } = useQueryEntity({ id: claimId, spaceId });
  const record = useClaimRecord({
    claimId,
    spaceId,
    topicIds: NO_TOPICS,
    claimsEnabled: false,
    countsEnabled: false,
  });

  const debatesSettled = !record.debatesLoading;
  const requestedOnFirstPage =
    requestedDebateId !== null && record.debateRows.some(row => normId(row.entityId) === normId(requestedDebateId));

  const requested = useQuery({
    queryKey: ['claim-page', 'requested-debate', normId(claimId), requestedDebateId && normId(requestedDebateId)],
    enabled: requestedDebateId !== null && debatesSettled && !requestedOnFirstPage,
    queryFn: async ({ signal }) => {
      const rows = await fetchExploreRowsByIds([requestedDebateId as string], signal);
      return rows.find(row => isClaimDebate(row, claimId)) ?? null;
    },
    staleTime: 60_000,
  });

  // The debate on the left so far in this view of this claim and this `?debate=` (see `heldId` on
  // the picker). Keyed by the requested id too: a Related debates card swaps the lead with a new
  // `?debate=` on this same page, and Back to the plain URL must lead with Best again, not keep the
  // card's debate under the original address.
  const [held, setHeld] = React.useState<{ claimId: string; requestedId: string | null; debateId: string } | null>(
    null
  );
  const requestedKey = requestedDebateId ? normId(requestedDebateId) : null;
  const heldId =
    held && normId(held.claimId) === normId(claimId) && held.requestedId === requestedKey ? held.debateId : null;

  const pick = pickClaimPageDebate({
    claimId,
    requestedId: requestedDebateId,
    debateRows: record.debateRows,
    debatesSettled,
    // A failed lookup falls back like an unrelated id.
    requestedRow: requested.isError ? null : requested.data,
    heldId,
  });

  const pickedId = pick.status === 'debate' ? normId(pick.row.entityId) : null;
  React.useEffect(() => {
    if (pickedId && pickedId !== heldId) setHeld({ claimId, requestedId: requestedKey, debateId: pickedId });
  }, [claimId, heldId, pickedId, requestedKey]);

  const claimRow = useQuery({
    queryKey: ['claim-page', 'claim-row', normId(claimId), normId(spaceId)],
    enabled: pick.status === 'none',
    queryFn: async ({ signal }) => {
      const rows = await fetchExploreRowsByIds([claimId], signal, new Map([[normId(claimId), [spaceId]]]));
      return rows[0] ?? null;
    },
    staleTime: 60_000,
  });

  const leftRow = pick.status === 'debate' ? pick.row : pick.status === 'none' ? (claimRow.data ?? null) : null;
  const labelSpaceIds = React.useMemo(() => (leftRow ? [leftRow.spaceId] : []), [leftRow]);
  const { labelsById } = useSpaceLabels(labelSpaceIds);

  const left = React.useMemo<ClaimPageLeft | null>(() => {
    if (!leftRow) return null;
    return {
      kind: pick.status === 'debate' ? 'debate' : 'claim',
      item: toExploreFeedItem(leftRow, spaceLabel(labelsById, leftRow.spaceId)),
    };
  }, [labelsById, leftRow, pick.status]);

  return {
    entity,
    title: entity?.name ?? null,
    isEntityLoading: isEntityLoading && !entity,
    left,
    /** Nothing to draw on the left yet (the first page of debates, a lookup, or the claim's row). */
    isLeftLoading: left === null && (pick.status === 'pending' || claimRow.isLoading),
    /** The claim has no row to draw: missing from the graph, or its lookup failed. */
    isLeftMissing: left === null && pick.status === 'none' && (claimRow.isError || claimRow.data === null),
    debateRows: record.debateRows,
    /** The left debate's id, which Related debates leaves out. */
    leftDebateId: pick.status === 'debate' ? pick.row.entityId : null,
  };
}
