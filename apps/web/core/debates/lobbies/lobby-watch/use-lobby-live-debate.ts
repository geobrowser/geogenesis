'use client';

import { useQuery } from '@tanstack/react-query';

import { dashlessId } from '../../api';
import { useDebateGatewayScope } from '../../debate-gateway';
import { debateQueryKeys, useGeoChatAuth } from '../../hooks';
import { getLobbyLiveDebate } from './lobby-watch-api';

const GUEST_POLL_MS = 5_000;

/** Under the debate's detail key, so the gateway's `debate.state_changed`/`media_changed` refetch it. */
export const lobbyLiveDebateKey = (lobbyId: string, debateId: string) =>
  [...debateQueryKeys.debate(debateId), 'lobby-live', dashlessId(lobbyId)] as const;

/**
 * The watched debate as watchers see it (`GET …/live`). Signed-in watchers hear changes on the
 * debate scope, which admits them only once the watch has started; guests poll.
 */
export function useLobbyLiveDebate({
  lobbyId,
  debateId,
  watching,
  guest,
}: {
  lobbyId: string;
  debateId: string;
  watching: boolean;
  guest: boolean;
}) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const auth = guest ? null : { getPrivyIdentityToken, accountKey };
  useDebateGatewayScope({ scope: 'debate', debate_id: debateId }, watching && !guest, { watchOnly: true });
  return useQuery({
    queryKey: lobbyLiveDebateKey(lobbyId, debateId),
    queryFn: ({ signal }) => getLobbyLiveDebate(lobbyId, debateId, { auth, signal }),
    enabled: watching,
    refetchInterval: guest ? GUEST_POLL_MS : false,
    refetchIntervalInBackground: false,
    // The watch session reports the debate ending; this read's 404/409 says the same.
    retry: false,
    select: data => data.debate,
  });
}
