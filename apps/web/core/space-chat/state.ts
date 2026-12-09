import type { QueryKey } from '@tanstack/react-query';

import { dashlessId } from '~/core/debates/api';

import type {
  SpaceChatMessage,
  SpaceChatPage,
  SpaceChatReaction,
  SpaceChatRoom,
  SpaceChatThread,
  SpaceChatThreadPage,
  SpaceChatThreadTarget,
} from './api';
import { type ChatViewer, isViewerId } from './viewer';

/** A send not yet confirmed by geo-chat; matched to the stored message by `client_nonce`. */
export type PendingSpaceChatMessage = {
  client_nonce: string;
  body: string;
  reply_to_message_id: string | null;
  /** Where it was sent: a thread's root id, or a call's chat. Neither: the main list. */
  thread_root_id?: string | null;
  call_id?: string | null;
  created_at: string;
};

/** The viewer's own reaction tap, shown on top of the held counts until its response settles it. */
export type PendingSpaceChatReaction = { id: string; messageId: string; value: string; added: boolean };

/** A message as held: what geo-chat sent, plus which version last set the viewer's `reacted`. */
export type HeldSpaceChatMessage = SpaceChatMessage & {
  /** The `reaction_version` of the HTTP copy the viewer's `reacted` flags came from. */
  reacted_base?: number;
  /** Per emoji, the version of the viewer's own change that last set its `reacted`. */
  own_reacted_versions?: Record<string, number>;
};

/** One room as cached: every message loaded, newest first, by id, roots and opened threads' replies alike. */
export type SpaceChatState = {
  messages: HeldSpaceChatMessage[];
  /** Where the next older page starts; `null` once the start is loaded. */
  nextBefore: string | null;
  /** The newest id held when the room's events broke off (dashless; `''`: none): messages after it may be missing. */
  mark?: string;
  /** How often the room's events broke off. */
  breaks?: number;
  pending: PendingSpaceChatMessage[];
  /** Absent on state cached before reactions were pending. */
  pendingReactions?: PendingSpaceChatReaction[];
  /** A thread was read, the room's own list not yet. */
  partial?: boolean;
  /** geo-chat threads replies (GEO-3885); without it the list is flat. */
  threaded?: boolean;
  /** Opened threads by root id (dashless): what of each was read, as for the list. */
  threads?: Record<string, ReadSpan>;
  /** The newest thread state events carried, by root id (dashless). */
  threadTotals?: Record<string, SpaceChatThread>;
  /** A call's root by call id (dashless), once someone has chatted in it. */
  callRoots?: Record<string, string>;
  /** Calls read while nobody had chatted: their thread opens, empty, with its first message. */
  openCalls?: Record<string, { mark?: string }>;
  /** Grows with each reply an open thread may have missed: it is read again. */
  unplacedReplies?: number;
  /** The latest deletes by message id (dashless), held or not. */
  deletes?: Record<string, string>;
};

/** Where a list's next older page starts, and what it is held through if events broke off since. */
type ReadSpan = Pick<SpaceChatState, 'nextBefore' | 'mark'>;

/** A room before its first page: held while that page loads, so events meanwhile are kept. */
export const UNREAD_CHAT_STATE: SpaceChatState = { messages: [], nextBefore: null, pending: [], partial: true };

export const spaceChatQueryKeys = {
  /** A thread's read: under its room's key, so what refetches the room refetches it. */
  thread: (roomKey: QueryKey, target: SpaceChatThreadTarget): QueryKey => [
    ...roomKey,
    'thread',
    target.kind,
    dashlessId(target.kind === 'call' ? target.callId : target.messageId),
  ],
  /** Signed in: under the account, so the gateway patches it and its broad reconcile refetches it. */
  account: (accountKey: string, roomId: string): QueryKey => [
    'debates',
    'account',
    accountKey,
    'space-chat',
    dashlessId(roomId),
  ],
  /** Signed out: polled. */
  public: (roomId: string): QueryKey => ['space-chat-public', dashlessId(roomId)],
  /** `includeArchived` lists archived channels too (GEO-3818), under the same root. */
  rooms: (spaceId: string, accountKey: string | null, includeArchived = false): QueryKey =>
    includeArchived
      ? [...spaceChatQueryKeys.roomsRoot(spaceId, accountKey), 'archived']
      : spaceChatQueryKeys.roomsRoot(spaceId, accountKey),
  /** Prefix of every room list of the space. */
  roomsRoot: (spaceId: string, accountKey: string | null): QueryKey =>
    accountKey ? ['debates', 'account', accountKey, 'space-chat-rooms', spaceId] : ['space-chat-rooms', spaceId],
  /** The people added to an invited channel; signed in only. */
  members: (accountKey: string, roomId: string): QueryKey => [
    'debates',
    'account',
    accountKey,
    'space-chat-members',
    dashlessId(roomId),
  ],
};

