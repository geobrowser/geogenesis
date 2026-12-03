'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
  type DebateLobbyGuestLobby,
  type DebateLobbyGuestView,
  type DebateLobbyView,
  dashlessId,
  getDebateLobby,
  getDebateLobbyGuestView,
} from '~/core/debates/api';
import { debateQueryKeys, debateQueryNetworkOptions, useGeoChatAuth } from '~/core/debates/hooks';
import { guestViewQueryKey } from '~/core/debates/lobbies/lobby-guest-hooks';

/** Outside `debates`, so a gateway reconnect does not re-read every call card in a channel. */
export const callCardViewKey = (accountKey: string | null, callId: string) =>
  ['call-card-view', accountKey, dashlessId(callId)] as const;

/**
 * An ended call's view for its card in #general, member or guest. Read once: an ended call's
 * people do not change. Starts from the call page's own read when that saw the call ended.
 */
export function useCallCardView(callId: string, enabled: boolean) {
  const { ready, authenticated, accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const queryClient = useQueryClient();
  const viewer = authenticated ? accountKey : null;

  return useQuery<DebateLobbyGuestLobby>({
    ...debateQueryNetworkOptions,
    queryKey: callCardViewKey(viewer, callId),
    queryFn: async ({ signal }) =>
      authenticated
        ? getDebateLobby(dashlessId(callId), getPrivyIdentityToken, accountKey, signal)
        : (await getDebateLobbyGuestView(dashlessId(callId), signal)).lobby,
    initialData: () => {
      const cached = authenticated
        ? queryClient.getQueryData<DebateLobbyView>(debateQueryKeys.lobby(accountKey, callId))
        : queryClient.getQueryData<DebateLobbyGuestView>(guestViewQueryKey(callId))?.lobby;
      // Before the call ends, its view may name a host the ended call does not have.
      return cached?.call?.status === 'ended' ? cached : undefined;
    },
    staleTime: Infinity,
    enabled: enabled && ready && Boolean(callId),
  });
}
