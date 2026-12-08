/** What a bell row says and where it goes (GEO-2999); pure, so the copy is tested without a tree. */
import type { ChatNotification, FeedItem } from '~/core/notifications/feed-api';
import { spaceCallPath } from '~/core/space-calls/routes';
import type { SpaceChatRoom } from '~/core/space-chat/api';
import { channelName } from '~/core/space-chat/channels';
import { spaceChatMessagePath } from '~/core/space-chat/routes';

export const GENERIC_TITLE = 'New notification';

/** A run of a row's headline; names and targets are bold. */
export type HeadlinePart = { text: string; bold?: boolean };

/** The channel's name as its path spells it: `general` and `editors` have no stored name. */
function chatChannel(chat: ChatNotification): string {
  const { id, kind, name } = chat.room;
  return channelName({ id, kind: kind as SpaceChatRoom['kind'], name: name ?? undefined });
}

/** The badge: the service caps the count at 99. */
export function badgeLabel(unread: number): string | null {
  if (unread <= 0) return null;
  return unread >= 99 ? '99+' : String(unread);
}

export function chatLink(chat: ChatNotification): string {
  if (chat.call) return spaceCallPath(chat.spaceId, chat.call.id);
  return spaceChatMessagePath(chat.spaceId, chatChannel(chat), chat.rootId ?? chat.messageId);
}

/**
 * A same-origin http(s) link becomes a path, so it opens in this tab's app; any other http(s) link stays
 * absolute and opens elsewhere. `//host` and `/\host` resolve off-site, so they are never paths.
 */
export function itemLink(item: FeedItem, origin: string | null): string | null {
  if (item.chat) return chatLink(item.chat);
  if (!item.url) return null;
  let parsed: URL;
  try {
    parsed = new URL(item.url, origin ?? undefined);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  // A path that starts `//` would itself read as another host, so it stays absolute.
  if (origin && parsed.origin === origin && !parsed.pathname.startsWith('//')) {
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }
  return parsed.toString();
}

/** The call's name, else the space's, else the channel. */
function target(chat: ChatNotification, spaceName: string | null): string {
  if (chat.call) return chat.call.name ?? 'a call';
  return spaceName ?? `#${chatChannel(chat)}`;
}

/** A chat row's first line, with the actor's and space's names already looked up. */
export function chatHeadline(
  type: string,
  chat: ChatNotification,
  actorName: string,
  spaceName: string | null
): HeadlinePart[] {
  const inCall: HeadlinePart[] = chat.call ? [{ text: ' in ' }, { text: target(chat, spaceName), bold: true }] : [];
  switch (type) {
    case 'chat_mention':
      return [
        { text: actorName, bold: true },
        { text: ' mentioned you in ' },
        { text: target(chat, spaceName), bold: true },
      ];
    case 'chat_reply':
      return [{ text: actorName, bold: true }, { text: ' replied to your message' }, ...inCall];
    case 'chat_thread': {
      const others = (chat.actorCount ?? 1) - 1;
      const who = others > 0 ? `${actorName} and ${others} ${others === 1 ? 'other' : 'others'}` : actorName;
      return [{ text: who, bold: true }, { text: ' replied in a thread' }, ...inCall];
    }
    default:
      return [{ text: actorName, bold: true }, { text: ' posted in ' }, { text: target(chat, spaceName), bold: true }];
  }
}

/** "3 new replies", "50+ new replies"; nothing for a thread read to the end. */
export function newRepliesLabel(chat: ChatNotification): string | null {
  const count = chat.newReplies;
  if (count === null || count <= 0) return null;
  if (count > 50) return '50+ new replies';
  return count === 1 ? '1 new reply' : `${count} new replies`;
}

/** "just now", "4 min ago", "1 h ago", "3 d ago". */
export function timeAgo(ms: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - ms) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86_400)} d ago`;
}

/** A chat row's meta line: channel, thread, new replies, time. */
export function chatMeta(chat: ChatNotification, when: string | null): string {
  return [`# ${chatChannel(chat)}`, chat.rootId ? 'thread' : null, newRepliesLabel(chat), when]
    .filter(Boolean)
    .join(' · ');
}

/** The row's pill: Join for a live call, Reply for a mention. */
export function chatAction(type: string, chat: ChatNotification): { label: string; primary: boolean } | null {
  if (chat.call?.status === 'live') return { label: 'Join', primary: true };
  if (type === 'chat_mention') return { label: 'Reply', primary: false };
  return null;
}
