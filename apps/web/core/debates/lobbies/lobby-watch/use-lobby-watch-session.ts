'use client';

import * as React from 'react';

import { DisconnectReason } from 'livekit-client';

import { GeoChatRequestError } from '../../api';
import { useGeoChatAuth } from '../../hooks';
import { useCurrentGeoChatUserId } from '../../use-current-geo-chat-user-id';
import { useVoiceOwnership } from '../../voice-owner';
import { lobbyErrorMessage } from '../lobby-format';
import {
  type LobbyWatchCredentials,
  type LobbyWatchLease,
  leaveLobbyWatch,
  sendLobbyWatchHeartbeat,
  startLobbyWatch,
} from './lobby-watch-api';
import { type LobbyWatchEnd, type LobbyWatchSeat, watchEndFor } from './lobby-watch-context';
import { LOBBY_WATCH_COPY } from './lobby-watch-copy';

const HEARTBEAT_FALLBACK_S = 20;

export type LobbyWatchSessionState = { status: 'starting' } | { status: 'watching'; lease: LobbyWatchLease };

export type LobbyWatchSession = {
  state: LobbyWatchSessionState;
  /** From the lease and its heartbeats; `null` before the first. */
  watcherCount: number | null;
  /** The LiveKit room went away after connecting. */
  onRoomDisconnected: (reason?: DisconnectReason) => void;
};

/** Start refusals that mean the debate can't be watched any more, rather than a failed try. */
const NOT_WATCHABLE = new Set(['lobby_debate_not_found', 'lobby_debate_not_live', 'watch_own_debate']);

/**
 * One watch of a lobby's debate: holds the voice lock, mints the token right before connecting,
 * heartbeats the lease and leaves on unmount or pagehide. Every way it ends, a failure included,
 * goes to `onGone` once, so lobby voice is never held paused by a watch that isn't watching.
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
  onGone: (reason: LobbyWatchEnd | null, message?: string) => void;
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
  // Renews the lease after a lapse; voice is taken once per session, never again by a renewal.
  const [attempt, setAttempt] = React.useState(0);
  const [watcherCount, setWatcherCount] = React.useState<number | null>(null);
  // Ended from effects and from LiveKit and voice-lock callbacks alike.
  const onGoneRef = React.useRef(onGone);
  React.useEffect(() => {
    onGoneRef.current = onGone;
  }, [onGone]);

  // One voice per person across tabs; a guest has nobody's voice to coordinate. Watching was asked
  // for, so it takes voice explicitly; yielding hangs up first.
  const member = seat.kind === 'member';
  // Whether a lease may be live, so there is something to leave.
  const startedRef = React.useRef(false);
  // Lapses in a row with no live heartbeat between: a second means another tab or device holds it.
  const lapsesRef = React.useRef(0);
  // Set once this session has ended or unmounted; nothing after that may start, renew or end it.
  const goneRef = React.useRef(false);
  const [gone, setGone] = React.useState(false);
  React.useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
    };
  }, []);
  const end = React.useCallback((reason: LobbyWatchEnd | null, message?: string) => {
    if (goneRef.current) return;
    goneRef.current = true;
    setGone(true);
    onGoneRef.current(reason, message);
  }, []);
  // The lease moved to another tab or device; it is theirs to leave.
  const endForElsewhere = React.useCallback(() => {
    startedRef.current = false;
    end('elsewhere');
  }, [end]);
  const voice = useVoiceOwnership({
    userId: member ? userId : null,
    kind: 'watch',
    active: member,
    onYield: () => endForElsewhere(),
  });
  const { takeOver } = voice;
  const [owned, setOwned] = React.useState(!member);
  React.useEffect(() => {
    if (!member) return;
    let cancelled = false;
    void takeOver().then(held => {
      if (cancelled) return;
      setOwned(held);
      if (!held) endForElsewhere();
    });
    return () => {
      cancelled = true;
    };
  }, [endForElsewhere, member, takeOver]);
  const yielded = member && voice.ownership === 'elsewhere';

  // Start (or renew) right before connecting: the token is only good for 60 s.
  React.useEffect(() => {
    if (!owned || yielded || gone) return;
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
          return end('debate_ended');
        }
        if (error instanceof GeoChatRequestError && error.code === 'lobby_banned') return end('banned');
        if (error instanceof GeoChatRequestError && error.code === 'watch_disabled') return end('disabled');
        end('failed', lobbyErrorMessage(error, LOBBY_WATCH_COPY.failed));
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, credentials, debateId, end, gone, lobbyId, owned, yielded]);

  const restart = React.useCallback(() => setAttempt(value => value + 1), []);

  // Only `lapsed` starts again, once in a row; every other reason hangs up.
  const answerHeartbeat = React.useEffectEvent((alive: boolean, reason: Parameters<typeof watchEndFor>[0] | null) => {
    if (goneRef.current || yielded) return;
    if (alive) {
      lapsesRef.current = 0;
      return;
    }
    if (reason === 'lapsed' || reason === null) {
      lapsesRef.current += 1;
      return lapsesRef.current > 1 ? endForElsewhere() : restart();
    }
    end(watchEndFor(reason));
  });

  const watching = state.status === 'watching' && !gone;
  const interval = watching ? state.lease.heartbeat_interval_seconds : HEARTBEAT_FALLBACK_S;
  React.useEffect(() => {
    if (!watching) return;
    // An answer landing after this lease's effect is gone (another debate, a renewal) is not this watch's.
    let cancelled = false;
    const timer = window.setInterval(
      () => {
        sendLobbyWatchHeartbeat(lobbyId, debateId, credentials)
          .then(beat => {
            if (cancelled) return;
            if (beat.watcher_count !== null) setWatcherCount(beat.watcher_count);
            answerHeartbeat(beat.alive, beat.reason);
          })
          // A failed heartbeat is retried on the next tick; the lease outlives a few.
          .catch(() => undefined);
      },
      Math.max(5, interval) * 1_000
    );
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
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
      if (goneRef.current) return;
      if (reason === DisconnectReason.DUPLICATE_IDENTITY) return endForElsewhere();
      sendLobbyWatchHeartbeat(lobbyId, debateId, credentials)
        .then(beat => {
          if (goneRef.current) return;
          if (beat.alive) restart();
          else answerHeartbeat(false, beat.reason);
        })
        .catch(() => end('failed'));
    },
    [credentials, debateId, end, endForElsewhere, lobbyId, restart]
  );

  return { state, watcherCount, onRoomDisconnected };
}
