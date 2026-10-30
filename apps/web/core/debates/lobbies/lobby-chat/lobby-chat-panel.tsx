'use client';

import * as React from 'react';

import { RoomChat } from '~/partials/room-chat/room-chat';
import type { RoomChatAuthor, RoomChatComposer } from '~/partials/room-chat/types';

import { type DebateLobbyPerson, GeoChatRequestError } from '../../api';
import { sameId } from '../../rooms/room-presence';
import { useCurrentGeoChatUserId } from '../../use-current-geo-chat-user-id';
import { lobbyErrorMessage, personName } from '../lobby-format';
import { useIsLobbyGuest } from '../lobby-guest-hooks';
import { useLobbyGuestSignIn } from '../lobby-guest-sign-in';
import { useLobbyRoomNoun } from '../lobby-purpose';
import type { LobbyPageView } from '../lobby-view';
import type { LobbyChatRef } from '../lobby-watch/lobby-watch-api';
import { useLobbyChat } from './use-lobby-chat';

export const LOBBY_CHAT_COPY = {
  lobbyLabel: 'Lobby chat',
  debateLabel: 'Chat about this debate',
  signIn: 'Log in or create an account to chat',
  lobbyEmpty: 'No messages yet. Say hello.',
  debateEmpty: 'No messages about this debate yet.',
  cannotPost: 'You can’t post here right now.',
  maxLength: 500,
} as const;

/** Chat in a lobby, or about the debate being watched from it (GEO-3138). */
export function LobbyChatPanel({
  lobby,
  target,
  watching = false,
  className,
}: {
  lobby: LobbyPageView;
  target: LobbyChatRef;
  /** A debate's chat takes posts exactly while the viewer's watch of it is alive. */
  watching?: boolean;
  className?: string;
}) {
  const guest = useIsLobbyGuest();
  const room = useLobbyRoomNoun();
  const currentUserId = useCurrentGeoChatUserId();
  const signIn = useLobbyGuestSignIn(lobby.lobby_id);
  const viewerId = guest ? null : currentUserId;
  const selfMember = viewerId ? lobby.members.find(member => sameId(member.user_id, viewerId)) : undefined;
  const self = React.useMemo(() => (viewerId ? chatAuthor(selfMember, viewerId) : null), [selfMember, viewerId]);
  const chat = useLobbyChat(target, { self });
  // The lobby view's flags follow hosting and moderation; a geo-chat without them leaves the page's.
  const flags = (lobby.viewer.kind === 'member' ? lobby.viewer.chat : undefined) ?? chat.viewer;
  const posting =
    target.kind === 'lobby'
      ? { open: flags?.can_post ?? true, reason: flags?.cannot_post_reason ?? null }
      : { open: watching, reason: 'chat_not_watching' };
  const canPost = !guest && posting.open;

  const composer: RoomChatComposer = guest
    ? {
        kind: 'sign_in',
        label: LOBBY_CHAT_COPY.signIn,
        onSignIn: () => signIn({ component: 'lobby_chat', auth_control: 'chat' }),
      }
    : canPost
      ? { kind: 'post', onSend: chat.send, maxLength: LOBBY_CHAT_COPY.maxLength }
      : { kind: 'closed', reason: cannotPostLabel(posting.reason, room) };

  return (
    <RoomChat
      className={className}
      label={target.kind === 'lobby' ? LOBBY_CHAT_COPY.lobbyLabel : LOBBY_CHAT_COPY.debateLabel}
      emptyLabel={target.kind === 'lobby' ? LOBBY_CHAT_COPY.lobbyEmpty : LOBBY_CHAT_COPY.debateEmpty}
      messages={chat.messages}
      status={chat.status}
      onRetry={chat.refetch}
      composer={composer}
      viewerId={viewerId}
      // Own messages: edited while posting is open, deleted any time.
      onEdit={canPost ? chat.edit : undefined}
      onDelete={guest ? undefined : chat.remove}
      canDeleteAny={flags?.can_delete_any === true}
      errorMessage={(error, fallback) => lobbyErrorMessage(error, fallback, room)}
    />
  );
}

/** `viewer.cannot_post_reason` is a post error code; read as the post's own refusal would be. */
function cannotPostLabel(reason: string | null, room: ReturnType<typeof useLobbyRoomNoun>) {
  if (!reason) return LOBBY_CHAT_COPY.cannotPost;
  return lobbyErrorMessage(new GeoChatRequestError(reason, reason, 409), LOBBY_CHAT_COPY.cannotPost, room);
}

/** A lobby person as the chat draws them; the viewer off the roster still gets a seeded avatar. */
export function chatAuthor(
  person: Pick<DebateLobbyPerson, 'display_name' | 'avatar_cid' | 'profile_space_id'> | undefined,
  userId: string
): RoomChatAuthor {
  return {
    id: userId,
    name: personName(person ?? { display_name: null }),
    avatarUrl: person?.avatar_cid ?? null,
    avatarSeed: person?.profile_space_id ?? userId,
  };
}
