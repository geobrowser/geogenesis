import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import * as React from 'react';

import { Provider, createStore } from 'jotai';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readAppBottomInset } from '~/core/app-bottom-inset';

import { DebatesAccount } from './debates-account';
import { DebatesPanel } from './debates-panel';
import { DebatesPhoneHead } from './debates-phone-head';
import { DebatesTabBar, tabBarHiddenAt } from './debates-tab-bar';
import { debateFullscreenActiveAtom, rankingFullscreenActiveAtom } from '~/atoms';

const ROOM = '01a13b2c93b4702384da0926a56c265a';
const SPACE = '4582fbbee28a16589154f7e36f1ee3c5';
const BROWSER = 'https://browser.geobrowser.io';

const mocks = vi.hoisted(() => ({
  pathname: '/explore',
  ready: true,
  authenticated: false,
  persisted: false,
  address: null as string | null,
  graph: false,
  sidebar: { data: null as unknown, personalSpaceId: null, memberOfRows: [] as unknown[] },
  hub: {
    isOpen: false,
    activeTab: 'people',
    open: vi.fn(),
    close: vi.fn(),
    requestCount: 0,
    live: [] as { headcount: number }[],
    liveLabel: null as string | null,
  },
  onLogin: vi.fn(),
  accountMounts: 0,
}));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('next/dynamic', () => ({
  default: () =>
    function Account({ panel }: { panel?: boolean }) {
      React.useEffect(() => {
        mocks.accountMounts += 1;
      }, []);
      return <div data-testid="account" data-panel={String(panel)} />;
    },
}));
vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => ({ ready: mocks.ready, authenticated: mocks.authenticated }),
}));
vi.mock('~/core/wallet/privy-session', () => ({ hasPersistedPrivySession: () => mocks.persisted }));
vi.mock('~/core/wallet/account-readiness', () => ({ useAccountAddress: () => mocks.address }));
vi.mock('~/core/wallet', () => ({ useGeoConnectLogin: () => ({ onLogin: mocks.onLogin }) }));
vi.mock('~/core/graph-explorer/use-graph-explorer-active', () => ({ useGraphExplorerActive: () => mocks.graph }));
vi.mock('~/core/debates/matchmaking/debates-hub-button', () => ({
  useDebatesHubStatus: () => mocks.hub,
  LobbyReminderReplay: () => <div data-testid="reminder-replay" />,
}));
vi.mock('~/partials/notifications/notification-bell', () => ({
  NotificationBell: () => <button type="button">Notifications</button>,
}));
vi.mock('~/partials/browse-sidebar/use-browse-sidebar-background', () => ({
  useBrowseSidebarBackground: () => mocks.sidebar,
}));
vi.mock('~/design-system/fallback-image', () => ({
  FallbackImage: ({ value }: { value: string }) => <img src={value} alt="" />,
}));
vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({ href, children, ...props }: React.ComponentProps<'a'>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

beforeEach(() => {
  mocks.pathname = '/explore';
  mocks.ready = true;
  mocks.authenticated = false;
  mocks.persisted = false;
  mocks.address = null;
  mocks.graph = false;
  mocks.sidebar = { data: null, personalSpaceId: null, memberOfRows: [] };
  Object.assign(mocks.hub, { isOpen: false, activeTab: 'people', requestCount: 0, live: [], liveLabel: null });
  mocks.hub.open.mockReset();
  mocks.hub.close.mockReset();
  mocks.onLogin.mockReset();
  mocks.accountMounts = 0;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DebatesPanel', () => {
  it('lists the browser app’s items in its order, opening its pages in this tab', () => {
    render(<DebatesPanel onSearch={vi.fn()} />);
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    const names = Array.from(nav.querySelectorAll('a, button')).map(
      item => item.getAttribute('aria-label') ?? item.textContent
    );
    expect(names).toEqual([
      'Geo',
      'Explore',
      'Collections',
      'Bounties',
      'Curators',
      'Debates',
      'Search⌘K',
      'Find a debate',
      'Lobbies',
      'Politics',
      'Travel',
      'Sports',
      'Cooking',
    ]);
    const paths = { Explore: '/explore', Collections: '/me', Bounties: '/requests', Curators: '/curators' };
    for (const [name, path] of Object.entries(paths)) {
      const link = within(nav).getByRole('link', { name });
      expect(link).toHaveAttribute('href', `${BROWSER}${path}`);
      expect(link).not.toHaveAttribute('target');
    }
  });

  it('keeps Debates highlighted on every page, and it alone', () => {
    const { rerender } = render(<DebatesPanel onSearch={vi.fn()} />);
    const debates = () => screen.getByRole('link', { name: 'Debates' });
    expect(debates()).toHaveAttribute('href', '/explore');
    expect(debates()).toHaveAttribute('aria-current', 'page');
    mocks.pathname = `/space/${SPACE}`;
    rerender(<DebatesPanel onSearch={vi.fn()} className="x" />);
    expect(debates()).toHaveAttribute('aria-current', 'true');
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(1);
  });

  it('goes back to the top of the feed from the feed, and leaves a new-tab press to the browser', () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    render(<DebatesPanel onSearch={vi.fn()} />);
    fireEvent.click(screen.getByRole('link', { name: 'Debates' }), { metaKey: true });
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', { name: 'Debates' }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('opens our own search', () => {
    const onSearch = vi.fn();
    render(<DebatesPanel onSearch={onSearch} />);
    fireEvent.click(screen.getByRole('button', { name: /Search/ }));
    expect(onSearch).toHaveBeenCalledOnce();
  });

  it('opens the hub from Find a debate and Lobbies, each on its own tab, and closes it again', () => {
    const { rerender } = render(<DebatesPanel onSearch={vi.fn()} />);
    const findADebate = () => screen.getByRole('button', { name: 'Find a debate' });
    // The hub's outside-press check skips its openers.
    expect(findADebate()).toHaveAttribute('data-debates-hub-opener');
    fireEvent.click(findADebate());
    expect(mocks.hub.open).toHaveBeenLastCalledWith('people');
    fireEvent.click(screen.getByRole('button', { name: 'Lobbies' }));
    expect(mocks.hub.open).toHaveBeenLastCalledWith('lobby');
    mocks.hub.isOpen = true;
    rerender(<DebatesPanel onSearch={vi.fn()} className="x" />);
    fireEvent.click(findADebate());
    expect(mocks.hub.close).toHaveBeenCalledOnce();
  });

  it('shows pending requests and live lobbies, in words too', () => {
    Object.assign(mocks.hub, { requestCount: 2, live: [{ headcount: 14 }], liveLabel: 'Live · 14' });
    render(<DebatesPanel onSearch={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Find a debate, 2 pending requests' })).toHaveTextContent('2');
    expect(screen.getByRole('button', { name: 'Lobbies, a lobby is live' })).toHaveTextContent('Live · 14');
  });
});

describe('the panel’s spaces', () => {
  it('signed out: the browser app’s featured spaces', () => {
    render(<DebatesPanel onSearch={vi.fn()} />);
    expect(screen.getByText('Featured spaces')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Politics' })).toHaveAttribute('href', `${BROWSER}/app/politics`);
  });

  it('signed in: My spaces, edited then joined, each once, on the browser app', () => {
    mocks.authenticated = true;
    mocks.address = '0x1';
    const politics = { id: '184bb777-57b1-49be-a9c8-104914c98bbd', name: 'Politics', image: null };
    const other = { id: SPACE, name: 'U.S. politics', image: 'ipfs://cover' };
    mocks.sidebar = { data: { editorOf: [other] }, personalSpaceId: null, memberOfRows: [other, politics] };
    render(<DebatesPanel onSearch={vi.fn()} />);
    expect(screen.getByText('My spaces')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'U.S. politics' })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'U.S. politics' })).toHaveAttribute('href', `${BROWSER}/spaces/${SPACE}`);
    // A featured space keeps its own page there; no cover falls back to the initial.
    expect(screen.getByRole('link', { name: /Politics$/, description: '' })).toBeTruthy();
    expect(document.querySelector(`a[href="${BROWSER}/app/politics"]`)).toHaveTextContent('PPolitics');
  });

  it('draws placeholders, never the wrong list, on the server and until the account answers', () => {
    const html = renderToString(<DebatesPanel onSearch={vi.fn()} />);
    expect(html).not.toContain('Featured spaces');
    expect(html.match(/data-space-skeleton/g)).toHaveLength(4);
    mocks.ready = false;
    mocks.persisted = true;
    const { container } = render(<DebatesPanel onSearch={vi.fn()} />);
    expect(container.querySelectorAll('[data-space-skeleton]')).toHaveLength(4);
    expect(screen.queryByText('Featured spaces')).not.toBeInTheDocument();
  });

  it('signed in with no spaces: the featured ones', () => {
    mocks.authenticated = true;
    mocks.sidebar = { data: { editorOf: [] }, personalSpaceId: null, memberOfRows: [] };
    render(<DebatesPanel onSearch={vi.fn()} />);
    expect(screen.getByText('Featured spaces')).toBeInTheDocument();
  });
});