/** A space's room list as cached. `supported: false` for a space with no chat. */
export type SpaceChatRoomsData = {
  supported: boolean;
  rooms: SpaceChatRoom[];
  /** geo-chat's channels switch (GEO-3818); false from a geo-chat without channels. */
  channelsEnabled: boolean;
  canManageChannels: boolean;
};

/** The settings fields `channel.updated` and editor writes carry; viewer fields stay as held. */
const CHANNEL_FIELDS = [
  'name',
  'description',
  'read_policy',
  'post_policy',
  'slow_mode',
  'archived',
  'position',
  'version',
] as const satisfies readonly (keyof SpaceChatRoom)[];

/** `space.channel_activity`: a message landed in a channel the viewer reads (GEO-3818). */
export type SpaceChannelActivity = { spaceId: string; roomId: string; messageId: string; authorId: string };

/** Local unread counts stop here; the badge reads 99+ above 99. */
export const UNREAD_COUNT_CAP = 100;

export function parseSpaceChannelActivity(payload: unknown): SpaceChannelActivity | null {
  if (!isRecord(payload)) return null;
  const { space_id, room_id, message_id, author_id } = payload;
  if (typeof space_id !== 'string' || typeof room_id !== 'string') return null;
  if (typeof message_id !== 'string' || typeof author_id !== 'string') return null;
  return { spaceId: space_id, roomId: room_id, messageId: message_id, authorId: author_id };
}

/** One more unread on the channel's row, skipping the viewer's own, the shown channel, and ids not past the cursor (v7 ids sort by time). */
export function withChannelActivity(
  current: SpaceChatRoomsData,
  activity: SpaceChannelActivity,
  viewer: ChatViewer | null,
  shownRoomId: string | null
): SpaceChatRoomsData {
  if (isViewerId(viewer, activity.authorId)) return current;
  if (shownRoomId && dashlessId(shownRoomId) === dashlessId(activity.roomId)) return current;
  const index = current.rooms.findIndex(row => dashlessId(row.id) === dashlessId(activity.roomId));
  if (index === -1) return current;
  const row = current.rooms[index]!;
  const messageId = dashlessId(activity.messageId);
  const seen = [row.last_read_message_id, row.counted_message_id].filter((id): id is string => !!id).map(dashlessId);
  if (seen.some(id => id >= messageId)) return current;
  const rooms = [...current.rooms];
  rooms[index] = {
    ...row,
    unread_count: Math.min((row.unread_count ?? 0) + 1, UNREAD_COUNT_CAP),
    counted_message_id: activity.messageId,
  };
  return { ...current, rooms };
}

/** A channel's newer settings laid over its cached row; stale versions and unknown rooms change nothing. */
export function withChannelUpdate(current: SpaceChatRoomsData, room: SpaceChatRoom): SpaceChatRoomsData {
  const index = current.rooms.findIndex(held => sameMessageId(held.id, room.id));
  if (index === -1) return current;
  const held = current.rooms[index]!;
  if ((room.version ?? 0) <= (held.version ?? -1)) return current;
  const next: SpaceChatRoom = { ...held };
  for (const field of CHANNEL_FIELDS) {
    if (room[field] !== undefined) (next as Record<string, unknown>)[field] = room[field];
  }
  const rooms = [...current.rooms];
  rooms[index] = next;
  return { ...current, rooms };
}

/** A channel's room event (GEO-3818); `null` for message events and anything unreadable. */
export type SpaceChannelRoomEvent =
  | { type: 'updated'; room: SpaceChatRoom }
  | { type: 'members_changed'; roomId: string; added: string[]; removed: string[] };

export function parseSpaceChannelRoomEvent(payload: unknown): SpaceChannelRoomEvent | null {
  if (!isRecord(payload) || typeof payload.event_type !== 'string' || !isRecord(payload.payload)) return null;
  const body = payload.payload;
  switch (payload.event_type) {
    case 'channel.updated': {
      const room = body.room;
      if (!isRecord(room) || typeof room.id !== 'string' || typeof room.space_id !== 'string') return null;
      if (typeof room.version !== 'number') return null;
      return { type: 'updated', room: room as unknown as SpaceChatRoom };
    }
    case 'channel.members_changed': {
      if (typeof body.room_id !== 'string') return null;
      const ids = (value: unknown) =>
        Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
      return {
        type: 'members_changed',
        roomId: body.room_id,
        added: ids(body.added_user_ids),
        removed: ids(body.removed_user_ids),
      };
    }
    default:
      return null;
  }
}

export function sameMessageId(a: string, b: string) {
  return dashlessId(a) === dashlessId(b);
}

const reactionVersion = (message: SpaceChatMessage) => message.reaction_version ?? 0;

/** An HTTP copy: its `reacted` flags are the viewer's as of its own `reaction_version`. */
function heldCopy(message: SpaceChatMessage): HeldSpaceChatMessage {
  return { ...message, reacted_base: reactionVersion(message), own_reacted_versions: undefined };
}

