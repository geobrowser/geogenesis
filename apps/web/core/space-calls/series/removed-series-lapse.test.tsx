import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';

import * as React from 'react';

import { Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SpaceCallsResponse } from '../api';
import { spaceCallKeys } from '../query-keys';

vi.mock('~/core/debates/hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/debates/hooks')>()),
  useGeoChatAuth: () => ({ accountKey: 'acct', authenticated: true, ready: true, getPrivyIdentityToken: vi.fn() }),
}));
vi.mock('~/core/debates/debate-gateway', () => ({ useDebateGatewayScope: () => undefined }));

const list: SpaceCallsResponse = {
  space_id: 's',
  supported: true,
  viewer_can_start: true,
  calls: [],
  series: [{ series_id: 'a', name: 'Weekly', description: null, schedule: 'RULE', one_off: false }],
};
vi.mock('../api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api')>()),
  listSpaceCalls: async () => list,
}));

const { useSpaceCalls } = await import('../hooks');
const { REMOVED_SERIES_MS, useHideRemovedCallSeries, useRemovedCallSeries, withoutLapsedMarks } =
  await import('./removed-series');

afterEach(() => vi.useRealTimers());

describe('withoutLapsedMarks', () => {
  it('drops only lapsed marks, and keeps the object when none has lapsed', () => {
    const removed = { x: { until: 10, schedules: [] }, y: { until: 20, schedules: [] } };
    expect(withoutLapsedMarks(removed, 5)).toBe(removed);
    expect(withoutLapsedMarks(removed, 10)).toEqual({ y: removed.y });
  });
});

describe('a removed series on a list nothing reads again', () => {
  it('is listed again once its mark lapses, with no refetch', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const client = new QueryClient();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <Provider>
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </Provider>
    );
    const hook = renderHook(
      () => ({ calls: useSpaceCalls('s'), removed: useRemovedCallSeries(), hide: useHideRemovedCallSeries('s') }),
      { wrapper }
    );
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current.calls.data?.series).toHaveLength(1);

    act(() => hook.result.current.hide('a', ['RULE']));
    expect(hook.result.current.calls.data?.series).toEqual([]);

    await act(() => vi.advanceTimersByTimeAsync(REMOVED_SERIES_MS - 1));
    expect(hook.result.current.calls.data?.series).toEqual([]);

    await act(() => vi.advanceTimersByTimeAsync(2));
    expect(hook.result.current.removed).toEqual({});
    expect(hook.result.current.calls.data?.series).toHaveLength(1);
    expect(client.getQueryState(spaceCallKeys.viewerList('s', 'acct'))?.dataUpdateCount).toBe(1);
  });
});
