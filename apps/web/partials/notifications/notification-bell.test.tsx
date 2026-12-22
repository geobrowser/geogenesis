import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import * as React from 'react';

import { Provider as JotaiProvider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NotificationsRequestError } from '~/core/notifications/api';
import type { FeedItem, FeedPage } from '~/core/notifications/feed-api';

const mocks = vi.hoisted(() => ({
  flag: true,
  registered: true,
  phone: false,
  count: vi.fn(),
  feed: vi.fn(),
  markRead: vi.fn(),
  markAll: vi.fn(),
}));

vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => ({
    ready: true,
    authenticated: true,
    user: { id: 'did:privy:1' },
    getAccessToken: async () => 'tok',
  }),
}));
vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: () => mocks.flag }));
vi.mock('~/core/notifications/hooks', () => ({
  useNotificationRegistration: () => ({ isSuccess: mocks.registered }),
}));
vi.mock('~/core/notifications/api', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/notifications/api')>()),
  geoNotificationsApiUrl: () => 'https://n.example',
}));
vi.mock('~/core/notifications/feed-api', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/notifications/feed-api')>()),
  getUnreadCount: (...args: unknown[]) => mocks.count(...args),
  getNotificationFeed: (...args: unknown[]) => mocks.feed(...args),
  markNotificationsRead: (...args: unknown[]) => mocks.markRead(...args),
  markAllNotificationsRead: (...args: unknown[]) => mocks.markAll(...args),
}));
vi.mock('~/core/hooks/use-is-mobile-layout', () => ({ useIsMobileLayout: () => mocks.phone }));
vi.mock('~/core/space-chat/people', () => ({
  useChatPeople: () =>
    new Map([
      ['p1', { id: 'p1', name: 'Ana' }],
      ['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', { id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', name: 'Bo' }],
    ]),
}));
vi.mock('~/core/hooks/use-spaces-by-ids', () => ({
  useSpacesByIds: () => ({ spacesById: new Map([['a'.repeat(32), { entity: { name: 'Geo' } }]]) }),
}));
vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({ href, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { NotificationBell } = await import('./notification-bell');
const { bellQueryKeys, refreshUnreadAfterRead, UNREAD_AFTER_READ_MS } = await import('~/core/notifications/bell-keys');
const { useDebatesHub } = await import('~/core/debates/matchmaking/use-debates-hub');

function HubProbe() {
  const hub = useDebatesHub();
  return (
    <button type="button" data-testid="hub-probe" onClick={() => hub.open()}>
      {hub.isOpen ? 'hub open' : 'hub closed'}
    </button>
  );
}

/** The mention row's headline, which is split across bold runs. */
const headline = (_: string, element: Element | null) =>
  element?.tagName === 'SPAN' && element.textContent === 'Ana mentioned you in Geo';

const chatItem: FeedItem = {
  id: 'n1',
  type: 'chat_mention',
  eventType: 'space_chat',
  title: null,
  body: null,
  url: null,
  spaceId: null,
  read: false,
  createdAt: '2026-12-07T10:00:00Z',
  activityAt: '2026-12-07T11:00:00Z',
  chat: {
    spaceId: 'a'.repeat(32),
    room: { id: 'r', kind: 'member', name: null },
    messageId: 'm1',
    rootId: null,
    actorId: 'p1',
    excerpt: 'look <@bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb>',
    call: null,
    newReplies: null,
    actorCount: null,
  },
};
const debateItem: FeedItem = {
  ...chatItem,
  id: 'n2',
  type: 'debate_invite',
  eventType: 'debate_scheduling',
  title: 'Sam invited you to debate',
  body: 'Tomorrow',
  url: '/debates',
  activityAt: '2026-12-07T09:00:00Z',
  chat: null,
};
const unknownItem: FeedItem = { ...debateItem, id: 'n3', type: 'brand_new', title: null, body: null, url: null };

function renderBell(props: { compact?: boolean } = {}, client = newClient(), store = createStore()) {
  render(
    <JotaiProvider store={store}>
      <QueryClientProvider client={client}>
        <NotificationBell {...props} />
      </QueryClientProvider>
    </JotaiProvider>
  );
  return client;
}

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  mocks.flag = true;
  mocks.registered = true;
  mocks.phone = false;
  mocks.count.mockReset().mockResolvedValue(3);
  mocks.feed.mockReset().mockResolvedValue({ items: [chatItem, debateItem, unknownItem], chatUnavailable: false });
  mocks.markRead.mockReset().mockResolvedValue({ updated: 1 });
  mocks.markAll.mockReset().mockResolvedValue({ updated: 2 });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('NotificationBell', () => {
  it('shows the unread count, 99+ at the cap', async () => {
    mocks.count.mockResolvedValue(99);
    renderBell();
    expect(await screen.findByTestId('notification-badge')).toHaveTextContent('99+');
  });

  it('is absent with the flag off, before registration, in the compact bar, and on a service without the bell', async () => {
    mocks.flag = false;
    renderBell();
    mocks.flag = true;
    mocks.registered = false;
    renderBell();
    mocks.registered = true;
    renderBell({ compact: true });
    await act(async () => {});
    expect(screen.queryByTestId('notification-bell')).not.toBeInTheDocument();
    expect(mocks.count).not.toHaveBeenCalled();
    cleanup();

    mocks.count.mockRejectedValue(new NotificationsRequestError('not found', 404));
    renderBell();
    await waitFor(() => expect(mocks.count).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByTestId('notification-bell')).not.toBeInTheDocument();
  });

  it('polls the count every minute, and stops for a service without the bell', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      renderBell();
      await screen.findByTestId('notification-bell');
      const first = mocks.count.mock.calls.length;
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await waitFor(() => expect(mocks.count.mock.calls.length).toBe(first + 1));
      mocks.count.mockRejectedValue(new NotificationsRequestError('gone', 503));
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await waitFor(() => expect(screen.queryByTestId('notification-bell')).not.toBeInTheDocument());
      const stopped = mocks.count.mock.calls.length;
      await act(async () => {
        vi.advanceTimersByTime(180_000);
      });
      expect(mocks.count.mock.calls.length).toBe(stopped);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([404, 503])('asks no more after a %s, whatever invalidates the count', async status => {
    mocks.count.mockRejectedValue(new NotificationsRequestError('unavailable', status));
    const client = renderBell();
    await waitFor(() => expect(mocks.count).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(screen.queryByTestId('notification-bell')).not.toBeInTheDocument();

    // A chat cursor write's refresh, then a direct invalidation of everything the bell holds.
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      refreshUnreadAfterRead(client);
      await act(async () => {
        vi.advanceTimersByTime(UNREAD_AFTER_READ_MS);
      });
    } finally {
      vi.useRealTimers();
    }
    await act(async () => {
      await client.invalidateQueries({ queryKey: bellQueryKeys.all });
    });
    expect(mocks.count).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('notification-bell')).not.toBeInTheDocument();

    // The next page load asks again.
    cleanup();
    mocks.count.mockResolvedValue(2);
    renderBell();
    expect(await screen.findByTestId('notification-badge')).toHaveTextContent('2');
    expect(mocks.count).toHaveBeenCalledTimes(2);
  });

  it('lists chat rows from their chat fields and others generically, then marks and closes on open', async () => {
    renderBell();
    fireEvent.click(await screen.findByTestId('notification-bell'));
    expect(await screen.findByText(headline)).toBeInTheDocument();
    expect(screen.getByText('look @Bo')).toBeInTheDocument();
    expect(screen.getByText('Sam invited you to debate')).toBeInTheDocument();
    expect(screen.getByText('New notification')).toBeInTheDocument();
    expect(mocks.feed).toHaveBeenCalledWith('https://n.example', 'tok', 'all', expect.anything());

    const row = screen.getByText(headline).closest('a')!;
    expect(row).toHaveAttribute('href', `/space/${'a'.repeat(32)}/chat?message=m1`);
    fireEvent.click(row);
    await waitFor(() => expect(mocks.markRead).toHaveBeenCalledWith('https://n.example', 'tok', ['n1']));
    await waitFor(() => expect(screen.queryByTestId('notification-panel')).not.toBeInTheDocument());
  });

  it('drops the optimistic read when marking a row fails', async () => {
    mocks.markRead.mockRejectedValue(new Error('500'));
    const client = renderBell();
    fireEvent.click(await screen.findByTestId('notification-bell'));
    fireEvent.click((await screen.findByText(headline)).closest('a')!);
    await waitFor(() => expect(mocks.markRead).toHaveBeenCalled());
    await waitFor(() =>
      expect(client.getQueryState(bellQueryKeys.feed('did:privy:1', 'all'))?.isInvalidated).toBe(true)
    );
  });

  it('keeps the optimistic read when marking a row succeeds', async () => {
    const client = renderBell();
    fireEvent.click(await screen.findByTestId('notification-bell'));
    fireEvent.click((await screen.findByText(headline)).closest('a')!);
    await waitFor(() => expect(mocks.markRead).toHaveBeenCalled());
    await act(async () => {});
    const feed = client.getQueryState<FeedPage>(bellQueryKeys.feed('did:privy:1', 'all'));
    expect(feed?.isInvalidated).toBe(false);
    expect(feed?.data?.items.find(item => item.id === 'n1')?.read).toBe(true);
  });

  it('marks all read up to the newest listed, and reads the badge again', async () => {
    renderBell();
    fireEvent.click(await screen.findByTestId('notification-bell'));
    await screen.findByText(headline);
    const before = mocks.count.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(mocks.markAll).toHaveBeenCalledWith('https://n.example', 'tok', '2026-12-07T11:00:00Z'));
    await waitFor(() => expect(mocks.count.mock.calls.length).toBeGreaterThan(before));
  });

  it('marks only the listed mentions on the Mentions tab', async () => {
    const reply: FeedItem = { ...chatItem, id: 'n9', type: 'chat_reply', read: true };
    mocks.feed.mockImplementation(async (_b: string, _t: string, kind: string): Promise<FeedPage> => ({
      items: kind === 'mentions' ? [chatItem, reply] : [chatItem, debateItem],
      chatUnavailable: false,
    }));
    renderBell();
    fireEvent.click(await screen.findByTestId('notification-bell'));
    await screen.findByText(headline);
    fireEvent.click(screen.getByRole('tab', { name: 'Mentions' }));
    await waitFor(() =>
      expect(mocks.feed).toHaveBeenCalledWith('https://n.example', 'tok', 'mentions', expect.anything())
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(mocks.markRead).toHaveBeenCalledWith('https://n.example', 'tok', ['n1']));
    expect(mocks.markAll).not.toHaveBeenCalled();
  });

  it('draws a row whose actor is unknown with a neutral avatar and no name', async () => {
    mocks.feed.mockResolvedValue({
      items: [{ ...chatItem, chat: { ...chatItem.chat!, actorId: null } }],
      chatUnavailable: false,
    });
    renderBell();
    fireEvent.click(await screen.findByTestId('notification-bell'));
    const row = (
      await screen.findByText(
        (_: string, element: Element | null) =>
          element?.tagName === 'SPAN' && element.textContent === 'Someone mentioned you in Geo'
      )
    ).closest('a')!;
    expect(row.querySelector('svg')).not.toBeNull();
    expect(row.querySelector('img')).toBeNull();
  });

  it('says when chat items could not load, and shows the empty state on the Mentions tab', async () => {
    mocks.feed.mockImplementation(async (_b: string, _t: string, kind: string): Promise<FeedPage> =>
      kind === 'mentions' ? { items: [], chatUnavailable: true } : { items: [debateItem], chatUnavailable: false }
    );
    renderBell();
    fireEvent.click(await screen.findByTestId('notification-bell'));
    await screen.findByText('Sam invited you to debate');
    fireEvent.click(screen.getByRole('tab', { name: 'Mentions' }));
    expect(await screen.findByTestId('notification-empty')).toBeInTheDocument();
    expect(screen.getByText('Chat notifications couldn’t be loaded.')).toBeInTheDocument();
  });

  it('keeps one panel open at a time with the debates hub', async () => {
    render(
      <JotaiProvider store={createStore()}>
        <QueryClientProvider client={newClient()}>
          <HubProbe />
          <NotificationBell />
        </QueryClientProvider>
      </JotaiProvider>
    );
    fireEvent.click(screen.getByTestId('hub-probe'));
    expect(screen.getByTestId('hub-probe')).toHaveTextContent('hub open');
    fireEvent.click(await screen.findByTestId('notification-bell'));
    expect(await screen.findByTestId('notification-panel')).toBeInTheDocument();
    expect(screen.getByTestId('hub-probe')).toHaveTextContent('hub closed');
    fireEvent.click(screen.getByTestId('hub-probe'));
    await waitFor(() => expect(screen.queryByTestId('notification-panel')).not.toBeInTheDocument());
  });

  it('opens as a sheet on a phone', async () => {
    mocks.phone = true;
    renderBell();
    fireEvent.click(await screen.findByTestId('notification-bell'));
    expect(await screen.findByRole('dialog', { name: 'Notifications' })).toBeInTheDocument();
    expect(await screen.findByText(headline)).toBeInTheDocument();
  });
});