/**
 * Of a held message and an incoming HTTP copy, the later: a delete beats everything, then the
 * later edit. Reactions come from the higher `reaction_version`, the incoming copy on a tie.
 */
function laterCopy(known: HeldSpaceChatMessage, message: SpaceChatMessage): HeldSpaceChatMessage {
  const later = laterContent(known, message);
  const thread = laterThread(known.thread, message.thread);
  const call = message.call ?? known.call;
  const rootId = message.thread_root_id ?? known.thread_root_id;
  return later.thread === thread && later.call === call && later.thread_root_id === rootId
    ? later
    : { ...later, thread, call, thread_root_id: rootId };
}

/** Of two copies of a thread's state, the one with the higher `version`. */
export function laterThread(
  a: SpaceChatThread | null | undefined,
  b: SpaceChatThread | null | undefined
): SpaceChatThread | null | undefined {
  if (!a || !b) return a ?? b;
  return b.version > a.version ? b : a;
}

function laterContent(known: HeldSpaceChatMessage, message: SpaceChatMessage): HeldSpaceChatMessage {
  const incoming = heldCopy(message);
  if (known.deleted_at || incoming.deleted_at) return known.deleted_at ? known : incoming;
  const knownEditNewer =
    known.edited_at !== null && (!incoming.edited_at || Date.parse(known.edited_at) > Date.parse(incoming.edited_at));
  const base = knownEditNewer ? known : incoming;
  const reactionsFrom = reactionVersion(known) > reactionVersion(incoming) ? known : incoming;
  if (base === reactionsFrom) return base;
  return {
    ...base,
    reactions: reactionsFrom.reactions ?? known.reactions,
    reaction_version: reactionsFrom.reaction_version,
    reacted_base: reactionsFrom.reacted_base,
    own_reacted_versions: reactionsFrom.own_reacted_versions,
  };
}

function byIdNewestFirst(a: SpaceChatMessage, b: SpaceChatMessage) {
  const left = dashlessId(a.id);
  const right = dashlessId(b.id);
  return left < right ? 1 : left > right ? -1 : 0;
}

function upsertAll(messages: HeldSpaceChatMessage[], incoming: SpaceChatMessage[]) {
  const byId = new Map(messages.map(message => [dashlessId(message.id), message]));
  for (const message of incoming) {
    const id = dashlessId(message.id);
    const known = byId.get(id);
    byId.set(id, known ? laterCopy(known, message) : heldCopy(message));
  }
  return [...byId.values()].sort(byIdNewestFirst);
}

function settlePending(pending: PendingSpaceChatMessage[], messages: SpaceChatMessage[]) {
  if (pending.length === 0) return pending;
  const nonces = new Set(messages.map(message => message.client_nonce));
  const left = pending.filter(entry => !nonces.has(entry.client_nonce));
  return left.length === pending.length ? pending : left;
}

/**
 * A newest page over what is held, `held` being its newest message. `floor`, when the page does not
 * reach that, or the mark: list messages below it go. Only an unbroken read clears the mark.
 */
function withReadPage(
  read: ReadSpan | undefined,
  held: SpaceChatMessage | undefined,
  messages: readonly SpaceChatMessage[],
  nextBefore: string | null,
  unbroken: boolean
): { span: ReadSpan; floor: string | null } {
  const newest = messages[0] ? dashlessId(messages[0].id) : '';
  const last = messages.at(-1);
  const oldest = last ? dashlessId(last.id) : null;
  const through = read ? (read.mark ?? (held ? dashlessId(held.id) : '')) : '';
  const floor = nextBefore !== null && oldest !== null && oldest > through ? oldest : null;
  const reachesOlder =
    !read || floor !== null || (oldest !== null && read.nextBefore !== null && oldest <= dashlessId(read.nextBefore));
  const reached = floor === null && through > newest ? through : newest;
  return {
    span: { nextBefore: reachesOlder ? nextBefore : read.nextBefore, mark: unbroken ? undefined : reached },
    floor,
  };
}

/** The room's events broke off: the list and each opened thread are marked, unless already. */
export function withStreamBreak(state: SpaceChatState): SpaceChatState {
  const newestId = (messages: readonly SpaceChatMessage[]) => (messages[0] ? dashlessId(messages[0].id) : '');
  const threads: Record<string, ReadSpan> = {};
  for (const [root, thread] of Object.entries(state.threads ?? {})) {
    threads[root] = { ...thread, mark: thread.mark ?? newestId(threadReplies(state, root)) };
  }
  const openCalls: SpaceChatState['openCalls'] = {};
  for (const callId of Object.keys(state.openCalls ?? {})) openCalls[callId] = { mark: '' };
  return {
    ...state,
    breaks: (state.breaks ?? 0) + 1,
    mark: state.mark ?? newestId(heldList(state)),
    threads: state.threads && threads,
    openCalls: state.openCalls && openCalls,
  };
}

