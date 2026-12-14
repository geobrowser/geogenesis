'use client';

import * as React from 'react';

import cx from 'classnames';
import dynamic from 'next/dynamic';

import { LobbyReminderReplay } from '~/core/debates/matchmaking/debates-hub-button';
import { useHydrated } from '~/core/hooks/use-hydrated';
import { useGeoConnectLogin } from '~/core/wallet';
import { usePrivy } from '~/core/wallet/auth-hooks';
import { hasPersistedPrivySession } from '~/core/wallet/privy-session';

import { NotificationBell } from '~/partials/notifications/notification-bell';

import { DEBATES_ACCOUNT_HEIGHT_VAR } from './debates-panel';
import { CountBadge, LiveDot } from './debates-phone-head';
import { FindDebateIcon, SearchIcon } from './panel-icons';
import { useHubEntries } from './use-hub-entry';

const NavbarActions = dynamic(
  () => import('~/partials/navbar/navbar-actions').then(m => ({ default: m.NavbarActions })),
  { ssr: false }
);

/** The room the phone's bar keeps free for this at its right end. */
export const DEBATES_ACCOUNT_WIDTH_VAR = '--debates-account-width';

const ICON_BUTTON_CLASS =
  'relative grid h-11 w-9 shrink-0 place-items-center text-[#050608] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text';

/**
 * The account slot: the foot of the side panel from 900px, the right end of the phone's top row
 * below. One instance, always mounted and placed by CSS, like `AccountCluster`: a profile save, an
 * open menu, the bell and the lobby reminder replay live in here, so a route change or a resize
 * moves it and never remounts it.
 */
export function DebatesAccount({
  onSearch,
  onExplore,
  hidden = false,
}: {
  onSearch: () => void;
  /** Explore's own phone row has search and the hub already, and scrolls away with the page. */
  onExplore: boolean;
  hidden?: boolean;
}) {
  const hydrated = useHydrated();
  const { ready, authenticated } = usePrivy();
  const ref = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    const element = ref.current;
    const root = document.documentElement;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const publish = () => {
      root.style.setProperty(DEBATES_ACCOUNT_HEIGHT_VAR, `${element.offsetHeight}px`);
      root.style.setProperty(DEBATES_ACCOUNT_WIDTH_VAR, `${element.offsetWidth}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty(DEBATES_ACCOUNT_HEIGHT_VAR);
      root.style.removeProperty(DEBATES_ACCOUNT_WIDTH_VAR);
    };
  }, []);

  // Signed out only once Privy says so, or at once where no session is stored: no flash of the
  // sign-in button for a returning reader.
  const signedOut = hydrated && !authenticated && (ready || !hasPersistedPrivySession());

  return (
    <div
      ref={ref}
      data-debates-account
      className={cx(
        'z-[51] bg-white font-redesign',
        hidden && 'hidden',
        'debates-wide:fixed debates-wide:bottom-0 debates-wide:left-0 debates-wide:w-[215px] debates-wide:px-3 debates-wide:pb-4',
        // Above the sticky heads (z-60) it sits on.
        'debates-phone:top-0 debates-phone:right-0 debates-phone:z-[61] debates-phone:bg-transparent debates-phone:pr-2',
        onExplore
          ? 'debates-phone:absolute'
          : // The claim page's bar scrolls away above its own sticky back row, so this goes with it.
            'debates-phone:fixed debates-phone:[:root:has([data-claim-page])_&]:absolute'
      )}
    >
      <div
        className={cx(
          'flex items-center gap-1 debates-wide:border-t debates-wide:border-[#cfd5de] debates-wide:pt-3',
          onExplore ? 'debates-phone:h-14' : 'debates-phone:h-11'
        )}
      >
        {onExplore ? null : <PhoneBarActions onSearch={onSearch} />}
        {signedOut ? <SignInPill /> : null}
        {!hydrated ? <PillSkeleton /> : null}
        <div className={cx('flex min-w-0 items-center gap-1', signedOut || !hydrated ? 'hidden' : 'flex-1')}>
          {hydrated ? (
            <>
              <NavbarActions panel />
              {authenticated ? (
                // Before the avatar on a phone, where the avatar is the corner.
                <div className="shrink-0 debates-phone:order-first debates-phone:px-1">
                  <NotificationBell />
                </div>
              ) : null}
              <LobbyReminderReplay />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Search and the hub beside the account on a phone, on the pages that keep the navbar. */
function PhoneBarActions({ onSearch }: { onSearch: () => void }) {
  const { isOpen, findADebate, lobbies } = useHubEntries();
  return (
    <div className="flex items-center debates-wide:hidden">
      <button
        type="button"
        aria-label="Search"
        onClick={onSearch}
        data-geo-analytics-label="Phone head Search"
        data-geo-analytics-intent="open_search"
        className={ICON_BUTTON_CLASS}
      >
        <SearchIcon size={20} />
      </button>
      <button
        type="button"
        data-debates-hub-opener
        aria-label={findADebate.label}
        aria-expanded={isOpen}
        onClick={findADebate.onPress}
        data-geo-analytics-label="Phone head Find a debate"
        data-geo-analytics-intent="toggle_debates_hub"
        className={ICON_BUTTON_CLASS}
      >
        <span className="relative">
          <FindDebateIcon size={20} />
          {findADebate.count > 0 ? <CountBadge count={findADebate.count} /> : lobbies.liveLabel ? <LiveDot /> : null}
        </span>
      </button>
    </div>
  );
}

function SignInPill() {
  const { onLogin } = useGeoConnectLogin('navbar');
  return (
    <button
      type="button"
      onClick={onLogin}
      data-geo-analytics-label="Left nav sign in"
      data-geo-analytics-intent="sign_in"
      className="flex h-10 w-full items-center justify-center rounded-full bg-[#111827] px-4 text-[14px] leading-5 font-semibold whitespace-nowrap text-white transition-[background-color,scale] duration-150 hover:bg-[#1f2937] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text active:scale-[0.97] motion-reduce:transition-none max-[379px]:px-2.5 max-[379px]:text-[13px] debates-phone:h-9 debates-phone:w-auto debates-phone:px-3"
    >
      <span className="debates-phone:hidden">Sign up or login</span>
      <span className="debates-wide:hidden">Log in</span>
    </button>
  );
}

/** The signed-out pill's box, until the browser knows who is here. */
function PillSkeleton() {
  return (
    <div
      aria-hidden
      className="h-10 w-full rounded-full bg-[#f3f4f6] opacity-60 debates-phone:h-9 debates-phone:w-[66px]"
    />
  );
}
