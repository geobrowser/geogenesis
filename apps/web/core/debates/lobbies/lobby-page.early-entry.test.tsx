import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import type * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DebateLobbyMember, DebateLobbyView } from '../api';
import { ResizeObserverStub } from '../resize-observer-fixtures';

/** GEO-4010: a lobby's host goes in before it opens. */

const mocks = vi.hoisted(() => ({
  lobby: undefined as DebateLobbyView | undefined,
  /** The `admitted` the page hands presence, render by render. */
  presenceAdmitted: [] as boolean[],
  presenceStatus: 'idle' as string,
  /** What the page hands presence for a join that doesn't get in. */
  onRefused: undefined as ((message: string | null) => void) | undefined,
  join: vi.fn(),
  voiceMounts: 0,
  voiceUnmounts: 0,
  endMutate: vi.fn(),
  endPending: false,
  endError: null as Error | null,
  replace: vi.fn(),
}));

vi.mock('./lobby-scheduled-requests', () => ({ LobbyScheduledRequests: () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: () => '/debate/lobby1',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('~/core/hooks/use-is-phone-layout', () => ({ useIsPhoneLayout: () => false }));
vi.mock('../hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('../hooks')>()),
  useGeoChatAuth: () => ({ ready: true, authenticated: true, accountKey: 'acct', getPrivyIdentityToken: vi.fn() }),
  useDebateActivity: () => ({ data: undefined }),
}));
vi.mock('../matchmaking/hub-header-controls', () => ({
  HubHeaderControls: () => <div data-testid="availability-pill" />,
}));
vi.mock('../matchmaking/hooks', () => ({ useMatchmakingScope: vi.fn() }));
vi.mock('../use-current-geo-chat-user-id', () => ({ useCurrentGeoChatUserId: () => 'adam' }));
vi.mock('./hooks', () => ({
  MAX_TIMEOUT_MS: 2_147_483_647,
  useStoreLobbyView: () => vi.fn(),
  useDebateLobby: () => ({ data: mocks.lobby, isError: false, refetch: vi.fn(), isFetchedAfterMount: true }),
  useLobbyPresence: (
    _id: string,
    admitted: boolean,
    _steppedOut: boolean,
    _connected: boolean,
    _removed: boolean,
    _roster: unknown,
    onRefused?: (message: string | null) => void
  ) => {
    mocks.presenceAdmitted.push(admitted);
    mocks.onRefused = onRefused;
    return {
      state:
        mocks.presenceStatus === 'failed'
          ? { status: 'failed', message: 'Could not join this lobby. Try again.' }
          : { status: mocks.presenceStatus },
      join: mocks.join,
      leave: vi.fn(),
      leaveSteppedOut: vi.fn(),
      connectionId: 'conn-1',
      setVoiceConnected: vi.fn(),
      voiceAwayAt: null,
    };
  },
  useFindCalendarLobby: () => () => undefined,
  useDebateLobbyReminder: () => ({ mutate: vi.fn(), isPending: false }),
  useLobbyReminderError: () => null,
  useLobbyReminderSaving: () => false,
  useRefetchAtOpening: vi.fn(),
  useDebateLobbies: () => ({ data: undefined }),
  useEndDebateLobby: () => ({
    mutate: mocks.endMutate,
    isPending: mocks.endPending,
    isError: mocks.endError !== null,
    error: mocks.endError,
  }),
  useUpdateDebateLobby: () => ({ mutate: vi.fn(), error: null, isPending: false }),
}));
vi.mock('./lobby-guest-hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('./lobby-guest-hooks')>()),
  useDebateLobbyGuestView: () => ({ data: undefined, isError: false, dataUpdatedAt: 0, refetch: vi.fn() }),
  useLobbyGuestSession: () => ({
    state: { status: 'idle' },
    retry: vi.fn(),
    reconnect: vi.fn(),
    checkNow: vi.fn(),
    roomDone: vi.fn(),
  }),
}));
// Counts mounts: a remount at the opening would drop and reconnect the room's voice.
vi.mock('./lobby-voice', async () => {
  const ReactModule = await import('react');
  const NO = { speaking: new Set(), micOn: new Set(), cameras: new Map(), connected: false };
  const Context = ReactModule.createContext(NO);
  return {
    NO_LOBBY_VOICE: NO,
    LobbyVoiceStatesProvider: Context.Provider,
    useLobbyVoiceStates: () => ReactModule.useContext(Context),
    LobbyGuestVoice: () => null,
    LobbyVoice: ({ children }: { children: React.ReactNode }) => {
      ReactModule.useEffect(() => {
        mocks.voiceMounts += 1;
        return () => {
          mocks.voiceUnmounts += 1;
        };
      }, []);
      return <div data-testid="member-room">{children}</div>;
    },
  };
});
vi.mock('./lobby-claims-area', () => ({ LobbyClaimsArea: () => <div data-testid="claims" /> }));
vi.mock('../todays-claims/agenda-claim-filter', async importOriginal => {
  const actual = await importOriginal<typeof import('../todays-claims/agenda-claim-filter')>();
  return { ...actual, useAgendaClaimFilter: () => actual.INACTIVE_AGENDA_FILTER };
});
vi.mock('./lobby-room-claims-hooks', () => ({ useDebateLobbyClaims: () => ({ data: undefined }) }));
vi.mock('./lobby-guest-sign-in', () => ({ useLobbyGuestSignIn: () => vi.fn(), useLobbySignInPrompt: vi.fn() }));
vi.mock('./lobby-highlights-hooks', () => ({ useLobbyHighlights: () => ({ data: undefined }) }));
vi.mock('./lobby-moderation', () => ({
  LobbyHostLists: () => <div data-testid="host-lists" />,
  LobbyRemovedNotice: () => null,
  useModerationNotice: () => null,
}));
vi.mock('./lobby-queued-request', () => ({
  LOBBY_QUEUED_REQUEST_COPY: { prompt: (name: string) => name },
  LobbyQueuedRequestProvider: ({ children }: { children: React.ReactNode }) => children,
  useLobbyQueuedRequest: () => ({ pending: null, request: vi.fn(), outcome: null, dismissOutcome: vi.fn() }),
}));
window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