/** The held list, newest first, whatever of it was read. */
function heldList(state: SpaceChatState) {
  return state.threaded ? state.messages.filter(message => !isReply(message)) : state.messages;
}

/** A `created` or page behind its delete lands within seconds, so the latest deletes are enough. */
export const REMEMBERED_DELETES = 200;

function withDelete(current: SpaceChatState, messageId: string, deletedAt: string): SpaceChatState {
  const id = dashlessId(messageId);
  if (current.deletes?.[id]) return current;
  const deletes = { ...current.deletes, [id]: deletedAt };
  for (const oldest of Object.keys(deletes).slice(0, -REMEMBERED_DELETES)) delete deletes[oldest];
  return { ...current, deletes };
}

/** Incoming copies, those known to be deleted redacted: a copy can come after its delete. */
function currentCopies(current: SpaceChatState, messages: SpaceChatMessage[]): SpaceChatMessage[] {
  return messages.map(message => {
    const deletedAt = current.deletes?.[dashlessId(message.id)];
    return deletedAt && !message.deleted_at ? redacted(message, deletedAt) : message;
  });
}

/** Whether a message is drawn under another, rather than in the room's list. */
export function isReply(message: Pick<SpaceChatMessage, 'thread_root_id' | 'reply_to_message_id'>) {
  return Boolean(message.thread_root_id === undefined ? message.reply_to_message_id : message.thread_root_id);
}

/** geo-chat leaves `thread_root_id` out on roots; from a read that threads, absent means a root. */
function threadedCopies(messages: SpaceChatMessage[]): SpaceChatMessage[] {
  return messages.map(message =>
    message.thread_root_id === undefined ? { ...message, thread_root_id: null } : message
  );
}

/**
 * A reply's thread (dashless): as geo-chat names it, or found through held messages for one from a
 * replica without threads. `null` for a root, and for a reply whose target is not held.
 */
function threadIdOf(message: SpaceChatMessage, byId: ReadonlyMap<string, SpaceChatMessage>): string | null {
  if (message.thread_root_id) return dashlessId(message.thread_root_id);
  let target = message.reply_to_message_id;
  for (let hops = 0; target && hops < 100; hops += 1) {
    const held = byId.get(dashlessId(target));
    if (!held) return null;
    if (held.thread_root_id) return dashlessId(held.thread_root_id);
    if (!held.reply_to_message_id) return dashlessId(held.id);
    target = held.reply_to_message_id;
  }
  return null;
}

function indexById(messages: readonly SpaceChatMessage[]) {
  return new Map(messages.map(message => [dashlessId(message.id), message]));
}

/** The room's list, newest first: roots only once geo-chat threads, and none older than was read. */
export function listedMessages(state: SpaceChatState | undefined): HeldSpaceChatMessage[] {
  if (!state || state.partial) return [];
  if (!state.threaded) return state.messages;
  const oldest = state.nextBefore ? dashlessId(state.nextBefore) : null;
  return state.messages.filter(message => !isReply(message) && (oldest === null || dashlessId(message.id) >= oldest));
}

/** A thread's held replies, newest first, and none older than was read. */
export function threadReplies(state: SpaceChatState | undefined, rootId: string | null): HeldSpaceChatMessage[] {
  if (!state || !rootId) return [];
  const root = dashlessId(rootId);
  const byId = indexById(state.messages);
  const nextBefore = state.threads?.[root]?.nextBefore;
  const oldest = nextBefore ? dashlessId(nextBefore) : '';
  return state.messages.filter(
    message => isReply(message) && dashlessId(message.id) >= oldest && threadIdOf(message, byId) === root
  );
}

export function threadOf(state: SpaceChatState, message: SpaceChatMessage): SpaceChatThread | null {
  return laterThread(message.thread, state.threadTotals?.[dashlessId(message.id)]) ?? null;
}

/** Held root and opened-thread messages; the replies of threads nobody opened are not kept. */
function keptInThreads(current: SpaceChatState, messages: SpaceChatMessage[]) {
  const byId = indexById([...current.messages, ...messages]);
  return messages.filter(message => {
    if (!isReply(message)) return true;
    const thread = threadIdOf(message, byId);
    return thread !== null && current.threads?.[thread] !== undefined;
  });
}

function withCallRoots(current: SpaceChatState, messages: readonly SpaceChatMessage[]): SpaceChatState {
  const found = messages.filter(
    message => message.call && current.callRoots?.[dashlessId(message.call.call_id)] === undefined
  );
  if (found.length === 0) return current;
  const callRoots = { ...current.callRoots };
  for (const message of found) callRoots[dashlessId(message.call!.call_id)] = dashlessId(message.id);
  return withOpenCallThreads({ ...current, callRoots });
}

