import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SpaceChatState } from './state';

const mocks = vi.hoisted(() => ({
  gateway: 'idle' as string,
  getSpaceChatMessages: vi.fn(),
  getSpaceChatThread: vi.fn(),
  postCallChatMessage: vi.fn(),
  listSpaceChatRooms: vi.fn(),
  postSpaceChatMessage: vi.fn(),
  setSpaceChatReaction: vi.fn(),
  editSpaceChatMessage: vi.fn(),
  deleteSpaceChatMessage: vi.fn(),
  authenticated: false,
  visible: true,
  scope: vi.fn(),
  accountStatus: { kind: 'unknown' } as { kind: string; reason?: string },
}));

vi.mock('~/core/debates/hooks', () => ({
  useGeoChatAuth: () => ({
    ready: true,
    authenticated: mocks.authenticated,
    accountKey: mocks.authenticated ? 'account' : null,
    getPrivyIdentityToken: vi.fn(),
  }),
}));
vi.mock('~/core/debates/debate-gateway', () => ({
  useSpaceChatRoomScope: (...args: unknown[]) => {
    mocks.scope(...args);
    return mocks.gateway === 'ready';
  },
  isSpaceChatRoomLive: () => mocks.gateway === 'ready',
}));
vi.mock('~/core/debates/use-geo-chat-account-status', () => ({
  useGeoChatAccountStatus: (accountKey: string | null) => (accountKey ? mocks.accountStatus : { kind: 'unknown' }),
}));
vi.mock('~/core/debates/debate-attention', () => ({ useDebateVisibility: () => mocks.visible }));
vi.mock('./api', () => ({
  getSpaceChatMessages: mocks.getSpaceChatMessages,
  getSpaceChatThread: mocks.getSpaceChatThread,
  postCallChatMessage: mocks.postCallChatMessage,
  listSpaceChatRooms: mocks.listSpaceChatRooms,
  postSpaceChatMessage: mocks.postSpaceChatMessage,
  setSpaceChatReaction: mocks.setSpaceChatReaction,
  editSpaceChatMessage: mocks.editSpaceChatMessage,
  deleteSpaceChatMessage: mocks.deleteSpaceChatMessage,
}));

const { useCallChatReplyCount, useCallChatReplyTotal, useSpaceChatRoom, useSpaceChatRooms } = await import('./hooks');
const { GeoChatRequestError } = await import('~/core/debates/api');
const {
  listedMessages,
  spaceChatQueryKeys,
  threadOf,
  threadReplies,
  withChatPage,
  withRoomEvent,
  withThreadPage,
  withStreamBreak,
} = await import('./state');

const ROOM = { id: 'room1', space_id: 'space1', kind: 'member' as const };
const message = (n: number) => ({
  id: `0195000000007000800000000000${String(n).padStart(4, '0')}`,
  room_id: 'room1',
  room_kind: 'member' as const,
  author_id: 'a',
  client_nonce: `c-${n}`,
  reply_to_message_id: null,
  body: `m${n}`,
  attachment_ids: [],
  created_at: '2026-11-02T12:00:00Z',
  edited_at: null,
  deleted_at: null,
  reactions: [],
});

let queryClient: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mocks.getSpaceChatMessages.mockReset();
  mocks.postSpaceChatMessage.mockReset();
  mocks.getSpaceChatThread.mockReset();
  mocks.postCallChatMessage.mockReset();
  mocks.getSpaceChatMessages.mockImplementation(async () => ({ messages: [], next_before: null }));
});
afterEach(() => {
  cleanup();
  mocks.authenticated = false;
  mocks.accountStatus = { kind: 'unknown' };
  mocks.visible = true;
  mocks.gateway = 'idle';
  mocks.scope.mockReset();
  vi.useRealTimers();
});

describe('useSpaceChatRoom signed out', () => {
  it('reads the first page, polls after the newest message, and reads in full again every 30s', async () => {
    mocks.getSpaceChatMessages.mockResolvedValueOnce({ messages: [message(2), message(1)], next_before: null });
    const { result } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(mocks.getSpaceChatMessages.mock.calls[0]![1]).toMatchObject({ limit: 50 });
    expect(mocks.getSpaceChatMessages.mock.calls[0]![1].after).toBeUndefined();

    await vi.advanceTimersByTimeAsync(5_000);
    await waitFor(() => expect(mocks.getSpaceChatMessages).toHaveBeenCalledTimes(2));
    expect(mocks.getSpaceChatMessages.mock.calls[1]![1]).toMatchObject({ after: message(2).id, limit: 20 });

    await vi.advanceTimersByTimeAsync(30_000);
    const full = mocks.getSpaceChatMessages.mock.calls.slice(2).filter(call => call[1].after === undefined);
    expect(full.length).toBeGreaterThan(0);
  });
});

