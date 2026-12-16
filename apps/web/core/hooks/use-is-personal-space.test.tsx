import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';

import type { ReactNode } from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { useIsPersonalSpace } from './use-is-personal-space';

const PERSONAL = '73a82967cb12f604f9589ac4bc8024cb';

const fetchSpaceTypes = vi.hoisted(() =>
  vi.fn(async (ids: string[]) => new Map(ids.map(id => [id, id === PERSONAL ? 'PERSONAL' : 'DAO'])))
);
vi.mock('~/core/io/subgraph/fetch-personal-space-ids', () => ({ fetchSpaceTypes }));

afterEach(() => {
  fetchSpaceTypes.mockClear();
});

describe('useIsPersonalSpace', () => {
  it("keeps a space's answer after every card asking for it has unmounted", async () => {
    // The app's client garbage-collects inactive queries; a space type never changes, so this one
    // must not be, or the next card from the space asks again.
    // A short window stands in for the app's default, so the test can outlive it.
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: 10 } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const first = renderHook(() => useIsPersonalSpace(PERSONAL), { wrapper });
    await waitFor(() => expect(first.result.current).toBe(true));
    first.unmount();

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(client.getQueryData(['space-type', PERSONAL])).toBe('PERSONAL');

    const second = renderHook(() => useIsPersonalSpace(PERSONAL), { wrapper });
    expect(second.result.current).toBe(true);
    expect(fetchSpaceTypes).toHaveBeenCalledTimes(1);
  });

  it('asks again on the next mount for a space the lookup did not find', async () => {
    const MISSING = '00000000000000000000000000000000';
    fetchSpaceTypes.mockImplementationOnce(async () => new Map());
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const first = renderHook(() => useIsPersonalSpace(MISSING), { wrapper });
    await waitFor(() => expect(first.result.current).toBe(false));
    first.unmount();

    renderHook(() => useIsPersonalSpace(MISSING), { wrapper });
    await waitFor(() => expect(fetchSpaceTypes).toHaveBeenCalledTimes(2));
  });

  it('answers "not personal" once the lookup has failed, so a host waiting on it is not held forever', async () => {
    const FAILING = '11111111111111111111111111111111';
    fetchSpaceTypes.mockImplementationOnce(async () => {
      throw new Error('Failed to read space types');
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useIsPersonalSpace(FAILING), { wrapper });
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBe(false));
  });
});