/** Threads of the calls in `openCalls` whose root is now known, opened with nothing older to read. */
function withOpenCallThreads(current: SpaceChatState): SpaceChatState {
  let threads = current.threads;
  for (const [callId, call] of Object.entries(current.openCalls ?? {})) {
    const root = current.callRoots?.[callId];
    if (root && threads?.[root] === undefined) threads = { ...threads, [root]: { nextBefore: null, mark: call.mark } };
  }
  return threads === current.threads ? current : { ...current, threads };
}

/** The root of the thread a page or a call's chat is for, once known. */
export function callRootId(state: SpaceChatState | undefined, callId: string): string | null {
  return state?.callRoots?.[dashlessId(callId)] ?? null;
}

/** Replies in a call's thread: 0 once a read found none, `null` while nothing read has it. */
export function callThreadReplyCount(state: SpaceChatState | undefined, callId: string): number | null {
  if (!state) return null;
  const root = callRootId(state, callId);
  if (!root) return state.openCalls?.[dashlessId(callId)] ? 0 : null;
  const message = state.messages.find(held => dashlessId(held.id) === root);
  if (!message) return state.threadTotals?.[root]?.reply_count ?? null;
  return threadOf(state, message)?.reply_count ?? 0;
}

/** The viewer's own post in a call: it may name the call's thread before any event does. */
export function withCallReply(current: SpaceChatState, callId: string, message: SpaceChatMessage): SpaceChatState {
  const id = dashlessId(callId);
  const root = message.thread_root_id ? dashlessId(message.thread_root_id) : null;
  const known = root
    ? withOpenCallThreads({
        ...current,
        callRoots: { ...current.callRoots, [id]: root },
        openCalls: { ...current.openCalls, [id]: current.openCalls?.[id] ?? { mark: '' } },
      })
    : current;
  return withChatMessage(known, message);
}

/**
 * The newest page laid over the cached list. A page not reaching what is held starts the list over;
 * a flat page over a threaded list, from a replica without threads, leaves it threaded.
 */
export function withChatPage(
  current: SpaceChatState | undefined,
  page: SpaceChatPage,
  unbroken = true
): SpaceChatState {
  const nextBefore = page.next_before?.before_message_id ?? null;
  const base: SpaceChatState = current ?? UNREAD_CHAT_STATE;
  const threaded = page.threads === true || base.threaded === true;
  const held: SpaceChatState = { ...base, threaded: threaded || undefined };
  const read = page.threads === true ? threadedCopies(page.messages) : page.messages;
  const incoming = threaded ? keptInThreads(held, read) : read;
  // Replies that came before the list was known to thread are kept as any other event's are.
  const known = threaded ? keptInThreads(held, held.messages) : held.messages;
  const { span, floor } = withReadPage(
    base.partial ? undefined : { nextBefore: base.nextBefore, mark: base.mark },
    heldList({ ...held, messages: known })[0],
    page.messages,
    nextBefore,
    unbroken
  );
  const inThreads = floor !== null && threaded ? new Set(threadMessages(held)) : null;
  const kept = known.filter(
    message => floor === null || dashlessId(message.id) >= floor || inThreads?.has(message) === true
  );
  const messages = upsertAll(kept, currentCopies(held, incoming));
  return withCallRoots(
    {
      ...held,
      partial: undefined,
      messages,
      ...span,
      pending: settlePending(held.pending, messages),
    },
    incoming
  );
}

/** Opened threads' roots and replies. */
function threadMessages(state: SpaceChatState) {
  const byId = indexById(state.messages);
  return state.messages.filter(message => {
    const thread = isReply(message) ? threadIdOf(message, byId) : dashlessId(message.id);
    return thread !== null && state.threads?.[thread] !== undefined;
  });
}

export function withOlderChatPage(current: SpaceChatState, page: SpaceChatPage): SpaceChatState {
  const read = page.threads === true ? threadedCopies(page.messages) : page.messages;
  const incoming = current.threaded ? keptInThreads(current, read) : read;
  return withCallRoots(
    {
      ...current,
      messages: upsertAll(current.messages, currentCopies(current, incoming)),
      nextBefore: page.next_before?.before_message_id ?? null,
    },
    incoming
  );
}

