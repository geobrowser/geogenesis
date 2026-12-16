import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ROOT_SPACE } from '~/core/constants';
import { PRIVY_ACCESS_TOKEN_KEY } from '~/core/wallet/privy-session';
import { REMEMBERED_IDENTITY_KEY } from '~/core/wallet/remembered-identity';

import { NavbarActions } from './navbar-actions';

const address = '0x1234567890abcdef1234567890abcdef12345678';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  saveSchedule: vi.fn(),
  push: vi.fn(),
  openCreateSpaceDialog: vi.fn(),
  setEditable: vi.fn(),
  editable: false,
  canEdit: false,
  profile: {
    name: 'Max',
    avatarUrl: 'ipfs://avatar',
  } as { name: string | null; avatarUrl: string | null } | null,
  personalSpaceId: 'personal-space' as string | null,
  // `ModeToggle` renders only on a space page; null keeps it out of the other suites as before.
  spaceId: null as string | null,
  isMobileNavbar: false,
  isSmartAccountLoading: false,
  hasSmartAccount: true,
  authenticated: true,
  privyReady: true,
  isProfileLoading: false,
  walletStall: { stalled: false, reconnecting: false, reconnect: vi.fn() },
  stallArgs: null as { address: string | null | undefined } | null,
  dialogMounts: 0,
  shortcutCallback: null as (() => void) | null,
  pendingPersonalSpace: { isPending: false, topicId: null as string | null },
  privyUser: {
    id: 'user-a',
    email: { address: 'max@example.com' },
    linkedAccounts: [],
  } as Record<string, unknown> | null,
}));

// The schedule editor reads the viewer's calendars; this suite isn't about them, so geo-chat has them off.
vi.mock('~/core/debates/calendar-hooks', () => ({
  useCalendarConnections: () => ({ disabled: true }),
  useCalendarBusy: () => ({ intervals: undefined }),
}));

