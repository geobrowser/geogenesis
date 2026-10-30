'use client';

import type { DebateLobbyPair } from '../../api';
import { HubPillButton } from '../../matchmaking/hub-pill-button';
import { sameId } from '../../rooms/room-presence';
import { pairWatchDebateId, useLobbyWatch } from './lobby-watch-context';
import { watchingLabel } from './lobby-watch-copy';

export const WATCH_PAIR_COPY = { watch: 'Watch', watching: 'Watching' } as const;

/**
 * A pair card's Watch action and watcher count (GEO-3138). Nothing where watching is off, for a
 * debate that can't be watched, or for the viewer's own debate.
 */
export function WatchPairButton({ pair, viewerId }: { pair: DebateLobbyPair; viewerId: string | null }) {
  const { enabled, seat, watchingDebateId, watch, stop } = useLobbyWatch();
  const debateId = pairWatchDebateId(pair);
  if (!enabled || !debateId || !pair.watch) return null;
  if (viewerId !== null && pair.people.some(person => sameId(person.user_id, viewerId))) return null;
  const watching = watchingDebateId === debateId;
  const count = pair.watch.watcher_count;
  return (
    <span className="flex shrink-0 items-center gap-2">
      {count > 0 ? <span className="text-footnote text-grey-04">{watchingLabel(count)}</span> : null}
      <HubPillButton
        variant={watching ? 'secondary' : 'primary'}
        size="compact"
        analyticsLabel={watching ? 'Lobby watch stop' : 'Lobby watch'}
        aria-pressed={watching}
        // Until the viewer is in the lobby (or listening, as a guest) there is no seat to watch from.
        disabled={seat === null}
        onClick={() => (watching ? stop() : watch(pair))}
      >
        {watching ? WATCH_PAIR_COPY.watching : WATCH_PAIR_COPY.watch}
      </HubPillButton>
    </span>
  );
}