describe('useSpaceChatRoom send', () => {
  it('resends a failed draft with its nonce, and a new draft with a new one', async () => {
    mocks.authenticated = true;
    mocks.gateway = 'ready';
    mocks.postSpaceChatMessage.mockRejectedValueOnce(new Error('network')).mockImplementation(async (_room, body) => ({
      ...message(9),
      client_nonce: body.client_nonce,
    }));
    const { result } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));

    await expect(result.current.send('hello', null)).rejects.toThrow('network');
    await result.current.send('hello', null);
    await result.current.send('another', null);
    const nonces = mocks.postSpaceChatMessage.mock.calls.map(call => call[1].client_nonce);
    expect(nonces[1]).toBe(nonces[0]);
    expect(nonces[2]).not.toBe(nonces[0]);
    mocks.gateway = 'idle';
  });

  it('keeps a failed send’s nonce across other sends, per reply target, until it succeeds', async () => {
    mocks.authenticated = true;
    mocks.gateway = 'ready';
    mocks.postSpaceChatMessage
      .mockRejectedValueOnce(new Error('timeout'))
      .mockImplementation(async (_room, body) => ({ ...message(9), client_nonce: body.client_nonce }));
    const { result } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));

    await expect(result.current.send('yes', 'reply-target')).rejects.toThrow('timeout');
    await result.current.send('in between', null);
    await result.current.send('yes', null);
    await result.current.send('yes', 'reply-target');
    await result.current.send('yes', 'reply-target');
    const nonces = mocks.postSpaceChatMessage.mock.calls.map(call => call[1].client_nonce);
    // The retry after another send reuses the failed nonce; the same text without the reply does not.
    expect(nonces[3]).toBe(nonces[0]);
    expect(nonces[1]).not.toBe(nonces[0]);
    expect(nonces[2]).not.toBe(nonces[0]);
    // Once it succeeded, sending the same reply again is a new message.
    expect(nonces[4]).not.toBe(nonces[0]);
    mocks.gateway = 'idle';
  });
});

describe('useSpaceChatRoom react', () => {
  it('holds a tap until its response settles it, and drops it on failure', async () => {
    mocks.authenticated = true;
    mocks.gateway = 'ready';
    mocks.getSpaceChatMessages.mockResolvedValueOnce({ messages: [message(1)], next_before: null });
    let answer: (value: unknown) => void = () => undefined;
    mocks.setSpaceChatReaction.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    mocks.setSpaceChatReaction.mockRejectedValueOnce(new Error('network'));
    const { result } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));

    const settled = result.current.react(message(1).id, '👍', true);
    await waitFor(() => expect(result.current.state?.pendingReactions).toHaveLength(1));
    answer({ reaction_version: 1, reactions: [{ value: '👍', count: 1, reacted: true }] });
    await settled;
    await waitFor(() => expect(result.current.state?.pendingReactions).toEqual([]));
    expect(result.current.state?.messages[0]?.reactions).toEqual([{ value: '👍', count: 1, reacted: true }]);

    await expect(result.current.react(message(1).id, '🎉', true)).rejects.toThrow('network');
    await waitFor(() => expect(result.current.state?.pendingReactions).toEqual([]));
    expect(result.current.state?.messages[0]?.reactions).toEqual([{ value: '👍', count: 1, reacted: true }]);
    mocks.gateway = 'idle';
  });
});

describe('useSpaceChatRoom refused as blocked', () => {
  type Room = ReturnType<typeof useSpaceChatRoom>;
  const writes: [string, ReturnType<typeof vi.fn>, (room: Room) => Promise<void>][] = [
    ['send', mocks.postSpaceChatMessage, room => room.send('hi', null)],
    ['reply in a thread', mocks.postSpaceChatMessage, room => room.send('hi', null, { kind: 'thread', rootId: 'r' })],
    ['call message', mocks.postCallChatMessage, room => room.send('hi', null, { kind: 'call', callId: 'c' })],
    ['edit', mocks.editSpaceChatMessage, room => room.edit('m', 'hi')],
    ['delete', mocks.deleteSpaceChatMessage, room => room.remove('m')],
    ['reaction', mocks.setSpaceChatReaction, room => room.react('m', '👍', true)],
  ];

  it.each(writes)('re-reads the room list after a refused %s, and not for another refusal', async (_n, api, write) => {
    mocks.authenticated = true;
    mocks.gateway = 'ready';
    mocks.listSpaceChatRooms.mockReset();
    const row = { ...ROOM, key: 'k', public_dao_space_id: 'p' };
    mocks.listSpaceChatRooms
      .mockResolvedValueOnce({ rooms: [{ ...row, can_post: true }] })
      .mockResolvedValue({ rooms: [{ ...row, can_post: false, blocked: true }] });
    const { result } = renderHook(
      () => ({ rooms: useSpaceChatRooms(ROOM.space_id, true), room: useSpaceChatRoom(ROOM) }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.rooms.memberRoom?.can_post).toBe(true));
    await waitFor(() => expect(result.current.room.status).toBe('ready'));

    api.mockRejectedValueOnce(new GeoChatRequestError('no', 'forbidden', 403));
    await act(() => expect(write(result.current.room)).rejects.toMatchObject({ code: 'forbidden' }));
    expect(mocks.listSpaceChatRooms).toHaveBeenCalledTimes(1);

    api.mockRejectedValueOnce(new GeoChatRequestError('no', 'chat_blocked', 403));
    await act(() => expect(write(result.current.room)).rejects.toMatchObject({ code: 'chat_blocked' }));
    await waitFor(() => expect(result.current.rooms.memberRoom?.blocked).toBe(true));
  });
});

