'use client';

import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import { type Query, useMutation, useQueryClient } from '@tanstack/react-query';

import { Effect } from 'effect';

import { buildDeleteCallOps } from '~/core/community-calls/call-ops';
import { CALL_SCHEMA } from '~/core/community-calls/constants';
import { type DebateLobbyView, GeoChatRequestError, dashlessId } from '~/core/debates/api';
import { debateQueryKeys, useGeoChatAuth } from '~/core/debates/hooks';
import { sameId } from '~/core/debates/rooms/room-presence';
import { usePublish } from '~/core/hooks/use-publish';
import { ID } from '~/core/id';
import { getEntity, getRelationsByFromEntityId } from '~/core/io/queries';

import { type SpaceCallsResponse, refreshCallSeries } from '../api';
import { spaceCallKeys } from '../query-keys';
import { isPreOpenCallView } from '../space-calls-patch';
import { useDeletedCallSchedules, useHideRemovedCallSeries, useShowRemovedCallSeries } from './removed-series';
import { type ScheduleOutcome, readScheduleOutcome } from './schedule-outcome';

/** geo-chat's refusal of a removal for a series only another space has; a missing route has no code. */
export function isSeriesOfAnotherSpace(error: unknown) {
  return error instanceof GeoChatRequestError && error.code === 'call_series_not_found';
}

/** The series' schedule in this space, `''` when unset there, `null` when the graph has no such entity. */
async function readSchedule(seriesId: string, spaceId: string) {
  const entity = await Effect.runPromise(getEntity(seriesId, spaceId));
  if (!entity) return null;
  const value = entity.values.find(
    v => v.property.id === CALL_SCHEMA.MEETING_TIME_PROPERTY && sameId(v.spaceId, spaceId)
  );
  return value?.value.trim() ?? '';
}

/**
 * Deletes a series from the graph (GEO-3885). `makeProposal` succeeds even when auto-execute failed, so
 * the chain is read: only an executed deletion hides the series or tells geo-chat.
 */
export function useDeleteCallSeries(spaceId: string) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const queryClient = useQueryClient();
  const { makeProposal } = usePublish();
  const hideSeries = useHideRemovedCallSeries(spaceId);
  const showSeries = useShowRemovedCallSeries(spaceId);
  const { isDeleted, record } = useDeletedCallSchedules(spaceId);

  const hide = (seriesId: string, schedule: string | null) => {
    const lists = queryClient.getQueriesData<SpaceCallsResponse>({ queryKey: spaceCallKeys.list(spaceId) });
    const listed = lists.map(([, list]) => list?.series?.find(row => sameId(row.series_id, seriesId))?.schedule);
    hideSeries(
      seriesId,
      [schedule, ...listed].filter((known): known is string => Boolean(known))
    );
  };

  return useMutation({
    mutationFn: async ({ seriesId, name }: { seriesId: string; name: string }): Promise<ScheduleOutcome> => {
      const schedule = await readSchedule(seriesId, spaceId);
      // Nothing left to delete in this space: another proposal would only repeat the unsets.
      if (schedule === '' || (schedule && isDeleted(seriesId, schedule))) {
        hide(seriesId, schedule);
        return 'executed';
      }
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
      const outcome = await readScheduleOutcome({ spaceId, proposalId });
      if (outcome === 'executed') {
        if (schedule) record(seriesId, schedule);
        hide(seriesId, schedule);
      }
      return outcome;
    },
    onSuccess: async (outcome, { seriesId }) => {
      if (outcome !== 'executed') return;
      // A failed refresh is left to geo-chat's sweep; the series stays hidden here meanwhile.
      await refreshCallSeries(
        spaceId,
        { series_id: dashlessId(seriesId), removed: true },
        getPrivyIdentityToken,
        accountKey
      ).catch(error => {
        if (!isSeriesOfAnotherSpace(error)) return;
        // Deleting it here cannot end another space's series, so geo-chat still lists it.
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
