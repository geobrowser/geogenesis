import { QueryClient, QueryObserver } from '@tanstack/react-query';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UNREAD_AFTER_READ_MIN_GAP_MS, UNREAD_AFTER_READ_MS, bellQueryKeys, refreshUnreadAfterRead } from './bell-keys';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const KEY = bellQueryKeys.unread('did:privy:1');

/** A mounted count holding `unread`, as the bell's. */
async function watchCount(client: QueryClient, { enabled, unread }: { enabled: boolean; unread: number }) {
  client.setQueryData(KEY, { supported: true, unread });
  const queryFn = vi.fn(async () => ({ supported: true, unread }));
  const observer = new QueryObserver(client, {
    queryKey: KEY,
    queryFn,
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const unsubscribe = observer.subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(0);
  return { queryFn, unsubscribe };
}

describe('refreshUnreadAfterRead', () => {
  it('reads a showing badge again after the delay, not before', async () => {
    const client = new QueryClient();
    const { queryFn, unsubscribe } = await watchCount(client, { enabled: true, unread: 2 });
    refreshUnreadAfterRead(client);
    await vi.advanceTimersByTimeAsync(UNREAD_AFTER_READ_MS - 1);
    expect(queryFn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(queryFn).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('leaves a badge at 0 to the poll', async () => {
    const client = new QueryClient();
    const { queryFn, unsubscribe } = await watchCount(client, { enabled: true, unread: 0 });
    refreshUnreadAfterRead(client);
    await vi.advanceTimersByTimeAsync(UNREAD_AFTER_READ_MS);
    expect(queryFn).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('refreshes at most once per gap, however many writes land', async () => {
    const client = new QueryClient();
    const { queryFn, unsubscribe } = await watchCount(client, { enabled: true, unread: 2 });
    const start = Date.now();
    for (let at = 0; at < UNREAD_AFTER_READ_MIN_GAP_MS; at += 5_000) refreshUnreadAfterRead(client, start + at);
    await vi.advanceTimersByTimeAsync(UNREAD_AFTER_READ_MS);
    expect(queryFn).toHaveBeenCalledTimes(1);

    refreshUnreadAfterRead(client, start + UNREAD_AFTER_READ_MIN_GAP_MS);
    await vi.advanceTimersByTimeAsync(UNREAD_AFTER_READ_MS);
    expect(queryFn).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('makes no request while the bell is off or not mounted', async () => {
    const client = new QueryClient();
    const { queryFn, unsubscribe } = await watchCount(client, { enabled: false, unread: 3 });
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
