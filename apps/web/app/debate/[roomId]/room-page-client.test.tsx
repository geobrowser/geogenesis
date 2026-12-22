import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GeoChatRequestError } from '~/core/debates/api';

type Query<T> = { data: T | undefined; isLoading: boolean };

const mocks = vi.hoisted(() => ({
  session: { data: undefined, isLoading: true } as {
    data: { status: string; converted_debate_id: string | null } | undefined;
    isLoading: boolean;
  },
  debateStatus: { data: undefined, isLoading: false } as { data: string | undefined; isLoading: boolean },
  replace: vi.fn(),
  joinRefusal: null as string | null,
  /** geo-chat's answer for an id it has no room for. */
  noRoom: false,
  debatesApp: false,
  access: { status: 'admitted' } as { status: string; opens_at?: string },
  kind: 'debate' as 'debate' | 'lobby',
  authenticated: true,
  search: new URLSearchParams(),
  /** The guest view's answer: a lobby, not one (404), or still loading. */
  guestView: { data: undefined, isPending: true, fetchStatus: 'idle' } as {
    data: object | undefined;
    isPending: boolean;
    fetchStatus: string;
  },
  guestViewEnabled: [] as boolean[],
  notices: [] as unknown[],
  people: undefined as unknown[] | undefined,
  participants: ['jordan', 'maya'],
  viewerId: 'jordan' as string | null,
  /** The room is a space call, which `useSpaceCallRedirect` sends to its own page. */
  toCall: false,
  toCallEnabled: [] as boolean[],
}));

vi.mock('~/core/space-calls/space-call-page', () => ({
  useSpaceCallRedirect: (_roomId: string, enabled: boolean) => {
    mocks.toCallEnabled.push(enabled);
    return enabled && mocks.toCall;
  },
}));

vi.mock('~/core/debates/use-current-geo-chat-user-id', () => ({ useCurrentGeoChatUserId: () => mocks.viewerId }));
vi.mock('~/core/debates/matchmaking/use-geo-chat-user-summaries', () => ({
  useGeoChatUserSummaries: (people: { user_id: string; profile_space_id?: string; display_name?: string | null }[]) =>
    people.map(person => ({
      user_id: person.user_id,
      profile_space_id: person.profile_space_id ?? `${person.user_id}-space`,
      display_name: person.display_name ?? 'Maya',
      avatar_cid: null,
    })),
}));

vi.mock('~/core/debates/lobbies/lobby-guest-hooks', () => ({
  useDebateLobbyGuestView: (_lobbyId: string, { enabled }: { enabled: boolean }) => {
    mocks.guestViewEnabled.push(enabled);
    return enabled || mocks.guestView.data
      ? mocks.guestView
      : { data: undefined, isPending: true, fetchStatus: 'idle' };
  },
}));

vi.mock('~/core/debates/lobbies/lobby-page', () => ({
  DebateLobbyPage: ({ lobbyId }: { lobbyId: string }) => <div>lobby {lobbyId}</div>,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace, push: vi.fn() }),
  useSearchParams: () => mocks.search,
}));

vi.mock('~/core/debates/hooks', () => ({
  useGeoChatAuth: () => ({
    ready: true,
    authenticated: mocks.authenticated,
    accountKey: 'acct',
    getPrivyIdentityToken: vi.fn(),
  }),
}));

vi.mock('~/core/environment/app-variant', async importOriginal => ({
  ...(await importOriginal<object>()),
  get IS_DEBATES_APP() {
    return mocks.debatesApp;
  },
}));

vi.mock('~/core/debates/rooms/hooks', () => ({
  useDebateRoom: () => ({
    data: mocks.noRoom
      ? undefined
      : {
          room_id: 'room-1',
          kind: mocks.kind,
          access: mocks.access,
          starts_at: '2026-09-24T13:00:00.000Z',
          opens_at: '2026-09-24T12:50:00.000Z',
          scheduled_end_at: null,
          participants: mocks.participants,
          occupants: [],
          waiting: null,
          rematch_session_id: 'session-1',
          notices: mocks.notices,
          people: mocks.people,
        },
    error: mocks.noRoom ? new GeoChatRequestError('no such room', 'room_not_found', 404) : null,
    isError: mocks.noRoom,
  }),
  useRoomPresence: () => ({ connectionId: 'c', rejoin: vi.fn(), refusal: mocks.joinRefusal }),
  useDebateRoomPresence: () => null,
  useRoomSession: () => mocks.session,
  useDebateStatus: (debateId: string | null) =>
    debateId ? mocks.debateStatus : ({ data: undefined, isLoading: false } satisfies Query<string>),
}));

