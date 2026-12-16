import { QueryClient } from '@tanstack/react-query';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DebateGatewayClient } from '~/core/debates/debate-gateway';

import type { SpaceChatMessage } from './api';
import { type SpaceChatState, spaceChatQueryKeys, withChatPage } from './state';

vi.mock('~/core/debates/api', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/debates/api')>()),
  resetGeoChatSession: vi.fn(),
  getStoredGeoChatAccessToken: vi.fn(() => null),
}));

class FakeSocket {
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event?: { code?: number }) => void) | null = null;
  send() {}
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  receive(op: string, payload: unknown, roomId: string | null = null) {
    this.onmessage?.({
      data: JSON.stringify({ v: 1, op, seq: 1, request_id: null, space_id: null, room_id: roomId, payload }),
    });
  }
}

const ROOM = '0192aaaa000070008000000000000001';
const OTHER = '0192aaaa000070008000000000000002';
const KEY = ['debates', 'account', 'user-a', 'space-chat', ROOM];
const OTHER_KEY = ['debates', 'account', 'user-a', 'space-chat', OTHER];
const scope = (room_id: string) => ({ scope: 'chat-room', space_id: 's', room_id, room_kind: 'member' }) as const;
const echo = (room_id: string) => ({ space_id: 's', room_id, room_kind: 'member', resume_after_seq: null });
const id = (n: number) => `0195000000007000800000000000${String(n).padStart(4, '0')}`;
const message = (n: number) =>
  ({
    id: id(n),
    room_id: ROOM,
    room_kind: 'member',
    author_id: 'a',
    client_nonce: `c${n}`,
    reply_to_message_id: null,
    body: `m${n}`,
    attachment_ids: [],
    created_at: '2026-07-20T12:00:01Z',
    edited_at: null,
    deleted_at: null,
    reactions: [],
  }) as SpaceChatMessage;
const ready = (...rooms: string[]) => ({
  session_id: 's',
  heartbeat_interval_ms: 30_000,
  capabilities: ['debate_invalidations_v1'],
  subscriptions: rooms.map(echo),
});