const { DebateLobbyPage } = await import('./lobby-page');

const OPENS_IN_MS = 25 * 60_000 + 30_000;

function member(id: string, extra: Partial<DebateLobbyMember> = {}): DebateLobbyMember {
  return {
    user_id: id,
    profile_space_id: `space-${id}`,
    display_name: id[0]!.toUpperCase() + id.slice(1),
    avatar_cid: null,
    role: 'host',
    creator: true,
    acting_host: false,
    on_roster_since: new Date().toISOString(),
    stepped_out: false,
    in_debate: false,
    ...extra,
  };
}

/** A lobby 25 minutes from opening, as its creator sees it. */
function view(viewer: Partial<DebateLobbyView['viewer']> = {}): DebateLobbyView {
  const opensAt = new Date(Date.now() + OPENS_IN_MS).toISOString();
  return {
    lobby_id: 'lobby1',
    name: 'Debate hour',
    access: { status: 'not_yet_open', opens_at: opensAt },
    starts_at: new Date(Date.now() + OPENS_IN_MS + 10 * 60_000).toISOString(),
    opens_at: opensAt,
    scheduled: true,
    created_by: 'adam',
    acting_host_id: null,
    hosts_changed_at: null,
    reminder_count: 2,
    hosts: [],
    members: [],
    guest_count: 0,
    viewer: {
      role: 'host',
      creator: true,
      hosting: false,
      reminded: false,
      voice_away_at: null,
      connected: false,
      stepped_out: false,
      can_enter_early: true,
      ...viewer,
    },
  };
}

/** The view once the host's join answered: inside, hosting, the door still shut for others. */
function inside(base = view()): DebateLobbyView {
  return {
    ...base,
    members: [member('adam')],
    viewer: { ...base.viewer, connected: true, hosting: true },
  };
}