vi.mock('../../space/[id]/(space)/debates/rematches/[sessionId]/rematch-page-client', () => ({
  DebateRematchPageClient: ({ sessionId }: { sessionId: string }) => <div>picker for {sessionId}</div>,
}));

const { DebateRoomPageClient } = await import('./room-page-client');

const live = (status: string) => ({ data: { status, converted_debate_id: null }, isLoading: false });
const converted = { data: { status: 'converted', converted_debate_id: 'debate-1' }, isLoading: false };

afterEach(() => {
  cleanup();
  mocks.toCall = false;
  mocks.toCallEnabled = [];
  mocks.session = { data: undefined, isLoading: true };
  mocks.debateStatus = { data: undefined, isLoading: false };
  mocks.replace.mockReset();
  mocks.access = { status: 'admitted' };
  mocks.kind = 'debate';
  mocks.authenticated = true;
  mocks.search = new URLSearchParams();
  mocks.guestView = { data: undefined, isPending: true, fetchStatus: 'idle' };
  mocks.guestViewEnabled = [];
  mocks.notices = [];
  mocks.joinRefusal = null;
  mocks.people = undefined;
  mocks.participants = ['jordan', 'maya'];
  mocks.viewerId = 'jordan';
});

describe('DebateRoomPageClient', () => {
  it('signs a signed-out visitor in as a room visitor', () => {
    mocks.authenticated = false;
    render(<DebateRoomPageClient roomId="room-1" />);
    expect(screen.getByText('Sign in to join your debate.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/debate/room-1?modal=signin&via=room'
    );
  });

  // GEO-3126. Signed out, the room's kind is unknown; a lobby's shared link carries `via=lobby`.
  it('signs a visitor from a lobby’s shared link in as a lobby visitor', () => {
    mocks.authenticated = false;
    mocks.search = new URLSearchParams('via=lobby');
    render(<DebateRoomPageClient roomId="room-1" />);
    expect(screen.getByText('Sign in to join the lobby.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/debate/room-1?modal=signin&via=lobby'
    );
  });

  // GEO-3129. Signed out, the guest view says whether the room is a lobby.
  it('opens the lobby page for a signed-out visitor when the guest view finds a lobby', () => {
    mocks.authenticated = false;
    mocks.guestView = { data: { lobby: {} }, isPending: false, fetchStatus: 'idle' };
    render(<DebateRoomPageClient roomId="room-1" />);
    expect(screen.getByText('lobby room-1')).toBeInTheDocument();
  });

  it('waits on the guest view before offering sign-in', () => {
    mocks.authenticated = false;
    mocks.guestView = { data: undefined, isPending: true, fetchStatus: 'fetching' };
    render(<DebateRoomPageClient roomId="room-1" />);
    expect(screen.getByText('Opening…')).toBeInTheDocument();
  });

  it('offers sign-in when the guest view finds no lobby', () => {
    mocks.authenticated = false;
    mocks.guestView = { data: undefined, isPending: false, fetchStatus: 'idle' };
    render(<DebateRoomPageClient roomId="room-1" />);
    expect(screen.getByText('Sign in to join your debate.')).toBeInTheDocument();
  });

  it('reads the guest view only while signed out', () => {
    render(<DebateRoomPageClient roomId="room-1" />);
    expect(mocks.guestViewEnabled.every(enabled => !enabled)).toBe(true);
    cleanup();
    mocks.guestViewEnabled = [];
    mocks.authenticated = false;
    render(<DebateRoomPageClient roomId="room-1" />);
    expect(mocks.guestViewEnabled.every(enabled => enabled)).toBe(true);
  });

  // A guest who signs in keeps the lobby page while the member read catches up.
  it('keeps the lobby page through sign-in on the guest view it already has', () => {
    mocks.guestView = { data: { lobby: {} }, isPending: false, fetchStatus: 'idle' };
    render(<DebateRoomPageClient roomId="room-1" />);
    expect(screen.getByText('lobby room-1')).toBeInTheDocument();
  });

  // GEO-3131. A lobby's room view is `not_a_participant`, which must not redirect.
  // GEO-3270. Open to anyone with the link, a brand-new account included.
  it('opens the lobby page for a lobby', () => {
    mocks.kind = 'lobby';
    mocks.access = { status: 'not_a_participant' };
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByText('lobby room-1')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  // GEO-3419: a call answers as a lobby, and is left for its page under its space rather than drawn here.
  it('draws nothing for a space call while it goes to its own page', () => {
    mocks.kind = 'lobby';
    mocks.access = { status: 'not_a_participant' };
    mocks.toCall = true;
    const { container } = render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.queryByText('lobby room-1')).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });

  it('asks about a call only once the room is known to be a lobby', () => {
    render(<DebateRoomPageClient roomId="room-1" />);
    expect(mocks.toCallEnabled.at(-1)).toBe(false);
  });

  // geo-chat#383: the room reads as admitted, but the join was refused for an open session elsewhere.
  it('says so, rather than mounting the picker, when the join is refused for an open session', () => {
    mocks.joinRefusal = 'You’re already in another debate session. Finish or leave it first.';
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByText('You’re already in another debate session. Finish or leave it first.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See my debates' })).toBeInTheDocument();
    expect(screen.queryByText(/picker for/)).not.toBeInTheDocument();
  });

  // Someone early has nothing to do here yet, so the notice says when and sends them somewhere useful.
  it('tells an early arrival when the room opens and offers Explore', () => {
    mocks.access = { status: 'not_yet_open', opens_at: '2026-09-24T12:50:00.000Z' };
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(
      screen.getByText(/^The debate room opens 10 minutes early at .+\. In the meantime explore Geo\.$/)
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Explore' })).toHaveAttribute('href', '/explore');
    expect(screen.queryByText(/picker for/)).not.toBeInTheDocument();
  });

  // geo-chat stores the lead per room, so the copy follows the room rather than a constant.
  it('reads how early the room opens off the room itself', () => {
    mocks.access = { status: 'not_yet_open', opens_at: '2026-09-24T12:45:00.000Z' };
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByText(/^The debate room opens 15 minutes early at /)).toBeInTheDocument();
  });

  // Mounting the picker on a used room flashed its claims, then bounced into the finished debate.
  it('says a room whose debate is over has already had it', () => {
    mocks.session = converted;
    mocks.debateStatus = { data: 'complete', isLoading: false };
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByText('That debate has already finished.')).toBeInTheDocument();
    expect(screen.queryByText(/picker for/)).not.toBeInTheDocument();
  });

  // A session converts on acceptance, while the debate is still to happen: a refresh mid-handoff or
  // a second tab must still get the picker, which routes into the live debate.
  it('opens the picker for a converted session whose debate is live', () => {
    mocks.session = converted;
    mocks.debateStatus = { data: 'ready', isLoading: false };
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByText('picker for session-1')).toBeInTheDocument();
  });

  it('keeps the picker through a conversion this visit saw happen', () => {
    mocks.session = live('browsing');
    const view = render(<DebateRoomPageClient roomId="room-1" />);
    expect(screen.getByText('picker for session-1')).toBeInTheDocument();

    mocks.session = converted;
    mocks.debateStatus = { data: undefined, isLoading: true };
    view.rerender(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByText('picker for session-1')).toBeInTheDocument();
  });

  it('says a cancelled debate has already had its turn too', () => {
    mocks.session = converted;
    mocks.debateStatus = { data: 'cancelled', isLoading: false };
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByText('That debate has already finished.')).toBeInTheDocument();
  });

  // Mounting the picker before the debate's status is known would flash it and redirect.
  it('waits while the debate is being read', () => {
    mocks.session = converted;
    mocks.debateStatus = { data: undefined, isLoading: true };
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.queryByText(/picker for/)).not.toBeInTheDocument();
    expect(screen.getByText('Getting your claims ready…')).toBeInTheDocument();
  });

  it('waits while the session is being read', () => {
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.queryByText(/picker for/)).not.toBeInTheDocument();
    expect(screen.getByText('Getting your claims ready…')).toBeInTheDocument();
  });

  // A failed read is not a reason to strand anyone on a spinner.
  it('falls back to the picker when the session cannot be read', () => {
    mocks.session = { data: undefined, isLoading: false };
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByText('picker for session-1')).toBeInTheDocument();
  });

  it('falls back to the picker when the debate cannot be read', () => {
    mocks.session = converted;
    mocks.debateStatus = { data: undefined, isLoading: false };
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByText('picker for session-1')).toBeInTheDocument();
  });

  // GEO-3433. A link's text never reaches click analytics; each notice's way out is named instead.
  it.each([
    ['signed out', () => (mocks.authenticated = false), 'Debate room Notice sign in'],
    [
      'early',
      () => (mocks.access = { status: 'not_yet_open', opens_at: '2026-09-24T12:50:00.000Z' }),
      'Debate room Notice not yet open explore',
    ],
    [
      'over',
      () => {
        mocks.session = converted;
        mocks.debateStatus = { data: 'complete', isLoading: false };
      },
      'Debate room Notice find a debate',
    ],
    // GEO-3427's notices for a room that closed under someone.
    [
      'told the debate moved',
      () => (mocks.access = { status: 'closed', reason: 'rescheduled' } as typeof mocks.access),
      'Debate room Notice see the new time',
    ],
    [
      'told the other can’t make it',
      () => {
        mocks.access = { status: 'closed', reason: 'cancelled' } as typeof mocks.access;
        mocks.notices = [{ user_id: 'maya', kind: 'cant_make_it', at: '', expected_at: null, note: null }];
      },
      'Debate room Notice find someone else',
    ],
  ])('labels the notice action for a room visitor who is %s', (_state, arrange, label) => {
    arrange();
    mocks.guestView = { data: undefined, isPending: false, fetchStatus: 'idle' };
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByRole('link')).toHaveAttribute('data-geo-analytics-label', label);
  });
});

