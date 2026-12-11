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
  /** Under the card's buttons when Enter now didn't get in and geo-chat said nothing more. */
  enterRefused: 'Couldn’t get you in. Try again.',
} as const;

/**
 * When the lobby opens, while a host is in its room before then (GEO-4010); `null` once the view
 * says it's open, and for everyone else. Only the server's view sets it, never the clock. The page always provides it, so the room keeps its tree as the door opens.
 */
export const LobbyBeforeOpenContext = React.createContext<string | null>(null);

export function useLobbyBeforeOpen() {
  return React.useContext(LobbyBeforeOpenContext);
}

/**
 * "Only hosts can get in until it opens · Opens at 6:50 PM · in 25 min". From `opens_at` on, just
 * the only-hosts part: the view flips to open just after, and the line never counts down past it,
 * nor leaves the header blank while the Live pill waits for that view.
 */
export function beforeOpenNote(opensAt: string, now: number): string {
  const at = Date.parse(opensAt);
  if (Number.isNaN(at) || at <= now) return LOBBY_BEFORE_OPEN_COPY.onlyHosts;
  return `${LOBBY_BEFORE_OPEN_COPY.onlyHosts} · ${notYetOpenLabel({ opens_at: opensAt }, now)}`;
}

/** The room header's line for a host in before it opens. */
export function LobbyBeforeOpenNote({ opensAt }: { opensAt: string }) {
  const now = useMinuteNow();
  return (
    <Text as="p" variant="footnote" color="grey-04" data-testid="lobby-before-open-note">
      {beforeOpenNote(opensAt, now)}
    </Text>
  );
}
