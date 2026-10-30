import { type DebateLobbyView, dashlessId } from '../../api';

/**
 * A live debate's watcher count for its debaters' room (GEO-3138), from the debate read and
 * `debate.lobby_watchers_changed`, whichever came last. Nothing fetches it.
 */
export const debateWatcherCountKey = (debateId: string) => ['debates', 'lobby-watchers', dashlessId(debateId)] as const;

export type LobbyWatchersChanged = { lobbyId: string; debateId: string; watcherCount: number };

export function parseLobbyWatchersChanged(payload: {
  lobby_id?: unknown;
  debate_id?: unknown;
  watcher_count?: unknown;
}): LobbyWatchersChanged | null {
  const { lobby_id: lobbyId, debate_id: debateId, watcher_count: count } = payload;
  if (typeof lobbyId !== 'string' || typeof debateId !== 'string') return null;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null;
  return { lobbyId: dashlessId(lobbyId), debateId: dashlessId(debateId), watcherCount: count };
}

/** The lobby view with one pair's count set; the same view when no pair is watching that debate. */
export function withPairWatcherCount<T extends Pick<DebateLobbyView, 'debate_pairs'>>(
  view: T,
  debateId: string,
  watcherCount: number
): T {
  const pairs = view.debate_pairs;
  if (!pairs) return view;
  const id = dashlessId(debateId);
  let changed = false;
  const next = pairs.map(pair => {
    if (!pair.watch || dashlessId(pair.watch.debate_id) !== id || pair.watch.watcher_count === watcherCount)
      return pair;
    changed = true;
    return { ...pair, watch: { ...pair.watch, watcher_count: watcherCount } };
  });
  return changed ? { ...view, debate_pairs: next } : view;
}
