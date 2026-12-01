import { describe, expect, it } from 'vitest';

import type { SpaceChatMessage, SpaceChatThread } from './api';
import {
  MAX_MISSED_PAGES,
  REMEMBERED_DELETES,
  type SpaceChatRoomEvent,
  type SpaceChatState,
  UNREAD_CHAT_STATE,
  callRootId,
  chatReadThrough,
  listedMessages,
  parseSpaceChatRoomEvent,
  threadOf,
  threadReadThrough,
  threadReplies,
  withChatMessage,
  withChatPage,
  withMissedPages,
  withOlderChatPage,
  withPendingMessage,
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

  describe('events in any order, some repeated', () => {
    const call = { call_id: 'ca11', name: 'Call', status: 'live' as const, starts_at: '', ended_at: null };
    const total = (version: number, count: number) => ({ ...thread(1, version, count), call_id: 'ca11' });
    const root = message(1, { call, reaction_version: 0, thread_root_id: undefined });
    const answer = reply(2, 1, { reaction_version: 0 });
    const react = (at: number, version: number, count: number): SpaceChatRoomEvent => ({
      type: 'reaction',
      messageId: id(at),
      userId: 'u',
      value: '👍',
      added: true,
      reactionVersion: version,
      reactions: [{ value: '👍', count }],
    });
    const edit = (at: number, body: string, editedAt: string): SpaceChatRoomEvent => ({
      type: 'edited',
      messageId: id(at),
      body,
      editedAt,
    });
    const deletion = (at: number, total?: SpaceChatThread): SpaceChatRoomEvent => ({
      type: 'deleted',
      messageId: id(at),
      deletedAt: '2026-12-01T14:00:00Z',
      ...(total ? { thread: total } : {}),
    });

    /** Every order of the events once each, then shuffles of each event twice, the same every run. */
    function orders(events: SpaceChatRoomEvent[]): SpaceChatRoomEvent[][] {
      const permute = (rest: SpaceChatRoomEvent[]): SpaceChatRoomEvent[][] =>
        rest.length <= 1
          ? [rest]
          : rest.flatMap((event, at) =>
              permute([...rest.slice(0, at), ...rest.slice(at + 1)]).map(more => [event, ...more])
            );
      let seed = 1;
      const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
      const shuffles = Array.from({ length: 2_000 }, () => {
        const twice = [...events, ...events];
        for (let at = twice.length - 1; at > 0; at -= 1) {
          const other = random(at + 1);
          [twice[at], twice[other]] = [twice[other]!, twice[at]!];
        }
        return twice;
      });
      return [...permute(events), ...shuffles];
    }
    const shown = (item: SpaceChatMessage) => ({
      at: n(item),
      body: item.body,
      deleted: item.deleted_at !== null,
      reactions: (item.reactions ?? []).map(({ value, count }) => `${value}${count}`),
      status: item.call?.status,
    });
    const drawn = (state: SpaceChatState) => ({
      list: listedMessages(state).map(shown),
      thread: threadReplies(state, id(1)).map(shown),
      total: state.threadTotals?.[id(1)] ?? null,
    });
    function endStates(start: SpaceChatState, events: SpaceChatRoomEvent[]) {
      const ends = new Set<string>();
      for (const order of orders(events)) {
        const end = order.reduce((state, event) => withRoomEvent(state, event, null), start);
        ends.add(JSON.stringify(drawn(end)));
      }
      return [...ends].map(end => JSON.parse(end) as ReturnType<typeof drawn>);
    }
    const starts: [string, SpaceChatState][] = [
      ['the main list', withChatPage(undefined, roots([]))],
      ['a call’s chat read empty', withThreadPage(undefined, threadPage(null, []), { callId: 'ca11' })],
      ['both', withChatPage(withThreadPage(undefined, threadPage(null, []), { callId: 'ca11' }), roots([]))],
    ];

    it.each(starts)('%s: messages made and deleted unheld stay deleted', (name, start) => {
      const ends = endStates(start, [
        { type: 'created', message: root, thread: total(1, 1) },
        { type: 'created', message: answer, thread: total(1, 1) },
        deletion(2, total(2, 0)),
        edit(2, 'edited', '2026-12-01T13:00:00Z'),
        react(2, 1, 1),
        deletion(1),
      ]);
      const gone = (at: number) => ({ at, body: '', deleted: true, reactions: [] });
      expect(ends).toEqual([
        {
          list: name.startsWith('a call') ? [] : [{ ...gone(1), status: 'live' }],
          thread: name === 'the main list' ? [] : [gone(2)],
          total: total(2, 0),
        },
      ]);
    });

    it('a held root and reply end on the last edit, the last reactions and the highest total', () => {
      const start = withThreadPage(withChatPage(undefined, roots([root])), threadPage(root, [answer]));
      const ends = endStates(start, [
        { type: 'created', message: root, thread: total(1, 1) },
        { type: 'created', message: answer, thread: total(1, 1) },
        edit(1, 'first', '2026-12-01T13:00:00Z'),
        edit(1, 'last', '2026-12-01T13:00:01Z'),
        react(2, 1, 1),
        react(2, 2, 2),
        { type: 'created', message: reply(3, 1), thread: total(2, 2) },
      ]);
      expect(ends).toEqual([
        {
          list: [{ at: 1, body: 'last', deleted: false, reactions: [], status: 'live' }],
          thread: [
            { at: 3, body: 'm3', deleted: false, reactions: [] },
            { at: 2, body: 'm2', deleted: false, reactions: ['👍2'] },
          ],
          total: total(2, 2),
        },
      ]);
    });

    it('a created for a held message changes only the optimistic copy', () => {
      const ended = { ...root, call: { ...call, status: 'ended' as const } };
      let state = withChatPage(undefined, roots([ended]));
      state = withPendingMessage(state, { client_nonce: 'c-1', body: 'x', reply_to_message_id: null, created_at: '' });
      state = withRoomEvent(state, { type: 'created', message: root }, null);
      expect(listedMessages(state)[0]!.call?.status).toBe('ended');
      expect(state.pending).toEqual([]);
    });

    it('a page read before a delete does not bring the message back', () => {
      let state = withRoomEvent(UNREAD_CHAT_STATE, deletion(1), null);
      state = withChatPage(state, roots([root]));
      state = withRoomEvent(state, deletion(2), null);
      state = withThreadPage(state, threadPage(root, [answer]));
      expect([...listedMessages(state), ...threadReplies(state, id(1))].map(item => item.body)).toEqual(['', '']);
    });

    it('a deleted message that left the cache comes back deleted', () => {
      let state = withChatPage(undefined, roots([message(1)]));
      state = withRoomEvent(state, deletion(1), null);
      state = withChatPage(state, roots([message(9), message(8)], 8));
      state = withRoomEvent(state, { type: 'created', message: message(1) }, null);
      expect(state.messages.find(item => n(item) === 1)).toMatchObject({ body: '', deleted_at: expect.any(String) });
    });

    it('remembers a bounded number of deletes, the latest', () => {
      let state = withChatPage(undefined, roots([]));
      for (let at = 1; at <= REMEMBERED_DELETES + 5; at += 1) state = withRoomEvent(state, deletion(at), null);
      expect(Object.keys(state.deletes ?? {})).toHaveLength(REMEMBERED_DELETES);
      expect(state.deletes).toHaveProperty(id(REMEMBERED_DELETES + 5));
    });
  });

  describe('messages missed while away', () => {
    const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => to - at);
    const created = (item: SpaceChatMessage): SpaceChatRoomEvent => ({ type: 'created', message: item });
    // 1 to 5 read, 6 to 65 missed, 66 arrives live, then the reconcile's page of 50 lands.
    const list = () => {
      let state = withChatPage(undefined, roots(range(1, 5).map(at => message(at))));
      state = withRoomEvent(state, created(message(66)), null);
      return withChatPage(
        state,
        roots(
          range(17, 66).map(at => message(at)),
          17
        )
      );
    };
    const opened = () => {
      let state = withChatPage(undefined, roots([message(1)]));
      state = withThreadPage(
        state,
        threadPage(
          message(1),
          range(2, 5).map(at => reply(at, 1))
        )
      );
      state = withRoomEvent(state, created(reply(66, 1)), null);
      return withThreadPage(
        state,
        threadPage(
          message(1),
          range(17, 66).map(at => reply(at, 1)),
          17
        )
      );
    };

    it('can all be loaded in the list', () => {
      let state = list();
      expect(listed(state)).toEqual(range(17, 66));
      expect(state.nextBefore).toBe(id(17));
      state = withOlderChatPage(state, roots(range(1, 16).map(at => message(at))));
      expect(listed(state)).toEqual(range(1, 66));
      expect(state.nextBefore).toBeNull();
    });

    it('can all be loaded in a thread', () => {
      let state = opened();
      expect(replies(state, 1)).toEqual(range(17, 66));
      expect(state.threads?.[id(1)]?.nextBefore).toBe(id(17));
      state = withThreadPage(
        state,
        threadPage(
          message(1),
          range(2, 16).map(at => reply(at, 1))
        ),
        { older: true }
      );
      expect(replies(state, 1)).toEqual(range(2, 66));
    });

    it('keeps a message newer than the page, and what is optimistic', () => {
      let state = withChatPage(undefined, roots([message(1)]));
      state = withPendingMessage(state, { client_nonce: 'p', body: 'x', reply_to_message_id: null, created_at: '' });
      state = withRoomEvent(state, created(message(9)), null);
      state = withChatPage(state, roots([message(8), message(7)], 7));
      expect(listed(state)).toEqual([9, 8, 7]);
      expect(state.pending).toHaveLength(1);
      state = withThreadPage(state, threadPage(message(1), [reply(2, 1)]));
      state = withRoomEvent(state, created(reply(19, 1)), null);
      state = withThreadPage(state, threadPage(message(1), [reply(18, 1), reply(17, 1)], 17));
      expect(replies(state, 1)).toEqual([19, 18, 17]);
    });

    it('in a room or call read while empty', () => {
      let state = withChatPage(undefined, roots([]));
      state = withRoomEvent(state, created(message(66)), null);
      state = withChatPage(
        state,
        roots(
          range(17, 66).map(at => message(at)),
          17
        )
      );
      expect(state.nextBefore).toBe(id(17));
      const call = { call_id: 'ca11', name: 'Call', status: 'live' as const, starts_at: '', ended_at: null };
      state = withThreadPage(undefined, threadPage(null, []), { callId: 'ca11' });
      state = withRoomEvent(
        state,
        { ...created(reply(66, 1)), thread: { ...thread(1, 9), call_id: 'ca11' } } as SpaceChatRoomEvent,
        null
      );
      state = withThreadPage(
        state,
        threadPage(
          message(1, { call }),
          range(17, 66).map(at => reply(at, 1)),
          17
        ),
        { callId: 'ca11' }
      );
      expect(state.threads?.[id(1)]?.nextBefore).toBe(id(17));
    });

    it('keeps the older pages loaded while a page reaches what was read', () => {
      let state = withChatPage(undefined, roots([message(9), message(8)], 8));
      state = withOlderChatPage(state, roots([message(7), message(6)], 6));
      state = withRoomEvent(state, created(message(11)), null);
      state = withChatPage(state, roots([message(11), message(10), message(9)], 9));
      expect(listed(state)).toEqual([11, 10, 9, 8, 7, 6]);
      expect(state.nextBefore).toBe(id(6));
    });

    it('a first page while events arrive starts the list at that page', () => {
      let state = withRoomEvent(UNREAD_CHAT_STATE, created(message(3)), null);
      state = withRoomEvent(state, created(message(90)), null);
      state = withChatPage(
        state,
        roots(
          range(40, 89).map(at => message(at)),
          40
        )
      );
      expect(listed(state)).toEqual([90, ...range(40, 89)]);
      state = withOlderChatPage(state, roots(range(1, 39).map(at => message(at))));
      expect(listed(state)).toEqual(range(1, 90));
    });

    it('a deleted message keeps no page from reaching back', () => {
      let state = withChatPage(undefined, roots([message(5), message(4)], 4));
      state = withRoomEvent(state, { type: 'deleted', messageId: id(5), deletedAt: '2026-12-01T14:00:00Z' }, null);
      state = withChatPage(state, roots([message(6), message(5)], 5));
      expect(listed(state)).toEqual([6, 5, 4]);
      expect(state.messages.find(item => n(item) === 5)!.body).toBe('');
      expect(state.nextBefore).toBe(id(4));
    });

    it('keeps a newer edit of the oldest message of a page that starts the list over', () => {
      let state = withChatPage(undefined, roots([message(1)]));
      state = withRoomEvent(state, created(message(7)), null);
      state = withRoomEvent(
        state,
        { type: 'edited', messageId: id(7), body: 'edited', editedAt: '2026-12-01T13:00:00Z' },
        null
      );
      state = withChatPage(state, roots([message(8), message(7)], 7));
      expect(state.messages.map(item => item.body)).toEqual(['m8', 'edited']);
    });

    it('a poll that fits extends the list, and one that does not restarts it', () => {
      let state = withChatPage(undefined, roots([message(5), message(4)], 4));
      state = withChatPage(state, roots([message(7), message(6)]));
      expect([listed(state), state.nextBefore]).toEqual([[7, 6, 5, 4], id(4)]);
      state = withChatPage(
        state,
        roots(
          range(20, 39).map(at => message(at)),
          20
        )
      );
      expect([listed(state), state.nextBefore]).toEqual([range(20, 39), id(20)]);
    });
  });

  it.each(Array.from({ length: 300 }, (_, seed) => seed + 1))(
    'ends equal to the server after events, pages and gaps in any order (seed %i)',
    async seed => {
      let value = seed;
      const random = (below: number) => (value = (value * 48271) % 2147483647) % below;
      const LIMIT = 4;
      const FILL_LIMIT = 8;
      const server: SpaceChatMessage[] = [];
      const totals = new Map<number, SpaceChatThread>();
      let next = 1;
      let state: SpaceChatState = UNREAD_CHAT_STATE;
      const queue: SpaceChatRoomEvent[] = [];
      let online = true;

      const total = (root: number) => totals.get(root) ?? null;
      const serve = (list: SpaceChatMessage[], before: string | null, after = '', limit = LIMIT) => {
        const rest = list
          .filter(item => (before === null || item.id < before) && item.id > after)
          .sort((a, b) => (a.id < b.id ? 1 : -1));
        const page = rest.slice(0, limit).map(item => ({ ...item, thread: total(n(item)) }));
        return {
          messages: page,
          next_before: rest.length >= limit ? { before_message_id: page.at(-1)!.id } : null,
        };
      };
      const serveList = (before: string | null = null, after?: string, limit?: number) => ({
        ...serve(
          server.filter(item => !item.thread_root_id),
          before,
          after,
          limit
        ),
        threads: true,
      });
      const serveThread = (before: string | null = null, after?: string, limit?: number) => ({
        room_id: 'room',
        root: { ...server.find(item => n(item) === 1)!, thread: total(1) },
        ...serve(
          server.filter(item => item.thread_root_id === id(1)),
          before,
          after,
          limit
        ),
      });
      const emit = (event: SpaceChatRoomEvent) => {
        // Away, a new message is missed; a change to one already there comes late instead.
        if (online || event.type !== 'created') queue.push(event);
      };
      const count = (root: number, by: number) => {
        const held = total(root);
        totals.set(root, thread(root, (held?.version ?? 0) + 1, (held?.reply_count ?? 0) + by));
        return totals.get(root)!;
      };
      const create = (root: number | null) => {
        const item = root === null ? message(next) : reply(next, root);
        next += 1;
        server.push(item);
        emit({ type: 'created', message: item, thread: root === null ? null : count(root, 1) });
      };
      const remove = () => {
        const at = random(server.length);
        const item = server[at]!;
        if (item.deleted_at) return;
        const deleted_at = '2026-12-01T14:00:00Z';
        server[at] = { ...item, body: '', deleted_at };
        const root = item.thread_root_id ? Number(item.thread_root_id.slice(-4)) : null;
        emit({ type: 'deleted', messageId: item.id, deletedAt: deleted_at, thread: root ? count(root, -1) : null });
      };
      const deliver = (most: number) => {
        for (let left = random(most + 1); left > 0 && queue.length > 0; left -= 1) {
          const at = random(queue.length);
          state = withRoomEvent(state, queue[at]!, null);
          if (random(3) > 0) queue.splice(at, 1);
        }
      };
      const between = () => {
        if (random(2)) create(random(2) ? 1 : null);
        deliver(3);
      };
      const burst = () => {
        for (let left = 60 + random(40); left > 0; left -= 1) {
          create(random(2) ? 1 : null);
          if (random(2)) deliver(3);
        }
      };
      // Reads answer late: events land between the server's answer and its arrival.
      const missedFits = (through: string | undefined, inThread: boolean) =>
        through !== undefined &&
        server.filter(item => Boolean(item.thread_root_id) === inThread && item.id > through).length <
          LIMIT + MAX_MISSED_PAGES * FILL_LIMIT;
      const reconcile = async () => {
        const listFits = missedFits(chatReadThrough(state), false);
        const list = await withMissedPages(serveList(), chatReadThrough(state), async before => {
          between();
          return serveList(before, chatReadThrough(state), FILL_LIMIT);
        });
        between();
        const drawn = listedMessages(state).map(n);
        state = withChatPage(state, list);
        if (listFits) expect(listedMessages(state).map(n)).toEqual(expect.arrayContaining(drawn));
        const threadFits = missedFits(threadReadThrough(state, id(1)), true);
        const opened = await withMissedPages(serveThread(), threadReadThrough(state, id(1)), async before => {
          between();
          return serveThread(before, threadReadThrough(state, id(1)), FILL_LIMIT);
        });
        between();
        const drawnReplies = threadReplies(state, id(1)).map(n);
        state = withThreadPage(state, opened);
        if (threadFits) expect(threadReplies(state, id(1)).map(n)).toEqual(expect.arrayContaining(drawnReplies));
      };
      const loadOlder = () => {
        if (!state.partial && state.nextBefore) state = withOlderChatPage(state, serveList(state.nextBefore));
        const before = state.threads?.[id(1)]?.nextBefore;
        if (before) state = withThreadPage(state, serveThread(before), { older: true });
      };

      create(null);
      for (let step = 0; step < 80; step += 1) {
        if (step === 30) burst();
        if (step === 30 || step === 45) await reconcile();
        const what = random(12);
        if (what < 5) create(random(2) ? 1 : null);
        else if (what === 5) create(1 + random(next - 1) === 1 ? 1 : null);
        else if (what === 6) remove();
        else if (what < 9) deliver(5);
        else if (what === 9) online = false;
        else if (what === 10) loadOlder();
        else {
          online = true;
          await reconcile();
        }
      }
      online = true;
      await reconcile();
      while (queue.length > 0) state = withRoomEvent(state, queue.pop()!, null);
      await reconcile();
      while (queue.length > 0) state = withRoomEvent(state, queue.pop()!, null);
      for (let guard = 0; guard < 100 && (state.nextBefore || state.threads?.[id(1)]?.nextBefore); guard += 1) {
        loadOlder();
      }

      const shown = (item: SpaceChatMessage) => [n(item), item.body];
      const sorted = (list: SpaceChatMessage[]) => [...list].sort((a, b) => (a.id < b.id ? 1 : -1)).map(shown);
      expect(listedMessages(state).map(shown)).toEqual(sorted(server.filter(item => !item.thread_root_id)));
      expect(threadReplies(state, id(1)).map(shown)).toEqual(
        sorted(server.filter(item => item.thread_root_id === id(1)))
      );
      expect(
        threadOf(
          state,
          state.messages.find(item => n(item) === 1)!
        )
      ).toEqual(total(1));
    }
  );
});
