'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import { GeoChatRequestError } from '~/core/debates/api';
import { debateQueryKeys, useGeoChatAuth } from '~/core/debates/hooks';
import { lobbyErrorMessage } from '~/core/debates/lobbies/lobby-format';
import { sameId } from '~/core/debates/rooms/room-presence';

import { type SpaceCallsResponse, deleteSpaceCall } from '../api';
import { spaceCallKeys } from '../query-keys';

export const DELETE_CALL_FAILED = 'Could not delete the call. Try again.';

/** geo-chat without the route: 404 for an unknown path, 405 as `GET` on this one exists; neither has a code. */
export function isDeleteCallMissing(error: unknown) {
  return error instanceof GeoChatRequestError && error.code === null && (error.status === 404 || error.status === 405);
}

export function deleteCallErrorMessage(error: unknown): string {
  if (isDeleteCallMissing(error)) return 'Deleting a call isn’t available yet. Try again later.';
  if (error instanceof GeoChatRequestError) {
    switch (error.code) {
      case 'call_already_open':
        return 'This call is already open. Join it and end it instead.';
      case 'call_ended':
        return 'This call has already ended, so it can’t be deleted.';
      case 'call_schedule_unreadable':
        return 'The call wasn’t deleted because its series’ schedule can’t be read. Fix the schedule, then delete the call.';
      case 'call_editor_required':
        return 'Only editors of this space can delete its calls.';
      case 'call_not_found':
        return 'This call no longer exists.';
    }
  }
  return lobbyErrorMessage(error, DELETE_CALL_FAILED, 'call');
}

export function withoutCall(list: SpaceCallsResponse, callId: string): SpaceCallsResponse {
  return { ...list, calls: list.calls.filter(call => !sameId(call.call_id, callId)) };
}

/** Deletes one upcoming call (GEO-3885): off every list, and its page shows it cancelled. */
export function useDeleteSpaceCall(spaceId: string) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const queryClient = useQueryClient();
  const listKey = spaceCallKeys.list(spaceId);

  return useMutation({
    mutationFn: (callId: string) => deleteSpaceCall(callId, getPrivyIdentityToken, accountKey),
    onSuccess: async (view, callId) => {
      const viewKey = debateQueryKeys.lobby(accountKey, callId);
      // A read already in flight may predate the delete.
      await Promise.all([
        queryClient.cancelQueries({ queryKey: listKey }),
        queryClient.cancelQueries({ queryKey: viewKey, exact: true }),
      ]);
      queryClient.setQueryData(viewKey, view);
      queryClient.setQueriesData<SpaceCallsResponse>({ queryKey: listKey }, list =>
        list ? withoutCall(list, callId) : list
      );
      void queryClient.invalidateQueries({ queryKey: listKey });
    },
    onError: (error, callId) => {
      if (!(error instanceof GeoChatRequestError) || (error.status !== 409 && error.code !== 'call_not_found')) return;
      // It opened, ended or went meanwhile: show what it is now.
      void queryClient.invalidateQueries({ queryKey: listKey });
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.lobby(accountKey, callId), exact: true });
    },
  });
}
