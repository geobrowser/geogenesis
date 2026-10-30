'use client';

import * as React from 'react';

import { useFeatureFlag } from '~/core/state/feature-flags';

import type { LobbyPresenceState } from '../hooks';
import { LobbyChatPanel } from '../lobby-chat/lobby-chat-panel';
import type { useLobbyGuestSession } from '../lobby-guest-hooks';
import { useIsLobbyGuest } from '../lobby-guest-hooks';
import type { LobbyPageView } from '../lobby-view';
import { LobbyWatchProvider, type LobbyWatchSeat, useLobbyWatch } from './lobby-watch-context';
import { LobbyWatchEndedNotice, LobbyWatchStage } from './lobby-watch-stage';

/**
 * Watching and chat for a lobby's room (GEO-3138), behind `lobbyWatching`. Lobbies only: a call's
 * room is drawn by `CallRoom`, which never mounts this.
 */
export function LobbyWatchRoom({
  lobby,
  state,
  voice,
  guestSession,
  children,
}: {
  lobby: LobbyPageView;
  state: LobbyPresenceState;
  voice: { connectionId: string };
  guestSession: ReturnType<typeof useLobbyGuestSession>;
  children: React.ReactNode;
}) {
  const enabled = useFeatureFlag('lobbyWatching');
  const guest = useIsLobbyGuest();
  const joined = state.status === 'joined';
  const guestState = guestSession.state;
  const guestSecret = guestState.status === 'listening' ? guestState.session.guest_secret : null;
  const admission = guestState.status === 'listening' ? guestState.session.admission : null;
  const connectionId = voice.connectionId;
  const seat = React.useMemo<LobbyWatchSeat | null>(() => {
    if (guest) return guestSecret !== null && admission !== null ? { kind: 'guest', guestSecret, admission } : null;
    return joined ? { kind: 'member', connectionId } : null;
  }, [admission, connectionId, guest, guestSecret, joined]);

  return (
    <LobbyWatchProvider enabled={enabled} lobbyId={lobby.lobby_id} seat={seat} pairs={lobby.debate_pairs ?? []}>
      {children}
    </LobbyWatchProvider>
  );
}

/** What the room shell draws for watching and chat; nothing with the flag off. */
export function useLobbyWatchSlots(lobby: LobbyPageView): { chat?: React.ReactNode; abovePeople?: React.ReactNode } {
  const { enabled } = useLobbyWatch();
  if (!enabled) return {};
  return {
    chat: (
      <LobbyChatPanel lobby={lobby} target={{ kind: 'lobby', lobbyId: lobby.lobby_id }} className="min-h-0 flex-1" />
    ),
    abovePeople: (
      <>
        <LobbyWatchEndedNotice />
        <LobbyWatchStage lobby={lobby} />
      </>
    ),
  };
}