// GEO-3427: whoever was waiting is told why the room closed, rather than sent to "closed".
describe('DebateRoomPageClient: the other debater can’t make it', () => {
  const cantMakeIt = (userId: string, note: string | null = 'Something came up, sorry!') => ({
    user_id: userId,
    kind: 'cant_make_it',
    at: '2026-09-24T13:02:00.000Z',
    expected_at: null,
    note,
  });

  // The notice's id is dashed and `people` spells it dashless; they are the same person.
  it('names them from the room’s own people', () => {
    mocks.access = { status: 'closed', reason: 'cancelled' } as typeof mocks.access;
    mocks.participants = ['jordan', '0195f0c2-a9e4-7b6c-8d1e-2f3a4b5c6d7e'];
    mocks.notices = [cantMakeIt('0195f0c2-a9e4-7b6c-8d1e-2f3a4b5c6d7e')];
    mocks.people = [
      {
        user_id: '0195f0c2a9e47b6c8d1e2f3a4b5c6d7e',
        profile_space_id: 'space-nia',
        display_name: 'Nia',
        avatar_cid: null,
      },
    ];
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByRole('status')).toHaveTextContent('Nia can’t make it, so the debate is cancelled.');
  });

  it('says they can’t make it, with what they wrote, and offers someone else', () => {
    mocks.access = { status: 'closed', reason: 'cancelled' } as typeof mocks.access;
    mocks.notices = [cantMakeIt('maya')];
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByRole('status')).toHaveTextContent('Maya can’t make it, so the debate is cancelled.');
    expect(screen.getByRole('status')).toHaveTextContent('“Something came up, sorry!”');
    expect(screen.getByRole('link', { name: 'Find someone else' })).toHaveAttribute(
      'href',
      expect.stringContaining('modal=debates&modalTarget=people')
    );
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('points at the new time when they proposed one', () => {
    mocks.access = { status: 'closed', reason: 'rescheduled' } as typeof mocks.access;
    mocks.notices = [cantMakeIt('maya', null)];
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByRole('status')).toHaveTextContent('Maya can’t make it and proposed a new time.');
    expect(screen.getByRole('link', { name: 'See the new time' })).toHaveAttribute(
      'href',
      expect.stringContaining('modalTarget=requests')
    );
  });

  it('says it is opening, not a blank page, until it knows who the viewer is', () => {
    mocks.access = { status: 'closed', reason: 'cancelled' } as typeof mocks.access;
    mocks.notices = [cantMakeIt('maya')];
    mocks.viewerId = null;
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByRole('status')).toHaveTextContent('Opening your debate room…');
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  // Moved without a Can't make it (by the one waiting, from the late card say) is not "finished".
  it('says the debate moved, to both of them, when it was moved without a Can’t make it', () => {
    mocks.access = { status: 'closed', reason: 'rescheduled' } as typeof mocks.access;
    mocks.notices = [];
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.getByRole('status')).toHaveTextContent('This debate moved to a new time.');
    expect(screen.getByRole('link', { name: 'See the new time' })).toHaveAttribute(
      'href',
      expect.stringContaining('modalTarget=requests')
    );
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('sends whoever said it to the ordinary closed page', () => {
    mocks.access = { status: 'closed', reason: 'cancelled' } as typeof mocks.access;
    mocks.notices = [cantMakeIt('jordan')];
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.queryByText(/can’t make it/)).not.toBeInTheDocument();
    expect(mocks.replace).toHaveBeenCalled();
  });

  it('leaves a room closed for any other reason to the closed page', () => {
    mocks.access = { status: 'closed', reason: 'no_show' } as typeof mocks.access;
    mocks.notices = [cantMakeIt('maya')];
    render(<DebateRoomPageClient roomId="room-1" />);

    expect(screen.queryByText(/can’t make it/)).not.toBeInTheDocument();
    expect(mocks.replace).toHaveBeenCalled();
  });
});

