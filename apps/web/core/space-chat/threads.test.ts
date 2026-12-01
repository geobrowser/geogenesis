import { describe, expect, it } from 'vitest';

import type { SpaceChatMessage, SpaceChatThread } from './api';
import {
  type SpaceChatState,
  UNREAD_CHAT_STATE,
  callRootId,
  listedMessages,
  parseSpaceChatRoomEvent,
  threadOf,
  threadReplies,
  withChatMessage,
  withChatPage,
  withOlderChatPage,
  withRoomEvent,
  withThreadPage,
} from './state';

const id = (n: number) => `0195000000007000800000000000${String(n).padStart(4, '0')}`;
const n = (message: SpaceChatMessage) => Number(message.id.slice(-4));

function message(at: number, overrides: Partial<SpaceChatMessage> = {}): SpaceChatMessage {
  return {
    id: id(at),
    room_id: 'room',
    room_kind: 'member',
    author_id: '0191bbbb000070008000000000000002',
    client_nonce: `c-${at}`,
    reply_to_message_id: null,
    body: `m${at}`,
    attachment_ids: [],
    created_at: '2026-12-01T12:00:00Z',
    edited_at: null,
    deleted_at: null,
    reactions: [],
    thread_root_id: null,
    ...overrides,
  };
}
const reply = (at: number, root: number, overrides: Partial<SpaceChatMessage> = {}) =>
  message(at, { reply_to_message_id: id(root), thread_root_id: id(root), ...overrides });
const thread = (root: number, version: number, reply_count = version): SpaceChatThread => ({
  root_message_id: id(root),
  call_id: null,
  reply_count,
  last_reply_at: null,
  recent_replier_ids: [],
  version,
});
const roots = (list: SpaceChatMessage[], before: number | null = null) => ({
  messages: list,
  next_before: before === null ? null : { before_message_id: id(before) },
  threads: true,
});
const threadPage = (root: SpaceChatMessage | null, list: SpaceChatMessage[], before: number | null = null) => ({
  room_id: 'room',
  root,
  messages: list,
  next_before: before === null ? null : { before_message_id: id(before) },
});
const listed = (state: SpaceChatState) => listedMessages(state).map(n);
const replies = (state: SpaceChatState, root: number) => threadReplies(state, id(root)).map(n);

