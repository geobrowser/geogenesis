import {
  CancelledError,
  InfiniteQueryObserver,
  QueryClient,
  type QueryFilters,
  QueryObserver,
  matchQuery,
} from '@tanstack/react-query';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { showChatRoom } from '~/core/space-chat/shown-room';
import type { SpaceChatState } from '~/core/space-chat/state';

import { GeoChatRequestError, getStoredGeoChatAccessToken, resetGeoChatSession } from './api';
import {
  BROADCAST_INVALIDATION_SPREAD_MS,
  CHANNEL_LIST_SPREAD_MS,
  DebateGatewayClient,
  type DebateGatewaySession,
} from './debate-gateway';
import { type LobbyHighlightsState, settleFetchedLobbyHighlights } from './lobbies/lobby-highlights-state';
import { type RemoteClaimResponse, subscribeRemoteClaimResponses } from './remote-claim-responses';

vi.mock('./api', async importOriginal => {
  const actual = await importOriginal<typeof import('./api')>();
  return { ...actual, resetGeoChatSession: vi.fn(), getStoredGeoChatAccessToken: vi.fn(() => null) };
});

type MessageHandler = (event: { data: unknown }) => void;

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState = FakeWebSocket.CONNECTING;
  sent: Array<Record<string, unknown>> = [];
  onopen: (() => void) | null = null;
  onmessage: MessageHandler | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(readonly url: string) {}

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  receive(op: string, payload: unknown, seq?: number) {
    this.onmessage?.(
      new MessageEvent('message', {
        data: JSON.stringify({
          v: 1,
          op,
          seq: seq ?? null,
          request_id: null,
          space_id: null,
          room_id: null,
          room_kind: null,
          payload,
        }),
      })
    );
  }

  receiveRaw(data: string) {
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  close() {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  }

  serverClose() {
    this.close();
  }

  serverCloseWith(code: number) {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    (this.onclose as ((event?: { code?: number }) => void) | null)?.({ code });
  }

  send(value: string) {
    this.sent.push(JSON.parse(value) as Record<string, unknown>);
  }
}

