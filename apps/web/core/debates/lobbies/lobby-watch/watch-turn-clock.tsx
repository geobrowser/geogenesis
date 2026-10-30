'use client';

import { Text } from '~/design-system/text';

import type { Debate } from '../../api';
import { formatCountdownClock, useServerNow } from '../../matchmaking/use-request-countdown';

export const WATCH_TURN_CLOCK_COPY = { turnEndsIn: 'Turn ends in' } as const;

/** The current turn's time left, read off the server's clock. Nothing between turns. */
export function WatchTurnClock({ debate }: { debate: Pick<Debate, 'status' | 'turn_ends_at'> }) {
  const now = useServerNow(1_000);
  const endsAt = debate.turn_ends_at ? Date.parse(debate.turn_ends_at) : NaN;
  if (debate.status !== 'in_progress' || !Number.isFinite(endsAt) || endsAt <= now) return null;
  return (
    <Text as="p" variant="footnote" color="grey-04" className="tabular-nums" data-testid="watch-turn-clock">
      {WATCH_TURN_CLOCK_COPY.turnEndsIn} {formatCountdownClock(endsAt - now)}
    </Text>
  );
}