describe('useSpaceChatRoom live signed out', () => {
  it('holds the room on the public connection while visible, and lets it go when hidden', async () => {
    const { rerender } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    expect(mocks.scope).toHaveBeenLastCalledWith(ROOM, true, false);
    mocks.visible = false;
    rerender();
    expect(mocks.scope).toHaveBeenLastCalledWith(ROOM, false, false);
  });

  it('never holds an editor room signed out', () => {
    renderHook(() => useSpaceChatRoom({ ...ROOM, kind: 'editor' }), { wrapper });
    expect(mocks.scope).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'editor' }), false, false);
  });

  it('stops polling while the socket is ready, and polls again when it drops', async () => {
    mocks.gateway = 'ready';
    const { result, rerender } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const reads = mocks.getSpaceChatMessages.mock.calls.length;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mocks.getSpaceChatMessages.mock.calls.length).toBe(reads);

    mocks.gateway = 'degraded';
    rerender();
    await vi.advanceTimersByTimeAsync(5_000);
    await waitFor(() => expect(mocks.getSpaceChatMessages.mock.calls.length).toBeGreaterThan(reads));
  });

  it('moves the room to the account connection on sign-in', async () => {
    const { rerender } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    expect(mocks.scope).toHaveBeenLastCalledWith(ROOM, true, false);
    mocks.authenticated = true;
    rerender();
    expect(mocks.scope).toHaveBeenLastCalledWith(ROOM, true, true);
  });
});

describe('useSpaceChatRoom while geo-chat sets the account up', () => {
  it('reads the public way while the session is refused as setting_up, then moves to the account', async () => {
    mocks.authenticated = true;
    mocks.accountStatus = { kind: 'refused', reason: 'setting_up' };
    mocks.getSpaceChatMessages.mockResolvedValue({ messages: [message(1)], next_before: null });
    const { result, rerender } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.state?.messages.map(item => item.body)).toEqual(['m1']);
    expect(mocks.getSpaceChatMessages.mock.calls[0]![1].auth).toBeNull();
    // The public connection holds the room.
    expect(mocks.scope).toHaveBeenLastCalledWith(ROOM, true, false);

    mocks.accountStatus = { kind: 'accepted' };
    rerender();
    // The account connection takes the room over (`useSpaceChatRoomScope` releases the public one).
    expect(mocks.scope).toHaveBeenLastCalledWith(ROOM, true, true);
    await waitFor(() =>
      expect(mocks.getSpaceChatMessages.mock.calls.at(-1)![1].auth).toMatchObject({ accountKey: 'account' })
    );
  });

  it('leaves a signed-in account geo-chat accepted, or refused for another reason, on the account path', async () => {
    mocks.authenticated = true;
    mocks.accountStatus = { kind: 'refused', reason: 'unreachable' };
    const { rerender } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    expect(mocks.scope).toHaveBeenLastCalledWith(ROOM, true, true);
    mocks.accountStatus = { kind: 'accepted' };
    rerender();
    expect(mocks.scope).toHaveBeenLastCalledWith(ROOM, true, true);
    await waitFor(() => expect(mocks.getSpaceChatMessages).toHaveBeenCalled());
    expect(mocks.getSpaceChatMessages.mock.calls[0]![1].auth).toMatchObject({ accountKey: 'account' });
  });
});

describe('useSpaceChatRooms', () => {
  it('re-reads the room list on window focus once it is stale', async () => {
    mocks.listSpaceChatRooms.mockReset();
    mocks.listSpaceChatRooms.mockResolvedValue({ rooms: [] });
    const { result } = renderHook(() => useSpaceChatRooms('space-1', true), { wrapper });
    await waitFor(() => expect(result.current.data?.supported).toBe(true));
    expect(mocks.listSpaceChatRooms).toHaveBeenCalledTimes(1);

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    expect(mocks.listSpaceChatRooms).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_001);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await waitFor(() => expect(mocks.listSpaceChatRooms).toHaveBeenCalledTimes(2));
    focusManager.setFocused(undefined);
  });

  it('polls the channel list every 60s signed out, when asked', async () => {
    mocks.listSpaceChatRooms.mockReset();
    mocks.listSpaceChatRooms.mockResolvedValue({ rooms: [], channels_enabled: true });
    const { result } = renderHook(() => useSpaceChatRooms('space-2', true, { pollSignedOut: true }), { wrapper });
    await waitFor(() => expect(result.current.data?.channelsEnabled).toBe(true));
    expect(mocks.listSpaceChatRooms).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_001);
    await waitFor(() => expect(mocks.listSpaceChatRooms).toHaveBeenCalledTimes(2));
  });

  it('reads one list with archived channels, and takes #general from the live ones', async () => {
    mocks.listSpaceChatRooms.mockReset();
    const general = { id: 'g', space_id: 'space-3', kind: 'member', key: 'k', public_dao_space_id: 'p' };
    mocks.listSpaceChatRooms.mockResolvedValue({
      rooms: [{ ...general, id: 'old', archived: true }, general],
      channels_enabled: true,
    });
    const { result } = renderHook(() => useSpaceChatRooms('space-3', true), { wrapper });
    await waitFor(() => expect(result.current.memberRoom?.id).toBe('g'));
    expect(mocks.listSpaceChatRooms).toHaveBeenCalledTimes(1);
    expect(mocks.listSpaceChatRooms.mock.calls[0]![3]).toBe(true);
  });
});