vi.mock('~/core/wallet/auth-hooks', () => ({
  useLogout: () => ({ logout: mocks.logout }),
  usePrivy: () => ({ ready: mocks.privyReady, authenticated: mocks.authenticated, user: mocks.privyUser }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock('jotai', () => ({ useAtomValue: () => '' }));

// Stubbed rather than provided: the real `useDebateSchedule` issues a query, which would want a
// QueryClientProvider around every case here. The modal below is the real one, so what is being
// tested is still the navbar wiring the two together.
vi.mock('~/core/debates/hooks', () => ({
  useDebateSchedule: () => ({ blocks: [], isSet: false, isError: false, refetch: vi.fn() }),
  useSaveDebateSchedule: () => ({ mutate: mocks.saveSchedule, isPending: false }),
}));

vi.mock('~/core/hooks/use-smart-account', () => ({
  useSmartAccount: () => ({
    smartAccount: mocks.hasSmartAccount ? { account: { address } } : undefined,
    isLoading: mocks.isSmartAccountLoading,
  }),
}));
// Its timers and telemetry are covered in its own suite; here only what the navbar does with it.
vi.mock('~/core/wallet/use-wallet-stall', () => ({
  useWalletStall: (args: { address: string | null | undefined }) => {
    mocks.stallArgs = args;
    return mocks.walletStall;
  },
}));
vi.mock('~/core/hooks/use-geo-profile', () => ({
  useGeoProfile: () => ({ profile: mocks.profile, isLoading: mocks.isProfileLoading }),
}));
vi.mock('~/core/hooks/use-personal-space-id', () => ({
  usePersonalSpaceId: () => ({ personalSpaceId: mocks.personalSpaceId }),
}));
vi.mock('~/core/state/pending-personal-space', () => ({
  usePendingPersonalSpace: () => mocks.pendingPersonalSpace,
  isPendingPersonalSpaceId: (spaceId: string | null | undefined) => spaceId?.startsWith('pending:') ?? false,
}));
vi.mock('~/core/hooks/use-space-id', () => ({ useSpaceId: () => mocks.spaceId }));
vi.mock('~/core/hooks/use-access-control', () => ({
  useAccessControl: () => ({ canEdit: mocks.canEdit, isLoading: false }),
}));
vi.mock('~/core/hooks/use-keyboard-shortcuts', () => ({
  useKeyboardShortcuts: (shortcuts: Array<{ callback: () => void }>) => {
    mocks.shortcutCallback = shortcuts[0]?.callback ?? null;
  },
}));
vi.mock('~/core/state/editable-store', () => ({
  useEditable: () => ({ editable: mocks.editable, setEditable: mocks.setEditable }),
}));
vi.mock('~/core/id', () => ({ ID: { createEntityId: () => 'new-entity' } }));
vi.mock('~/partials/hints/edit-mode-toggle-tip', () => ({
  EditModeToggleTip: () => null,
  useEditModeToggleTip: () => ({ open: false, dismiss: vi.fn(), isActive: false }),
}));
vi.mock('~/partials/create-space/create-space-state', () => ({
  useOpenCreateSpaceDialog: () => mocks.openCreateSpaceDialog,
}));
vi.mock('~/partials/onboarding/onboarding-atoms', () => ({ avatarAtom: {} }));
// The real dialog pulls in the whole publish chain (which needs an unmocked
// jotai). The navbar's job is only to mount it, so assert on that.
vi.mock('~/partials/profile/edit-profile-dialog', () => ({
  // Counts mounts, not renders. The dialog owns the publish state, so surviving a
  // navbar re-render is not enough — it has to be the *same* component instance.
  EditProfileDialog: ({ open }: { open: boolean }) => {
    React.useEffect(() => {
      mocks.dialogMounts += 1;
    }, []);
    return open ? <div data-testid="edit-profile-dialog" /> : null;
  },
}));
vi.mock('~/core/wallet', () => ({
  GeoConnectButton: ({ compact, component }: { compact?: boolean; component?: string }) => (
    <button data-compact={String(Boolean(compact))} data-component={component}>
      Connect
    </button>
  ),
}));
vi.mock('~/design-system/fallback-image', () => ({
  FallbackImage: ({ value }: { value: string }) => <img src={value} alt="" />,
}));
vi.mock('~/design-system/avatar', () => ({
  // The value goes in an attribute, not the text. A real `Avatar` renders an image; rendering it
  // as text made it part of the trigger's accessible name, so the button announced as "Open profile
  // menu 0x1234…" — a mock artefact that would have sent someone chasing the wrong thing.
  Avatar: ({ value }: { value: string }) => <div data-testid="fallback-avatar" data-value={value} />,
}));
vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({ href, children, ...props }: React.ComponentProps<'a'>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('~/design-system/menu', () => ({
  Menu: ({
    trigger,
    children,
    open,
    onOpenChange,
    className,
    asChild = false,
    triggerRef,
  }: {
    trigger: React.ReactNode;
    children: React.ReactNode;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    className?: string;
    asChild?: boolean;
    triggerRef?: React.RefObject<HTMLButtonElement | null>;
  }) => (
    <div>
      {/* No `aria-label` here on purpose. The mock used to supply one, which meant the real
          trigger could go unnamed and this suite would never notice — the name has to come from
          the component. */}
      {asChild && React.isValidElement(trigger) ? (
        React.cloneElement(trigger as React.ReactElement<React.ComponentPropsWithRef<'button'>>, {
          ref: triggerRef,
          onClick: () => onOpenChange(!open),
        })
      ) : (
        <button ref={triggerRef} onClick={() => onOpenChange(!open)}>
          {trigger}
        </button>
      )}
      {open && (
        <div data-testid="profile-menu" className={className}>
          {children}
        </div>
      )}
    </div>
  ),
}));

describe('NavbarActions profile menu', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    mocks.logout.mockReset();
    mocks.saveSchedule.mockReset();
    mocks.push.mockReset();
    mocks.openCreateSpaceDialog.mockReset();
    mocks.setEditable.mockReset();
    mocks.editable = false;
    mocks.canEdit = false;
    mocks.profile = { name: 'Max', avatarUrl: 'ipfs://avatar' };
    mocks.personalSpaceId = 'personal-space';
    mocks.spaceId = null;
    mocks.isMobileNavbar = false;
    mocks.isSmartAccountLoading = false;
    mocks.hasSmartAccount = true;
    mocks.authenticated = true;
    mocks.privyReady = true;
    mocks.isProfileLoading = false;
    localStorage.clear();
    mocks.walletStall = { stalled: false, reconnecting: false, reconnect: vi.fn() };
    mocks.dialogMounts = 0;
    mocks.shortcutCallback = null;
    mocks.pendingPersonalSpace = { isPending: false, topicId: null };
    mocks.privyUser = {
      id: 'user-a',
      email: { address: 'max@example.com' },
      linkedAccounts: [],
    };
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: mocks.isMobileNavbar,
        media: '(max-width: 639px)',
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );
  });

  it('renders the wider identity layout and personal-space link', async () => {
    const user = userEvent.setup();
    render(<NavbarActions />);

    await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

    // No mobile width override: a fixed 322 does not fit a 320px viewport once `Menu` takes its
    // 8px collision padding each side, and Radix repositions fixed-width content rather than
    // shrinking it. The base is viewport-calculated with 322 as a ceiling, which is what phones
    // want — so the assertion is that the override is gone.
    expect(screen.getByTestId('profile-menu')).toHaveClass('w-[calc(100vw-16px)]', 'max-w-[322px]');
    expect(screen.getByTestId('profile-menu').className).not.toContain('mobile:w-[322px]');
    const identityLink = screen.getByRole('link', { name: /Max max@example\.com/ });
    expect(identityLink).toHaveAttribute('href', '/space/personal-space');
    expect(identityLink).toHaveClass('gap-3', 'px-3', 'py-2.5');
    expect(identityLink.querySelector('.h-8.w-8')).toBeInTheDocument();
    expect(screen.getByText('Max')).toHaveClass(
      'font-[family-name:var(--font-calibre)]',
      'text-[1rem]',
      'leading-5',
      'font-medium',
      'tracking-[-0.03125rem]',
      'not-italic'
    );
    expect(screen.getByText('max@example.com')).toHaveClass(
      'font-[family-name:var(--font-calibre)]',
      'text-[1rem]',
      'leading-5',
      'font-medium',
      'tracking-[-0.03125rem]',
      'not-italic'
    );
    expect(screen.getByRole('button', { name: 'Sign out' })).toHaveClass(
      'px-3',
      'py-2.5',
      'font-[family-name:var(--font-calibre)]',
      'text-[1rem]',
      'leading-[0.9375rem]',
      'font-medium',
      'tracking-[-0.03125rem]',
      'not-italic'
    );
    expect(screen.queryByText('Personal space')).not.toBeInTheDocument();
    expect(screen.getByText('Sign out')).toBeInTheDocument();
  });

  it('panel (the debates app): the name beside the avatar, and everything else in the menu', async () => {
    mocks.spaceId = 'space-a';
    mocks.canEdit = true;
    const user = userEvent.setup();
    render(<NavbarActions panel />);
    // No mode switch beside the button at any width.
    expect(screen.queryByTestId('edit-toggle')).not.toBeInTheDocument();
    const trigger = screen.getByRole('button', { name: /Open profile menu\s*Max/ });

    await user.click(trigger);
    expect(screen.getByRole('link', { name: /Max max@example\.com/ })).toHaveAttribute('href', '/space/personal-space');
    const menu = within(screen.getByTestId('profile-menu'));
    for (const name of [
      'Edit profile',
      'Create new entity',
      'Create new property',
      'Create new space',
      'Set my schedule',
    ]) {
      expect(menu.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(menu.getByRole('switch', { name: 'Edit mode off' })).toBeInTheDocument();
    await user.click(menu.getByRole('button', { name: 'Log out' }));
    expect(mocks.logout).toHaveBeenCalledOnce();
  });

  it('panel: the browser app’s placeholder until the account answers', () => {
    mocks.isSmartAccountLoading = true;
    mocks.hasSmartAccount = false;
    mocks.privyReady = false;
    mocks.authenticated = false;
    localStorage.setItem(PRIVY_ACCESS_TOKEN_KEY, JSON.stringify('token'));
    const { container } = render(<NavbarActions panel />);
    expect(container.querySelector('[data-account-skeleton]')).toBeInTheDocument();
  });

  it('uses identity fallbacks and the pending personal-space destination', async () => {
    mocks.profile = { name: null, avatarUrl: null };
    mocks.personalSpaceId = null;
    mocks.pendingPersonalSpace = { isPending: true, topicId: 'topic-1' };
    mocks.privyUser = { id: 'user-a', linkedAccounts: [] };
    const user = userEvent.setup();
    render(<NavbarActions />);

    await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

    const identityLink = screen.getByRole('link', { name: /0x1234…5678/ });
    expect(identityLink).toHaveAttribute('href', '/space/pending/topic-1');
    expect(within(identityLink).getByText(address, { selector: 'p' })).toBeInTheDocument();
  });

  it('opens the edit profile modal from the menu, above the sign out divider', async () => {
    const user = userEvent.setup();
    render(<NavbarActions />);
    await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

    // Nothing is mounted until it is asked for — a publish outlives the close,
    // so the dialog stays mounted from here on rather than being remounted.
    expect(screen.queryByTestId('edit-profile-dialog')).not.toBeInTheDocument();

    const editProfile = screen.getByRole('button', { name: 'Edit profile' });
    // Each of the three groups — identity, Edit profile, Sign out — is separated
    // by its own rule.
    expect(editProfile).toHaveClass('border-t', 'border-grey-02');
    expect(editProfile.compareDocumentPosition(screen.getByRole('button', { name: 'Sign out' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );

    await user.click(editProfile);

    expect(screen.getByTestId('edit-profile-dialog')).toBeInTheDocument();
    // Opening it closes the menu it was launched from.
    expect(screen.queryByTestId('profile-menu')).not.toBeInTheDocument();
  });

  it('hides edit profile until a personal space exists to publish into', async () => {
    mocks.personalSpaceId = null;
    const user = userEvent.setup();
    render(<NavbarActions />);
    await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

    expect(screen.queryByRole('button', { name: 'Edit profile' })).not.toBeInTheDocument();
  });

  // A publish outlives the modal closing, and `isUserLoading` can flip back to true
  // mid-session — the smart-account query key includes the wallet address, so a tab
  // refocus re-resolves it. Unmounting the dialog there tears down the hook under an
  // in-flight write and strands its staged rows.
  it('keeps the edit profile dialog mounted while the account re-resolves', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<NavbarActions />);
    await user.click(screen.getByRole('button', { name: 'Open profile menu' }));
    await user.click(screen.getByRole('button', { name: 'Edit profile' }));
    expect(screen.getByTestId('edit-profile-dialog')).toBeInTheDocument();

    expect(mocks.dialogMounts).toBe(1);

    rerender(<NavbarActions />);

    // Presence alone is not the guarantee — a remounted dialog is still in the DOM
    // but has lost the staged edit it was holding.
    expect(screen.getByTestId('edit-profile-dialog')).toBeInTheDocument();
    expect(mocks.dialogMounts).toBe(1);
  });

  // The debates-panel banner is dismissed permanently, so this is the entry point that keeps the
  // calendar reachable afterwards.
  it('opens the availability calendar from the menu, between edit profile and sign out', async () => {
    const user = userEvent.setup();
    render(<NavbarActions />);
    await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

    // Deferred like the profile dialog: nothing of the week grid exists until it is asked for.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const setSchedule = screen.getByRole('button', { name: 'Set my schedule' });
    expect(setSchedule).toHaveClass('border-t', 'border-grey-02');
    expect(setSchedule.compareDocumentPosition(screen.getByRole('button', { name: 'Edit profile' }))).toBe(
      Node.DOCUMENT_POSITION_PRECEDING
    );
    expect(setSchedule.compareDocumentPosition(screen.getByRole('button', { name: 'Sign out' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );

    await user.click(setSchedule);

    // The grid itself, not just the dialog shell -- the menu item exists to reach the calendar.
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('group', { name: 'New block mode' })).toBeInTheDocument();
    // Opening it closes the menu it was launched from.
    expect(screen.queryByTestId('profile-menu')).not.toBeInTheDocument();
  });

  it('returns focus to the avatar once the calendar closes', async () => {
    const user = userEvent.setup();
    render(<NavbarActions />);
    const avatar = screen.getByRole('button', { name: 'Open profile menu' });
    await user.click(avatar);
    await user.click(screen.getByRole('button', { name: 'Set my schedule' }));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Not the menu item that opened it -- that unmounted with the menu, and without a live node to
    // return to, focus was dropped on the body.
    expect(document.activeElement).toBe(avatar);
  });

  // `isUserLoading` flips back mid-session, and swapping the avatar for the skeleton under an open
  // dialog leaves nothing to return focus to.
  it('keeps the avatar mounted when the user reloads while the calendar is open', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<NavbarActions />);
    const avatar = screen.getByRole('button', { name: 'Open profile menu' });
    await user.click(avatar);
    await user.click(screen.getByRole('button', { name: 'Set my schedule' }));
    await screen.findByRole('dialog');

    mocks.isSmartAccountLoading = true;
    rerender(<NavbarActions />);

    // The open dialog aria-hides its siblings, so the avatar is asserted on directly.
    expect(avatar.isConnected).toBe(true);

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(document.activeElement).toBe(avatar);
  });

  // The held identity is only for the loading window. Signing out is not one, so it must not keep
  // the avatar on screen.
  it('falls through to the connect button once the account goes away', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<NavbarActions />);
    await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

    mocks.hasSmartAccount = false;
    mocks.authenticated = false;
    rerender(<NavbarActions />);

    expect(screen.getByRole('button', { name: 'Connect' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open profile menu' })).not.toBeInTheDocument();
  });

  // GEO-3245: Privy says signed in, the smart account never resolves. Connect (Log in) does nothing
  // for a signed-in user, so it must never be what they see.
  describe('signed in without an account', () => {
    beforeEach(() => {
      mocks.hasSmartAccount = false;
    });

    it('holds the skeleton, not Connect, while the account is late', () => {
      const { container } = render(<NavbarActions />);

      expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument();
      expect(container.querySelector('[class*="mobile:h-11"]')).not.toBeNull();
    });

    it('offers Reconnect once the wait counts as stalled', async () => {
      mocks.walletStall.stalled = true;
      const user = userEvent.setup();
      render(<NavbarActions />);

      expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Reconnect' }));

      expect(mocks.walletStall.reconnect).toHaveBeenCalledOnce();
    });

    it('cannot be pressed twice while reconnecting', () => {
      mocks.walletStall = { stalled: true, reconnecting: true, reconnect: vi.fn() };
      render(<NavbarActions />);

      expect(screen.getByRole('button', { name: 'Reconnecting…' })).toBeDisabled();
    });

    it('still shows Connect to someone who is signed out', () => {
      mocks.authenticated = false;
      render(<NavbarActions />);

      expect(screen.getByRole('button', { name: 'Connect' })).toBeInTheDocument();
    });
  });

  describe('identified while the signing account is still being built', () => {
    beforeEach(() => {
      mocks.hasSmartAccount = false;
      mocks.privyUser = {
        id: 'user-a',
        email: { address: 'max@example.com' },
        linkedAccounts: [{ type: 'wallet', walletClientType: 'privy', chainType: 'ethereum', address }],
      };
    });

    it('shows who they are at once, not the skeleton', () => {
      render(<NavbarActions />);

      expect(screen.getByRole('button', { name: 'Open profile menu' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument();
    });

    it('keeps the stall watch on the signing account', () => {
      render(<NavbarActions />);

      expect(mocks.stallArgs?.address).toBeUndefined();
    });

    it('offers Reconnect beside them once the wait counts as stalled', () => {
      mocks.walletStall.stalled = true;
      render(<NavbarActions />);

      expect(screen.getByRole('button', { name: 'Reconnect' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Open profile menu' })).toBeInTheDocument();
    });
  });

  // Privy takes 4–5s to start for many readers. Until it does, whoever this browser last showed stands in.
  describe('remembered from the last load', () => {
    const remembered = { address, name: 'Max', avatarUrl: 'ipfs://remembered' };
    const other = '0x00000000000000000000000000000000000000aa';

    beforeEach(() => {
      localStorage.setItem(PRIVY_ACCESS_TOKEN_KEY, JSON.stringify('access-token'));
      localStorage.setItem(REMEMBERED_IDENTITY_KEY, JSON.stringify(remembered));
      mocks.privyReady = false;
      mocks.authenticated = false;
      mocks.hasSmartAccount = false;
      mocks.profile = null;
      mocks.privyUser = null;
    });

    const rememberedAvatar = () => document.querySelector('img[src="ipfs://remembered"]');

    it('shows them before Privy is ready, not the skeleton', () => {
      render(<NavbarActions />);

      expect(screen.getByRole('button', { name: 'Open profile menu' })).toBeInTheDocument();
      expect(rememberedAvatar()).not.toBeNull();
      expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
    });

    it('shows nothing remembered once the browser holds no Privy session', () => {
      localStorage.removeItem(PRIVY_ACCESS_TOKEN_KEY);
      render(<NavbarActions />);

      expect(screen.queryByRole('button', { name: 'Open profile menu' })).not.toBeInTheDocument();
    });

    it('keeps them through the profile load once Privy names the same person', () => {
      const view = render(<NavbarActions />);
      mocks.privyReady = true;
      mocks.authenticated = true;
      mocks.isProfileLoading = true;
      mocks.privyUser = {
        id: 'user-a',
        linkedAccounts: [{ type: 'wallet', walletClientType: 'privy', chainType: 'ethereum', address }],
      };
      view.rerender(<NavbarActions />);

      expect(rememberedAvatar()).not.toBeNull();
    });

    it('never shows them for someone else', () => {
      const view = render(<NavbarActions />);
      mocks.privyReady = true;
      mocks.authenticated = true;
      mocks.isProfileLoading = true;
      mocks.privyUser = {
        id: 'user-b',
        linkedAccounts: [{ type: 'wallet', walletClientType: 'privy', chainType: 'ethereum', address: other }],
      };
      view.rerender(<NavbarActions />);

      expect(rememberedAvatar()).toBeNull();
      expect(screen.queryByRole('button', { name: 'Open profile menu' })).not.toBeInTheDocument();
    });

    it('forgets them when Privy finds no session', () => {
      const view = render(<NavbarActions />);
      mocks.privyReady = true;
      view.rerender(<NavbarActions />);

      expect(screen.getByRole('button', { name: 'Connect' })).toBeInTheDocument();
      expect(localStorage.getItem(REMEMBERED_IDENTITY_KEY)).toBeNull();
    });

    it('remembers who the navbar resolved, for the next load', () => {
      localStorage.removeItem(REMEMBERED_IDENTITY_KEY);
      mocks.privyReady = true;
      mocks.authenticated = true;
      mocks.hasSmartAccount = true;
      mocks.profile = { name: 'Max', avatarUrl: 'ipfs://avatar' };
      render(<NavbarActions />);

      expect(JSON.parse(localStorage.getItem(REMEMBERED_IDENTITY_KEY) ?? 'null')).toEqual({
        address,
        name: 'Max',
        avatarUrl: 'ipfs://avatar',
      });
    });
  });

  // GEO-3415. The debate feed's phone bar reuses these controls at its smaller size.
  describe('compact', () => {
    it('asks for the small Log in, attributed to whoever placed it', () => {
      mocks.hasSmartAccount = false;
      mocks.authenticated = false;
      render(<NavbarActions compact signInComponent="debate_feed_bar" />);

      const connect = screen.getByRole('button', { name: 'Connect' });
      expect(connect).toHaveAttribute('data-compact', 'true');
      expect(connect).toHaveAttribute('data-component', 'debate_feed_bar');
    });

    it('keeps the navbar’s own Log in as it was', () => {
      mocks.hasSmartAccount = false;
      mocks.authenticated = false;
      render(<NavbarActions />);

      const connect = screen.getByRole('button', { name: 'Connect' });
      expect(connect).toHaveAttribute('data-compact', 'false');
      expect(connect).not.toHaveAttribute('data-component');
    });

    // The app navbar stays mounted under the bar and owns ⌘E. A second listener toggled once but
    // reported the switch twice.
    it('leaves the edit mode shortcut to the app navbar', () => {
      mocks.spaceId = 'space-1';
      mocks.canEdit = true;
      render(<NavbarActions compact />);

      expect(mocks.shortcutCallback).toBeNull();
    });

    it('still registers the shortcut in the app navbar', () => {
      mocks.spaceId = 'space-1';
      mocks.canEdit = true;
      render(<NavbarActions />);

      expect(mocks.shortcutCallback).not.toBeNull();
    });

    // The navbar's phone layout starts at 639px; the bar shows up to 767px. Between the two the
    // toggle (and its first-run tip) would otherwise sit in the bar beside the avatar.
    it('keeps the edit mode toggle in the menu up to the bar’s edge', async () => {
      mocks.spaceId = 'space-1';
      mocks.isMobileNavbar = false;
      const user = userEvent.setup();
      render(<NavbarActions compact />);

      expect(screen.queryByTestId('edit-toggle')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Open profile menu' }));
      expect(
        within(screen.getByTestId('profile-menu')).getByRole('switch', { name: 'Edit mode off' })
      ).toBeInTheDocument();
    });

    it('gives the avatar a 44px target at every phone width', () => {
      render(<NavbarActions compact />);

      expect(screen.getByRole('button', { name: 'Open profile menu' })).toHaveClass('h-11', 'w-11');
    });
  });

  it('saves the schedule edited from the menu', async () => {
    const user = userEvent.setup();
    render(<NavbarActions />);
    await user.click(screen.getByRole('button', { name: 'Open profile menu' }));
    await user.click(screen.getByRole('button', { name: 'Set my schedule' }));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save schedule' }));

    expect(mocks.saveSchedule).toHaveBeenCalledOnce();
    expect(mocks.saveSchedule.mock.calls[0][0]).toEqual([]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  // Unlike Edit profile, which has nowhere to publish without one. A schedule is stored against
  // the Privy account.
  it('offers the schedule to someone with no personal space', async () => {
    mocks.personalSpaceId = null;
    const user = userEvent.setup();
    render(<NavbarActions />);
    await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

    expect(screen.queryByRole('button', { name: 'Edit profile' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set my schedule' })).toBeInTheDocument();
  });

  it('leaves sign out working, and no longer offers a second availability switch', async () => {
    // The toggle moved to the debates hub panel, which the navbar's own hub button opens
    // from anywhere — a copy here was a second control for one setting.
    const user = userEvent.setup();
    render(<NavbarActions />);
    await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

    expect(screen.queryByRole('switch', { name: 'Available to debate' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(mocks.logout).toHaveBeenCalledOnce();
  });
  // This PR is what puts these on a phone, so they are the ones it has to make tappable. 28px and
  // ~34px are fine with a cursor and under every touch-target minimum — 44pt in Apple's guidance,
  // 48dp in Material. The rest of the navbar row was already on mobile and belongs to GEO-2970.
  //
  // Asserted on the class because jsdom does not evaluate media queries: a rendering test would
  // pass with the mobile sizing removed.
  describe('touch targets on mobile', () => {
    it('gives the profile trigger a thumb-sized area without resizing the avatar', async () => {
      mocks.profile = { name: 'Max', avatarUrl: null };
      render(<NavbarActions />);

      const avatar = await screen.findByTestId('fallback-avatar');
      expect(screen.getByRole('button', { name: 'Open profile menu' })).toHaveClass('p-0');

      // Both dimensions on the same ancestor. Height alone passed with `mobile:w-11` removed, which
      // leaves a 44px-tall sliver 28px wide — not the thumb-sized area the test claims.
      const tapArea = avatar.closest('[class*="mobile:h-11"]');
      expect(tapArea).not.toBeNull();
      expect(tapArea?.className ?? '').toContain('mobile:w-11');
      // The avatar itself is untouched — the area around it grew, not the picture.
      expect(avatar.closest('.h-7')).not.toBeNull();
    });

    it('reserves the loaded profile trigger footprint while the account is loading', () => {
      mocks.isMobileNavbar = true;
      mocks.isSmartAccountLoading = true;
      const { container } = render(<NavbarActions />);

      const profileSkeleton = container.querySelector('[class*="mobile:h-11"]');
      expect(profileSkeleton).not.toBeNull();
      expect(profileSkeleton?.className ?? '').toContain('mobile:w-11');
    });
  });

  // One stateful toggle instance supplies either slot. Rendering two independently would duplicate
  // its keyboard shortcut, access-control effect and analytics even if CSS hid one of them.
  describe('the edit mode toggle', () => {
    it('stays beside the avatar on desktop', async () => {
      mocks.spaceId = 'space-1';
      render(<NavbarActions />);

      const toggle = await screen.findByTestId('edit-toggle');

      expect(toggle).toHaveAccessibleName('Switch to edit mode');
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
      expect(toggle).toHaveAttribute('data-mode-toggle-placement', 'navbar');
      expect(toggle).toHaveClass('p-0');
      expect(screen.queryByTestId('profile-menu')).not.toBeInTheDocument();
    });

    it('moves into the profile menu on mobile', async () => {
      mocks.spaceId = 'space-1';
      mocks.isMobileNavbar = true;
      const user = userEvent.setup();
      render(<NavbarActions />);

      // The menu content is unmounted while closed, and no second navbar copy exists.
      expect(screen.queryByTestId('edit-toggle')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

      const menu = screen.getByTestId('profile-menu');
      const toggle = within(menu).getByRole('switch', { name: 'Edit mode off' });
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      expect(toggle).not.toHaveAttribute('aria-pressed');
      expect(toggle).toHaveAttribute('data-mode-toggle-placement', 'profile-menu');
      expect(toggle).toHaveClass('w-full', 'border-t', 'py-2.5');
      expect(within(toggle).getByText('Edit mode off')).toBeInTheDocument();
      expect(within(toggle).getByTestId('edit-mode-switch-visual')).toHaveClass('h-2.5', 'w-4', 'rounded-full');
      expect(screen.getAllByTestId('edit-toggle')).toHaveLength(1);
    });

    it('gives every mobile profile-menu action a 44px minimum touch target', async () => {
      mocks.spaceId = 'space-1';
      mocks.isMobileNavbar = true;
      const user = userEvent.setup();
      render(<NavbarActions />);

      await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

      for (const name of [
        'Edit profile',
        'Edit mode off',
        'Create new entity',
        'Create new property',
        'Create new space',
        'Set my schedule',
        'Sign out',
      ]) {
        expect(screen.getByRole(name === 'Edit mode off' ? 'switch' : 'button', { name })).toHaveClass(
          'mobile:min-h-11'
        );
      }
    });

    it('turns edit mode on from the mobile switch', async () => {
      mocks.spaceId = 'space-1';
      mocks.isMobileNavbar = true;
      mocks.canEdit = true;
      const user = userEvent.setup();
      render(<NavbarActions />);

      await user.click(screen.getByRole('button', { name: 'Open profile menu' }));
      await user.click(screen.getByRole('switch', { name: 'Edit mode off' }));

      expect(mocks.setEditable).toHaveBeenCalledWith(true);
    });

    it('shows denied edit feedback above the open mobile profile menu', async () => {
      mocks.spaceId = 'space-1';
      mocks.isMobileNavbar = true;
      const user = userEvent.setup();
      render(<NavbarActions />);

      await user.click(screen.getByRole('button', { name: 'Open profile menu' }));
      const toggle = screen.getByRole('switch', { name: 'Edit mode off' });
      await user.click(toggle);
      await user.click(toggle);

      expect(screen.getByTestId('profile-menu')).toBeInTheDocument();
      const feedback = (await screen.findByText('You don’t have edit access in this space')).parentElement;
      expect(feedback).toHaveClass('z-1001');
      expect(feedback).not.toHaveClass('z-10');
    });

    it('resets denied edit feedback when the mobile profile menu closes', async () => {
      mocks.spaceId = 'space-1';
      mocks.isMobileNavbar = true;
      const user = userEvent.setup();
      render(<NavbarActions />);

      const profileMenuTrigger = screen.getByRole('button', { name: 'Open profile menu' });
      await user.click(profileMenuTrigger);
      const toggle = screen.getByRole('switch', { name: 'Edit mode off' });
      await user.click(toggle);
      expect(screen.queryByText('You don’t have edit access in this space')).not.toBeInTheDocument();

      await user.click(profileMenuTrigger);
      expect(screen.queryByText('You don’t have edit access in this space')).not.toBeInTheDocument();

      await user.click(profileMenuTrigger);
      expect(screen.queryByText('You don’t have edit access in this space')).not.toBeInTheDocument();

      await user.click(screen.getByRole('switch', { name: 'Edit mode off' }));
      expect(screen.queryByText('You don’t have edit access in this space')).not.toBeInTheDocument();
    });

    it('does not carry denied shortcut attempts from a closed mobile menu into the next session', async () => {
      mocks.spaceId = 'space-1';
      mocks.isMobileNavbar = true;
      const user = userEvent.setup();
      render(<NavbarActions />);

      expect(screen.queryByTestId('profile-menu')).not.toBeInTheDocument();
      expect(mocks.shortcutCallback).not.toBeNull();

      await act(async () => mocks.shortcutCallback?.());
      await act(async () => mocks.shortcutCallback?.());
      await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

      expect(screen.queryByText('You don’t have edit access in this space')).not.toBeInTheDocument();
    });

    it('orders the mobile menu actions and creates an entity in the current space', async () => {
      mocks.spaceId = 'space-1';
      mocks.isMobileNavbar = true;
      const user = userEvent.setup();
      render(<NavbarActions />);

      await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

      const editProfile = screen.getByRole('button', { name: 'Edit profile' });
      const editMode = screen.getByRole('switch', { name: 'Edit mode off' });
      const createEntity = screen.getByRole('button', { name: 'Create new entity' });
      const createProperty = screen.getByRole('button', { name: 'Create new property' });
      const createSpace = screen.getByRole('button', { name: 'Create new space' });
      const signOut = screen.getByRole('button', { name: 'Sign out' });

      expect(editProfile.compareDocumentPosition(editMode)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(editMode.compareDocumentPosition(createEntity)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(createEntity.compareDocumentPosition(createProperty)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(createProperty.compareDocumentPosition(createSpace)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(createSpace.compareDocumentPosition(signOut)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

      await user.click(createEntity);

      expect(mocks.push).toHaveBeenCalledWith('/space/space-1/new-entity?edit=true');
      expect(screen.queryByTestId('profile-menu')).not.toBeInTheDocument();
    });

    // Root is a case of this rather than a test of its own: as far as create actions go it is an
    // ordinary space, and the assertion is that the menu offers it the same three. It used to be
    // excluded, leaving root with only "Create new space".
    it.each([
      { name: 'a regular space', spaceId: 'space-1' },
      { name: 'the root space', spaceId: ROOT_SPACE },
    ])('keeps entity, property and space creation reachable from the mobile menu in $name', async ({ spaceId }) => {
      mocks.spaceId = spaceId;
      mocks.isMobileNavbar = true;
      const user = userEvent.setup();
      render(<NavbarActions />);

      await user.click(screen.getByRole('button', { name: 'Open profile menu' }));
      await user.click(screen.getByRole('button', { name: 'Create new entity' }));

      expect(mocks.push).toHaveBeenNthCalledWith(1, `/space/${spaceId}/new-entity?edit=true`);

      await user.click(screen.getByRole('button', { name: 'Open profile menu' }));
      await user.click(screen.getByRole('button', { name: 'Create new property' }));

      expect(mocks.push).toHaveBeenNthCalledWith(2, `/space/${spaceId}/new-entity?edit=true&type=property`);

      await user.click(screen.getByRole('button', { name: 'Open profile menu' }));
      await user.click(screen.getByRole('button', { name: 'Create new space' }));

      expect(mocks.openCreateSpaceDialog).toHaveBeenCalledWith();
    });

    it('does not expose entity creation for a pending personal-space sentinel', async () => {
      mocks.spaceId = 'pending:topic-1';
      mocks.isMobileNavbar = true;
      const user = userEvent.setup();
      render(<NavbarActions />);

      await user.click(screen.getByRole('button', { name: 'Open profile menu' }));

      expect(screen.queryByRole('button', { name: 'Create new entity' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Create new property' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create new space' })).toBeInTheDocument();
    });
  });
});