describe('DebatesAccount', () => {
  const account = (onExplore = true, hidden = false) => (
    <DebatesAccount onSearch={vi.fn()} onExplore={onExplore} hidden={hidden} />
  );

  it('signed out: the sign-in pill, with the account controls mounted but hidden', () => {
    render(account());
    fireEvent.click(screen.getByRole('button', { name: /Sign up or login/ }));
    expect(mocks.onLogin).toHaveBeenCalledOnce();
    expect(screen.getByTestId('account').parentElement).toHaveClass('hidden');
    expect(screen.getByTestId('reminder-replay')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Notifications' })).not.toBeInTheDocument();
  });

  it('signed in: the account button and the bell, and no pill', () => {
    mocks.authenticated = true;
    render(account());
    expect(screen.getByTestId('account')).toHaveAttribute('data-panel', 'true');
    expect(screen.getByTestId('account').parentElement).not.toHaveClass('hidden');
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign up/ })).not.toBeInTheDocument();
  });

  it('never shows the pill to a returning reader while the session is restored', () => {
    mocks.ready = false;
    mocks.persisted = true;
    render(account());
    expect(screen.queryByRole('button', { name: /Sign up/ })).not.toBeInTheDocument();
    expect(renderToString(account())).not.toContain('Sign up');
  });

  it('moves and hides without remounting: a save under way finishes', () => {
    mocks.authenticated = true;
    const { container, rerender } = render(account(true));
    rerender(account(false));
    rerender(account(false, true));
    expect(container.querySelector('[data-debates-account]')).toHaveClass('hidden');
    expect(mocks.accountMounts).toBe(1);
  });

  it('brings search and the hub along on the pages that keep the navbar', () => {
    const { rerender } = render(account(true));
    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument();
    rerender(account(false));
    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Find a debate' })).toBeInTheDocument();
  });
});

