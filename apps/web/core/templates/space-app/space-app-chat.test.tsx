import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import * as React from 'react';

import { compile } from 'tailwindcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { embeddedSpaceChatPaths, pushEmbeddedChat } from '~/core/space-chat/navigation';

const GAIA = 'ee46a2be23c092579cbd41365b54a9e0';
const APP = '/space/50c40aa5b7284f6ebcc3c643deaa30f2';

const mocks = vi.hoisted(() => ({
  flag: true,
  supported: true as boolean | undefined,
  search: '',
  roomsEnabled: [] as boolean[],
  /** While set, the lazy chat suspends on it. */
  chatPending: null as Promise<void> | null,
  loadChatTab: vi.fn(() => Promise.resolve({ SpaceChatTab: () => null })),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/space/50c40aa5b7284f6ebcc3c643deaa30f2',
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock('next/dynamic', async () => {
  const { use } = await import('react');
  return {
    default: () =>
      function LazyChat() {
        if (mocks.chatPending) use(mocks.chatPending);
        return <div data-testid="space-chat" />;
      },
  };
});
vi.mock('./load-space-chat-tab', () => ({ loadSpaceChatTab: mocks.loadChatTab }));
vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: () => mocks.flag }));
vi.mock('~/core/space-chat/hooks', () => ({
  useSpaceChatRooms: (_: string, enabled: boolean) => {
    mocks.roomsEnabled.push(enabled);
    return {
      data:
        mocks.supported === undefined
          ? undefined
          : { supported: mocks.supported, rooms: [{ unread_count: 4 }], channelsEnabled: true },
    };
  },
}));
vi.mock('./space-share-dialog', () => ({ SpaceShareButton: () => null }));

const { CLOSE_TIMEOUT_MS, SpaceAppChatProvider, SpaceAppChatSection, createSpaceAppChatControls, spaceAppChatHref } =
  await import('./space-app-chat');
const { SpaceAppHeader } = await import('./space-app-header');

const TABS = [
  { id: 'discover', label: 'Discover' },
  { id: 'map', label: 'Map' },
] as const;

function renderHeader({ linked = true, onSelectTab = vi.fn() } = {}) {
  const header = (
    <>
      <SpaceAppHeader title="Travel" tabs={TABS} activeTab="discover" onSelectTab={onSelectTab} />
      <main data-testid="app-main" />
    </>
  );
  render(linked ? <SpaceAppChatProvider gaiaSpaceId={GAIA}>{header}</SpaceAppChatProvider> : header);
  return { onSelectTab };
}

const tabNames = () => screen.getAllByRole('tab').map(tab => tab.textContent);

/** Back or Forward in jsdom's history, resolved once its popstate has fired. */
function traverse(delta: number) {
  return new Promise<void>(resolve => {
    window.addEventListener('popstate', () => resolve(), { once: true });
    window.history.go(delta);
  });
}
const here = () => window.location.pathname + window.location.search;

beforeEach(() => {
  mocks.flag = true;
  mocks.supported = true;
  mocks.search = '';
  mocks.roomsEnabled = [];
  mocks.loadChatTab.mockClear();
  window.history.replaceState(null, '', `${APP}?tab=map`);
});
afterEach(cleanup);

