import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DebateCallPast, DebateLobbyView } from '../api';

const mocks = vi.hoisted(() => ({ off: [] as string[], lobby: undefined as DebateLobbyView | undefined }));

vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: (id: string) => !mocks.off.includes(id) }));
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
vi.mock('~/design-system/avatar', () => ({ Avatar: () => <i /> }));
vi.mock('./lobby-header', async importOriginal => ({
  ...(await importOriginal<typeof import('./lobby-header')>()),
  useCopyLink: () => ({ copied: false, copy: vi.fn() }),
}));
vi.mock('~/core/space-calls/recording/ended-call-recording', () => ({
  EndedCallRecording: () => null,
  EndedRecordingBody: () => null,
  PublishToggle: () => null,
  canPublishEndedRecording: () => false,
  useEndedCallRecording: () => null,
}));
vi.mock('~/core/space-chat/hooks', () => ({
  useCallChatReplyTotal: (roomId: string | null) => (roomId ? 3 : null),
}));
vi.mock('~/core/space-calls/series/past-calls', () => ({ useSpacePastCalls: () => ({ data: undefined }) }));
vi.mock('~/partials/space-chat/call-chat-panel', () => ({
  CallChatPanel: (props: Record<string, unknown>) => <div data-testid="call-chat">{JSON.stringify(props)}</div>,
}));

const { DebateLobbyPage } = await import('./lobby-page');
const { RoomCapabilitiesProvider } = await import('./room-capabilities');

afterEach(() => {
  cleanup();
  mocks.off = [];
});

const past: DebateCallPast = {
  started_at: '2026-11-11T15:56:41Z',
  ended_at: '2026-11-11T17:08:03Z',
  duration_seconds: 4282,
  attendee_count: 1,
  guest_count: 0,
  attendees: [],
};

function open(room: string | null | undefined, reason = 'ended', held = true) {
  mocks.lobby = {
    lobby_id: 'call1',
    name: 'Weekly',
    purpose: 'call',
    call: {
      space_id: 'space1',
      space_name: 'Crypto',
      started_by: null,
      chat_room_id: room,
      past: held ? past : null,
      agenda: { body: 'Intros', updated_at: 'x', updated_by: null },
    },
    access: { status: 'closed', reason },
    members: [],
    viewer: { role: 'listener', creator: false, hosting: false, connected: false, stepped_out: false },
  } as unknown as DebateLobbyView;
  render(
    <RoomCapabilitiesProvider purpose={{ purpose: 'call', spaceId: 'space1', exitHref: '/space/space1' }}>
      <DebateLobbyPage lobbyId="call1" />
    </RoomCapabilitiesProvider>
  );
}

const page = () => screen.queryByTestId('ended-call-page');
const tab = () => screen.queryByRole('tab', { name: 'Chat' });

describe('an ended call’s chat', () => {
  it('is on its Chat tab, mounted once the tab is open', () => {
    open('room1');
    expect(page()).toBeInTheDocument();
    expect(screen.getByText('Intros')).toBeInTheDocument();
    expect(screen.queryByTestId('call-chat')).not.toBeInTheDocument();
    fireEvent.click(tab()!);
    expect(JSON.parse(screen.getByTestId('call-chat').textContent!)).toEqual({
      callId: 'call1',
      spaceId: 'space1',
      roomId: 'room1',
      untitled: true,
      className: 'min-h-0 flex-1',
    });
    expect(screen.getByText('Messages in thread').nextSibling).toHaveTextContent('3');
  });

  it.each([
    ['null', null],
    ['absent', undefined],
  ])('has no tab with a room id that is %s', (_why, room) => {
    open(room);
    expect(page()).toBeInTheDocument();
    expect(tab()).not.toBeInTheDocument();
  });

  it('has no tab with the space chat flag off', () => {
    mocks.off = ['spaceChat'];
    open('room1');
    expect(page()).toBeInTheDocument();
    expect(tab()).not.toBeInTheDocument();
    expect(screen.queryByText('Messages in thread')).not.toBeInTheDocument();
  });

  it.each([
    ['cancelled', 'cancelled', true],
    ['never held', 'ended', false],
  ])('is not drawn for a call that was %s', (_why, reason, held) => {
    open('room1', reason, held);
    expect(page()).not.toBeInTheDocument();
    expect(tab()).not.toBeInTheDocument();
  });
});