describe('useSpaceChatRoom call chat (GEO-3885)', () => {
  const CALL = { kind: 'call' as const, callId: 'ca11' };
  const call = { call_id: 'ca11', name: 'Call', status: 'live', starts_at: '', ended_at: null };
  const reply = (n: number) => ({ ...message(n), reply_to_message_id: message(1).id, thread_root_id: message(1).id });
  const page = (root: unknown, messages: unknown[] = []) => ({ room_id: 'room1', root, messages, next_before: null });
  const oldServer = () => new GeoChatRequestError('Not found', null, 404);
  const useCall = () => useSpaceChatRoom(ROOM, true, { thread: CALL, listWanted: false });
  const bodies = (view: ReturnType<typeof useCall>) =>
    threadReplies(view.state, view.thread?.rootId ?? null).map(item => item.body);

  beforeEach(() => {
    mocks.authenticated = true;
    mocks.gateway = 'ready';
  });

  it('reads the call’s chat and not the room’s list', async () => {
    mocks.getSpaceChatThread.mockResolvedValue(page({ ...message(1), call }, [reply(2)]));
    const { result } = renderHook(useCall, { wrapper });
    await waitFor(() => expect(result.current.thread?.status).toBe('ready'));
    expect(bodies(result.current)).toEqual(['m2']);
    expect(mocks.getSpaceChatMessages).not.toHaveBeenCalled();
  });

  it('sends the first message to the call, and shows it', async () => {
    mocks.getSpaceChatThread.mockResolvedValue(page(null));
    mocks.postCallChatMessage.mockImplementation(async (_call, body) => ({
      ...reply(2),
      client_nonce: body.client_nonce,
    }));
    const { result } = renderHook(useCall, { wrapper });
    await waitFor(() => expect(result.current.thread?.status).toBe('ready'));
    await act(() => result.current.send('hi', null, CALL));
    await waitFor(() => expect(bodies(result.current)).toEqual(['m2']));
    expect(result.current.state?.pending).toEqual([]);
    expect(mocks.postSpaceChatMessage).not.toHaveBeenCalled();
  });

  it('never posts to the room when the call’s post is refused, and reuses the nonce', async () => {
    mocks.getSpaceChatThread.mockResolvedValue(page(null));
    mocks.postCallChatMessage.mockRejectedValue(oldServer());
    const { result } = renderHook(useCall, { wrapper });
    await waitFor(() => expect(result.current.thread?.status).toBe('ready'));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await act(() => expect(result.current.send('hi', null, CALL)).rejects.toThrow());
    }
    const nonces = mocks.postCallChatMessage.mock.calls.map(args => args[1].client_nonce);
    expect(nonces[0]).toBe(nonces[1]);
    expect(mocks.postSpaceChatMessage).not.toHaveBeenCalled();
    expect(result.current.state?.pending).toEqual([]);
  });

  it('reads the room’s list in place of a call chat the server lacks, and tries again', async () => {
    mocks.getSpaceChatThread.mockRejectedValueOnce(oldServer());
    mocks.getSpaceChatThread.mockResolvedValue(page(null));
    const { result } = renderHook(useCall, { wrapper });
    await waitFor(() => expect(result.current.thread?.status).toBe('unsupported'));
    await waitFor(() => expect(mocks.getSpaceChatMessages).toHaveBeenCalled());
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(result.current.thread?.status).toBe('ready'));
  });

  it('keeps a chat already read through a later 404', async () => {
    mocks.getSpaceChatThread.mockResolvedValueOnce(page({ ...message(1), call }, [reply(2)]));
    mocks.getSpaceChatThread.mockRejectedValue(oldServer());
    const { result } = renderHook(useCall, { wrapper });
    await waitFor(() => expect(result.current.thread?.status).toBe('ready'));
    await act(async () => result.current.thread?.refetch());
    await waitFor(() => expect(mocks.getSpaceChatThread).toHaveBeenCalledTimes(2));
    expect(result.current.thread?.status).toBe('ready');
    expect(bodies(result.current)).toEqual(['m2']);
  });

  it('tells an unknown call from an old server', async () => {
    mocks.getSpaceChatThread.mockRejectedValue(new GeoChatRequestError('x', 'call_not_found', 404));
    const { result } = renderHook(useCall, { wrapper });
    await waitFor(() => expect(result.current.thread?.status).toBe('gone'));
    expect(mocks.getSpaceChatMessages).not.toHaveBeenCalled();
  });

  it('answers a thread’s root from the thread’s own composer', async () => {
    const THREAD = { kind: 'message' as const, messageId: message(1).id };
    mocks.getSpaceChatMessages.mockResolvedValue({ messages: [message(1)], next_before: null, threads: true });
    mocks.getSpaceChatThread.mockResolvedValue(page(message(1)));
    mocks.postSpaceChatMessage.mockImplementation(async () => reply(2));
    const { result } = renderHook(() => useSpaceChatRoom(ROOM, true, { thread: THREAD }), { wrapper });
    await waitFor(() => expect(result.current.thread?.rootId).toBe(message(1).id));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await act(() => result.current.send('hi', null, { kind: 'thread', rootId: message(1).id }));
    expect(mocks.postSpaceChatMessage.mock.calls[0]![1].reply_to_message_id).toBe(message(1).id);
    await waitFor(() => expect(bodies(result.current)).toEqual(['m2']));
    expect(listedMessages(result.current.state).map(item => item.body)).toEqual(['m1']);
  });

  const roomKey = spaceChatQueryKeys.account('account', ROOM.id);
  const total = {
    root_message_id: message(1).id,
    call_id: 'ca11',
    reply_count: 1,
    last_reply_at: null,
    recent_replier_ids: [],
    version: 1,
  };
  const rootEvent = { type: 'created' as const, message: { ...message(1), call } as never, thread: total };
  const replyEvent = { type: 'created' as const, message: reply(2), thread: total };
  /** As the gateway applies one: to a cached room only. */
  const deliver = (event: Parameters<typeof withRoomEvent>[1]) =>
    queryClient.setQueryData<SpaceChatState>(roomKey, state => (state ? withRoomEvent(state, event, null) : state));
  const orders = [
    ['root first', [rootEvent, replyEvent]],
    ['reply first', [replyEvent, rootEvent]],
  ] as const;

  it.each(orders)('shows a call’s first reply, %s, without reading again', async (_name, events) => {
    mocks.getSpaceChatThread.mockResolvedValue(page(null));
    const { result } = renderHook(useCall, { wrapper });
    await waitFor(() => expect(result.current.thread?.status).toBe('ready'));
    act(() => void deliver(events[0]));
    if (events[0] === replyEvent) await waitFor(() => expect(bodies(result.current)).toEqual(['m2']));
    act(() => void deliver(events[1]));
    await waitFor(() => expect(bodies(result.current)).toEqual(['m2']));
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(mocks.getSpaceChatThread).toHaveBeenCalledTimes(1);
  });

  it.each(orders)('reads once more for events, %s, that beat the call’s empty first read', async (_name, events) => {
    let answer = (_: unknown) => {};
    mocks.getSpaceChatThread.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    mocks.getSpaceChatThread.mockResolvedValue(page({ ...message(1), call, thread: total }, [reply(2)]));
    const { result } = renderHook(useCall, { wrapper });
    await waitFor(() => expect(mocks.getSpaceChatThread).toHaveBeenCalledTimes(1));
    for (const event of events) act(() => void deliver(event));
    await act(async () => answer(page(null)));
    await waitFor(() => expect(bodies(result.current)).toEqual(['m2']));
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(mocks.getSpaceChatThread).toHaveBeenCalledTimes(2);
  });

  it.each(orders)('keeps events, %s, that come while the list’s first page loads', async (_name, events) => {
    let answer = (_: unknown) => {};
    mocks.getSpaceChatMessages.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    const { result } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    await waitFor(() => expect(mocks.getSpaceChatMessages).toHaveBeenCalledTimes(1));
    for (const event of events) act(() => void deliver(event));
    expect(result.current.status).toBe('loading');
    await act(async () => answer({ messages: [], next_before: null, threads: true }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(listedMessages(result.current.state).map(item => item.body)).toEqual(['m1']);
    expect(threadOf(result.current.state!, listedMessages(result.current.state)[0]!)?.reply_count).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(mocks.getSpaceChatMessages).toHaveBeenCalledTimes(1);
  });

  it('recovers from a failed first page though events arrived meanwhile', async () => {
    mocks.getSpaceChatMessages.mockRejectedValueOnce(new Error('down'));
    mocks.getSpaceChatMessages.mockResolvedValue({ messages: [message(5)], next_before: null, threads: true });
    const { result } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('error'));
    act(() => void deliver(replyEvent));
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(listedMessages(result.current.state).map(item => item.body)).toEqual(['m5']);
  });

  describe('signed-out polls', () => {
    beforeEach(() => {
      mocks.authenticated = false;
      mocks.gateway = 'idle';
      mocks.accountStatus = { kind: 'unknown' };
    });
    const publicKey = spaceChatQueryKeys.public(ROOM.id);
    const afters = (mock: { mock: { calls: unknown[][] } }, at = 1) =>
      mock.mock.calls.map(args => (args[at] as { after?: string }).after ?? null);

    it('start after what was read, not after a message an event added', async () => {
      mocks.getSpaceChatMessages.mockResolvedValueOnce({ messages: [message(2)], next_before: null, threads: true });
      const { result } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
      await waitFor(() => expect(result.current.status).toBe('ready'));
      act(() => {
        queryClient.setQueryData<SpaceChatState>(publicKey, state =>
          withRoomEvent(state!, { type: 'created', message: message(9) as never }, null)
        );
      });
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(afters(mocks.getSpaceChatMessages)).toEqual([null, message(2).id.replaceAll('-', '')]);
    });

    it('read a thread in full again when it is switched back to', async () => {
      mocks.getSpaceChatMessages.mockResolvedValue({ messages: [], next_before: null, threads: true });
      mocks.getSpaceChatThread.mockImplementation(async (target: { messageId: string }) =>
        page({ ...message(target.messageId === message(1).id ? 1 : 5) }, [
          { ...reply(target.messageId === message(1).id ? 2 : 6), thread_root_id: target.messageId },
        ])
      );
      const { result, rerender } = renderHook(
        ({ root }) =>
          useSpaceChatRoom(ROOM, true, {
            thread: React.useMemo(() => ({ kind: 'message' as const, messageId: message(root).id }), [root]),
          }),
        { wrapper, initialProps: { root: 1 } }
      );
      await waitFor(() => expect(result.current.thread?.status).toBe('ready'));
      rerender({ root: 5 });
      await waitFor(() => expect(mocks.getSpaceChatThread).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(result.current.thread?.status).toBe('ready'));
      rerender({ root: 1 });
      await waitFor(() => expect(mocks.getSpaceChatThread).toHaveBeenCalledTimes(3));
      expect(mocks.getSpaceChatThread.mock.calls[2]![1].after).toBeUndefined();
      expect(mocks.getSpaceChatThread.mock.calls[2]![1].limit).toBe(50);
    });

    it('read a room in full again when it is switched back to', async () => {
      mocks.getSpaceChatMessages.mockResolvedValue({ messages: [message(1)], next_before: null, threads: true });
      const { result, rerender } = renderHook(({ room }) => useSpaceChatRoom(room), {
        wrapper,
        initialProps: { room: ROOM },
      });
      await waitFor(() => expect(result.current.status).toBe('ready'));
      for (const room of [{ ...ROOM, id: 'other' }, ROOM]) {
        const calls = mocks.getSpaceChatMessages.mock.calls.length;
        rerender({ room });
        await waitFor(() => expect(mocks.getSpaceChatMessages.mock.calls.length).toBeGreaterThan(calls));
        expect(mocks.getSpaceChatMessages.mock.calls[calls]![1].after).toBeUndefined();
      }
    });
  });

  it('drops an older page that answers after the list started over', async () => {
    mocks.getSpaceChatMessages.mockResolvedValueOnce({
      messages: [message(9)],
      next_before: { before_message_id: message(9).id },
      threads: true,
    });
    const { result } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
    await waitFor(() => expect(result.current.loadOlder).toBeDefined());
    let answer = (_: unknown) => {};
    mocks.getSpaceChatMessages.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    act(() => result.current.loadOlder!());
    act(() => {
      queryClient.setQueryData<SpaceChatState>(roomKey, state =>
        withChatPage(state, {
          messages: [message(80) as never],
          next_before: { before_message_id: message(80).id },
          threads: true,
        })
      );
    });
    await act(async () => answer({ messages: [message(8)], next_before: null, threads: true }));
    expect(listedMessages(result.current.state).map(item => item.body)).toEqual(['m80']);
    expect(result.current.state!.nextBefore).toBe(message(80).id);
  });

  it('drops an older page of a thread that answers after the thread started over', async () => {
    const before = (n: number) => ({ before_message_id: message(n).id });
    mocks.getSpaceChatThread.mockResolvedValueOnce({
      ...page({ ...message(1), call }, [reply(9)]),
      next_before: before(9),
    });
    const { result } = renderHook(useCall, { wrapper });
    await waitFor(() => expect(result.current.thread?.loadOlder).toBeDefined());
    let answer = (_: unknown) => {};
    mocks.getSpaceChatThread.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    act(() => result.current.thread!.loadOlder!());
    act(() => {
      queryClient.setQueryData<SpaceChatState>(roomKey, state =>
        withThreadPage(state, { ...page({ ...message(1), call }, [reply(80)]), next_before: before(80) } as never)
      );
    });
    await act(async () => answer(page({ ...message(1), call }, [reply(8)])));
    expect(bodies(result.current)).toEqual(['m80']);
    expect(result.current.state!.threads![message(1).id]!.nextBefore).toBe(message(80).id);
  });

  describe('a newest page over a long live stretch', () => {
    type Args = { before?: string; after?: string; limit?: number };
    const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => to - at);
    let stored: number[] = [];
    let failFills = false;
    /** As geo-chat pages: newest first, `next_before` whenever the page is full. */
    const serve = <T extends { id: string }>(make: (n: number) => T, { before, after, limit = 50 }: Args) => {
      if (failFills && before) throw new Error('down');
      const messages = stored
        .map(make)
        .filter(item => (!before || item.id < before) && (!after || item.id > after))
        .slice(0, limit);
      const full = messages.length === limit;
      return { messages, next_before: full ? { before_message_id: messages.at(-1)!.id } : null };
    };
    const live = (make: (n: number) => unknown, ...numbers: number[]) =>
      act(() => {
        for (const n of numbers) deliver({ type: 'created', message: make(n) as never });
      });
    const THREAD = { kind: 'message' as const, messageId: message(1).id };
    const drop = () =>
      act(() => {
        queryClient.setQueryData<SpaceChatState>(roomKey, state => withStreamBreak(state!));
      });
    /** What many events leave, at once. */
    const hold = (numbers: number[]) =>
      act(() => {
        queryClient.setQueryData<SpaceChatState>(roomKey, state => ({
          ...state!,
          messages: [...numbers.map(n => message(n) as never), ...state!.messages],
        }));
      });
    const numbers = (items: { id: string }[]) => items.map(item => Number(item.id.slice(-4)));
    const listed = (view: { state: SpaceChatState | undefined }) => numbers(listedMessages(view.state));
    const replies = (view: { state: SpaceChatState | undefined }) => numbers(threadReplies(view.state, message(1).id));
    const threadNextBefore = (view: { state: SpaceChatState | undefined }) =>
      view.state!.threads![message(1).id]!.nextBefore;
    const openList = async (older: number) => {
      const { result } = renderHook(() => useSpaceChatRoom(ROOM), { wrapper });
      await waitFor(() => expect(result.current.status).toBe('ready'));
      for (let pages = 0; pages < older; pages += 1) {
        await act(async () => result.current.loadOlder!());
        await waitFor(() => expect(result.current.loadingOlder).toBe(false));
      }
      return result;
    };
    const focus = () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
        focusManager.setFocused(false);
        focusManager.setFocused(true);
        await vi.advanceTimersByTimeAsync(100);
      });

    beforeEach(() => {
      failFills = false;
      stored = range(2, 200);
      mocks.getSpaceChatMessages.mockImplementation(async (_room: string, args: Args) => ({
        ...serve(message, args),
        threads: true,
      }));
      mocks.getSpaceChatThread.mockImplementation(async (_target: unknown, args: Args) => ({
        ...page({ ...message(1) }),
        ...serve(reply, args),
      }));
    });
    afterEach(() => focusManager.setFocused(undefined));

    it('drops nothing of the list for 60 live messages and a focus refetch', async () => {
      const result = await openList(2);
      expect(listed(result.current)).toEqual(range(51, 200));
      stored = range(2, 260);
      live(message, ...range(201, 260).reverse());
      await focus();
      expect(listed(result.current)).toEqual(range(51, 260));
      expect(result.current.state!.nextBefore).toBe(message(51).id);
    });

    it('drops nothing of a thread for 60 live replies and a focus refetch', async () => {
      const { result } = renderHook(() => useSpaceChatRoom(ROOM, true, { thread: THREAD }), { wrapper });
      await waitFor(() => expect(result.current.thread?.loadOlder).toBeDefined());
      for (let pages = 0; pages < 2; pages += 1) {
        await act(async () => result.current.thread!.loadOlder!());
        await waitFor(() => expect(result.current.thread!.loadingOlder).toBe(false));
      }
      stored = range(2, 260);
      live(reply, ...range(201, 260).reverse());
      await focus();
      expect(replies(result.current)).toEqual(range(51, 260));
      expect(threadNextBefore(result.current)).toBe(message(51).id);
    });

    it('drops nothing of a call’s chat that was empty when read', async () => {
      stored = [];
      mocks.getSpaceChatThread.mockResolvedValueOnce(page(null));
      const { result } = renderHook(useCall, { wrapper });
      await waitFor(() => expect(result.current.thread?.status).toBe('ready'));
      mocks.getSpaceChatThread.mockImplementation(async (_target: unknown, args: Args) => ({
        ...page({ ...message(1), call }),
        ...serve(reply, args),
      }));
      stored = range(2, 131);
      live(n => (n === 1 ? { ...message(1), call } : reply(n)), 1, ...range(2, 131).reverse());
      await focus();
      expect(replies(result.current)).toEqual(range(2, 131));
      expect(threadNextBefore(result.current)).toBeNull();
    });

    it('loads what was missed while away, with events out of order around it', async () => {
      const result = await openList(1);
      drop();
      stored = range(2, 280);
      live(message, 279, 230, 280, 205);
      await focus();
      live(message, 206, 279, 204);
      expect(listed(result.current)).toEqual(range(231, 280));
      await act(async () => result.current.loadOlder!());
      await waitFor(() => expect(listed(result.current)).toEqual(range(181, 280)));
    });

    it('keeps everything in a room read while empty', async () => {
      stored = [];
      const result = await openList(0);
      stored = range(2, 131);
      live(message, ...range(2, 131).reverse());
      await focus();
      expect(listed(result.current)).toEqual(range(2, 131));
      expect(result.current.state!.nextBefore).toBeNull();
    });

    it.each([60, 300, 2_000])('sends one request of 50 and drops nothing for %i live, then a break', async count => {
      const result = await openList(2);
      for (const missed of [0, 1]) {
        const from = 201 + missed * count;
        stored = range(2, from + count - 1);
        if (count > 300) hold(range(from, from + count - 1));
        else live(message, ...range(from, from + count - 1).reverse());
        if (missed) drop();
        mocks.getSpaceChatMessages.mockClear();
        await focus();
        expect(mocks.getSpaceChatMessages.mock.calls.map(call => call[1])).toEqual([
          expect.objectContaining({ limit: 50 }),
        ]);
        expect(listed(result.current)).toEqual(range(51, from + count - 1));
        expect(result.current.state!.mark).toBeUndefined();
      }
    });

    it('starts over when 60 were missed, and loads them as older pages', async () => {
      const result = await openList(1);
      drop();
      stored = range(2, 261);
      live(message, 261);
      await focus();
      expect(listed(result.current)).toEqual(range(212, 261));
      await act(async () => result.current.loadOlder!());
      await waitFor(() => expect(listed(result.current)).toEqual(range(162, 261)));
    });

    it('a read on its way at the break does not clear it, and a thread’s is asked again', async () => {
      mocks.gateway = 'idle';
      let answer = () => {};
      mocks.getSpaceChatThread.mockImplementationOnce(
        (_target: unknown, args: Args) =>
          new Promise(resolve => {
            const read = { ...page({ ...message(1) }), ...serve(reply, args) };
            answer = () => resolve(read);
          })
      );
      const { result } = renderHook(() => useSpaceChatRoom(ROOM, true, { thread: THREAD }), { wrapper });
      await waitFor(() => expect(mocks.getSpaceChatThread).toHaveBeenCalledTimes(1));
      mocks.gateway = 'ready';
      stored = range(2, 290);
      await act(async () => answer());
      await waitFor(() => expect(mocks.getSpaceChatThread).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(replies(result.current)).toEqual(range(241, 290)));
      expect(result.current.state!.threads![message(1).id]!.mark).toBeUndefined();
    });

    it('a break during a read keeps the mark, however live the room is', async () => {
      const result = await openList(1);
      let answer = () => {};
      mocks.getSpaceChatMessages.mockImplementationOnce(
        (_room: string, args: Args) =>
          new Promise(resolve => {
            const read = { ...serve(message, args), threads: true };
            answer = () => resolve(read);
          })
      );
      act(() => result.current.refetch());
      await waitFor(() => expect(mocks.getSpaceChatMessages).toHaveBeenCalledTimes(3));
      drop();
      stored = range(2, 270);
      live(message, 270);
      await act(async () => answer());
      expect(queryClient.getQueryData<SpaceChatState>(roomKey)!.mark).toBe(message(200).id);
      await focus();
      expect(listed(result.current)).toEqual(range(221, 270));
    });

    it('a thread nobody shows is marked too', async () => {
      const { result, rerender } = renderHook(({ thread }) => useSpaceChatRoom(ROOM, true, { thread }), {
        wrapper,
        initialProps: { thread: THREAD as typeof THREAD | null },
      });
      await waitFor(() => expect(result.current.thread?.status).toBe('ready'));
      rerender({ thread: null });
      drop();
      stored = range(2, 270);
      live(reply, 270);
      await act(() => vi.advanceTimersByTimeAsync(31_000));
      rerender({ thread: THREAD });
      await waitFor(() => expect(replies(result.current)).toEqual(range(221, 270)));
    });

    it('a thread’s poll that lands after the thread started over leaves where it starts', async () => {
      mocks.authenticated = false;
      mocks.gateway = 'idle';
      const publicKey = spaceChatQueryKeys.public(ROOM.id);
      const { result } = renderHook(() => useSpaceChatRoom(ROOM, true, { thread: THREAD }), { wrapper });
      await waitFor(() => expect(result.current.thread?.status).toBe('ready'));
      let answer = () => {};
      stored = range(2, 212);
      mocks.getSpaceChatThread.mockImplementationOnce(
        (_target: unknown, args: Args) =>
          new Promise(resolve => {
            const read = { ...page({ ...message(1) }), ...serve(reply, args) };
            answer = () => resolve(read);
          })
      );
      await act(() => vi.advanceTimersByTimeAsync(5_100));
      expect(mocks.getSpaceChatThread.mock.calls.at(-1)![1].after).toBe(message(200).id);
      act(() => {
        queryClient.setQueryData<SpaceChatState>(publicKey, state =>
          withThreadPage(state, {
            ...page(message(1), [reply(212), reply(211), reply(210)]),
            next_before: { before_message_id: message(210).id },
          } as never)
        );
      });
      await act(async () => answer());
      const span = queryClient.getQueryData<SpaceChatState>(publicKey)!.threads![message(1).id]!;
      expect(span.nextBefore).toBe(message(210).id);
    });

    it('polls from what was read, restarting only when more came than fits', async () => {
      mocks.authenticated = false;
      mocks.gateway = 'idle';
      const result = await openList(1);
      const poll = () => act(() => vi.advanceTimersByTimeAsync(5_100));
      stored = range(2, 215);
      await poll();
      expect(listed(result.current)).toEqual(range(101, 215));
      stored = range(2, 230);
      await poll();
      expect(listed(result.current)).toEqual(range(101, 230));
      expect(mocks.getSpaceChatMessages.mock.calls.at(-1)![1].after).toBe(message(215).id);
      stored = range(2, 260);
      await poll();
      expect(listed(result.current)).toEqual(range(241, 260));
    });
  });
});

