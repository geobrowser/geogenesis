'use client';

import * as Popover from '@radix-ui/react-popover';

import * as React from 'react';

import cx from 'classnames';
import { AnimatePresence, motion, useAnimation } from 'framer-motion';
import { useAtomValue } from 'jotai';

import { browseModeToggled, editModeToggled } from '~/core/analytics';
import { privyUserEmail } from '~/core/auth/privy-email';
import { useDebateSchedule } from '~/core/debates/hooks';
import { useAccessControl } from '~/core/hooks/use-access-control';
import { useGeoProfile } from '~/core/hooks/use-geo-profile';
import { useKeyboardShortcuts } from '~/core/hooks/use-keyboard-shortcuts';
import { usePersonalSpaceId } from '~/core/hooks/use-personal-space-id';
import { useSmartAccount } from '~/core/hooks/use-smart-account';
import { useSpaceId } from '~/core/hooks/use-space-id';
import { geoNotificationsApiUrl } from '~/core/notifications/api';
import { useEditable } from '~/core/state/editable-store';
import { usePendingPersonalSpace } from '~/core/state/pending-personal-space';
import type { SaveVotesPressReason } from '~/core/state/save-votes-prompt';
import type { Profile } from '~/core/types';
import { NavUtils } from '~/core/utils/utils';
import { GeoConnectButton } from '~/core/wallet';
import { useAccountReadiness } from '~/core/wallet/account-readiness';
import { useLogout, usePrivy } from '~/core/wallet/auth-hooks';
import {
  type RememberedIdentity,
  forgetRememberedIdentity,
  readRememberedIdentity,
  rememberIdentity,
} from '~/core/wallet/remembered-identity';
import { useWalletStall } from '~/core/wallet/use-wallet-stall';
import { navbarAccountState } from '~/core/wallet/wallet-stall';

import { Avatar } from '~/design-system/avatar';
import { Button, PILL_BUTTON_SECONDARY_CLASS_NAME } from '~/design-system/button';
import { FallbackImage } from '~/design-system/fallback-image';
import { BulkEdit } from '~/design-system/icons/bulk-edit';
import { EyeSmall } from '~/design-system/icons/eye-small';
import { Menu } from '~/design-system/menu';
import { PrefetchLink as Link } from '~/design-system/prefetch-link';
import { Skeleton } from '~/design-system/skeleton';
import { Toggle } from '~/design-system/toggle';

import { OwnScheduleModal } from '~/partials/availability/own-schedule-modal';
import { EditModeToggleTip, useEditModeToggleTip } from '~/partials/hints/edit-mode-toggle-tip';
import { EmailSettingsDialog } from '~/partials/notifications/email-settings-dialog';
import { EditProfileDialog } from '~/partials/profile/edit-profile-dialog';

import { useCreateEntityActions } from '../create-entity/use-create-entity-actions';
import { avatarAtom } from '../onboarding/onboarding-atoms';
import { EmailSettingsMenuItem } from './email-settings-menu-item';

function useUser() {
  const { state, address } = useAccountReadiness();
  const { smartAccount, error } = useSmartAccount();
  const { profile, isLoading: isLoadingProfile } = useGeoProfile(address ?? undefined);

  return {
    isLoading: state === 'restoring' || isLoadingProfile,
    address: address ?? undefined,
    signingAddress: smartAccount?.account.address,
    profile,
    error,
  };
}

/** Who the navbar shows while the account is still resolving. */
type HeldIdentity = { address: `0x${string}`; profile: Pick<Profile, 'name' | 'avatarUrl'> | null };

const MOBILE_NAVBAR_QUERY = '(max-width: 639px)';

function subscribeToMobileNavbar(onStoreChange: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};

  const mediaQuery = window.matchMedia(MOBILE_NAVBAR_QUERY);
  mediaQuery.addEventListener('change', onStoreChange);
  return () => mediaQuery.removeEventListener('change', onStoreChange);
}

function getMobileNavbarSnapshot() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(MOBILE_NAVBAR_QUERY).matches
  );
}

function getServerMobileNavbarSnapshot() {
  return false;
}

function useIsMobileNavbar() {
  return React.useSyncExternalStore(subscribeToMobileNavbar, getMobileNavbarSnapshot, getServerMobileNavbarSnapshot);
}