/** A thread's newest page, or an older one, laid into its room. Only a geo-chat with threads answers one. */
export function withThreadPage(
  current: SpaceChatState | undefined,
  page: SpaceChatThreadPage,
  {
    older = false,
    callId = null,
    unbroken = true,
  }: { older?: boolean; callId?: string | null; unbroken?: boolean } = {}
): SpaceChatState {
  const base: SpaceChatState = current ?? UNREAD_CHAT_STATE;
  const state: SpaceChatState = { ...base, threaded: true };
  if (!page.root) {
    if (!callId) return state;
    const id = dashlessId(callId);
    const root = state.callRoots?.[id];
    const missedFirst = root !== undefined && !state.threads?.[root];
    const call = unbroken && !missedFirst ? {} : { mark: '' };
    const opened: SpaceChatState = { ...state, openCalls: { ...state.openCalls, [id]: call } };
    if (!missedFirst) return opened;
    // Its first message arrived while this empty page was on its way: that reply was not kept.
    return withOpenCallThreads({ ...opened, unplacedReplies: (state.unplacedReplies ?? 0) + 1 });
  }
  const rootId = dashlessId(page.root.id);
  const nextBefore = page.next_before?.before_message_id ?? null;
  const opened = state.threads?.[rootId];
  const held = opened ? threadReplies(state, rootId) : [];
  // An event for a reply newer than this first read came while it loaded, and was not kept.
  const missed = !opened && (state.threadTotals?.[rootId]?.version ?? 0) > (page.root.thread?.version ?? 0);
  // Another read started over past this page: what lies between is not held.
  const stale =
    opened?.nextBefore && page.messages[0] && dashlessId(page.messages[0].id) < dashlessId(opened.nextBefore);
  const { span, floor } =
    older && opened
      ? { span: { ...opened, nextBefore }, floor: null }
      : opened && stale
        ? { span: opened, floor: null }
        : withReadPage(opened, held[0], page.messages, nextBefore, unbroken && !missed);
  const dropped = new Set(floor === null ? [] : held.filter(message => dashlessId(message.id) < floor));
  const kept = state.messages.filter(message => !dropped.has(message));
  const messages = upsertAll(kept, currentCopies(state, threadedCopies([page.root, ...page.messages])));
  return withCallRoots(
    {
      ...state,
      messages,
      threads: { ...state.threads, [rootId]: span },
      pending: settlePending(state.pending, messages),
      unplacedReplies: missed ? (state.unplacedReplies ?? 0) + 1 : state.unplacedReplies,
    },
    [page.root]
  );
}

/**
 * A write's own response, or `message.created`: added if new, else the later copy kept. A reply is
 * added only to an opened thread, or to a flat list.
 */
export function withChatMessage(state: SpaceChatState, message: SpaceChatMessage): SpaceChatState {
  const current = message.deleted_at ? withDelete(state, message.id, message.deleted_at) : state;
  // `message.created` and a POST answer carry `reactions: []`; an existing copy keeps its own.
  const known = current.messages.find(item => sameMessageId(item.id, message.id));
  const incoming = known && message.reactions?.length === 0 ? { ...message, reactions: known.reactions } : message;
  const pending = settlePending(current.pending, [message]);
  const threaded = current.threaded === true;
  if (threaded && !known && keptInThreads(current, [incoming]).length === 0) {
    const unplaced = !message.thread_root_id ? (current.unplacedReplies ?? 0) + 1 : current.unplacedReplies;
    return pending === current.pending && unplaced === current.unplacedReplies
      ? current
      : { ...current, pending, unplacedReplies: unplaced };
  }
  const messages = upsertAll(current.messages, currentCopies(current, [incoming]));
  return withCallRoots({ ...current, messages, pending }, [incoming]);
}

/** A thread's state from an event or page, kept when its `version` is above the one held. */
export function withThreadState(current: SpaceChatState, thread: SpaceChatThread): SpaceChatState {
  const id = dashlessId(thread.root_message_id);
  const held = current.threadTotals?.[id];
  const callId = thread.call_id ? dashlessId(thread.call_id) : null;
  const callRoots =
    callId && current.callRoots?.[callId] === undefined ? { ...current.callRoots, [callId]: id } : current.callRoots;
  if (held && held.version >= thread.version) {
    return callRoots === current.callRoots ? current : withOpenCallThreads({ ...current, callRoots });
  }
  return withOpenCallThreads({
    ...current,
    callRoots,
    threadTotals: { ...current.threadTotals, [id]: thread },
  });
}

export function withPendingMessage(current: SpaceChatState, pending: PendingSpaceChatMessage): SpaceChatState {
  return { ...current, pending: [...current.pending, pending] };
}

export function withoutPendingMessage(current: SpaceChatState, clientNonce: string): SpaceChatState {
  return { ...current, pending: current.pending.filter(entry => entry.client_nonce !== clientNonce) };
}

function patchMessage(
  current: SpaceChatState,
  messageId: string,
  change: (message: HeldSpaceChatMessage) => HeldSpaceChatMessage
): SpaceChatState {
  let changed = false;
  const messages = current.messages.map(message => {
    if (!sameMessageId(message.id, messageId)) return message;
    const next = change(message);
    if (next !== message) changed = true;
    return next;
  });
  return changed ? { ...current, messages } : current;
}

/** A room event, as `message.edited`, `message.deleted` and `message.reaction_changed` carry it. */
export type SpaceChatRoomEvent =
  | { type: 'created'; message: SpaceChatMessage; thread?: SpaceChatThread | null }
  | { type: 'edited'; messageId: string; body: string; editedAt: string }
  | { type: 'deleted'; messageId: string; deletedAt: string; thread?: SpaceChatThread | null }
  | ({ type: 'reaction'; messageId: string; userId: string } & ReactionChange);

