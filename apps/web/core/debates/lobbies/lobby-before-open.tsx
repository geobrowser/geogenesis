'use client';

import * as React from 'react';

import { Text } from '~/design-system/text';

import { notYetOpenLabel } from './lobby-format';
import { useMinuteNow } from './use-minute-now';

export const LOBBY_BEFORE_OPEN_COPY = {
  enterNow: 'Enter now',
  onlyHosts: 'Only hosts can get in until it opens',
  /** The empty room's one line for a host alone in it before it opens. */
  aloneBeforeOpen: 'You’re the only one here. Others can join when it opens.',
} as const;

/**
 * When the lobby opens, while a host is in its room before then (GEO-4010); `null` once it opens,
 * and for everyone else. The page always provides it, so the room keeps its tree as the door opens.
 */
export const LobbyBeforeOpenContext = React.createContext<string | null>(null);

export function useLobbyBeforeOpen() {
  return React.useContext(LobbyBeforeOpenContext);
}

/** setTimeout's longest delay; a longer one fires at once. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * `opensAt` until the clock reaches it, then `null`: the room reads as open from `opens_at`, not
 * from the refetch that lands just after, so the Live pill, the before-open line and the empty
 * room's line all change together.
 */
export function useUntilOpening(opensAt: string | null): string | null {
  const at = opensAt === null ? Number.NaN : Date.parse(opensAt);
  const [now, setNow] = React.useState(() => Date.now());

  React.useEffect(() => {
    if (Number.isNaN(at)) return;
    // Scheduled even when already past, so a stale `now` catches up.
    const until = Math.max(at - Date.now(), 0);
    const timeout = setTimeout(() => setNow(Math.max(Date.now(), at)), Math.min(until, MAX_TIMEOUT_MS));
    return () => clearTimeout(timeout);
  }, [at]);

  return opensAt !== null && !(now >= at) ? opensAt : null;
}

/**
 * "Only hosts can get in until it opens · Opens at 6:50 PM · in 25 min", or `null` from `opens_at`
 * on: the view flips to open just after, and the line never counts down past it.
 */
export function beforeOpenNote(opensAt: string, now: number): string | null {
  const at = Date.parse(opensAt);
  if (Number.isNaN(at)) return LOBBY_BEFORE_OPEN_COPY.onlyHosts;
  if (at <= now) return null;
  return `${LOBBY_BEFORE_OPEN_COPY.onlyHosts} · ${notYetOpenLabel({ opens_at: opensAt }, now)}`;
}

/** The room header's line for a host in before it opens. */
export function LobbyBeforeOpenNote({ opensAt }: { opensAt: string }) {
  const now = useMinuteNow();
  const note = beforeOpenNote(opensAt, now);
  if (!note) return null;
  return (
    <Text as="p" variant="footnote" color="grey-04" data-testid="lobby-before-open-note">
      {note}
    </Text>
  );
}
