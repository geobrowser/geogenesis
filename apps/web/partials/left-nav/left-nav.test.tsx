import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as React from 'react';

import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { browseSidebarShownAtom } from '~/core/state/browse-sidebar-state';
import { featureFlagsAtom } from '~/core/state/feature-flags';

import { LeftNav, LeftNavLoginPill } from './left-nav';

const mocks = vi.hoisted(() => ({
  pathname: '/explore',
  address: null as string | null,
  hub: { isOpen: false, toggle: vi.fn(), open: vi.fn() },
  login: vi.fn(),
  background: {
    data: null as null | {
      featured: { id: string; name: string; image: null }[];
      editorOf: { id: string; name: string; image: null }[];
      memberOf: { id: string; name: string; image: null }[];
    },
    personalSpaceId: null as string | null,
    memberOfRows: [] as unknown[],
  },
}));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('~/core/wallet/account-readiness', () => ({ useAccountAddress: () => mocks.address }));
vi.mock('~/core/wallet', () => ({ useGeoConnectLogin: () => ({ onLogin: mocks.login, localVoteCount: 0 }) }));
vi.mock('~/core/debates/matchmaking/use-debates-hub', () => ({ useDebatesHub: () => mocks.hub }));
vi.mock('~/core/bounties/config', () => ({ useBountiesEnabled: () => true }));
vi.mock('~/partials/browse-sidebar/use-browse-sidebar-background', () => ({
  useBrowseSidebarBackground: () => mocks.background,
}));
vi.mock('~/partials/browse-sidebar/browse-sidebar', () => ({
  SpaceRowLink: ({ row, onClick }: { row: { id: string; name: string }; onClick?: () => void }) => (
    <a href={`/space/${row.id}`} onClick={onClick}>
      {row.name}
    </a>
  ),
  PersonalSpaceNavLink: ({
    personalSpaceId,
    navigationSource,
  }: {
    personalSpaceId: string | null;
    navigationSource?: string;
  }) =>
    personalSpaceId ? (
      <a href={`/space/${personalSpaceId}`} data-navigation-source={navigationSource}>
        Personal space
      </a>
    ) : null,
}));
vi.mock('~/partials/navbar/mobile-navbar-brand', () => ({
  MobileNavbarBrand: ({ size }: { size?: string }) => (
    <a href="/explore" data-brand-size={size}>
      Geo
    </a>
  ),
}));
vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({ children, prefetch: _prefetch, ...props }: React.ComponentProps<'a'> & { prefetch?: boolean }) => (
    <a {...props}>{children}</a>
  ),
}));

function space(id: string, name: string) {
  return { id, name, image: null };
}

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
  // The rail choice is an atomWithStorage: don't let one test's collapse leak into the next.
  window.localStorage.clear();
  mocks.pathname = '/explore';
  mocks.address = null;
  mocks.hub = { isOpen: false, toggle: vi.fn(), open: vi.fn() };
  mocks.login = vi.fn();
  mocks.background = { data: null, personalSpaceId: null, memberOfRows: [] };
});