const PROFILE_MENU_ACTION_CLASS =
  'flex w-full items-center px-3 py-2.5 text-left font-[family-name:var(--font-calibre)] text-[1rem] leading-[0.9375rem] font-medium tracking-[-0.03125rem] text-text not-italic transition-colors hover:bg-bg focus-visible:bg-bg focus-visible:outline-none mobile:min-h-11';
// The debates app's side panel (`panel`): the browser app's account button and menu.
const PANEL_MENU_ACTION_CLASS =
  'flex min-h-9 w-full items-center rounded-lg px-2.5 py-2 text-left text-[14px] leading-5 font-medium tracking-[-0.01em] text-[#050608] transition-colors duration-[120ms] hover:bg-[#f3f4f6] focus-visible:bg-[#f3f4f6] focus-visible:outline-none active:bg-[#e5e7eb] debates-phone:min-h-11';
const PANEL_MENU_CLASS =
  'w-60 max-w-[calc(100vw-16px)] rounded-xl border-[rgba(0,0,0,0.032)] p-1 font-redesign shadow-[0_12px_32px_rgba(15,15,15,0.12),0_2px_8px_rgba(15,15,15,0.05)]';
const PROFILE_MENU_DIVIDED_ACTION_CLASS = cx(PROFILE_MENU_ACTION_CLASS, 'border-t border-grey-02');

type NavbarActionsProps = {
  /**
   * The debate feed's phone bar (GEO-3415): the same account states and profile menu, with the smaller
   * Log in pill and a 44px avatar target at every phone width rather than only below 640px.
   */
  compact?: boolean;
  /** Where a sign-in from here was started, for its analytics; the navbar's own when left out. */
  signInComponent?: SaveVotesPressReason;
  /**
   * The debates app's account slot: the browser app's button (avatar, name, "…") from 900px and its
   * avatar alone below, with edit mode and the Create items in the menu at every width.
   */
  panel?: boolean;
};

