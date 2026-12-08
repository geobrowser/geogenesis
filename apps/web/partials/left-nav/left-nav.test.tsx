import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as React from 'react';

import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { browseSidebarShownAtom } from '~/core/state/browse-sidebar-state';
import { featureFlagsAtom } from '~/core/state/feature-flags';

import { LeftNav } from './left-nav';

const mocks = vi.hoisted(() => ({
  pathname: '/explore',
  address: null as string | null,
  hub: { isOpen: false, toggle: vi.fn(), open: vi.fn() },
  login: vi.fn(),
  background: {
    data: null as null | { featured: { id: string; name: string; image: null }[]; editorOf: []; memberOf: [] },
    personalSpaceId: null as string | null,
    memberOfRows: [] as unknown[],
  },
}));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('~/core/wallet/account-readiness', () => ({ useAccountAddress: () => mocks.address }));
vi.mock('~/core/wallet', () => ({ useGeoConnectLogin: () => ({ onLogin: mocks.login, localVoteCount: 0 }) }));
vi.mock('~/core/debates/matchmaking/use-debates-hub', () => ({ useDebatesHub: () => mocks.hub }));
vi.mock('~/core/bounties/config', () => ({ useBountiesEnabled: () => true }));
vi.mock('~/core/hooks/use-geo-profile', () => ({ useGeoProfile: () => ({ profile: null }) }));
vi.mock('~/core/state/pending-personal-space', () => ({
  usePendingPersonalSpace: () => ({ isPending: false, topicId: null }),
}));
vi.mock('~/core/analytics', () => ({ personalSpaceViewed: vi.fn() }));
vi.mock('~/partials/browse-sidebar/use-browse-sidebar-background', () => ({
  useBrowseSidebarBackground: () => mocks.background,
}));
vi.mock('~/partials/browse-sidebar/browse-sidebar', () => ({
  CollapsibleSection: ({ title, children, hidden }: { title: string; children: React.ReactNode; hidden?: boolean }) =>
    hidden ? null : (
      <section aria-label={title}>
        <h3>{title}</h3>
        {children}
      </section>
    ),
  SpaceRowLink: ({ row }: { row: { id: string; name: string } }) => <a href={`/space/${row.id}`}>{row.name}</a>,
}));
vi.mock('~/partials/navbar/mobile-navbar-brand', () => ({ MobileNavbarBrand: () => <a href="/explore">Geo</a> }));
vi.mock('~/partials/onboarding/onboarding-atoms', async () => {
  const { atom } = await import('jotai');
  return { avatarAtom: atom('') };
});
vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({ children, prefetch: _prefetch, ...props }: React.ComponentProps<'a'> & { prefetch?: boolean }) => (
    <a {...props}>{children}</a>
  ),
}));

function renderNav(props: Partial<React.ComponentProps<typeof LeftNav>> = {}, store = createStore()) {
  const onSearch = vi.fn();
  const utils = render(
    <Provider store={store}>
      <LeftNav onSearch={onSearch} {...props} />
    </Provider>
  );
  return { ...utils, onSearch, store };
}

// The design system's menu measures its content.
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  mocks.pathname = '/explore';
  mocks.address = null;
  mocks.hub = { isOpen: false, toggle: vi.fn(), open: vi.fn() };
  mocks.login = vi.fn();
  mocks.background = { data: null, personalSpaceId: null, memberOfRows: [] };
});

describe('LeftNav', () => {
  it('lists the prototype items in order, with Explorer current on /explore', () => {
    renderNav();

    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    const names = Array.from(nav.querySelectorAll('a, button')).map(element => element.getAttribute('title'));
    expect(names).toEqual(['Search', 'Explorer', 'Bounties', 'Docs', 'Debate', 'More']);
    expect(within(nav).getByRole('link', { name: 'Explorer' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Docs' })).not.toHaveAttribute('aria-current');
  });

  it('opens search from Search and the debates hub from Debate (decision A8)', async () => {
    const user = userEvent.setup();
    const { onSearch } = renderNav();

    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(onSearch).toHaveBeenCalledTimes(1);

    const debate = screen.getByRole('button', { name: 'Debate' });
    // Marked as the hub's opener, so the hub's outside-press close ignores it.
    expect(debate).toHaveAttribute('data-debates-hub-opener');
    await user.click(debate);
    expect(mocks.hub.toggle).toHaveBeenCalledTimes(1);
  });

  it('uses the handed-in Debate action when the drawer gives one', async () => {
    const user = userEvent.setup();
    const onDebate = vi.fn();
    renderNav({ presentation: 'mobile', onDebate, onClose: vi.fn() });

    await user.click(screen.getByRole('button', { name: 'Debate' }));
    expect(onDebate).toHaveBeenCalledTimes(1);
    expect(mocks.hub.toggle).not.toHaveBeenCalled();
  });

  it('puts the debates app, Root, Geo apps and Terms in More; Governance only signed in (A9)', async () => {
    const user = userEvent.setup();
    renderNav();

    await user.click(screen.getByRole('button', { name: 'More' }));
    const debatesApp = await screen.findByRole('link', { name: /Debates app/ });
    expect(debatesApp).toHaveAttribute('href', 'https://debates.geobrowser.io/');
    expect(debatesApp).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: 'Root' })).toHaveAttribute('href', '/root');
    expect(screen.getByRole('link', { name: /Geo News/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Terms/ })).toHaveAttribute('href', 'https://www.geobrowser.io/terms');
    expect(screen.queryByRole('link', { name: 'Governance' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Feature flags' })).not.toBeInTheDocument();
  });

  it('shows Feature flags in More once this browser has set a flag', async () => {
    const user = userEvent.setup();
    const store = createStore();
    store.set(featureFlagsAtom, { exploreRedesign: true });
    mocks.address = '0xabc';
    renderNav({}, store);

    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(await screen.findByRole('link', { name: 'Feature flags' })).toHaveAttribute('href', '/feature-flags');
    expect(screen.getByRole('link', { name: 'Governance' })).toHaveAttribute('href', '/home');
  });

  it('collapses to the icon rail and back, through the stored sidebar choice', async () => {
    const user = userEvent.setup();
    const { store } = renderNav();

    expect(screen.getByRole('complementary', { name: 'Workspace' })).toHaveStyle({ width: '220px' });
    await user.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    expect(store.get(browseSidebarShownAtom)).toBe(false);
    expect(screen.getByRole('complementary', { name: 'Workspace' })).toHaveStyle({ width: '64px' });
    // Labels stay in the DOM on the rail, so every item keeps its name.
    expect(screen.getByRole('link', { name: 'Explorer' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Expand navigation' }));
    expect(store.get(browseSidebarShownAtom)).toBe(true);
  });

  it('lists the reader’s spaces signed in only, and not on the rail', async () => {
    const user = userEvent.setup();
    mocks.background = {
      data: { featured: [{ id: 's1', name: 'Crypto', image: null }], editorOf: [], memberOf: [] },
      personalSpaceId: null,
      memberOfRows: [],
    };
    const signedOut = renderNav();
    expect(screen.queryByRole('region', { name: 'Featured spaces' })).not.toBeInTheDocument();
    signedOut.unmount();

    mocks.address = '0xabc';
    renderNav();
    expect(screen.getByRole('region', { name: 'Featured spaces' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Crypto' })).toHaveAttribute('href', '/space/s1');

    await user.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    expect(screen.queryByRole('region', { name: 'Featured spaces' })).not.toBeInTheDocument();
  });
});
