import { describe, expect, it } from 'vitest';

import type { ChatNotification, FeedItem } from '~/core/notifications/feed-api';

import {
  badgeLabel,
  chatAction,
  chatHeadline,
  chatLink,
  chatMeta,
  itemLink,
  newRepliesLabel,
  timeAgo,
} from './notification-rows';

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

  it('keeps a same-origin link in the app and sends every other http link off-site', () => {
    const origin = 'https://geobrowser.io';
    const link = (url: string | null, at: string | null = origin) => itemLink(item({ url }), at);
    expect(link('https://geobrowser.io/space/x?y=1')).toBe('/space/x?y=1');
    expect(link('/p')).toBe('/p');
    expect(link('https://other.example/a')).toBe('https://other.example/a');
    expect(link('//evil.com/a')).toBe('https://evil.com/a');
    expect(link('/\\evil.com/a')).toBe('https://evil.com/a');
    expect(link('https://geobrowser.io//evil.com/a')).toBe('https://geobrowser.io//evil.com/a');
    expect(link('javascript:alert(1)')).toBeNull();
    expect(link('/p', null)).toBeNull();
    expect(link(null)).toBeNull();
  });

  const text = (parts: { text: string; bold?: boolean }[]) =>
    parts.map(part => (part.bold ? `**${part.text}**` : part.text)).join('');

  it('words each chat type with bold names, and any other generically', () => {
    expect(text(chatHeadline('chat_mention', chat(), 'Ana', 'Crypto'))).toBe('**Ana** mentioned you in **Crypto**');
    expect(text(chatHeadline('chat_mention', chat(), 'Ana', null))).toBe('**Ana** mentioned you in **#general**');
    expect(text(chatHeadline('chat_reply', chat(), 'Ana', 'Crypto'))).toBe('**Ana** replied to your message');
    expect(text(chatHeadline('chat_thread', chat({ actorCount: 1 }), 'Ana', 'Crypto'))).toBe(
      '**Ana** replied in a thread'
    );
    expect(text(chatHeadline('chat_thread', chat({ actorCount: 3 }), 'Ana', 'Crypto'))).toBe(
      '**Ana and 2 others** replied in a thread'
    );
    const call = { id: 'c', name: 'Weekly', status: 'ended' };
    expect(text(chatHeadline('chat_reply', chat({ call }), 'Ana', 'Crypto'))).toBe(
      '**Ana** replied to your message in **Weekly**'
    );
    expect(text(chatHeadline('chat_mention', chat({ call }), 'Ana', 'Crypto'))).toBe(
      '**Ana** mentioned you in **Weekly**'
    );
    expect(text(chatHeadline('chat_dm', chat(), 'Ana', 'Crypto'))).toBe('**Ana** posted in **Crypto**');
  });

  it('counts new replies up to 50+', () => {
    expect(newRepliesLabel(chat({ newReplies: 0 }))).toBeNull();
    expect(newRepliesLabel(chat({ newReplies: 1 }))).toBe('1 new reply');
    expect(newRepliesLabel(chat({ newReplies: 12 }))).toBe('12 new replies');
    expect(newRepliesLabel(chat({ newReplies: 51 }))).toBe('50+ new replies');
  });

  it('writes the meta line: channel, thread, new replies, time', () => {
    expect(chatMeta(chat({ newReplies: 3 }), '4 min ago')).toBe('# general · thread · 3 new replies · 4 min ago');
    expect(chatMeta(chat({ rootId: null, room: { id: 'r', kind: 'channel', name: 'markets' } }), '1 h ago')).toBe(
      '# markets · 1 h ago'
    );
  });

  it('offers Join for a live call and Reply for a mention', () => {
    expect(chatAction('chat_thread', chat({ call: { id: 'c', name: null, status: 'live' } }))).toEqual({
      label: 'Join',
      primary: true,
    });
    expect(chatAction('chat_mention', chat())).toEqual({ label: 'Reply', primary: false });
    expect(chatAction('chat_thread', chat())).toBeNull();
  });

  it('says how long ago', () => {
    const now = 10_000_000;
    expect(timeAgo(now - 30_000, now)).toBe('just now');
    expect(timeAgo(now - 4 * 60_000, now)).toBe('4 min ago');
    expect(timeAgo(now - 3_600_000, now)).toBe('1 h ago');
    expect(timeAgo(now - 3 * 86_400_000, now)).toBe('3 d ago');
  });
});
