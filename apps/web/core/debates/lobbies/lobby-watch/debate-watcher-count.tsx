'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { useFeatureFlag } from '~/core/state/feature-flags';

import { watchingLabel } from './lobby-watch-copy';
import { debateWatcherCountKey } from './lobby-watchers-state';

type Props = {
  debateId: string;
  /** The debate read's `watcher_count`; `null` (lists, not watchable) never clears a known count. */
  seed?: number | null;
  className?: string;
};

/**
 * "N watching" in a debater's room (GEO-3138): seeded by the debate read, then kept by
 * `debate.lobby_watchers_changed`. Debaters don't see the watchers' chat, only this.
 */
export function DebateWatcherCount(props: Props) {
  return useFeatureFlag('lobbyWatching') ? <WatcherCount {...props} /> : null;
}

function WatcherCount({ debateId, seed, className }: Props) {
  const queryClient = useQueryClient();
  const key = debateWatcherCountKey(debateId);
  React.useEffect(() => {
    if (typeof seed === 'number') queryClient.setQueryData(debateWatcherCountKey(debateId), seed);
  }, [debateId, queryClient, seed]);
  // Read-only: the seed and the gateway write it, and nothing fetches it.
  const { data: count } = useQuery({
    queryKey: key,
    queryFn: () => queryClient.getQueryData<number>(key) ?? 0,
    enabled: false,
  });
  if (!count) return null;
  return (
    <span className={className} role="status" data-testid="debate-watcher-count">
      {watchingLabel(count)}
    </span>
  );
}
