'use client';

import * as React from 'react';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';

import { GENERAL_CHANNEL } from './channels';
import { spaceChannelPath, spaceChatMessagePath, spaceChatTabPath } from './routes';

/** Builders for the Chat tab's URLs. Each takes the chat's (Gaia) space id. */
export interface SpaceChatPaths {
  tab: (spaceId: string) => string;
  channel: (spaceId: string, channel: string) => string;
  message: (spaceId: string, channel: string, messageId: string) => string;
}

const ROUTE_PATHS: SpaceChatPaths = {
  tab: spaceChatTabPath,
  channel: spaceChannelPath,
  message: spaceChatMessagePath,
};

/** The query param that names the channel when the chat lives on another page. */
export const CHAT_CHANNEL_PARAM = 'channel';

/**
 * Chat embedded in another page (a space app): the page's own path and query, with `tab` set and
 * the channel and message as query params. Moves between them stay on the page.
 */
export function embeddedSpaceChatPaths(pagePath: string, tabParam: string, query = ''): SpaceChatPaths {
  const href = (channel: string, messageId?: string) => {
    const params = new URLSearchParams(query);
    params.delete(CHAT_CHANNEL_PARAM);
    params.delete('message');
    params.set('tab', tabParam);
    if (channel !== GENERAL_CHANNEL) params.set(CHAT_CHANNEL_PARAM, channel);
    if (messageId) params.set('message', messageId);
    return `${pagePath}?${params.toString()}`;
  };
  return {
    tab: () => href(GENERAL_CHANNEL),
    channel: (_, name) => href(name),
    message: (_, name, messageId) => href(name, messageId),
  };
}

const DEPTH_KEY = 'spaceChatDepth';

/** How many embedded chat entries sit above the page the chat opened from; 0 outside the chat. */
export function embeddedChatDepth(): number {
  const depth: unknown = window.history.state?.[DEPTH_KEY];
  return typeof depth === 'number' ? depth : 0;
}

/** Path plus decoded query entries in key order, so param order and %20/+ don't matter. */
function urlKey(url: URL | Location) {
  const params = new URLSearchParams(url.search);
  params.sort();
  return `${url.pathname}?${params.toString()}`;
}

/** Pushes an embedded chat entry one deeper; the current URL adds none, as a Next link on the route. */
export function pushEmbeddedChat(href: string) {
  if (urlKey(new URL(href, window.location.href)) === urlKey(window.location)) return;
  window.history.pushState({ [DEPTH_KEY]: embeddedChatDepth() + 1 }, '', href);
}

/** Replaces the current embedded chat entry, keeping its depth. */
export function replaceEmbeddedChat(href: string) {
  window.history.replaceState({ [DEPTH_KEY]: embeddedChatDepth() }, '', href);
}

interface Navigation {
  paths: SpaceChatPaths;
  /** True when embedded: moves use the history API, so the host page never re-renders on the server. */
  embedded: boolean;
}

const SpaceChatNavigationContext = React.createContext<Navigation>({ paths: ROUTE_PATHS, embedded: false });

export function SpaceChatNavigationProvider({ paths, children }: { paths: SpaceChatPaths; children: React.ReactNode }) {
  const value = React.useMemo(() => ({ paths, embedded: true }), [paths]);
  return <SpaceChatNavigationContext.Provider value={value}>{children}</SpaceChatNavigationContext.Provider>;
}

/** The Chat tab's URL builders, and whether the chat is embedded. */
export function useSpaceChatPaths() {
  const { paths, embedded } = React.useContext(SpaceChatNavigationContext);
  return React.useMemo(() => ({ ...paths, embedded }), [embedded, paths]);
}

/**
 * The Chat tab's URL builders plus push/replace that suit them. `pushShallow` adds an entry without
 * a navigation (threads) on the route too.
 */
export function useSpaceChatNavigation() {
  const { paths, embedded } = React.useContext(SpaceChatNavigationContext);
  const router = useRouter();
  return React.useMemo(
    () => ({
      ...paths,
      embedded,
      push: (href: string) => (embedded ? pushEmbeddedChat(href) : router.push(href)),
      replace: (href: string) => (embedded ? replaceEmbeddedChat(href) : router.replace(href)),
      pushShallow: (href: string) => (embedded ? pushEmbeddedChat(href) : window.history.pushState(null, '', href)),
    }),
    [embedded, paths, router]
  );
}

/**
 * The open channel's name; #general without one. From the route segment, or from the query when
 * embedded. Next has decoded either, and channel names have nothing to encode.
 */
export function useSpaceChatRouteChannel() {
  const { embedded } = React.useContext(SpaceChatNavigationContext);
  const params = useParams<{ channel?: string | string[] }>();
  const search = useSearchParams();
  const raw = embedded
    ? search?.get(CHAT_CHANNEL_PARAM)
    : Array.isArray(params?.channel)
      ? params.channel[0]
      : params?.channel;
  return raw ? raw.toLowerCase() : GENERAL_CHANNEL;
}

type ChatLinkProps = React.ComponentPropsWithoutRef<'a'> & { href: string };

/** A link inside the Chat tab: a Next link on the route, a history push when embedded. */
export function SpaceChatLink({ href, onClick, ...rest }: ChatLinkProps) {
  const { embedded } = React.useContext(SpaceChatNavigationContext);
  if (!embedded) return <Link href={href} onClick={onClick} {...rest} />;
  return (
    <a
      href={href}
      onClick={event => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        pushEmbeddedChat(href);
      }}
      {...rest}
    />
  );
}
