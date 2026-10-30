'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useFeatureFlag } from '~/core/state/feature-flags';

import { watchingLabel } from './lobby-watch-copy';
import { debateWatcherCountKey } from './lobby-watchers-state';

type Props = { debateId: string; className?: string };

/**
 * "N watching" in a debater's room (GEO-3138), as `debate.lobby_watchers_changed` last said it.
 * Debaters don't see the watchers' chat, only this. Nothing until a count arrives, or for none.
 */
export function DebateWatcherCount(props: Props) {
  return useFeatureFlag('lobbyWatching') ? <WatcherCount {...props} /> : null;
}

function WatcherCount({ debateId, className }: Props) {
  const queryClient = useQueryClient();
  const key = debateWatcherCountKey(debateId);
  // Set by the gateway only; a reconcile that invalidates it reads back what is cached.
  const { data: count } = useQuery({
    queryKey: key,
    queryFn: () => queryClient.getQueryData<number>(key) ?? 0,
    staleTime: Infinity,
  });
  if (!count) return null;
  return (
    <span className={className} role="status" data-testid="debate-watcher-count">
      {watchingLabel(count)}
    </span>
  );
}
