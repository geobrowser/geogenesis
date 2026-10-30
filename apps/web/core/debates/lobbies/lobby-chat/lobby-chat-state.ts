import type { QueryKey } from '@tanstack/react-query';

import { dashlessId } from '../../api';
import type { LobbyChatMessage, LobbyChatPage, LobbyChatRef, LobbyChatViewer } from '../lobby-watch/lobby-watch-api';

/** A send not yet confirmed by geo-chat; matched to the stored message by `client_nonce`. */
export type PendingLobbyChatMessage = { client_nonce: string; body: string; created_at: string };

/** One chat as cached: every message loaded, newest first, by id. */
export type LobbyChatState = {
  messages: LobbyChatMessage[];
  /** Where the next older page starts; `null` once the start is loaded. */
  nextBefore: string | null;
  viewer: LobbyChatViewer;
  pending: PendingLobbyChatMessage[];
};

/** `id` in the account's keys, so the gateway can address it as it does every lobby read. */
export function lobbyChatKeyId(ref: LobbyChatRef) {
  return ref.kind === 'lobby' ? `lobby:${dashlessId(ref.lobbyId)}` : `debate:${dashlessId(ref.debateId)}`;
}

export const lobbyChatQueryKeys = {
  /** Signed in: viewer flags are the account's, and `debate.lobby_chat` patches it. */
  account: (accountKey: string, ref: LobbyChatRef): QueryKey => [
    'debates',
    'account',
    accountKey,
    'lobby-chat',
    lobbyChatKeyId(ref),
  ],
  /** Signed out: one shared response per chat, polled. */
  public: (ref: LobbyChatRef): QueryKey => ['debates', 'lobby-chat-public', lobbyChatKeyId(ref)],
};

/** Of two copies of one message, the later: a delete beats everything, then the later edit. */
function laterCopy(a: LobbyChatMessage, b: LobbyChatMessage) {
  if (a.deleted_at || b.deleted_at) return a.deleted_at ? a : b;
  if (!a.edited_at) return b.edited_at ? b : a;
  if (!b.edited_at) return a;
  return Date.parse(a.edited_at) >= Date.parse(b.edited_at) ? a : b;
}

function byIdNewestFirst(a: LobbyChatMessage, b: LobbyChatMessage) {
  const left = dashlessId(a.message_id);
  const right = dashlessId(b.message_id);
  return left < right ? 1 : left > right ? -1 : 0;
}

function upsertAll(messages: LobbyChatMessage[], incoming: LobbyChatMessage[]) {
  const byId = new Map(messages.map(message => [dashlessId(message.message_id), message]));
  for (const message of incoming) {
    const id = dashlessId(message.message_id);
    const known = byId.get(id);
    byId.set(id, known ? laterCopy(known, message) : message);
  }
  return [...byId.values()].sort(byIdNewestFirst);
}

/** Drops pending sends a stored message now stands for. */
function settlePending(pending: PendingLobbyChatMessage[], messages: LobbyChatMessage[]) {
  if (pending.length === 0) return pending;
  const nonces = new Set(messages.map(message => message.client_nonce));
  const left = pending.filter(entry => !nonces.has(entry.client_nonce));
  return left.length === pending.length ? pending : left;
}

/**
 * The newest page laid over what is cached: older pages already loaded stay, and a message an
 * event changed after the read was made keeps its later copy. `nextBefore` stays the oldest loaded.
 */
export function withChatPage(current: LobbyChatState | undefined, page: LobbyChatPage): LobbyChatState {
  if (!current) {
    return {
      messages: [...page.messages].sort(byIdNewestFirst),
      nextBefore: page.next_before,
      viewer: page.viewer,
      pending: [],
    };
  }
  const messages = upsertAll(current.messages, page.messages);
  const oldestCached = current.messages.at(-1);
  const oldestRead = page.messages.at(-1);
  const olderLoaded =
    oldestCached !== undefined &&
    (oldestRead === undefined || dashlessId(oldestCached.message_id) < dashlessId(oldestRead.message_id));
  return {
    messages,
    nextBefore: olderLoaded ? current.nextBefore : page.next_before,
    viewer: page.viewer,
    pending: settlePending(current.pending, messages),
  };
}

/** An older page, from `nextBefore`. */
export function withOlderChatPage(current: LobbyChatState, page: LobbyChatPage): LobbyChatState {
  return { ...current, messages: upsertAll(current.messages, page.messages), nextBefore: page.next_before };
}

/** `debate.lobby_chat`, or a write's own response: added if new, else the later copy kept. */
export function withChatMessage(current: LobbyChatState, message: LobbyChatMessage): LobbyChatState {
  const messages = upsertAll(current.messages, [message]);
  return { ...current, messages, pending: settlePending(current.pending, [message]) };
}

export function withPendingMessage(current: LobbyChatState, pending: PendingLobbyChatMessage): LobbyChatState {
  return { ...current, pending: [...current.pending, pending] };
}

export function withoutPendingMessage(current: LobbyChatState, clientNonce: string): LobbyChatState {
  return { ...current, pending: current.pending.filter(entry => entry.client_nonce !== clientNonce) };
}

/** `debate.lobby_chat`'s `chat_message`; `null` when unreadable. */
export function parseLobbyChatEvent(value: unknown): LobbyChatMessage | null {
  if (!isRecord(value) || !isRecord(value.message)) return null;
  const message = value.message;
  if (typeof message.message_id !== 'string' || typeof message.body !== 'string') return null;
  if (typeof message.created_at !== 'string' || !isRecord(message.author) || !isRecord(message.chat)) return null;
  if (typeof message.author.user_id !== 'string') return null;
  return message as LobbyChatMessage;
}

/** The chat a message belongs to. */
export function chatRefOf(message: Pick<LobbyChatMessage, 'chat'>): LobbyChatRef {
  return message.chat.kind === 'debate' && message.chat.debate_id
    ? { kind: 'debate', debateId: message.chat.debate_id }
    : { kind: 'lobby', lobbyId: message.chat.lobby_id };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
