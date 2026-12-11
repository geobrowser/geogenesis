'use client';

import * as React from 'react';

import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';

import { spaceUnreadCount, unreadLabel } from '~/core/space-chat/channels';
import { useSpaceChatRooms } from '~/core/space-chat/hooks';
import {
  CHAT_CHANNEL_PARAM,
  SpaceChatNavigationProvider,
  embeddedChatDepth,
  embeddedSpaceChatPaths,
  pushEmbeddedChat,
} from '~/core/space-chat/navigation';
import { useFeatureFlag } from '~/core/state/feature-flags';

const loadSpaceChatTab = () => import('~/partials/space-chat/space-chat-tab');
const SpaceChatTab = dynamic(() => loadSpaceChatTab().then(m => m.SpaceChatTab));

/** The `?tab=` value of a space app's Chat tab. */
export const SPACE_APP_CHAT_TAB = 'chat';

/** `href` with the Chat tab open (on #general) or closed; other params kept. */
export function spaceAppChatHref(href: string, open: boolean): string {
  const url = new URL(href);
  url.searchParams.delete(CHAT_CHANNEL_PARAM);
  url.searchParams.delete('message');
  if (open) url.searchParams.set('tab', SPACE_APP_CHAT_TAB);
  else url.searchParams.delete('tab');
  return url.toString();
}

/** How long a close waits for its traversal before giving up. */
export const CLOSE_TIMEOUT_MS = 3_000;

/**
 * One provider's open/close. Opening pushes an entry, so Back returns to the app's tab. Closing
 * steps back past the chat's entries so Back never reopens it, then calls `then`.
 */
export function createSpaceAppChatControls() {
  let pending: { listener: () => void; timer: ReturnType<typeof setTimeout> } | null = null;

  // Drops a pending close without touching the URL.
  const cancel = () => {
    if (!pending) return;
    window.removeEventListener('popstate', pending.listener);
    clearTimeout(pending.timer);
    pending = null;
  };

  // A chat opened from a link has no app entry below it: clear the chat from this one.
  const finish = (then: () => void) => {
    if (new URL(window.location.href).searchParams.get('tab') === SPACE_APP_CHAT_TAB) {
      window.history.replaceState(null, '', spaceAppChatHref(window.location.href, false));
    }
    then();
  };

  return {
    openChat() {
      // Read the live URL, not `open`: a fast second click lands before the router catches up.
      if (pending || embeddedChatDepth() > 0) return;
      if (new URL(window.location.href).searchParams.get('tab') === SPACE_APP_CHAT_TAB) return;
      pushEmbeddedChat(spaceAppChatHref(window.location.href, true));
    },
    /** Ignored while a close is under way, so a double tap can't step back twice. */
    closeChat(then: () => void) {
      if (pending) return;
      const depth = embeddedChatDepth();
      if (depth === 0) return finish(then);
      const path = window.location.pathname;
      // Finish only on the entry the chat opened from; any other landing (another Back or Forward
      // during the close) drops the close.
      const listener = () => {
        const landed = window.location.pathname === path && embeddedChatDepth() === 0;
        cancel();
        if (landed) finish(then);
      };
      pending = { listener, timer: setTimeout(cancel, CLOSE_TIMEOUT_MS) };
      window.addEventListener('popstate', listener);
      window.history.go(-depth);
    },
    dispose: cancel,
  };
}

export interface SpaceAppChat {
  /** The linked Gaia DAO space whose chat this is. */
  readonly gaiaSpaceId: string;
  readonly open: boolean;
  readonly badge: string | null;
  readonly openChat: () => void;
  /** Leaves the chat (see `createSpaceAppChatControls`), then calls `then` to select the app's tab. */
  readonly closeChat: (then: () => void) => void;
}

const SpaceAppChatContext = React.createContext<SpaceAppChat | null>(null);

/**
 * Offers the Chat tab of the app's linked Gaia space to `SpaceAppHeader`. Shown as the Gaia space
 * page shows it: `spaceChat` on, and geo-chat has rooms for the space.
 */
export function SpaceAppChatProvider({ gaiaSpaceId, children }: { gaiaSpaceId: string; children: React.ReactNode }) {
  const enabled = useFeatureFlag('spaceChat');
  const rooms = useSpaceChatRooms(gaiaSpaceId, enabled);
  const open = useSearchParams()?.get('tab') === SPACE_APP_CHAT_TAB;
  const shown = enabled && rooms.data?.supported !== false;
  const badge = rooms.data?.channelsEnabled ? unreadLabel(spaceUnreadCount(rooms.data.rooms)) : null;
  const [controls] = React.useState(createSpaceAppChatControls);
  React.useEffect(() => controls.dispose, [controls]);
  // Fetch the chat's code once its tab shows, so opening it rarely waits.
  React.useEffect(() => {
    if (shown) void loadSpaceChatTab();
  }, [shown]);

  const value = React.useMemo<SpaceAppChat | null>(
    () =>
      shown
        ? {
            gaiaSpaceId,
            open,
            badge,
            openChat: controls.openChat,
            closeChat: controls.closeChat,
          }
        : null,
    [badge, controls, gaiaSpaceId, open, shown]
  );
  return <SpaceAppChatContext.Provider value={value}>{children}</SpaceAppChatContext.Provider>;
}

/** The app's Chat tab, or null when it has none (unlinked, flag off, or no rooms). */
export function useSpaceAppChat(): SpaceAppChat | null {
  return React.useContext(SpaceAppChatContext);
}

/**
 * The linked space's chat, below the header. The app's `<main>` stays mounted but hidden, so its
 * tab state survives; channels and threads stay on the app's URL.
 */
export function SpaceAppChatSection({ gaiaSpaceId }: { gaiaSpaceId: string }) {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? '';
  const paths = React.useMemo(() => embeddedSpaceChatPaths(pathname, SPACE_APP_CHAT_TAB, search), [pathname, search]);
  return (
    <section
      aria-label="Chat"
      data-space-app-chat
      className="mx-auto max-w-[1200px] px-6 pt-7 mobile:px-4 [&~main]:hidden"
    >
      <SpaceChatNavigationProvider paths={paths}>
        {/* Its own boundary: without it the lazy chunk suspends to the route's loading.tsx, which
            swaps the whole space for its skeleton. */}
        <React.Suspense fallback={<SpaceAppChatLoading />}>
          <SpaceChatTab spaceId={gaiaSpaceId} />
        </React.Suspense>
      </SpaceChatNavigationProvider>
    </section>
  );
}

/** The chat's frame while its code loads, sized as the channels view. */
function SpaceAppChatLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading chat"
      className="h-[min(70dvh,720px)] min-h-80 rounded-lg border border-grey-02 bg-white"
    />
  );
}
