import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';

import * as React from 'react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Debate, DebateMediaResponse } from '~/core/debates/api';

import { useQueuedDebates } from './use-queued-debates';

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
const deferred = <T,>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => (resolve = r));
  return { promise, resolve };
};

const mocks = vi.hoisted(() => ({
  rows: new Map<string, Deferred<unknown>>(),
  media: new Map<string, Deferred<unknown>>(),
  rowRequests: [] as string[],
}));

vi.mock('~/core/debates/api', () => ({
  getDebate: (id: string) => {
    mocks.rowRequests.push(id);
    return mocks.rows.get(id)!.promise;
  },
  getDebateMedia: (id: string) => mocks.media.get(id)!.promise,
}));
vi.mock('~/core/debates/hooks', () => ({
  debateQueryKeys: {
    debate: (id: string) => ['debates', 'detail', id],
    media: (id: string) => ['debates', 'media', id],
  },
  debateQueryNetworkOptions: { retry: false },
  useGeoChatAuth: () => ({ accountKey: null, authenticated: false, getPrivyIdentityToken: async () => null }),
}));
vi.mock('~/core/debates/participant-avatars', () => ({
  useParticipantAvatars: () => (participant: unknown) => participant,
  withRowParticipantAvatars: (row: unknown) => row,
}));

function debate(id: string, watchable = true): Debate {
  return {
    id,
    status: 'complete',
    participants: [],
    recordings: watchable ? [{ participant_slot: 1 }, { participant_slot: 2 }] : [{ participant_slot: 1 }],
  } as unknown as Debate;
}
const processed = { artifacts: [{ kind: 'final_video' }] } as unknown as DebateMediaResponse;
const unprocessed = { artifacts: [] } as unknown as DebateMediaResponse;

function entries(ids: string[]) {
  return ids.map(id => ({ debateId: id, spaceId: `space-${id}` }));
}

function Wrapper({ children }: { children: React.ReactNode }) {
  const client = React.useMemo(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }), []);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  mocks.rows.clear();
  mocks.media.clear();
  mocks.rowRequests.length = 0;
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']) {
    mocks.rows.set(id, deferred());
    mocks.media.set(id, deferred());
  }
});

describe('useQueuedDebates', () => {
  it('keeps queue order with no holes: stops at the first debate still being read, passes over ones that cannot play', async () => {
    const queue = entries(['a', 'b', 'c', 'd']);
    const { result } = renderHook(() => useQueuedDebates(queue, 3), { wrapper: Wrapper });
    expect(result.current).toEqual({ debates: [], firstSettled: false, exhausted: false });

    await act(async () => {
      mocks.rows.get('a')!.resolve(debate('a'));
      mocks.rows.get('b')!.resolve(debate('b', false));
      mocks.rows.get('c')!.resolve(debate('c'));
      mocks.rows.get('d')!.resolve(debate('d'));
      mocks.media.get('a')!.resolve(processed);
      // d is ready before c: it still waits behind c.
      mocks.media.get('d')!.resolve(processed);
    });
    await waitFor(() => expect(result.current.debates.map(entry => entry.debate.id)).toEqual(['a']));
    expect(result.current.firstSettled).toBe(true);
    expect(result.current.exhausted).toBe(false);

    await act(async () => mocks.media.get('c')!.resolve(unprocessed));
    await waitFor(() => expect(result.current.debates.map(entry => entry.debate.id)).toEqual(['a', 'd']));
    expect(result.current.debates[1]).toMatchObject({ spaceId: 'space-d' });
    expect(result.current.exhausted).toBe(true);
  });

  it('reads only as far ahead as it needs, and further while what it read falls short', async () => {
    const queue = entries(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']);
    renderHook(() => useQueuedDebates(queue, 1), { wrapper: Wrapper });
    await waitFor(() => expect(mocks.rowRequests).toEqual(['a', 'b', 'c', 'd', 'e', 'f']));

    // None of the first six can play: it reads on.
    await act(async () => {
      for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) mocks.rows.get(id)!.resolve(debate(id, false));
    });
    await waitFor(() => expect(mocks.rowRequests).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']));
  });
});
