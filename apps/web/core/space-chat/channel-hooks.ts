'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { GeoChatRequestError, dashlessId } from '~/core/debates/api';
import { refreshUnreadAfterRead } from '~/core/notifications/bell-keys';

import {
  type SpaceChannelSettings,
  type SpaceChatAuth,
  type SpaceChatRoom,
  changeSpaceChannelMembers,
  createSpaceChannel,
  listSpaceChannelMembers,
  markSpaceChatRoomRead,
  markSpaceChatThreadRead,
  updateSpaceChannel,
} from './api';
import { useSpaceChatAuth } from './hooks';
import { showChatRoom } from './shown-room';
import { type SpaceChatRoomsData, sameMessageId, spaceChatQueryKeys, withChannelUpdate } from './state';

function signInError() {
  return new GeoChatRequestError('Sign in to chat', 'authentication_required', 401);
}

/** A write's response carries no viewer fields; the editor who created a channel can post and moderate it. */
const CREATOR_VIEW = {
  can_post: true,
  can_reply: true,
  can_moderate: true,
  unread_count: 0,
} satisfies Partial<SpaceChatRoom>;

/** A written room laid into a cached list: merged over its row, added, or dropped once archived. */
export function withWrittenRoom(
  current: SpaceChatRoomsData,
  room: SpaceChatRoom,
  listsArchived: boolean
): SpaceChatRoomsData {
  const held = current.rooms.some(row => sameMessageId(row.id, room.id));
  const next = held
    ? withChannelUpdate(current, room)
    : { ...current, rooms: [...current.rooms, { ...CREATOR_VIEW, ...room }] };
  if (listsArchived) return next;
  return { ...next, rooms: next.rooms.filter(row => !(sameMessageId(row.id, room.id) && row.archived)) };
}

/** Editors' channel writes (GEO-3818). Each rejects with geo-chat's error. */
export function useSpaceChannelWrites(spaceId: string) {
  const { auth } = useSpaceChatAuth();
  const queryClient = useQueryClient();

  const applyRoom = React.useCallback(
    (room: SpaceChatRoom) => {
      const root = spaceChatQueryKeys.roomsRoot(spaceId, auth?.accountKey ?? null);
      for (const [key, data] of queryClient.getQueriesData<SpaceChatRoomsData>({ queryKey: root })) {
        if (!data) continue;
        queryClient.setQueryData(key, withWrittenRoom(data, room, key.at(-1) === 'archived'));
      }
      void queryClient.invalidateQueries({ queryKey: root });
    },
    [auth?.accountKey, queryClient, spaceId]
  );

  const create = React.useCallback(
    async (settings: SpaceChannelSettings, memberIds: string[]) => {
      if (!auth) throw signInError();
      const room = await createSpaceChannel(
        spaceId,
        { ...settings, member_ids: settings.read_policy === 'invited' ? memberIds : [] },
        auth
      );
      applyRoom(room);
      return room;
    },
    [applyRoom, auth, spaceId]
  );

  const update = React.useCallback(
    async (roomId: string, patch: Partial<SpaceChannelSettings> & { archived?: boolean }) => {
      if (!auth) throw signInError();
      const room = await updateSpaceChannel(roomId, patch, auth);
      applyRoom(room);
      return room;
    },
    [applyRoom, auth]
  );

  return { create, update };
}

/** The people added to an invited channel; `enabled` only for one the viewer reads. */
export function useSpaceChannelMembers(roomId: string | null, enabled: boolean) {
  const { auth } = useSpaceChatAuth();
  const queryClient = useQueryClient();
  const queryKey = React.useMemo(
    () => (auth && roomId ? spaceChatQueryKeys.members(auth.accountKey, roomId) : ['space-chat-members-none']),
    [auth, roomId]
  );
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await listSpaceChannelMembers(roomId!, auth!, signal)).members,
    enabled: enabled && auth !== null && roomId !== null,
    staleTime: 30_000,
    retry: false,
  });

  const change = React.useCallback(
    async (userIds: string[], added: boolean) => {
      if (!auth || !roomId) throw signInError();
      const { members } = await changeSpaceChannelMembers(roomId, userIds, added, auth);
      queryClient.setQueryData(queryKey, members);
      return members;
    },
    [auth, queryClient, queryKey, roomId]
  );

  return { ...query, change };
}

/** A shown channel's read cursor is written this long after its newest message, at most. */
export const READ_CURSOR_DELAY_MS = 5_000;

