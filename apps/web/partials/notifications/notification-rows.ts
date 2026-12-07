/** What a bell row says and where it goes (GEO-2999); pure, so the copy is tested without a tree. */
import type { ChatNotification, FeedItem } from '~/core/notifications/feed-api';
import { spaceCallPath } from '~/core/space-calls/routes';
import type { SpaceChatRoom } from '~/core/space-chat/api';
import { channelName } from '~/core/space-chat/channels';
import { spaceChatMessagePath } from '~/core/space-chat/routes';

/** The channel's name as its path spells it: `general` and `editors` have no stored name. */
function chatChannel(chat: ChatNotification): string {
  const { id, kind, name } = chat.room;
  return channelName({ id, kind: kind as SpaceChatRoom['kind'], name: name ?? undefined });
}

export const GENERIC_TITLE = 'New notification';

/** The badge: the service caps the count at 99. */
export function badgeLabel(unread: number): string | null {
  if (unread <= 0) return null;
  return unread >= 99 ? '99+' : String(unread);
}

export function chatLink(chat: ChatNotification): string {
  if (chat.call) return spaceCallPath(chat.spaceId, chat.call.id);
  return spaceChatMessagePath(chat.spaceId, chatChannel(chat), chat.rootId ?? chat.messageId);
}

/** A same-site absolute link becomes a path, so it opens in this tab's app. */
export function itemLink(item: FeedItem, origin: string | null): string | null {
  if (item.chat) return chatLink(item.chat);
  const url = item.url;
  if (!url) return null;
  if (url.startsWith('/')) return url;
  try {
    const parsed = new URL(url);
    if (origin && parsed.origin === origin) return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function where(chat: ChatNotification): string {
  if (chat.call) return chat.call.name ? `the chat of ${chat.call.name}` : 'a call’s chat';
  return `#${chatChannel(chat)}`;
}

/** The row's first line for a chat item, with the actor's name already looked up. */
export function chatHeadline(type: string, chat: ChatNotification, actorName: string): string {
  switch (type) {
    case 'chat_mention':
      return `${actorName} mentioned you in ${where(chat)}`;
    case 'chat_reply':
      return `${actorName} replied to you in ${where(chat)}`;
    case 'chat_thread': {
      const others = (chat.actorCount ?? 1) - 1;
      const who = others > 0 ? `${actorName} and ${others} ${others === 1 ? 'other' : 'others'}` : actorName;
      return `${who} replied in a thread in ${where(chat)}`;
    }
    default:
      return `${actorName} posted in ${where(chat)}`;
  }
}

/** "3 new replies", "50+ new replies"; nothing for a thread read to the end. */
export function newRepliesLabel(chat: ChatNotification): string | null {
  const count = chat.newReplies;
  if (count === null || count <= 0) return null;
  if (count > 50) return '50+ new replies';
  return count === 1 ? '1 new reply' : `${count} new replies`;
}

export type RecencyGroup = 'Today' | 'This week' | 'Earlier';

/** By the viewer's own calendar day. */
export function recencyGroup(activityAt: string, now: Date = new Date()): RecencyGroup {
  const at = new Date(activityAt);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (at.getTime() >= startOfToday) return 'Today';
  if (at.getTime() >= startOfToday - 6 * 86_400_000) return 'This week';
  return 'Earlier';
}

export function groupByRecency(items: readonly FeedItem[], now: Date = new Date()) {
  const groups: { label: RecencyGroup; items: FeedItem[] }[] = [];
  for (const item of items) {
    const label = recencyGroup(item.activityAt, now);
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}
