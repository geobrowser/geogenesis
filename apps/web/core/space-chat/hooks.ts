'use client';

import { type QueryClient, type QueryKey, useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { GeoChatRequestError, dashlessId, isDebateProfileLookupMissing as isRouteMissing } from '~/core/debates/api';
import { useDebateVisibility } from '~/core/debates/debate-attention';
import { isSpaceChatRoomLive, useSpaceChatRoomScope } from '~/core/debates/debate-gateway';
import { useGeoChatAuth } from '~/core/debates/hooks';
import { useCurrentGeoChatUserId } from '~/core/debates/use-current-geo-chat-user-id';
import { useGeoChatAccountStatus, useGeoChatViewer } from '~/core/debates/use-geo-chat-account-status';
import { normId } from '~/core/utils/norm-id';

import {
  type SpaceChatAuth,
  type SpaceChatMessage,
  type SpaceChatRoom,
  type SpaceChatThreadTarget,
  deleteSpaceChatMessage,
  editSpaceChatMessage,
  getSpaceChatMessages,
  getSpaceChatThread,
  listSpaceChatRooms,
  postCallChatMessage,
  postSpaceChatMessage,
  setSpaceChatReaction,
} from './api';
import { isChatBlockedError } from './errors';
import {
  type SpaceChatRoomsData,
  type SpaceChatState,
  UNREAD_CHAT_STATE,
  callRootId,
  callThreadReplyCount,
  parseReactionCounts,
  spaceChatQueryKeys,
  withCallReply,
  withChatMessage,
  withChatPage,
  withOlderChatPage,
  withOwnReactionResult,
  withPendingMessage,
  withPendingReaction,
  withThreadPage,
  withoutPendingMessage,
  withoutPendingReaction,
} from './state';
import type { ChatViewer } from './viewer';

const FIRST_PAGE_LIMIT = 50;
/** A call chat's read a geo-chat without threads can't answer is tried again this often. */
const MISSING_ROUTE_RETRY_MS = 30_000;
/** A poll asks only for messages after the mark, which each poll moves. */
const POLL_PAGE_LIMIT = 20;
/** Polls see new messages only; edits, deletes and reactions come with a full first-page read this often. */
const POLL_FULL_READ_MS = 30_000;
/** Signed out, or signed in while the gateway is down: the same cadence as lobby guest chat. */
const POLL_VISIBLE_MS = 5_000;
/** Signed in with the gateway up, events keep it current; a remount within this reads the cache. */
const SIGNED_IN_STALE_MS = 30_000;
/** Signed out, the channel list re-reads this often while visible (GEO-3818). */
const ROOM_LIST_POLL_MS = 60_000;

/**
 * The account chat reads and writes as. `null` signed out, and while geo-chat is still setting the
 * account up (`settingUp`): those viewers read the public way until it accepts the session.
 */
export function useSpaceChatAuth(): { ready: boolean; auth: SpaceChatAuth | null; settingUp: boolean } {
  const { ready, authenticated, accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const signedIn = ready && authenticated && accountKey !== null;
  const status = useGeoChatAccountStatus(signedIn ? accountKey : null);
  const settingUp = signedIn && status.kind === 'refused' && status.reason === 'setting_up';
  const auth = React.useMemo(
    () => (signedIn && !settingUp && accountKey ? { getPrivyIdentityToken, accountKey } : null),
    [accountKey, getPrivyIdentityToken, settingUp, signedIn]
  );
  return { ready, auth, settingUp };
}

/**
 * The space's chat rooms. `supported: false` for a space with no chat (geo-chat's 404 for a space
 * that is not a public DAO space), so the tab hides.
 */
export function useSpaceChatRooms(spaceId: string, enabled: boolean, { pollSignedOut = false } = {}) {
  const { ready, auth } = useSpaceChatAuth();
  // One list per viewer, archived channels included; the channel view filters them out.
  const includeArchived = true;
  const query = useQuery({
    queryKey: spaceChatQueryKeys.rooms(spaceId, auth?.accountKey ?? null, includeArchived),
    queryFn: async ({ signal }): Promise<SpaceChatRoomsData> => {
      try {
        const list = await listSpaceChatRooms(spaceId, auth, signal, includeArchived);
        return {
          supported: true,
          rooms: list.rooms,
          channelsEnabled: list.channels_enabled === true,
          canManageChannels: list.can_manage_channels === true,
        };
      } catch (error) {
        if (error instanceof GeoChatRequestError && error.status === 404) {
          return { supported: false, rooms: [], channelsEnabled: false, canManageChannels: false };
        }
        throw error;
      }
    },
    enabled: enabled && ready,
    staleTime: 60_000,
    // Signed out there is no space scope for `space.channels_changed`, so the channel list polls.
    refetchInterval: pollSignedOut && ready && auth === null ? ROOM_LIST_POLL_MS : false,
    refetchIntervalInBackground: false,
    retry: false,
    // Rights change outside this tab (joining, removal), so a focus past the stale time re-reads.
    refetchOnWindowFocus: true,
  });
  const memberRoom = query.data?.rooms.find(room => room.kind === 'member' && !room.archived) ?? null;
  return { ...query, memberRoom };
}

/** Where a message goes: the room's list, a thread, or a call's chat. */
export type SpaceChatSendTarget =
  { kind: 'room' } | { kind: 'thread'; rootId: string } | { kind: 'call'; callId: string };

export type SpaceChatThreadView = {
  /** Dashless; `null` until read, and for a call nobody has chatted in. */
  rootId: string | null;
  roomId: string | null;
  /**
   * `unsupported`: a geo-chat without threads. `gone`: no such message or call. Neither replaces a
   * thread already shown.
   */
  status: 'loading' | 'error' | 'unsupported' | 'gone' | 'ready';
  refetch: () => void;
  loadOlder?: () => void;
  loadingOlder: boolean;
};

export type SpaceChatRoomView = {
  state: SpaceChatState | undefined;
  status: 'loading' | 'error' | 'ready';
  refetch: () => void;
  /** Loads the next older page; absent at the start of the room. */
  loadOlder?: () => void;
  loadingOlder: boolean;
  /** Rejects with geo-chat's error; a refused post is not stored, so the same draft can be resent. */
  send: (body: string, replyTo: string | null, target?: SpaceChatSendTarget) => Promise<void>;
  /** The thread asked for; `null` without one. */
  thread: SpaceChatThreadView | null;
  edit: (id: string, body: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  react: (id: string, value: string, added: boolean) => Promise<void>;
};

/** Where a room's state is held for this viewer. */
function roomQueryKey(auth: SpaceChatAuth | null, roomId: string | null): QueryKey | null {
  if (roomId === null) return null;
  return auth ? spaceChatQueryKeys.account(auth.accountKey, roomId) : spaceChatQueryKeys.public(roomId);
}

/** Replies in a call's chat thread, from the room state a mounted chat keeps; it reads nothing itself. */
export function useCallChatReplyCount(roomId: string | null, callId: string): number | null {
  const { auth } = useSpaceChatAuth();
  const queryClient = useQueryClient();
  const queryKey = roomQueryKey(auth, roomId);
  const subscribe = React.useCallback(
    (onChange: () => void) => queryClient.getQueryCache().subscribe(onChange),
    [queryClient]
  );
  return React.useSyncExternalStore(
    subscribe,
    () => (queryKey ? callThreadReplyCount(queryClient.getQueryData<SpaceChatState>(queryKey), callId) : null),
    () => null
  );
}

/**
 * Replies in a call's chat: from a mounted chat's room state while it holds them, else one read of
 * the call's chat root, so the count shows before the chat is opened. `null` until known.
 */
export function useCallChatReplyTotal(roomId: string | null, callId: string): number | null {
  const mounted = useCallChatReplyCount(roomId, callId);
  const { ready, auth } = useSpaceChatAuth();
  const roomKey = roomQueryKey(auth, roomId);
  const read = useQuery({
    queryKey: [...(roomKey ?? ['space-chat-none']), 'call-reply-count', dashlessId(callId)],
    queryFn: async ({ signal }) => {
      try {
        const page = await getSpaceChatThread({ kind: 'call', callId }, { auth, limit: 1, signal });
        return page.root?.thread?.reply_count ?? 0;
      } catch (error) {
        // No chat yet for the call.
        if (error instanceof GeoChatRequestError && error.status === 404) return 0;
        throw error;
      }
    },
    enabled: ready && roomKey !== null && mounted === null,
    staleTime: 60_000,
    retry: false,
  });
  return mounted ?? read.data ?? null;
}

/**
 * One room's messages (GEO-3422). Signed in, the gateway's room events patch the cache; signed
 * out, or while the room is not confirmed on a ready gateway, it polls while the page is visible.
 */
export function useSpaceChatRoom(
  room: Pick<SpaceChatRoom, 'id' | 'space_id' | 'kind'> | null,
  enabled = true,
  {
    onSent,
    thread: threadTarget = null,
    listWanted = true,
  }: {
    onSent?: () => void;
    thread?: SpaceChatThreadTarget | null;
    /** A call's chat shows its thread only, and reads the list just to stand in for a missing one. */
    listWanted?: boolean;
  } = {}
): SpaceChatRoomView {
  const { ready, auth } = useSpaceChatAuth();
  const queryClient = useQueryClient();
  // A hidden tab lets the signed-out connection go after the same grace presence has.
  const visible = useDebateVisibility();
  const roomId = room?.id ?? null;
  const queryKey = React.useMemo(() => roomQueryKey(auth, roomId) ?? ['space-chat-none'], [auth, roomId]);
  // Live only once this room is confirmed: a refused or pending room polls like a dropped socket.
  const live = useSpaceChatRoomScope(
    room,
    // Signed out, every room but #editors may be readable; the room list only offers those that are.
    enabled && ready && (auth !== null || (visible && room !== null && room.kind !== 'editor')),
    auth !== null
  );
  // Of this key alone: another room or thread starts with a full read.
  const lastFullRead = React.useRef({ queryKey, at: 0 });
  const threadQuery = useThreadQuery(roomId, queryKey, threadTarget, { enabled: enabled && ready, auth, live });
  const readsList = listWanted || threadStatus(threadQuery) === 'unsupported';

  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      seedRoom(queryClient, queryKey);
      const current = queryClient.getQueryData<SpaceChatState>(queryKey);
      const unbroken = unbrokenRead(queryClient, queryKey, roomId!, auth !== null);
      const mark = current?.partial ? undefined : current?.mark;
      // Live events cover changes while the gateway is up, so its reconciles always read in full.
      const poll = !live && Boolean(mark) && isRecentRead(lastFullRead.current, queryKey);
      const page = await getSpaceChatMessages(roomId!, {
        auth,
        ...(poll ? { after: mark, limit: POLL_PAGE_LIMIT } : { limit: FIRST_PAGE_LIMIT }),
        signal,
      });
      if (!poll) lastFullRead.current = { queryKey, at: Date.now() };
      // Read once the response is in, so an event that landed meanwhile is kept.
      return withChatPage(queryClient.getQueryData<SpaceChatState>(queryKey), page, unbroken());
    },
    enabled: enabled && ready && roomId !== null && readsList,
    // A thread's read leaves the list unread however fresh the state is.
    staleTime: current => (live && !current.state.data?.partial ? SIGNED_IN_STALE_MS : 0),
    // Still partial after a read, the read failed.
    refetchInterval: current => (live && !current.state.data?.partial ? false : POLL_VISIBLE_MS),
    refetchIntervalInBackground: false,
    // Covers a tab hidden long enough for the socket to drop.
    refetchOnWindowFocus: true,
    retry: false,
  });

  const update = React.useCallback(
    (change: (state: SpaceChatState) => SpaceChatState) =>
      queryClient.setQueryData<SpaceChatState>(queryKey, current => (current ? change(current) : current)),
    [queryClient, queryKey]
  );
  const applyWrite = React.useCallback(
    (message: SpaceChatMessage) => update(state => withChatMessage(state, message)),
    [update]
  );

  // Refused as blocked: the room list says so too, and the composer follows it.
  const accountKey = auth?.accountKey ?? null;
  const spaceId = room?.space_id ?? null;
  const onRefused = React.useCallback(
    (error: unknown) => {
      if (!spaceId || !isChatBlockedError(error)) return;
      void queryClient.invalidateQueries({ queryKey: spaceChatQueryKeys.roomsRoot(spaceId, accountKey) });
    },
    [accountKey, queryClient, spaceId]
  );

  // A resend of a failed send reuses its nonce, whatever was sent in between: if the first post was
  // stored after all, geo-chat returns it instead of posting twice, and charges no quota.
  const failedSends = React.useRef(new Map<string, string>());
  const onSentRef = React.useRef(onSent);
  onSentRef.current = onSent;
  const send = React.useCallback(
    async (body: string, replyTo: string | null, target: SpaceChatSendTarget = { kind: 'room' }) => {
      if (!auth || !roomId) throw new GeoChatRequestError('Sign in to chat', 'authentication_required', 401);
      const key = JSON.stringify([normId(roomId), replyTo ? normId(replyTo) : null, target, body]);
      const clientNonce = failedSends.current.get(key) ?? newClientNonce();
      update(state =>
        withPendingMessage(state, {
          client_nonce: clientNonce,
          body,
          reply_to_message_id: replyTo,
          thread_root_id: target.kind === 'thread' ? target.rootId : null,
          call_id: target.kind === 'call' ? target.callId : null,
          created_at: new Date().toISOString(),
        })
      );
      try {
        if (target.kind === 'call') {
          const sent = await postCallChatMessage(
            target.callId,
            { client_nonce: clientNonce, body, reply_to_message_id: replyTo },
            auth
          );
          update(state => withCallReply(state, target.callId, sent));
        } else {
          // A thread's own composer answers its root unless a reply was picked.
          const reply_to_message_id = replyTo ?? (target.kind === 'thread' ? target.rootId : null);
          applyWrite(
            await postSpaceChatMessage(roomId, { client_nonce: clientNonce, body, reply_to_message_id }, auth)
          );
        }
        failedSends.current.delete(key);
        onSentRef.current?.();
      } catch (error) {
        update(state => withoutPendingMessage(state, clientNonce));
        failedSends.current.set(key, clientNonce);
        onRefused(error);
        throw error;
      }
    },
    [applyWrite, auth, onRefused, roomId, update]
  );
  const edit = React.useCallback(
    async (id: string, body: string) => {
      if (!auth) throw new GeoChatRequestError('Sign in to chat', 'authentication_required', 401);
      try {
        applyWrite(await editSpaceChatMessage(id, body, auth));
      } catch (error) {
        onRefused(error);
        throw error;
      }
    },
    [applyWrite, auth, onRefused]
  );
  const remove = React.useCallback(
    async (id: string) => {
      if (!auth) throw new GeoChatRequestError('Sign in to chat', 'authentication_required', 401);
      try {
        applyWrite(await deleteSpaceChatMessage(id, auth));
      } catch (error) {
        onRefused(error);
        throw error;
      }
    },
    [applyWrite, auth, onRefused]
  );
  const react = React.useCallback(
    async (id: string, value: string, added: boolean) => {
      if (!auth) throw new GeoChatRequestError('Sign in to chat', 'authentication_required', 401);
      const pending = { id: newClientNonce(), messageId: id, value, added };
      update(state => withPendingReaction(state, pending));
      try {
        const result = await setSpaceChatReaction(id, value, added, auth);
        const reactions = parseReactionCounts(result.reactions);
        update(state =>
          reactions && typeof result.reaction_version === 'number'
            ? withOwnReactionResult(state, pending, {
                value,
                added,
                reactionVersion: result.reaction_version,
                reactions,
              })
            : withoutPendingReaction(state, pending.id)
        );
      } catch (error) {
        update(state => withoutPendingReaction(state, pending.id));
        onRefused(error);
        throw error;
      }
    },
    [auth, onRefused, update]
  );

  const state = query.data;
  const thread = useThreadView(threadQuery, threadTarget, state, queryKey, auth);
  const nextBefore = state?.nextBefore ?? null;
  const [loadingOlder, setLoadingOlder] = React.useState(false);
  const loadOlder = React.useCallback(() => {
    if (!nextBefore || loadingOlder || !roomId) return;
    setLoadingOlder(true);
    getSpaceChatMessages(roomId, { before: nextBefore, auth, limit: FIRST_PAGE_LIMIT })
      .then(page =>
        // The list may have started over meanwhile: this page is not next to it.
        update(current => (current.nextBefore === nextBefore ? withOlderChatPage(current, page) : current))
      )
      .catch(() => undefined)
      .finally(() => setLoadingOlder(false));
  }, [auth, loadingOlder, nextBefore, roomId, update]);

  const { refetch } = query;
  return {
    state,
    thread,
    status: state && !state.partial ? 'ready' : query.isError ? 'error' : 'loading',
    refetch: React.useCallback(() => void refetch(), [refetch]),
    loadOlder: nextBefore ? loadOlder : undefined,
    loadingOlder,
    send,
    edit,
    remove,
    react,
  };
}