/** Retries of a failed cursor write, while it stays shown, up to 5 s, 10 s, 20 s and 40 s apart. */
export const READ_CURSOR_RETRIES = 4;

/** The longest `Retry-After` a cursor write waits out by itself. */
export const RETRY_AFTER_MAX_MS = 60_000;

/**
 * When to try a failed cursor write again: geo-chat's `Retry-After` on a 429 or 503 (null past the cap),
 * else a random wait up to the backoff so viewers don't retry together. Null for a 4xx or spent retries.
 */
export function retryDelay(error: unknown, attempt: number): number | null {
  if (attempt >= READ_CURSOR_RETRIES) return null;
  if (error instanceof GeoChatRequestError) {
    const passable = error.status >= 500 || error.status === 408 || error.status === 429;
    if (!passable) return null;
    const asked = error.retryAfterMs;
    if ((error.status === 429 || error.status === 503) && asked !== null && Number.isFinite(asked) && asked >= 0) {
      // A longer pause is left to the next reply or view, which sends the cursor anyway.
      return asked <= RETRY_AFTER_MAX_MS ? asked : null;
    }
  }
  return Math.round(Math.random() * READ_CURSOR_DELAY_MS * 2 ** attempt);
}

type ReadCursor = { key: string; roomId: string; messageId: string; auth: SpaceChatAuth; attempt: number };

function subscribeVisibility(onChange: () => void) {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

export function usePageVisible() {
  return React.useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === 'visible',
    () => false
  );
}

/** Clears a shown channel's badge at once; the cursor write trails, or goes when the tab hides or the channel closes. */
export function useMarkChannelRead(room: SpaceChatRoom | null, newestId: string | null, showing: boolean) {
  const { auth } = useSpaceChatAuth();
  const queryClient = useQueryClient();
  const visible = usePageVisible();
  const pending = React.useRef<ReadCursor | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  // The write in flight, keyed by account, room and message: only it may retry.
  const sending = React.useRef<string | null>(null);
  const live = React.useRef(false);
  const accountKey = auth?.accountKey ?? null;
  const roomId = room?.id ?? null;
  const spaceId = room?.space_id ?? null;
  const lastRead = room?.last_read_message_id ?? null;
  const unread = (room?.unread_count ?? 0) > 0;

  const flush = React.useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const cursor = pending.current;
    pending.current = null;
    if (!cursor) return;
    sending.current = cursor.key;
    // Geo-chat never moves the cursor back. A write that fails for good shows again on the next list read.
    markSpaceChatRoomRead(cursor.roomId, cursor.messageId, cursor.auth)
      .then(() => refreshUnreadAfterRead(queryClient))
      .catch(error => {
        // Not after the account or room changed: that reset `sending`.
        const delay = retryDelay(error, cursor.attempt);
        if (delay !== null && live.current && !pending.current && sending.current === cursor.key) {
          pending.current = { ...cursor, attempt: cursor.attempt + 1 };
          timer.current ??= setTimeout(flush, delay);
        }
      })
      .finally(() => {
        if (sending.current === cursor.key) sending.current = null;
      });
  }, [queryClient]);

  // Retries only while the channel is on screen; never after it closes or unmounts.
  React.useEffect(() => {
    live.current = showing && visible;
    return () => {
      live.current = false;
    };
  }, [showing, visible]);

  // Another account, a sign-out or another room: what the last one had queued or in flight won't retry.
  // The room's own cleanup below has already sent what was pending.
  React.useEffect(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    sending.current = null;
  }, [accountKey, roomId]);

  React.useEffect(() => {
    if (!auth || !roomId || !spaceId || !newestId || !showing || !visible) return;
    const cursorAhead = lastRead !== null && dashlessId(lastRead) >= dashlessId(newestId);
    // Ahead, yet unread: replies an older replica counted, past the newest root. Nothing to write.
    if (cursorAhead && !unread) return;
    const cursor = cursorAhead ? lastRead : newestId;
    queryClient.setQueriesData<SpaceChatRoomsData>(
      { queryKey: spaceChatQueryKeys.roomsRoot(spaceId, auth.accountKey) },
      current =>
        current
          ? {
              ...current,
              rooms: current.rooms.map(held =>
                sameMessageId(held.id, roomId) ? { ...held, unread_count: 0, last_read_message_id: cursor } : held
              ),
            }
          : current
    );
    if (cursorAhead) return;
    const key = `${auth.accountKey}:${roomId}:${dashlessId(newestId)}`;
    if (sending.current === key || pending.current?.key === key) return;
    pending.current = { key, roomId, messageId: newestId, auth, attempt: 0 };
    timer.current ??= setTimeout(flush, READ_CURSOR_DELAY_MS);
  }, [auth, flush, lastRead, newestId, queryClient, roomId, showing, spaceId, unread, visible]);

  // While shown in a visible tab, `space.channel_activity` leaves this channel's badge alone.
  React.useEffect(() => {
    if (!roomId || !showing || !visible) return;
    return showChatRoom(roomId);
  }, [roomId, showing, visible]);

  // Hiding or leaving the tab, or another channel, writes what is pending now.
  React.useEffect(() => {
    if (!visible) flush();
  }, [flush, visible]);
  React.useEffect(() => {
    window.addEventListener('blur', flush);
    return () => window.removeEventListener('blur', flush);
  }, [flush]);
  React.useEffect(() => flush, [flush, roomId]);
}

