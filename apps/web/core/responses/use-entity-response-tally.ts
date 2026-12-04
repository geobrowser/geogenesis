'use client';

import { useQuery } from '@tanstack/react-query';

import { Effect } from 'effect';

import { useAuthResolving } from '~/core/hooks/use-auth-resolving';
import { useEntityResponse } from '~/core/hooks/use-entity-vote';
import { getEntityResponseCounts, getUserEntityResponse } from '~/core/io/queries';
import {
  type ActiveResponseDirection,
  entityResponseCountsQueryKey,
  resolveEntityResponseKind,
  userEntityResponseQueryKey,
} from '~/core/responses/entity-response';
import { usePendingActionIntent } from '~/core/state/pending-actions';
import { useQueryEntity } from '~/core/sync/use-store';
import { resolveEntitySpaceId } from '~/core/utils/space/entity-home-space';

const ENTITY_RESPONSE_OBJECT_TYPE = 0;

export type ResponseTally = { positive: number; negative: number; total: number };

/**
 * Served counts with the viewer's unconfirmed response swapped in for their served one. `optimistic`
 * undefined means nothing is pending; null means a pending clear.
 */
export function effectiveResponseCounts(
  counts: { positive: number; negative: number } | null | undefined,
  served: ActiveResponseDirection | null | undefined,
  optimistic: ActiveResponseDirection | null | undefined
): ResponseTally {
  const delta = (side: ActiveResponseDirection) =>
    optimistic === undefined ? 0 : (optimistic === side ? 1 : 0) - (served === side ? 1 : 0);
  const positive = Math.max(0, (counts?.positive ?? 0) + delta('positive'));
  const negative = Math.max(0, (counts?.negative ?? 0) + delta('negative'));
  return { positive, negative, total: positive + negative };
}

/** The id a vote pressed before the personal space exists is queued under (see EntityVoteButtons). */
export const entityVoteActionId = (entityId: string, spaceId: string) => `entity-vote:${entityId}:${spaceId}`;

/**
 * An entity's agree/disagree (or up/down) tally as its vote buttons show it: the same queries, the same
 * optimistic and queued vote. Device votes (signed out) are not counted, as in the buttons.
 */
export function useEntityResponseTally({ entityId, spaceId: requestedSpaceId }: { entityId: string; spaceId: string }) {
  const { entity, isLoading: isLoadingEntity } = useQueryEntity({ id: entityId, includeDeleted: true });
  const spaceId = resolveEntitySpaceId(entity, requestedSpaceId);
  const responseKind = resolveEntityResponseKind(entity);
  const kind = responseKind ?? 'stance';
  const { optimisticResponse, personalSpaceId } = useEntityResponse({
    entityId,
    entityName: entity?.name,
    spaceId,
    responseKind,
  });
  const enabled = !isLoadingEntity && responseKind !== null;
  const { data: counts, isLoading } = useQuery<{ positive: number; negative: number } | null>({
    queryKey: entityResponseCountsQueryKey(entityId, spaceId, ENTITY_RESPONSE_OBJECT_TYPE, kind),
    queryFn: () => Effect.runPromise(getEntityResponseCounts(entityId, spaceId, kind, ENTITY_RESPONSE_OBJECT_TYPE)),
    enabled,
    staleTime: 30_000,
  });
  const { data: served } = useQuery({
    queryKey: userEntityResponseQueryKey(personalSpaceId, entityId, spaceId, ENTITY_RESPONSE_OBJECT_TYPE, kind),
    queryFn: async () => {
      if (!personalSpaceId) return null;
      return Effect.runPromise(
        getUserEntityResponse(personalSpaceId, entityId, spaceId, kind, ENTITY_RESPONSE_OBJECT_TYPE)
      );
    },
    enabled: enabled && !!personalSpaceId,
    staleTime: 30_000,
  });
  const queuedIntent = usePendingActionIntent(entityVoteActionId(entityId, spaceId));
  const queued: ActiveResponseDirection | undefined =
    queuedIntent === 'positive' || queuedIntent === 'negative' ? queuedIntent : undefined;
  const authResolving = useAuthResolving();
  const pending = !authResolving && queued !== undefined ? queued : optimisticResponse;
  return {
    ...effectiveResponseCounts(counts, served, pending),
    loading: isLoadingEntity || (enabled && isLoading),
  };
}
