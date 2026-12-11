import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEBATE_MOMENTS_READ_DEADLINE_MS, useDebateMoments } from './use-debate-moments';

const reads = vi.hoisted(() => ({
  signals: [] as AbortSignal[],
  priorities: [] as (RequestPriority | undefined)[],
  answer: null as null | (() => unknown),
}));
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
    // Never answers unless a test says so: a hung endpoint.
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      if (reads.answer) resolve(reads.answer());
    });
  },
}));
vi.mock('../geo-chat-public-base-url', () => ({ getGeoChatApiBaseUrl: () => 'https://geo-chat.test' }));

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.useFakeTimers();
  reads.signals = [];
  reads.priorities = [];
  reads.answer = null;
});

afterEach(() => {
  vi.useRealTimers();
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
});