type ThreadCursor = { key: string; rootId: string; messageId: string; auth: SpaceChatAuth; attempt: number };

/**
 * Writes a shown thread's or call chat's cursor at most once per `READ_CURSOR_DELAY_MS`, and at once on
 * hide or close. `newestId`: the newest loaded reply, null until the thread's read is in.
 */
export function useMarkThreadRead(rootId: string | null, newestId: string | null, showing: boolean) {
  const { auth } = useSpaceChatAuth();
  const queryClient = useQueryClient();
  const visible = usePageVisible();
  const pending = React.useRef<ThreadCursor | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  // Keyed by account, root and message; `written` only once geo-chat took it.
  const written = React.useRef<string | null>(null);
  const sending = React.useRef<string | null>(null);
  // Roots geo-chat answered 404 for (gone, or a geo-chat without the route): not written again.
  const missing = React.useRef(new Set<string>());
  const live = React.useRef(false);
  const accountKey = auth?.accountKey ?? null;

  const flush = React.useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const cursor = pending.current;
    pending.current = null;
    if (!cursor) return;
    sending.current = cursor.key;
    markSpaceChatThreadRead(cursor.rootId, cursor.messageId, cursor.auth)
      .then(() => {
        written.current = cursor.key;
        refreshUnreadAfterRead(queryClient);
      })
      .catch(error => {
        if (error instanceof GeoChatRequestError && error.status === 404) {
          missing.current.add(`${cursor.auth.accountKey}:${cursor.rootId}`);
          return;
        }
        // Not after the account changed: that reset `sending`.
        const delay = retryDelay(error, cursor.attempt);
        if (delay !== null && live.current && !pending.current && sending.current === cursor.key) {
          pending.current = { ...cursor, attempt: cursor.attempt + 1 };
          timer.current ??= setTimeout(flush, delay);
        }
      })
      .finally(() => {
        if (sending.current === cursor.key) sending.current = null;
      });
  }, [queryClient]);

  // Retries only while the thread is on screen; never after it closes or unmounts.
  React.useEffect(() => {
    live.current = showing && visible;
    return () => {
      live.current = false;
    };
  }, [showing, visible]);

  // Another account starts clean: nothing of the last one is written or skipped for it.
  React.useEffect(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    written.current = null;
    sending.current = null;
    missing.current = new Set();
  }, [accountKey]);

  React.useEffect(() => {
    if (!auth || !rootId || !newestId || !showing || !visible) return;
    const root = dashlessId(rootId);
    const messageId = dashlessId(newestId);
    const key = `${auth.accountKey}:${root}:${messageId}`;
    if (written.current === key || sending.current === key || pending.current?.key === key) return;
    if (missing.current.has(`${auth.accountKey}:${root}`)) return;
    pending.current = { key, rootId: root, messageId, auth, attempt: 0 };
    timer.current ??= setTimeout(flush, READ_CURSOR_DELAY_MS);
  }, [auth, flush, newestId, rootId, showing, visible]);

  React.useEffect(() => {
    if (!visible || !showing) flush();
  }, [flush, showing, visible]);
  React.useEffect(() => {
    window.addEventListener('blur', flush);
    return () => window.removeEventListener('blur', flush);
  }, [flush]);
  React.useEffect(() => flush, [flush, rootId]);
}