export function NavbarActions({ compact = false, signInComponent, panel = false }: NavbarActionsProps = {}) {
  const [open, onOpenChange] = React.useState(false);
  const [isEditProfileOpen, setIsEditProfileOpen] = React.useState(false);
  // Mounted from the first open onward rather than always: the dialog's hooks read
  // the person entity, and a publish outlives the close, so unmounting it midway
  // would drop the success write-back to the navbar avatar.
  const [hasOpenedEditProfile, setHasOpenedEditProfile] = React.useState(false);
  const [isScheduleOpen, setIsScheduleOpen] = React.useState(false);
  // Deferred like the dialog above: the week grid is only built once somebody asks for it.
  const [hasOpenedSchedule, setHasOpenedSchedule] = React.useState(false);
  const avatarTriggerRef = React.useRef<HTMLButtonElement>(null);
  const [isEmailSettingsOpen, setIsEmailSettingsOpen] = React.useState(false);

  const {
    isLoading: isUserLoading,
    profile: resolvedProfile,
    address: resolvedAddress,
    signingAddress,
    error: smartAccountError,
  } = useUser();
  const { personalSpaceId } = usePersonalSpaceId();
  const { isPending, topicId } = usePendingPersonalSpace();
  const pendingAvatar = useAtomValue(avatarAtom);
  const { user, authenticated, ready: privyReady } = usePrivy();
  // Signed in with no smart account is not signed out (GEO-3245): Log in does nothing for it.
  const walletStall = useWalletStall({ authenticated, address: signingAddress, error: smartAccountError });
  // The compact bar only exists on phones, so it always takes the phone layout: the edit mode toggle
  // in the menu, not beside the avatar, even between 640px and the bar's 767px edge.
  const isMobileNavbar = useIsMobileNavbar() || compact || panel;
  const actionClass = panel ? PANEL_MENU_ACTION_CLASS : PROFILE_MENU_ACTION_CLASS;
  const dividedActionClass = panel ? PANEL_MENU_ACTION_CLASS : PROFILE_MENU_DIVIDED_ACTION_CLASS;
  const spaceId = useSpaceId();
  const { canCreateInSpace, createEntity, createProperty, createSpace } = useCreateEntityActions(spaceId);
  // Cleanup is registered once at the app root (useGeoLogoutCleanup); here we
  // only trigger the logout.
  const { logout } = useLogout();
  // Read here as well as inside the modal so the week is usually cached by the time the menu is
  // opened. The modal holds the grid back until this answers, so a slow read costs a moment of
  // "Loading your schedule" rather than a wrong one.
  useDebateSchedule();

  // A re-resolve mid-session (see below) would swap the avatar for the skeleton, unmounting the node
  // the dialogs below return focus to. The last resolved identity stands in for that window. It is
  // null on a cold start, which the remembered identity below covers instead.
  const lastIdentity = React.useRef<HeldIdentity | null>(null);
  React.useEffect(() => {
    if (!isUserLoading && resolvedAddress)
      lastIdentity.current = { address: resolvedAddress, profile: resolvedProfile };
  }, [isUserLoading, resolvedAddress, resolvedProfile]);

  // A cold start has no last identity, so it used to wait for Privy (4–5s for many readers) behind the
  // skeleton. Whoever this browser last showed stands in instead, while a Privy session is stored and
  // until Privy says otherwise. Read after mount, so the server render and hydration still agree.
  const [remembered, setRemembered] = React.useState<RememberedIdentity | null>(null);
  React.useEffect(() => setRemembered(readRememberedIdentity()), []);
  React.useEffect(() => {
    if (privyReady && !authenticated) {
      forgetRememberedIdentity();
      setRemembered(null);
      return;
    }
    if (!authenticated || isUserLoading || !resolvedAddress) return;
    rememberIdentity({
      address: resolvedAddress,
      name: resolvedProfile?.name ?? null,
      avatarUrl: resolvedProfile?.avatarUrl ?? null,
    });
  }, [privyReady, authenticated, isUserLoading, resolvedAddress, resolvedProfile]);
  // Only before Privy answers, or for the same person it then names: never someone else's avatar.
  const rememberedHeld: HeldIdentity | null =
    remembered &&
    (!privyReady || (authenticated && resolvedAddress?.toLowerCase() === remembered.address.toLowerCase()))
      ? { address: remembered.address, profile: { name: remembered.name, avatarUrl: remembered.avatarUrl } }
      : null;

  // The navbar's own content is swapped inside one stable tree rather than being
  // returned from competing branches. Returning a `<div>` from one branch and a
  // fragment from another changes the root element's type, which makes React
  // unmount the whole subtree — taking the dialog with it. `isUserLoading` can flip
  // back to true mid-session (a Privy restart restores the session again, or the
  // profile re-resolves), and remounting
  // `useEditProfile` under an in-flight write loses its staged rows: nothing to
  // reopen on failure, nothing to roll back, and the rows stranded in the space.
  // The keys hold each slot's identity as the content beside it changes.
  const navbarContent = (() => {
    const held = isUserLoading ? (lastIdentity.current ?? rememberedHeld) : null;
    const address = resolvedAddress ?? held?.address;
    const profile = resolvedProfile ?? held?.profile;

    const state = navbarAccountState({
      authenticated,
      isLoading: isUserLoading,
      hasAddress: Boolean(address),
      hasHeldIdentity: Boolean(held),
      stalled: walletStall.stalled,
    });

    const reconnectButton = (
      <Button
        variant="secondary"
        className={PILL_BUTTON_SECONDARY_CLASS_NAME}
        onClick={walletStall.reconnect}
        disabled={walletStall.reconnecting}
        title="Your account didn’t finish loading"
      >
        {walletStall.reconnecting ? 'Reconnecting…' : 'Reconnect'}
      </Button>
    );

    if (state === 'stalled') {
      return (
        <div key="navbar-content" className="flex items-center gap-4">
          {reconnectButton}
        </div>
      );
    }

    if (state === 'loading') {
      if (panel) return <PanelAccountSkeleton key="navbar-content" />;
      return (
        <div key="navbar-content" className="flex items-center gap-4">
          {!isMobileNavbar ? <Skeleton className="h-7 w-[66px]" radius="rounded-full" /> : null}
          <Skeleton className="h-7 w-7 mobile:h-11 mobile:w-11" radius="rounded-full" />
        </div>
      );
    }

    if (state === 'signed_out' || !address) {
      return <GeoConnectButton key="navbar-content" compact={compact} component={signInComponent} />;
    }

    // Optimistic identity: while the personal space is being created in the
    // background, show the avatar the user just picked and link the menu item to
    // the navigable `pending:` page until the real spaceId resolves.
    const avatarValue = profile?.avatarUrl || (isPending ? pendingAvatar : '');
    const personalHref = personalSpaceId
      ? NavUtils.toSpace(personalSpaceId)
      : isPending && topicId
        ? `/space/pending/${topicId}`
        : null;
    const displayName = profile?.name?.trim() || shortAddress(address);
    const email = privyUserEmail(user);
    const identityDetail = email ?? address;

    return (
      <div
        key="navbar-content"
        className={panel ? 'flex min-w-0 flex-1 flex-wrap items-center gap-2' : 'flex items-center gap-4'}
      >
        {walletStall.stalled ? reconnectButton : null}
        <ModeToggle
          menuActionClass={dividedActionClass}
          isMobile={isMobileNavbar}
          isProfileMenuOpen={open}
          spaceId={spaceId}
          // The app navbar stays mounted under the compact bar and already owns ⌘E; a second
          // listener would toggle once but report it twice.
          registerShortcut={!compact}
        >
          {({ navbar, menu }) => (
            <>
              {navbar}

              <Menu
                asChild
                trigger={
                  // The avatar stays 28px; the actual trigger grows to 44px on a phone. This menu is the
                  // only way to a profile, personal space or sign out on mobile, which it had no way to
                  // reach at all until this change. Not applied to the rest of the row: those controls
                  // were already on phones and belong to GEO-2970's sweep.
                  <button
                    type="button"
                    data-account-button={panel ? '' : undefined}
                    className={
                      panel
                        ? PANEL_ACCOUNT_BUTTON_CLASS
                        : cx('flex items-center justify-center p-0', compact ? 'h-11 w-11' : 'mobile:h-11 mobile:w-11')
                    }
                  >
                    {/* The trigger is an image and nothing else: `FallbackImage` has an empty alt and
                        `Avatar` carries no label, so Radix's button announced as nothing at all. It is
                        the only way to a profile, personal space or sign out on a phone. Named the way
                        the debates button beside it is. */}
                    <span className="sr-only">Open profile menu</span>
                    <div className={cx('relative overflow-hidden rounded-full', panel ? 'size-8 shrink-0' : 'h-7 w-7')}>
                      {avatarValue ? (
                        <FallbackImage value={avatarValue} sizes={panel ? '32px' : '28px'} className="object-cover" />
                      ) : (
                        <Avatar value={address} size={panel ? 32 : 28} />
                      )}
                    </div>
                    {panel ? (
                      <>
                        <span className="min-w-0 flex-1 truncate debates-phone:hidden">{displayName}</span>
                        <PanelEllipsis />
                      </>
                    ) : null}
                  </button>
                }
                open={open}
                onOpenChange={onOpenChange}
                triggerRef={avatarTriggerRef}
                sideOffset={panel ? 8 : 12}
                align={panel ? 'start' : undefined}
                // No `mobile:w-[322px]`. A fixed 322 does not fit a 320px viewport once `Menu` takes its 8px
                // collision padding on each side, and Radix repositions fixed-width content rather than
                // shrinking it, so the menu was clipped. The base width is already viewport-calculated
                // with 322 as a maximum, which is what phones want.
                className={panel ? PANEL_MENU_CLASS : 'w-[calc(100vw-16px)] max-w-[322px] rounded-[20px]'}
              >
                <IdentityHeader
                  address={address}
                  avatarValue={avatarValue}
                  displayName={displayName}
                  detail={identityDetail}
                  href={personalHref}
                  onNavigate={() => onOpenChange(false)}
                  panel={panel}
                />
                {personalSpaceId && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      setHasOpenedEditProfile(true);
                      setIsEditProfileOpen(true);
                    }}
                    className={dividedActionClass}
                  >
                    Edit profile
                  </button>
                )}
                {menu}
                {isMobileNavbar && canCreateInSpace ? (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      createEntity();
                    }}
                    className={dividedActionClass}
                  >
                    Create new entity
                  </button>
                ) : null}
                {isMobileNavbar && canCreateInSpace ? (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      createProperty();
                    }}
                    className={dividedActionClass}
                  >
                    Create new property
                  </button>
                ) : null}
                {isMobileNavbar ? (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      createSpace();
                    }}
                    className={dividedActionClass}
                  >
                    Create new space
                  </button>
                ) : null}
                {/* Not gated on `personalSpaceId` the way Edit profile is: that one publishes into the
                    personal space, while a schedule is stored in geo-chat against the Privy account
                    (`debateQueryKeys.schedule`), which everyone signed in has. */}
                <button
                  type="button"
                  data-geo-analytics-label="Profile menu set my schedule"
                  data-geo-analytics-intent="open_debate_schedule"
                  onClick={() => {
                    onOpenChange(false);
                    setHasOpenedSchedule(true);
                    setIsScheduleOpen(true);
                  }}
                  className={dividedActionClass}
                >
                  Set my schedule
                </button>
                {/* GEO-3392. Needs a personal space to register against, and the service configured. */}
                {personalSpaceId && geoNotificationsApiUrl() ? (
                  <EmailSettingsMenuItem
                    className={dividedActionClass}
                    onOpen={() => {
                      onOpenChange(false);
                      setIsEmailSettingsOpen(true);
                    }}
                  />
                ) : null}
                {/* Sign out keeps its own group below the divider — the destructive action
                  stays alone at the bottom where people expect it. */}
                <div className={panel ? 'mt-1 border-t border-[#e5e7eb] pt-1' : 'border-t border-grey-02'}>
                  <button type="button" onClick={logout} className={actionClass}>
                    {panel ? 'Log out' : 'Sign out'}
                  </button>
                </div>
              </Menu>
            </>
          )}
        </ModeToggle>
      </div>
    );
  })();

  return (
    <>
      {navbarContent}
      {hasOpenedEditProfile ? (
        <EditProfileDialog key="edit-profile-dialog" open={isEditProfileOpen} onOpenChange={setIsEditProfileOpen} />
      ) : null}
      {/* `openerRef` is the avatar, not the item that was clicked: that item unmounts with the
          popover on the same click, leaving no live node for the dialog to return focus to. */}
      {isEmailSettingsOpen ? (
        <EmailSettingsDialog
          entry="account_menu"
          onClose={() => setIsEmailSettingsOpen(false)}
          openerRef={avatarTriggerRef}
        />
      ) : null}
      {hasOpenedSchedule ? (
        <OwnScheduleModal
          key="availability-modal"
          open={isScheduleOpen}
          onOpenChange={setIsScheduleOpen}
          openerRef={avatarTriggerRef}
          surface="navbar"
        />
      ) : null}
    </>
  );
}

