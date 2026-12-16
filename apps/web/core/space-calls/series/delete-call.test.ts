import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GeoChatRequestError } from '~/core/debates/api';
import { debateQueryKeys } from '~/core/debates/hooks';

import { spaceCallKeys } from '../query-keys';
import { deleteCallErrorMessage, isDeleteCallMissing, useDeleteSpaceCall } from './delete-call';

const mocks = vi.hoisted(() => ({ remove: vi.fn() }));
vi.mock('~/core/debates/hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/debates/hooks')>()),
  useGeoChatAuth: () => ({ accountKey: 'acct', getPrivyIdentityToken: vi.fn() }),
}));
vi.mock('../api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api')>()),
  deleteSpaceCall: (...args: unknown[]) => mocks.remove(...args),
}));

afterEach(() => mocks.remove.mockReset());

const CALL = '7a11c2e4-9b3d-4f0a-8e5c-6d7f8a9b0c1d';
const call = CALL.replaceAll('-', '');
const list = () => ({ calls: [{ call_id: call }, { call_id: 'other' }] });

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return { client, wrapper, hook: renderHook(() => useDeleteSpaceCall('space1'), { wrapper }) };
}

const error = (status: number, code: string | null) => new GeoChatRequestError('no', code, status);

describe('useDeleteSpaceCall', () => {
  it('drops the row from every viewer’s list, stores the cancelled view and reads the list again', async () => {
    const { client, hook } = setup();
    const view = { lobby_id: call, access: { status: 'closed', reason: 'cancelled' } };
    mocks.remove.mockResolvedValue(view);
    for (const account of ['acct', null]) client.setQueryData(spaceCallKeys.viewerList('space1', account), list());
    const other = spaceCallKeys.viewerList('space2', 'acct');
    client.setQueryData(other, list());

    await act(() => hook.result.current.mutateAsync(CALL));

    for (const account of ['acct', null]) {
      const key = spaceCallKeys.viewerList('space1', account);
      expect(client.getQueryData(key)).toEqual({ calls: [{ call_id: 'other' }] });
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    }
    expect(client.getQueryData(debateQueryKeys.lobby('acct', call))).toBe(view);
    expect(client.getQueryData(other)).toEqual(list());
  });

  it('does not let a read already in flight bring the row back', async () => {
    const { wrapper, hook } = setup();
    let finishStale: (value: unknown) => void = () => undefined;
    const reads = vi
      .fn()
      .mockImplementationOnce(() => new Promise(resolve => (finishStale = resolve)))
      .mockResolvedValue({ calls: [{ call_id: 'other' }] });
    const key = spaceCallKeys.viewerList('space1', 'acct');
    const query = renderHook(() => useQuery({ queryKey: key, queryFn: reads }), { wrapper });
    mocks.remove.mockResolvedValue({ lobby_id: call });

    await act(() => hook.result.current.mutateAsync(CALL));
    await act(async () => finishStale(list()));
    await waitFor(() => expect(query.result.current.data).toEqual({ calls: [{ call_id: 'other' }] }));
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it.each([
    [409, 'call_already_open', true],
    [409, 'call_ended', true],
    [409, 'call_schedule_unreadable', true],
    [404, 'call_not_found', true],
    [403, 'call_editor_required', false],
    [405, null, false],
  ] as const)('after %i %s keeps the row, and reads the list again: %s', async (status, code, refetches) => {
    const { client, hook } = setup();
    mocks.remove.mockRejectedValue(error(status, code));
    const key = spaceCallKeys.viewerList('space1', 'acct');
    client.setQueryData(key, list());
    await act(() => hook.result.current.mutateAsync(CALL).catch(() => undefined));
    expect(client.getQueryData(key)).toEqual(list());
    expect(client.getQueryState(key)?.isInvalidated).toBe(refetches);
  });
});

describe('deleteCallErrorMessage', () => {
  it.each([
    [409, 'call_already_open', /already open.*end it instead/],
    [409, 'call_ended', /already ended/],
    [409, 'call_schedule_unreadable', /wasn’t deleted.*Fix the schedule, then delete/],
    [403, 'call_editor_required', /Only editors/],
    [404, 'call_not_found', /no longer exists/],
    [404, null, /isn’t available yet/],
    [405, null, /isn’t available yet/],
    [500, null, /Could not delete/],
  ] as const)('%i %s', (status, code, message) => {
    expect(deleteCallErrorMessage(error(status, code))).toMatch(message);
  });

  it('tells a missing route from a missing call', () => {
    expect(isDeleteCallMissing(error(404, 'call_not_found'))).toBe(false);
    expect(isDeleteCallMissing(new Error('offline'))).toBe(false);
  });
});