describe('DebateGatewayClient', () => {
  let sockets: FakeWebSocket[];
  let queryClient: QueryClient;
  let invalidateQueries: ReturnType<typeof vi.spyOn>;
  let session: DebateGatewaySession;
  let getSession: ReturnType<
    typeof vi.fn<
      (
        getPrivyIdentityToken: () => Promise<string | null | undefined>,
        accountKey: string
      ) => Promise<DebateGatewaySession>
    >
  >;
  let client: DebateGatewayClient;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-20T12:00:00.000Z'));
    sockets = [];
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
    session = {
      access_token: 'access token',
      refresh_token: 'refresh-token',
      expires_at: '2026-07-20T12:10:00.000Z',
    };
    getSession = vi.fn(async () => session);
    client = new DebateGatewayClient({
      queryClient,
      getSession,
      getApiBaseUrl: () => 'https://chat.example.com/',
      createWebSocket: url => {
        const socket = new FakeWebSocket(url);
        sockets.push(socket);
        return socket;
      },
      random: () => 0,
    });
  });

  afterEach(() => {
    client.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('retryNow runs a waiting session retry at once, and does nothing while connected', async () => {
    getSession.mockRejectedValue(new Error('refused'));
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(getSession).toHaveBeenCalledTimes(1);
    // Backed off to a long wait.
    for (let i = 0; i < 6; i += 1) await vi.advanceTimersByTimeAsync(30_000);
    const waited = getSession.mock.calls.length;

    getSession.mockImplementation(async () => session);
    client.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(getSession).toHaveBeenCalledTimes(waited + 1);
    expect(sockets).toHaveLength(1);

    // Connected: nothing to retry.
    client.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(getSession).toHaveBeenCalledTimes(waited + 1);
  });

  it('authenticates, reference-counts scopes, and reconciles the subscribe/READY race', async () => {
    const releaseFirst = client.retainScope({ scope: 'space', space_id: 'space-1' });
    const releaseSecond = client.retainScope({ scope: 'space', space_id: 'space-1' });

    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();

    expect(sockets[0]?.url).toBe('wss://chat.example.com/gateway/ws?access_token=access+token');
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    expect(sockets[0]!.sent).toContainEqual(
      expect.objectContaining({ op: 'SUBSCRIBE', payload: { scope: 'space', space_id: 'space-1' } })
    );

    sockets[0]!.receive('READY', readyPayload([{ scope: 'space', space_id: 'space-1' }]));
    await flushInvalidations();

    expectInvalidated(invalidateQueries, { queryKey: ['debates', 'claims', 'space-1'], refetchType: 'active' });
    expectInvalidated(invalidateQueries, { queryKey: ['debates', 'space', 'space-1'], refetchType: 'active' });

    releaseFirst();
    expect(sockets[0]!.sent.some(message => message.op === 'UNSUBSCRIBE')).toBe(false);
    releaseSecond();
    expect(sockets[0]!.sent).toContainEqual(
      expect.objectContaining({ op: 'UNSUBSCRIBE', payload: { scope: 'space', space_id: 'space-1' } })
    );
  });

  it('deduplicates events and coalesces invalidations across adjacent gateway messages', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    expectBroadInvalidated(invalidateQueries);
    invalidateQueries.mockClear();

    const event = {
      event_id: 'event-1',
      event_type: 'debate.media_changed',
      payload: { debate_id: 'debate-1', space_id: 'space-1' },
    };
    sockets[0]!.receive('EVENT', event, 1);
    sockets[0]!.receive('EVENT', event, 2);
    await vi.advanceTimersByTimeAsync(25);
    sockets[0]!.receive('EVENT', { ...event, event_id: 'event-2' }, 3);
    await vi.advanceTimersByTimeAsync(25);

    expect(invalidateQueries.mock.calls).toEqual(
      expect.arrayContaining([
        [
          { queryKey: ['debates', 'media', 'debate1'], refetchType: 'active' },
          { throwOnError: true, cancelRefetch: false },
        ],
        [
          { queryKey: ['debates', 'detail', 'debate1'], refetchType: 'active' },
          { throwOnError: true, cancelRefetch: false },
        ],
        [
          { queryKey: ['debates', 'transcript', 'debate1'], refetchType: 'active' },
          { throwOnError: true, cancelRefetch: false },
        ],
        [
          { queryKey: ['debates', 'space', 'space-1'], refetchType: 'active' },
          { throwOnError: true, cancelRefetch: false },
        ],
      ])
    );
    expect(invalidateQueries).toHaveBeenCalledTimes(4);
  });

  it.each([
    [
      'activity',
      { event_type: 'debate.activity_changed', payload: {} },
      [
        ['debates', 'account', 'user-a', 'activity'],
        ['debates', 'account', 'user-a', 'profile'],
      ],
    ],
    [
      'state',
      { event_type: 'debate.state_changed', payload: { debate_id: 'debate-1', space_id: 'space-1' } },
      [
        ['debates', 'detail', 'debate1'],
        ['debates', 'space', 'space-1'],
        // Not history: this reaches space subscribers for any public debate and fires many times in
        // one. The viewer's own ending refreshes it from the timeline, as the debate leaves activity.
        ['debates', 'account', 'user-a', 'activity'],
        ['debates', 'account', 'user-a', 'profile'],
      ],
    ],
    [
      'rematch',
      { event_type: 'debate.rematch_changed', payload: { rematch_session_id: 'rematch-1' } },
      [
        ['debates', 'account', 'user-a', 'rematch', 'rematch-1'],
        ['debates', 'account', 'user-a', 'activity'],
        ['debates', 'account', 'user-a', 'profile'],
      ],
    ],
    [
      'share prompts',
      { event_type: 'debate.share_prompts_changed', payload: {} },
      [['debates', 'account', 'user-a', 'share-prompts']],
    ],
    [
      'requests',
      { event_type: 'debate.requests_changed', payload: {} },
      [
        ['debates', 'account', 'user-a', 'requests'],
        ['debates', 'account', 'user-a', 'scheduled-debates'],
        ['debates', 'account', 'user-a', 'upcoming-rooms'],
        ['debates', 'account', 'user-a', 'room'],
        // GEO-3463: a request that ends moves into the Requests timeline's history.
        ['debates', 'account', 'user-a', 'history'],
        // GEO-3532: a pending scheduled request holds its time, so availability reads go too.
        ['debates', 'account', 'user-a', 'schedulable-people'],
        ['debates', 'account', 'user-a', 'peer-schedule'],
        ['debates', 'account', 'user-a', 'activity'],
        ['debates', 'account', 'user-a', 'profile'],
      ],
    ],
    [
      'matchmaking sections',
      { event_type: 'debate.matchmaking_changed', payload: { sections: ['people', 'matches'] } },
      [
        ['debates', 'account', 'user-a', 'people'],
        ['debates', 'account', 'user-a', 'matches'],
      ],
    ],
    [
      'matchmaking without sections',
      { event_type: 'debate.matchmaking_changed', payload: {} },
      [
        ['debates', 'account', 'user-a', 'people'],
        ['debates', 'account', 'user-a', 'matchmaking-claims'],
        ['debates', 'account', 'user-a', 'matches'],
      ],
    ],
    [
      // Any lobby's, sent to every matchmaking subscriber: not the viewer's history, which their own
      // lobby closing refreshes through `debate.my_lobby_changed`.
      'lobby list',
      { event_type: 'debate.lobbies_changed', payload: { lobby_id: 'abc' } },
      [
        ['debates', 'account', 'user-a', 'lobbies'],
        ['debates', 'account', 'user-a', 'lobby', 'abc'],
      ],
    ],
    [
      'own lobby standing',
      { event_type: 'debate.my_lobby_changed', payload: { lobby_id: 'AB-C' } },
      [
        ['debates', 'account', 'user-a', 'lobbies'],
        ['debates', 'account', 'user-a', 'my-lobby'],
        ['debates', 'account', 'user-a', 'history'],
        ['debates', 'account', 'user-a', 'lobby', 'abc'],
      ],
    ],
    ['an unknown type, which it ignores', { event_type: 'debate.later_changed', payload: { lobby_id: 'abc' } }, []],
    [
      'one lobby',
      { event_type: 'debate.lobby_changed', payload: { lobby_id: 'AB-CD' } },
      [
        ['debates', 'account', 'user-a', 'lobby', 'abcd'],
        ['debates', 'account', 'user-a', 'lobby-claims', 'abcd'],
      ],
    ],
    [
      'one lobby’s claims only',
      { event_type: 'debate.lobby_changed', payload: { lobby_id: 'AB-CD', sections: ['claims'] } },
      [['debates', 'account', 'user-a', 'lobby-claims', 'abcd']],
    ],
    [
      'one lobby’s people only',
      { event_type: 'debate.lobby_changed', payload: { lobby_id: 'AB-CD', sections: ['people'] } },
      [['debates', 'account', 'user-a', 'lobby', 'abcd']],
    ],
  ])('maps %s events to their authoritative query families', async (_label, event, expectedKeys) => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    invalidateQueries.mockClear();

    sockets[0]!.receive('EVENT', { event_id: `event-${String(_label)}`, ...event });
    await flushInvalidations();

    for (const queryKey of expectedKeys) {
      expectInvalidated(invalidateQueries, { queryKey, refetchType: 'active' });
    }
    expect(invalidateQueries).toHaveBeenCalledTimes(expectedKeys.length);
  });

  // An infinite query's refetch asks for every page it holds. What an event changes is the newest
  // end, so history nobody is looking at is cut back to its first page.
  it('cuts history nobody is looking at back to its first page', async () => {
    const historyKey = ['debates', 'account', 'user-a', 'history'];
    const page = (id: string, next: string | null) => ({ items: [{ id }], next_cursor: next });
    queryClient.setQueryData(historyKey, {
      pages: [page('a', 'c2'), page('b', 'c3'), page('c', null)],
      pageParams: [null, 'c2', 'c3'],
    });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    invalidateQueries.mockClear();

    sockets[0]!.receive('EVENT', { event_id: 'history-event', event_type: 'debate.requests_changed', payload: {} });
    await flushInvalidations();

    expectInvalidated(invalidateQueries, { queryKey: historyKey, refetchType: 'active' });
    expect(queryClient.getQueryData(historyKey)).toEqual({ pages: [page('a', 'c2')], pageParams: [null] });
  });

  // On screen, the pages stay: cutting them would pull the rows being read out from under the viewer.
  it('keeps every page of history the timeline is showing', async () => {
    const historyKey = ['debates', 'account', 'user-a', 'history'];
    const page = (id: string, next: string | null) => ({ items: [{ id }], next_cursor: next });
    const held = { pages: [page('a', 'c2'), page('b', null)], pageParams: [null, 'c2'] };
    queryClient.setQueryData(historyKey, held);
    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey: historyKey,
      queryFn: () => new Promise<never>(() => {}),
      initialPageParam: null,
      getNextPageParam: () => null,
      enabled: false,
    });
    const unsubscribe = observer.subscribe(() => {});
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    sockets[0]!.receive('EVENT', { event_id: 'history-shown', event_type: 'debate.requests_changed', payload: {} });
    await flushInvalidations();

    expect(queryClient.getQueryData(historyKey)).toEqual(held);
    unsubscribe();
  });

  // Paging back ten pages, closing and coming back after they went stale re-asked all ten on mount.
  it('cuts history to its first page as soon as the timeline stops showing it', async () => {
    const historyKey = ['debates', 'account', 'user-a', 'history'];
    const page = (id: string, next: string | null) => ({ items: [{ id }], next_cursor: next });
    queryClient.setQueryData(historyKey, {
      pages: [page('a', 'c2'), page('b', 'c3'), page('c', null)],
      pageParams: [null, 'c2', 'c3'],
    });
    const observer = () =>
      new InfiniteQueryObserver(queryClient, {
        queryKey: historyKey,
        queryFn: () => new Promise<never>(() => {}),
        initialPageParam: null,
        getNextPageParam: () => null,
        enabled: false,
      });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    const first = observer().subscribe(() => {});
    const second = observer().subscribe(() => {});

    // Another view of it still open: nothing is cut.
    first();
    expect(queryClient.getQueryData<{ pages: unknown[] }>(historyKey)?.pages).toHaveLength(3);

    second();
    expect(queryClient.getQueryData(historyKey)).toEqual({ pages: [page('a', 'c2')], pageParams: [null] });
  });

  // The cut is not a fetch. Stamping the pages fresh and clearing an invalidation let the tab, opened
  // again inside `staleTime`, skip the refetch an ended request was waiting on.
  it('keeps history stale through the cut, so the tab opening again refetches it', async () => {
    invalidateQueries.mockRestore();
    const historyKey = ['debates', 'account', 'user-a', 'history'];
    const page = (id: string, next: string | null) => ({ items: [{ id }], next_cursor: next });
    queryClient.setQueryData(historyKey, {
      pages: [page('a', 'c2'), page('b', null)],
      pageParams: [null, 'c2'],
    });
    const updatedAt = queryClient.getQueryState(historyKey)!.dataUpdatedAt;
    const queryFn = vi.fn(async () => page('a', 'c2'));
    const observer = () =>
      new InfiniteQueryObserver(queryClient, {
        queryKey: historyKey,
        queryFn,
        initialPageParam: null as string | null,
        getNextPageParam: last => last.next_cursor,
        staleTime: 30_000,
        retry: false,
      });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    const unsubscribe = observer().subscribe(() => {});
    expect(queryFn).not.toHaveBeenCalled();
    // A request ended while the refetch that would have shown it was cancelled: still invalidated.
    await queryClient.invalidateQueries({ queryKey: historyKey, refetchType: 'none' });
    vi.advanceTimersByTime(5_000);

    unsubscribe();
    expect(queryClient.getQueryData(historyKey)).toEqual({ pages: [page('a', 'c2')], pageParams: [null] });
    await vi.runAllTicks();
    expect(queryClient.getQueryState(historyKey)).toMatchObject({ isInvalidated: true, dataUpdatedAt: updatedAt });

    // Back within 30s of the data: the mount refetches rather than trusting the cut as fresh.
    const again = observer().subscribe(() => {});
    expect(queryFn).toHaveBeenCalledTimes(1);
    again();
  });

  // An event is what moves something into the past; the history on screen has to be asked again.
  it('refetches the history the timeline is showing when a request changes', async () => {
    invalidateQueries.mockRestore();
    const historyKey = ['debates', 'account', 'user-a', 'history'];
    const queryFn = vi.fn(async () => ({ items: [], next_cursor: null }));
    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey: historyKey,
      queryFn,
      initialPageParam: null,
      getNextPageParam: () => null,
      staleTime: Infinity,
    });
    const unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    const before = queryFn.mock.calls.length;

    sockets[0]!.receive('EVENT', { event_id: 'history-active', event_type: 'debate.requests_changed', payload: {} });
    await flushInvalidations();

    expect(queryFn.mock.calls.length).toBe(before + 1);
    unsubscribe();
  });

  // Until geo-chat#299 deploys the route is a 404, and every request event would add another.
  it('does not ask again for history whose route was missing', async () => {
    invalidateQueries.mockRestore();
    const historyKey = ['debates', 'account', 'user-a', 'history'];
    const queryFn = vi.fn(async () => {
      throw new GeoChatRequestError('Not found', null, 404);
    });
    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey: historyKey,
      queryFn,
      initialPageParam: null,
      getNextPageParam: () => null,
      retry: false,
      staleTime: Infinity,
    });
    const unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    const before = queryFn.mock.calls.length;

    sockets[0]!.receive('EVENT', { event_id: 'history-missing', event_type: 'debate.requests_changed', payload: {} });
    await flushInvalidations();

    expect(queryFn.mock.calls.length).toBe(before);
    unsubscribe();
  });

  // Refetching history re-asks every page it holds, and `requests_changed` can come faster than that.
  // Cancelling the refetch at each flush meant a viewer paged back never saw it land.
  it('lets the history on screen finish refetching when another event comes in', async () => {
    invalidateQueries.mockRestore();
    const historyKey = ['debates', 'account', 'user-a', 'history'];
    const calls: { land: () => void; aborted: boolean }[] = [];
    const queryFn = vi.fn(({ signal }: { signal: AbortSignal }) => {
      const id = `page-${calls.length}`;
      return new Promise(resolve => {
        const call = { land: () => resolve({ items: [{ id }], next_cursor: null }), aborted: false };
        signal.addEventListener('abort', () => (call.aborted = true));
        calls.push(call);
      });
    });
    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey: historyKey,
      queryFn,
      initialPageParam: null,
      getNextPageParam: () => null,
      staleTime: Infinity,
      retry: false,
    });
    const unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.land();
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    for (const call of calls) call.land();
    await vi.runAllTicks();
    const before = calls.length;

    sockets[0]!.receive('EVENT', { event_id: 'history-1', event_type: 'debate.requests_changed', payload: {} });
    await flushInvalidations();
    expect(calls).toHaveLength(before + 1);
    const inFlight = calls[before]!;
    sockets[0]!.receive('EVENT', { event_id: 'history-2', event_type: 'debate.requests_changed', payload: {} });
    await flushInvalidations();

    // The second flush joined the refetch in flight instead of aborting and restarting it...
    expect(inFlight.aborted).toBe(false);
    expect(calls).toHaveLength(before + 1);
    inFlight.land();
    await vi.waitFor(() =>
      expect(queryClient.getQueryData<{ pages: { items: { id: string }[] }[] }>(historyKey)?.pages[0]!.items).toEqual([
        { id: `page-${before}` },
      ])
    );
    // ...and asks again once it has landed, so what is on screen postdates the second event.
    await vi.waitFor(() => expect(calls).toHaveLength(before + 2));
    calls[before + 1]!.land();
    unsubscribe();
  });

  // The tab closing while it pages back: the page in flight is cancelled first, then the cut, so it
  // cannot land afterwards and bring the rest back.
  it('cuts history to its first page once a page still loading has been cancelled', async () => {
    const historyKey = ['debates', 'account', 'user-a', 'history'];
    const page = (id: string, next: string | null) => ({ items: [{ id }], next_cursor: next });
    queryClient.setQueryData(historyKey, {
      pages: [page('a', 'c2'), page('b', 'c3')],
      pageParams: [null, 'c2'],
    });
    let land!: () => void;
    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey: historyKey,
      queryFn: () => new Promise<ReturnType<typeof page>>(resolve => (land = () => resolve(page('c', null)))),
      initialPageParam: null as string | null,
      getNextPageParam: last => last.next_cursor,
      staleTime: Infinity,
      retry: false,
    });
    const unsubscribe = observer.subscribe(() => {});
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    const paging = observer.fetchNextPage().catch(() => undefined);
    await vi.runAllTicks();
    expect(queryClient.getQueryCache().find({ queryKey: historyKey, exact: true })!.state.fetchStatus).toBe('fetching');

    unsubscribe();
    await vi.waitFor(() =>
      expect(queryClient.getQueryData(historyKey)).toEqual({ pages: [page('a', 'c2')], pageParams: [null] })
    );
    // The page it cancelled was wanted, so the cut leaves it to be asked for again.
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: historyKey, exact: true, refetchType: 'none' });
    land();
    await paging;
    expect(queryClient.getQueryData(historyKey)).toEqual({ pages: [page('a', 'c2')], pageParams: [null] });
  });

  describe('lobby card patches', () => {
    const lobbiesKey = ['debates', 'account', 'user-a', 'lobbies'];
    const myLobbyKey = ['debates', 'account', 'user-a', 'my-lobby'];
    const row = (lobbyId: string, headcount: number, asOf: string | null = null, viewerReminded = false) => ({
      lobby_id: lobbyId,
      name: lobbyId,
      scheduled: false,
      starts_at: '2026-10-07T12:00:00Z',
      opens_at: '2026-10-07T12:00:00Z',
      open: true,
      hosts: [],
      headcount,
      avatars: [],
      debating_count: 0,
      reminder_count: 0,
      viewer_reminded: viewerReminded,
      viewer_on_roster: false,
      as_of: asOf,
    });
    const card = (lobbyId: string, headcount: number, asOf: string) => {
      const { viewer_reminded: _r, viewer_on_roster: _o, as_of: _a, ...lobby } = row(lobbyId, headcount);
      return { status: 'listed', as_of: asOf, lobby };
    };

    async function started() {
      client.start(
        vi.fn(async () => 'privy-token'),
        'user-a'
      );
      await vi.runAllTicks();
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([]));
      await flushInvalidations();
      invalidateQueries.mockClear();
    }

    let eventCount = 0;
    async function lobbiesChanged(payload: Record<string, unknown>) {
      eventCount += 1;
      sockets[0]!.receive('EVENT', {
        event_id: `lobbies-${eventCount}`,
        event_type: 'debate.lobbies_changed',
        payload,
      });
      await flushInvalidations();
    }

    const cachedIds = () =>
      queryClient
        .getQueryData<{ lobbies: { lobby_id: string; headcount: number }[] }>(lobbiesKey)
        ?.lobbies.map(lobby => `${lobby.lobby_id}:${lobby.headcount}`);

    it('patches a cached row without refetching, keeping the viewer’s own fields', async () => {
      await started();
      queryClient.setQueryData(lobbiesKey, { lobbies: [row('aa', 3, null, true), row('bb', 2)] });

      await lobbiesChanged({ lobby_id: 'bb', lobby_card: card('bb', 5, '2026-10-07T12:00:01Z') });

      expect(cachedIds()).toEqual(['bb:5', 'aa:3']);
      expect(
        queryClient.getQueryData<{ lobbies: { viewer_reminded: boolean }[] }>(lobbiesKey)?.lobbies[1]
      ).toMatchObject({ viewer_reminded: true });
      expect(invalidateQueries).not.toHaveBeenCalledWith(expect.objectContaining({ queryKey: lobbiesKey }));
      expect(invalidateQueries).not.toHaveBeenCalledWith(expect.objectContaining({ queryKey: myLobbyKey }));
      expectInvalidated(invalidateQueries, {
        queryKey: [...lobbiesKey.slice(0, 3), 'lobby', 'bb'],
        refetchType: 'active',
      });
    });

    it('drops a patch no newer than the row, whether the GET or a patch set it', async () => {
      await started();
      queryClient.setQueryData(lobbiesKey, { lobbies: [row('aa', 3, '2026-10-07T12:00:04Z')] });

      await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 9, '2026-10-07T12:00:04Z') });
      expect(cachedIds()).toEqual(['aa:3']);

      await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 6, '2026-10-07T12:00:05Z') });
      await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 4, '2026-10-07T12:00:02Z') });
      expect(cachedIds()).toEqual(['aa:6']);
    });

    it('never adds a lobby from a patch', async () => {
      await started();
      queryClient.setQueryData(lobbiesKey, { lobbies: [row('aa', 3)] });

      await lobbiesChanged({ lobby_id: 'bb', lobby_card: card('bb', 1, '2026-10-07T12:00:01Z') });

      expect(cachedIds()).toEqual(['aa:3']);
      expect(invalidateQueries).not.toHaveBeenCalledWith(expect.objectContaining({ queryKey: lobbiesKey }));
    });

    /** A list GET per call: each resolves with its response when released, in call order. */
    function slowLobbyFetches(responses: object[]) {
      const releases: (() => void)[] = [];
      const fetchLobbies = vi.fn(() => {
        const response = responses[Math.min(fetchLobbies.mock.calls.length - 1, responses.length - 1)]!;
        return new Promise<object>(done => releases.push(() => done(response)));
      });
      return { fetchLobbies, release: (index: number) => releases[index]!() };
    }

    it('keeps a patch that lands during a GET when the older GET arrives, without asking again', async () => {
      await started();
      invalidateQueries.mockRestore();
      const { fetchLobbies, release } = slowLobbyFetches([{ lobbies: [row('aa', 3, '2026-10-07T12:00:01Z')] }]);
      const observer = new QueryObserver(queryClient, { queryKey: lobbiesKey, queryFn: fetchLobbies });
      const unsubscribe = observer.subscribe(() => undefined);
      release(0);
      await vi.waitFor(() => expect(cachedIds()).toEqual(['aa:3']));

      void observer.refetch();
      await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 8, '2026-10-07T12:00:05Z') });
      expect(cachedIds()).toEqual(['aa:8']);
      release(1);

      await vi.waitFor(() => expect(fetchLobbies).toHaveBeenCalledTimes(2));
      await vi.runAllTicks();
      expect(cachedIds()).toEqual(['aa:8']);
      unsubscribe();
    });

    it('applies a patch that lands during the first load once the list arrives', async () => {
      await started();
      invalidateQueries.mockRestore();
      const { fetchLobbies, release } = slowLobbyFetches([{ lobbies: [row('aa', 3, '2026-10-07T12:00:01Z')] }]);
      const observer = new QueryObserver(queryClient, { queryKey: lobbiesKey, queryFn: fetchLobbies });
      const unsubscribe = observer.subscribe(() => undefined);

      await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 8, '2026-10-07T12:00:05Z') });
      release(0);

      await vi.waitFor(() => expect(cachedIds()).toEqual(['aa:8']));
      expect(fetchLobbies).toHaveBeenCalledTimes(1);
      unsubscribe();
    });

    it('does not cancel a slow GET for a stream of patches, and drops held patches the GET has caught up with', async () => {
      await started();
      invalidateQueries.mockRestore();
      const { fetchLobbies, release } = slowLobbyFetches([
        { lobbies: [row('aa', 3, '2026-10-07T12:00:01Z')] },
        { lobbies: [row('aa', 6, '2026-10-07T12:00:04Z')] },
        { lobbies: [row('aa', 2, '2026-10-07T12:00:09Z')] },
      ]);
      const observer = new QueryObserver(queryClient, { queryKey: lobbiesKey, queryFn: fetchLobbies });
      const unsubscribe = observer.subscribe(() => undefined);
      release(0);
      await vi.waitFor(() => expect(cachedIds()).toEqual(['aa:3']));

      void observer.refetch();
      for (const [headcount, second] of [
        [4, 2],
        [5, 3],
        [7, 5],
      ] as const) {
        await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', headcount, `2026-10-07T12:00:0${second}Z`) });
      }
      release(1);
      await vi.waitFor(() => expect(fetchLobbies).toHaveBeenCalledTimes(2));
      await vi.runAllTicks();
      // The GET read the lobby at :04; the patch from :05 is newer and stays on top.
      expect(cachedIds()).toEqual(['aa:7']);

      void observer.refetch();
      release(2);
      await vi.waitFor(() => expect(cachedIds()).toEqual(['aa:2']));
      expect(fetchLobbies).toHaveBeenCalledTimes(3);
      unsubscribe();
    });

    it.each([
      ['no lobby_card', {}],
      ['another status', { lobby_card: { status: 'removed', as_of: '2026-10-07T12:00:01Z' } }],
      ['a card without as_of', { lobby_card: { ...card('aa', 1, ''), as_of: undefined } }],
    ])('refetches the list, not the viewer’s own lobby, for %s', async (_label, extra) => {
      await started();
      queryClient.setQueryData(lobbiesKey, { lobbies: [row('aa', 3)] });

      await lobbiesChanged({ lobby_id: 'aa', ...extra });

      expectInvalidated(invalidateQueries, { queryKey: lobbiesKey, refetchType: 'active' });
      expect(invalidateQueries).not.toHaveBeenCalledWith(expect.objectContaining({ queryKey: myLobbyKey }));
      expect(cachedIds()).toEqual(['aa:3']);
    });

    it('leaves the lobby page to debate.lobby_changed while the viewer is connected there', async () => {
      await started();
      const lobbyKey = [...lobbiesKey.slice(0, 3), 'lobby', 'aa'];
      queryClient.setQueryData(lobbiesKey, { lobbies: [row('aa', 3)] });
      queryClient.setQueryData(lobbyKey, { viewer: { connected: true } });

      await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 4, '2026-10-07T12:00:01Z') });
      expect(invalidateQueries).not.toHaveBeenCalledWith(expect.objectContaining({ queryKey: lobbyKey }));

      queryClient.setQueryData(lobbyKey, { viewer: { connected: false } });
      await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 5, '2026-10-07T12:00:02Z') });
      expectInvalidated(invalidateQueries, { queryKey: lobbyKey, refetchType: 'active' });
    });

    // GEO-3300. The calendar's week reads its own range, under the list's key.
    describe('on a calendar week', () => {
      const weekKey = [...lobbiesKey, 'calendar', 1, 2];
      const weekRow = (
        lobbyId: string,
        headcount: number,
        state: 'upcoming' | 'open' | 'ended',
        asOf: string | null = null
      ) => ({
        ...row(lobbyId, headcount, asOf),
        open: state === 'open',
        state,
        closed_at: state === 'ended' ? '2026-10-07T13:00:00Z' : null,
      });
      const weekIds = () =>
        queryClient
          .getQueryData<{ lobbies: { lobby_id: string; headcount: number; state: string }[] }>(weekKey)
          ?.lobbies.map(lobby => `${lobby.lobby_id}:${lobby.headcount}:${lobby.state}`);

      it('patches a lobby in the week too, keeping the week’s order and the viewer’s own fields', async () => {
        await started();
        queryClient.setQueryData(lobbiesKey, { lobbies: [row('aa', 3)] });
        queryClient.setQueryData(weekKey, {
          lobbies: [weekRow('bb', 1, 'upcoming'), { ...weekRow('aa', 3, 'open'), viewer_reminded: true }],
        });

        await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 7, '2026-10-07T12:00:01Z') });

        expect(weekIds()).toEqual(['bb:1:upcoming', 'aa:7:open']);
        expect(
          queryClient.getQueryData<{ lobbies: { viewer_reminded: boolean }[] }>(weekKey)?.lobbies[1]
        ).toMatchObject({ viewer_reminded: true });
      });

      it('patches the week even when the list is not cached', async () => {
        await started();
        queryClient.setQueryData(weekKey, { lobbies: [weekRow('aa', 3, 'open')] });

        await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 4, '2026-10-07T12:00:01Z') });

        expect(weekIds()).toEqual(['aa:4:open']);
      });

      it('leaves an ended lobby ended', async () => {
        await started();
        queryClient.setQueryData(weekKey, { lobbies: [weekRow('aa', 3, 'ended')] });

        await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 9, '2026-10-07T12:00:01Z') });

        expect(weekIds()).toEqual(['aa:3:ended']);
      });

      // Copilot on #2850: the list used to drop a patch as soon as it caught up, even with a week
      // read from before that patch still in flight, which then landed with nothing to lay over it.
      it('keeps a patch for a week read still in flight when the list catches up first', async () => {
        await started();
        queryClient.setQueryData(lobbiesKey, { lobbies: [row('aa', 3, '2026-10-07T12:00:01Z')] });
        queryClient.setQueryData(weekKey, { lobbies: [weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z')] });

        // A week read that started before the patch, held open.
        let releaseWeek!: () => void;
        const weekRead = queryClient.fetchQuery({
          queryKey: weekKey,
          queryFn: () =>
            new Promise<object>(done => {
              releaseWeek = () => done({ lobbies: [weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z')] });
            }),
        });
        await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 8, '2026-10-07T12:00:05Z') });

        // The list catches up with the patch before the week read lands.
        await queryClient.fetchQuery({
          queryKey: lobbiesKey,
          queryFn: async () => ({ lobbies: [row('aa', 8, '2026-10-07T12:00:05Z')] }),
        });
        releaseWeek();
        await weekRead;

        expect(weekIds()).toEqual(['aa:8:open']);
      });

      // Copilot on #2850: a lobby the capped list never returns could only be released by the list,
      // so its patch was held for the session and laid over every week on every update.
      describe('releasing a calendar-only lobby’s patch', () => {
        /** Whether `aa`'s patch is still held: a stale week row is re-patched by the next overlay. */
        async function aaStillHeld() {
          queryClient.setQueryData(weekKey, {
            lobbies: [
              weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z'),
              weekRow('bb', 1, 'open', '2026-10-07T12:00:01Z'),
            ],
          });
          await lobbiesChanged({ lobby_id: 'bb', lobby_card: card('bb', 2, '2026-10-07T12:00:09Z') });
          return weekIds()?.[0] === 'aa:8:open';
        }

        it('lets a week read that has caught up release it', async () => {
          await started();
          queryClient.setQueryData(weekKey, { lobbies: [weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z')] });
          await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 8, '2026-10-07T12:00:05Z') });

          await queryClient.fetchQuery({
            queryKey: weekKey,
            queryFn: async () => ({ lobbies: [weekRow('aa', 8, 'open', '2026-10-07T12:00:05Z')] }),
          });

          expect(await aaStillHeld()).toBe(false);
        });

        // Copilot on #2850: a week that caught up while the list was in flight used to forget it had,
        // and a list landing without that lobby left the patch held for the session.
        it('releases it once the last read in flight lands, a week having caught up meanwhile', async () => {
          await started();
          queryClient.setQueryData(weekKey, { lobbies: [weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z')] });
          let releaseList!: () => void;
          const listRead = queryClient.fetchQuery({
            queryKey: lobbiesKey,
            queryFn: () => new Promise<object>(done => (releaseList = () => done({ lobbies: [] }))),
          });
          await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 8, '2026-10-07T12:00:05Z') });

          await queryClient.fetchQuery({
            queryKey: weekKey,
            queryFn: async () => ({ lobbies: [weekRow('aa', 8, 'open', '2026-10-07T12:00:05Z')] }),
          });
          // The list lands last, without the lobby.
          releaseList();
          await listRead;

          expect(await aaStillHeld()).toBe(false);
        });

        // Copilot on #2850: the week's catch-up was read after the overlay had already written the
        // patch's own `as_of` into it, so a stale week looked caught up and released the patch.
        it('judges a week’s catch-up by what the read returned, not by the patched cache', async () => {
          await started();
          queryClient.setQueryData(weekKey, { lobbies: [weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z')] });
          await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 8, '2026-10-07T12:00:05Z') });

          // A week read from before the patch lands, with nothing else in flight.
          await queryClient.fetchQuery({
            queryKey: weekKey,
            queryFn: async () => ({ lobbies: [weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z')] }),
          });

          expect(await aaStillHeld()).toBe(true);
        });

        it('keeps a newer patch that arrived after the catch-up was remembered', async () => {
          await started();
          queryClient.setQueryData(weekKey, { lobbies: [weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z')] });
          let releaseList!: () => void;
          const listRead = queryClient.fetchQuery({
            queryKey: lobbiesKey,
            queryFn: () => new Promise<object>(done => (releaseList = () => done({ lobbies: [] }))),
          });
          await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 8, '2026-10-07T12:00:05Z') });
          await queryClient.fetchQuery({
            queryKey: weekKey,
            queryFn: async () => ({ lobbies: [weekRow('aa', 8, 'open', '2026-10-07T12:00:05Z')] }),
          });
          // A newer patch, which no read has caught up with.
          await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 9, '2026-10-07T12:00:07Z') });
          releaseList();
          await listRead;

          // Still held: a stale row is re-patched to the newer count.
          queryClient.setQueryData(weekKey, { lobbies: [weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z')] });
          await lobbiesChanged({ lobby_id: 'bb', lobby_card: card('bb', 2, '2026-10-07T12:00:09Z') });
          expect(weekIds()?.[0]).toBe('aa:9:open');
        });

        it('lays the patch over a read that predates it before releasing it', async () => {
          await started();
          queryClient.setQueryData(weekKey, { lobbies: [weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z')] });
          // A list read from before the patch, still in flight.
          let releaseList!: () => void;
          const listRead = queryClient.fetchQuery({
            queryKey: lobbiesKey,
            queryFn: () =>
              new Promise<object>(
                done => (releaseList = () => done({ lobbies: [row('aa', 3, '2026-10-07T12:00:01Z')] }))
              ),
          });
          await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 8, '2026-10-07T12:00:05Z') });
          await queryClient.fetchQuery({
            queryKey: weekKey,
            queryFn: async () => ({ lobbies: [weekRow('aa', 8, 'open', '2026-10-07T12:00:05Z')] }),
          });

          releaseList();
          await listRead;

          expect(cachedIds()).toEqual(['aa:8']);
        });

        it('keeps it while another lobby read is still in flight, which may predate it', async () => {
          await started();
          queryClient.setQueryData(weekKey, { lobbies: [weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z')] });
          let releaseList!: () => void;
          const listRead = queryClient.fetchQuery({
            queryKey: lobbiesKey,
            queryFn: () => new Promise<object>(done => (releaseList = () => done({ lobbies: [] }))),
          });
          await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 8, '2026-10-07T12:00:05Z') });

          await queryClient.fetchQuery({
            queryKey: [...lobbiesKey, 'calendar', 3, 4],
            queryFn: async () => ({ lobbies: [weekRow('aa', 8, 'open', '2026-10-07T12:00:05Z')] }),
          });
          const held = await aaStillHeld();
          releaseList();
          await listRead;

          expect(held).toBe(true);
        });
      });

      it('lays a held patch over a week read before it', async () => {
        await started();
        queryClient.setQueryData(lobbiesKey, { lobbies: [row('aa', 3)] });
        await lobbiesChanged({ lobby_id: 'aa', lobby_card: card('aa', 8, '2026-10-07T12:00:05Z') });

        // A week fetched now, from a read taken before that patch.
        await queryClient.fetchQuery({
          queryKey: weekKey,
          queryFn: async () => ({ lobbies: [weekRow('aa', 3, 'open', '2026-10-07T12:00:01Z')] }),
        });

        expect(weekIds()).toEqual(['aa:8:open']);
      });
    });
  });

  describe('lobby guest count', () => {
    const lobbyKey = ['debates', 'account', 'user-a', 'lobby', 'abcd'];

    async function guestsChanged(payload: Record<string, unknown>) {
      client.start(
        vi.fn(async () => 'privy-token'),
        'user-a'
      );
      await vi.runAllTicks();
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([]));
      await flushInvalidations();
      invalidateQueries.mockClear();
      sockets[0]!.receive('EVENT', { event_id: 'guests-1', event_type: 'debate.lobby_guests_changed', payload });
      await flushInvalidations();
    }

    it('patches the cached view’s count and never refetches', async () => {
      queryClient.setQueryData(lobbyKey, { lobby_id: 'abcd', guest_count: 1, members: [] });
      await guestsChanged({ lobby_id: 'AB-CD', guest_count: 4 });
      expect(queryClient.getQueryData<{ guest_count: number }>(lobbyKey)?.guest_count).toBe(4);
      expect(invalidateQueries).not.toHaveBeenCalled();
    });

    it.each([
      ['no cached view', undefined, { lobby_id: 'AB-CD', guest_count: 4 }],
      ['an unreadable count', { lobby_id: 'abcd', guest_count: 1 }, { lobby_id: 'AB-CD', guest_count: 'x' }],
    ])('leaves %s alone', async (_label, cached, payload) => {
      if (cached) queryClient.setQueryData(lobbyKey, cached);
      await guestsChanged(payload);
      expect(queryClient.getQueryData(lobbyKey)).toEqual(cached);
      expect(invalidateQueries).not.toHaveBeenCalled();
    });
  });

  describe('space calls changed', () => {
    async function spaceCallsChanged(payload: Record<string, unknown>) {
      client.start(
        vi.fn(async () => 'privy-token'),
        'user-a'
      );
      await vi.runAllTicks();
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([]));
      await flushInvalidations();
      invalidateQueries.mockClear();
      sockets[0]!.receive('EVENT', { event_id: 'calls-1', event_type: 'debate.space_calls_changed', payload });
      await flushInvalidations();
    }

    const pastKey = ['debates', 'space-past-calls', 'sp1'];
    const pastPage = (id: string, next: string | null) => ({ calls: [{ call_id: id }], next_cursor: next });
    const pagedBack = () => ({
      pages: [pastPage('a', 'c2'), pastPage('b', 'c3'), pastPage('c', null)],
      pageParams: [null, 'c2', 'c3'],
    });

    // An infinite query's refetch re-reads every page it holds; a call ending changes the newest one.
    it('holds past calls nobody is looking at to their first page, so the next read asks for one', async () => {
      queryClient.setQueryData(pastKey, pagedBack());
      await spaceCallsChanged({ space_id: 'SP-1', change: 'ended' });
      expect(queryClient.getQueryData(pastKey)).toEqual({ pages: [pastPage('a', 'c2')], pageParams: [null] });

      const queryFn = vi.fn(async () => pastPage('a2', 'c2'));
      await queryClient.fetchInfiniteQuery({
        queryKey: pastKey,
        queryFn,
        initialPageParam: null as string | null,
        getNextPageParam: (page: { next_cursor: string | null }) => page.next_cursor,
      });
      expect(queryFn).toHaveBeenCalledOnce();
    });

    it('cuts past calls nobody is looking at on a broad reconcile too', async () => {
      queryClient.setQueryData(pastKey, pagedBack());
      client.start(
        vi.fn(async () => 'privy-token'),
        'user-a'
      );
      await vi.runAllTicks();
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([]));
      await flushInvalidations();
      expect(queryClient.getQueryData<{ pages: unknown[] }>(pastKey)?.pages).toHaveLength(1);
    });

    it('keeps every page of past calls on screen', async () => {
      queryClient.setQueryData(pastKey, pagedBack());
      const observer = new InfiniteQueryObserver(queryClient, {
        queryKey: pastKey,
        queryFn: () => new Promise<never>(() => {}),
        initialPageParam: null,
        getNextPageParam: () => null,
        enabled: false,
      });
      const unsubscribe = observer.subscribe(() => {});
      await spaceCallsChanged({ space_id: 'SP-1', change: 'ended' });
      expect(queryClient.getQueryData(pastKey)).toEqual(pagedBack());
      unsubscribe();
      await vi.runAllTicks();
      expect(queryClient.getQueryData<{ pages: unknown[] }>(pastKey)?.pages).toHaveLength(1);
    });

    it('lets past calls on screen finish refetching when another call ends', async () => {
      invalidateQueries.mockRestore();
      const calls: { land: () => void; aborted: boolean }[] = [];
      const queryFn = vi.fn(({ signal }: { signal: AbortSignal }) => {
        const id = `page-${calls.length}`;
        return new Promise(resolve => {
          const call = { land: () => resolve(pastPage(id, null)), aborted: false };
          signal.addEventListener('abort', () => (call.aborted = true));
          calls.push(call);
        });
      });
      const observer = new InfiniteQueryObserver(queryClient, {
        queryKey: pastKey,
        queryFn,
        initialPageParam: null,
        getNextPageParam: () => null,
        staleTime: Infinity,
        retry: false,
      });
      const unsubscribe = observer.subscribe(() => {});
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      calls[0]!.land();
      client.start(
        vi.fn(async () => 'privy-token'),
        'user-a'
      );
      await vi.runAllTicks();
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([]));
      await flushInvalidations();
      for (const call of calls) call.land();
      await vi.runAllTicks();
      const before = calls.length;

      const ended = (id: string) =>
        sockets[0]!.receive('EVENT', {
          event_id: id,
          event_type: 'debate.space_calls_changed',
          payload: { space_id: 'SP-1', change: 'ended' },
        });
      ended('calls-a');
      await flushInvalidations();
      expect(calls).toHaveLength(before + 1);
      ended('calls-b');
      await flushInvalidations();
      expect(calls[before]!.aborted).toBe(false);
      calls[before]!.land();
      await vi.waitFor(() => expect(calls).toHaveLength(before + 2));
      calls[before + 1]!.land();
      unsubscribe();
    });

    it('refetches the list, and the call it names (GEO-3420)', async () => {
      await spaceCallsChanged({ space_id: 'SP-1', lobby_id: 'AB-CD' });
      expectInvalidated(invalidateQueries, { queryKey: ['debates', 'space-calls', 'sp1'], refetchType: 'active' });
      expectInvalidated(invalidateQueries, {
        queryKey: ['debates', 'account', 'user-a', 'lobby', 'abcd'],
        refetchType: 'active',
      });
    });

    /** The keyed invalidations, and whether the space's calls not yet open were refetched too. */
    function invalidated() {
      const filters: Record<string, unknown>[] = invalidateQueries.mock.calls.map(
        (call: unknown[]) => call[0] as Record<string, unknown>
      );
      return {
        keyed: filters.filter(filter => typeof filter.predicate !== 'function'),
        preOpen: filters.some(filter => typeof filter.predicate === 'function'),
      };
    }

    it('refetches the lists and the calls not yet open when no call is named', async () => {
      await spaceCallsChanged({ space_id: 'sp1' });
      expect(invalidated()).toEqual({
        keyed: [
          { queryKey: ['debates', 'space-calls', 'sp1'], refetchType: 'active' },
          { queryKey: ['debates', 'space-past-calls', 'sp1'], refetchType: 'active' },
        ],
        preOpen: true,
      });
    });

    it.each([
      ['started', [['debates', 'space-calls', 'sp1']], false],
      [
        'opened',
        [
          ['debates', 'space-calls', 'sp1'],
          ['debates', 'space-past-calls', 'sp1'],
        ],
        true,
      ],
      ['schedule', [['debates', 'space-calls', 'sp1']], true],
      [
        'ended',
        [
          ['debates', 'space-calls', 'sp1'],
          ['debates', 'space-past-calls', 'sp1'],
        ],
        false,
      ],
      ['agenda', [], false],
    ])('narrows a rowless %s to its own data', async (change, keys, preOpen) => {
      await spaceCallsChanged({ space_id: 'sp1', change });
      expect(invalidated()).toEqual({ keyed: keys.map(queryKey => ({ queryKey, refetchType: 'active' })), preOpen });
    });

    it('refetches only the call for its agenda', async () => {
      await spaceCallsChanged({ space_id: 'sp1', lobby_id: 'AB-CD', change: 'agenda' });
      expect(invalidateQueries.mock.calls.map((call: unknown[]) => call[0])).toEqual([
        { queryKey: ['debates', 'account', 'user-a', 'lobby', 'abcd'], refetchType: 'active' },
      ]);
    });

    it('refetches this account’s cached calls not yet open in the space on a schedule change, and nothing else', async () => {
      const call = (spaceId: string, status: string) => ({
        lobby_id: 'x',
        access: status === 'not_yet_open' ? { status, opens_at: '2026-11-04T15:50:00Z' } : { status },
        call: { space_id: spaceId, space_name: null, started_by: null },
      });
      const preOpen = ['debates', 'account', 'user-a', 'lobby', 'call1'];
      const open = ['debates', 'account', 'user-a', 'lobby', 'call2'];
      const elsewhere = ['debates', 'account', 'user-a', 'lobby', 'call3'];
      queryClient.setQueryData(preOpen, call('SP-1', 'not_yet_open'));
      queryClient.setQueryData(open, call('sp1', 'admitted'));
      queryClient.setQueryData(elsewhere, call('sp2', 'not_yet_open'));
      queryClient.setQueryData(['debates', 'account', 'user-b', 'lobby', 'call1'], call('sp1', 'not_yet_open'));

      await spaceCallsChanged({ space_id: 'sp1', change: 'schedule' });
      const all: QueryFilters[] = invalidateQueries.mock.calls.map((args: unknown[]) => args[0] as QueryFilters);
      const filters = all.find(filter => filter.predicate)!;
      const matched = queryClient
        .getQueryCache()
        .findAll()
        .filter(query => matchQuery(filters, query))
        .map(query => query.queryKey);
      expect(matched).toEqual([preOpen]);
    });

    it('refetches the pre-call page of a call that opened early, by its id however spelled', async () => {
      const view = (lobbyId: string, status: string) => ({
        lobby_id: lobbyId,
        access: status === 'not_yet_open' ? { status, opens_at: '2026-11-04T15:50:00Z' } : { status },
        call: { space_id: 'sp1', space_name: null, started_by: null },
      });
      const preOpen = ['debates', 'account', 'user-a', 'lobby', 'abcd'];
      const otherCall = ['debates', 'account', 'user-a', 'lobby', 'ef01'];
      queryClient.setQueryData(preOpen, view('AB-CD', 'not_yet_open'));
      queryClient.setQueryData(otherCall, view('ef01', 'not_yet_open'));
      const row = { call_id: 'abcd', as_of: '2026-11-04T15:20:00.000001Z', hosts: [], avatars: [], headcount: 1 };

      await spaceCallsChanged({ space_id: 'sp1', space_call: { status: 'live', as_of: row.as_of, call: row } });
      const all: QueryFilters[] = invalidateQueries.mock.calls.map((args: unknown[]) => args[0] as QueryFilters);
      const matched = queryClient
        .getQueryCache()
        .findAll()
        .filter(query => all.some(filters => matchQuery(filters, query)))
        .map(query => query.queryKey);
      expect(matched).toEqual([preOpen]);
    });

    it('patches a live row into the live list and leaves the past pages alone', async () => {
      const call = {
        call_id: 'call1',
        name: 'Weekly',
        starts_at: '2026-10-23T15:00:00Z',
        started_by: null,
        hosts: [],
        headcount: 1,
        avatars: [],
        as_of: '2026-10-23T15:04:11.000001Z',
      };
      const liveKey = ['debates', 'space-calls', 'sp1', 'user-a'];
      const pastKey = ['debates', 'space-past-calls', 'sp1'];
      const past = { pages: [{ calls: [], next_cursor: null }], pageParams: [null] };
      queryClient.setQueryData(liveKey, { space_id: 'sp1', supported: true, viewer_can_start: false, calls: [call] });
      queryClient.setQueryData(pastKey, past);

      const newer = { ...call, headcount: 3, as_of: '2026-10-23T15:04:11.000002Z' };
      await spaceCallsChanged({ space_id: 'sp1', space_call: { status: 'live', as_of: newer.as_of, call: newer } });

      expect(queryClient.getQueryData<{ calls: { headcount: number }[] }>(liveKey)?.calls[0]?.headcount).toBe(3);
      expect(queryClient.getQueryData(pastKey)).toBe(past);
      expect(invalidateQueries).not.toHaveBeenCalled();
    });

    it('refetches the past calls when a call ends', async () => {
      await spaceCallsChanged({
        space_id: 'sp1',
        space_call: {
          status: 'ended',
          as_of: '2026-10-23T16:00:00Z',
          call: { call_id: 'call1', as_of: '2026-10-23T16:00:00Z', hosts: [], avatars: [], headcount: 0 },
        },
      });
      expectInvalidated(invalidateQueries, { queryKey: ['debates', 'space-past-calls', 'sp1'], refetchType: 'active' });
    });
  });

  describe('lobby claim lists', () => {
    const lobbyKey = ['debates', 'account', 'user-a', 'lobby', 'abcd'];
    const list = (entityId: string, position: number) => ({
      entity_id: entityId,
      space_id: 's1',
      position,
      added_by: null,
      added_at: '2026-10-13T12:00:00Z',
    });

    async function listsChanged(payload: Record<string, unknown>) {
      client.start(
        vi.fn(async () => 'privy-token'),
        'user-a'
      );
      await vi.runAllTicks();
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([]));
      await flushInvalidations();
      invalidateQueries.mockClear();
      sockets[0]!.receive('EVENT', { event_id: 'lists-1', event_type: 'debate.lobby_claim_lists_changed', payload });
      await flushInvalidations();
    }

    it('lays newer lists over the cached view and never refetches', async () => {
      queryClient.setQueryData(lobbyKey, {
        lobby_id: 'abcd',
        claim_lists: [list('p1', 0)],
        claim_lists_as_of: '2026-10-13T12:00:00.000100Z',
      });
      await listsChanged({
        lobby_id: 'AB-CD',
        lobby_claim_lists: {
          lobby_id: 'AB-CD',
          as_of: '2026-10-13T12:00:00.000200Z',
          claim_lists: [list('p1', 0), list('p2', 1)],
        },
      });
      expect(queryClient.getQueryData<{ claim_lists: unknown[] }>(lobbyKey)?.claim_lists).toHaveLength(2);
      expect(invalidateQueries).not.toHaveBeenCalled();
    });

    it.each([
      ['an older state', { lobby_id: 'AB-CD', as_of: '2026-10-13T12:00:00Z', claim_lists: [] }],
      ['an unreadable payload', { lobby_id: 'AB-CD', claim_lists: 'x' }],
    ])('ignores %s', async (_label, lobbyClaimLists) => {
      queryClient.setQueryData(lobbyKey, {
        lobby_id: 'abcd',
        claim_lists: [list('p1', 0)],
        claim_lists_as_of: '2026-10-13T12:00:00.000100Z',
      });
      await listsChanged({ lobby_id: 'AB-CD', lobby_claim_lists: lobbyClaimLists });
      expect(queryClient.getQueryData<{ claim_lists: unknown[] }>(lobbyKey)?.claim_lists).toHaveLength(1);
      expect(invalidateQueries).not.toHaveBeenCalled();
    });
  });

  describe('lobby highlights', () => {
    const highlightsKey = ['debates', 'account', 'user-a', 'lobby-highlights', 'abcd'];
    const state = (asOf: string | null, agree: number) => ({
      lobby_id: 'AB-CD',
      as_of: asOf,
      highlights: [],
      room_vote: {
        vote_id: 'v1',
        claim: { id: 'c1', space_id: 's', claim_entity_id: 'e', claim: 'Claim', description: null },
        started_by: null,
        started_at: '2026-10-07T12:00:00Z',
        tally: { agree, disagree: 0, eligible: 4 },
      },
    });

    async function started() {
      client.start(
        vi.fn(async () => 'privy-token'),
        'user-a'
      );
      await vi.runAllTicks();
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([]));
      await flushInvalidations();
      invalidateQueries.mockClear();
    }

    let eventCount = 0;
    async function highlightsChanged(lobbyHighlights: unknown) {
      eventCount += 1;
      sockets[0]!.receive('EVENT', {
        event_id: `highlights-${eventCount}`,
        event_type: 'debate.lobby_highlights_changed',
        payload: { lobby_id: 'AB-CD', lobby_highlights: lobbyHighlights },
      });
      await flushInvalidations();
    }

    const cachedAgree = () =>
      queryClient.getQueryData<{ room_vote: { tally: { agree: number } } }>(highlightsKey)?.room_vote.tally.agree;

    it('replaces the cached state with a newer one, keeping the viewer, and never refetches', async () => {
      await started();
      queryClient.setQueryData(highlightsKey, {
        ...state('2026-10-07T12:00:01.000100Z', 1),
        viewer: { room_vote_position: true, vote_id: 'v1' },
      });

      await highlightsChanged(state('2026-10-07T12:00:01.000200Z', 2));

      expect(cachedAgree()).toBe(2);
      expect(queryClient.getQueryData<{ viewer: unknown }>(highlightsKey)?.viewer).toEqual({
        room_vote_position: true,
        vote_id: 'v1',
      });
      expect(invalidateQueries).not.toHaveBeenCalled();
    });

    it.each([
      ['an older state', state('2026-10-07T12:00:00.9Z', 5)],
      ['the same state', state('2026-10-07T12:00:01.0001Z', 5)],
      ['an unreadable payload', { lobby_id: 'AB-CD' }],
    ])('ignores %s', async (_label, payload) => {
      await started();
      queryClient.setQueryData(highlightsKey, {
        ...state('2026-10-07T12:00:01.000100Z', 1),
        viewer: { room_vote_position: null, vote_id: 'v1' },
      });

      await highlightsChanged(payload);

      expect(cachedAgree()).toBe(1);
      expect(invalidateQueries).not.toHaveBeenCalled();
    });

    it('seeds the cache while the first GET is in flight, and an older GET keeps it', async () => {
      await started();
      let respond!: (value: LobbyHighlightsState) => void;
      const fetched = new Promise<LobbyHighlightsState>(resolve => (respond = resolve));
      // As `useLobbyHighlights` does: the GET settles against whatever the cache holds by then.
      const fetching = queryClient.fetchQuery({
        queryKey: highlightsKey,
        queryFn: async () => {
          const response = await fetched;
          return settleFetchedLobbyHighlights(queryClient.getQueryData<LobbyHighlightsState>(highlightsKey), response);
        },
      });

      await highlightsChanged(state('2026-10-07T12:00:02Z', 3));
      expect(cachedAgree()).toBe(3);
      expect(queryClient.getQueryData<{ viewer: unknown }>(highlightsKey)?.viewer).toEqual({
        room_vote_position: null,
        vote_id: null,
      });

      respond({ ...state('2026-10-07T12:00:01Z', 1), viewer: { room_vote_position: true, vote_id: 'v1' } });
      await fetching;
      expect(cachedAgree()).toBe(3);
      expect(queryClient.getQueryData<{ viewer: unknown }>(highlightsKey)?.viewer).toEqual({
        room_vote_position: true,
        vote_id: 'v1',
      });
      expect(invalidateQueries).not.toHaveBeenCalled();
    });

    it('applies an event to a lobby on screen whose first GET failed, but not once nothing shows it', async () => {
      await started();
      const observer = new QueryObserver(queryClient, {
        queryKey: highlightsKey,
        queryFn: () => Promise.reject(new Error('down')),
        retry: false,
      });
      const unsubscribe = observer.subscribe(() => undefined);
      await vi.waitFor(() => expect(observer.getCurrentResult().isError).toBe(true));

      await highlightsChanged(state('2026-10-07T12:00:01Z', 2));
      expect(cachedAgree()).toBe(2);

      unsubscribe();
      queryClient.removeQueries({ queryKey: highlightsKey });
      const unshown = new QueryObserver(queryClient, {
        queryKey: highlightsKey,
        queryFn: () => Promise.reject(new Error('down')),
        retry: false,
      });
      const stop = unshown.subscribe(() => undefined);
      await vi.waitFor(() => expect(unshown.getCurrentResult().isError).toBe(true));
      stop();
      await highlightsChanged(state('2026-10-07T12:00:02Z', 4));
      expect(queryClient.getQueryData(highlightsKey)).toBeUndefined();
    });

    it('leaves a lobby whose highlights were never read uncached', async () => {
      await started();
      await highlightsChanged(state('2026-10-07T12:00:01Z', 1));
      expect(queryClient.getQueryData(highlightsKey)).toBeUndefined();
    });
  });

  it('subscribes to the matchmaking scope and reconciles every hub query on confirmation', async () => {
    const release = client.retainScope({ scope: 'matchmaking' });

    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    expect(sockets[0]!.sent).toContainEqual(
      expect.objectContaining({ op: 'SUBSCRIBE', payload: { scope: 'matchmaking' } })
    );
    invalidateQueries.mockClear();

    sockets[0]!.receive('READY', readyPayload([{ scope: 'matchmaking' }]));
    await flushInvalidations();

    for (const kind of ['people', 'matchmaking-claims', 'matches', 'lobbies', 'lobby', 'lobby-claims']) {
      expectInvalidated(invalidateQueries, {
        queryKey: ['debates', 'account', 'user-a', kind],
        refetchType: 'active',
      });
    }

    release();
    expect(sockets[0]!.sent).toContainEqual(
      expect.objectContaining({ op: 'UNSUBSCRIBE', payload: { scope: 'matchmaking' } })
    );
  });

  it('subscribes a space chat room in the room shape and applies its events to the cached room', async () => {
    const roomId = '0192aaaa-0000-7000-8000-000000000001';
    const dashless = '0192aaaa000070008000000000000001';
    const key = ['debates', 'account', 'user-a', 'space-chat', dashless];
    queryClient.setQueryData<SpaceChatState>(key, { messages: [], nextBefore: null, pending: [] });
    const release = client.retainScope({
      scope: 'chat-room',
      space_id: 'space-1',
      room_id: roomId,
      room_kind: 'member',
    });

    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    const roomPayload = { space_id: 'space-1', room_id: roomId, room_kind: 'member', resume_after_seq: null };
    expect(sockets[0]!.sent).toContainEqual(expect.objectContaining({ op: 'SUBSCRIBE', payload: roomPayload }));
    invalidateQueries.mockClear();

    // READY echoes it dashless; the confirmation refetches the room's first page.
    sockets[0]!.receive(
      'READY',
      readyPayload([{ space_id: 'space-1', room_id: dashless, room_kind: 'member', resume_after_seq: null }])
    );
    await flushInvalidations();
    expectInvalidated(invalidateQueries, { queryKey: key, refetchType: 'active' });

    const message = {
      id: '0195000000007000800000000000beef',
      room_id: dashless,
      room_kind: 'member',
      author_id: 'author',
      client_nonce: 'c-1',
      reply_to_message_id: null,
      body: 'hello',
      attachment_ids: [],
      created_at: '2026-07-20T12:00:01Z',
      edited_at: null,
      deleted_at: null,
      reactions: [],
    };
    sockets[0]!.receiveRaw(
      JSON.stringify({
        v: 1,
        op: 'EVENT',
        seq: 7,
        request_id: null,
        space_id: 'space-1',
        room_id: dashless,
        room_kind: 'member',
        payload: { event_type: 'message.created', payload: { message } },
      })
    );
    expect(queryClient.getQueryData<SpaceChatState>(key)?.messages.map(item => item.body)).toEqual(['hello']);

    release();
    expect(sockets[0]!.sent).toContainEqual(expect.objectContaining({ op: 'UNSUBSCRIBE', payload: roomPayload }));
  });

  it('reports a chat room live only once READY confirms it, and not while it is refused', async () => {
    const roomId = '0192aaaa-0000-7000-8000-000000000001';
    const dashless = '0192aaaa000070008000000000000001';
    const scope = { scope: 'chat-room', space_id: 'space-1', room_id: roomId, room_kind: 'member' } as const;
    const echo = { space_id: 'space-1', room_id: dashless, room_kind: 'member', resume_after_seq: null };
    const listener = vi.fn();
    client.subscribe(listener);
    client.retainScope(scope);
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    // The gateway is ready, but the room is still pending.
    expect(client.getSnapshot().status).toBe('ready');
    expect(client.isScopeLive(scope)).toBe(false);

    listener.mockClear();
    sockets[0]!.receive('READY', readyPayload([echo]));
    await flushInvalidations();
    expect(client.isScopeLive(scope)).toBe(true);
    expect(listener).toHaveBeenCalled();

    // Refused later, say once membership is revoked: the room polls while the gateway stays ready.
    listener.mockClear();
    sockets[0]!.receive('ERROR', { code: 'subscription_forbidden', subscription: echo });
    expect(client.getSnapshot().status).toBe('ready');
    expect(client.isScopeLive(scope)).toBe(false);
    expect(listener).toHaveBeenCalled();
  });

  describe('channels (GEO-3818)', () => {
    const roomId = '0192aaaa-0000-7000-8000-000000000009';
    const dashless = '0192aaaa000070008000000000000009';
    const scope = { scope: 'chat-room', space_id: 'space-1', room_id: roomId, room_kind: 'channel' } as const;
    const echo = { space_id: 'space-1', room_id: dashless, room_kind: 'channel', resume_after_seq: null };
    const roomsKey = ['debates', 'account', 'user-a', 'space-chat-rooms', 'space-1'];
    const archivedKey = [...roomsKey, 'archived'];

    async function connected() {
      const release = client.retainScope(scope);
      client.start(
        vi.fn(async () => 'privy-token'),
        'user-a'
      );
      await vi.runAllTicks();
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([echo]));
      await flushInvalidations();
      invalidateQueries.mockClear();
      return release;
    }

    function roomEvent(payload: unknown) {
      sockets[0]!.receiveRaw(
        JSON.stringify({
          v: 1,
          op: 'EVENT',
          seq: 9,
          space_id: 'space-1',
          room_id: dashless,
          room_kind: 'channel',
          payload,
        })
      );
    }

    it('subscribes a channel in the room shape', async () => {
      await connected();
      expect(sockets[0]!.sent).toContainEqual(
        expect.objectContaining({ op: 'SUBSCRIBE', payload: { ...echo, room_id: roomId } })
      );
      expect(client.isScopeLive(scope)).toBe(true);
    });

    it('patches every cached room list on a newer channel.updated, then re-reads them', async () => {
      const row = { id: dashless, space_id: 'space-1', kind: 'channel', name: 'markets', version: 1, can_post: true };
      queryClient.setQueryData(roomsKey, {
        supported: true,
        rooms: [row],
        channelsEnabled: true,
        canManageChannels: false,
      });
      queryClient.setQueryData(archivedKey, {
        supported: true,
        rooms: [row],
        channelsEnabled: true,
        canManageChannels: false,
      });
      await connected();

      roomEvent({
        event_type: 'channel.updated',
        payload: { room: { ...row, can_post: undefined, name: 'prices', version: 2 } },
      });
      for (const key of [roomsKey, archivedKey]) {
        expect(queryClient.getQueryData<{ rooms: { name: string; can_post: boolean }[] }>(key)?.rooms[0]).toMatchObject(
          {
            name: 'prices',
            can_post: true,
          }
        );
      }
      await flushInvalidations();
      expectInvalidated(invalidateQueries, { queryKey: roomsKey, refetchType: 'active' });
    });

    it('re-reads the channel’s people on channel.members_changed', async () => {
      await connected();
      roomEvent({
        event_type: 'channel.members_changed',
        payload: { room_id: dashless, room_kind: 'channel', added_user_ids: ['a'], removed_user_ids: [] },
      });
      await flushInvalidations();
      expectInvalidated(invalidateQueries, {
        queryKey: ['debates', 'account', 'user-a', 'space-chat-members', dashless],
        refetchType: 'active',
      });
    });

    it('re-reads the room lists on space.channels_changed', async () => {
      await connected();
      sockets[0]!.receive('EVENT', {
        event_id: 'channels-1',
        event_type: 'space.channels_changed',
        payload: { space_id: 'space-1' },
      });
      await vi.advanceTimersByTimeAsync(5_000);
      await flushInvalidations();
      expectInvalidated(invalidateQueries, { queryKey: roomsKey, refetchType: 'active' });
    });

    it('marks a revoked channel, stops it, keeps the socket, and clears the mark once released', async () => {
      const release = await connected();
      expect(client.isRoomRevoked(roomId)).toBe(false);

      sockets[0]!.receive('ERROR', { code: 'subscription_revoked', subscription: echo });
      expect(client.isRoomRevoked(roomId)).toBe(true);
      expect(client.isScopeLive(scope)).toBe(false);
      expect(client.getSnapshot().status).toBe('ready');
      await flushInvalidations();
      expectInvalidated(invalidateQueries, { queryKey: roomsKey, refetchType: 'active' });

      release();
      expect(client.isRoomRevoked(roomId)).toBe(false);
    });

    it('counts space.channel_activity into the cached list, not the shown channel, with no refetch', async () => {
      const row = { id: dashless, space_id: 'space-1', kind: 'channel', unread_count: 1, last_read_message_id: null };
      queryClient.setQueryData(roomsKey, {
        supported: true,
        rooms: [row],
        channelsEnabled: true,
        canManageChannels: false,
      });
      await connected();
      const activity = (eventId: string, messageId: string) =>
        sockets[0]!.receive('EVENT', {
          event_id: eventId,
          event_type: 'space.channel_activity',
          payload: { space_id: 'space-1', room_id: dashless, message_id: messageId, author_id: 'someone' },
        });
      const unread = () =>
        queryClient.getQueryData<{ rooms: { unread_count: number }[] }>(roomsKey)?.rooms[0]?.unread_count;

      activity('activity-1', '0195000000007000800000000000000a');
      expect(unread()).toBe(2);
      const hide = showChatRoom(roomId);
      activity('activity-2', '0195000000007000800000000000000b');
      expect(unread()).toBe(2);
      hide();
      activity('activity-3', '0195000000007000800000000000000c');
      expect(unread()).toBe(3);
      await flushInvalidations();
      expect(invalidateQueries).not.toHaveBeenCalled();
    });

    it('re-reads the room list after events_lagged', async () => {
      await connected();
      sockets[0]!.receive('ERROR', { code: 'events_lagged' });
      await vi.advanceTimersByTimeAsync(5_000);
      await flushInvalidations();
      const predicate = (
        invalidateQueries.mock.calls[0]?.[0] as { predicate?: (q: { queryKey: unknown[] }) => boolean }
      )?.predicate;
      expect(predicate?.({ queryKey: roomsKey })).toBe(true);
    });

    it('subscribes a revoked channel again when readmitted', async () => {
      await connected();
      sockets[0]!.receive('ERROR', { code: 'subscription_revoked', subscription: echo });
      sockets[0]!.sent.length = 0;
      client.readmitRoom(dashless);
      expect(client.isRoomRevoked(roomId)).toBe(false);
      expect(sockets[0]!.sent).toContainEqual(
        expect.objectContaining({ op: 'SUBSCRIBE', payload: { ...echo, room_id: roomId } })
      );
      sockets[0]!.receive('READY', readyPayload([echo]));
      expect(client.isScopeLive(scope)).toBe(true);
    });
  });

  it('resubscribes a chat room on the new token’s socket after a refresh closes the old one, and refetches it', async () => {
    const roomId = '0192aaaa-0000-7000-8000-000000000001';
    const dashless = '0192aaaa000070008000000000000001';
    const key = ['debates', 'account', 'user-a', 'space-chat', dashless];
    const roomPayload = { space_id: 'space-1', room_id: roomId, room_kind: 'member', resume_after_seq: null };
    const echo = { space_id: 'space-1', room_id: dashless, room_kind: 'member', resume_after_seq: null };
    queryClient.setQueryData<SpaceChatState>(key, { messages: [], nextBefore: null, pending: [] });
    client.retainScope({ scope: 'chat-room', space_id: 'space-1', room_id: roomId, room_kind: 'member' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([echo]));
    await flushInvalidations();
    expect(client.getSnapshot().status).toBe('ready');

    // geo-chat closes the socket opened with the old token once it is refreshed.
    session = { ...session, access_token: 'refreshed-token' };
    sockets[0]!.serverClose();
    expect(client.getSnapshot()).toMatchObject({ status: 'degraded', pauseReason: 'disconnected' });
    invalidateQueries.mockClear();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
    expect(sockets[1]!.url).toContain('access_token=refreshed-token');
    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    expect(sockets[1]!.sent).toContainEqual(expect.objectContaining({ op: 'SUBSCRIBE', payload: roomPayload }));

    sockets[1]!.receive('READY', readyPayload([echo]));
    await flushInvalidations();
    expect(client.getSnapshot().status).toBe('ready');
    // Room events are not replayed, so the confirmation refetches the room.
    expectInvalidated(invalidateQueries, { queryKey: key, refetchType: 'active' });
  });

  describe('signed out (anonymous)', () => {
    const roomId = '0192aaaa-0000-7000-8000-000000000001';
    const dashless = '0192aaaa000070008000000000000001';
    const publicKey = ['space-chat-public', dashless];
    const roomScope = { scope: 'chat-room', space_id: 'space-1', room_id: roomId, room_kind: 'member' } as const;
    const echo = { space_id: 'space-1', room_id: dashless, room_kind: 'member', resume_after_seq: null };
    let anonymous: DebateGatewayClient;

    beforeEach(() => {
      anonymous = new DebateGatewayClient({
        queryClient,
        getSession,
        getApiBaseUrl: () => 'https://chat.example.com/',
        createWebSocket: url => {
          const socket = new FakeWebSocket(url);
          sockets.push(socket);
          return socket;
        },
        random: () => 0,
        anonymous: true,
      });
    });
    afterEach(() => anonymous.stop());

    const roomEvent = (body: string) =>
      JSON.stringify({
        v: 1,
        op: 'EVENT',
        seq: 3,
        request_id: null,
        space_id: 'space-1',
        room_id: dashless,
        room_kind: 'member',
        payload: {
          event_type: 'message.created',
          payload: {
            message: {
              id: '0195000000007000800000000000beef',
              room_id: dashless,
              room_kind: 'member',
              author_id: 'author',
              client_nonce: 'c-1',
              reply_to_message_id: null,
              body,
              attachment_ids: [],
              created_at: '2026-07-20T12:00:01Z',
              edited_at: null,
              deleted_at: null,
              reactions: [],
            },
          },
        },
      });

    it('connects without a token while a member room is retained, and applies its events to the public cache', async () => {
      queryClient.setQueryData<SpaceChatState>(publicKey, { messages: [], nextBefore: null, pending: [] });
      const release = anonymous.retainScope(roomScope);
      expect(sockets).toHaveLength(1);
      expect(new URL(sockets[0]!.url).searchParams.has('access_token')).toBe(false);
      expect(new URL(sockets[0]!.url).pathname).toBe('/gateway/ws');
      expect(getSession).not.toHaveBeenCalled();

      sockets[0]!.open();
      sockets[0]!.receive('HELLO', { heartbeat_interval_ms: 30_000 });
      expect(sockets[0]!.sent).toContainEqual(expect.objectContaining({ op: 'HEARTBEAT', payload: {} }));
      sockets[0]!.receive('READY', readyPayload([]));
      await flushInvalidations();
      expect(sockets[0]!.sent).toContainEqual(
        expect.objectContaining({ op: 'SUBSCRIBE', payload: { ...echo, room_id: roomId } })
      );
      expect(anonymous.getSnapshot().status).toBe('connecting');
      expect(invalidateQueries).not.toHaveBeenCalled();

      sockets[0]!.receive('READY', readyPayload([echo]));
      await flushInvalidations();
      expect(anonymous.getSnapshot().status).toBe('ready');
      expectInvalidated(invalidateQueries, { queryKey: publicKey, refetchType: 'active' });

      sockets[0]!.receiveRaw(roomEvent('hello'));
      expect(queryClient.getQueryData<SpaceChatState>(publicKey)?.messages.map(item => item.body)).toEqual(['hello']);

      // A lag refetches the room, not every debate query.
      invalidateQueries.mockClear();
      sockets[0]!.receive('ERROR', { code: 'events_lagged' });
      await flushInvalidations();
      expectInvalidated(invalidateQueries, { queryKey: publicKey, refetchType: 'active' });
      expect(invalidateQueries).toHaveBeenCalledTimes(1);

      release();
      expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
      expect(anonymous.getSnapshot().status).toBe('idle');
    });

    it('patches a channel.updated into the public room list without re-reading it', async () => {
      const channelEcho = { ...echo, room_kind: 'channel' };
      const listKey = ['space-chat-rooms', 'space-1'];
      const row = { id: dashless, space_id: 'space-1', kind: 'channel', name: 'markets', version: 1 };
      queryClient.setQueryData(listKey, {
        supported: true,
        rooms: [row],
        channelsEnabled: true,
        canManageChannels: false,
      });
      const release = anonymous.retainScope({ ...roomScope, room_kind: 'channel' });
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([channelEcho]));
      await flushInvalidations();
      invalidateQueries.mockClear();

      sockets[0]!.receiveRaw(
        JSON.stringify({
          v: 1,
          op: 'EVENT',
          seq: 4,
          space_id: 'space-1',
          room_id: dashless,
          room_kind: 'channel',
          payload: { event_type: 'channel.updated', payload: { room: { ...row, name: 'prices', version: 2 } } },
        })
      );
      await flushInvalidations();
      expect(queryClient.getQueryData<{ rooms: { name: string }[] }>(listKey)?.rooms[0]?.name).toBe('prices');
      expect(invalidateQueries).not.toHaveBeenCalled();
      release();
    });

    it('never carries anything but a member room', () => {
      anonymous.retainScope({ scope: 'space', space_id: 'space-1' })();
      anonymous.retainScope({ scope: 'matchmaking' })();
      anonymous.retainScope({ ...roomScope, room_kind: 'editor' })();
      anonymous.start(
        vi.fn(async () => 'privy-token'),
        'user-a'
      );
      expect(sockets).toHaveLength(0);
    });

    it('degrades when the room is refused, so the reader falls back to polling', async () => {
      anonymous.retainScope(roomScope);
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([]));
      sockets[0]!.receive('ERROR', { code: 'subscription_forbidden', subscription: echo });
      expect(anonymous.getSnapshot()).toMatchObject({ status: 'degraded', paused: true });
    });

    it('refetches the room once a reconnect confirms it again', async () => {
      anonymous.retainScope(roomScope);
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([echo]));
      await flushInvalidations();
      invalidateQueries.mockClear();

      sockets[0]!.serverClose();
      expect(anonymous.getSnapshot().status).toBe('degraded');
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sockets).toHaveLength(2);
      sockets[1]!.open();
      sockets[1]!.receive('READY', readyPayload([echo]));
      await flushInvalidations();
      expect(anonymous.getSnapshot().status).toBe('ready');
      expectInvalidated(invalidateQueries, { queryKey: publicKey, refetchType: 'active' });
    });

    it('stops reconnecting on a capacity close, polls, and tries once more on focus', async () => {
      anonymous.retainScope(roomScope);
      sockets[0]!.open();
      sockets[0]!.receive('ERROR', { code: 'anonymous_connection_limit', message: 'too many' });
      expect(anonymous.getSnapshot()).toMatchObject({ status: 'degraded', pauseReason: 'capacity' });
      expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(sockets).toHaveLength(1);

      anonymous.retryAfterFocus();
      expect(sockets).toHaveLength(2);
      // Refused again by the close code alone (the per-replica cap): parked once more.
      sockets[1]!.open();
      sockets[1]!.serverCloseWith(4429);
      expect(anonymous.getSnapshot().pauseReason).toBe('capacity');
      await vi.advanceTimersByTimeAsync(120_000);
      expect(sockets).toHaveLength(2);

      anonymous.retryAfterFocus();
      sockets[2]!.open();
      sockets[2]!.receive('READY', readyPayload([echo]));
      expect(anonymous.getSnapshot().status).toBe('ready');
      // A focus while connected does nothing.
      anonymous.retryAfterFocus();
      expect(sockets).toHaveLength(3);
    });

    it('treats the per-replica capacity error the same way', () => {
      anonymous.retainScope(roomScope);
      sockets[0]!.open();
      sockets[0]!.receive('ERROR', { code: 'anonymous_capacity' });
      expect(anonymous.getSnapshot().pauseReason).toBe('capacity');
    });

    it('degrades a room past the room cap without dropping the socket', async () => {
      anonymous.retainScope(roomScope);
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([]));
      sockets[0]!.receive('ERROR', { code: 'subscription_limit_reached', subscription: echo });
      expect(anonymous.getSnapshot()).toMatchObject({ status: 'degraded', paused: true });
      expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sockets).toHaveLength(1);
    });

    it('reconnects after the stated delay when a SUBSCRIBE is rate limited, and resubscribes there', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      anonymous.retainScope(roomScope);
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([]));
      sockets[0]!.receive('ERROR', { code: 'rate_limited', message: 'limit', retry_after_seconds: 7 });
      expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
      expect(anonymous.getSnapshot()).toMatchObject({ paused: true, pauseReason: 'rate_limited' });
      await vi.advanceTimersByTimeAsync(6_999);
      expect(sockets).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(sockets).toHaveLength(2);
      sockets[1]!.open();
      sockets[1]!.receive('READY', readyPayload([]));
      expect(sockets[1]!.sent.filter(frame => frame.op === 'SUBSCRIBE')).toHaveLength(1);
      error.mockRestore();
    });

    it('waits out a rate limit before reconnecting when a limited heartbeat is followed by the server close', async () => {
      anonymous.retainScope(roomScope);
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([echo]));
      sockets[0]!.receive('ERROR', {
        code: 'rate_limited',
        message: 'gateway command limit `x` exceeded; retry after 20 seconds',
      });
      sockets[0]!.serverCloseWith(1008);
      await vi.advanceTimersByTimeAsync(19_999);
      expect(sockets).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(sockets).toHaveLength(2);
    });

    it('keeps the signed-in and signed-out caches apart across a sign-in', async () => {
      const accountKey = ['debates', 'account', 'user-a', 'space-chat', dashless];
      queryClient.setQueryData<SpaceChatState>(publicKey, { messages: [], nextBefore: null, pending: [] });
      queryClient.setQueryData<SpaceChatState>(accountKey, { messages: [], nextBefore: null, pending: [] });
      const releasePublic = anonymous.retainScope(roomScope);
      sockets[0]!.open();
      sockets[0]!.receive('READY', readyPayload([echo]));

      // Signing in moves the room to the account connection and closes the public one.
      releasePublic();
      expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
      const releaseAccount = client.retainScope(roomScope);
      client.start(
        vi.fn(async () => 'privy-token'),
        'user-a'
      );
      await vi.runAllTicks();
      sockets[1]!.open();
      sockets[1]!.receive('READY', readyPayload([echo]));
      sockets[1]!.receiveRaw(roomEvent('signed in'));
      expect(queryClient.getQueryData<SpaceChatState>(accountKey)?.messages.map(item => item.body)).toEqual([
        'signed in',
      ]);
      expect(queryClient.getQueryData<SpaceChatState>(publicKey)?.messages).toEqual([]);

      // Signing out: the account connection stops and the public one takes the room back.
      releaseAccount();
      client.stop();
      anonymous.retainScope(roomScope);
      expect(sockets).toHaveLength(3);
      sockets[2]!.open();
      sockets[2]!.receive('READY', readyPayload([echo]));
      sockets[2]!.receiveRaw(roomEvent('signed out'));
      expect(queryClient.getQueryData<SpaceChatState>(publicKey)?.messages.map(item => item.body)).toEqual([
        'signed out',
      ]);
      expect(sockets.filter(socket => socket.readyState === FakeWebSocket.OPEN)).toHaveLength(1);
    });
  });

  it('exposes the advertised capabilities so surfaces can detect matchmaking support', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    expect(client.getSnapshot().capabilities).toEqual([]);

    sockets[0]!.receive('READY', {
      ...readyPayload([]),
      capabilities: ['debate_invalidations_v1', 'debate_matchmaking_v1'],
    });
    await flushInvalidations();

    expect(client.getSnapshot().capabilities).toEqual(['debate_invalidations_v1', 'debate_matchmaking_v1']);

    client.stop();
    expect(client.getSnapshot().capabilities).toEqual([]);
  });

  it('hands a claims_changed claim_response to the picker at once, and nothing for one without it', async () => {
    const heard: RemoteClaimResponse[] = [];
    const unsubscribe = subscribeRemoteClaimResponses(response => heard.push(response));
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));

    sockets[0]!.receive('EVENT', {
      event_id: 'event-plain',
      event_type: 'debate.claims_changed',
      payload: { space_id: 'space-1', claim_entity_ids: ['claim-1'] },
    });
    sockets[0]!.receive('EVENT', {
      event_id: 'event-response',
      event_type: 'debate.claims_changed',
      payload: {
        space_id: 'space-1',
        claim_entity_ids: ['claim-1', 'claim-2'],
        claim_response: {
          claim_entity_id: 'claim-1',
          profile_space_id: 'profile-2',
          response_kind: 'stance',
          position: false,
        },
      },
    });
    unsubscribe();

    expect(heard).toEqual([
      { profileSpaceId: 'profile-2', claimId: 'claim-1', spaceId: 'space-1', responseKind: 'stance', position: false },
    ]);
  });

  it('filters claim invalidations to active claim queries that intersect the event', async () => {
    queryClient.setQueryData(['debates', 'claims', 'space-1', ['claim-1']], {});
    queryClient.setQueryData(['debates', 'claims', 'space-1', ['claim-2']], {});
    queryClient.setQueryData(['claim-response-summaries', 'profile-1', 'space-1', ['claim-1:stance']], new Map());
    queryClient.setQueryData(['claim-response-summaries', 'profile-1', 'space-1', ['claim-2:stance']], new Map());
    queryClient.setQueryData(['claim-response-summary-data', 'profile-1', 'space-1', ['claim-2:stance']], new Map());
    queryClient.setQueryData(['claim-response-summaries', 'profile-1', 'space-2', ['claim-2:stance']], new Map());
    queryClient.setQueryData(['debates', 'account', 'user-a', 'rematch', 'session-1', 'claims', ['claim-9']], {});
    queryClient.setQueryData(['debates', 'account', 'user-a', 'rematch', 'session-1', 'claims', ['claim-2']], {});
    queryClient.setQueryData(['debates', 'account', 'user-a', 'rematch', 'session-1', 'claims', []], {});
    queryClient.setQueryData(['participant-positions', ['profile-1', 'profile-2']], []);
    const refetchQueries = vi.spyOn(queryClient, 'refetchQueries').mockResolvedValue();

    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    invalidateQueries.mockClear();
    sockets[0]!.receive('EVENT', {
      event_id: 'event-claims',
      event_type: 'debate.claims_changed',
      payload: { space_id: 'space-1', claim_entity_ids: ['claim-2'] },
    });
    await flushInvalidations();

    type InvalidationFilters = NonNullable<Parameters<QueryClient['invalidateQueries']>[0]>;
    const invalidationCalls = invalidateQueries.mock.calls as unknown as Array<[InvalidationFilters]>;
    const predicate = invalidationCalls.map(call => call[0]).find(filters => 'predicate' in filters)?.predicate;
    expect(predicate).toBeTypeOf('function');
    expect(
      predicate!(queryClient.getQueryCache().find({ queryKey: ['debates', 'claims', 'space-1', ['claim-1']] })!)
    ).toBe(false);
    expect(
      predicate!(queryClient.getQueryCache().find({ queryKey: ['debates', 'claims', 'space-1', ['claim-2']] })!)
    ).toBe(true);
    expect(
      predicate!(
        queryClient
          .getQueryCache()
          .find({ queryKey: ['claim-response-summaries', 'profile-1', 'space-1', ['claim-1:stance']] })!
      )
    ).toBe(false);
    expect(
      predicate!(
        queryClient
          .getQueryCache()
          .find({ queryKey: ['claim-response-summaries', 'profile-1', 'space-1', ['claim-2:stance']] })!
      )
    ).toBe(true);
    expect(
      predicate!(
        queryClient
          .getQueryCache()
          .find({ queryKey: ['claim-response-summary-data', 'profile-1', 'space-1', ['claim-2:stance']] })!
      )
    ).toBe(true);
    // The rematch picker draws both participants' sides, so a claim change has to reach the batch
    // holding that claim — the opponent's response is what it's waiting on. Batches that don't hold
    // it learn nothing from the event and must stay put: refreshing them all cancelled every
    // in-flight batch on each event and none ever landed.
    expect(
      predicate!(
        queryClient
          .getQueryCache()
          .find({ queryKey: ['debates', 'account', 'user-a', 'rematch', 'session-1', 'claims', ['claim-9']] })!
      )
    ).toBe(false);
    expect(
      predicate!(
        queryClient
          .getQueryCache()
          .find({ queryKey: ['debates', 'account', 'user-a', 'rematch', 'session-1', 'claims', ['claim-2']] })!
      )
    ).toBe(true);
    // The id-less query is the session's own list; any response can add a row to it.
    expect(
      predicate!(
        queryClient
          .getQueryCache()
          .find({ queryKey: ['debates', 'account', 'user-a', 'rematch', 'session-1', 'claims', []] })!
      )
    ).toBe(true);
    expect(
      predicate!(
        queryClient
          .getQueryCache()
          .find({ queryKey: ['claim-response-summaries', 'profile-1', 'space-2', ['claim-2:stance']] })!
      )
    ).toBe(false);
    // The rematch picker reads both participants' sides straight from the graph in one query;
    // any response in a watched space may be one of theirs, so it re-asks.
    expect(
      predicate!(queryClient.getQueryCache().find({ queryKey: ['participant-positions', ['profile-1', 'profile-2']] })!)
    ).toBe(true);
    expect(refetchQueries).not.toHaveBeenCalled();
  });

  it('coalesces adjacent claim events into one active summary-data refresh', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    invalidateQueries.mockRestore();

    const responseTargets = ['claim-1:stance', 'claim-2:stance'];
    const summaryDataKey = ['claim-response-summary-data', 'profile-1', 'space-1', responseTargets] as const;
    const responseBatchKey = ['claim-response-summaries', 'profile-1', 'space-1', responseTargets] as const;
    const fetchSummaryData = vi.fn(async () => new Map([['claim-2:stance', { negative: 1 }]]));
    const observer = new QueryObserver(queryClient, {
      queryKey: responseBatchKey,
      queryFn: () =>
        queryClient.fetchQuery({
          queryKey: summaryDataKey,
          queryFn: fetchSummaryData,
          staleTime: 30_000,
        }),
      staleTime: 30_000,
    });
    const unsubscribe = observer.subscribe(() => undefined);
    await observer.refetch();
    expect(fetchSummaryData).toHaveBeenCalledOnce();

    sockets[0]!.receive('EVENT', {
      event_id: 'event-response-summary',
      event_type: 'debate.claims_changed',
      payload: { space_id: 'space-1', claim_entity_ids: ['claim-2'] },
    });
    sockets[0]!.receive('EVENT', {
      event_id: 'event-response-summary-adjacent',
      event_type: 'debate.claims_changed',
      payload: { space_id: 'space-1', claim_entity_ids: ['claim-1'] },
    });
    await flushInvalidations();
    await vi.runAllTicks();

    expect(fetchSummaryData).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('broadly reconciles debate and active claim response batches', async () => {
    queryClient.setQueryData(['debates', 'claims', 'space-1', ['claim-1']], {});
    queryClient.setQueryData(['claim-response-summaries', 'profile-1', 'space-1', ['claim-1:stance']], new Map());
    queryClient.setQueryData(['claim-response-summary-data', 'profile-1', 'space-1', ['claim-1:stance']], new Map());
    queryClient.setQueryData(['unrelated', 'space-1'], {});

    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    type InvalidationFilters = NonNullable<Parameters<QueryClient['invalidateQueries']>[0]>;
    const invalidationCalls = invalidateQueries.mock.calls as unknown as Array<[InvalidationFilters]>;
    const predicate = invalidationCalls.map(call => call[0]).find(filters => 'predicate' in filters)?.predicate;
    expect(predicate).toBeTypeOf('function');
    expect(
      predicate!(queryClient.getQueryCache().find({ queryKey: ['debates', 'claims', 'space-1', ['claim-1']] })!)
    ).toBe(true);
    expect(
      predicate!(
        queryClient
          .getQueryCache()
          .find({ queryKey: ['claim-response-summaries', 'profile-1', 'space-1', ['claim-1:stance']] })!
      )
    ).toBe(true);
    expect(
      predicate!(
        queryClient
          .getQueryCache()
          .find({ queryKey: ['claim-response-summary-data', 'profile-1', 'space-1', ['claim-1:stance']] })!
      )
    ).toBe(true);
    expect(predicate!(queryClient.getQueryCache().find({ queryKey: ['unrelated', 'space-1'] })!)).toBe(false);
  });

  it('refetches an active response batch during broad reconnect reconciliation', async () => {
    invalidateQueries.mockRestore();
    const responseTargets = ['claim-1:stance'];
    const summaryDataKey = ['claim-response-summary-data', 'profile-1', 'space-1', responseTargets] as const;
    const responseBatchKey = ['claim-response-summaries', 'profile-1', 'space-1', responseTargets] as const;
    const fetchSummaryData = vi.fn(async () => new Map([['claim-1:stance', { positive: 1 }]]));
    const observer = new QueryObserver(queryClient, {
      queryKey: responseBatchKey,
      queryFn: () =>
        queryClient.fetchQuery({
          queryKey: summaryDataKey,
          queryFn: fetchSummaryData,
          staleTime: 30_000,
        }),
      staleTime: 30_000,
    });
    const unsubscribe = observer.subscribe(() => undefined);
    await observer.refetch();
    expect(fetchSummaryData).toHaveBeenCalledOnce();

    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    await vi.runAllTicks();

    expect(fetchSummaryData).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('sends presence heartbeats and reconnects after two missed acknowledgements', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('HELLO', { heartbeat_interval_ms: 1_000 });
    sockets[0]!.receive('READY', readyPayload([]));

    expect(sockets[0]!.sent).toContainEqual(
      expect.objectContaining({ op: 'HEARTBEAT', payload: { debate_presence: true } })
    );

    await vi.advanceTimersByTimeAsync(2_000);
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    expect(client.getSnapshot().paused).toBe(true);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
  });

  it('sends the current inactive presence without disconnecting the gateway', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a',
      false
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('HELLO', { heartbeat_interval_ms: 1_000 });

    expect(sockets[0]!.sent).toContainEqual(
      expect.objectContaining({ op: 'HEARTBEAT', payload: { debate_presence: false } })
    );

    sockets[0]!.receive('HEARTBEAT_ACK', {});
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets[0]!.sent.at(-1)).toEqual(
      expect.objectContaining({ op: 'HEARTBEAT', payload: { debate_presence: false } })
    );
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
  });

  it('coalesces rapid attention changes behind an outstanding heartbeat and preserves the final state', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a',
      true
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('HELLO', { heartbeat_interval_ms: 1_000 });
    const initialHeartbeatCount = sockets[0]!.sent.filter(message => message.op === 'HEARTBEAT').length;

    client.setDebatePresence(false);
    client.setDebatePresence(true);
    client.setDebatePresence(false);
    expect(sockets[0]!.sent.filter(message => message.op === 'HEARTBEAT')).toHaveLength(initialHeartbeatCount);

    sockets[0]!.receive('HEARTBEAT_ACK', {});
    expect(sockets[0]!.sent.at(-1)).toEqual(
      expect.objectContaining({ op: 'HEARTBEAT', payload: { debate_presence: false } })
    );
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);

    sockets[0]!.receive('HEARTBEAT_ACK', {});
    client.setDebatePresence(true);
    expect(sockets[0]!.sent.at(-1)).toEqual(
      expect.objectContaining({ op: 'HEARTBEAT', payload: { debate_presence: true } })
    );
  });

  // GEO-3028. Tab visibility travels beside presence, with no grace, so switching tabs takes
  // someone off other people's lists at once. Until it is reported it is left off the heartbeat
  // entirely, which geo-chat reads as "unknown", never as "hidden".
  it('reports tab visibility beside presence, at once, and only once it is known', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a',
      true
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('HELLO', { heartbeat_interval_ms: 1_000 });
    expect(sockets[0]!.sent.at(-1)).toEqual(
      expect.objectContaining({ op: 'HEARTBEAT', payload: { debate_presence: true } })
    );

    sockets[0]!.receive('HEARTBEAT_ACK', {});
    client.setTabVisible(false);
    expect(sockets[0]!.sent.at(-1)).toEqual(
      expect.objectContaining({ op: 'HEARTBEAT', payload: { debate_presence: true, debate_visible: false } })
    );

    // Behind an unacknowledged heartbeat it coalesces like presence does, keeping the final state.
    client.setTabVisible(true);
    client.setTabVisible(false);
    client.setTabVisible(true);
    sockets[0]!.receive('HEARTBEAT_ACK', {});
    expect(sockets[0]!.sent.at(-1)).toEqual(
      expect.objectContaining({ op: 'HEARTBEAT', payload: { debate_presence: true, debate_visible: true } })
    );
  });

  it('resets missed acknowledgements and keeps the live socket connected', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('HELLO', { heartbeat_interval_ms: 1_000 });
    sockets[0]!.receive('READY', readyPayload([]));

    await vi.advanceTimersByTimeAsync(900);
    sockets[0]!.receive('HEARTBEAT_ACK', {});
    await vi.advanceTimersByTimeAsync(1_100);

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
  });

  it('uses bounded exponential reconnects and broadly reconciles after reconnect or lag', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    invalidateQueries.mockClear();

    sockets[0]!.serverClose();
    expect(client.getSnapshot().paused).toBe(true);
    await vi.advanceTimersByTimeAsync(999);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(2);

    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    expectBroadInvalidated(invalidateQueries);

    invalidateQueries.mockClear();
    sockets[1]!.receive('ERROR', { code: 'events_lagged', message: 'events skipped' });
    await flushInvalidations();
    expectBroadInvalidated(invalidateQueries);
  });

  it('abandons a socket that never completes the protocol handshake', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();

    await vi.advanceTimersByTimeAsync(9_999);
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CONNECTING);
    await vi.advanceTimersByTimeAsync(1);

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    expect(client.getSnapshot()).toMatchObject({ status: 'degraded', paused: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
  });

  it('reconnects when an authoritative invalidation refetch fails', async () => {
    invalidateQueries.mockRejectedValueOnce(new Error('snapshot unavailable'));
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    expect(client.getSnapshot()).toMatchObject({ status: 'degraded', paused: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
  });

  // The participants' positions come from the knowledge graph; its failing says nothing about the
  // geo-chat socket, and the query polls on its own.
  it('keeps a healthy socket open when the graph-side positions refetch fails', async () => {
    invalidateQueries.mockRejectedValueOnce(
      Object.assign(new Error('graphql request failed'), { _tag: 'GraphqlRequestError' })
    );
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
    expect(client.getSnapshot()).toMatchObject({ status: 'ready', paused: false });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(1);
  });

  it('keeps a healthy socket open when an invalidated query fails with a deterministic 4xx', async () => {
    invalidateQueries.mockRejectedValueOnce(
      new GeoChatRequestError('at most 50 claim IDs may be requested', 'too_many_claim_ids', 400)
    );
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
    expect(client.getSnapshot()).toMatchObject({ status: 'ready', paused: false });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(1);
  });

  it('retries the invalidation instead of the socket when a refetch is rate limited', async () => {
    invalidateQueries.mockRejectedValueOnce(new GeoChatRequestError('slow down', 'rate_limited', 429));
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    // A 429 says nothing about the socket, and the affected queries use `retry: false` — nothing
    // else would refetch them if this flush gave up.
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
    const callsBeforeRetry = invalidateQueries.mock.calls.length;
    await vi.advanceTimersByTimeAsync(250);
    expect(invalidateQueries.mock.calls.length).toBeGreaterThan(callsBeforeRetry);
    expect(client.getSnapshot()).toMatchObject({ status: 'ready', paused: false });
    expect(sockets).toHaveLength(1);
    expect(resetGeoChatSession).not.toHaveBeenCalled();
  });

  it('keeps every failed batch retry rather than replacing one with the next', async () => {
    // Two flushes fail transiently a moment apart. Replacing the first retry with the second would
    // drop the first batch's filters, and with `retry: false` nothing else refetches them.
    invalidateQueries.mockRejectedValue(new GeoChatRequestError('slow down', 'rate_limited', 429));
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    sockets[0]!.receive('EVENT', {
      event_id: 'event-a',
      event_type: 'debate.claims_changed',
      payload: { space_id: 'space-1', claim_entity_ids: ['claim-1'] },
    });
    await flushInvalidations();
    const flushCount = invalidateQueries.mock.calls.length;
    // The READY flush is one broad invalidation, the claim event one scoped invalidation.
    expect(flushCount).toBe(2);

    // Both retries fire on their own backoff; the first flush's retry was not lost to the second.
    await vi.advanceTimersByTimeAsync(300);
    expect(invalidateQueries.mock.calls.length).toBe(flushCount + 2);
    expect(sockets).toHaveLength(1);
  });

  it('gives up retrying a transient failure after the retry cap without touching the socket', async () => {
    invalidateQueries.mockRejectedValue(new GeoChatRequestError('slow down', 'rate_limited', 429));
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    expect(invalidateQueries).toHaveBeenCalledTimes(1);

    // Backoff is 250, 500, 1000ms for the three retries; well past the last one nothing else fires.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(invalidateQueries).toHaveBeenCalledTimes(4);
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
    expect(client.getSnapshot()).toMatchObject({ status: 'ready', paused: false });
  });

  it('drops pending invalidation retries when the client stops', async () => {
    invalidateQueries.mockRejectedValue(new GeoChatRequestError('slow down', 'rate_limited', 429));
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    expect(invalidateQueries).toHaveBeenCalledTimes(1);

    client.stop();
    // A retry landing after stop would refetch queries `stop()` just removed for a signed-out account.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(invalidateQueries).toHaveBeenCalledTimes(1);
  });

  it('leaves knowledge-graph queries out of the broad reconcile', async () => {
    queryClient.setQueryData(['claim-picker', 'page', '', null], { entities: [] });
    queryClient.setQueryData(['debates', 'claims', 'space-1', 'all'], { claims: [] });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    type InvalidationFilters = NonNullable<Parameters<QueryClient['invalidateQueries']>[0]>;
    const invalidationCalls = invalidateQueries.mock.calls as unknown as Array<[InvalidationFilters]>;
    const predicate = invalidationCalls.map(call => call[0]).find(filters => 'predicate' in filters)?.predicate;
    expect(predicate).toBeTypeOf('function');
    const cache = queryClient.getQueryCache();
    // The picker page comes from the knowledge graph; a socket event says nothing about it, and a
    // failing graph refetch under the reconcile would be read as a broken socket.
    expect(predicate!(cache.find({ queryKey: ['claim-picker', 'page', '', null] })!)).toBe(false);
    expect(predicate!(cache.find({ queryKey: ['debates', 'claims', 'space-1', 'all'] })!)).toBe(true);
  });

  it('leaves the rematch voice token out of the broad reconcile', async () => {
    queryClient.setQueryData(['rematch-livekit', 'user-a', 'rematch-1'], { token: 't', url: 'wss://x' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    type InvalidationFilters = NonNullable<Parameters<QueryClient['invalidateQueries']>[0]>;
    const invalidationCalls = invalidateQueries.mock.calls as unknown as Array<[InvalidationFilters]>;
    const predicate = invalidationCalls.map(call => call[0]).find(filters => 'predicate' in filters)?.predicate;
    expect(predicate).toBeTypeOf('function');
    // A fresh token landing while the call is Reconnecting restarts it from scratch, and a reconnect
    // of this socket is when that is most likely (GEO-3343).
    const token = queryClient.getQueryCache().find({ queryKey: ['rematch-livekit', 'user-a', 'rematch-1'] });
    expect(predicate!(token!)).toBe(false);
  });

  it('ignores a refetch cancelled by a later flush instead of recycling the socket', async () => {
    invalidateQueries.mockRejectedValueOnce(new CancelledError());
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    // The later flush owns the refresh; this is not a gateway problem.
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
    expect(client.getSnapshot()).toMatchObject({ status: 'ready', paused: false });
    const callsAfterFlush = invalidateQueries.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(invalidateQueries.mock.calls.length).toBe(callsAfterFlush);
    expect(sockets).toHaveLength(1);
  });

  it('resets the cached session before reconnecting when a refetch is rejected as unauthorized', async () => {
    // `restoreAllMocks` does not clear a factory-created `vi.fn`, so start from a known count.
    vi.mocked(resetGeoChatSession).mockClear();
    invalidateQueries.mockRejectedValueOnce(new GeoChatRequestError('token expired', 'unauthorized', 401));
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    // Reconnecting alone would re-present the rejected credentials: `getGeoChatSession` returns the
    // stored session until it is nearly expired.
    expect(resetGeoChatSession).toHaveBeenCalled();
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
  });

  it('reconnects with a fresh session when the server says the token expired early', async () => {
    vi.mocked(resetGeoChatSession).mockClear();
    client.retainScope({ scope: 'space', space_id: 'space-1' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    // Revoked while `expires_at` is still ten minutes out, and still the stored session.
    vi.mocked(getStoredGeoChatAccessToken).mockReturnValueOnce('access token');
    session = { ...session, access_token: 'fresh-token' };
    sockets[0]!.receive('ERROR', { code: 'authentication_expired', message: 'token expired' });

    expect(resetGeoChatSession).toHaveBeenCalledTimes(1);
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    expect(client.getSnapshot()).toMatchObject({ paused: true, pauseReason: 'session' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(getSession).toHaveBeenCalledTimes(2);
    expect(sockets[1]!.url).toContain('access_token=fresh-token');
    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    expect(client.getSnapshot()).toMatchObject({ status: 'ready', paused: false });

    // A repeat inside the cooldown neither parks nor spins: it reconnects again, on a longer floor.
    vi.mocked(getStoredGeoChatAccessToken).mockReturnValueOnce('fresh-token');
    sockets[1]!.receive('ERROR', { code: 'authentication_expired', message: 'token expired' });
    expect(resetGeoChatSession).toHaveBeenCalledTimes(2);
    expect(sockets[1]!.readyState).toBe(FakeWebSocket.CLOSED);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(3);
    sockets[2]!.open();
    sockets[2]!.receive('READY', readyPayload([]));
    expect(sockets[2]!.sent).toContainEqual(
      expect.objectContaining({ op: 'SUBSCRIBE', payload: { scope: 'space', space_id: 'space-1' } })
    );
  });

  it("keeps a newer stored session when the socket's token is rejected", async () => {
    vi.mocked(resetGeoChatSession).mockClear();
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));

    // Another tab already refreshed: the stored session is newer than this socket's.
    vi.mocked(getStoredGeoChatAccessToken).mockReturnValueOnce('other-tab-token');
    session = { ...session, access_token: 'other-tab-token' };
    sockets[0]!.receive('ERROR', { code: 'authentication_expired', message: 'token expired' });

    expect(resetGeoChatSession).not.toHaveBeenCalled();
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets[1]!.url).toContain('access_token=other-tab-token');
  });

  it('cancels an in-flight snapshot before invalidating it', async () => {
    const cancelQueries = vi.spyOn(queryClient, 'cancelQueries').mockResolvedValue();
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    expect(cancelQueries).toHaveBeenCalledWith({ predicate: expect.any(Function), refetchType: 'active' });
    expect(cancelQueries.mock.invocationCallOrder[0]).toBeLessThan(invalidateQueries.mock.invocationCallOrder[0]!);
  });

  it('leaves a first-load query running while cancelling one that already holds data', async () => {
    queryClient.setQueryData(['debates', 'claims', 'space-1', ['claim-2']], { claims: [] });
    const firstLoad = new QueryObserver(queryClient, {
      queryKey: ['debates', 'claims', 'space-1', ['claim-3']],
      queryFn: () => new Promise(() => undefined),
      retry: false,
    });
    const unsubscribe = firstLoad.subscribe(() => undefined);
    await vi.runAllTicks();
    const cancelQueries = vi.spyOn(queryClient, 'cancelQueries');

    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    sockets[0]!.receive('EVENT', {
      event_id: 'event-claims',
      event_type: 'debate.claims_changed',
      payload: { space_id: 'space-1', claim_entity_ids: ['claim-2', 'claim-3'] },
    });
    await flushInvalidations();

    // Cancelling protects fresh data from a stale write. The first-load query has no data to
    // protect, and aborting it only restarts a request that was about to land.
    const cancelFilters = cancelQueries.mock.calls.map(([filters]) => filters).find(filters => filters?.predicate);
    expect(cancelFilters?.predicate).toBeTypeOf('function');
    const cache = queryClient.getQueryCache();
    expect(cancelFilters!.predicate!(cache.find({ queryKey: ['debates', 'claims', 'space-1', ['claim-2']] })!)).toBe(
      true
    );
    expect(cancelFilters!.predicate!(cache.find({ queryKey: ['debates', 'claims', 'space-1', ['claim-3']] })!)).toBe(
      false
    );
    expect(cache.find({ queryKey: ['debates', 'claims', 'space-1', ['claim-3']] })!.state.fetchStatus).toBe('fetching');
    unsubscribe();
  });

  // The rematch picker holds a positions batch per page of claims on screen, and the other side's
  // responses arrive faster than those round trips complete. Restarting every batch on every
  // event meant none of them landed while the responses kept coming. A batch in flight is left to
  // land, then asked again so the screen never shows an answer older than the event.
  it('lets an in-flight rematch batch land instead of cancelling it, then asks it again', async () => {
    const batchKey = ['debates', 'account', 'user-a', 'rematch', 'rematch-1', 'claims', ['claim-2']];
    queryClient.setQueryData(batchKey, { claims: [], excluded_claim_ids: [] });
    let settle!: () => void;
    const inFlight = new QueryObserver(queryClient, {
      queryKey: batchKey,
      queryFn: () =>
        new Promise<unknown>(resolve => {
          settle = () => resolve({ claims: [{ claim: { claim_entity_id: 'claim-2' } }], excluded_claim_ids: [] });
        }),
      retry: false,
    });
    const unsubscribe = inFlight.subscribe(() => undefined);
    void inFlight.refetch();
    await vi.runAllTicks();
    const cancelQueries = vi.spyOn(queryClient, 'cancelQueries');
    const refetchQueries = vi.spyOn(queryClient, 'refetchQueries').mockResolvedValue();

    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    refetchQueries.mockClear();
    sockets[0]!.receive('EVENT', {
      event_id: 'event-claims',
      event_type: 'debate.claims_changed',
      payload: { space_id: 'space-1', claim_entity_ids: ['claim-2'] },
    });
    await flushInvalidations();

    const cache = queryClient.getQueryCache();
    const batch = cache.find({ queryKey: batchKey })!;
    // Not cancelled, even though it holds data.
    const cancelFilters = cancelQueries.mock.calls.map(([filters]) => filters).find(filters => filters?.predicate);
    expect(cancelFilters!.predicate!(batch)).toBe(false);
    expect(batch.state.fetchStatus).toBe('fetching');
    // The invalidation joins the request in flight rather than restarting it...
    expect(invalidateQueries).toHaveBeenCalledWith(
      { predicate: expect.any(Function), refetchType: 'active' },
      { throwOnError: true, cancelRefetch: false }
    );
    // ...and once that has landed the batch is asked again, so the answer postdates the event.
    const reask = refetchQueries.mock.calls.find(([filters]) => filters?.predicate?.(batch));
    expect(reask).toBeDefined();
    expect(reask![1]).toEqual({ throwOnError: true, cancelRefetch: false });

    settle();
    unsubscribe();
  });

  // A hook-side refresh can cancel one joined batch mid-flush. That batch's cancellation must not
  // cost the others in the same flush the re-ask that brings them past the event.
  it('still asks an in-flight rematch batch again when the joined invalidation was cancelled', async () => {
    const batchKey = ['debates', 'account', 'user-a', 'rematch', 'rematch-1', 'claims', ['claim-2']];
    queryClient.setQueryData(batchKey, { claims: [], excluded_claim_ids: [] });
    let settle!: () => void;
    const inFlight = new QueryObserver(queryClient, {
      queryKey: batchKey,
      queryFn: () =>
        new Promise<unknown>(resolve => {
          settle = () => resolve({ claims: [], excluded_claim_ids: [] });
        }),
      retry: false,
    });
    const unsubscribe = inFlight.subscribe(() => undefined);
    void inFlight.refetch();
    await vi.runAllTicks();
    const refetchQueries = vi.spyOn(queryClient, 'refetchQueries').mockResolvedValue();

    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    refetchQueries.mockClear();
    invalidateQueries.mockRejectedValueOnce(new CancelledError());
    sockets[0]!.receive('EVENT', {
      event_id: 'event-claims',
      event_type: 'debate.claims_changed',
      payload: { space_id: 'space-1', claim_entity_ids: ['claim-2'] },
    });
    await flushInvalidations();

    const batch = queryClient.getQueryCache().find({ queryKey: batchKey })!;
    expect(refetchQueries.mock.calls.some(([filters]) => filters?.predicate?.(batch))).toBe(true);
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);

    settle();
    unsubscribe();
  });

  it('rotates the socket thirty seconds before token expiry', async () => {
    session = { ...session, expires_at: '2026-07-20T12:01:00.000Z' };
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));

    await vi.advanceTimersByTimeAsync(29_999);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(sockets).toHaveLength(2);
  });

  it('reconciles a scope again when READY confirms an unsubscribe/resubscribe race', async () => {
    const release = client.retainScope({ scope: 'space', space_id: 'space-1' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([{ scope: 'space', space_id: 'space-1' }]));
    await flushInvalidations();
    invalidateQueries.mockClear();

    release();
    const releaseAgain = client.retainScope({ scope: 'space', space_id: 'space-1' });
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    sockets[0]!.receive('READY', readyPayload([{ scope: 'space', space_id: 'space-1' }]));
    await flushInvalidations();

    expectInvalidated(invalidateQueries, { queryKey: ['debates', 'claims', 'space-1'], refetchType: 'active' });
    expectInvalidated(invalidateQueries, { queryKey: ['debates', 'space', 'space-1'], refetchType: 'active' });
    releaseAgain();
  });

  it('reconnects and replays desired subscriptions after a rate-limited command', async () => {
    client.retainScope({ scope: 'space', space_id: 'space-1' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    sockets[0]!.receive('ERROR', { code: 'rate_limited', message: 'retry after 5 seconds' });
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    expect(client.getSnapshot()).toMatchObject({ status: 'degraded', paused: true });

    await vi.advanceTimersByTimeAsync(4_999);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    expect(sockets[1]!.sent).toContainEqual(
      expect.objectContaining({ op: 'SUBSCRIBE', payload: { scope: 'space', space_id: 'space-1' } })
    );
  });

  it('honors server retry hints longer than the normal reconnect cap', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    sockets[0]!.receive('ERROR', { code: 'rate_limited', message: 'retry after 45 seconds' });
    await vi.advanceTimersByTimeAsync(44_999);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(2);
  });

  it('shows degraded mode without reconnecting when the subscription cap is reached', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));

    sockets[0]!.receive('ERROR', { code: 'subscription_limit_reached', message: 'too many subscriptions' });

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
    expect(client.getSnapshot()).toMatchObject({ status: 'degraded', paused: true });
  });

  // GEO-2650. This used to park in degraded forever. Nothing in that branch closed the socket, so
  // heartbeats kept being acked, the two-missed-ack path to `forceReconnect` was never reached, and
  // there was no route back to `ready` for the rest of the session — one scope-level rejection took
  // the account-level stream, and with it the incoming-request popup, down with it.
  // GEO-2670. Every pause used to be the same `{ degraded, paused }`, so spending the command
  // budget looked exactly like a dropped socket — and tracing it meant reading the subscription
  // code rather than a log line. The reason is what makes a pause actionable.
  it('says why live updates are paused', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    expect(client.getSnapshot()).toMatchObject({ paused: false, pauseReason: null });

    // Our fault, not the network's: we sent more commands than the session allows.
    sockets[0]!.receive('ERROR', { code: 'rate_limited', message: 'retry after 5 seconds' });
    expect(client.getSnapshot()).toMatchObject({ paused: true, pauseReason: 'rate_limited' });

    await vi.advanceTimersByTimeAsync(5_000);
    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    expect(client.getSnapshot()).toMatchObject({ paused: false, pauseReason: null });

    // A ceiling we are sitting against, which a reconnect would hit again.
    sockets[1]!.receive('ERROR', {
      code: 'subscription_limit_reached',
      message: 'too many subscriptions',
    });
    expect(client.getSnapshot()).toMatchObject({ paused: true, pauseReason: 'subscription_limit' });
  });

  // A dropped socket is ordinary transport trouble, and has to stay distinguishable from the two
  // above — that distinction is the whole point.
  it('reports a dropped socket as disconnected rather than as a client fault', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));

    sockets[0]!.serverClose();

    expect(client.getSnapshot()).toMatchObject({ paused: true, pauseReason: 'disconnected' });
  });

  // A server that never advertises the debate capability is not going to start: nothing recovers
  // this without a deploy, so it must not read as a transient pause.
  it('reports a missing debate capability as unsupported', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', { capabilities: [], subscriptions: [] });

    expect(client.getSnapshot()).toMatchObject({ paused: true, pauseReason: 'unsupported' });
  });

  // The trap in `setSnapshot`: it skips notifying when status and paused are unchanged. These two
  // pauses are both `degraded/paused` with no ready in between, so the reason is the *only*
  // difference — which is exactly the case that would be written and never delivered.
  //
  // An earlier version of this test put a reconnect between them. That reset `paused` to false, so
  // the status comparison already differed and the guard was never exercised: the test passed with
  // the guard deleted.
  it('notifies listeners when only the pause reason changes', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));

    // Parks without reconnecting, so the socket stays open and `paused` stays true throughout.
    sockets[0]!.receive('ERROR', {
      code: 'subscription_limit_reached',
      message: 'too many subscriptions',
    });
    expect(client.getSnapshot()).toMatchObject({ paused: true, pauseReason: 'subscription_limit' });

    const seen: (string | null)[] = [];
    const unsubscribe = client.subscribe(() => seen.push(client.getSnapshot().pauseReason));

    // Same status, same `paused`, different reason.
    sockets[0]!.receive('ERROR', { code: 'subscription_forbidden', message: 'not authorized' });

    unsubscribe();
    expect(seen).toEqual(['disconnected']);
  });

  it('recycles the socket when a subscription is rejected, rather than parking on it', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));

    sockets[0]!.receive('ERROR', { code: 'subscription_forbidden', message: 'not authorized' });

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    expect(client.getSnapshot()).toMatchObject({ status: 'degraded', paused: true });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    expect(client.getSnapshot()).toMatchObject({ status: 'ready', paused: false });
  });

  // The other half of that trade: `reconnectAttempt` resets on a successful invalidation flush, which
  // a fresh connection performs before the error recurs, so the backoff never grows and a
  // reproducing rejection would spin roughly once a second indefinitely.
  it('stops recycling when the same rejection reproduces inside the cooldown', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    sockets[0]!.receive('ERROR', { code: 'subscription_forbidden', message: 'not authorized' });

    await vi.advanceTimersByTimeAsync(1_000);
    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    sockets[1]!.receive('ERROR', { code: 'subscription_forbidden', message: 'not authorized' });

    expect(sockets[1]!.readyState).toBe(FakeWebSocket.OPEN);
    expect(client.getSnapshot()).toMatchObject({ status: 'degraded', paused: true });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sockets).toHaveLength(2);
  });

  // And once the socket has been healthy for the cooldown, a later rejection is a fresh incident
  // rather than the same one reproducing, so it gets its own recovery attempt.
  it('recycles again once the cooldown has passed', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    sockets[0]!.receive('ERROR', { code: 'subscription_forbidden', message: 'not authorized' });

    await vi.advanceTimersByTimeAsync(1_000);
    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    await vi.advanceTimersByTimeAsync(60_000);
    sockets[1]!.receive('ERROR', { code: 'subscription_forbidden', message: 'not authorized' });

    expect(sockets[1]!.readyState).toBe(FakeWebSocket.CLOSED);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(3);
  });

  it('drops only a refused scope that the ERROR names, keeping the socket and other scopes', async () => {
    client.retainScope({ scope: 'space', space_id: 'space-1' });
    client.retainScope({ scope: 'debate', debate_id: 'private-debate' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();

    const refusal = {
      code: 'subscription_forbidden',
      message: 'not authorized',
      subscription: { scope: 'debate', debate_id: 'private-debate' },
    };
    sockets[0]!.receive('ERROR', refusal);

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
    expect(client.getSnapshot()).toMatchObject({ status: 'ready', paused: false });
    // A later READY on the same socket does not re-send it.
    sockets[0]!.receive('READY', readyPayload([{ scope: 'space', space_id: 'space-1' }]));
    expect(sockets[0]!.sent.filter(message => message.op === 'SUBSCRIBE')).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sockets).toHaveLength(1);

    // A reconnect retries it once, and a second refusal still does not recycle.
    sockets[0]!.serverClose();
    await vi.advanceTimersByTimeAsync(1_000);
    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    const subscribed = () =>
      sockets[1]!.sent.filter(message => message.op === 'SUBSCRIBE').map(message => message.payload);
    expect(subscribed()).toEqual([
      { scope: 'space', space_id: 'space-1' },
      { scope: 'debate', debate_id: 'private-debate' },
    ]);

    sockets[1]!.receive('ERROR', refusal);
    sockets[1]!.receive('READY', readyPayload([{ scope: 'space', space_id: 'space-1' }]));
    expect(sockets[1]!.readyState).toBe(FakeWebSocket.OPEN);
    expect(client.getSnapshot()).toMatchObject({ status: 'ready', paused: false });
    expect(subscribed()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sockets).toHaveLength(2);
  });

  it('retries a refused scope once every holder has released it and it is retained again', async () => {
    const release = client.retainScope({ scope: 'debate', debate_id: 'private-debate' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    sockets[0]!.receive('ERROR', {
      code: 'subscription_forbidden',
      message: 'not authorized',
      subscription: { scope: 'debate', debate_id: 'private-debate' },
    });

    release();
    expect(sockets[0]!.sent.some(message => message.op === 'UNSUBSCRIBE')).toBe(false);

    client.retainScope({ scope: 'debate', debate_id: 'private-debate' });
    expect(sockets[0]!.sent.filter(message => message.op === 'SUBSCRIBE')).toHaveLength(2);
  });

  it('retries refused scopes after the account changes', async () => {
    client.retainScope({ scope: 'matchmaking' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    sockets[0]!.receive('ERROR', {
      code: 'subscription_forbidden',
      message: 'authentication is required for resource subscriptions',
      subscription: { scope: 'matchmaking' },
    });

    client.start(
      vi.fn(async () => 'privy-token'),
      'user-b'
    );
    await vi.runAllTicks();
    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    expect(sockets[1]!.sent).toContainEqual(
      expect.objectContaining({ op: 'SUBSCRIBE', payload: { scope: 'matchmaking' } })
    );
  });

  it('keeps recycling the socket when the refusal names no client scope', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));

    // A subscription this client never sends and cannot map to a scope.
    sockets[0]!.receive('ERROR', {
      code: 'subscription_forbidden',
      message: 'not authorized',
      subscription: { scope: 'lobby', lobby_id: 'lobby-1' },
    });

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    expect(client.getSnapshot()).toMatchObject({ status: 'degraded', paused: true });
  });

  it('re-sends a scope whose check failed on its own backoff, without parking the gateway', async () => {
    client.retainScope({ scope: 'space', space_id: 'space-1' });
    const releaseDebate = client.retainScope({ scope: 'debate', debate_id: 'debate-1' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([{ scope: 'space', space_id: 'space-1' }]));
    await flushInvalidations();

    const failure = {
      code: 'subscription_check_failed',
      message: 'try again',
      subscription: { scope: 'debate', debate_id: 'debate-1' },
    };
    const debateSubscribes = () =>
      sockets[0]!.sent.filter(
        message => message.op === 'SUBSCRIBE' && (message.payload as { scope: string }).scope === 'debate'
      ).length;
    expect(debateSubscribes()).toBe(1);

    // A long outage: every re-send fails, and the gaps grow 1s, 2s, 4s, 8s.
    for (const [index, delay] of [1_000, 2_000, 4_000, 8_000].entries()) {
      sockets[0]!.receive('ERROR', failure);
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(debateSubscribes()).toBe(index + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(debateSubscribes()).toBe(index + 2);
    }

    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
    expect(client.getSnapshot()).toMatchObject({ status: 'ready', paused: false });

    // The other scope keeps delivering.
    invalidateQueries.mockClear();
    sockets[0]!.receive('EVENT', {
      event_id: 'event-space-1',
      event_type: 'debate.state_changed',
      payload: { space_id: 'space-1' },
    });
    await flushInvalidations();
    expectInvalidated(invalidateQueries, { queryKey: ['debates', 'space', 'space-1'], refetchType: 'active' });

    // Releasing cancels the pending retry.
    sockets[0]!.receive('ERROR', failure);
    releaseDebate();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(debateSubscribes()).toBe(5);
  });

  it('does not let a READY for another scope re-send a scope waiting on its check backoff', async () => {
    client.retainScope({ scope: 'space', space_id: 'space-1' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([{ scope: 'space', space_id: 'space-1' }]));
    client.retainScope({ scope: 'debate', debate_id: 'debate-b' });
    sockets[0]!.receive('ERROR', {
      code: 'subscription_check_failed',
      message: 'try again',
      subscription: { scope: 'debate', debate_id: 'debate-b' },
    });
    const debateSubscribes = () =>
      sockets[0]!.sent.filter(
        message => message.op === 'SUBSCRIBE' && (message.payload as { scope: string }).scope === 'debate'
      ).length;

    // Another scope's subscribe succeeds, and geo-chat answers with READY.
    client.retainScope({ scope: 'space', space_id: 'space-2' });
    sockets[0]!.receive(
      'READY',
      readyPayload([
        { scope: 'space', space_id: 'space-1' },
        { scope: 'space', space_id: 'space-2' },
      ])
    );
    await vi.advanceTimersByTimeAsync(999);
    expect(debateSubscribes()).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(debateSubscribes()).toBe(2);
  });

  it('resets the backoff once READY confirms the scope', async () => {
    client.retainScope({ scope: 'debate', debate_id: 'debate-1' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    const failure = {
      code: 'subscription_check_failed',
      message: 'try again',
      subscription: { scope: 'debate', debate_id: 'debate-1' },
    };
    const subscribes = () => sockets[0]!.sent.filter(message => message.op === 'SUBSCRIBE').length;

    sockets[0]!.receive('ERROR', failure);
    await vi.advanceTimersByTimeAsync(1_000);
    sockets[0]!.receive('ERROR', failure);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(subscribes()).toBe(3);

    sockets[0]!.receive('READY', readyPayload([{ scope: 'debate', debate_id: 'debate-1' }]));
    sockets[0]!.receive('ERROR', failure);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(subscribes()).toBe(4);
  });

  it('keeps a backing-off scope out of the reconnect burst until its retry is due', async () => {
    client.retainScope({ scope: 'space', space_id: 'space-1' });
    client.retainScope({ scope: 'debate', debate_id: 'debate-1' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    const failure = {
      code: 'subscription_check_failed',
      message: 'try again',
      subscription: { scope: 'debate', debate_id: 'debate-1' },
    };
    // Two failures: the next retry is due 2s after the second.
    sockets[0]!.receive('ERROR', failure);
    await vi.advanceTimersByTimeAsync(1_000);
    sockets[0]!.receive('ERROR', failure);

    sockets[0]!.serverClose();
    await vi.advanceTimersByTimeAsync(1_000);
    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    const subscribed = () =>
      sockets[1]!.sent.filter(message => message.op === 'SUBSCRIBE').map(message => message.payload);
    expect(subscribed()).toEqual([{ scope: 'space', space_id: 'space-1' }]);

    await vi.advanceTimersByTimeAsync(999);
    expect(subscribed()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(subscribed()).toEqual([
      { scope: 'space', space_id: 'space-1' },
      { scope: 'debate', debate_id: 'debate-1' },
    ]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(subscribed()).toHaveLength(2);
  });

  it('sends a check retry that came due while disconnected on the next READY, once', async () => {
    client.retainScope({ scope: 'debate', debate_id: 'debate-1' });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    sockets[0]!.receive('ERROR', {
      code: 'subscription_check_failed',
      message: 'try again',
      subscription: { scope: 'debate', debate_id: 'debate-1' },
    });

    sockets[0]!.serverClose();
    await vi.advanceTimersByTimeAsync(1_000);
    sockets[1]!.open();
    sockets[1]!.receive('READY', readyPayload([]));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sockets[1]!.sent.filter(message => message.op === 'SUBSCRIBE')).toHaveLength(1);
  });

  it('keeps recycling the socket when a failed check names no scope', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));

    sockets[0]!.receive('ERROR', { code: 'subscription_check_failed', message: 'try again' });

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    expect(client.getSnapshot()).toMatchObject({ status: 'degraded', paused: true });
  });

  it('matches ERROR echoes to a retained debate scope whatever the id spelling', async () => {
    const dashedUpper = '3F2B8C1A-9D4E-4A7B-B6C5-1E0F2A3B4C5D';
    const dashless = '3f2b8c1a9d4e4a7bb6c51e0f2a3b4c5d';
    const refusedDashed = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    client.retainScope({ scope: 'debate', debate_id: dashedUpper });
    client.retainScope({ scope: 'debate', debate_id: refusedDashed });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    const subscribes = (debateId: string) =>
      sockets[0]!.sent.filter(
        message => message.op === 'SUBSCRIBE' && (message.payload as { debate_id?: string }).debate_id === debateId
      ).length;

    sockets[0]!.receive('ERROR', {
      code: 'subscription_check_failed',
      message: 'try again',
      subscription: { scope: 'debate', debate_id: dashless },
    });
    sockets[0]!.receive('ERROR', {
      code: 'subscription_forbidden',
      message: 'not authorized',
      subscription: { scope: 'debate', debate_id: '7c9e6679742540de944be07fc1f90ae7' },
    });

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
    // The retry goes out in the retained spelling; the refused scope stays refused through READY.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(subscribes(dashedUpper)).toBe(2);
    sockets[0]!.receive('READY', readyPayload([]));
    expect(subscribes(refusedDashed)).toBe(1);
    expect(sockets).toHaveLength(1);
  });

  it('confirms a retained space scope from a normalized READY and reconciles its own query keys', async () => {
    const dashed = 'A1B2C3D4-E5F6-4789-8ABC-DEF012345678';
    client.retainScope({ scope: 'space', space_id: dashed });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', readyPayload([]));
    await flushInvalidations();
    invalidateQueries.mockClear();

    sockets[0]!.receive('READY', readyPayload([{ scope: 'space', space_id: 'a1b2c3d4e5f647898abcdef012345678' }]));
    await flushInvalidations();
    expectInvalidated(invalidateQueries, { queryKey: ['debates', 'claims', dashed], refetchType: 'active' });

    // A check failure echoed in the zero-padded 32-byte form still finds it.
    sockets[0]!.receive('ERROR', {
      code: 'subscription_check_failed',
      message: 'try again',
      subscription: { scope: 'space', space_id: '0xa1b2c3d4e5f647898abcdef01234567800000000000000000000000000000000' },
    });
    expect(sockets[0]!.readyState).toBe(FakeWebSocket.OPEN);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(
      sockets[0]!.sent.filter(
        message => message.op === 'SUBSCRIBE' && (message.payload as { space_id?: string }).space_id === dashed
      )
    ).toHaveLength(2);
  });

  it('reconnects with a new session when the authenticated account changes', async () => {
    queryClient.setQueryData(['debates', 'account', 'user-a', 'activity'], { private: 'user-a' });
    client.start(
      vi.fn(async () => 'user-a-privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    expect(getSession.mock.calls[0]?.[1]).toBe('user-a');

    session = { ...session, access_token: 'user-b-access-token' };
    client.start(
      vi.fn(async () => 'user-b-privy-token'),
      'user-b'
    );
    await vi.runAllTicks();

    expect(sockets[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    expect(queryClient.getQueryData(['debates', 'account', 'user-a', 'activity'])).toBeUndefined();
    expect(getSession.mock.calls[1]?.[1]).toBe('user-b');
    expect(sockets[1]!.url).toContain('access_token=user-b-access-token');
  });

  it('never opens a socket while stopped, which keeps signed-out views snapshot-only', async () => {
    client.stop();
    client.retainScope({ scope: 'debate', debate_id: 'public-debate' });
    await vi.runAllTicks();

    expect(sockets).toHaveLength(0);
    expect(client.getSnapshot()).toMatchObject({ status: 'idle', paused: false });
  });

  it('enters degraded mode when the server lacks the required capability and recovers on READY', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
    sockets[0]!.receive('READY', { ...readyPayload([]), capabilities: [] });

    expect(client.getSnapshot()).toMatchObject({ status: 'degraded', paused: true });

    sockets[0]!.receive('READY', readyPayload([]));
    expect(client.getSnapshot()).toMatchObject({ status: 'ready', paused: false });
  });

  it('ignores malformed protocol envelopes', async () => {
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();

    expect(() => {
      sockets[0]!.receiveRaw('null');
      sockets[0]!.receiveRaw('42');
      sockets[0]!.receiveRaw(JSON.stringify({ v: 1, op: 5, payload: {} }));
    }).not.toThrow();
    expect(client.getSnapshot()).toMatchObject({ status: 'connecting', paused: false });
  });
});

function readyPayload(subscriptions: unknown[]) {
  return {
    session_id: 'session-1',
    heartbeat_interval_ms: 30_000,
    capabilities: ['debate_invalidations_v1'],
    subscriptions,
  };
}

async function flushInvalidations() {
  await vi.advanceTimersByTimeAsync(50);
}

function expectInvalidated(invalidateQueries: ReturnType<typeof vi.spyOn>, filters: unknown) {
  expect(invalidateQueries.mock.calls).toContainEqual([filters, { throwOnError: true, cancelRefetch: false }]);
}

function expectBroadInvalidated(invalidateQueries: ReturnType<typeof vi.spyOn>) {
  expect(invalidateQueries).toHaveBeenCalledWith(
    { predicate: expect.any(Function), refetchType: 'active' },
    { throwOnError: true, cancelRefetch: false }
  );
}

describe('invalidation spread', () => {
  let sockets: FakeWebSocket[];
  let invalidateQueries: ReturnType<typeof vi.spyOn>;
  let client: DebateGatewayClient;
  let random: number;
  /** Draws taken before falling back to `random`. */
  let draws: number[];

  const SPREAD_END = 50 + BROADCAST_INVALIDATION_SPREAD_MS;
  const invalidatedKeys = () =>
    invalidateQueries.mock.calls.map((call: unknown[]) => (call[0] as { queryKey?: unknown } | undefined)?.queryKey);
  const event = (id: string, type: string, payload: Record<string, unknown> = {}) =>
    sockets[0]!.receive('EVENT', { event_id: id, event_type: type, payload });

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-20T12:00:00.000Z'));
    sockets = [];
    random = 1;
    draws = [];
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
    client = new DebateGatewayClient({
      queryClient,
      getSession: async () => ({
        access_token: 'access token',
        refresh_token: 'refresh-token',
        expires_at: '2026-07-20T12:10:00.000Z',
      }),
      getApiBaseUrl: () => 'https://chat.example.com/',
      createWebSocket: url => {
        const socket = new FakeWebSocket(url);
        sockets.push(socket);
        return socket;
      },
      random: () => draws.shift() ?? random,
    });
    client.start(
      vi.fn(async () => 'privy-token'),
      'user-a'
    );
    await vi.runAllTicks();
    sockets[0]!.open();
  });

  afterEach(() => {
    client.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function connect() {
    sockets[0]!.receive('READY', readyPayload([]));
    await vi.advanceTimersByTimeAsync(SPREAD_END);
    expectBroadInvalidated(invalidateQueries);
    invalidateQueries.mockClear();
  }

  it('spreads the reconcile after a (re)connect', async () => {
    sockets[0]!.receive('READY', readyPayload([]));
    await vi.advanceTimersByTimeAsync(SPREAD_END - 1);
    expect(invalidateQueries).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expectBroadInvalidated(invalidateQueries);

    invalidateQueries.mockClear();
    sockets[0]!.receive('RESUME', {});
    await vi.advanceTimersByTimeAsync(SPREAD_END - 1);
    expect(invalidateQueries).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expectBroadInvalidated(invalidateQueries);
  });

  it('reconciles a scope the viewer just opened at the usual coalesce', async () => {
    await connect();
    client.retainScope({ scope: 'space', space_id: 'space-1' });
    sockets[0]!.receive('READY', readyPayload([{ scope: 'space', space_id: 'space-1' }]));
    await vi.advanceTimersByTimeAsync(50);
    expect(invalidatedKeys()).toContainEqual(['debates', 'claims', 'space-1']);
  });

  it.each([
    ['debate.claims_changed', { space_id: 'space-1' }, ['debates', 'claims', 'space-1']],
    ['debate.media_changed', { debate_id: 'debate-1' }, ['debates', 'media', 'debate1']],
    ['debate.matchmaking_changed', {}, ['debates', 'account', 'user-a', 'people']],
    ['debate.lobbies_changed', {}, ['debates', 'account', 'user-a', 'lobbies']],
    ['debate.space_calls_changed', { space_id: 'space-1', change: 'ended' }, ['debates', 'space-calls', 'space1']],
  ])('spreads %s over a bounded random delay', async (type, payload, key) => {
    await connect();
    event('event-1', type, payload);
    await vi.advanceTimersByTimeAsync(SPREAD_END - 1);
    expect(invalidateQueries).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(invalidatedKeys()).toContainEqual(key);
  });

  it.each([
    ['debate.state_changed', { debate_id: 'debate-1' }, ['debates', 'detail', 'debate1']],
    ['debate.lobby_changed', { lobby_id: 'lobby-1' }, ['debates', 'account', 'user-a', 'lobby', 'lobby1']],
    ['debate.requests_changed', {}, ['debates', 'account', 'user-a', 'requests']],
  ])('refetches %s, sent to named people, at the usual coalesce', async (type, payload, key) => {
    await connect();
    event('event-1', type, payload);
    await vi.advanceTimersByTimeAsync(50);
    expect(invalidatedKeys()).toContainEqual(key);
  });

  it('spreads space.channels_changed over up to two seconds', async () => {
    await connect();
    event('event-1', 'space.channels_changed', { space_id: 'space-1' });
    await vi.advanceTimersByTimeAsync(50 + CHANNEL_LIST_SPREAD_MS - 1);
    expect(invalidateQueries).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(invalidatedKeys()).toContainEqual(['debates', 'account', 'user-a', 'space-chat-rooms', 'space-1']);
  });

  it('brings pending broadcast reads along with a participant event', async () => {
    await connect();
    event('event-1', 'debate.media_changed', { debate_id: 'debate-1' });
    event('event-2', 'debate.requests_changed');
    await vi.advanceTimersByTimeAsync(50);
    expect(invalidatedKeys()).toEqual(
      expect.arrayContaining([
        ['debates', 'account', 'user-a', 'requests'],
        ['debates', 'media', 'debate1'],
      ])
    );
  });

  it('keeps an earlier flush when a later broadcast asks for a longer delay', async () => {
    await connect();
    random = 0.2;
    event('event-1', 'debate.media_changed', { debate_id: 'debate-1' });
    random = 1;
    event('event-2', 'debate.claims_changed', { space_id: 'space-2' });
    await vi.advanceTimersByTimeAsync(50 + 0.2 * BROADCAST_INVALIDATION_SPREAD_MS);
    expect(invalidatedKeys()).toEqual(
      expect.arrayContaining([
        ['debates', 'media', 'debate1'],
        ['debates', 'claims', 'space-2'],
      ])
    );
  });

  it('brings a pending reconnect reconcile forward for a participant event', async () => {
    sockets[0]!.receive('READY', readyPayload([]));
    event('event-1', 'debate.state_changed', { debate_id: 'debate-1' });
    await vi.advanceTimersByTimeAsync(50);
    expectBroadInvalidated(invalidateQueries);
  });

  it('draws one delay for every key a broadcast event queues', async () => {
    await connect();
    draws = [0.9, 0.1, 0.1];
    event('event-1', 'debate.media_changed', { debate_id: 'debate-1', space_id: 'space-1' });
    await vi.advanceTimersByTimeAsync(50 + 0.9 * BROADCAST_INVALIDATION_SPREAD_MS - 1);
    expect(invalidateQueries).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(invalidatedKeys()).toEqual(
      expect.arrayContaining([
        ['debates', 'media', 'debate1'],
        ['debates', 'detail', 'debate1'],
        ['debates', 'transcript', 'debate1'],
        ['debates', 'space', 'space-1'],
      ])
    );
  });

  it('spreads the reconcile after an events-lagged error', async () => {
    await connect();
    sockets[0]!.receive('ERROR', { code: 'events_lagged' });
    await vi.advanceTimersByTimeAsync(SPREAD_END - 1);
    expect(invalidateQueries).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expectBroadInvalidated(invalidateQueries);
  });

  it('drops the spread when queueing throws', async () => {
    await connect();
    const spreading = client as unknown as { withInvalidationSpread(spread: boolean, queue: () => void): void };
    draws = [0.9];
    expect(() =>
      spreading.withInvalidationSpread(true, () => {
        throw new Error('boom');
      })
    ).toThrow('boom');
    // A leaked delay would be reused here instead of a fresh draw of 0.
    random = 0;
    event('event-1', 'debate.media_changed', { debate_id: 'debate-1' });
    await vi.advanceTimersByTimeAsync(50);
    expect(invalidatedKeys()).toContainEqual(['debates', 'media', 'debate1']);
  });

  it('ignores an event type it does not know', async () => {
    await connect();
    event('event-1', 'debate.something_new', { space_id: 'space-1' });
    await vi.advanceTimersByTimeAsync(SPREAD_END);
    expect(invalidateQueries).not.toHaveBeenCalled();
  });
});