/** A reaction count as a versioned payload lists it; `reacted` only in the viewer's own response. */
export type ReactionCount = { value: string; count: number; reacted?: boolean };

/** A reaction change by one person: an event, or the viewer's own response. */
export type ReactionChange = {
  value: string;
  added: boolean;
  /** The message's `reaction_version` after the change. */
  reactionVersion: number;
  /** Every emoji with a count after the change, in first-used order. */
  reactions: ReactionCount[];
};

function ownReactedVersion(message: HeldSpaceChatMessage, value: string) {
  return message.own_reacted_versions?.[value] ?? message.reacted_base ?? 0;
}

/**
 * Counts apply only above the held version, since events arrive out of order. `reacted` changes
 * only on the viewer's own change, above the version that last set that emoji's flag.
 */
function withReactionChange(message: HeldSpaceChatMessage, change: ReactionChange, own: boolean): HeldSpaceChatMessage {
  if (message.deleted_at) return message;
  const version = change.reactionVersion;
  const newer = version > reactionVersion(message);
  let reactions = message.reactions ?? [];
  if (newer) {
    const held = new Map(reactions.map(reaction => [reaction.value, reaction.reacted]));
    reactions = change.reactions
      .filter(reaction => reaction.count > 0)
      .map(reaction => ({ value: reaction.value, count: reaction.count, reacted: held.get(reaction.value) ?? false }));
  }

  // The viewer's `reacted`: from their own change, and from every emoji their response lists.
  const reactedUpdates = new Map<string, boolean>();
  if (own) {
    for (const reaction of change.reactions) {
      if (reaction.reacted !== undefined) reactedUpdates.set(reaction.value, reaction.reacted);
    }
    reactedUpdates.set(change.value, change.added);
  }
  let ownVersions = message.own_reacted_versions;
  for (const [value, reacted] of reactedUpdates) {
    if (version <= ownReactedVersion(message, value)) continue;
    reactions = reactions.map(reaction => (reaction.value === value ? { ...reaction, reacted } : reaction));
    ownVersions = { ...ownVersions, [value]: version };
  }

  if (!newer && ownVersions === message.own_reacted_versions) return message;
  return {
    ...message,
    reactions,
    reaction_version: newer ? version : message.reaction_version,
    own_reacted_versions: ownVersions,
  };
}

/** `viewer` decides `reacted` on the viewer's own reaction events; every other field is shared. */
export function withRoomEvent(
  current: SpaceChatState,
  event: SpaceChatRoomEvent,
  viewer: ChatViewer | null
): SpaceChatState {
  switch (event.type) {
    case 'created': {
      const state = event.thread ? withThreadState(current, event.thread) : current;
      // It can come after later changes, so for a held message it only settles the optimistic copy.
      const held = state.messages.some(message => sameMessageId(message.id, event.message.id));
      if (!held) return withChatMessage(state, event.message);
      const pending = settlePending(state.pending, [event.message]);
      return pending === state.pending ? state : { ...state, pending };
    }
    case 'edited':
      return patchMessage(current, event.messageId, message =>
        message.deleted_at || (message.edited_at !== null && Date.parse(message.edited_at) > Date.parse(event.editedAt))
          ? message
          : { ...message, body: event.body, edited_at: event.editedAt }
      );
    case 'deleted': {
      const state = event.thread ? withThreadState(current, event.thread) : current;
      return patchMessage(withDelete(state, event.messageId, event.deletedAt), event.messageId, message =>
        redacted(message, event.deletedAt)
      );
    }
    case 'reaction': {
      const own = isViewerId(viewer, event.userId);
      return patchMessage(current, event.messageId, message => withReactionChange(message, event, own));
    }
  }
}

export function redacted(message: SpaceChatMessage, deletedAt: string): SpaceChatMessage {
  return { ...message, body: '', attachment_ids: [], reactions: [], deleted_at: message.deleted_at ?? deletedAt };
}

function withReactionCount(
  reactions: SpaceChatReaction[],
  change: { value: string; count: number; reacted?: boolean }
): SpaceChatReaction[] {
  const index = reactions.findIndex(reaction => reaction.value === change.value);
  if (change.count <= 0) return index === -1 ? reactions : reactions.filter((_, at) => at !== index);
  if (index === -1)
    return [...reactions, { value: change.value, count: change.count, reacted: change.reacted ?? false }];
  return reactions.map((reaction, at) =>
    at === index ? { ...reaction, count: change.count, reacted: change.reacted ?? reaction.reacted } : reaction
  );
}

/** The viewer's own reaction tap, shown until its response settles it. */
export function withPendingReaction(current: SpaceChatState, pending: PendingSpaceChatReaction): SpaceChatState {
  return { ...current, pendingReactions: [...(current.pendingReactions ?? []), pending] };
}