function IdentityHeader({
  address,
  avatarValue,
  displayName,
  detail,
  href,
  onNavigate,
  panel = false,
}: {
  address: `0x${string}`;
  avatarValue: string;
  displayName: string;
  detail: string;
  href: string | null;
  onNavigate: () => void;
  panel?: boolean;
}) {
  const boxClass = panel
    ? 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-[#f3f4f6] focus-visible:bg-[#f3f4f6]'
    : 'flex w-full flex-col items-start gap-3 px-3 py-2.5 transition-colors hover:bg-bg focus-visible:bg-bg';
  const textClass = panel
    ? 'text-[14px] leading-5 font-medium tracking-[-0.01em]'
    : 'font-[family-name:var(--font-calibre)] text-[1rem] leading-5 font-medium tracking-[-0.03125rem] not-italic';
  const content = (
    <>
      <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-full">
        {avatarValue ? (
          <FallbackImage value={avatarValue} sizes="32px" className="object-cover" />
        ) : (
          <Avatar value={address} size={32} />
        )}
      </div>
      <div className="min-w-0">
        <p className={cx('truncate text-text', textClass)}>{displayName}</p>
        <p className={cx('truncate text-grey-04', textClass)}>{detail}</p>
      </div>
    </>
  );

  if (href) {
    return (
      <Link href={href} onClick={onNavigate} className={cx(boxClass, 'focus-visible:outline-none')}>
        {content}
      </Link>
    );
  }

  return (
    <div
      className={
        panel ? 'flex w-full items-center gap-2.5 px-2.5 py-2' : 'flex w-full flex-col items-start gap-3 px-3 py-2.5'
      }
    >
      {content}
    </div>
  );
}

// The browser app's `SidebarProfileBtn`, and on a phone its avatar alone in a 44px target.
const PANEL_ACCOUNT_BUTTON_CLASS =
  'flex min-h-12 w-full min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-left text-[14px] font-medium tracking-[-0.015em] text-[#050608] transition-[background-color,scale] duration-150 hover:bg-[#f3f4f6] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text active:scale-[0.97] active:bg-[#e5e7eb] motion-reduce:transition-none debates-phone:size-11 debates-phone:min-h-0 debates-phone:flex-none debates-phone:justify-center debates-phone:rounded-full debates-phone:p-0';

/** The browser app's quiet placeholder, until the account answers. */
export function PanelAccountSkeleton() {
  return (
    <div
      aria-hidden
      data-account-skeleton
      className="h-12 w-full rounded-[10px] bg-[#f3f4f6] opacity-60 debates-phone:size-8 debates-phone:rounded-full"
    />
  );
}

function PanelEllipsis() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      width={16}
      height={16}
      fill="currentColor"
      className="shrink-0 text-[#1a1f29] debates-phone:hidden"
    >
      <circle cx="5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19" cy="12" r="1.75" />
    </svg>
  );
}

