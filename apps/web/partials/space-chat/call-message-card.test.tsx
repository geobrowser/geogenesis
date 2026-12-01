import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { spaceCallKeys } from '~/core/space-calls/query-keys';
import type { SpaceChatCall } from '~/core/space-chat/api';

import { CALL_CARD_COPY, CALL_LIST_RECHECK_JITTER_MS, CallMessageCard } from './call-message-card';

const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('~/core/debates/debate-gateway', () => ({ useDebateGatewayScope: () => undefined }));
vi.mock('~/core/debates/hooks', () => ({
  debateQueryNetworkOptions: { retry: false, refetchOnReconnect: false, refetchOnWindowFocus: false },
  useGeoChatAuth: () => ({ ready: true, authenticated: false, accountKey: null, getPrivyIdentityToken: vi.fn() }),
}));
vi.mock('~/core/space-calls/api', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/space-calls/api')>()),
  listSpaceCalls: mocks.list,
}));
vi.mock('~/core/space-calls/series/past-calls', () => ({ useSpacePastCalls: () => ({ data: undefined }) }));

const call: SpaceChatCall = { call_id: 'c1', name: 'Weekly', status: 'live', starts_at: '', ended_at: null };
const row = (status = 'live') => ({ call_id: 'c1', status, headcount: 3, avatars: [], starts_at: '', name: 'Weekly' });
const listOf = (...calls: unknown[]) => ({ space_id: 's', supported: true, viewer_can_start: null, calls });

let client: QueryClient;
const card = (shown = call) => (
  <QueryClientProvider client={client}>
    <CallMessageCard spaceId="s" call={shown} threadLine={null} />
  </QueryClientProvider>
);
/** The list as read before the card showed, fresh enough not to be read again by itself. */
const cached = (...calls: unknown[]) => client.setQueryData(spaceCallKeys.viewerList('s', null), listOf(...calls));
const recheck = () => act(() => vi.advanceTimersByTimeAsync(CALL_LIST_RECHECK_JITTER_MS + 1));
const join = () => screen.queryByRole('link', { name: CALL_CARD_COPY.join });

beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  mocks.list.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('CallMessageCard live state (GEO-3885)', () => {
  it.each([
    ['without the call', []],
    ['with it still scheduled', [row('scheduled')]],
  ])('stays live over a list cached before the call opened, %s, and reads it again', async (_name, before) => {
    cached(...before);
    mocks.list.mockResolvedValue(listOf(row()));
    render(card());
    expect(join()).toBeInTheDocument();
    await recheck();
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(join()).toBeInTheDocument();
    expect(screen.getByText(CALL_CARD_COPY.here(3))).toBeInTheDocument();
  });

  it('ends once a list read after the message lacks the call', async () => {
    cached();
    mocks.list.mockResolvedValue(listOf());
    render(card());
    await recheck();
    expect(join()).not.toBeInTheDocument();
    await recheck();
    expect(mocks.list).toHaveBeenCalledTimes(1);
  });

  it('reads once though the list differs each time', async () => {
    cached();
    let reads = 0;
    mocks.list.mockImplementation(async () => listOf({ ...row(), call_id: 'other', headcount: (reads += 1) }));
    render(card());
    for (let round = 0; round < 4; round += 1) await recheck();
    expect(reads).toBe(1);
    expect(join()).not.toBeInTheDocument();
  });

  it('ends a call that ended while the tab was open', async () => {
    cached(row());
    mocks.list.mockResolvedValue(listOf());
    render(card());
    await recheck();
    expect(join()).toBeInTheDocument();
    expect(mocks.list).not.toHaveBeenCalled();
    act(() => void cached());
    await recheck();
    expect(join()).not.toBeInTheDocument();
  });

  it('stays live when the list cannot be read again', async () => {
    cached();
    mocks.list.mockRejectedValue(new Error('down'));
    render(card());
    await recheck();
    expect(join()).toBeInTheDocument();
  });

  it('ignores an answer already on its way when the message arrived', async () => {
    let answerOld = (_: unknown) => {};
    mocks.list.mockImplementationOnce(() => new Promise(resolve => (answerOld = resolve)));
    mocks.list.mockResolvedValue(listOf(row()));
    render(card());
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(async () => answerOld(listOf()));
    expect(join()).toBeInTheDocument();
    await recheck();
    expect(join()).toBeInTheDocument();
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it('takes an ended or cancelled message over a list that still has the call', () => {
    cached(row());
    const { rerender } = render(card({ ...call, status: 'ended' }));
    expect(join()).not.toBeInTheDocument();
    rerender(card({ ...call, status: 'cancelled' }));
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