export function withoutPendingReaction(current: SpaceChatState, id: string): SpaceChatState {
  const pendingReactions = current.pendingReactions?.filter(entry => entry.id !== id);
  return pendingReactions?.length === current.pendingReactions?.length ? current : { ...current, pendingReactions };
}

/** The server's answer to the viewer's own reaction: applied like their own event, then the tap settles. */
export function withOwnReactionResult(
  current: SpaceChatState,
  pending: PendingSpaceChatReaction,
  change: ReactionChange
): SpaceChatState {
  const applied = patchMessage(current, pending.messageId, message => withReactionChange(message, change, true));
  return withoutPendingReaction(applied, pending.id);
}

/**
 * A message's reactions as shown: the held counts with the viewer's unsettled taps on top, the
 * latest tap per emoji winning. A tap already matching the held `reacted` changes nothing.
 */
export function shownReactions(
  message: SpaceChatMessage,
  pendingReactions: PendingSpaceChatReaction[] | undefined
): SpaceChatReaction[] {
  const reactions = message.reactions ?? [];
  if (!pendingReactions?.length || message.deleted_at) return reactions;
  const latest = new Map<string, boolean>();
  for (const entry of pendingReactions) {
    if (sameMessageId(entry.messageId, message.id)) latest.set(entry.value, entry.added);
  }
  let shown = reactions;
  for (const [value, added] of latest) {
    const known = shown.find(reaction => reaction.value === value);
    if ((known?.reacted ?? false) === added) continue;
    shown = withReactionCount(shown, { value, count: (known?.count ?? 0) + (added ? 1 : -1), reacted: added });
  }
  return shown;
}

/** The geo-chat EVENT envelope's `payload` for a room event; `null` when unreadable or unknown. */
export function parseSpaceChatRoomEvent(payload: unknown): SpaceChatRoomEvent | null {
  if (!isRecord(payload) || typeof payload.event_type !== 'string' || !isRecord(payload.payload)) return null;
  const body = payload.payload;
  switch (payload.event_type) {
    case 'message.created': {
      const message = body.message;
      if (!isRecord(message) || typeof message.id !== 'string' || typeof message.created_at !== 'string') return null;
      if (typeof message.author_id !== 'string' || typeof message.body !== 'string') return null;
      return {
        type: 'created',
        message: message as unknown as SpaceChatMessage,
        ...threadField(body.thread),
      };
    }
    case 'message.edited':
      if (typeof body.message_id !== 'string' || typeof body.body !== 'string') return null;
      if (typeof body.edited_at !== 'string') return null;
      return { type: 'edited', messageId: body.message_id, body: body.body, editedAt: body.edited_at };
    case 'message.deleted':
      if (typeof body.message_id !== 'string' || typeof body.deleted_at !== 'string') return null;
      return {
        type: 'deleted',
        messageId: body.message_id,
        deletedAt: body.deleted_at,
        ...threadField(body.thread),
      };
    case 'message.reaction_changed': {
      if (typeof body.message_id !== 'string' || typeof body.user_id !== 'string') return null;
      if (typeof body.value !== 'string' || typeof body.added !== 'boolean') return null;
      const reactions = parseReactionCounts(body.reactions);
      if (!reactions || typeof body.reaction_version !== 'number') return null;
      return {
        type: 'reaction',
        messageId: body.message_id,
        userId: body.user_id,
        value: body.value,
        added: body.added,
        reactionVersion: body.reaction_version,
        reactions,
      };
    }
    default:
      return null;
  }
}

function threadField(value: unknown) {
  const thread = parseThread(value);
  return thread ? { thread } : {};
}

/** An event's thread state; `null` when absent (a root's event, an older replica) or unreadable. */
export function parseThread(value: unknown): SpaceChatThread | null {
  if (!isRecord(value) || typeof value.root_message_id !== 'string' || typeof value.version !== 'number') return null;
  if (typeof value.reply_count !== 'number' || !Array.isArray(value.recent_replier_ids)) return null;
  return {
    root_message_id: value.root_message_id,
    call_id: typeof value.call_id === 'string' ? value.call_id : null,
    reply_count: value.reply_count,
    last_reply_at: typeof value.last_reply_at === 'string' ? value.last_reply_at : null,
    recent_replier_ids: value.recent_replier_ids.filter((id): id is string => typeof id === 'string'),
    version: value.version,
  };
}

/** A full reaction list; `null` when absent or unreadable. */
export function parseReactionCounts(value: unknown): ReactionCount[] | null {
  if (!Array.isArray(value)) return null;
  const counts: ReactionCount[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.value !== 'string' || typeof entry.count !== 'number') return null;
    counts.push({
      value: entry.value,
      count: entry.count,
      ...(typeof entry.reacted === 'boolean' ? { reacted: entry.reacted } : {}),
    });
  }
  return counts;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