function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

const shake = [7, -8.4, 6.3, -10, 8.4, -4.4, 0];

const variants = {
  shake: {
    x: shake,
    transition: {
      duration: 0.15,
      type: 'keyframes' as const,
    },
  },
};

const MotionPopoverContent = motion.create(Popover.Content);

type ModeToggleSlots = {
  navbar: React.ReactNode;
  menu: React.ReactNode;
};

function ModeToggle({
  isMobile,
  isProfileMenuOpen,
  spaceId,
  registerShortcut = true,
  menuActionClass,
  children,
}: {
  isMobile: boolean;
  isProfileMenuOpen: boolean;
  spaceId: string | null | undefined;
  registerShortcut?: boolean;
  menuActionClass: string;
  children: (slots: ModeToggleSlots) => React.ReactNode;
}) {
  const controls = useAnimation();
  const { editable, setEditable } = useEditable();

  const { canEdit: canUserEdit, isLoading: isLoadingAccessControl } = useAccessControl(spaceId ?? '');

  React.useEffect(() => {
    // If a user doesn't have edit access on the page, make sure we set the toggle
    // state to false. This can happen if a user is in edit mode in a space they
    // have edit access in, then they navigate to a space they don't have edit
    // access in.
    if (!isLoadingAccessControl && !canUserEdit) {
      setEditable(false);
    }
  }, [canUserEdit, isLoadingAccessControl, setEditable]);

  const [attemptCount, setAttemptCount] = React.useState(0);
  const [showEditAccessTooltip, setShowEditAccessTooltip] = React.useState(false);
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  const { open: editModeTipOpen, dismiss: dismissEditModeTip, isActive: editModeTipActive } = useEditModeToggleTip();

  React.useEffect(() => {
    if (!isMobile || isProfileMenuOpen) return;

    // Attempts and feedback describe one interaction with the open profile menu.
    // Carrying either across closes makes the next session start halfway through
    // the two-attempt flow, or immediately restores a tooltip the user dismissed.
    setAttemptCount(0);
    setShowEditAccessTooltip(false);
  }, [isMobile, isProfileMenuOpen]);

  const onToggle = React.useCallback(() => {
    if (!spaceId) {
      setEditable(false);
      return;
    }

    if (isLoadingAccessControl && !editable) {
      return;
    }

    // If they are signed in and not an editor, shake the toggle to indicate that they can't edit,
    // otherwise toggle the edit mode. Only handle shaking and attempt logic in the context of a space.
    if (!canUserEdit) {
      if (editable) {
        // Make sure they can always escape edit mode
        setEditable(false);
        browseModeToggled(modeToggleProperties(spaceId, 'no_edit_access'));
        return;
      }

      // The shortcut stays global so editors can use it while the mobile menu is
      // closed, but denied feedback belongs to the visible menu session. Hidden
      // attempts must not prime a tooltip that appears the next time it opens.
      if (isMobile && !isProfileMenuOpen) {
        setAttemptCount(0);
        setShowEditAccessTooltip(false);
        return;
      }

      controls.start('shake');

      // Allow the user two attempts to toggle edit mode before showing the tooltip.
      if (attemptCount > 0 && !editModeTipActive) {
        setShowEditAccessTooltip(true);
        setAttemptCount(0);
      } else setAttemptCount(attemptCount => attemptCount + 1);
    } else {
      dismissEditModeTip();
      const nextEditable = !editable;
      setEditable(nextEditable);
      if (nextEditable) {
        editModeToggled(modeToggleProperties(spaceId, 'navbar_toggle'));
      } else {
        browseModeToggled(modeToggleProperties(spaceId, 'navbar_toggle'));
      }
    }
  }, [
    canUserEdit,
    controls,
    dismissEditModeTip,
    editable,
    setEditable,
    attemptCount,
    spaceId,
    isLoadingAccessControl,
    editModeTipActive,
    isMobile,
    isProfileMenuOpen,
  ]);

  const memoizedShortcuts = React.useMemo(
    () =>
      registerShortcut
        ? [
            // Toggle edit mode when ⌘ + e is pressed
            {
              key: 'e',
              callback: onToggle,
            },
          ]
        : [],
    [onToggle, registerShortcut]
  );

  useKeyboardShortcuts(memoizedShortcuts);

  if (!spaceId) {
    // Only show toggle on pages that are editable
    return children({ navbar: null, menu: null });
  }

  const navbarLabel = editable ? 'Switch to browse mode' : 'Switch to edit mode';
  const menuLabel = `Edit mode ${editable ? 'on' : 'off'}`;
  const toggle = (
    <Popover.Root open={showEditAccessTooltip} onOpenChange={setShowEditAccessTooltip}>
      <Popover.Anchor asChild>
        <motion.button
          type="button"
          ref={toggleRef}
          onClick={onToggle}
          data-testid="edit-toggle"
          data-mode-toggle-placement={isMobile ? 'profile-menu' : 'navbar'}
          aria-label={isMobile ? menuLabel : navbarLabel}
          role={isMobile ? 'switch' : undefined}
          aria-checked={isMobile ? editable : undefined}
          aria-pressed={isMobile ? undefined : editable}
          animate={controls}
          variants={variants}
          className={
            isMobile ? cx(menuActionClass, 'justify-between') : 'rounded-[47px] p-0 focus-visible:outline-none'
          }
        >
          {isMobile ? (
            <>
              <span>{menuLabel}</span>
              <Toggle checked={editable} data-testid="edit-mode-switch-visual" />
            </>
          ) : (
            <ModeToggleTrack editable={editable} showEditAccessTooltip={showEditAccessTooltip} />
          )}
        </motion.button>
      </Popover.Anchor>
      <Popover.Portal>
        <AnimatePresence mode="popLayout">
          {showEditAccessTooltip && (
            <MotionPopoverContent
              className="z-1001 max-w-[164px] origin-top-right rounded bg-text p-2 text-white shadow-button focus:outline-hidden"
              side="bottom"
              align="end"
              alignOffset={-8}
              sideOffset={16}
              initial={{ opacity: 0, scale: 0.95, y: -10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -10 }}
              transition={{
                type: 'spring',
                duration: 0.15,
                bounce: 0,
              }}
            >
              <h1 className="text-center text-breadcrumb">You don’t have edit access in this space</h1>
              <Popover.Arrow />
            </MotionPopoverContent>
          )}
        </AnimatePresence>
      </Popover.Portal>
    </Popover.Root>
  );

  return children({
    navbar: isMobile ? null : (
      <>
        {toggle}
        <EditModeToggleTip open={editModeTipOpen} dismiss={dismissEditModeTip} anchorRef={toggleRef} />
      </>
    ),
    menu: isMobile ? toggle : null,
  });
}