describe('space app Chat tab', () => {
  it('appends Chat, with its unread badge, for a linked app with the flag on', () => {
    renderHeader();
    expect(tabNames()).toEqual(['Discover', 'Map', 'Chat4']);
  });

  it('offers no Chat for an unlinked app, and reads no rooms', () => {
    renderHeader({ linked: false });
    expect(tabNames()).toEqual(['Discover', 'Map']);
    expect(mocks.roomsEnabled).toEqual([]);
  });

  it('offers no Chat with the flag off, and reads no rooms', () => {
    mocks.flag = false;
    renderHeader();
    expect(tabNames()).toEqual(['Discover', 'Map']);
    expect(mocks.roomsEnabled.every(enabled => !enabled)).toBe(true);
  });

  it('offers no Chat where geo-chat has no rooms for the space', () => {
    mocks.supported = false;
    renderHeader();
    expect(tabNames()).toEqual(['Discover', 'Map']);
  });

  it('opens the chat in the URL without telling the app', () => {
    const { onSelectTab } = renderHeader();
    fireEvent.click(screen.getByRole('tab', { name: /Chat/ }));
    expect(window.location.search).toBe('?tab=chat');
    expect(onSelectTab).not.toHaveBeenCalled();
  });

  it('shows the chat in place of the app while open, with only Chat active', () => {
    mocks.search = 'tab=chat';
    renderHeader();
    expect(screen.getByTestId('space-chat')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Chat/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Discover' })).toHaveAttribute('aria-selected', 'false');
  });

  it('hides the app main that follows it', async () => {
    const hide = '[&~main]:hidden';
    const built = (await compile('@tailwind utilities;', { base: '/' })).build([hide]);
    expect(built).toMatch(/\{\s*&~main\s*\{\s*display: none;\s*\}\s*\}/);
    // jsdom's selector engine can't match Tailwind's escaped class: the same rule on the section.
    const style = document.createElement('style');
    style.textContent = '[data-space-app-chat]~main{display:none}';
    document.head.append(style);
    try {
      renderHeader();
      expect(screen.getByTestId('app-main')).toBeVisible();
      cleanup();
      mocks.search = 'tab=chat';
      renderHeader();
      expect(screen.getByRole('region', { name: 'Chat' })).toHaveClass(hide);
      expect(screen.getByTestId('app-main')).not.toBeVisible();
    } finally {
      style.remove();
    }
  });

  it('leaves the URL to the app when a tab is picked with the chat closed', () => {
    window.history.replaceState(null, '', `${APP}?tab=map&x=1`);
    const onSelectTab = vi.fn(() => expect(here()).toBe(`${APP}?tab=map&x=1`));
    renderHeader({ onSelectTab });
    fireEvent.click(screen.getByRole('tab', { name: 'Discover' }));
    expect(onSelectTab).toHaveBeenCalledWith('discover');
  });

  it('leaves an open chat for the app tab before the app selects it', async () => {
    pushEmbeddedChat(`${APP}?tab=chat`);
    pushEmbeddedChat(`${APP}?tab=chat&channel=markets`);
    mocks.search = 'tab=chat&channel=markets';
    const seen: string[] = [];
    const onSelectTab = vi.fn(() => seen.push(here()));
    renderHeader({ onSelectTab });
    fireEvent.click(screen.getByRole('tab', { name: 'Discover' }));
    await waitFor(() => expect(onSelectTab).toHaveBeenCalledWith('discover'));
    expect(seen).toEqual([`${APP}?tab=map`]);
  });
});

describe('space app chat loading', () => {
  it('waits for the chat code inside the chat, not the route boundary that holds the whole space', async () => {
    let done!: () => void;
    mocks.chatPending = new Promise<void>(resolve => (done = resolve));
    await act(async () => {
      render(
        <React.Suspense fallback={<div data-testid="route-loading" />}>
          <SpaceAppChatSection gaiaSpaceId={GAIA} />
          <main data-testid="app-main" />
        </React.Suspense>
      );
    });
    expect(await screen.findByLabelText('Loading chat')).toBeInTheDocument();
    expect(screen.queryByTestId('route-loading')).not.toBeInTheDocument();
    expect(screen.getByTestId('app-main')).toBeInTheDocument();
    mocks.chatPending = null;
    await act(async () => done());
    expect(await screen.findByTestId('space-chat')).toBeInTheDocument();
  });

  it('fetches no chat code with the flag off', async () => {
    mocks.flag = false;
    renderHeader();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mocks.loadChatTab).not.toHaveBeenCalled();
  });

  it('fetches the chat code once the Chat tab shows', async () => {
    renderHeader();
    await waitFor(() => expect(mocks.loadChatTab).toHaveBeenCalledTimes(1));
  });
});

