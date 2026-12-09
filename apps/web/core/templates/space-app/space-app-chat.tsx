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

const SpaceChatTab = dynamic(() => import('~/partials/space-chat/space-chat-tab').then(m => m.SpaceChatTab));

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

/** Opens the chat on #general as a new history entry, so Back returns to the app's tab. */
export function openSpaceAppChat() {
  if (closing) return;
  pushEmbeddedChat(spaceAppChatHref(window.location.href, true));
}

/** Set while a close steps back: until its popstate, the URL and depth still read as open. */
let closing = false;

/**
 * Closes the chat, then calls `then`. Steps back past the chat's own entries first, so Back from
 * the next app tab never reopens the chat; they stay as Forward entries. Ignored while a close is
 * under way, so a double tap can't step back twice and leave the app.
 */
export function closeSpaceAppChat(then: () => void) {
  if (closing) return;
  const finish = () => {
    closing = false;
    // A chat opened from a link has no app entry below it: clear the chat from this one.
    if (new URL(window.location.href).searchParams.get('tab') === SPACE_APP_CHAT_TAB) {
      window.history.replaceState(null, '', spaceAppChatHref(window.location.href, false));
    }
    then();
  };
  const depth = embeddedChatDepth();
  if (depth === 0) return finish();
  closing = true;
  window.addEventListener('popstate', finish, { once: true });
  window.history.go(-depth);
}

export interface SpaceAppChat {
  /** The linked Gaia DAO space whose chat this is. */
  readonly gaiaSpaceId: string;
  readonly open: boolean;
  readonly badge: string | null;
  readonly openChat: () => void;
  /** Leaves the chat (see `closeSpaceAppChat`), then calls `then` to select the app's tab. */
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

  const value = React.useMemo<SpaceAppChat | null>(
    () =>
      shown
        ? {
            gaiaSpaceId,
            open,
            badge,
            openChat: openSpaceAppChat,
            closeChat: closeSpaceAppChat,
          }
        : null,
    [badge, gaiaSpaceId, open, shown]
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
  const paths = React.useMemo(() => embeddedSpaceChatPaths(pathname, SPACE_APP_CHAT_TAB), [pathname]);
  return (
    <section
      aria-label="Chat"
      data-space-app-chat
      className="mx-auto max-w-[1200px] px-6 pt-7 mobile:px-4 [&~main]:hidden"
    >
      <SpaceChatNavigationProvider paths={paths}>
        <SpaceChatTab spaceId={gaiaSpaceId} />
      </SpaceChatNavigationProvider>
    </section>
  );
}
