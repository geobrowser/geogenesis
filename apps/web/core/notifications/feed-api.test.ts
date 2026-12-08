import { afterEach, describe, expect, it, vi } from 'vitest';

import { NotificationsRequestError } from './api';
import { getNotificationFeed, getUnreadCount, markAllNotificationsRead, markNotificationsRead } from './feed-api';

afterEach(() => {
  vi.unstubAllGlobals();
});

const respond = (status: number, body: unknown) =>
  vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));

const chatWire = {
  space_id: 'a'.repeat(32),
  room: { id: 'room-1', kind: 'member', name: null },
  message_id: 'm2',
  root_id: 'm1',
  actor_id: 'p1',
  excerpt: 'hi <@p2>',
  call: null,
  new_replies: 3,
  actor_count: 2,
};

describe('bell feed client', () => {
  it('reads one page of 30 for a tab, with the Privy token, and maps the fields', async () => {
    const fetch = respond(200, {
      notifications: [
        {
          id: 'n1',
          type: 'chat_thread',
          event_type: 'space_chat',
          title: null,
          body: null,
          url: null,
          space_id: null,
          proposal_id: null,
          read: false,
          created_at: '2026-12-07T10:00:00Z',
          activity_at: '2026-12-07T11:00:00Z',
          chat: chatWire,
        },
        {
          id: 'n2',
          type: 'something_new',
          title: 'Hello',
          body: null,
          url: 'https://x.example/a',
          space_id: null,
          proposal_id: null,
          read: true,
          created_at: '2026-12-06T10:00:00Z',
        },
      ],
      chat_unavailable: true,
    });
    vi.stubGlobal('fetch', fetch);

    const page = await getNotificationFeed('https://n.example', 'tok', 'mentions');

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://n.example/notifications?limit=30&kind=mentions');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(page.chatUnavailable).toBe(true);
    expect(page.items[0]).toEqual({
      id: 'n1',
      type: 'chat_thread',
      eventType: 'space_chat',
      title: null,
      body: null,
      url: null,
      spaceId: null,
      read: false,
      createdAt: '2026-12-07T10:00:00Z',
      activityAt: '2026-12-07T11:00:00Z',
      chat: {
        spaceId: 'a'.repeat(32),
        room: { id: 'room-1', kind: 'member', name: null },
        messageId: 'm2',
        rootId: 'm1',
        actorId: 'p1',
        excerpt: 'hi <@p2>',
        call: null,
        newReplies: 3,
        actorCount: 2,
      },
    });
    // An older service: no event type, no activity time, no chat.
    expect(page.items[1]).toMatchObject({ eventType: '', activityAt: '2026-12-06T10:00:00Z', chat: null, read: true });
  });

  it('passes a null actor through', async () => {
    vi.stubGlobal(
      'fetch',
      respond(200, {
        notifications: [
          {
            id: 'n1',
            type: 'chat_thread',
            event_type: 'space_chat',
            title: null,
            body: null,
            url: null,
            space_id: null,
            read: false,
            created_at: '2026-12-07T10:00:00Z',
            activity_at: '2026-12-07T10:00:00Z',
            chat: { ...chatWire, actor_id: null },
          },
        ],
      })
    );
    const page = await getNotificationFeed('https://n.example', 'tok', 'all');
    expect(page.items[0]?.chat?.actorId).toBeNull();
  });

  it('says chat is available when the field is absent', async () => {
    vi.stubGlobal('fetch', respond(200, { notifications: [] }));
    expect(await getNotificationFeed('https://n.example', 'tok', 'all')).toEqual({ items: [], chatUnavailable: false });
  });

  it('reads the badge, and surfaces a 404 with its status', async () => {
    vi.stubGlobal('fetch', respond(200, { unread: 99 }));
    expect(await getUnreadCount('https://n.example', 'tok')).toBe(99);
    vi.stubGlobal('fetch', respond(404, { error: 'not found' }));
    await expect(getUnreadCount('https://n.example', 'tok')).rejects.toMatchObject({
      constructor: NotificationsRequestError,
      status: 404,
    });
  });

  it('marks ids read, and all read up to the newest listed', async () => {
    const fetch = respond(200, { updated: 1 });
    vi.stubGlobal('fetch', fetch);
    await markNotificationsRead('https://n.example', 'tok', ['n1']);
    await markAllNotificationsRead('https://n.example', 'tok', '2026-12-07T11:00:00Z');
    await markAllNotificationsRead('https://n.example', 'tok', null);
    const calls = fetch.mock.calls.map(([url, init]) => [url, init?.method, JSON.parse(String(init?.body))]);
    expect(calls).toEqual([
      ['https://n.example/notifications/mark-read', 'POST', { ids: ['n1'] }],
      ['https://n.example/notifications/mark-all-read', 'POST', { up_to: '2026-12-07T11:00:00Z' }],
      ['https://n.example/notifications/mark-all-read', 'POST', {}],
    ]);
  });
});
