import { describe, expect, it } from 'vitest';

import type { LobbyChatMessage, LobbyChatPage } from '../lobby-watch/lobby-watch-api';
import {
  chatRefOf,
  lobbyChatKeyId,
  parseLobbyChatEvent,
  withChatMessage,
  withChatPage,
  withOlderChatPage,
  withPendingMessage,
} from './lobby-chat-state';

const VIEWER = { can_post: true, cannot_post_reason: null, can_delete_any: false };

function message(id: string, overrides: Partial<LobbyChatMessage> = {}): LobbyChatMessage {
  return {
    message_id: id,
    chat: { kind: 'lobby', lobby_id: 'l1', debate_id: null },
    author: { user_id: 'u1', profile_space_id: 's1', display_name: 'Ana', avatar_cid: null },
    body: `body ${id}`,
    client_nonce: `n-${id}`,
    created_at: '2026-10-30T12:00:00Z',
    edited_at: null,
    deleted_at: null,
    deleted_by_host: false,
    ...overrides,
  };
}

function page(messages: LobbyChatMessage[], nextBefore: string | null = null): LobbyChatPage {
  return { messages, next_before: nextBefore, viewer: VIEWER };
}

const ids = (state: { messages: LobbyChatMessage[] }) => state.messages.map(m => m.message_id);

describe('lobby chat state', () => {
  it('keys lobby and debate chats apart, dashless', () => {
    expect(lobbyChatKeyId({ kind: 'lobby', lobbyId: 'AB-CD' })).toBe('lobby:abcd');
    expect(lobbyChatKeyId({ kind: 'debate', debateId: 'ab-cd' })).toBe('debate:abcd');
  });

  it('keeps older pages and an event’s later copy when the newest page is read again', () => {
    let state = withChatPage(undefined, page([message('05'), message('04')], '04'));
    state = withOlderChatPage(state, page([message('03'), message('02')], null));
    // An edit landed after the refetch read its copy.
    state = withChatMessage(state, message('05', { body: 'fixed', edited_at: '2026-10-30T12:01:00Z' }));
    state = withChatPage(state, page([message('06'), message('05'), message('04')], '04'));

    expect(ids(state)).toEqual(['06', '05', '04', '03', '02']);
    expect(state.messages[1]!.body).toBe('fixed');
    expect(state.nextBefore).toBeNull();
  });

  it('takes the page’s cursor when nothing older is loaded', () => {
    const state = withChatPage(
      withChatPage(undefined, page([message('05')], '05')),
      page([message('06'), message('05')], '05')
    );
    expect(state.nextBefore).toBe('05');
  });

  it('lets a delete win over an edit, whichever arrives first', () => {
    let state = withChatPage(undefined, page([message('01')]));
    state = withChatMessage(state, message('01', { body: '', deleted_at: '2026-10-30T12:02:00Z' }));
    state = withChatMessage(state, message('01', { body: 'late edit', edited_at: '2026-10-30T12:01:00Z' }));
    expect(state.messages[0]!.deleted_at).not.toBeNull();
    expect(state.messages[0]!.body).toBe('');
  });

  it('settles a pending send when its message arrives', () => {
    let state = withChatPage(undefined, page([]));
    state = withPendingMessage(state, { client_nonce: 'n-01', body: 'hi', created_at: '2026-10-30T12:00:00Z' });
    expect(state.pending).toHaveLength(1);
    state = withChatMessage(state, message('01'));
    expect(state.pending).toHaveLength(0);
  });

  it('reads the event and which chat it belongs to', () => {
    const debateMessage = message('01', { chat: { kind: 'debate', lobby_id: 'l1', debate_id: 'd1' } });
    expect(parseLobbyChatEvent({ change: 'created', message: debateMessage })).toEqual(debateMessage);
    expect(parseLobbyChatEvent({ change: 'created' })).toBeNull();
    expect(parseLobbyChatEvent({ message: { message_id: 1 } })).toBeNull();
    expect(chatRefOf(debateMessage)).toEqual({ kind: 'debate', debateId: 'd1' });
    expect(chatRefOf(message('02'))).toEqual({ kind: 'lobby', lobbyId: 'l1' });
  });
});
