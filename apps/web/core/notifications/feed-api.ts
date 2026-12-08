/**
 * The bell's feed and badge from geo-notifications (GEO-2999). The service's field names are mapped
 * here and nowhere else, so a rename on the wire is one line.
 */
import { notificationsRequest } from './api';

export const FEED_PAGE_SIZE = 30;

export type FeedKind = 'all' | 'mentions';

export type ChatCallStatus = 'scheduled' | 'live' | 'ended' | 'cancelled';

/** What geo-chat cleared this reader to see, passed through by geo-notifications. */
export type ChatNotification = {
  messageId: string;
  rootId: string | null;
  /** 32 lowercase hex. */
  spaceId: string;
  /** `name` is null for #general (`member`) and #editors (`editor`). */
  room: { id: string; kind: string; name: string | null };
  /** Up to 280 characters; may hold `<@person>` tokens; empty for an attachment-only message. */
  excerpt: string;
  /** Null when geo-chat names no one; the row then shows no name or avatar. */
  actorId: string | null;
  call: { id: string; name: string | null; status: ChatCallStatus | string } | null;
  /** `chat_thread` only. 51 means "50+". */
  newReplies: number | null;
  actorCount: number | null;
};

export type FeedItem = {
  id: string;
  type: string;
  eventType: string;
  title: string | null;
  body: string | null;
  url: string | null;
  spaceId: string | null;
  read: boolean;
  createdAt: string;
  /** The sort key. */
  activityAt: string;
  chat: ChatNotification | null;
};

export type FeedPage = { items: FeedItem[]; chatUnavailable: boolean };

type WireChat = {
  message_id: string;
  root_id: string | null;
  space_id: string;
  room: { id: string; kind: string; name: string | null };
  excerpt: string;
  actor_id: string | null;
  call: { id: string; name: string | null; status: string } | null;
  new_replies: number | null;
  actor_count: number | null;
};

type WireItem = {
  id: string;
  type: string;
  event_type?: string;
  title: string | null;
  body: string | null;
  url: string | null;
  space_id: string | null;
  read: boolean;
  created_at: string;
  activity_at?: string | null;
  chat?: WireChat | null;
};

function chatFrom(wire: WireChat | null | undefined): ChatNotification | null {
  if (!wire) return null;
  return {
    messageId: wire.message_id,
    rootId: wire.root_id ?? null,
    spaceId: wire.space_id,
    room: { id: wire.room.id, kind: wire.room.kind, name: wire.room.name ?? null },
    excerpt: wire.excerpt ?? '',
    actorId: wire.actor_id ?? null,
    call: wire.call ?? null,
    newReplies: wire.new_replies ?? null,
    actorCount: wire.actor_count ?? null,
  };
}

export function feedItemFrom(wire: WireItem): FeedItem {
  return {
    id: wire.id,
    type: wire.type,
    eventType: wire.event_type ?? '',
    title: wire.title ?? null,
    body: wire.body ?? null,
    url: wire.url ?? null,
    spaceId: wire.space_id ?? null,
    read: wire.read === true,
    createdAt: wire.created_at,
    // Never null from a current service; an older one has no `activity_at`.
    activityAt: wire.activity_at ?? wire.created_at,
    chat: chatFrom(wire.chat),
  };
}

export async function getNotificationFeed(
  baseUrl: string,
  accessToken: string,
  kind: FeedKind,
  signal?: AbortSignal
): Promise<FeedPage> {
  const params = new URLSearchParams({ limit: String(FEED_PAGE_SIZE), kind });
  const response = await notificationsRequest<{ notifications: WireItem[]; chat_unavailable?: boolean }>(
    baseUrl,
    `/notifications?${params.toString()}`,
    accessToken,
    { signal }
  );
  return { items: response.notifications.map(feedItemFrom), chatUnavailable: response.chat_unavailable === true };
}

/** Capped at 99 by the service; the bell shows "99+" for 99. */
export async function getUnreadCount(baseUrl: string, accessToken: string, signal?: AbortSignal): Promise<number> {
  const response = await notificationsRequest<{ unread: number }>(baseUrl, '/notifications/unread-count', accessToken, {
    signal,
  });
  return response.unread;
}

export function markNotificationsRead(baseUrl: string, accessToken: string, ids: string[]) {
  return notificationsRequest<{ updated: number }>(baseUrl, '/notifications/mark-read', accessToken, {
    method: 'POST',
    body: { ids },
  });
}

/** `upTo`: the newest `activity_at` listed, so items that arrived after the list was drawn stay unread. */
export function markAllNotificationsRead(baseUrl: string, accessToken: string, upTo: string | null) {
  return notificationsRequest<{ updated: number }>(baseUrl, '/notifications/mark-all-read', accessToken, {
    method: 'POST',
    body: upTo ? { up_to: upTo } : {},
  });
}
