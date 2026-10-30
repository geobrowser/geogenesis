'use client';

import * as React from 'react';

import { type DebateLobbyPair, dashlessId } from '../../api';
import type { LobbyWatchGoneReason } from './lobby-watch-api';

/** Why watching stopped by itself, as the lobby tells the watcher. */
export type LobbyWatchEnd =
  | 'debate_ended'
  | 'unavailable'
  | 'disabled'
  | 'removed'
  | 'banned'
  | 'lobby_ended'
  /** Another tab or device took this person's watch or voice. */
  | 'elsewhere'
  | 'failed';

export type LobbyWatchEnded = { reason: LobbyWatchEnd; message: string | null };

/** A heartbeat's reason as the notice reads it; `null` hangs up quietly. */
export function watchEndFor(reason: LobbyWatchGoneReason): LobbyWatchEnd | null {
  switch (reason) {
    case 'debate_ended':
    case 'disabled':
    case 'removed':
    case 'banned':
    case 'lobby_ended':
    case 'elsewhere':
      return reason;
    // The page's own doing (another watch, leaving the lobby); `lapsed` restarts instead.
    case 'moved':
    case 'left_lobby':
    case 'lapsed':
      return null;
  }
}

/** What a watch is made with: the page's lobby connection, or the guest session it holds. */
export type LobbyWatchSeat =
  { kind: 'member'; connectionId: string } | { kind: 'guest'; guestSecret: string; admission: number };

export type LobbyWatch = {
  /** Watching is offered in this room: the flag is on and it is a lobby, not a call. */
  enabled: boolean;
  lobbyId: string;
  /** `null` while the viewer cannot watch yet (not joined, or a guest not listening). */
  seat: LobbyWatchSeat | null;
  /** The debate being watched, dashless. */
  watchingDebateId: string | null;
  watch: (pair: DebateLobbyPair) => void;
  /** With `debateId`, stops only while that debate is still the one watched. */
  stop: (reason?: LobbyWatchEnd | null, options?: { debateId?: string; message?: string }) => void;
  /** Set when watching stopped by itself, until dismissed or the next watch. */
  ended: LobbyWatchEnded | null;
  dismissEnded: () => void;
};

const NOT_WATCHING: LobbyWatch = {
  enabled: false,
  lobbyId: '',
  seat: null,
  watchingDebateId: null,
  watch: noop,
  stop: noop,
  ended: null,
  dismissEnded: noop,
};

const LobbyWatchContext = React.createContext<LobbyWatch>(NOT_WATCHING);

/** Nothing watched and no Watch action outside a lobby room that offers it. */
export function useLobbyWatch() {
  return React.useContext(LobbyWatchContext);
}

/** Lobby voice hangs up while this tab watches a debate (GEO-3138). */
export function useLobbyVoicePaused() {
  return React.useContext(LobbyWatchContext).watchingDebateId !== null;
}

/** The pair's watchable debate, dashless; `null` when it can't be watched. */
export function pairWatchDebateId(pair: Pick<DebateLobbyPair, 'watch'>) {
  return pair.watch ? dashlessId(pair.watch.debate_id) : null;
}

export function findWatchedPair(pairs: DebateLobbyPair[] | undefined, debateId: string | null) {
  if (!debateId) return undefined;
  return pairs?.find(pair => pairWatchDebateId(pair) === debateId);
}

/**
 * Which live debate this tab watches. Stops with a `debate_ended` notice when the pair's watch
 * disappears from the lobby view, and quietly when the flag is off or the seat goes.
 */
export function LobbyWatchProvider({
  enabled,
  lobbyId,
  seat,
  pairs,
  children,
}: {
  enabled: boolean;
  lobbyId: string;
  seat: LobbyWatchSeat | null;
  pairs: DebateLobbyPair[];
  children: React.ReactNode;
}) {
  const [{ watchingDebateId, ended }, setWatchState] = React.useState<{
    watchingDebateId: string | null;
    ended: LobbyWatchEnded | null;
  }>({ watchingDebateId: null, ended: null });

  const watch = React.useCallback((pair: DebateLobbyPair) => {
    const debateId = pairWatchDebateId(pair);
    if (debateId) setWatchState({ watchingDebateId: debateId, ended: null });
  }, []);
  const stop = React.useCallback(
    (reason?: LobbyWatchEnd | null, options?: { debateId?: string; message?: string }) =>
      setWatchState(current =>
        options?.debateId && current.watchingDebateId !== dashlessId(options.debateId)
          ? current
          : { watchingDebateId: null, ended: reason ? { reason, message: options?.message ?? null } : null }
      ),
    []
  );
  const dismissEnded = React.useCallback(
    () => setWatchState(current => (current.ended ? { ...current, ended: null } : current)),
    []
  );

  const live = findWatchedPair(pairs, watchingDebateId) !== undefined;
  if (watchingDebateId !== null && (!enabled || seat === null || !live)) {
    setWatchState({
      watchingDebateId: null,
      ended: enabled && seat !== null ? { reason: 'debate_ended', message: null } : null,
    });
  }

  const value = React.useMemo<LobbyWatch>(
    () => ({ enabled, lobbyId, seat, watchingDebateId, watch, stop, ended, dismissEnded }),
    [enabled, lobbyId, seat, watchingDebateId, watch, stop, ended, dismissEnded]
  );
  return <LobbyWatchContext.Provider value={value}>{children}</LobbyWatchContext.Provider>;
}

function noop() {}
