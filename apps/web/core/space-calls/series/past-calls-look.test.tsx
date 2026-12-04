import { act, renderHook } from '@testing-library/react';

import { describe, expect, it, vi } from 'vitest';

import type { PastCallsResponse } from '../recording/api';
import { PAST_PAGES_PER_LOOK, usePastCallsLook } from './past-calls';

const pages = (n: number) => ({
  pages: Array.from({ length: n }, (): PastCallsResponse => ({ calls: [], next_cursor: 'x' })),
});

describe('usePastCallsLook', () => {
  it('ends a look at a page read that resolves failed, and only a new look reads again', async () => {
    const fetchNextPage = vi.fn(async () => ({ data: pages(1), hasNextPage: true, isFetchNextPageError: true }));
    const { result, rerender } = renderHook(() =>
      usePastCallsLook({ data: pages(1), hasNextPage: true, fetchNextPage })
    );
    await act(() => result.current.look(() => true));
    rerender();
    expect(fetchNextPage).toHaveBeenCalledOnce();
    expect(result.current.failed).toBe(true);
    expect(result.current.looking).toBe(false);
    await act(() => result.current.look(() => true));
    expect(fetchNextPage).toHaveBeenCalledTimes(2);
  });

  it('reads at most the budget per look, and none when not wanted or none are left', async () => {
    let read = 1;
    const fetchNextPage = vi.fn(async () => ({ data: pages(++read), hasNextPage: true }));
    const { result } = renderHook(() => usePastCallsLook({ data: pages(1), hasNextPage: true, fetchNextPage }));
    await act(() => result.current.look(() => true));
    expect(fetchNextPage).toHaveBeenCalledTimes(PAST_PAGES_PER_LOOK);
    await act(() => result.current.look(() => false));
    expect(fetchNextPage).toHaveBeenCalledTimes(PAST_PAGES_PER_LOOK);

    const none = renderHook(() => usePastCallsLook({ data: pages(1), hasNextPage: false, fetchNextPage }));
    await act(() => none.result.current.look(() => true));
    expect(fetchNextPage).toHaveBeenCalledTimes(PAST_PAGES_PER_LOOK);
  });
});