describe('space app chat history', () => {
  let controls: ReturnType<typeof createSpaceAppChatControls>;
  beforeEach(() => {
    controls = createSpaceAppChatControls();
    window.history.pushState(null, '', '/before');
  });
  afterEach(() => controls.dispose());

  it('opens the chat as a new entry, so Back returns to the app tab', async () => {
    window.history.pushState(null, '', `${APP}?tab=map`);
    const length = window.history.length;
    controls.openChat();
    expect(window.history.length).toBe(length + 1);
    expect(here()).toBe(`${APP}?tab=chat`);
    await traverse(-1);
    expect(here()).toBe(`${APP}?tab=map`);
  });

  it('steps Back and Forward through the chat and its channels', async () => {
    window.history.pushState(null, '', `${APP}?tab=map`);
    controls.openChat();
    pushEmbeddedChat(`${APP}?tab=chat&channel=markets`);
    await traverse(-1);
    expect(here()).toBe(`${APP}?tab=chat`);
    await traverse(-1);
    expect(here()).toBe(`${APP}?tab=map`);
    await traverse(2);
    expect(here()).toBe(`${APP}?tab=chat&channel=markets`);
  });

  it('closes back to the app entry: Back leaves the app, Forward reopens the chat', async () => {
    window.history.pushState(null, '', `${APP}?tab=map`);
    controls.openChat();
    pushEmbeddedChat(`${APP}?tab=chat&channel=markets`);
    await new Promise<void>(resolve =>
      controls.closeChat(() => {
        window.history.replaceState(null, '', `${APP}?tab=destinations`);
        resolve();
      })
    );
    expect(here()).toBe(`${APP}?tab=destinations`);
    await traverse(-1);
    expect(here()).toBe('/before');
    await traverse(2);
    expect(here()).toBe(`${APP}?tab=chat`);
  });

  it('steps back once on a double tap, and ignores Chat until the close lands', async () => {
    window.history.pushState(null, '', `${APP}?tab=map`);
    controls.openChat();
    pushEmbeddedChat(`${APP}?tab=chat&channel=markets`);
    const go = vi.spyOn(window.history, 'go');
    const then = vi.fn();
    const landed = new Promise<void>(resolve => window.addEventListener('popstate', () => resolve(), { once: true }));
    controls.closeChat(then);
    controls.closeChat(then);
    controls.openChat();
    expect(go).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledWith(-2);
    await landed;
    expect(then).toHaveBeenCalledTimes(1);
    expect(here()).toBe(`${APP}?tab=map`);
    go.mockRestore();
    // The guard clears once the close lands.
    controls.openChat();
    expect(here()).toBe(`${APP}?tab=chat`);
  });

  it('opens once on a double click, so one Back closes the chat', async () => {
    window.history.pushState(null, '', `${APP}?tab=map`);
    const length = window.history.length;
    controls.openChat();
    controls.openChat();
    expect(window.history.length).toBe(length + 1);
    await traverse(-1);
    expect(here()).toBe(`${APP}?tab=map`);
  });

  it('pushes no second entry for a chat opened from a link', () => {
    window.history.pushState(null, '', `${APP}?tab=chat`);
    const length = window.history.length;
    controls.openChat();
    expect(window.history.length).toBe(length);
  });

  it('drops a close whose traversal lands on another chat entry, rewriting nothing', async () => {
    window.history.pushState(null, '', `${APP}?tab=map`);
    controls.openChat();
    pushEmbeddedChat(`${APP}?tab=chat&channel=markets`);
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
    const then = vi.fn();
    controls.closeChat(then);
    go.mockRestore();
    // A Back of the user's own lands one entry down, still in the chat.
    await traverse(-1);
    expect(here()).toBe(`${APP}?tab=chat`);
    expect(then).not.toHaveBeenCalled();
    // The close is dropped: the chat opens and closes again as usual.
    controls.openChat();
    expect(here()).toBe(`${APP}?tab=chat`);
  });

  it('gives up a close whose traversal never lands, so the chat still works', () => {
    vi.useFakeTimers();
    try {
      window.history.pushState(null, '', `${APP}?tab=map`);
      controls.openChat();
      const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
      const then = vi.fn();
      controls.closeChat(then);
      controls.openChat();
      expect(here()).toBe(`${APP}?tab=chat`);
      vi.advanceTimersByTime(CLOSE_TIMEOUT_MS);
      controls.closeChat(then);
      expect(go).toHaveBeenCalledTimes(2);
      go.mockRestore();
      expect(then).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a pending close on unmount', () => {
    window.history.pushState(null, '', `${APP}?tab=map`);
    controls.openChat();
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
    controls.closeChat(vi.fn());
    controls.dispose();
    controls.closeChat(vi.fn());
    expect(go).toHaveBeenCalledTimes(2);
    go.mockRestore();
  });

  it('keeps separate providers apart: one pending close blocks only its own', () => {
    window.history.pushState(null, '', `${APP}?tab=map`);
    controls.openChat();
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
    controls.closeChat(vi.fn());
    const other = createSpaceAppChatControls();
    other.closeChat(vi.fn());
    expect(go).toHaveBeenCalledTimes(2);
    go.mockRestore();
    other.dispose();
  });

  it('clears a chat opened from a link in place, with nothing to step back past', () => {
    window.history.pushState(null, '', `${APP}?tab=chat&channel=markets&message=m1`);
    const then = vi.fn(() => expect(here()).toBe(APP));
    controls.closeChat(then);
    expect(then).toHaveBeenCalled();
  });
});

describe('spaceAppChatHref', () => {
  it('opens on #general and keeps unrelated params', () => {
    expect(spaceAppChatHref(`https://geo.test${APP}?tab=map&x=1`, true)).toBe(`https://geo.test${APP}?tab=chat&x=1`);
    expect(spaceAppChatHref(`https://geo.test${APP}?tab=chat&channel=a&message=b`, true)).toBe(
      `https://geo.test${APP}?tab=chat`
    );
  });

  it('closes to the bare app URL', () => {
    expect(spaceAppChatHref(`https://geo.test${APP}?tab=chat&channel=a&message=b`, false)).toBe(
      `https://geo.test${APP}`
    );
  });
});

describe('embeddedSpaceChatPaths', () => {
  const paths = embeddedSpaceChatPaths(APP, 'chat');

  it("keeps the app's other query params on channels and messages", () => {
    const kept = embeddedSpaceChatPaths(APP, 'chat', 'campaign=x&tab=chat&channel=old&message=m0');
    expect(kept.tab(GAIA)).toBe(`${APP}?campaign=x&tab=chat`);
    expect(kept.channel(GAIA, 'markets')).toBe(`${APP}?campaign=x&tab=chat&channel=markets`);
    expect(kept.message(GAIA, 'markets', 'm1')).toBe(`${APP}?campaign=x&tab=chat&channel=markets&message=m1`);
  });

  it('keeps #general, channels and messages on the app page', () => {
    expect(paths.tab(GAIA)).toBe(`${APP}?tab=chat`);
    expect(paths.channel(GAIA, 'general')).toBe(`${APP}?tab=chat`);
    expect(paths.channel(GAIA, 'my channel')).toBe(`${APP}?tab=chat&channel=my+channel`);
    expect(paths.message(GAIA, 'general', 'm/1')).toBe(`${APP}?tab=chat&message=m%2F1`);
    expect(paths.message(GAIA, 'markets', 'm1')).toBe(`${APP}?tab=chat&channel=markets&message=m1`);
  });
});
