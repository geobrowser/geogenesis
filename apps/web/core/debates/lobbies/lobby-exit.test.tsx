import { cleanup, render, renderHook, waitFor } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { lastPageOutsideDebates, rememberLastPageOutsideDebates } from '../debate-return-navigation';
import type { LobbyPresenceState } from './hooks';
import { LastPageOutsideDebatesTracker, useExitLobbyWhenOut, useLobbyExitHref } from './lobby-exit';
import type { GuestSessionState } from './lobby-guest-session';
import type { LobbyPageView } from './lobby-view';
import { RoomCapabilitiesProvider } from './room-capabilities';

const mocks = vi.hoisted(() => ({ replace: vi.fn(), toast: vi.fn(), lobbyLeft: vi.fn(), spaceCalls: true }));

vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: () => mocks.spaceCalls }));

vi.mock('./lobby-analytics', () => ({ lobbyLeft: mocks.lobbyLeft }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: () => '/debate/lobby-1',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('~/core/hooks/use-toast', () => ({ useSetToast: () => mocks.toast }));

type Props = {
  access: LobbyPageView['access'] | null;
  presence: LobbyPresenceState;
  guestStatus: GuestSessionState['status'];
  fresh: boolean;
};

const ADMITTED: LobbyPageView['access'] = { status: 'admitted' };
const ENDED: LobbyPageView['access'] = { status: 'closed', reason: 'ended' };
const BANNED = { status: 'banned' } as LobbyPageView['access'];

function renderExit(initial: Props) {
  return renderHook(
    (props: Props) =>
      useExitLobbyWhenOut({ ...props, lobbyId: 'lobby-exit', name: 'Friday debates', exitHref: '/space/s1/e1' }),
    { initialProps: initial }
  );
}

const joined: Props = { access: ADMITTED, presence: { status: 'joined' }, guestStatus: 'idle', fresh: true };

beforeEach(() => {
  window.sessionStorage.clear();
  mocks.replace.mockReset();
  mocks.toast.mockReset();
  mocks.lobbyLeft.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('useExitLobbyWhenOut analytics (GEO-3311)', () => {
  it('ends the visit as lobby_ended when a refetched view closes the lobby before the heartbeat, before leaving the page', () => {
    const order: string[] = [];
    mocks.lobbyLeft.mockImplementation(() => order.push('lobby_left'));
    mocks.replace.mockImplementation(() => order.push('route'));
    const { rerender } = renderExit(joined);
    // Presence is still joined: no heartbeat has said so yet.
    rerender({ ...joined, access: ENDED });

    expect(mocks.lobbyLeft.mock.calls).toEqual([['lobby-exit', 'lobby_ended']]);
    expect(order).toEqual(['lobby_left', 'route']);
  });

  it.each([
    ['a ban in the view', { ...joined, access: BANNED }, 'unknown'],
    ['a ban from the heartbeat', { ...joined, presence: { status: 'dropped', reason: 'banned' } }, 'unknown'],
    ['a removal', { ...joined, presence: { status: 'dropped', reason: 'removed' } }, 'unknown'],
    ['Leave', { ...joined, presence: { status: 'left' } }, 'left'],
  ] as const)('reports %s as the heartbeat path does', (_case, props, exit) => {
    const { rerender } = renderExit(joined);
    rerender(props as Props);
    expect(mocks.lobbyLeft.mock.calls).toEqual([['lobby-exit', exit]]);
  });

  it('reports nothing for arriving at a lobby that had already ended', () => {
    renderExit({ ...joined, access: ENDED, presence: { status: 'idle' }, fresh: true });
    expect(mocks.lobbyLeft).not.toHaveBeenCalled();
  });
});

describe('useExitLobbyWhenOut', () => {
  it('goes back on Leave, without a toast', () => {
    const { result, rerender } = renderExit(joined);
    expect(result.current).toBe(false);
    rerender({ ...joined, presence: { status: 'left' } });
    expect(result.current).toBe(true);
    expect(mocks.replace).toHaveBeenCalledWith('/space/s1/e1');
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it.each([
    ['ended', 'This lobby has ended'],
    ['removed', 'A host removed you from this lobby.'],
    ['banned', 'A host has blocked you from Friday debates.'],
  ] as const)('goes back with a toast when dropped as %s', (reason, notice) => {
    const { rerender } = renderExit(joined);
    rerender({ ...joined, presence: { status: 'dropped', reason } });
    expect(mocks.replace).toHaveBeenCalledWith('/space/s1/e1');
    expect(mocks.toast.mock.calls[0][0].props.children).toBe(notice);
  });

  it('goes back once the lobby closes or bans the viewer while the page is open', () => {
    const ended = renderExit(joined);
    ended.rerender({ ...joined, access: ENDED });
    expect(mocks.replace).toHaveBeenCalledTimes(1);
    ended.unmount();

    const banned = renderExit({ ...joined, presence: { status: 'idle' } });
    banned.rerender({ ...joined, presence: { status: 'idle' }, access: BANNED });
    expect(mocks.replace).toHaveBeenCalledTimes(2);
  });

  it('leaves the card in place for a lobby that had already ended or banned them on arrival', () => {
    const { result, rerender } = renderExit({ ...joined, access: null, presence: { status: 'idle' } });
    rerender({ ...joined, access: ENDED, presence: { status: 'idle' } });
    rerender({ ...joined, access: BANNED, presence: { status: 'idle' } });
    expect(result.current).toBe(false);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('takes only a view read on this page as the lobby having been open here, not a cached one', () => {
    // Back on a lobby seen open a minute ago: the cache says open until the refetch says ended.
    const arrival: Props = { access: ADMITTED, presence: { status: 'idle' }, guestStatus: 'idle', fresh: false };
    const { result, rerender } = renderExit(arrival);
    rerender({ ...arrival, access: ENDED, fresh: true });
    expect(result.current).toBe(false);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('keeps the removed notice for someone removed before this visit', () => {
    const { rerender } = renderExit({ ...joined, presence: { status: 'idle' } });
    rerender({ ...joined, presence: { status: 'dropped', reason: 'removed' } });
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('goes back when a host removes a listening guest, but not one removed on arrival', () => {
    const guest: Props = { access: ADMITTED, presence: { status: 'idle' }, guestStatus: 'starting', fresh: true };
    const arrival = renderExit(guest);
    arrival.rerender({ ...guest, guestStatus: 'removed' });
    expect(mocks.replace).not.toHaveBeenCalled();
    arrival.unmount();

    const listening = renderExit({ ...guest, guestStatus: 'listening' });
    listening.rerender({ ...guest, guestStatus: 'removed' });
    expect(mocks.replace).toHaveBeenCalledWith('/space/s1/e1');
  });

  it('navigates only once, and stays leaving until the route changes', () => {
    const { result, rerender } = renderExit(joined);
    rerender({ ...joined, presence: { status: 'dropped', reason: 'ended' } });
    rerender({ ...joined, presence: { status: 'dropped', reason: 'ended' }, access: ENDED });
    // A refetch reopening the view must not bring the card back mid-navigation.
    rerender({ ...joined, presence: { status: 'idle' } });
    expect(result.current).toBe(true);
    expect(mocks.replace).toHaveBeenCalledTimes(1);
  });
});

describe('a space call closing while its page is open', () => {
  const CALL = { purpose: 'call' as const, spaceId: 's1', exitHref: '/space/s1' };
  const CANCELLED: LobbyPageView['access'] = { status: 'closed', reason: 'cancelled' };
  const waiting: Props = {
    access: { status: 'not_yet_open', opens_at: '2026-12-02T15:00:00Z' } as LobbyPageView['access'],
    presence: { status: 'idle' },
    guestStatus: 'idle',
    fresh: true,
  };
  const inCall = (initial: Props) =>
    renderHook(
      (props: Props) => useExitLobbyWhenOut({ ...props, lobbyId: 'call-exit', name: 'Weekly', exitHref: '/space/s1' }),
      {
        initialProps: initial,
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <RoomCapabilitiesProvider purpose={CALL}>{children}</RoomCapabilitiesProvider>
        ),
      }
    );
  afterEach(() => {
    mocks.spaceCalls = true;
  });

  // A delete and a schedule edit both close the unopened room as cancelled.
  it.each(['a delete', 'a schedule edit'])('keeps the page for its cancelled card after %s', () => {
    const { result, rerender } = inCall(waiting);
    rerender({ ...waiting, access: CANCELLED });
    expect(result.current).toBe(false);
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('goes back as before with the flag off', () => {
    mocks.spaceCalls = false;
    const { rerender } = inCall(waiting);
    rerender({ ...waiting, access: CANCELLED });
    expect(mocks.replace).toHaveBeenCalledWith('/space/s1');
  });

  it('goes back when a call ends or closes with someone in it', () => {
    const first = inCall(joined);
    first.rerender({ ...joined, access: ENDED });
    expect(mocks.replace).toHaveBeenCalledTimes(1);
    expect(mocks.toast.mock.calls[0][0].props.children).toBe('This call has ended');
    first.unmount();
    const second = inCall(joined);
    second.rerender({ ...joined, access: { status: 'closed', reason: 'empty_idle' } as LobbyPageView['access'] });
    expect(mocks.replace).toHaveBeenCalledTimes(2);
  });

  it('words an ended call as before with the flag off', () => {
    mocks.spaceCalls = false;
    const { rerender } = inCall(joined);
    rerender({ ...joined, access: ENDED });
    expect(mocks.toast.mock.calls[0][0].props.children).toBe('This lobby has ended');
  });

  it('goes back from a lobby closed or cancelled before it opened', () => {
    for (const reason of ['empty_idle', 'cancelled']) {
      const { rerender, unmount } = renderExit(waiting);
      rerender({ ...waiting, access: { status: 'closed', reason } as LobbyPageView['access'] });
      unmount();
    }
    expect(mocks.replace).toHaveBeenCalledTimes(2);
  });
});

describe('the page before the lobby', () => {
  it('skips lobbies and debate rooms, so the page that opened the lobby survives a debate', () => {
    rememberLastPageOutsideDebates('/space/s1/e1?tab=debates');
    rememberLastPageOutsideDebates('/debate/lobby-1');
    rememberLastPageOutsideDebates('/space/s1/debates/d1');
    expect(lastPageOutsideDebates()).toBe('/space/s1/e1?tab=debates');
  });

  it('ignores an href that would leave the site', () => {
    rememberLastPageOutsideDebates('//evil.example/path');
    expect(lastPageOutsideDebates()).toBeNull();
  });

  it('is read once, when the lobby page mounts, and falls back to Explore', () => {
    const fallback = renderHook(() => useLobbyExitHref());
    expect(fallback.result.current).toBe('/explore');

    rememberLastPageOutsideDebates('/space/s1/e1');
    const stored = renderHook(() => useLobbyExitHref());
    expect(stored.result.current).toBe('/space/s1/e1');
    rememberLastPageOutsideDebates('/space/s2/e2');
    stored.rerender();
    expect(stored.result.current).toBe('/space/s1/e1');
  });
});

describe('LastPageOutsideDebatesTracker', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('follows a jump within the page, which changes neither the path nor the search', async () => {
    window.history.replaceState(null, '', '/space/s1/e1');
    render(<LastPageOutsideDebatesTracker />);
    expect(lastPageOutsideDebates()).toBe('/space/s1/e1');

    // A block link's own anchor: the browser fires `hashchange`, and Next's hooks see no change.
    window.location.hash = '#block-7';
    await waitFor(() => expect(lastPageOutsideDebates()).toBe('/space/s1/e1#block-7'));
  });
});