function isRecentRead(read: { queryKey: QueryKey; at: number }, queryKey: QueryKey) {
  return read.queryKey === queryKey && Date.now() - read.at < POLL_FULL_READ_MS;
}

/** Called as a read starts; the result says, as it lands, whether the room's events ran all the while. */
function unbrokenRead(queryClient: QueryClient, roomKey: QueryKey, roomId: string, signedIn: boolean) {
  const breaks = () => queryClient.getQueryData<SpaceChatState>(roomKey)?.breaks ?? 0;
  const live = isSpaceChatRoomLive(roomId, signedIn);
  const before = breaks();
  return () => live && breaks() === before;
}

function seedRoom(queryClient: QueryClient, roomKey: QueryKey) {
  queryClient.setQueryData<SpaceChatState>(roomKey, current => current ?? UNREAD_CHAT_STATE);
}

/** One thread's read. Its messages go into the room's state, where the room's events keep them current. */
function useThreadQuery(
  roomId: string | null,
  roomKey: QueryKey,
  target: SpaceChatThreadTarget | null,
  { enabled, auth, live }: { enabled: boolean; auth: SpaceChatAuth | null; live: boolean }
) {
  const queryClient = useQueryClient();
  const queryKey = React.useMemo(
    () => (target && roomId ? spaceChatQueryKeys.thread(roomKey, target) : ['space-chat-thread-none']),
    [roomId, roomKey, target]
  );
  // Of this key alone: another room or thread starts with a full read.
  const lastFullRead = React.useRef({ queryKey, at: 0 });
  return useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<{ rootId: string | null; roomId: string }> => {
      seedRoom(queryClient, roomKey);
      const held = queryClient.getQueryData<{ rootId: string | null }>(queryKey);
      const before = queryClient.getQueryData<SpaceChatState>(roomKey);
      const root = held?.rootId ?? (target!.kind === 'call' ? callRootId(before, target!.callId) : null);
      const mark = root ? before?.threads?.[root]?.mark : undefined;
      const unbroken = unbrokenRead(queryClient, roomKey, roomId!, auth !== null);
      const poll = !live && Boolean(mark) && isRecentRead(lastFullRead.current, queryKey);
      const page = await getSpaceChatThread(target!, {
        auth,
        ...(poll ? { after: mark, limit: POLL_PAGE_LIMIT } : { limit: FIRST_PAGE_LIMIT }),
        signal,
      });
      if (!poll) lastFullRead.current = { queryKey, at: Date.now() };
      // A message's thread may be in another room (a link under the wrong channel): not this state's.
      if (dashlessId(page.room_id) === dashlessId(roomId!)) {
        const clean = unbroken();
        queryClient.setQueryData<SpaceChatState>(roomKey, current => {
          // A poll's page ends where the span was when it was sent.
          if (poll && current?.threads?.[root!]?.nextBefore !== before?.threads?.[root!]?.nextBefore) return current;
          const callId = target!.kind === 'call' ? target!.callId : null;
          const read = withThreadPage(current, page, { callId, unbroken: clean });
          // The room went live while this was on its way: nothing else reads the thread again.
          const again = !clean && isSpaceChatRoomLive(roomId!, auth !== null);
          return again ? { ...read, unplacedReplies: (read.unplacedReplies ?? 0) + 1 } : read;
        });
      }
      return { rootId: page.root ? dashlessId(page.root.id) : null, roomId: page.room_id };
    },
    enabled: enabled && target !== null && roomId !== null,
    staleTime: live ? SIGNED_IN_STALE_MS : 0,
    refetchInterval: current =>
      current.state.data === undefined && isRouteMissing(current.state.error)
        ? MISSING_ROUTE_RETRY_MS
        : live
          ? false
          : POLL_VISIBLE_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

type ThreadQuery = ReturnType<typeof useThreadQuery>;

/** Only the first read decides: a later 404 is a failed refresh of a thread already shown. */
function threadStatus({ data, error }: ThreadQuery): SpaceChatThreadView['status'] {
  if (data !== undefined) return 'ready';
  if (!error) return 'loading';
  if (isRouteMissing(error)) return 'unsupported';
  return error instanceof GeoChatRequestError && error.status === 404 ? 'gone' : 'error';
}

function useThreadView(
  query: ThreadQuery,
  target: SpaceChatThreadTarget | null,
  room: SpaceChatState | undefined,
  roomKey: QueryKey,
  auth: SpaceChatAuth | null
): SpaceChatThreadView | null {
  const queryClient = useQueryClient();
  const { data, isFetching, refetch } = query;
  const rootId = (target?.kind === 'call' ? callRootId(room, target.callId) : null) ?? data?.rootId ?? null;

  // A read already on its way may predate the reply that was missed.
  const unplaced = room?.unplacedReplies ?? 0;
  const seenUnplaced = React.useRef(unplaced);
  React.useEffect(() => {
    if (seenUnplaced.current === unplaced || isFetching) return;
    seenUnplaced.current = unplaced;
    if (target) void refetch();
  }, [isFetching, refetch, target, unplaced]);

  const nextBefore = rootId ? (room?.threads?.[rootId]?.nextBefore ?? null) : null;
  const [loadingOlder, setLoadingOlder] = React.useState(false);
  const loadOlder = React.useCallback(() => {
    if (!target || !rootId || !nextBefore || loadingOlder) return;
    setLoadingOlder(true);
    getSpaceChatThread(target, { before: nextBefore, auth, limit: FIRST_PAGE_LIMIT })
      .then(page =>
        queryClient.setQueryData<SpaceChatState>(roomKey, current =>
          current?.threads?.[rootId]?.nextBefore === nextBefore
            ? withThreadPage(current, page, { older: true })
            : current
        )
      )
      .catch(() => undefined)
      .finally(() => setLoadingOlder(false));
  }, [auth, loadingOlder, nextBefore, queryClient, rootId, roomKey, target]);

  if (!target) return null;
  return {
    rootId,
    roomId: data?.roomId ?? null,
    status: threadStatus(query),
    refetch: () => void refetch(),
    loadOlder: nextBefore ? loadOlder : undefined,
    loadingOlder,
  };
}

function newClientNonce() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `c-${crypto.randomUUID()}`
    : `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** The signed-in viewer for space chat's "is this me" checks (see `isViewerId`). */
export function useChatViewer(): ChatViewer | null {
  const userId = useCurrentGeoChatUserId();
  // Subscribed: a pending profile gains its person id later, under the same user id.
  const personId = useGeoChatViewer()?.personId ?? null;
  return React.useMemo(() => (userId ? { userId, personId } : null), [personId, userId]);
}
