'use client';

import * as React from 'react';

import { DisconnectReason } from 'livekit-client';

import { GeoChatRequestError } from '../../api';
import { useGeoChatAuth } from '../../hooks';
import { useCurrentGeoChatUserId } from '../../use-current-geo-chat-user-id';
import { useVoiceOwnership } from '../../voice-owner';
import {
  type LobbyWatchCredentials,
  type LobbyWatchLease,
  leaveLobbyWatch,
  sendLobbyWatchHeartbeat,
  startLobbyWatch,
} from './lobby-watch-api';
import { type LobbyWatchEnd, type LobbyWatchSeat, watchEndFor } from './lobby-watch-context';

const HEARTBEAT_FALLBACK_S = 20;

export type LobbyWatchSessionState =
  | { status: 'starting' }
  | { status: 'watching'; lease: LobbyWatchLease }
  /** Another tab holds this person's voice, or connected as the same watcher. */
  | { status: 'elsewhere' }
  | { status: 'failed'; error: unknown };

export type LobbyWatchSession = {
  state: LobbyWatchSessionState;
  /** From the lease and its heartbeats; `null` before the first. */
  watcherCount: number | null;
  /** The LiveKit room went away after connecting. */
  onRoomDisconnected: (reason?: DisconnectReason) => void;
  /** Starts again: after a failure, or to take watching back from another tab. */
  retry: () => void;
};

/** Start refusals that mean the debate can't be watched any more, rather than a failed try. */
const NOT_WATCHABLE = new Set(['lobby_debate_not_found', 'lobby_debate_not_live', 'watch_own_debate']);

/**
 * One watch of a lobby's debate (GEO-3138): takes this person's voice across tabs, mints a watch
 * token right before connecting, heartbeats the lease, and leaves when it unmounts or the page
 * goes away. `onGone` hears why watching ended when it ends by itself.
 */
export function useLobbyWatchSession({
  lobbyId,
  debateId,
  seat,
  onGone,
}: {
  lobbyId: string;
  debateId: string;
  seat: LobbyWatchSeat;
  onGone: (reason: LobbyWatchEnd | null) => void;
}): LobbyWatchSession {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const userId = useCurrentGeoChatUserId();
  // The lease belongs to the seat and the account; a new token getter must not restart or leave it.
  const tokenRef = React.useRef(getPrivyIdentityToken);
  React.useEffect(() => {
    tokenRef.current = getPrivyIdentityToken;
  }, [getPrivyIdentityToken]);
  const credentials = React.useMemo<LobbyWatchCredentials>(
    () =>
      seat.kind === 'member'
        ? {
            kind: 'member',
            connectionId: seat.connectionId,
            getPrivyIdentityToken: (...args) => tokenRef.current(...args),
            accountKey,
          }
        : { kind: 'guest', guestSecret: seat.guestSecret, admission: seat.admission },
    [accountKey, seat]
  );
  const [state, setState] = React.useState<LobbyWatchSessionState>({ status: 'starting' });
  const [attempt, setAttempt] = React.useState(0);
  const [watcherCount, setWatcherCount] = React.useState<number | null>(null);
  const onGoneEvent = React.useEffectEvent(onGone);

  // One voice per person across tabs; a guest has nobody's voice to coordinate. Watching was asked
  // for, so it takes voice explicitly; yielding hangs up first.
  const member = seat.kind === 'member';
  const voice = useVoiceOwnership({
    userId: member ? userId : null,
    kind: 'watch',
    active: member,
    onYield: () => setState({ status: 'elsewhere' }),
  });
  const { takeOver } = voice;
  const [owned, setOwned] = React.useState(!member);
  React.useEffect(() => {
    if (!member) return;
    let cancelled = false;
    void takeOver().then(held => {
      if (cancelled) return;
      setOwned(held);
      if (!held) setState({ status: 'elsewhere' });
    });
    return () => {
      cancelled = true;
    };
  }, [attempt, member, takeOver]);
  const yielded = member && voice.ownership === 'elsewhere';

  // Whether a lease may be live, so there is something to leave.
  const startedRef = React.useRef(false);

  // Start (or renew) right before connecting: the token is only good for 60 s.
  React.useEffect(() => {
    if (!owned || yielded) return;
    let cancelled = false;
    setState({ status: 'starting' });
    startLobbyWatch(lobbyId, debateId, credentials)
      .then(lease => {
        if (cancelled) return;
        startedRef.current = true;
        setWatcherCount(lease.watcher_count);
        setState({ status: 'watching', lease });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof GeoChatRequestError && error.code && NOT_WATCHABLE.has(error.code)) {
          return onGoneEvent('debate_ended');
        }
        if (error instanceof GeoChatRequestError && error.code === 'lobby_banned') return onGoneEvent('banned');
        if (error instanceof GeoChatRequestError && error.code === 'watch_disabled') return onGoneEvent('disabled');
        setState({ status: 'failed', error });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, credentials, debateId, lobbyId, owned, yielded]);

  const restart = React.useCallback(() => setAttempt(value => value + 1), []);

  // Only `lapsed` starts again; every other reason hangs up.
  const answerHeartbeat = React.useEffectEvent((alive: boolean, reason: Parameters<typeof watchEndFor>[0] | null) => {
    if (alive) return;
    if (reason === 'lapsed' || reason === null) return restart();
    onGoneEvent(watchEndFor(reason));
  });

  const watching = state.status === 'watching';
  const interval = watching ? state.lease.heartbeat_interval_seconds : HEARTBEAT_FALLBACK_S;
  React.useEffect(() => {
    if (!watching) return;
    const timer = window.setInterval(
      () => {
        sendLobbyWatchHeartbeat(lobbyId, debateId, credentials)
          .then(beat => {
            if (beat.watcher_count !== null) setWatcherCount(beat.watcher_count);
            answerHeartbeat(beat.alive, beat.reason);
          })
          // A failed heartbeat is retried on the next tick; the lease outlives a few.
          .catch(() => undefined);
      },
      Math.max(5, interval) * 1_000
    );
    return () => window.clearInterval(timer);
  }, [credentials, debateId, interval, lobbyId, watching]);

  // Leave when the panel closes, the seat changes, or the page goes away; not between a lapse and
  // its restart, which renews the same lease.
  React.useEffect(() => {
    const leave = () => {
      if (!startedRef.current) return;
      startedRef.current = false;
      void leaveLobbyWatch(lobbyId, debateId, credentials, true).catch(() => undefined);
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [credentials, debateId, lobbyId]);

  // The room is gone: another tab took the identity, or the sweep removed it. A heartbeat says which.
  const onRoomDisconnected = React.useCallback(
    (reason?: DisconnectReason) => {
      if (reason === DisconnectReason.DUPLICATE_IDENTITY) return setState({ status: 'elsewhere' });
      sendLobbyWatchHeartbeat(lobbyId, debateId, credentials)
        .then(beat => (beat.alive ? restart() : answerHeartbeat(false, beat.reason)))
        .catch(() => setState({ status: 'failed', error: null }));
    },
    [credentials, debateId, lobbyId, restart]
  );

  return { state, watcherCount, onRoomDisconnected, retry: restart };
}
