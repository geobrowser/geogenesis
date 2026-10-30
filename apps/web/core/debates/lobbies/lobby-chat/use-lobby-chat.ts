'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import type { RoomChatAuthor, RoomChatMessage, RoomChatStatus } from '~/partials/room-chat/types';

import { useGeoChatAuth } from '../../hooks';
import { personName } from '../lobby-format';
import {
  type LobbyChatAuth,
  type LobbyChatMessage,
  type LobbyChatRef,
  type LobbyChatViewer,
  deleteLobbyChatMessage,
  editLobbyChatMessage,
  getLobbyChat,
  postLobbyChatMessage,
} from '../lobby-watch/lobby-watch-api';
import {
  type LobbyChatState,
  lobbyChatKeyId,
  lobbyChatQueryKeys,
  withChatMessage,
  withChatPage,
  withOlderChatPage,
  withPendingMessage,
  withoutPendingMessage,
} from './lobby-chat-state';

/** A signed-out reader's poll (GEO-3138): geo-chat shares one cached response per chat. */
const GUEST_POLL_VISIBLE_MS = 5_000;
const GUEST_POLL_HIDDEN_MS = 30_000;
/** Signed in, events keep it current; a remount within this reads the cache. */
const SIGNED_IN_STALE_MS = 30_000;

export type LobbyChat = {
  /** Oldest first, pending sends last. */
  messages: RoomChatMessage[];
  status: RoomChatStatus;
  viewer: LobbyChatViewer | null;
  refetch: () => void;
  /** Loads the next older page; absent at the start of the chat. */
  loadOlder?: () => void;
  send: (body: string) => Promise<void>;
  edit: (id: string, body: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
};

/**
 * A lobby's chat, or a debate's (GEO-3138). Signed in, `debate.lobby_chat` patches the cache and
 * `debate.lobby_changed` rereads it for the viewer flags; signed out, it polls.
 */
export function useLobbyChat(
  target: LobbyChatRef,
  {
    self,
    enabled = true,
    refreshOn = null,
  }: {
    self: RoomChatAuthor | null;
    enabled?: boolean;
    /** Rereads the page when it changes, e.g. a new watch lease that lets the viewer post. */
    refreshOn?: string | null;
  }
): LobbyChat {
  const { ready, authenticated, accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const queryClient = useQueryClient();
  const signedIn = authenticated && accountKey !== null;
  const auth = React.useMemo<LobbyChatAuth | null>(
    () => (signedIn ? { getPrivyIdentityToken, accountKey } : null),
    [accountKey, getPrivyIdentityToken, signedIn]
  );
  // Callers build the target inline; the chat it names is what identifies it.
  const keyId = lobbyChatKeyId(target);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ref = React.useMemo(() => target, [keyId]);
  const queryKey = React.useMemo(
    () => (signedIn ? lobbyChatQueryKeys.account(accountKey, ref) : lobbyChatQueryKeys.public(ref)),
    [accountKey, ref, signedIn]
  );

  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const page = await getLobbyChat(ref, { auth, signal });
      // Read once the response is in, so an event that landed meanwhile is kept.
      return withChatPage(queryClient.getQueryData<LobbyChatState>(queryKey), page);
    },
    enabled: enabled && ready,
    staleTime: signedIn ? SIGNED_IN_STALE_MS : 0,
    refetchInterval: signedIn
      ? false
      : () => (document.visibilityState === 'visible' ? GUEST_POLL_VISIBLE_MS : GUEST_POLL_HIDDEN_MS),
    refetchIntervalInBackground: !signedIn,
    refetchOnWindowFocus: !signedIn,
  });

  const { refetch } = query;
  const refreshedOnRef = React.useRef(refreshOn);
  React.useEffect(() => {
    if (refreshedOnRef.current === refreshOn) return;
    refreshedOnRef.current = refreshOn;
    void refetch();
  }, [refetch, refreshOn]);

  const update = React.useCallback(
    (change: (state: LobbyChatState) => LobbyChatState) =>
      queryClient.setQueryData<LobbyChatState>(queryKey, current => (current ? change(current) : current)),
    [queryClient, queryKey]
  );
  const applyWrite = React.useCallback(
    (message: LobbyChatMessage) => update(state => withChatMessage(state, message)),
    [update]
  );

  const send = React.useCallback(
    async (body: string) => {
      if (!auth) throw new Error('Sign in to chat');
      const clientNonce = newClientNonce();
      update(state =>
        withPendingMessage(state, { client_nonce: clientNonce, body, created_at: new Date().toISOString() })
      );
      try {
        applyWrite(await postLobbyChatMessage(ref, { body, client_nonce: clientNonce }, auth));
      } catch (error) {
        update(state => withoutPendingMessage(state, clientNonce));
        throw error;
      }
    },
    [applyWrite, auth, ref, update]
  );
  const edit = React.useCallback(
    async (id: string, body: string) => {
      if (!auth) throw new Error('Sign in to chat');
      applyWrite(await editLobbyChatMessage(ref, id, body, auth));
    },
    [applyWrite, auth, ref]
  );
  const remove = React.useCallback(
    async (id: string) => {
      if (!auth) throw new Error('Sign in to chat');
      applyWrite(await deleteLobbyChatMessage(ref, id, auth));
    },
    [applyWrite, auth, ref]
  );

  const state = query.data;
  const nextBefore = state?.nextBefore ?? null;
  const [loadingOlder, setLoadingOlder] = React.useState(false);
  const loadOlder = React.useCallback(() => {
    if (!nextBefore || loadingOlder) return;
    setLoadingOlder(true);
    getLobbyChat(ref, { before: nextBefore, auth })
      .then(page => update(current => withOlderChatPage(current, page)))
      .catch(() => undefined)
      .finally(() => setLoadingOlder(false));
  }, [auth, loadingOlder, nextBefore, ref, update]);

  const messages = React.useMemo(() => roomChatMessages(state, self), [self, state]);
  return {
    messages,
    status: state ? 'ready' : query.isError ? 'error' : 'loading',
    viewer: state?.viewer ?? null,
    refetch: React.useCallback(() => void refetch(), [refetch]),
    loadOlder: nextBefore ? loadOlder : undefined,
    send,
    edit,
    remove,
  };
}

/** Oldest first for the view, with this tab's unconfirmed sends after them. */
export function roomChatMessages(state: LobbyChatState | undefined, self: RoomChatAuthor | null): RoomChatMessage[] {
  if (!state) return [];
  const stored = [...state.messages].reverse().map(roomChatMessage);
  if (!self || state.pending.length === 0) return stored;
  return [
    ...stored,
    ...state.pending.map(entry => ({
      id: `pending:${entry.client_nonce}`,
      author: self,
      body: entry.body,
      createdAt: entry.created_at,
      editedAt: null,
      deleted: false,
      pending: true,
    })),
  ];
}

function roomChatMessage(message: LobbyChatMessage): RoomChatMessage {
  const author = message.author;
  return {
    id: message.message_id,
    author: {
      id: author.user_id,
      name: personName(author),
      avatarUrl: author.avatar_cid,
      avatarSeed: author.profile_space_id || author.user_id,
    },
    body: message.body,
    createdAt: message.created_at,
    editedAt: message.edited_at,
    deleted: message.deleted_at !== null,
  };
}

function newClientNonce() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `c-${crypto.randomUUID()}`
    : `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