describe('an id geo-chat has no room for', () => {
  afterEach(() => {
    mocks.noRoom = false;
    mocks.debatesApp = false;
  });

  it('goes to Explore, which the debates app opens on the id in case it is an old recording share', () => {
    const id = '01A13B2C-93B4-7023-84DA-0926A56C265A';
    mocks.noRoom = true;
    render(<DebateRoomPageClient roomId={id} />);
    expect(mocks.replace).toHaveBeenLastCalledWith('/explore?modal=room-access&modalTarget=ended');
    cleanup();
    mocks.debatesApp = true;
    render(<DebateRoomPageClient roomId={id} />);
    expect(mocks.replace).toHaveBeenLastCalledWith(
      '/explore?modal=room-access&modalTarget=ended&entry=01a13b2c93b4702384da0926a56c265a'
    );
  });

  it('asks Explore about no room id that is random (v4): those are rooms, lobbies and one-off calls', () => {
    mocks.noRoom = true;
    mocks.debatesApp = true;
    render(<DebateRoomPageClient roomId="9c4e7b1a-3d2f-4a6e-8b5c-0f1e2d3c4b5a" />);
    expect(mocks.replace).toHaveBeenLastCalledWith('/explore?modal=room-access&modalTarget=ended');
  });

  it('sends a signed-out reader of a version 7 id that is no lobby or call to Explore, never to sign-in', () => {
    const id = '01A13B2C-93B4-7023-84DA-0926A56C265A';
    const notFound = new GeoChatRequestError('missing', 'lobby_not_found', 404);
    mocks.authenticated = false;
    mocks.guestView = { data: undefined, isPending: false, fetchStatus: 'idle', error: notFound } as never;
    mocks.debatesApp = true;
    render(<DebateRoomPageClient roomId={id} />);
    expect(mocks.replace).toHaveBeenLastCalledWith('/explore?entry=01a13b2c93b4702384da0926a56c265a');
    expect(screen.queryByText('Sign in to join your debate.')).not.toBeInTheDocument();
    cleanup();
    // A random id is a debate room: its people sign in.
    mocks.replace.mockReset();
    render(<DebateRoomPageClient roomId="9c4e7b1a-3d2f-4a6e-8b5c-0f1e2d3c4b5a" />);
    expect(screen.getByText('Sign in to join your debate.')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
    cleanup();
    // Genesis is unchanged.
    mocks.debatesApp = false;
    render(<DebateRoomPageClient roomId={id} />);
    expect(screen.getByText('Sign in to join your debate.')).toBeInTheDocument();
  });
});
