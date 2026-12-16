import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEBATE_MOMENTS_READ_DEADLINE_MS, debateMomentsRoutePath, useDebateMoments } from './use-debate-moments';

const reads = vi.hoisted(() => ({
  signals: [] as AbortSignal[],
  priorities: [] as (RequestPriority | undefined)[],
  // Which path each read took: the cached route, or geo-chat directly.
  via: [] as ('route' | 'geo-chat')[],
  urls: [] as string[],
  answer: null as null | (() => unknown),
  status: 200,
}));
// Never answers unless a test says so: a hung endpoint.
function hang<T>(signal: AbortSignal, answer: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    if (reads.answer) resolve(answer());
  });
}
vi.mock('../api', () => ({
  getDebateExtractedClaims: (
    _id: string,
    _token: unknown,
    _account: unknown,
    signal: AbortSignal,
    priority?: RequestPriority
  ) => {
    reads.signals.push(signal);
    reads.priorities.push(priority);
    reads.via.push('geo-chat');
    return hang(signal, () => reads.answer!());
  },
}));
const routeFetch = (url: string, init: RequestInit) => {
  const signal = init.signal!;
  reads.signals.push(signal);
  reads.priorities.push(init.priority);
  reads.via.push('route');
  reads.urls.push(url);
  return hang(signal, () => Response.json(reads.answer!(), { status: reads.status }));
};
vi.mock('../geo-chat-public-base-url', () => ({ getGeoChatApiBaseUrl: () => 'https://geo-chat.test' }));

let client: QueryClient;
function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.useFakeTimers();
  reads.signals = [];
  reads.priorities = [];
  reads.via = [];
  reads.urls = [];
  reads.answer = null;
  reads.status = 200;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal('fetch', vi.fn(routeFetch));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useDebateMoments', () => {
  it('fails a read that has not answered by the deadline, and aborts it', async () => {
    const { result } = renderHook(() => useDebateMoments('d1'), { wrapper });
    expect(result.current.status).toBe('loading');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEBATE_MOMENTS_READ_DEADLINE_MS - 1);
    });
    expect(result.current.status).toBe('loading');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    // The query reports the failure on its next tick.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(result.current.status).toBe('error');
    expect(reads.signals[0]?.aborted).toBe(true);
  });

  it('reads moments that answer in time', async () => {
    reads.answer = () => ({ claims: [] });
    const { result } = renderHook(() => useDebateMoments('d1'), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEBATE_MOMENTS_READ_DEADLINE_MS);
    });
    expect(result.current.status).toBe('ready');
  });

  it('passes its priority hint to the read', async () => {
    reads.answer = () => ({ claims: [] });
    renderHook(() => useDebateMoments('d1', { priority: 'low' }), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(reads.priorities).toEqual(['low']);
  });

  it('reads first through the cached route, by the dashless lowercase id', async () => {
    reads.answer = () => ({ claims: [], moments: [] });
    const { result } = renderHook(() => useDebateMoments('01A15B61-0E70-7570-9AC5-B5ACD61C36D5'), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');
    expect(reads.via).toEqual(['route']);
    expect(reads.urls).toEqual(['/api/debates/01a15b610e7075709ac5b5acd61c36d5/moments']);
    expect(debateMomentsRoutePath('01a15b610e7075709ac5b5acd61c36d5')).toBe(reads.urls[0]);
  });

  it('treats a route error as a failed read, so the card plays the full debate', async () => {
    reads.answer = () => ({ error: 'x' });
    reads.status = 503;
    const { result } = renderHook(() => useDebateMoments('d1'), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(result.current.status).toBe('error');
  });

  it('re-reads a debate it already read from geo-chat directly, never the cached copy', async () => {
    reads.answer = () => ({ claims: [], moments: [] });
    renderHook(() => useDebateMoments('d1'), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await client.refetchQueries({ queryKey: ['debates', 'moments-player', 'd1'] });
    });
    expect(reads.via).toEqual(['route', 'geo-chat']);
  });

  it('reads through the route again after a timed-out read, which left no moments cached', async () => {
    const { result, rerender } = renderHook(({ on }) => useDebateMoments('d1', { enabled: on }), {
      wrapper,
      initialProps: { on: true },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEBATE_MOMENTS_READ_DEADLINE_MS + 10);
    });
    expect(result.current.status).toBe('error');
    reads.answer = () => ({ claims: [], moments: [] });
    rerender({ on: false });
    // A card that comes back into its window reads again: an error has no data, so it is stale.
    const again = renderHook(() => useDebateMoments('d1'), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(again.result.current.status).toBe('ready');
    expect(reads.via).toEqual(['route', 'route']);
  });
});
