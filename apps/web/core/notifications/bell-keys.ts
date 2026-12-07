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

/**
 * Reads the badge again shortly after a chat cursor write, rather than at the next poll. Only a mounted,
 * enabled count refetches, so with the bell off (flag, registration, or a 404 or 503) this makes no request.
 */
export function refreshUnreadAfterRead(queryClient: QueryClient) {
  setTimeout(() => {
    void queryClient.invalidateQueries({
      queryKey: bellQueryKeys.all,
      predicate: query => query.queryKey[3] === 'unread',
    });
  }, UNREAD_AFTER_READ_MS);
}
