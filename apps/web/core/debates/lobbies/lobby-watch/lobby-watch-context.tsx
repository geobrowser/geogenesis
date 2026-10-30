'use client';

import * as React from 'react';

import { type DebateLobbyPair, dashlessId } from '../../api';
import type { LobbyWatchGoneReason } from './lobby-watch-api';

/** Why watching stopped by itself, as the lobby tells the watcher. */
export type LobbyWatchEnd = 'debate_ended' | 'unavailable' | 'disabled' | 'removed' | 'banned' | 'lobby_ended';

/** A heartbeat's reason as the notice reads it; `null` hangs up quietly. */
export function watchEndFor(reason: LobbyWatchGoneReason): LobbyWatchEnd | null {
  switch (reason) {
    case 'debate_ended':
    case 'disabled':
    case 'removed':
    case 'banned':
    case 'lobby_ended':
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
  stop: (reason?: LobbyWatchEnd | null) => void;
  /** Set when watching stopped by itself, until dismissed or the next watch. */
  ended: LobbyWatchEnd | null;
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
 * Holds which live debate this tab watches. Watching stops with a `debate_ended` notice when the
 * pair's debate is no longer watchable in the lobby's view, and quietly when the room stops
 * offering it or the viewer loses their seat.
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
  const [watchingDebateId, setWatchingDebateId] = React.useState<string | null>(null);
  const [ended, setEnded] = React.useState<LobbyWatchEnd | null>(null);

  const watch = React.useCallback((pair: DebateLobbyPair) => {
    const debateId = pairWatchDebateId(pair);
    if (!debateId) return;
    setEnded(null);
    setWatchingDebateId(debateId);
  }, []);
  const stop = React.useCallback((reason?: LobbyWatchEnd | null) => {
    setWatchingDebateId(null);
    setEnded(reason ?? null);
  }, []);
  const dismissEnded = React.useCallback(() => setEnded(null), []);

  const live = findWatchedPair(pairs, watchingDebateId) !== undefined;
  if (watchingDebateId !== null && (!enabled || seat === null || !live)) {
    setWatchingDebateId(null);
    setEnded(enabled && seat !== null ? 'debate_ended' : null);
  }

  const value = React.useMemo<LobbyWatch>(
    () => ({ enabled, lobbyId, seat, watchingDebateId, watch, stop, ended, dismissEnded }),
    [enabled, lobbyId, seat, watchingDebateId, watch, stop, ended, dismissEnded]
  );
  return <LobbyWatchContext.Provider value={value}>{children}</LobbyWatchContext.Provider>;
}

function noop() {}
