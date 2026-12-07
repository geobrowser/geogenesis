import { describe, expect, it } from 'vitest';

import type { ChatNotification, FeedItem } from '~/core/notifications/feed-api';

import { badgeLabel, chatHeadline, chatLink, groupByRecency, itemLink, newRepliesLabel } from './notification-rows';

const SPACE = 'a'.repeat(32);
const chat = (over: Partial<ChatNotification> = {}): ChatNotification => ({
  spaceId: SPACE,
  room: { id: 'room', kind: 'member', name: null },
  messageId: 'm2',
  rootId: 'm1',
  actorId: 'p1',
  excerpt: 'hi',
  call: null,
  newReplies: null,
  actorCount: null,
  ...over,
});
const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  id: 'n',
  type: 'proposal_created',
  eventType: 'proposal_created',
  title: 'T',
  body: null,
  url: null,
  spaceId: null,
  read: false,
  createdAt: '2026-12-07T10:00:00Z',
  activityAt: '2026-12-07T10:00:00Z',
  chat: null,
  ...over,
});

describe('bell rows', () => {
  it('shows the count, 99+ at the cap, and nothing at zero', () => {
    expect(badgeLabel(0)).toBeNull();
    expect(badgeLabel(7)).toBe('7');
    expect(badgeLabel(99)).toBe('99+');
  });

  it('links a thread to its root in its channel, a root mention to itself, and a call chat to the call', () => {
    expect(chatLink(chat())).toBe(`/space/${SPACE}/chat?message=m1`);
    expect(chatLink(chat({ rootId: null, room: { id: 'r', kind: 'channel', name: 'design' } }))).toBe(
      `/space/${SPACE}/chat/design?message=m2`
    );
    expect(chatLink(chat({ room: { id: 'r', kind: 'editor', name: null } }))).toBe(
      `/space/${SPACE}/chat/editors?message=m1`
    );
    expect(chatLink(chat({ call: { id: 'c1', name: 'Weekly', status: 'ended' } }))).toBe(`/space/${SPACE}/calls/c1`);
  });

  it('keeps a same-site link in the app and drops anything not http', () => {
    expect(itemLink(item({ url: 'https://geobrowser.io/space/x?y=1' }), 'https://geobrowser.io')).toBe('/space/x?y=1');
    expect(itemLink(item({ url: 'https://other.example/a' }), 'https://geobrowser.io')).toBe('https://other.example/a');
    expect(itemLink(item({ url: '/p' }), null)).toBe('/p');
    expect(itemLink(item({ url: 'javascript:alert(1)' }), null)).toBeNull();
    expect(itemLink(item({ url: null }), null)).toBeNull();
  });

  it('words each chat type, and any other generically', () => {
    expect(chatHeadline('chat_mention', chat(), 'Ana')).toBe('Ana mentioned you in #general');
    expect(chatHeadline('chat_reply', chat(), 'Ana')).toBe('Ana replied to you in #general');
    expect(chatHeadline('chat_thread', chat({ actorCount: 1 }), 'Ana')).toBe('Ana replied in a thread in #general');
    expect(chatHeadline('chat_thread', chat({ actorCount: 3 }), 'Ana')).toBe(
      'Ana and 2 others replied in a thread in #general'
    );
    expect(
      chatHeadline('chat_thread', chat({ call: { id: 'c', name: 'Weekly', status: 'ended' }, actorCount: 2 }), 'Ana')
    ).toBe('Ana and 1 other replied in a thread in the chat of Weekly');
    expect(chatHeadline('chat_dm', chat(), 'Ana')).toBe('Ana posted in #general');
  });

  it('counts new replies up to 50+', () => {
    expect(newRepliesLabel(chat({ newReplies: 0 }))).toBeNull();
    expect(newRepliesLabel(chat({ newReplies: 1 }))).toBe('1 new reply');
    expect(newRepliesLabel(chat({ newReplies: 12 }))).toBe('12 new replies');
    expect(newRepliesLabel(chat({ newReplies: 51 }))).toBe('50+ new replies');
  });

  it('groups by the viewer’s own day', () => {
    const now = new Date(2026, 11, 7, 15, 0);
    const at = (d: Date) => item({ id: d.toISOString(), activityAt: d.toISOString() });
    const groups = groupByRecency(
      [
        at(new Date(2026, 11, 7, 1)),
        at(new Date(2026, 11, 6, 23)),
        at(new Date(2026, 11, 1, 1)),
        at(new Date(2026, 10, 1)),
      ],
      now
    );
    expect(groups.map(g => [g.label, g.items.length])).toEqual([
      ['Today', 1],
      ['This week', 2],
      ['Earlier', 1],
    ]);
  });
});