describe('a chat room’s events breaking off', () => {
  let sockets: FakeSocket[];
  let queryClient: QueryClient;
  let client: DebateGatewayClient;
  let releases: (() => void)[];
  const state = (key = KEY) => queryClient.getQueryData<SpaceChatState>(key)!;
  const socket = () => sockets.at(-1)!;
  const read = () => {
    for (const key of [KEY, OTHER_KEY]) queryClient.setQueryData(key, withChatPage(state(key), page));
  };
  const page = { messages: [message(1)], next_before: null, threads: true };

  beforeEach(async () => {
    vi.useFakeTimers();
    sockets = [];
    queryClient = new QueryClient();
    vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
    client = new DebateGatewayClient({
      queryClient,
      getSession: async () => ({
        access_token: 't',
        refresh_token: 'r',
        expires_at: new Date(Date.now() + 600_000).toISOString(),
      }),
      getApiBaseUrl: () => 'https://chat.example.com/',
      createWebSocket: () => {
        const next = new FakeSocket();
        sockets.push(next);
        return next;
      },
      random: () => 0,
    });
    for (const key of [KEY, OTHER_KEY]) queryClient.setQueryData(key, withChatPage(undefined, page));
    releases = [ROOM, OTHER].map(room => client.retainScope(scope(room)));
    client.start(async () => 'privy', 'user-a');
    await vi.advanceTimersByTimeAsync(0);
    socket().receive('READY', ready(ROOM, OTHER));
    await vi.advanceTimersByTimeAsync(50);
    read();
    socket().receive('EVENT', { event_type: 'message.created', payload: { message: message(2) } }, ROOM);
  });
  afterEach(() => {
    client.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is not marked while they run, whatever else is confirmed on the socket', () => {
    socket().receive('READY', ready(ROOM, OTHER));
    expect(state()).toMatchObject({ messages: [{ body: 'm2' }, { body: 'm1' }] });
    expect(state().mark).toBeUndefined();
    expect(client.isChatRoomLive(ROOM)).toBe(true);
  });

  const signals: [string, () => void, boolean][] = [
    ['the socket closes', () => socket().close(), true],
    ['the socket fails', () => socket().onerror!(), true],
    ['RESUME answers', () => socket().receive('RESUME', {}), true],
    ['events are skipped', () => socket().receive('ERROR', { code: 'events_lagged' }), true],
    ['the server stops supporting debates', () => socket().receive('READY', { capabilities: [] }), true],
    ['the session expires', () => socket().receive('ERROR', { code: 'authentication_expired' }), true],
    ['READY leaves it out', () => socket().receive('READY', ready(OTHER)), false],
    ['it is released', () => releases[0]!(), false],
    ...['subscription_revoked', 'subscription_forbidden', 'subscription_check_failed'].map(
      (code): [string, () => void, boolean] => [
        `the server answers ${code}`,
        () => socket().receive('ERROR', { code, subscription: echo(ROOM) }),
        false,
      ]
    ),
    [
      'a message cannot be read',
      () => socket().receive('EVENT', { event_type: 'message.created', payload: { message: {} } }, ROOM),
      false,
    ],
  ];

  it.each(signals)('marks the newest held when %s', (_name, signal, everyRoom) => {
    signal();
    expect(state().mark).toBe(id(2));
    expect(state().breaks).toBeGreaterThan(0);
    expect(state(OTHER_KEY).mark).toBe(everyRoom ? id(1) : undefined);
  });

  it('does not take an unknown kind of event for a missed message', () => {
    socket().receive('EVENT', { event_type: 'message.unheard_of', payload: {} }, ROOM);
    expect(state().mark).toBeUndefined();
  });

  it('marks before the first event of the next connection, and is live only once confirmed there', async () => {
    socket().close();
    expect(client.isChatRoomLive(ROOM)).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    socket().receive('READY', ready());
    expect(client.isChatRoomLive(ROOM)).toBe(false);
    socket().receive('READY', ready(ROOM, OTHER));
    expect(client.isChatRoomLive(ROOM)).toBe(true);
    socket().receive('EVENT', { event_type: 'message.created', payload: { message: message(9) } }, ROOM);
    expect(state().mark).toBe(id(2));
  });

  it('leaves a room it was not receiving as it is', () => {
    socket().receive('ERROR', { code: 'subscription_forbidden', subscription: echo(ROOM) });
    read();
    socket().receive('ERROR', { code: 'events_lagged' });
    expect([state().mark, state(OTHER_KEY).mark]).toEqual([undefined, id(1)]);
  });

  it('marks a signed-out room when the server turns the connection away', async () => {
    const own: FakeSocket[] = [];
    const signedOut = new DebateGatewayClient({
      queryClient,
      getSession: () => Promise.reject(new Error('none')),
      getApiBaseUrl: () => 'https://chat.example.com/',
      createWebSocket: () => {
        own.push(new FakeSocket());
        return own.at(-1)!;
      },
      anonymous: true,
    });
    const publicKey = spaceChatQueryKeys.public(ROOM);
    queryClient.setQueryData(publicKey, withChatPage(undefined, page));
    const release = signedOut.retainScope(scope(ROOM));
    await vi.advanceTimersByTimeAsync(0);
    own[0]!.receive('READY', ready(ROOM));
    expect(signedOut.isChatRoomLive(ROOM)).toBe(true);
    own[0]!.receive('ERROR', { code: 'anonymous_capacity' });
    expect(signedOut.isChatRoomLive(ROOM)).toBe(false);
    expect(queryClient.getQueryData<SpaceChatState>(publicKey)!.mark).toBe(id(1));
    release();
  });

  it('leaves nothing of the account behind when it changes', () => {
    client.start(async () => 'privy', 'user-b');
    expect(state()).toBeUndefined();
  });
});