describe('DebatesPhoneHead', () => {
  it('has search, Lobbies and Find a debate', () => {
    const onSearch = vi.fn();
    render(<DebatesPhoneHead onSearch={onSearch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(onSearch).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Lobbies' }));
    expect(mocks.hub.open).toHaveBeenLastCalledWith('lobby');
    fireEvent.click(screen.getByRole('button', { name: 'Find a debate' }));
    expect(mocks.hub.open).toHaveBeenLastCalledWith('people');
  });
});

describe('DebatesTabBar', () => {
  const renderBar = (store = createStore()) =>
    render(
      <Provider store={store}>
        <DebatesTabBar />
      </Provider>
    );

  it('has the browser app’s four tabs, Debates highlighted', () => {
    renderBar();
    const tabs = within(screen.getByRole('navigation', { name: 'Tabs' })).getAllByRole('link');
    expect(tabs.map(tab => [tab.textContent, tab.getAttribute('href')])).toEqual([
      ['Explore', `${BROWSER}/explore`],
      ['Collections', `${BROWSER}/me`],
      ['Bounties', `${BROWSER}/requests`],
      ['Debates', '/explore'],
    ]);
    expect(tabs[3]).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('navigation', { name: 'Tabs' }).className).toContain('safe-area-inset-bottom');
  });

  it('claims its height at the bottom edge while it is displayed', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(68);
    const view = renderBar();
    expect(readAppBottomInset()).toBe(68);
    view.unmount();
    expect(readAppBottomInset()).toBe(0);
    height.mockRestore();
  });

  it.each([
    ['a debate room, a lobby or a rematch', `/debate/${ROOM}`],
    ['a live debate in a space', `/space/${SPACE}/debates/${ROOM}`],
    ['a rematch in a space', `/space/${SPACE}/debates/rematches/${ROOM}`],
    ['a space call', `/space/${SPACE}/calls/${ROOM}`],
    ['a community call', `/space/${SPACE}/community/call/${ROOM}`],
    ['power tools', `/space/${SPACE}/${ROOM}/power-tools`],
  ])('is hidden in %s', (_, pathname) => {
    expect(tabBarHiddenAt(pathname)).toBe(true);
    mocks.pathname = pathname;
    renderBar();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it.each(['/explore', `/space/${SPACE}`, `/space/${SPACE}/calls`, `/space/${SPACE}/chat`, `/space/${SPACE}/${ROOM}`])(
    'stays on %s',
    pathname => {
      expect(tabBarHiddenAt(pathname)).toBe(false);
    }
  );

  it('is hidden in the full-screen player, a full-screen ranking and the graph explorer', () => {
    for (const atom of [debateFullscreenActiveAtom, rankingFullscreenActiveAtom]) {
      const store = createStore();
      store.set(atom, true);
      renderBar(store);
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
      cleanup();
    }
    mocks.graph = true;
    renderBar();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});