describe('LeftNav', () => {
  it('lists the prototype items in order, with Explore current on /explore', () => {
    renderNav();

    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    const names = Array.from(nav.querySelectorAll('a, button')).map(element => element.getAttribute('title'));
    expect(names).toEqual(['Search', 'Explore', 'Bounties', 'Docs', 'Debate', 'More']);
    expect(within(nav).getByRole('link', { name: 'Explore' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Docs' })).not.toHaveAttribute('aria-current');
  });

  it('sets the items and the pill in the app’s Calibre, not the prototype’s Geist', () => {
    renderNav();

    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    for (const item of Array.from(nav.querySelectorAll<HTMLElement>('a, button'))) {
      expect(item.className).not.toMatch(/font-geist|family-name/);
      // 18px Calibre matches the prototype's 15px Geist; the old sidebar's 16px reads a size small.
      expect(item).toHaveClass('text-[18px]');
      expect(item).not.toHaveClass('text-browseMenu');
    }
    render(<LeftNavLoginPill />);
    const pill = screen.getByRole('button', { name: 'Login or Sign up' });
    expect(pill.className).not.toMatch(/font-geist|family-name/);
    expect(pill).toHaveClass('text-button');
  });

  it('lists Personal space with the reader’s spaces', () => {
    mocks.address = '0xabc';
    mocks.background = { data: null, personalSpaceId: 'p1', memberOfRows: [] };
    renderNav();
    expect(screen.getByRole('link', { name: 'Personal space' })).toHaveAttribute('href', '/space/p1');
    expect(screen.getByRole('link', { name: 'Personal space' })).toHaveAttribute(
      'data-navigation-source',
      'left_nav_primary'
    );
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

  it('lists only spaces under More signed out: no Root, Geo apps, debates app, Feature flags or Terms', async () => {
    const user = userEvent.setup();
    const store = createStore();
    store.set(featureFlagsAtom, { exploreRedesign: true });
    renderNav({}, store);

    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(await screen.findByRole('group', { name: 'Spaces' })).toBeInTheDocument();
    for (const name of [/^Root$/, /Geo News/, /Geo Curators/, /Debates app/, /Feature flags/, /Terms/, /Governance/]) {
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('group', { name: 'Links' })).not.toBeInTheDocument();
  });

  it('keeps Governance under More when signed in', async () => {
    const user = userEvent.setup();
    mocks.address = '0xabc';
    renderNav();

    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(await screen.findByRole('link', { name: 'Governance' })).toHaveAttribute('href', '/home');
    expect(screen.queryByRole('link', { name: /Terms/ })).not.toBeInTheDocument();
  });

  it('collapses to the icon rail and back, through the stored sidebar choice', async () => {
    const user = userEvent.setup();
    const { store } = renderNav();

    expect(screen.getByRole('complementary', { name: 'Workspace' })).toHaveStyle({ width: '220px' });
    await user.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    expect(store.get(browseSidebarShownAtom)).toBe(false);
    expect(screen.getByRole('complementary', { name: 'Workspace' })).toHaveStyle({ width: '64px' });
    // Labels stay in the DOM on the rail, so every item keeps its name.
    expect(screen.getByRole('link', { name: 'Explore' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Expand navigation' }));
    expect(store.get(browseSidebarShownAtom)).toBe(true);
  });

  it('keeps the rail toggle inside the rail: the hidden mark is out of the row’s flow', async () => {
    const user = userEvent.setup();
    const { container } = renderNav();

    await user.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    // jsdom has no layout, so check the guest.css `.brand` rules that place the toggle: the mark is
    // absolute (it took ~55px of the 48px rail row and pushed the toggle past the rail, under the
    // head) and the row packs the toggle to its end.
    const row = container.querySelector('[data-left-nav-brand]');
    const mark = container.querySelector('[data-left-nav-mark]');
    expect(row).toHaveClass('justify-end');
    expect(row).not.toHaveClass('justify-between');
    expect(mark).toHaveClass('absolute');
    expect(row?.lastElementChild).toBe(screen.getByRole('button', { name: 'Expand navigation' }));
  });

  it('draws the wordmark at the prototype’s smaller nav size', () => {
    const { container } = renderNav();
    expect(container.querySelector('[data-left-nav-mark] a')).toHaveAttribute('data-brand-size', 'nav');
  });

  it('cross-fades the login pill’s label and icon instead of swapping them (no empty pill mid-collapse)', () => {
    const { rerender } = render(<LeftNavLoginPill />);
    const pill = screen.getByRole('button', { name: 'Login or Sign up' });
    const label = pill.querySelector('[data-left-nav-login-label]');
    const icon = pill.querySelector('[data-left-nav-login-icon]');
    expect(label).not.toHaveClass('opacity-0');
    expect(icon).toHaveClass('opacity-0');

    rerender(<LeftNavLoginPill rail />);
    // The same nodes stay mounted, so the icon is already loaded when the rail starts to close.
    expect(pill.querySelector('[data-left-nav-login-label]')).toBe(label);
    expect(pill.querySelector('[data-left-nav-login-icon]')).toBe(icon);
    expect(label).toHaveClass('opacity-0');
    expect(icon).not.toHaveClass('opacity-0');
    expect(pill).toHaveClass('overflow-hidden');
  });

  it('lists spaces in More: featured, then editor of, then member of, each once (round 8)', async () => {
    const user = userEvent.setup();
    mocks.address = '0xabc';
    mocks.background = {
      data: {
        featured: [space('f1', 'Crypto'), space('e1', 'Edited and featured')],
        editorOf: [space('e1', 'Edited and featured'), space('e2', 'Edited')],
        memberOf: [space('m1', 'Server member')],
      },
      personalSpaceId: 'p1',
      // Includes a pending request the server doesn't have yet, and a repeat of an editor space.
      memberOfRows: [space('m1', 'Server member'), space('e2', 'Edited'), space('m2', 'Pending')],
    };
    renderNav();

    // Out of the nav body: the personal space stays, the space lists moved into More.
    expect(screen.queryByRole('link', { name: 'Crypto' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Personal space' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'More' }));
    const spaces = await screen.findByRole('group', { name: 'Spaces' });
    expect(
      within(spaces)
        .getAllByRole('link')
        .map(link => link.textContent)
    ).toEqual(['Crypto', 'Edited and featured', 'Edited', 'Server member', 'Pending']);
    expect(within(spaces).getByRole('link', { name: 'Crypto' })).toHaveAttribute('href', '/space/f1');
    // Governance sits below, in its own group.
    expect(
      within(screen.getByRole('group', { name: 'Links' })).getByRole('link', { name: 'Governance' })
    ).toBeInTheDocument();

    await user.click(within(spaces).getByRole('link', { name: 'Crypto' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Spaces' })).not.toBeInTheDocument());
  });

  // The query restarts empty as the account resolves (wallet, then personal space): More keeps the
  // account's spaces instead of flickering to "Loading spaces…", and never carries another account's.
  it("keeps More's spaces while the same account's query restarts, not across accounts", async () => {
    const user = userEvent.setup();
    mocks.address = '0xabc';
    mocks.background = {
      data: { featured: [space('f1', 'Crypto')], editorOf: [], memberOf: [] },
      personalSpaceId: null,
      memberOfRows: [],
    };
    const store = createStore();
    const view = renderNav({}, store);
    const rerender = () =>
      view.rerender(
        <Provider store={store}>
          <LeftNav onSearch={vi.fn()} />
        </Provider>
      );
    mocks.background = { data: null, personalSpaceId: 'p1', memberOfRows: [] };
    rerender();
    await user.click(screen.getByRole('button', { name: 'More' }));
    const spaces = await screen.findByRole('group', { name: 'Spaces' });
    expect(within(spaces).getByRole('link', { name: 'Crypto' })).toBeInTheDocument();

    mocks.address = '0xdef';
    rerender();
    expect(within(screen.getByRole('group', { name: 'Spaces' })).getByText('Loading spaces…')).toBeInTheDocument();
  });

  it('lists featured spaces only in More when signed out', async () => {
    const user = userEvent.setup();
    mocks.background = {
      data: { featured: [space('f1', 'Crypto')], editorOf: [space('e1', 'Stale editor')], memberOf: [] },
      personalSpaceId: null,
      memberOfRows: [space('m1', 'Stale member')],
    };
    renderNav();

    await user.click(screen.getByRole('button', { name: 'More' }));
    const spaces = await screen.findByRole('group', { name: 'Spaces' });
    expect(
      within(spaces)
        .getAllByRole('link')
        .map(link => link.textContent)
    ).toEqual(['Crypto']);
  });

  it('caps the More menu by the room on the side it opens, so Links stay reachable on short screens', async () => {
    const user = userEvent.setup();
    mocks.address = '0xabc';
    renderNav();

    await user.click(screen.getByRole('button', { name: 'More' }));
    const spaces = await screen.findByRole('group', { name: 'Spaces' });
    const viewport = spaces.parentElement as HTMLElement;
    expect(viewport).toContainElement(screen.getByRole('group', { name: 'Links' }));
    expect(viewport).toHaveClass('overflow-y-auto');
    expect(viewport.className).toContain('var(--radix-popover-content-available-height)');
    expect(viewport.className).not.toMatch(/vh\)/);
  });

  it('scrolls a long spaces list on its own, so the Links group stays in reach', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 60 }, (_, index) => space(`f${index}`, `Space ${index}`));
    mocks.background = {
      data: { featured: many, editorOf: [], memberOf: [] },
      personalSpaceId: null,
      memberOfRows: [],
    };
    mocks.address = '0xabc';
    renderNav();

    await user.click(screen.getByRole('button', { name: 'More' }));
    const spaces = await screen.findByRole('group', { name: 'Spaces' });
    const list = spaces.querySelector('[data-left-nav-more-spaces-list]');
    expect(list).not.toBeNull();
    expect(within(list as HTMLElement).getAllByRole('link')).toHaveLength(60);
    // The list is its own capped scroller; the Links group is outside it.
    expect(list).toHaveClass('overflow-y-auto');
    expect(list?.className).toMatch(/max-h-\[/);
    expect(list).not.toContainElement(
      within(screen.getByRole('group', { name: 'Links' })).getByRole('link', { name: 'Governance' })
    );
  });

  it('says the spaces are loading in More until the list arrives, on the rail too', async () => {
    const user = userEvent.setup();
    renderNav();
    await user.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(await screen.findByText('Loading spaces…')).toBeInTheDocument();
  });

  it('drops its divider on Explore, where the panel draws its own left edge', () => {
    const { unmount } = renderNav();
    const aside = document.querySelector('aside[data-left-nav="desktop"]');
    expect(aside).toHaveClass('border-transparent');
    expect(aside).not.toHaveClass('border-divider');
    unmount();

    mocks.pathname = '/bounties';
    const bounties = renderNav();
    expect(document.querySelector('aside[data-left-nav="desktop"]')).toHaveClass('border-divider');
    bounties.unmount();

    // AppChrome's call wins: a page it frames off the framed paths (the claim page) gets no divider.
    renderNav({ framed: true });
    expect(document.querySelector('aside[data-left-nav="desktop"]')).toHaveClass('border-transparent');
  });
});