describe('useCallChatReplyCount (GEO-3885)', () => {
  const call = { call_id: 'ca11', name: 'Call', status: 'ended', starts_at: '', ended_at: null };
  const counted = (count: number) => ({
    root_message_id: message(1).id,
    call_id: 'ca11',
    reply_count: count,
    last_reply_at: null,
    recent_replier_ids: [],
    version: count,
  });
  const reply = (n: number) => ({ ...message(n), reply_to_message_id: message(1).id, thread_root_id: message(1).id });

  beforeEach(() => {
    mocks.authenticated = true;
    mocks.gateway = 'ready';
  });

  it('counts the replies the call’s chat reads, and reads nothing itself', async () => {
    mocks.getSpaceChatThread.mockResolvedValue({
      room_id: 'room1',
      root: { ...message(1), call, thread: counted(2) },
      messages: [reply(3), reply(2)],
      next_before: null,
    });
    const count = renderHook(() => useCallChatReplyCount('room1', 'CA-11'), { wrapper });
    expect(count.result.current).toBeNull();
    const chat = renderHook(
      () => useSpaceChatRoom(ROOM, true, { thread: { kind: 'call', callId: 'ca11' }, listWanted: false }),
      {
        wrapper,
      }
    );
    await waitFor(() => expect(count.result.current).toBe(2));
    chat.unmount();
    expect(mocks.getSpaceChatThread).toHaveBeenCalledTimes(1);
    expect(mocks.getSpaceChatMessages).not.toHaveBeenCalled();
  });

  it('has no count without a room', () => {
    const { result } = renderHook(() => useCallChatReplyCount(null, 'ca11'), { wrapper });
    expect(result.current).toBeNull();
    expect(mocks.getSpaceChatThread).not.toHaveBeenCalled();
  });

  it('reads the call’s chat root once when no chat holds the count', async () => {
    mocks.getSpaceChatThread.mockResolvedValue({
      room_id: 'room1',
      root: { ...message(1), call, thread: counted(7) },
      messages: [],
      next_before: null,
    });
    const { result } = renderHook(() => useCallChatReplyTotal('room1', 'ca11'), { wrapper });
    await waitFor(() => expect(result.current).toBe(7));
    expect(mocks.getSpaceChatThread).toHaveBeenCalledTimes(1);
    expect(mocks.getSpaceChatThread.mock.calls[0]![0]).toEqual({ kind: 'call', callId: 'ca11' });
  });

  it('counts none for a call whose chat never started', async () => {
    const { GeoChatRequestError } = await import('~/core/debates/api');
    mocks.getSpaceChatThread.mockRejectedValue(new GeoChatRequestError('missing', 'not_found', 404));
    const { result } = renderHook(() => useCallChatReplyTotal('room1', 'ca11'), { wrapper });
    await waitFor(() => expect(result.current).toBe(0));
  });
});
