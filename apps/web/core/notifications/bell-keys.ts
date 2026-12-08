import type { QueryClient } from '@tanstack/react-query';

import type { FeedKind } from './feed-api';

export const bellQueryKeys = {
  all: ['notifications', 'bell'] as const,
  root: (privyUserId: string | null) => ['notifications', 'bell', privyUserId] as const,
  unread: (privyUserId: string | null) => ['notifications', 'bell', privyUserId, 'unread'] as const,
  feed: (privyUserId: string | null, kind: FeedKind) => ['notifications', 'bell', privyUserId, 'feed', kind] as const,
};

/** geo-chat forwards a cursor write to geo-notifications this long after it lands, about. */
export const UNREAD_AFTER_READ_MS = 3_000;
/** At most one read-triggered refresh per tab this often; the poll covers the rest. */
export const UNREAD_AFTER_READ_MIN_GAP_MS = 30_000;

// Per QueryClient, which is one per tab.
const lastRefresh = new WeakMap<QueryClient, number>();

function cachedUnread(queryClient: QueryClient): number {
  let unread = 0;
  for (const [, data] of queryClient.getQueriesData<{ supported: boolean; unread?: number }>({
    queryKey: bellQueryKeys.all,
    predicate: query => query.queryKey[3] === 'unread',
  })) {
    if (data?.supported && data.unread) unread = Math.max(unread, data.unread);
  }
  return unread;
}

/**
 * Reads the badge again shortly after a chat cursor write, rather than at the next poll: only while the
 * badge shows something, at most once per `UNREAD_AFTER_READ_MIN_GAP_MS`. Only a mounted, enabled count
 * refetches, so with the bell off (flag, registration, or a 404 or 503) this makes no request.
 */
export function refreshUnreadAfterRead(queryClient: QueryClient, now = Date.now()) {
  if (cachedUnread(queryClient) === 0) return;
  const last = lastRefresh.get(queryClient);
  if (last !== undefined && now - last < UNREAD_AFTER_READ_MIN_GAP_MS) return;
  lastRefresh.set(queryClient, now);
  setTimeout(() => {
    void queryClient.invalidateQueries({
      queryKey: bellQueryKeys.all,
      predicate: query => query.queryKey[3] === 'unread',
    });
  }, UNREAD_AFTER_READ_MS);
}
