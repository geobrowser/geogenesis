import { QueryClient, QueryObserver } from '@tanstack/react-query';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UNREAD_AFTER_READ_MS, bellQueryKeys, refreshUnreadAfterRead } from './bell-keys';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function watchCount(client: QueryClient, enabled: boolean) {
  const queryFn = vi.fn(async () => ({ supported: true, unread: 1 }));
  const observer = new QueryObserver(client, {
    queryKey: bellQueryKeys.unread('did:privy:1'),
    queryFn,
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const unsubscribe = observer.subscribe(() => undefined);
  return { queryFn, unsubscribe };
}

describe('refreshUnreadAfterRead', () => {
  it('reads an enabled badge again after the delay, not before', async () => {
    const client = new QueryClient();
    const { queryFn, unsubscribe } = watchCount(client, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(queryFn).toHaveBeenCalledTimes(1);

    refreshUnreadAfterRead(client);
    await vi.advanceTimersByTimeAsync(UNREAD_AFTER_READ_MS - 1);
    expect(queryFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(queryFn).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('makes no request while the bell is off or not mounted', async () => {
    const client = new QueryClient();
    const { queryFn, unsubscribe } = watchCount(client, false);
    refreshUnreadAfterRead(client);
    await vi.advanceTimersByTimeAsync(UNREAD_AFTER_READ_MS);
    expect(queryFn).not.toHaveBeenCalled();
    unsubscribe();

    const empty = new QueryClient();
    refreshUnreadAfterRead(empty);
    await vi.advanceTimersByTimeAsync(UNREAD_AFTER_READ_MS);
    expect(empty.getQueryCache().getAll()).toHaveLength(0);
  });
});