beforeEach(() => {
  mocks.lobby = view();
  mocks.presenceAdmitted = [];
  mocks.presenceStatus = 'idle';
  mocks.voiceMounts = 0;
  mocks.voiceUnmounts = 0;
  mocks.endMutate.mockReset();
  mocks.endPending = false;
  mocks.endError = null;
  mocks.onRefused = undefined;
  mocks.join.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('DebateLobbyPage before it opens, for a host (GEO-4010)', () => {
  it('offers a host Enter now on the waiting card, with no join until they press it', () => {
    render(<DebateLobbyPage lobbyId="lobby1" />);

    expect(screen.getByText('Debate lobby · scheduled')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter now' })).toBeInTheDocument();
    // Edit and cancel stay on the card.
    expect(screen.getByRole('button', { name: 'Edit lobby' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel lobby' })).toBeInTheDocument();
    expect(mocks.presenceAdmitted.every(admitted => !admitted)).toBe(true);
  });

  it('joins on Enter now and draws the room, with the only-hosts line under the title', () => {
    const { rerender } = render(<DebateLobbyPage lobbyId="lobby1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Enter now' }));

    expect(mocks.presenceAdmitted.at(-1)).toBe(true);
    expect(screen.queryByText('Debate lobby · scheduled')).toBeNull();

    mocks.presenceStatus = 'joined';
    mocks.lobby = inside(mocks.lobby);
    rerender(<DebateLobbyPage lobbyId="lobby1" />);
    expect(screen.getByTestId('member-room')).toBeInTheDocument();
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('heading', { name: 'Debate hour' })).toBeInTheDocument();
    expect(within(header).getByTestId('lobby-before-open-note')).toHaveTextContent(
      /^Only hosts can get in until it opens · Opens at .+ · in 2[56] min$/
    );
    // It isn't live yet: no red Live pill above the only-hosts line.
    expect(within(header).queryByText(/^Live ·/)).toBeNull();
  });

  it('tells a host alone in the room before it opens that others join at the opening', () => {
    mocks.presenceStatus = 'joined';
    mocks.lobby = inside();
    render(<DebateLobbyPage lobbyId="lobby1" />);

    const empty = screen.getByTestId('lobby-empty-room');
    expect(empty).toHaveTextContent(/^You’re the only one here\. Others can join when it opens\.$/);
    expect(screen.queryByText('Nobody’s here right now.')).toBeNull();
  });

  it('puts a host the view has inside, as after a reload, straight back in the room', () => {
    mocks.presenceStatus = 'joined';
    mocks.lobby = inside();
    render(<DebateLobbyPage lobbyId="lobby1" />);

    expect(mocks.presenceAdmitted.every(Boolean)).toBe(true);
    expect(screen.getByTestId('member-room')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enter now' })).toBeNull();
  });

  it('calls ending in the room before it opens a cancel, as the waiting card does', () => {
    mocks.presenceStatus = 'joined';
    mocks.lobby = inside();
    render(<DebateLobbyPage lobbyId="lobby1" />);

    const header = screen.getByRole('banner');
    expect(within(header).queryByRole('button', { name: 'End lobby' })).toBeNull();
    const cancel = within(header).getByRole('button', { name: 'Cancel lobby' });
    // Its own labels, so the warehouse tells the room's cancel from the waiting card's.
    expect(cancel).toHaveAttribute('data-geo-analytics-label', 'Lobby room cancel');
    fireEvent.click(cancel);
    expect(within(header).getByRole('button', { name: 'Keep it' })).toHaveAttribute(
      'data-geo-analytics-label',
      'Lobby room cancel back'
    );
    const confirm = within(header).getByRole('button', { name: 'Cancel for everyone' });
    expect(confirm).toHaveAttribute('data-geo-analytics-label', 'Lobby room cancel confirm');
    fireEvent.click(confirm);
    expect(mocks.endMutate).toHaveBeenCalledOnce();
  });

  it('lets the host move the start from the room’s Edit lobby', () => {
    mocks.presenceStatus = 'joined';
    mocks.lobby = inside();
    render(<DebateLobbyPage lobbyId="lobby1" />);

    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Edit lobby' }));
    // The open view would leave the start out ("can't move now"): the dialog gets the waiting one.
    expect(within(screen.getByRole('dialog')).getByText('Start time')).toBeInTheDocument();
  });

  it('stays in the room as it opens: no rejoin, no voice reconnect, and the line goes', () => {
    mocks.presenceStatus = 'joined';
    mocks.lobby = inside();
    const { rerender } = render(<DebateLobbyPage lobbyId="lobby1" />);
    expect(mocks.voiceMounts).toBe(1);
    expect(screen.getByTestId('lobby-before-open-note')).toBeInTheDocument();

    // `useRefetchAtOpening` reads it again at `opens_at`: open for everyone, and no early flag.
    mocks.lobby = {
      ...mocks.lobby,
      access: { status: 'admitted' },
      viewer: { ...mocks.lobby.viewer, can_enter_early: false },
    };
    rerender(<DebateLobbyPage lobbyId="lobby1" />);

    expect(screen.getByTestId('member-room')).toBeInTheDocument();
    expect(mocks.voiceMounts).toBe(1);
    expect(mocks.voiceUnmounts).toBe(0);
    // Presence never saw admission drop, so its join effect has nothing to run again.
    expect(mocks.presenceAdmitted.every(Boolean)).toBe(true);
    expect(screen.queryByTestId('lobby-before-open-note')).toBeNull();
    expect(within(screen.getByRole('banner')).getByText(/^Live ·/)).toBeInTheDocument();
    expect(screen.getByText('Nobody’s here right now.')).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByRole('button', { name: 'End lobby' })).toBeInTheDocument();
  });
});

describe('DebateLobbyPage when Enter now does not get in (GEO-4010)', () => {
  it('goes back to the waiting card, with presence no longer admitted, on an answer without connected', () => {
    render(<DebateLobbyPage lobbyId="lobby1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Enter now' }));
    expect(mocks.presenceAdmitted.at(-1)).toBe(true);

    // The join answered with a view that leaves the host outside.
    act(() => mocks.onRefused!(null));

    expect(screen.getByText('Debate lobby · scheduled')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter now' })).toBeInTheDocument();
    // Not admitted, so presence has no join to fire again.
    expect(mocks.presenceAdmitted.at(-1)).toBe(false);
    // geo-chat said nothing more, so the card says it.
    expect(screen.getByText('Couldn’t get you in. Try again.')).toBeInTheDocument();
  });

  it('shows a failed join’s message on the card, and Enter now tries again', () => {
    render(<DebateLobbyPage lobbyId="lobby1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Enter now' }));
    // Presence hands a refused early join back idle, not failed.
    act(() => mocks.onRefused!('Could not join this lobby. Try again.'));

    expect(screen.getByText('Debate lobby · scheduled')).toBeInTheDocument();
    expect(screen.getByText('Could not join this lobby. Try again.')).toBeInTheDocument();
    expect(mocks.presenceAdmitted.at(-1)).toBe(false);

    // Idle, so admitting presence again is the retry: its auto-join sends it.
    fireEvent.click(screen.getByRole('button', { name: 'Enter now' }));
    expect(mocks.join).not.toHaveBeenCalled();
    expect(mocks.presenceAdmitted.at(-1)).toBe(true);
    expect(screen.queryByText('Could not join this lobby. Try again.')).toBeNull();
    expect(screen.queryByText('Debate lobby · scheduled')).toBeNull();
  });

  it('sends a host the cached view still has inside back to the card when this page’s join is refused, until Enter now', () => {
    // As after a reload: the view says inside, and this page's join hasn't answered yet.
    mocks.presenceStatus = 'joining';
    mocks.lobby = inside();
    const { rerender } = render(<DebateLobbyPage lobbyId="lobby1" />);
    expect(mocks.onRefused).toBeDefined();

    // The join fails; presence hands it back idle while the cached view still says connected.
    mocks.presenceStatus = 'idle';
    act(() => mocks.onRefused!('Could not join this lobby. Try again.'));
    rerender(<DebateLobbyPage lobbyId="lobby1" />);

    expect(screen.queryByTestId('member-room')).toBeNull();
    expect(screen.getByText('Debate lobby · scheduled')).toBeInTheDocument();
    expect(screen.getByText('Could not join this lobby. Try again.')).toBeInTheDocument();
    expect(mocks.presenceAdmitted.at(-1)).toBe(false);
    expect(mocks.join).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Enter now' }));
    expect(mocks.presenceAdmitted.at(-1)).toBe(true);
    expect(screen.queryByText('Debate lobby · scheduled')).toBeNull();
  });

  it('keeps a host who got in early in the room when a later rejoin fails, as any member', () => {
    const { rerender } = render(<DebateLobbyPage lobbyId="lobby1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Enter now' }));
    expect(mocks.onRefused).toBeDefined();
    mocks.presenceStatus = 'joined';
    mocks.lobby = inside(mocks.lobby);
    rerender(<DebateLobbyPage lobbyId="lobby1" />);
    // In: presence keeps its own failures from here, before open too.
    expect(mocks.onRefused).toBeUndefined();

    // The heartbeat's lease lapsed and its rejoin threw.
    mocks.presenceStatus = 'failed';
    rerender(<DebateLobbyPage lobbyId="lobby1" />);

    // The room's failed join with Try again, as after the opening; not the waiting card.
    expect(screen.getByText('Could not join this lobby. Try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Debate lobby · scheduled')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enter now' })).toBeNull();
    expect(mocks.presenceAdmitted.at(-1)).toBe(true);
  });

  it('keeps a refusal’s message on the card when the view no longer offers Enter now', () => {
    const { rerender } = render(<DebateLobbyPage lobbyId="lobby1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Enter now' }));
    act(() => mocks.onRefused!('Only hosts can get in before it opens.'));

    mocks.lobby = view({ can_enter_early: false });
    rerender(<DebateLobbyPage lobbyId="lobby1" />);

    expect(screen.queryByRole('button', { name: 'Enter now' })).toBeNull();
    expect(screen.getByText('Only hosts can get in before it opens.')).toBeInTheDocument();
  });

  it('treats a failed join after the opening as any member’s: failed, shown, no early fallback', () => {
    const { rerender } = render(<DebateLobbyPage lobbyId="lobby1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Enter now' }));
    mocks.presenceStatus = 'joined';
    mocks.lobby = inside(mocks.lobby);
    rerender(<DebateLobbyPage lobbyId="lobby1" />);

    mocks.lobby = { ...mocks.lobby, access: { status: 'admitted' } };
    rerender(<DebateLobbyPage lobbyId="lobby1" />);
    // Open: presence keeps its failures.
    expect(mocks.onRefused).toBeUndefined();

    // A later rejoin fails.
    mocks.presenceStatus = 'failed';
    rerender(<DebateLobbyPage lobbyId="lobby1" />);
    expect(screen.getByText('Could not join this lobby. Try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Debate lobby · scheduled')).toBeNull();
    expect(mocks.presenceAdmitted.at(-1)).toBe(true);
    expect(mocks.join).not.toHaveBeenCalled();
  });
});

describe('DebateLobbyPage at the opening, before the refetch lands (GEO-4010)', () => {
  function insideOpeningIn(ms: number) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const opensAt = new Date(Date.now() + ms).toISOString();
    const base = view();
    mocks.presenceStatus = 'joined';
    mocks.lobby = inside({ ...base, opens_at: opensAt, access: { status: 'not_yet_open', opens_at: opensAt } });
  }

  // geo-chat decides when it opens; a browser clock running ahead must not open the room early.
  it('stays before open until the view says open, with only the line’s countdown following the clock', async () => {
    insideOpeningIn(5_000);
    const { rerender } = render(<DebateLobbyPage lobbyId="lobby1" />);
    const header = screen.getByRole('banner');
    expect(within(header).getByTestId('lobby-before-open-note')).toBeInTheDocument();

    // Past `opens_at` by the clock (to the next minute tick), the view still not yet open, and
    // the page drawn again meanwhile (any refetch or state change does).
    await act(() => vi.advanceTimersByTimeAsync(65_000));
    rerender(<DebateLobbyPage lobbyId="lobby1" />);

    // No "in 0 min", and no blank header: just the only-hosts part …
    expect(within(header).getByTestId('lobby-before-open-note')).toHaveTextContent(
      /^Only hosts can get in until it opens$/
    );
    // … but nothing else opens: no Live pill, the before-open empty room, cancel not end.
    expect(within(header).queryByText(/^Live ·/)).toBeNull();
    expect(screen.getByTestId('lobby-empty-room')).toHaveTextContent(/Others can join when it opens/);
    expect(within(header).getByRole('button', { name: 'Cancel lobby' })).toBeInTheDocument();
    expect(within(header).queryByRole('button', { name: 'End lobby' })).toBeNull();

    // The refetch at the opening lands.
    mocks.lobby = { ...mocks.lobby!, access: { status: 'admitted' } };
    rerender(<DebateLobbyPage lobbyId="lobby1" />);
    expect(within(header).getByText(/^Live ·/)).toBeInTheDocument();
    expect(within(header).queryByTestId('lobby-before-open-note')).toBeNull();
    expect(screen.getByText('Nobody’s here right now.')).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'End lobby' })).toBeInTheDocument();
  });

  it('keeps a cancel confirm a cancel past opens_at, and closes it once the view opens', async () => {
    insideOpeningIn(5_000);
    const { rerender } = render(<DebateLobbyPage lobbyId="lobby1" />);
    const header = screen.getByRole('banner');
    fireEvent.click(within(header).getByRole('button', { name: 'Cancel lobby' }));

    await act(() => vi.advanceTimersByTimeAsync(65_000));
    rerender(<DebateLobbyPage lobbyId="lobby1" />);
    // geo-chat still says not yet open: the confirm still cancels, and says so.
    expect(within(header).getByRole('button', { name: 'Cancel for everyone' })).toBeInTheDocument();

    mocks.lobby = { ...mocks.lobby!, access: { status: 'admitted' } };
    rerender(<DebateLobbyPage lobbyId="lobby1" />);

    expect(within(header).queryByRole('button', { name: 'Cancel for everyone' })).toBeNull();
    expect(within(header).queryByRole('button', { name: 'End for everyone' })).toBeNull();
    expect(within(header).getByRole('button', { name: 'End lobby' })).toBeInTheDocument();
    expect(mocks.endMutate).not.toHaveBeenCalled();
  });

  it('keeps a cancel in flight across the opening, and says its error as a cancel', async () => {
    insideOpeningIn(5_000);
    const { rerender } = render(<DebateLobbyPage lobbyId="lobby1" />);
    const header = screen.getByRole('banner');
    fireEvent.click(within(header).getByRole('button', { name: 'Cancel lobby' }));
    fireEvent.click(within(header).getByRole('button', { name: 'Cancel for everyone' }));
    expect(mocks.endMutate).toHaveBeenCalledOnce();

    // Pending as the view opens: the confirm stays, still a cancel.
    mocks.endPending = true;
    mocks.lobby = { ...mocks.lobby!, access: { status: 'admitted' } };
    rerender(<DebateLobbyPage lobbyId="lobby1" />);
    expect(within(header).getByRole('button', { name: 'Canceling…' })).toBeInTheDocument();
    expect(within(header).queryByRole('button', { name: 'Ending…' })).toBeNull();

    mocks.endPending = false;
    mocks.endError = new Error('boom');
    rerender(<DebateLobbyPage lobbyId="lobby1" />);
    expect(within(header).getByText('Could not cancel the lobby. Try again.')).toBeInTheDocument();
    expect(within(header).queryByText('Could not end the lobby. Try again.')).toBeNull();
    expect(within(header).getByRole('button', { name: 'End lobby' })).toBeInTheDocument();
  });
});

describe('DebateLobbyPage before it opens, for everyone else', () => {
  it('gives someone who is not a host the waiting card with no Enter now', () => {
    mocks.lobby = view({ role: null, creator: false, can_enter_early: false });
    render(<DebateLobbyPage lobbyId="lobby1" />);

    expect(screen.getByText('Debate lobby · scheduled')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'RSVP' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enter now' })).toBeNull();
    expect(mocks.presenceAdmitted.every(admitted => !admitted)).toBe(true);
  });

  it('lets nobody into a call early: no Enter now, and presence never admitted', () => {
    mocks.lobby = { ...view({ connected: true }), purpose: 'call' };
    render(<DebateLobbyPage lobbyId="lobby1" />);

    expect(screen.queryByRole('button', { name: 'Enter now' })).toBeNull();
    expect(screen.queryByTestId('member-room')).toBeNull();
    expect(mocks.presenceAdmitted.every(admitted => !admitted)).toBe(true);
  });

  it('reads as before from a geo-chat with no early flag, even for the host', () => {
    const older = view();
    delete older.viewer.can_enter_early;
    mocks.lobby = older;
    render(<DebateLobbyPage lobbyId="lobby1" />);

    expect(screen.queryByRole('button', { name: 'Enter now' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel lobby' })).toBeInTheDocument();
    expect(screen.queryByTestId('member-room')).toBeNull();
    expect(mocks.presenceAdmitted.every(admitted => !admitted)).toBe(true);
  });
});
