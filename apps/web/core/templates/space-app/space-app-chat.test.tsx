import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { embeddedSpaceChatPaths } from '~/core/space-chat/navigation';

const GAIA = 'ee46a2be23c092579cbd41365b54a9e0';
const APP = '/space/50c40aa5b7284f6ebcc3c643deaa30f2';

const mocks = vi.hoisted(() => ({
  flag: true,
  supported: true as boolean | undefined,
  search: '',
  roomsEnabled: [] as boolean[],
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/space/50c40aa5b7284f6ebcc3c643deaa30f2',
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="space-chat" /> }));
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

const { SpaceAppChatProvider, spaceAppChatHref } = await import('./space-app-chat');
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

beforeEach(() => {
  mocks.flag = true;
  mocks.supported = true;
  mocks.search = '';
  mocks.roomsEnabled = [];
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
    expect(screen.getByRole('region', { name: 'Chat' })).toHaveClass('[&~main]:hidden');
  });

  it('closes the chat, channel and thread before the app selects its tab', () => {
    mocks.search = 'tab=chat&channel=markets&message=m1';
    window.history.replaceState(null, '', `${APP}?tab=chat&channel=markets&message=m1`);
    const onSelectTab = vi.fn(() => expect(window.location.search).toBe(''));
    renderHeader({ onSelectTab });
    fireEvent.click(screen.getByRole('tab', { name: 'Map' }));
    expect(onSelectTab).toHaveBeenCalledWith('map');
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

  it('keeps #general, channels and messages on the app page', () => {
    expect(paths.tab(GAIA)).toBe(`${APP}?tab=chat`);
    expect(paths.channel(GAIA, 'general')).toBe(`${APP}?tab=chat`);
    expect(paths.channel(GAIA, 'my channel')).toBe(`${APP}?tab=chat&channel=my%20channel`);
    expect(paths.message(GAIA, 'general', 'm/1')).toBe(`${APP}?tab=chat&message=m%2F1`);
    expect(paths.message(GAIA, 'markets', 'm1')).toBe(`${APP}?tab=chat&channel=markets&message=m1`);
  });
});
