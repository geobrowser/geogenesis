import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LeftNavDrawer } from './left-nav-drawer';

const mocks = vi.hoisted(() => ({
  pathname: '/space/s1',
  authenticated: false,
  hubOpen: vi.fn(),
  login: vi.fn(),
}));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('next/dynamic', () => ({ default: () => () => <button type="button">Create</button> }));
vi.mock('~/core/wallet/auth-hooks', () => ({ usePrivy: () => ({ authenticated: mocks.authenticated }) }));
vi.mock('~/core/debates/matchmaking/use-debates-hub', () => ({ useDebatesHub: () => ({ open: mocks.hubOpen }) }));
vi.mock('./left-nav', async () => {
  const { useElevatedPopoverPortal } = await vi.importActual<
    typeof import('~/design-system/use-elevated-popover-portal')
  >('~/design-system/use-elevated-popover-portal');
  // Where a menu opened from the nav would portal to.
  function PortalProbe() {
    const container = useElevatedPopoverPortal();
    return <output data-testid="popover-portal" data-in-dialog={String(!!container?.closest('[role=dialog]'))} />;
  }
  return {
    LeftNav: ({
      onSearch,
      onDebate,
      onClose,
      footer,
    }: {
      onSearch: () => void;
      onDebate: () => void;
      onClose: () => void;
      footer: React.ReactNode;
    }) => (
      <aside>
        <button type="button" onClick={onSearch}>
          Search
        </button>
        <button type="button" onClick={onDebate}>
          Debate
        </button>
        <button type="button" onClick={onClose}>
          Close navigation
        </button>
        {footer}
        <PortalProbe />
      </aside>
    ),
    LeftNavLoginPill: ({ handOff }: { handOff: (action: () => void) => void }) => (
      <button type="button" onClick={() => handOff(mocks.login)}>
        Login or Sign up
      </button>
    ),
  };
});

/** The drawer as AppChrome drives it: a controlled `open` the drawer closes through `onOpenChange`. */
function Harness({ onSearch, log }: { onSearch: () => void; log: string[] }) {
  const [open, setOpen] = React.useState(true);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const fallbackFocusRef = React.useRef<HTMLElement>(null);
  return (
    <LeftNavDrawer
      open={open}
      fallbackFocusRef={fallbackFocusRef}
      fullscreenFocusTarget={null}
      triggerRef={triggerRef}
      onSearch={onSearch}
      onOpenChange={next => {
        log.push(`drawer:${next}`);
        setOpen(next);
      }}
    />
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  mocks.pathname = '/space/s1';
  mocks.authenticated = false;
  mocks.hubOpen = vi.fn();
  mocks.login = vi.fn();
});

describe('LeftNavDrawer', () => {
  // Opening the hub, search or sign-in under the drawer's modal would leave it under a layer that
  // holds pointer events and focus. Each one waits until the drawer is gone.
  it.each([
    ['Debate', () => mocks.hubOpen],
    ['Login or Sign up', () => mocks.login],
  ])('closes the drawer before %s opens what it opens', (name, target) => {
    const log: string[] = [];
    const action = target();
    action.mockImplementation(() => log.push(`action:dialog-gone=${screen.queryByRole('dialog') === null}`));
    render(<Harness onSearch={vi.fn()} log={log} />);

    act(() => screen.getByRole('button', { name }).click());
    expect(log).toEqual(['drawer:false']);
    expect(action).not.toHaveBeenCalled();

    act(() => vi.runAllTimers());
    expect(log).toEqual(['drawer:false', 'action:dialog-gone=true']);
  });

  it('hands search off the same way', () => {
    const log: string[] = [];
    const onSearch = vi.fn(() => log.push('search'));
    render(<Harness onSearch={onSearch} log={log} />);

    act(() => screen.getByRole('button', { name: 'Search' }).click());
    act(() => vi.runAllTimers());
    expect(log).toEqual(['drawer:false', 'search']);
  });

  it('opens at the prototype’s phone drawer width', () => {
    render(<Harness onSearch={vi.fn()} log={[]} />);
    // guest.css `@media (max-width:700px) { #sidebar { width: 220px } }`, capped for tiny screens.
    expect(screen.getByRole('dialog')).toHaveClass('w-[min(220px,80vw)]');
  });

  // The modal drawer locks scrolling to its own content; a menu portaled to <body> could not be
  // swiped, so More's Links stayed out of reach on phones (round 8).
  it('portals menus opened from the nav into the drawer', () => {
    render(<Harness onSearch={vi.fn()} log={[]} />);
    expect(screen.getByTestId('popover-portal')).toHaveAttribute('data-in-dialog', 'true');
  });

  it('offers Create signed in and the pill signed out', () => {
    mocks.authenticated = true;
    const { unmount } = render(<Harness onSearch={vi.fn()} log={[]} />);
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Login or Sign up' })).not.toBeInTheDocument();
    unmount();

    mocks.authenticated = false;
    render(<Harness onSearch={vi.fn()} log={[]} />);
    expect(screen.getByRole('button', { name: 'Login or Sign up' })).toBeInTheDocument();
  });
});
