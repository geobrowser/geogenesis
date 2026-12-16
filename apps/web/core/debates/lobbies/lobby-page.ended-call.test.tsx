import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DebateLobbyView } from '../api';

const mocks = vi.hoisted(() => ({ flag: true, lobby: undefined as DebateLobbyView | undefined }));

vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: () => mocks.flag }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('../hooks')>()),
  useGeoChatAuth: () => ({ ready: true, authenticated: true, accountKey: 'acct', getPrivyIdentityToken: vi.fn() }),
}));
vi.mock('../matchmaking/hooks', () => ({ useMatchmakingScope: vi.fn() }));
vi.mock('../use-current-geo-chat-user-id', () => ({ useCurrentGeoChatUserId: () => 'sam' }));
vi.mock('./hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('./hooks')>()),
  useDebateLobby: () => ({ data: mocks.lobby, isError: false, isFetchedAfterMount: true, refetch: vi.fn() }),
  useLobbyPresence: () => ({ state: { status: 'idle' } }),
}));
vi.mock('./lobby-guest-hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('./lobby-guest-hooks')>()),
  useDebateLobbyGuestView: () => ({ data: undefined, isError: false, refetch: vi.fn() }),
  useLobbyGuestSession: () => ({ state: { status: 'idle' } }),
}));
vi.mock('./lobby-guest-sign-in', () => ({ useLobbySignInPrompt: vi.fn(), useLobbyGuestSignIn: () => vi.fn() }));
vi.mock('./lobby-host-lobbies', () => ({
  useListedLobbies: () => [],
  nextLobbyByHost: () => null,
  usePreOpenHosts: () => [],
}));
vi.mock('./lobby-reminder-press', () => ({
  useLobbyReminderPress: () => ({ error: null }),
  LobbyReminderError: () => null,
}));
vi.mock('~/core/space-calls/recording/ended-call-recording', () => ({
  EndedCallRecording: () => <div data-testid="card-recording" />,
}));
vi.mock('~/partials/space-calls/ended-call-page', () => ({ EndedCallPage: () => <div data-testid="ended-page" /> }));

const { DebateLobbyPage } = await import('./lobby-page');
const { RoomCapabilitiesProvider } = await import('./room-capabilities');

afterEach(() => {
  cleanup();
  mocks.flag = true;
});

const past = {
  started_at: '2026-11-11T15:56:41Z',
  ended_at: '2026-11-11T17:08:03Z',
  duration_seconds: 4282,
  attendee_count: 1,
  guest_count: 0,
  attendees: [],
};

function open(room: { purpose?: 'call' | 'lobby'; access?: object; past?: object | null } = {}) {
  const { purpose = 'call', access = { status: 'closed', reason: 'ended' } } = room;
  // Explicit `undefined` stays undefined: an older geo-chat.
  const pastValue = 'past' in room ? room.past : past;
  mocks.lobby = {
    lobby_id: 'room1',
    name: 'Weekly',
    purpose,
    call: { space_id: 'space1', space_name: 'Crypto', started_by: null, past: pastValue },
    access,
    members: [],
    viewer: { role: 'listener', creator: false, hosting: false, connected: false, stepped_out: false },
  } as unknown as DebateLobbyView;
  render(
    <RoomCapabilitiesProvider
      purpose={purpose === 'call' ? { purpose, spaceId: 'space1', exitHref: '/space/space1' } : { purpose }}
    >
      <DebateLobbyPage lobbyId="room1" />
    </RoomCapabilitiesProvider>
  );
}

const card = () => screen.queryByTestId('lobby-state-card');
const page = () => screen.queryByTestId('ended-page');

describe('a closed room', () => {
  it.each(['ended', 'empty_idle'])('that was a held call (%s) gets its page', reason => {
    open({ access: { status: 'closed', reason } });
    expect(page()).toBeInTheDocument();
    expect(card()).not.toBeInTheDocument();
  });

  it.each([
    ['never held or not for this viewer', null],
    ['from an older geo-chat', undefined],
  ])('keeps the card and its recording for a call %s', (_why, value) => {
    open({ past: value });
    expect(page()).not.toBeInTheDocument();
    expect(card()).toHaveTextContent('This call has ended');
    expect(screen.getByTestId('card-recording')).toBeInTheDocument();
  });

  it('keeps the cancelled card', () => {
    open({ access: { status: 'closed', reason: 'cancelled' } });
    expect(page()).not.toBeInTheDocument();
    expect(card()).toHaveTextContent('This call was cancelled');
  });

  it('keeps the card with the flag off', () => {
    mocks.flag = false;
    open();
    expect(page()).not.toBeInTheDocument();
    expect(card()).toBeInTheDocument();
  });

  it('keeps the card for a lobby', () => {
    open({ purpose: 'lobby' });
    expect(page()).not.toBeInTheDocument();
    expect(card()).toHaveTextContent('This lobby has ended');
    expect(screen.queryByTestId('card-recording')).not.toBeInTheDocument();
  });

  it('tells a banned viewer nothing about the call, whatever the view holds', () => {
    open({ access: { status: 'banned' } });
    expect(page()).not.toBeInTheDocument();
    expect(card()).toHaveTextContent('You can’t join this call');
  });
});
