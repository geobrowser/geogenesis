'use client';

import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import { type Query, useMutation, useQueryClient } from '@tanstack/react-query';

import { Effect } from 'effect';

import { buildDeleteCallOps } from '~/core/community-calls/call-ops';
import { type DebateLobbyView, GeoChatRequestError, dashlessId } from '~/core/debates/api';
import { debateQueryKeys, useGeoChatAuth } from '~/core/debates/hooks';
import { usePublish } from '~/core/hooks/use-publish';
import { ID } from '~/core/id';
import { getRelationsByFromEntityId } from '~/core/io/queries';

import { refreshCallSeries } from '../api';
import { spaceCallKeys } from '../query-keys';
import { isPreOpenCallView } from '../space-calls-patch';
import { useForgetRemovedCallSeries, useHideRemovedCallSeries } from './removed-series';
import { type ScheduleOutcome, readScheduleOutcome } from './schedule-outcome';

/** geo-chat's refusal of a removal for a series only another space has; a missing route has no code. */
export function isSeriesOfAnotherSpace(error: unknown) {
  return error instanceof GeoChatRequestError && error.code === 'call_series_not_found';
}

/**
 * Deletes a series from the graph (GEO-3885). `makeProposal` succeeds even when auto-execute failed, so
 * the chain is read: only an executed deletion hides the series or tells geo-chat.
 */
export function useDeleteCallSeries(spaceId: string) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const queryClient = useQueryClient();
  const { makeProposal } = usePublish();
  const hideSeries = useHideRemovedCallSeries();
  const showSeries = useForgetRemovedCallSeries();

  return useMutation({
    mutationFn: async ({ seriesId, name }: { seriesId: string; name: string }): Promise<ScheduleOutcome> => {
      const existingBlockRelations = await Effect.runPromise(
        getRelationsByFromEntityId(seriesId, SystemIds.BLOCKS, spaceId)
      );
      const { values, relations } = buildDeleteCallOps({ entityId: seriesId, spaceId, name, existingBlockRelations });
      // Named up front, so the chain can be asked whether it executed.
      const proposalId = ID.createEntityId();
      let published = false;
      // Resolves after `onSuccess`; a failure calls `onError`, which the status bar has already shown.
      await makeProposal({
        values,
        relations,
        spaceId,
        name: `Delete ${name}`,
        proposalId,
        onSuccess: () => {
          published = true;
        },
      });
      if (!published) throw new Error('The series deletion was not published');
      return readScheduleOutcome({ spaceId, proposalId });
    },
    onSuccess: async (outcome, { seriesId }) => {
      if (outcome !== 'executed') return;
      hideSeries(seriesId);
      // A failed refresh is left to geo-chat's sweep; the series stays hidden here meanwhile.
      await refreshCallSeries(
        spaceId,
        { series_id: dashlessId(seriesId), removed: true },
        getPrivyIdentityToken,
        accountKey
      ).catch(error => {
        if (!isSeriesOfAnotherSpace(error)) return;
        // Deleting it here cannot end another space's series: it is still scheduled.
        showSeries(seriesId);
        throw error;
      });
      void queryClient.invalidateQueries({ queryKey: spaceCallKeys.list(spaceId) });
      void queryClient.invalidateQueries({
        queryKey: debateQueryKeys.lobbyRoot(accountKey),
        predicate: (query: Query) => isPreOpenCallView(query.state.data as DebateLobbyView | undefined, spaceId),
      });
    },
  });
}