describe('space chat threads', () => {
  it('lists roots and keeps an opened thread beside them', () => {
    let state = withChatPage(undefined, roots([message(4), message(1)]));
    state = withThreadPage(state, threadPage(message(1), [reply(5, 1), reply(2, 1)]));
    expect(listed(state)).toEqual([4, 1]);
    expect(replies(state, 1)).toEqual([5, 2]);
  });

  it('counts a reply to an unopened thread without keeping it', () => {
    let state = withChatPage(undefined, roots([message(1)]));
    state = withRoomEvent(state, { type: 'created', message: reply(2, 1), thread: thread(1, 1) }, null);
    expect(state.messages.map(n)).toEqual([1]);
    expect(threadOf(state, state.messages[0]!)?.reply_count).toBe(1);
  });

  it('applies thread state by version, whatever order events and pages arrive in', () => {
    let state = withChatPage(undefined, roots([message(1)]));
    state = withRoomEvent(state, { type: 'created', message: reply(3, 1), thread: thread(1, 2) }, null);
    state = withRoomEvent(state, { type: 'created', message: reply(2, 1), thread: thread(1, 1) }, null);
    state = withChatPage(state, roots([message(1, { thread: thread(1, 1) })]));
    expect(threadOf(state, state.messages[0]!)?.version).toBe(2);
    state = withChatPage(state, roots([message(1, { thread: thread(1, 3, 1) })]));
    expect(threadOf(state, state.messages[0]!)?.reply_count).toBe(1);
  });

  it('keeps a count that arrives before its root is read', () => {
    let state = withChatPage(undefined, roots([message(9)], 9));
    state = withRoomEvent(state, { type: 'deleted', messageId: id(2), deletedAt: 'x', thread: thread(1, 4, 0) }, null);
    state = withOlderChatPage(state, roots([message(1, { thread: thread(1, 3) })]));
    expect(
      threadOf(
        state,
        state.messages.find(m => n(m) === 1)!
      )?.reply_count
    ).toBe(0);
  });

  it('leaves the list loading when only a thread was read, and takes the list as it comes', () => {
    let state = withThreadPage(undefined, threadPage(message(1), [reply(2, 1)]));
    expect(listed(state)).toEqual([]);
    expect(state.partial).toBe(true);
    state = withChatPage(state, roots([message(9), message(8)], 8));
    // The thread's root is older than what the list has read.
    expect(listed(state)).toEqual([9, 8]);
    expect(state.nextBefore).toBe(id(8));
    state = withOlderChatPage(state, roots([message(5), message(1)]));
    expect(listed(state)).toEqual([9, 8, 5, 1]);
  });

  it('starts the list over on a gap, keeping opened threads', () => {
    let state = withChatPage(undefined, roots([message(2), message(1)]));
    state = withThreadPage(state, threadPage(message(1), [reply(3, 1)]));
    state = withChatPage(state, roots([message(9), message(8)], 8));
    expect(listed(state)).toEqual([9, 8]);
    expect(replies(state, 1)).toEqual([3]);
  });

  it('starts a thread over on a gap, and keeps its older pages otherwise', () => {
    let state = withThreadPage(undefined, threadPage(message(1), [reply(4, 1), reply(3, 1)], 3));
    state = withThreadPage(state, threadPage(message(1), [reply(2, 1)]), { older: true });
    state = withThreadPage(state, threadPage(message(1), [reply(5, 1), reply(4, 1)], 4));
    expect(replies(state, 1)).toEqual([5, 4, 3, 2]);
    expect(state.threads?.[id(1)]?.nextBefore).toBeNull();
    state = withThreadPage(state, threadPage(message(1), [reply(9, 1), reply(8, 1)], 8));
    expect(replies(state, 1)).toEqual([9, 8]);
    expect(state.threads?.[id(1)]?.nextBefore).toBe(id(8));
  });

  it('edits and deletes one held copy', () => {
    let state = withChatPage(undefined, roots([message(1)]));
    state = withThreadPage(state, threadPage(message(1), [reply(2, 1)]));
    state = withRoomEvent(
      state,
      { type: 'edited', messageId: id(1), body: 'new', editedAt: '2026-12-01T13:00:00Z' },
      null
    );
    expect(listedMessages(state)[0]!.body).toBe('new');
    state = withRoomEvent(state, { type: 'deleted', messageId: id(1), deletedAt: 'x' }, null);
    expect(listed(state)).toEqual([1]);
    expect(replies(state, 1)).toEqual([2]);
  });

  it('never lists a held reply again, even if a later copy has lost its root', () => {
    let state = withChatPage(undefined, roots([message(1)]));
    state = withThreadPage(state, threadPage(message(1), [reply(2, 1)]));
    state = withChatMessage(state, reply(2, 1, { thread_root_id: null, reply_to_message_id: null }));
    expect(listed(state)).toEqual([1]);
  });

  it('threads an older replica’s reply through held messages, and asks for a re-read otherwise', () => {
    let state = withChatPage(undefined, roots([message(1)]));
    state = withThreadPage(state, threadPage(message(1), [reply(2, 1)]));
    state = withChatMessage(state, message(3, { reply_to_message_id: id(2), thread_root_id: undefined }));
    expect(replies(state, 1)).toEqual([3, 2]);
    state = withChatMessage(state, message(4, { reply_to_message_id: id(99), thread_root_id: undefined }));
    expect(listed(state)).toEqual([1]);
    expect(state.unplacedReplies).toBe(1);
  });

  it('keeps a list threaded over a flat page from an older replica', () => {
    let state = withChatPage(undefined, roots([message(1)]));
    state = withChatPage(state, {
      messages: [message(3, { reply_to_message_id: id(1), thread_root_id: undefined }), message(2)],
      next_before: null,
    });
    expect(listed(state)).toEqual([2, 1]);
  });

  it('lists everything flat for a geo-chat without threads', () => {
    const state = withChatPage(undefined, {
      messages: [message(2, { reply_to_message_id: id(1) }), message(1)],
      next_before: null,
    });
    expect(listed(state)).toEqual([2, 1]);
  });

  it('learns a call’s root from its card or from a thread event', () => {
    const call = { call_id: 'CA-11', name: 'Call', status: 'live' as const, starts_at: '', ended_at: null };
    let state = withChatPage(undefined, roots([]));
    state = withChatMessage(state, message(1, { call }));
    expect(state.callRoots).toEqual({ ca11: id(1) });
    let other = withChatPage(undefined, roots([]));
    other = withRoomEvent(
      other,
      { type: 'created', message: reply(2, 1), thread: { ...thread(1, 1), call_id: 'ca11' } },
      null
    );
    expect(other.callRoots).toEqual({ ca11: id(1) });
  });

  it('reads thread state off an event, and ignores an unreadable one', () => {
    const event = { event_type: 'message.created', payload: { message: reply(2, 1), thread: thread(1, 1) } };
    expect(parseSpaceChatRoomEvent(event)).toMatchObject({ thread: { version: 1 } });
    expect(
      parseSpaceChatRoomEvent({ ...event, payload: { ...event.payload, thread: { version: 'x' } } })
    ).not.toHaveProperty('thread');
  });

  it('takes an absent root as a root in a threaded read, and as unknown anywhere else', () => {
    const answered = message(2, { reply_to_message_id: id(1), thread_root_id: undefined });
    expect(listed(withChatPage(undefined, roots([answered])))).toEqual([2]);
    let state = withChatPage(undefined, roots([]));
    state = withRoomEvent(state, { type: 'created', message: answered }, null);
    expect(listed(state)).toEqual([]);
  });

  it('never lists an older replica’s reply in a call’s thread', () => {
    const call = { call_id: 'ca11', name: 'Call', status: 'live' as const, starts_at: '', ended_at: null };
    let state = withChatPage(undefined, roots([message(1, { call, thread_root_id: undefined })]));
    const late = message(3, { reply_to_message_id: id(1), thread_root_id: undefined });
    expect(listed(withRoomEvent(state, { type: 'created', message: late }, null))).toEqual([1]);
    state = withThreadPage(state, threadPage(message(1, { call }), [reply(2, 1)]), { callId: 'ca11' });
    state = withRoomEvent(state, { type: 'created', message: late }, null);
    expect(listed(state)).toEqual([1]);
    expect(replies(state, 1)).toEqual([3, 2]);
  });

  it('keeps a held thread through an edit event or response', () => {
    let state = withChatPage(undefined, roots([message(1, { thread: thread(1, 2) })]));
    state = withChatMessage(state, message(1, { body: 'x', edited_at: '2026-12-01T13:00:00Z', thread: null }));
    expect(threadOf(state, state.messages[0]!)?.version).toBe(2);
  });

  it('opens a call’s thread with its first message when the call was read empty', () => {
    const call = { call_id: 'ca11', name: 'Call', status: 'live' as const, starts_at: '', ended_at: null };
    let state = withThreadPage(undefined, threadPage(null, []), { callId: 'CA-11' });
    state = withRoomEvent(state, { type: 'created', message: message(1, { call }) }, null);
    state = withRoomEvent(state, { type: 'created', message: reply(2, 1) }, null);
    expect(replies(state, 1)).toEqual([2]);
  });

  it('asks for a re-read when the first message beat the empty read', () => {
    const call = { call_id: 'ca11', name: 'Call', status: 'live' as const, starts_at: '', ended_at: null };
    let state = withChatPage(undefined, roots([message(1, { call })]));
    state = withThreadPage(state, threadPage(null, []), { callId: 'ca11' });
    expect(state.unplacedReplies).toBe(1);
  });

  describe('a call’s first message, as two events in either order', () => {
    const call = { call_id: 'ca11', name: 'Call', status: 'live' as const, starts_at: '', ended_at: null };
    const total = { ...thread(1, 1), call_id: 'ca11' };
    const root = { type: 'created' as const, message: message(1, { call, thread_root_id: undefined }), thread: total };
    const first = { type: 'created' as const, message: reply(2, 1), thread: total };
    const orders = [
      ['root first', [root, first]],
      ['reply first', [first, root]],
    ] as const;

    it.each(orders)('%s: one card counting one in the main list, never the reply', (_name, events) => {
      let state = withChatPage(undefined, roots([]));
      for (const event of events) {
        state = withRoomEvent(state, event, null);
        expect(listed(state)).not.toContain(2);
      }
      expect(listed(state)).toEqual([1]);
      expect(threadOf(state, listedMessages(state)[0]!)?.reply_count).toBe(1);
      expect(state.unplacedReplies).toBeUndefined();
    });

    it.each(orders)('%s: the reply in the call’s chat, read while empty', (_name, events) => {
      let state = withThreadPage(undefined, threadPage(null, []), { callId: 'ca11' });
      for (const event of events) state = withRoomEvent(state, event, null);
      expect(replies(state, 1)).toEqual([2]);
      expect(state.callRoots).toEqual({ ca11: id(1) });
      expect(state.unplacedReplies).toBeUndefined();
      state = withChatPage(state, roots([]));
      expect(listed(state)).toEqual([1]);
    });

    it('shows the reply in the call’s chat before its root has come', () => {
      let state = withThreadPage(undefined, threadPage(null, []), { callId: 'ca11' });
      state = withRoomEvent(state, first, null);
      expect(callRootId(state, 'CA-11')).toBe(id(1));
      expect(replies(state, 1)).toEqual([2]);
    });

    it.each(orders)('%s: kept while the main list’s first page loads', (_name, events) => {
      let state: SpaceChatState = UNREAD_CHAT_STATE;
      for (const event of events) state = withRoomEvent(state, event, null);
      state = withChatPage(state, roots([]));
      expect(listed(state)).toEqual([1]);
      expect(threadOf(state, listedMessages(state)[0]!)?.reply_count).toBe(1);
    });
  });

  it('keeps a count that came while the first page loaded, over the older one it carries', () => {
    let state = withRoomEvent(UNREAD_CHAT_STATE, { type: 'created', message: reply(3, 1), thread: thread(1, 2) }, null);
    state = withChatPage(state, roots([message(1, { thread: thread(1, 1) })]));
    expect(listed(state)).toEqual([1]);
    expect(threadOf(state, state.messages[0]!)?.reply_count).toBe(2);
    expect(replies(state, 1)).toEqual([]);
  });

  it('asks once for a re-read when a reply beat its thread’s first read', () => {
    let state = withChatPage(undefined, roots([message(1)]));
    state = withRoomEvent(state, { type: 'created', message: reply(3, 1), thread: thread(1, 2) }, null);
    const stale = threadPage(message(1, { thread: thread(1, 1) }), [reply(2, 1)]);
    state = withThreadPage(state, stale);
    expect(state.unplacedReplies).toBe(1);
    expect(withThreadPage(state, stale).unplacedReplies).toBe(1);
  });
});