function ModeToggleTrack({ editable, showEditAccessTooltip }: { editable: boolean; showEditAccessTooltip: boolean }) {
  return (
    <span className="relative flex h-7 w-[66px] shrink-0 items-center justify-between rounded-[47px] bg-divider p-1">
      <motion.span
        aria-hidden
        initial={false}
        animate={{ x: editable ? 30 : 0 }}
        transition={{
          duration: 0.5,
          type: 'spring',
          bounce: 0,
        }}
        className="pointer-events-none absolute top-1 left-1 z-0 h-5 w-7 rounded-[44px] bg-white shadow-dropdown"
      />
      <span className="relative z-10 flex h-5 w-7 items-center justify-center rounded-[44px]">
        <span className={cx('transition-colors duration-300', !editable ? 'text-text' : 'text-grey-03')}>
          <EyeSmall />
        </span>
      </span>
      <span className="relative z-10 flex h-5 w-7 items-center justify-center rounded-[44px]">
        <span
          className={cx(
            'transition-colors duration-300',
            showEditAccessTooltip ? 'text-red-01' : editable ? 'text-text' : 'text-grey-03'
          )}
        >
          <BulkEdit />
        </span>
      </span>
    </span>
  );
}

function modeToggleProperties(spaceId: string, trigger: string) {
  return {
    space_id: spaceId,
    toggle_trigger: trigger,
  };
}
