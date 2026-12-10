'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { atom, useAtomValue, useSetAtom } from 'jotai';

import { useFeatureFlag } from '~/core/state/feature-flags';
import { usePrivy } from '~/core/wallet/auth-hooks';

import { NotificationsRequestError, geoNotificationsApiUrl } from './api';
import { bellQueryKeys } from './bell-keys';
import {
  type FeedItem,
  type FeedKind,
  type FeedPage,
  getNotificationFeed,
  getUnreadCount,
  markAllNotificationsRead,
  markNotificationsRead,
} from './feed-api';
import { useNotificationRegistration } from './hooks';

/** The badge polls this often while the tab is visible. */
export const UNREAD_POLL_MS = 60_000;

export { bellQueryKeys };

/** `supported: false`: the service has no bell yet (404) or is down for good (503); asked again on the next page load. */
export type UnreadState = { supported: true; unread: number } | { supported: false };

async function token(getAccessToken: () => Promise<string | null>) {
  const value = await getAccessToken();
  if (!value) throw new Error('No Privy access token');
  return value;
}

function unsupported(error: unknown) {
  return error instanceof NotificationsRequestError && (error.status === 404 || error.status === 503);
}

/**
 * Set when the count answers 404 or 503. It disables every bell query until the next page load, so no
 * poll, focus or invalidation asks again.
 */
export const bellUnsupportedAtom = atom(false);

/**
 * Whether the bell can show: signed in, `spaceChat` on, the service configured and this person
 * registered with it. The feed answers 403 until registration is in, so nothing is read before.
 */
export function useBellAccess() {
  const { ready, authenticated, user, getAccessToken } = usePrivy();
  const flag = useFeatureFlag('spaceChat');
  const baseUrl = geoNotificationsApiUrl();
  const registration = useNotificationRegistration();
  const unsupported = useAtomValue(bellUnsupportedAtom);
  const privyUserId = user?.id ?? null;
  const enabled =
    flag &&
    !unsupported &&
    baseUrl !== null &&
    ready &&
    authenticated &&
    privyUserId !== null &&
    registration.isSuccess;
  return { enabled, baseUrl, privyUserId, getAccessToken };
}

/** The badge: polled while the tab is visible, and on focus. Never calls geo-chat. */
export function useUnreadCount() {
  const { enabled, baseUrl, privyUserId, getAccessToken } = useBellAccess();
  const setUnsupported = useSetAtom(bellUnsupportedAtom);
  return useQuery<UnreadState, Error, UnreadState, readonly unknown[]>({
    queryKey: bellQueryKeys.unread(privyUserId),
    queryFn: async ({ signal }) => {
      try {
        return { supported: true, unread: await getUnreadCount(baseUrl!, await token(getAccessToken), signal) };
      } catch (error) {
        if (unsupported(error)) {
          setUnsupported(true);
          return { supported: false };
        }
        throw error;
      }
    },
    enabled,
    staleTime: 30_000,
    refetchInterval: UNREAD_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

/** One page of 30, read when the panel opens. A read can mark hidden items, so the badge is read again after. */
export function useNotificationFeed(kind: FeedKind, open: boolean) {
  const { enabled, baseUrl, privyUserId, getAccessToken } = useBellAccess();
  const queryClient = useQueryClient();
  return useQuery<FeedPage>({
    queryKey: bellQueryKeys.feed(privyUserId, kind),
    queryFn: async ({ signal }) => {
      const page = await getNotificationFeed(baseUrl!, await token(getAccessToken), kind, signal);
      void queryClient.invalidateQueries({ queryKey: bellQueryKeys.unread(privyUserId) });
      return page;
    },
    enabled: enabled && open,
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

function withRead(page: FeedPage | undefined, read: (item: FeedItem) => boolean): FeedPage | undefined {
  if (!page) return page;
  return { ...page, items: page.items.map(item => (item.read || !read(item) ? item : { ...item, read: true })) };
}

/** Marks items read at once in every cached tab, then on the server, then reads the badge again. */
export function useMarkNotificationsRead() {
  const { baseUrl, privyUserId, getAccessToken } = useBellAccess();
  const queryClient = useQueryClient();
  const root = bellQueryKeys.root(privyUserId);

  const markRead = useMutation({
    mutationFn: async (ids: string[]) => markNotificationsRead(baseUrl!, await token(getAccessToken), ids),
    onMutate: ids => {
      const marked = new Set(ids);
      queryClient.setQueriesData<FeedPage>({ queryKey: [...root, 'feed'] }, page =>
        withRead(page, item => marked.has(item.id))
      );
    },
    // A failed mark is read again, so it doesn't stay shown as read.
    onError: () => queryClient.invalidateQueries({ queryKey: [...root, 'feed'] }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: bellQueryKeys.unread(privyUserId) }),
  });

  const markAll = useMutation({
    mutationFn: async (upTo: string | null) => markAllNotificationsRead(baseUrl!, await token(getAccessToken), upTo),
    onMutate: upTo => {
      const limit = upTo ? Date.parse(upTo) : Number.POSITIVE_INFINITY;
      queryClient.setQueriesData<FeedPage>({ queryKey: [...root, 'feed'] }, page =>
        withRead(page, item => Date.parse(item.activityAt) <= limit)
      );
      queryClient.setQueryData<UnreadState>(bellQueryKeys.unread(privyUserId), current =>
        current?.supported ? { supported: true, unread: 0 } : current
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: root }),
  });

  const { mutate: markReadMutate } = markRead;
  const { mutate: markAllMutate } = markAll;
  const read = React.useCallback(
    (ids: string[]) => {
      if (ids.length > 0) markReadMutate(ids);
    },
    [markReadMutate]
  );
  return { markRead: read, markAllRead: markAllMutate, markingAll: markAll.isPending };
}

/** The newest `activity_at` listed: Mark all read leaves anything newer unread. */
export function newestActivity(items: readonly FeedItem[]): string | null {
  let newest: string | null = null;
  for (const item of items) {
    if (newest === null || Date.parse(item.activityAt) > Date.parse(newest)) newest = item.activityAt;
  }
  return newest;
}
