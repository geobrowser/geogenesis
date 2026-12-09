'use client';

import * as React from 'react';

import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';

import { spaceUnreadCount, unreadLabel } from '~/core/space-chat/channels';
import { useSpaceChatRooms } from '~/core/space-chat/hooks';
import { CHAT_CHANNEL_PARAM, SpaceChatNavigationProvider, embeddedSpaceChatPaths } from '~/core/space-chat/navigation';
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

export interface SpaceAppChat {
  /** The linked Gaia DAO space whose chat this is. */
  readonly gaiaSpaceId: string;
  readonly open: boolean;
  readonly badge: string | null;
  readonly openChat: () => void;
  /** Clears the chat from the URL; the app then selects its own tab. */
  readonly closeChat: () => void;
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
            openChat: () => window.history.replaceState(null, '', spaceAppChatHref(window.location.href, true)),
            closeChat: () => window.history.replaceState(null, '', spaceAppChatHref(window.location.href, false)),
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
 * The linked space's chat, rendered by the header below itself. The app's `<main>` after it stays
 * mounted but hidden, so its tab state survives a visit to Chat. Channels and threads stay on the
 * app's URL.
 */
export function SpaceAppChatSection({ gaiaSpaceId }: { gaiaSpaceId: string }) {
  const pathname = usePathname();
  const paths = React.useMemo(() => embeddedSpaceChatPaths(pathname, SPACE_APP_CHAT_TAB), [pathname]);
  return (
    <section aria-label="Chat" className="mx-auto max-w-[1200px] px-6 pt-7 mobile:px-4 [&~main]:hidden">
      <SpaceChatNavigationProvider paths={paths}>
        <SpaceChatTab spaceId={gaiaSpaceId} />
      </SpaceChatNavigationProvider>
    </section>
  );
}
