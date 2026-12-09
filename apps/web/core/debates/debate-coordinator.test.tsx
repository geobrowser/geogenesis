import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  DebateActivity,
  DebateMyLobby,
  DebateRequestsResponse,
  DebateSharePrompt,
  UpcomingDebateRoom,
} from './api';
import { GeoChatRequestError } from './api';
import { DebateCoordinator } from './debate-coordinator';
import { clearEnteringDebate, markEnteringDebate, markEnteringPendingDebate } from './debate-entry-intent';
import { registerLobbyStepOut } from './lobbies/step-out';
import {
  clearRematchJoinIntents,
  hasAnsweredRematchJoin,
  markRematchAnswered,
  readRematchJoinIntent,
} from './rematch-join-intent';
import { debatesHubAtom, opponentLeftNoticeAtom } from '~/atoms';

const mocks = vi.hoisted(() => ({
  media: { artifacts: [{ kind: 'social_video' }] } as {
    artifacts: { kind: string }[];
    moment_export?: { status: string; moment_count: number; reduced_clips: number } | null;
  },
  mediaRefetch: vi.fn(),
  mediaOptions: vi.fn(),
  requestMomentExport: vi.fn(),
  leaveRematchMutate: vi.fn(),
  push: vi.fn(),
  /** The room view the page at `/debate/{id}` loaded, read by the coordinator from the cache. */
  roomAtPath: null as { kind: 'debate' | 'lobby' } | null,
  myLobby: { current_lobby_id: null, stepped_out: false } as DebateMyLobby | undefined,
  myLobbyFetching: false,
  activity: null as DebateActivity | null,
  requests: { outbound: null, incoming: [] } as DebateRequestsResponse,
  acceptRequestMutate: vi.fn(),
  dismissRequestMutate: vi.fn(),
  blockUserMutate: vi.fn(),
  pathname: '/space/space-1/debates',
  // Whether this tab is the focused one. jsdom reports no focus, so the real store would make
  // every routing case here look like a background tab.
  hasAttention: true,
  /** The visibility-backed presence the gateway would report on its own (GEO-3119). */
  visiblePresence: true,
  gatewayPresence: vi.fn(),
  prompts: [] as DebateSharePrompt[],
  promptsFetching: false,
  promptsError: false,
  mediaMutate: vi.fn(),
  handleMutate: vi.fn(),
  acceptChallengeMutate: vi.fn(),
  acceptChallengeError: null as Error | null,
  rejectChallengeMutate: vi.fn(),
  fetch: vi.fn(),
  share: vi.fn(),
  canShare: vi.fn(),
  createObjectURL: vi.fn(() => 'blob:https://geo.test/social-video'),
  revokeObjectURL: vi.fn(),
  downloadClick: vi.fn(),
  capture: vi.fn(),
  authenticated: true,
  gatewayPaused: false,
  gatewayPauseReason: null as string | null,
  debateDebugging: false,
  currentUserId: 'user-for' as string | null,
  // What the token exchange answers with when the stored session hasn't been written yet.
  resolvedUserId: null as string | null,
  refetch: vi.fn(),
  abortMutateAsync: vi.fn(),
  clearDebateActivity: vi.fn(),
  rememberDebateReturnDestination: vi.fn(),
  upcomingRooms: [] as UpcomingDebateRoom[],
  /** False is a first load still in flight, which is not the same as no rooms. */
  roomsSettled: true,
  roomsError: null as Error | null,
  finishedRoomIds: new Set<string>() as ReadonlySet<string>,
  refetchRooms: vi.fn(() => Promise.resolve()),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => mocks.pathname,
}));

vi.mock('~/core/analytics', () => ({ capture: mocks.capture }));

vi.mock('./api', async importOriginal => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    getCurrentGeoChatUserId: () => mocks.currentUserId,
    resolveCurrentGeoChatUserId: () => Promise.resolve(mocks.resolvedUserId),
  };
});

vi.mock('./hooks', () => ({
  useGeoChatAuth: () => ({ ready: true, authenticated: mocks.authenticated, getPrivyIdentityToken: vi.fn() }),
  useDebateActivity: () => ({ data: mocks.activity, refetch: mocks.refetch }),
  useDebateSharePrompts: () => ({
    data: { prompts: mocks.prompts },
    isFetching: mocks.promptsFetching,
    isError: mocks.promptsError,
  }),
  useDebateMediaArtifactUrl: () => ({ mutate: mocks.mediaMutate, error: null }),
  useDebateMedia: (_debateId: string, _enabled: boolean, options?: { pollMomentExport?: boolean }) => {
    mocks.mediaOptions(options);
    return { data: mocks.media, refetch: mocks.mediaRefetch };
  },
  useRequestDebateMomentExport: () => ({ requestIfUnavailable: mocks.requestMomentExport }),
  useHandleDebateSharePrompt: () => ({ mutate: mocks.handleMutate, isPending: false }),
  useAcceptDebateChallenge: () => ({
    mutate: mocks.acceptChallengeMutate,
    isPending: false,
    error: mocks.acceptChallengeError,
  }),
  useLeaveDebateRematch: () => ({ mutate: mocks.leaveRematchMutate, isPending: false, error: null }),
  useRejectDebateChallenge: () => ({ mutate: mocks.rejectChallengeMutate, isPending: false, error: null }),
  useAbortDebate: () => ({ mutateAsync: mocks.abortMutateAsync, isPending: false }),
  useClearDebateActivity: () => mocks.clearDebateActivity,
}));

vi.mock('./rooms/hooks', () => ({
  useUpcomingDebateRooms: () => ({
    data: mocks.roomsSettled ? { rooms: mocks.upcomingRooms } : undefined,
    isSuccess: mocks.roomsSettled,
    isError: mocks.roomsError !== null,
    error: mocks.roomsError,
    refetch: mocks.refetchRooms,
  }),
  useFinishedRoomIds: () => mocks.finishedRoomIds,
  useDebateRoom: () => ({ data: mocks.roomAtPath ?? undefined }),
}));

vi.mock('./lobbies/hooks', () => ({
  useMyDebateLobby: () => ({
    data: mocks.myLobby,
    isLoading: mocks.myLobby === undefined,
    isFetching: mocks.myLobbyFetching || mocks.myLobby === undefined,
  }),
}));

// The banner names the opponent from the request that booked the room; that read is its own concern.
vi.mock('./rooms/room-opponent', async importOriginal => ({
  ...(await importOriginal<typeof import('./rooms/room-opponent')>()),
  useUpcomingRoomOpponent: () => null,
  useUpcomingRoomRequest: (room: UpcomingDebateRoom) =>
    room.kind === 'lobby' ? undefined : { request_id: `request-for-${room.room_id}` },
}));

// GEO-3427's dialog is its own suite. Here it only has to say which request and step it was opened
// on, and report a send or a close.
vi.mock('~/partials/scheduled-debates/scheduled-debate-notice', () => ({
  ScheduledDebateNoticeDialog: ({
    requestId,
    initialStep,
    onSent,
    onClose,
  }: {
    requestId: string;
    initialStep: string;
    onSent?: () => void;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label={`notice ${initialStep} ${requestId}`}>
      <button type="button" onClick={onSent}>
        Send notice
      </button>
      <button type="button" onClick={onClose}>
        Close notice
      </button>
    </div>
  ),
}));

// GEO-3428's nudge popup has its own tests, and reads the request list this suite does not mock.
// Stood in for by what the coordinator relies on: when it is allowed, and its `onOpenChange`.
const nudgePopup = vi.hoisted(() => ({ opens: false, answering: false, enabled: [] as boolean[] }));
vi.mock('./rooms/room-nudge-popup', async () => {
  const React = await import('react');
  return {
    RoomNudgePopup: ({ enabled, onOpenChange }: { enabled: boolean; onOpenChange: (open: boolean) => void }) => {
      nudgePopup.enabled.push(enabled);
      // Mid-answer, the real popup stays up whatever `enabled` says.
      const open = nudgePopup.opens && (enabled || nudgePopup.answering);
      React.useEffect(() => onOpenChange(open), [onOpenChange, open]);
      return null;
    },
  };
});
vi.mock('./debate-attention', () => ({
  useDebatePresence: () => mocks.visiblePresence,
  useDebateAttention: () => mocks.hasAttention,
}));

// Receipts are their own concern (debate-request-receipts.test.tsx); here they would only fetch.
vi.mock('./debate-request-receipts', () => ({ useDebateRequestReceipts: () => undefined }));

vi.mock('./debate-gateway', () => ({
  useDebateGateway: (_enabled: boolean, _token: unknown, _accountKey: unknown, presence: boolean) => {
    mocks.gatewayPresence(presence);
    return {
      status: mocks.gatewayPaused ? 'degraded' : 'ready',
      paused: mocks.gatewayPaused,
      pauseReason: mocks.gatewayPauseReason,
      capabilities: [],
    };
  },
  useDebateGatewayScope: () => undefined,
}));

vi.mock('./use-geo-chat-account-recovery', () => ({ useGeoChatAccountRecovery: () => undefined }));

vi.mock('./matchmaking/hooks', () => ({
  useDebateRequests: () => ({ data: mocks.requests, isLoading: false, error: null }),
  useAcceptDebateRequest: () => ({ mutate: mocks.acceptRequestMutate, isPending: false, error: null }),
  useDismissDebateRequest: () => ({ mutate: mocks.dismissRequestMutate, isPending: false, error: null }),
  useBlockDebateUser: () => ({ mutate: mocks.blockUserMutate, isPending: false, error: null }),
}));

// useSpaceLabels reads the browse sidebar's cache before falling back to the mock below. These
// suites render without a QueryClientProvider, so the read is stubbed as "nothing cached yet".
vi.mock('~/core/browse/use-browse-sidebar-cache', () => ({
  useBrowseSidebarQuerySource: () => ({
    personalSpaceId: null,
    walletAddress: undefined,
    keyInput: null,
    isLoading: false,
  }),
  useCachedBrowseSidebarData: () => null,
}));

vi.mock('~/core/hooks/use-spaces-by-ids', () => ({
  useSpacesByIds: () => ({ spaces: [], spacesById: new Map(), isLoading: false }),
}));

vi.mock('./claim-response-indexed-notifier', () => ({
  useClaimResponseIndexedNotifier: vi.fn(),
}));

vi.mock('./debate-return-navigation', () => ({
  rememberDebateReturnDestination: mocks.rememberDebateReturnDestination,
}));

vi.mock('~/core/state/feature-flags', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/state/feature-flags')>()),
  useFeatureFlag: (id: string) => (id === 'debateDebugging' ? mocks.debateDebugging : false),
}));

beforeEach(() => {
  sessionStorage.clear();
  mocks.roomAtPath = null;
  mocks.acceptChallengeError = null;
  mocks.myLobby = { current_lobby_id: null, stepped_out: false };
  mocks.myLobbyFetching = false;
  mocks.media = { artifacts: [{ kind: 'social_video' }] };
  mocks.mediaRefetch.mockReset();
  mocks.mediaOptions.mockReset();
  mocks.requestMomentExport.mockReset();
  mocks.push.mockReset();
  mocks.mediaMutate.mockReset();
  mocks.handleMutate.mockReset();
  mocks.handleMutate.mockImplementation((_variables, options) => options?.onSuccess?.());
  mocks.fetch.mockReset();
  mocks.share.mockReset();
  mocks.canShare.mockReset();
  mocks.createObjectURL.mockClear();
  mocks.revokeObjectURL.mockClear();
  mocks.downloadClick.mockClear();
  mocks.capture.mockReset();
  mocks.activity = null;
  mocks.requests = { outbound: null, incoming: [] };
  mocks.acceptRequestMutate.mockReset();
  mocks.dismissRequestMutate.mockReset();
  mocks.blockUserMutate.mockReset();
  mocks.pathname = '/space/space-1/debates';
  mocks.upcomingRooms = [];
  mocks.roomsSettled = true;
  mocks.roomsError = null;
  mocks.finishedRoomIds = new Set();
  mocks.refetchRooms.mockReset().mockResolvedValue(undefined);
  mocks.hasAttention = true;
  mocks.visiblePresence = true;
  mocks.gatewayPresence.mockReset();
  mocks.prompts = [];
  mocks.promptsFetching = false;
  mocks.promptsError = false;
  mocks.authenticated = true;
  mocks.gatewayPaused = false;
  mocks.gatewayPauseReason = null;
  mocks.debateDebugging = false;
  mocks.currentUserId = 'user-for';
  mocks.resolvedUserId = null;
  mocks.refetch.mockReset();
  mocks.abortMutateAsync.mockReset();
  mocks.abortMutateAsync.mockResolvedValue(undefined);
  mocks.clearDebateActivity.mockReset();
  mocks.rememberDebateReturnDestination.mockReset();
  Object.defineProperty(navigator, 'share', { configurable: true, value: mocks.share });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: mocks.canShare });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: mocks.createObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: mocks.revokeObjectURL,
  });
  Object.defineProperty(HTMLAnchorElement.prototype, 'click', {
    configurable: true,
    value: mocks.downloadClick,
  });
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.canShare.mockReturnValue(false);
  mocks.fetch.mockResolvedValue(videoResponse());
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  clearEnteringDebate();
  clearRematchJoinIntents();
  vi.restoreAllMocks();
});

describe('DebateCoordinator', () => {
  it('shows a non-blocking warning while live updates are paused and clears it on recovery', () => {
    mocks.debateDebugging = true;
    mocks.gatewayPaused = true;
    const { rerender } = render(<DebateCoordinator />);

    expect(screen.getByRole('status')).toHaveTextContent('Live debate updates are paused while reconnecting.');

    mocks.gatewayPaused = false;
    rerender(<DebateCoordinator />);
    expect(screen.queryByText('Live debate updates are paused while reconnecting.')).not.toBeInTheDocument();
  });

  /**
   * GEO-2670. The banner said "reconnecting" for all six pause reasons, two of which are not
   * reconnecting and one of which never recovers — so a report of it carried no information and
   * every occurrence had to be re-diagnosed from the subscription code. Each cause now says
   * something a reader can act on, and the reason reaches the DOM for the ones that get screenshot.
   */
  it('says what kind of pause it is, rather than always claiming to reconnect', () => {
    mocks.debateDebugging = true;
    const expected: Array<[string | null, string]> = [
      ['rate_limited', 'Live debate updates are catching up.'],
      ['subscription_limit', 'Too many claims on this page to follow live. Some may be out of date.'],
      ['unsupported', 'Live debate updates are unavailable.'],
      ['error', 'Live debate updates are paused while retrying.'],
      // Transport trouble is the one case where the original wording was honest.
      ['disconnected', 'Live debate updates are paused while reconnecting.'],
      ['session', 'Live debate updates are paused while reconnecting.'],
      [null, 'Live debate updates are paused while reconnecting.'],
    ];

    for (const [reason, text] of expected) {
      mocks.gatewayPaused = true;
      mocks.gatewayPauseReason = reason;
      const { unmount } = render(<DebateCoordinator />);

      const banner = screen.getByRole('status');
      expect(banner).toHaveTextContent(text);
      expect(banner).toHaveAttribute('data-pause-reason', reason ?? 'unknown');

      unmount();
    }
  });

  // Only debuggers see the banner, so the reason has to reach everyone else some other way.
  it('keeps the paused banner off screen without the debate debugging flag, but still logs the pause', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.debateDebugging = false;
    mocks.gatewayPaused = true;
    mocks.gatewayPauseReason = 'subscription_limit';

    const { rerender } = render(<DebateCoordinator />);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('subscription_limit'));

    // One line per transition. A pause holds for as long as it takes to reconnect, and re-render is
    // exactly what a paused page does most, so logging per render would bury the line above.
    rerender(<DebateCoordinator />);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('says nothing about a gateway that was never paused', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});

    render(<DebateCoordinator />);

    expect(warn).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  it('does not route another tab into a shared debate-again browser', async () => {
    mocks.activity = activityWithRematch('browsing');

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
    expect(mocks.rememberDebateReturnDestination).not.toHaveBeenCalled();
  });

  it('leaves a secondary tab on its current page when shared activity contains a debate', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = activityWithDebate();

    render(<DebateCoordinator />);

    // Offered, never taken: the tab that accepted routed itself, and yanking every other tab into
    // the room is what the deleted match-ownership handoff existed to prevent.
    expect(await screen.findByRole('button', { name: /Your debate is/ })).toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  // GEO-2514: the person who sent the request is told their debate exists, and nothing else tells
  // them — accepting no longer produces a match prompt on either side.
  it('offers a way into a debate the viewer is not looking at', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = activityWithDebate();
    mocks.activity.debate = { ...mocks.activity.debate!, status: 'ready', participants: bothParticipants() };

    render(<DebateCoordinator />);

    expect(await screen.findByText('Your debate is ready')).toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Join debate' }));

    expect(mocks.push).toHaveBeenCalledWith('/space/space-1/debates/debate-1');
  });

  // Declining is the opposite of the request popup's "Not now" one line below: there is an opponent
  // in the ready screen waiting on this answer, so it goes to the server instead of being snoozed.
  it('cancels the debate when the viewer declines it', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = activityWithDebate();
    mocks.activity.debate = { ...mocks.activity.debate!, status: 'ready', participants: bothParticipants() };

    render(<DebateCoordinator />);

    fireEvent.click(await screen.findByRole('button', { name: 'Decline' }));

    await waitFor(() => expect(mocks.abortMutateAsync).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.clearDebateActivity).toHaveBeenCalledWith('debate-1'));
    expect(mocks.push).not.toHaveBeenCalled();
  });

  // The reported flicker. `useAcceptDebateRequest` pushes into the room and invalidates activity in
  // the same tick, but the room is a server segment with no loading boundary: the accepting tab
  // keeps this pathname for seconds while the debate arrives in activity. Reading that as "not
  // there yet" reopened the dialog they had just accepted from, with the buttons swapped, and then
  // took it away again when the room landed.
  it('does not prompt the accepting tab to join the debate it is walking into', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = activityWithDebate();
    mocks.activity.debate = { ...mocks.activity.debate!, status: 'ready', participants: bothParticipants() };
    markEnteringDebate('debate-1');

    render(<DebateCoordinator />);

    await waitFor(() => expect(screen.queryByText('Your debate is ready')).not.toBeInTheDocument());
    // Nor the fallback in its place — that would be the same flicker wearing a smaller hat.
    expect(screen.queryByRole('button', { name: /Your debate is/ })).not.toBeInTheDocument();
  });

  it('still tells the other tab about the same debate', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = activityWithDebate();
    mocks.activity.debate = { ...mocks.activity.debate!, status: 'ready', participants: bothParticipants() };
    markEnteringDebate('debate-2');

    render(<DebateCoordinator />);

    expect(await screen.findByText('Your debate is ready')).toBeInTheDocument();
  });

  // Held only until the room lands: leaving it set would suppress the prompt for a debate the
  // viewer has since walked back out of.
  it('releases the entry intent once the room is on screen', async () => {
    mocks.pathname = '/space/space-1/debates/debate-1';
    mocks.activity = activityWithDebate();
    mocks.activity.debate = { ...mocks.activity.debate!, status: 'ready', participants: bothParticipants() };
    markEnteringDebate('debate-1');

    const view = render(<DebateCoordinator />);
    await waitFor(() => expect(screen.queryByText('Your debate is ready')).not.toBeInTheDocument());

    mocks.pathname = '/space/space-1/claims';
    view.rerender(<DebateCoordinator />);

    expect(await screen.findByText('Your debate is ready')).toBeInTheDocument();
  });

  // Decline cancels the debate on the server, which is the honest answer to one that has not
  // started and a destructive one to anything past that: `in_progress` is a room the pair is
  // recording in, `thanking` is a recording that is finished but not yet published. The prompt is
  // app-wide and covers the page with no other way out, so a second tab would hand that button to
  // someone mid-debate.
  it('does not offer to cancel a debate that is already under way', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = activityWithDebate();
    mocks.activity.debate = { ...mocks.activity.debate!, status: 'in_progress', participants: bothParticipants() };

    const view = render(<DebateCoordinator />);

    // The rejoin bar instead: still a way in, with nothing on it that ends the debate.
    expect(await screen.findByRole('button', { name: /Your debate is under way/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();

    mocks.activity = activityWithDebate();
    mocks.activity.debate = { ...mocks.activity.debate!, status: 'thanking', participants: bothParticipants() };
    view.rerender(<DebateCoordinator />);

    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
  });

  // Impatient viewers leave. The intent has to end with whichever navigation commits first, or the
  // debate they walked away from goes unmentioned — no prompt, no rejoin bar — for the rest of the
  // 30s window.
  it('releases the entry intent when the viewer navigates somewhere else instead', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = activityWithDebate();
    mocks.activity.debate = { ...mocks.activity.debate!, status: 'ready', participants: bothParticipants() };
    markEnteringDebate('debate-1');

    const view = render(<DebateCoordinator />);
    await waitFor(() => expect(screen.queryByText('Your debate is ready')).not.toBeInTheDocument());

    mocks.pathname = '/space/space-1/people';
    view.rerender(<DebateCoordinator />);

    expect(await screen.findByText('Your debate is ready')).toBeInTheDocument();
  });

  it('does not offer a debate the viewer is already in', async () => {
    mocks.pathname = '/space/space-1/debates/debate-1';
    mocks.activity = activityWithDebate();
    mocks.activity.debate = { ...mocks.activity.debate!, status: 'ready', participants: bothParticipants() };

    render(<DebateCoordinator />);

    await waitFor(() => expect(screen.queryByText('Your debate is ready')).not.toBeInTheDocument());
  });

  it('waits for the debate room to finalize its recording before routing to a rematch', async () => {
    mocks.pathname = '/space/space-1/debates/debate-1';
    mocks.activity = activityWithRematch('browsing');

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
  });

  // The room and rematch pages don't draw the opponent-left dialog anymore.
  it('renders the opponent-left notice from the atom and clears it when dismissed', () => {
    const store = createStore();
    store.set(opponentLeftNoticeAtom, true);

    render(
      <Provider store={store}>
        <DebateCoordinator />
      </Provider>
    );

    expect(screen.getByRole('dialog', { name: 'Opponent left' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('dialog', { name: 'Opponent left' })).not.toBeInTheDocument();
    expect(store.get(opponentLeftNoticeAtom)).toBe(false);
  });

  it('opens the debates hub and clears the notice from Find debate', () => {
    const store = createStore();
    store.set(opponentLeftNoticeAtom, true);

    render(
      <Provider store={store}>
        <DebateCoordinator />
      </Provider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Find debate' }));

    // The notice closes and the hub opens on its default tab, the one way back into a debate.
    expect(screen.queryByRole('dialog', { name: 'Opponent left' })).not.toBeInTheDocument();
    expect(store.get(opponentLeftNoticeAtom)).toBe(false);
    expect(store.get(debatesHubAtom)).toEqual({ tab: 'people' });
  });

  // Producers raise the notice and navigate in the same callback; it shows once the page has left.
  it.each([
    ['the debate page', '/space/space-1/debates/debate-1'],
    ['the picker', '/space/space-1/debates/rematches/rematch-1'],
    ['a room', '/debate/room-1'],
  ])('holds the opponent-left notice on %s and shows it after leaving', (_, flowPath) => {
    mocks.pathname = flowPath;
    const store = createStore();
    store.set(opponentLeftNoticeAtom, true);

    const view = render(
      <Provider store={store}>
        <DebateCoordinator />
      </Provider>
    );

    expect(screen.queryByRole('dialog', { name: 'Opponent left' })).not.toBeInTheDocument();
    expect(store.get(opponentLeftNoticeAtom)).toBe(true);

    mocks.pathname = '/space/space-1/debates';
    view.rerender(
      <Provider store={store}>
        <DebateCoordinator />
      </Provider>
    );

    expect(screen.getByRole('dialog', { name: 'Opponent left' })).toBeInTheDocument();
  });

  it('shows the opponent-left notice in a lobby', () => {
    mocks.pathname = '/debate/lobby-1';
    mocks.roomAtPath = { kind: 'lobby' };
    const store = createStore();
    store.set(opponentLeftNoticeAtom, true);

    render(
      <Provider store={store}>
        <DebateCoordinator />
      </Provider>
    );

    expect(screen.getByRole('dialog', { name: 'Opponent left' })).toBeInTheDocument();
  });

  it('holds an incoming request back behind the opponent-left notice', async () => {
    mocks.activity = { ...idleActivity(), incoming_request_count: 1 };
    mocks.requests = { outbound: null, incoming: [incomingRequest()] };
    const store = createStore();
    store.set(opponentLeftNoticeAtom, true);

    render(
      <Provider store={store}>
        <DebateCoordinator />
      </Provider>
    );

    expect(screen.getByRole('dialog', { name: 'Opponent left' })).toBeInTheDocument();
    expect(screen.queryByText('Debate request')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(await screen.findByText('Debate request')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Opponent left' })).not.toBeInTheDocument();
  });

  it('keeps the nudge popup off until the opponent-left notice is closed', async () => {
    nudgePopup.enabled = [];
    const store = createStore();
    store.set(opponentLeftNoticeAtom, true);

    render(
      <Provider store={store}>
        <DebateCoordinator />
      </Provider>
    );

    await waitFor(() => expect(nudgePopup.enabled.length).toBeGreaterThan(0));
    expect(nudgePopup.enabled).not.toContain(true);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(nudgePopup.enabled.at(-1)).toBe(true));
  });

  it('holds the share prompt back behind the opponent-left notice', async () => {
    showSharePrompt();
    const store = createStore();
    store.set(opponentLeftNoticeAtom, true);

    render(
      <Provider store={store}>
        <DebateCoordinator />
      </Provider>
    );

    expect(screen.getByRole('dialog', { name: 'Opponent left' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close share prompt' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(await screen.findByRole('button', { name: 'Close share prompt' })).toBeInTheDocument();
  });

  // The rematch the viewer is already looking at, plus the debate it came from still reported in
  // activity. Neither may move them off the rematch page.
  // The popup and its snooze had no coverage at all: the harness mocks the request hooks and never
  // puts a request in the list, so every one of these paths was live and unexercised.
  it('prompts for an incoming request and keeps "Not now" local to this session', async () => {
    mocks.activity = { ...idleActivity(), incoming_request_count: 1 };
    mocks.requests = { outbound: null, incoming: [incomingRequest()] };

    render(<DebateCoordinator />);

    expect(await screen.findByText('Debate request')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));

    await waitFor(() => expect(screen.queryByText('Debate request')).not.toBeInTheDocument());
    // Local only — nothing was sent, so the request is still the viewer's to answer in the hub.
    expect(mocks.dismissRequestMutate).not.toHaveBeenCalled();
    expect(mocks.acceptRequestMutate).not.toHaveBeenCalled();
  });

  // A claimless challenge interrupts the person who has to answer it, and nobody else. The sender
  // has no decision to make, so their copy lives under Sent in the hub's Requests tab.
  it('prompts the recipient of a claimless challenge', async () => {
    mocks.currentUserId = 'user-recipient';
    mocks.activity = { ...idleActivity(), challenge: pendingChallenge() };

    render(<DebateCoordinator />);

    expect(await screen.findByText('Debate request')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explore claims' })).toBeInTheDocument();
  });

  // GEO-3119: a hidden tab goes offline after thirty seconds, but never at the cost of the viewer's
  // own request. geo-chat refuses an accept from an offline requester.
  it('keeps a hidden requester online while their challenge waits for an answer', () => {
    mocks.visiblePresence = false;
    mocks.currentUserId = 'user-requester';
    mocks.activity = { ...idleActivity(), challenge: pendingChallenge() };

    render(<DebateCoordinator />);

    expect(mocks.gatewayPresence).toHaveBeenLastCalledWith(true);
  });

  it('lets a hidden tab go offline when nothing of the viewer is pending', () => {
    mocks.visiblePresence = false;
    mocks.currentUserId = 'user-recipient';
    mocks.activity = { ...idleActivity(), challenge: pendingChallenge() };

    render(<DebateCoordinator />);

    expect(mocks.gatewayPresence).toHaveBeenLastCalledWith(false);
  });

  it('does not interrupt the sender of a challenge while it waits to be answered', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.activity = { ...idleActivity(), challenge: pendingChallenge() };

    render(<DebateCoordinator />);

    await waitFor(() => expect(screen.queryByText('Debate request')).not.toBeInTheDocument());
    expect(screen.queryByText(/Waiting for .* to accept/)).not.toBeInTheDocument();
  });

  // The stored geo-chat session is what names the viewer, and it isn't always written yet. An
  // absent id used to read as "not the recipient", which left the person the challenge was *for*
  // with no popup at all — the bug this hook exists to close.
  it('still prompts the recipient when the viewer id has to be resolved', async () => {
    mocks.currentUserId = null;
    mocks.resolvedUserId = 'user-recipient';
    mocks.activity = { ...idleActivity(), challenge: pendingChallenge() };

    render(<DebateCoordinator />);

    expect(await screen.findByText('Debate request')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explore claims' })).toBeInTheDocument();
  });

  it('keeps the sender uninterrupted once their id resolves', async () => {
    mocks.currentUserId = null;
    mocks.resolvedUserId = 'user-requester';
    mocks.activity = { ...idleActivity(), challenge: pendingChallenge() };

    render(<DebateCoordinator />);

    await waitFor(() => expect(screen.queryByText('Debate request')).not.toBeInTheDocument());
  });

  // GEO-2648. This coordinator runs in every open tab, and the source-debate guard only covers
  // rematches that have one — a session with `source_debate_id: null` fell through and pushed
  // *every* tab into the picker at once, which is what Dovile saw: all her tabs jumped to the
  // claim being debated. The majority of sessions take this branch, so it fired routinely.
  it('does not route a tab the viewer is not looking at', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.hasAttention = false;
    const activity = activityWithRematch('browsing');
    mocks.activity = { ...activity, rematch: { ...activity.rematch!, source_debate_id: null }, challenge: null };

    render(<DebateCoordinator />);

    // Give the effect the same room to fire that the focused-tab case below needs.
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('records the choice made on the challenge card against the new session', async () => {
    mocks.currentUserId = 'user-recipient';
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = { ...activityWithRematch('browsing'), rematch: null, challenge: pendingChallenge() };
    mocks.acceptChallengeMutate.mockImplementation(
      (_id: string, options?: { onSuccess?: (result: { session: { id: string } }) => void }) => {
        options?.onSuccess?.({ session: { id: 'rematch-1' } });
      }
    );

    render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Explore claims' }));

    expect(mocks.acceptChallengeMutate).toHaveBeenCalled();
    // The card's mic and camera choice, both off by default.
    expect(readRematchJoinIntent('rematch-1')).toStrictEqual({ micOn: false, cameraOn: false, source: 'card' });
  });

  it('says why an accept was refused when either person is in another open session', async () => {
    mocks.currentUserId = 'user-recipient';
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = { ...activityWithRematch('browsing'), rematch: null, challenge: pendingChallenge() };
    const { GeoChatRequestError } = await import('./api');
    mocks.acceptChallengeError = new GeoChatRequestError(
      'you are already in another debate session -- finish or leave it first',
      'already_in_open_session',
      409
    );

    render(<DebateCoordinator />);

    expect(
      await screen.findByText('You’re already in another debate session. Finish or leave it first.')
    ).toBeVisible();
  });

  it('walks the person who accepted into the picker without a card', async () => {
    mocks.currentUserId = 'user-recipient';
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = challengeRematchActivity();

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Join room' })).toBeNull();
  });

  it('still walks them in when nothing remembers the answer', async () => {
    mocks.currentUserId = 'user-recipient';
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = challengeRematchActivity();
    clearRematchJoinIntents();

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).toHaveBeenCalled());
  });

  it('holds the sender until they choose', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = challengeRematchActivity();

    render(<DebateCoordinator />);

    await screen.findByRole('button', { name: 'Join room' });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('shows no card to the person who accepted', async () => {
    mocks.currentUserId = 'user-recipient';
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = challengeRematchActivity();

    render(<DebateCoordinator />);

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByRole('button', { name: 'Join room' })).toBeNull();
  });

  it('asks the sender how to join instead of moving them', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = challengeRematchActivity();

    render(<DebateCoordinator />);

    expect(await screen.findByText('Remote speaker accepted your request')).toBeInTheDocument();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('shows no card for a session a room holds', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    const activity = challengeRematchActivity();
    mocks.upcomingRooms = [upcomingRoom({ room_id: 'room-1', rematch_session_id: activity.rematch!.id })];
    mocks.activity = activity;

    render(<DebateCoordinator />);

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByText('Remote speaker accepted your request')).toBeNull();
  });

  it('shows no card for a session carrying the rooms sentinel space', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    const activity = challengeRematchActivity();
    mocks.activity = { ...activity, rematch: { ...activity.rematch!, source_space_id: 'debates' } };

    render(<DebateCoordinator />);

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByText('Remote speaker accepted your request')).toBeNull();
  });

  it('shows no card over a debate room', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/debate/room-1';
    mocks.activity = challengeRematchActivity();

    render(<DebateCoordinator />);

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByText('Remote speaker accepted your request')).toBeNull();
  });

  it('waits for the room list before showing the card', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.roomsSettled = false;
    mocks.activity = challengeRematchActivity();

    render(<DebateCoordinator />);

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByText('Remote speaker accepted your request')).toBeNull();
  });

  it('shows no card once they are in the picker it would send them to', async () => {
    mocks.currentUserId = 'user-requester';
    const activity = challengeRematchActivity();
    mocks.pathname = `/space/${activity.rematch!.source_space_id}/debates/rematches/${activity.rematch!.id}`;
    mocks.activity = activity;

    render(<DebateCoordinator />);

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByText('Remote speaker accepted your request')).toBeNull();
  });

  it('closes the card as soon as it is answered, before the navigation commits', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = challengeRematchActivity();
    let letThePushThrough!: () => void;
    const release = registerLobbyStepOut(
      () =>
        new Promise<void>(resolve => {
          letThePushThrough = resolve;
        })
    );

    try {
      render(<DebateCoordinator />);
      await screen.findByText('Remote speaker accepted your request');

      fireEvent.click(screen.getByRole('button', { name: 'Join room' }));

      expect(screen.queryByText('Remote speaker accepted your request')).toBeNull();
      expect(mocks.push).not.toHaveBeenCalled();

      await act(async () => {
        letThePushThrough();
        await Promise.resolve();
      });
      await waitFor(() => expect(mocks.push).toHaveBeenCalled());
    } finally {
      release();
    }
  });

  it('leaves a later card usable after one has been answered', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    const first = challengeRematchActivity();
    mocks.activity = first;

    const view = render(<DebateCoordinator />);
    await screen.findByText('Remote speaker accepted your request');
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));

    // A different challenge, accepted after the first was answered.
    mocks.activity = { ...first, rematch: { ...first.rematch!, id: 'rematch-2' } };
    view.rerender(<DebateCoordinator />);

    await screen.findByText('Remote speaker accepted your request');
    expect(screen.getByRole('button', { name: 'Join room' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeEnabled();
  });

  it('walks them in once they choose', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = challengeRematchActivity();
    render(<DebateCoordinator />);
    await screen.findByText('Remote speaker accepted your request');

    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith('/space/019fedae-72b6-7ab2-927a-df044d57c566/debates/rematches/rematch-1')
    );

    expect(hasAnsweredRematchJoin('rematch-1')).toBe(true);
  });

  /*
   * Declining tells the other person. They are waiting in the picker for someone who has decided
   * not to come, and closing this card locally would leave them there until it expires.
   */
  it('leaves the session when the sender declines', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = challengeRematchActivity();
    render(<DebateCoordinator />);
    await screen.findByText('Remote speaker accepted your request');

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));

    expect(mocks.leaveRematchMutate).toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  /*
   * The person who accepted answered on the challenge card a moment earlier, so they are walked in
   * as before rather than asked twice.
   */
  it('does not ask someone who has already answered', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = challengeRematchActivity();
    markRematchAnswered('rematch-1');

    render(<DebateCoordinator />);

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith('/space/019fedae-72b6-7ab2-927a-df044d57c566/debates/rematches/rematch-1')
    );
    expect(screen.queryByText('Remote speaker accepted your request')).toBeNull();
  });

  // One tab, the same rule the routing it replaces uses: visible *and* focused.
  it('shows the card on no tab the viewer is not looking at', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.hasAttention = false;
    mocks.activity = challengeRematchActivity();

    render(<DebateCoordinator />);

    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByText('Remote speaker accepted your request')).toBeNull();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  // Focus is what decides, not presence: several windows can be visible at once, so an unfocused
  // tab must stay put and the focused one must still route in.
  it('routes the focused tab once it gains attention', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.hasAttention = false;
    const activity = activityWithRematch('browsing');
    mocks.activity = { ...activity, rematch: { ...activity.rematch!, source_debate_id: null }, challenge: null };

    const view = render(<DebateCoordinator />);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(mocks.push).not.toHaveBeenCalled();

    // The viewer turns to this tab. Attention is a subscription, so the effect re-runs.
    mocks.hasAttention = true;
    view.rerender(<DebateCoordinator />);

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith('/space/019fedae-72b6-7ab2-927a-df044d57c566/debates/rematches/rematch-1')
    );
  });

  // The sender learns it was accepted the same way every other flow does: activity gains a rematch
  // and the routing effect walks them into the claim picker. No popup is involved either way.
  it('routes the sender into the claim picker once the challenge is accepted', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    const activity = activityWithRematch('browsing');
    mocks.activity = {
      ...activity,
      rematch: { ...activity.rematch!, source_debate_id: null },
      challenge: null,
    };

    render(<DebateCoordinator />);

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith('/space/019fedae-72b6-7ab2-927a-df044d57c566/debates/rematches/rematch-1')
    );
  });

  it('does not prompt for a request while a debate is under way', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = { ...activityWithDebate(), incoming_request_count: 1 };
    mocks.requests = { outbound: null, incoming: [incomingRequest()] };

    render(<DebateCoordinator />);

    await waitFor(() => expect(screen.queryByText('Debate request')).not.toBeInTheDocument());
  });

  it('does not route stale debate activity over an active rematch page', async () => {
    mocks.pathname = '/space/019fedae-72b6-7ab2-927a-df044d57c566/debates/rematches/rematch-1';
    mocks.activity = {
      ...activityWithRematch('browsing'),
      debate: {
        id: 'debate-1',
        claim: { space_id: 'space-1' },
        participants: bothParticipants(),
      } as NonNullable<DebateActivity['debate']>,
    };

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Your debate is/ })).not.toBeInTheDocument();
  });

  // GEO-2941. The join prompt is an offer: nothing moves the viewer until they press Join, so a
  // room never has to explain why someone is in it.
  it('offers a joinable room without routing anyone into it', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.upcomingRooms = [upcomingRoom({ others_present: true })];

    render(<DebateCoordinator />);

    expect(await screen.findByText('Your opponent is waiting')).toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  // GEO-3428: one prompt at a time. A nudge's popup holds the join banner back.
  it('holds the join banner back while a nudge popup is up', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.upcomingRooms = [upcomingRoom({ others_present: true })];
    nudgePopup.opens = true;
    try {
      render(<DebateCoordinator />);
      await waitFor(() => expect(nudgePopup.enabled).toContain(true));
      expect(screen.queryByText('Your opponent is waiting')).not.toBeInTheDocument();
    } finally {
      nudgePopup.opens = false;
    }
  });

  it('keeps the nudge popup off under an incoming request', async () => {
    mocks.activity = { ...idleActivity(), incoming_request_count: 1 };
    mocks.requests = { outbound: null, incoming: [incomingRequest()] };
    nudgePopup.enabled = [];
    render(<DebateCoordinator />);
    expect(await screen.findByText('Debate request')).toBeInTheDocument();
    expect(nudgePopup.enabled.at(-1)).toBe(false);
  });

  it('keeps the nudge popup off in a space call', async () => {
    mocks.pathname = '/space/space-1/calls/call-1';
    nudgePopup.enabled = [];
    render(<DebateCoordinator />);
    await waitFor(() => expect(nudgePopup.enabled.length).toBeGreaterThan(0));
    expect(nudgePopup.enabled).not.toContain(true);
  });

  it('holds an incoming request back while a nudge popup is being answered', async () => {
    mocks.activity = { ...idleActivity(), incoming_request_count: 1 };
    mocks.requests = { outbound: null, incoming: [incomingRequest()] };
    nudgePopup.opens = true;
    nudgePopup.answering = true;
    try {
      render(<DebateCoordinator />);
      await waitFor(() => expect(nudgePopup.enabled.length).toBeGreaterThan(0));
      expect(screen.queryByText('Debate request')).not.toBeInTheDocument();
    } finally {
      nudgePopup.opens = false;
      nudgePopup.answering = false;
    }
  });

  it('keeps the nudge popup off in a lobby', () => {
    mocks.pathname = '/debate/lobby-1';
    mocks.roomAtPath = { kind: 'lobby' };
    nudgePopup.enabled = [];
    render(<DebateCoordinator />);
    expect(nudgePopup.enabled.length).toBeGreaterThan(0);
    expect(nudgePopup.enabled).not.toContain(true);
  });

  it('keeps the nudge popup off in a debate room', () => {
    mocks.pathname = '/debate/room-1';
    nudgePopup.enabled = [];
    render(<DebateCoordinator />);
    expect(nudgePopup.enabled.length).toBeGreaterThan(0);
    expect(nudgePopup.enabled).not.toContain(true);
  });

  // Urgency comes from the server's own `due` and `others_present`, so this and the Requests tab
  // cannot disagree about what is happening.
  it.each([
    ['someone is already inside', { others_present: true, due: true }, 'Your opponent is waiting'],
    ['the start has passed', { others_present: false, due: true }, /^Scheduled for \d+ mins? ago$/],
    ['nobody has arrived', { others_present: false, due: false }, 'Your opponent hasn’t joined yet'],
  ])('says the right thing when %s', async (_label, row, expected) => {
    mocks.pathname = '/space/space-1/claims';
    mocks.upcomingRooms = [upcomingRoom(row)];

    render(<DebateCoordinator />);

    expect(await screen.findByText(expected)).toBeInTheDocument();
  });

  // The prompt is mounted app-wide, so without this it floats over a live debate and a recording,
  // one click from leaving one.
  it('does not offer a room over a live debate', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.upcomingRooms = [upcomingRoom({ due: true })];
    mocks.activity = activityWithDebate();

    render(<DebateCoordinator />);

    await waitFor(() => expect(screen.queryByText('Your debate room is open')).not.toBeInTheDocument());
  });

  // GEO-2941 bans automatic redirects into the debate-again flow, and a room's session is the exact
  // shape this effect pushes on.
  // A room whose session became a debate stays listed until geo-chat's empty-room sweep closes it.
  // Joining it only walks back into the finished debate.
  it('stops offering a room once its debate has happened', async () => {
    mocks.upcomingRooms = [upcomingRoom({ rematch_session_id: 'session-done' })];
    mocks.finishedRoomIds = new Set([mocks.upcomingRooms[0].room_id]);

    render(<DebateCoordinator />);

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Join debate' })).not.toBeInTheDocument());
  });

  it('does not push a viewer into the picker for a room-held session', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    const activity = activityWithRematch('browsing');
    mocks.activity = { ...activity, rematch: { ...activity.rematch!, source_debate_id: null }, challenge: null };
    mocks.upcomingRooms = [upcomingRoom({ rematch_session_id: 'rematch-1' })];

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
  });

  // A deep link into a room disables this query, so leaving one is the first load. Every guard
  // below reads vacuously safe on `[]`, which routed the room's own session into the picker --
  // where Leave ends the session for both people.
  it('waits for the first room load rather than reading it as no rooms', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.roomsSettled = false;
    const activity = activityWithRematch('browsing');
    mocks.activity = { ...activity, rematch: { ...activity.rematch!, source_debate_id: null }, challenge: null };

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
  });

  // A failed lookup is not an empty one either: the session may well be room-owned and this cannot
  // tell, so it must not route on the assumption that it is not.
  it('will not route on a room lookup that failed', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.roomsSettled = false;
    mocks.roomsError = new Error('Service unavailable.');
    const activity = activityWithRematch('browsing');
    mocks.activity = { ...activity, rematch: { ...activity.rematch!, source_debate_id: null }, challenge: null };

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
  });

  // A backend with no rooms endpoint has no rooms, so nothing it serves can be room-owned and the
  // ordinary push is safe. Without this an older geo-chat loses matchmaking routing entirely.
  it('still routes when the rooms endpoint does not exist', async () => {
    const { GeoChatRequestError } = await import('./api');
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.roomsSettled = false;
    mocks.roomsError = new GeoChatRequestError('Not found', null, 404);
    const activity = activityWithRematch('browsing');
    mocks.activity = { ...activity, rematch: { ...activity.rematch!, source_debate_id: null }, challenge: null };

    render(<DebateCoordinator />);

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith('/space/019fedae-72b6-7ab2-927a-df044d57c566/debates/rematches/rematch-1')
    );
  });

  // The room list can lag the session (or miss a room it no longer lists), so it cannot be the only
  // thing that rules one out. The session's own space is what proves it: geo-chat gives a room
  // session the `debates` sentinel rather than a space, and the rematch route 404s on it.
  it('never routes a room-held session, even with no room list to check it against', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    const activity = activityWithRematch('browsing');
    mocks.activity = {
      ...activity,
      rematch: { ...activity.rematch!, source_debate_id: null, source_space_id: 'debates' },
      challenge: null,
    };

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
  });

  // The other half of the same guard: suppressing the push for *any* session while a room happened
  // to be open stranded the one flow this effect exists to serve.
  it('still pushes a challenge rematch while an unrelated room is open', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.upcomingRooms = [upcomingRoom({ room_id: 'room-unrelated', rematch_session_id: 'session-unrelated' })];
    const activity = activityWithRematch('browsing');
    mocks.activity = { ...activity, rematch: { ...activity.rematch!, source_debate_id: null }, challenge: null };

    render(<DebateCoordinator />);

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith('/space/019fedae-72b6-7ab2-927a-df044d57c566/debates/rematches/rematch-1')
    );
  });

  // Until geo-chat reports the field, no room's session can be identified, so an open room has to
  // suppress the push the coarse way rather than redirecting someone out of a room.
  it('does not push while a room list without session ids is open', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    const { rematch_session_id: _omitted, ...legacyRoom } = upcomingRoom();
    mocks.upcomingRooms = [legacyRoom as UpcomingDebateRoom];
    const activity = activityWithRematch('browsing');
    mocks.activity = { ...activity, rematch: { ...activity.rematch!, source_debate_id: null }, challenge: null };

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
  });

  // A joinable room with no session yet may have just minted this one on a join this tab has not
  // heard about, so the server is asked once before anyone is moved.
  it('checks the room list before pushing when a joinable room has no session yet', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.upcomingRooms = [upcomingRoom()];
    mocks.refetchRooms.mockImplementation(async () => {
      mocks.upcomingRooms = [upcomingRoom({ rematch_session_id: 'rematch-1' })];
    });
    const activity = activityWithRematch('browsing');
    mocks.activity = { ...activity, rematch: { ...activity.rematch!, source_debate_id: null }, challenge: null };

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.refetchRooms).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('still pushes once the room list shows the session is not a room’s', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/space/space-1/claims';
    mocks.upcomingRooms = [upcomingRoom()];
    const activity = activityWithRematch('browsing');
    mocks.activity = { ...activity, rematch: { ...activity.rematch!, source_debate_id: null }, challenge: null };

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.refetchRooms).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith('/space/019fedae-72b6-7ab2-927a-df044d57c566/debates/rematches/rematch-1')
    );
  });

  // The door check is the server's. Offering a room it would refuse is an offer that fails.
  it('does not offer a room whose door is shut', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.upcomingRooms = [upcomingRoom({ joinable: false })];

    render(<DebateCoordinator />);

    await waitFor(() => expect(screen.queryByText(/Your debate/)).not.toBeInTheDocument());
  });

  it('does not offer the room the viewer is already in', async () => {
    mocks.pathname = '/debate/room-1';
    mocks.upcomingRooms = [upcomingRoom()];

    render(<DebateCoordinator />);

    await waitFor(() => expect(screen.queryByText(/Your debate/)).not.toBeInTheDocument());
  });

  // A reminded lobby stays in the list after it opens, including while the viewer is in it.
  it('does not offer the lobby on screen, only another one', async () => {
    mocks.pathname = '/debate/lobby-1';
    mocks.roomAtPath = { kind: 'lobby' };
    mocks.upcomingRooms = [upcomingRoom({ room_id: 'lobby1', kind: 'lobby', name: 'Here' })];

    const { rerender } = render(<DebateCoordinator />);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Join lobby' })).not.toBeInTheDocument());

    mocks.upcomingRooms = [...mocks.upcomingRooms, upcomingRoom({ room_id: 'lobby2', kind: 'lobby', name: 'Next' })];
    rerender(<DebateCoordinator />);
    expect(await screen.findByRole('button', { name: 'Join lobby' })).toBeInTheDocument();
  });

  it('snoozes a reminded lobby for the session on Not now', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.upcomingRooms = [upcomingRoom({ kind: 'lobby', name: 'Debate hour' })];

    render(<DebateCoordinator />);

    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));

    await waitFor(() => expect(screen.queryByText('Debate hour is open')).not.toBeInTheDocument());
  });

  // GEO-3430. Not now on a booked debate hid it on one device and told the person waiting nothing.
  describe('a booked debate banner', () => {
    it('cannot be put away without a word: closing Running late unsent leaves it up', async () => {
      mocks.pathname = '/space/space-1/claims';
      mocks.upcomingRooms = [upcomingRoom({ due: true, others_present: true })];

      render(<DebateCoordinator />);

      await screen.findByText('Your debate room is open');
      expect(screen.queryByRole('button', { name: 'Not now' })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
      expect(screen.getByRole('dialog', { name: 'notice late request-for-room-1' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Close notice' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByText('Your debate room is open')).toBeInTheDocument();
    });

    it('goes once the other debater has been told, and the confirmation outlives it', async () => {
      mocks.pathname = '/space/space-1/claims';
      mocks.upcomingRooms = [upcomingRoom()];

      const { rerender } = render(<DebateCoordinator />);

      fireEvent.click(await screen.findByRole('button', { name: 'Can’t make it' }));
      fireEvent.click(screen.getByRole('button', { name: 'Send notice' }));

      await waitFor(() => expect(screen.queryByText('Your debate room is open')).not.toBeInTheDocument());
      // A cancel drops the room from the list; the dialog is still up to say it worked.
      mocks.upcomingRooms = [];
      rerender(<DebateCoordinator />);
      expect(screen.getByRole('dialog', { name: 'notice cant request-for-room-1' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Close notice' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  // GEO-2941. A source-debate-less rematch is the branch this coordinator pushes a focused tab
  // into — see the two tests above. From inside a room it must not: a room is entered by an offer
  // and never a redirect, and a stale `activity.rematch` otherwise yanks the viewer out.
  it.each([['browsing'], ['request_pending']] as const)(
    'does not route a %s rematch over a debate room',
    async status => {
      mocks.currentUserId = 'user-requester';
      mocks.pathname = '/debate/room-1';
      const activity = activityWithRematch('browsing');
      mocks.activity = {
        ...activity,
        rematch: { ...activity.rematch!, source_debate_id: null, status },
        challenge: null,
      };

      render(<DebateCoordinator />);

      await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
    }
  );

  // GEO-3131. A lobby shares the room path but is where people wait between debates, so a
  // challenge or request accepted there must take them into the picker.
  it('routes a browsing rematch out of a lobby', async () => {
    mocks.currentUserId = 'user-requester';
    mocks.pathname = '/debate/room-1';
    mocks.roomAtPath = { kind: 'lobby' };
    const activity = activityWithRematch('browsing');
    mocks.activity = {
      ...activity,
      rematch: { ...activity.rematch!, source_debate_id: null, status: 'browsing' },
      challenge: null,
    };

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).toHaveBeenCalled());
  });

  // Nor may anything app-wide sit over a room, which is open for as long as the pair are in it.
  it('does not offer a rejoin bar over a debate room', async () => {
    mocks.pathname = '/debate/room-1';
    const activity = activityWithDebate();
    mocks.activity = { ...activity, debate: { ...activity.debate!, participants: bothParticipants() } };

    render(<DebateCoordinator />);

    await waitFor(() => expect(screen.queryByRole('button', { name: /Your debate is/ })).not.toBeInTheDocument());
  });

  // GEO-2604. The window this closes: the rematch session has converted, so activity reports the
  // new `ready` debate and no longer reports a rematch, but the page's own session query has not
  // caught up and so has not navigated yet. That is exactly the shape the ready prompt exists for —
  // a ready debate the viewer has not been told about — so it opened over a page that was already
  // on its way into the room, then vanished when the navigation landed. Preston reported a popup
  // that "required no interaction" and redirected him anyway.
  it('does not prompt over the rematch page for a debate that page is about to open', async () => {
    mocks.pathname = '/space/019fedae-72b6-7ab2-927a-df044d57c566/debates/rematches/rematch-1';
    mocks.activity = {
      ...activityWithDebate(),
      rematch: null,
      debate: { ...activityWithDebate().debate!, status: 'ready', participants: bothParticipants() },
    };

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
    expect(screen.queryByText('Your debate is ready')).not.toBeInTheDocument();
    // Nor the fallback bar: it would flash in exactly the same window.
    expect(screen.queryByRole('button', { name: /Your debate is/ })).not.toBeInTheDocument();
  });

  // GEO-2604, the other window: accepting is a round trip, the server creates the debate inside it
  // and emits `debate.state_changed` to the accepting tab, so that tab's own socket event can hand
  // the coordinator a `ready` debate on some other path while the response it is waiting on is still
  // in flight. The id-keyed intent cannot help — there is no id until the response arrives.
  it('does not prompt while this tab is waiting on an accept', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = {
      ...activityWithDebate(),
      rematch: null,
      debate: { ...activityWithDebate().debate!, status: 'ready', participants: bothParticipants() },
    };
    const release = markEnteringPendingDebate();

    try {
      render(<DebateCoordinator />);

      await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
      expect(screen.queryByText('Your debate is ready')).not.toBeInTheDocument();
      // Nor the rejoin bar, which would flash in the same window for the same reason.
      expect(screen.queryByRole('button', { name: /Your debate is/ })).not.toBeInTheDocument();
    } finally {
      release();
    }
  });

  // Released when the mutation settles, so a failed accept cannot leave the viewer with no way in.
  it('prompts again once the accept has settled', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = {
      ...activityWithDebate(),
      rematch: null,
      debate: { ...activityWithDebate().debate!, status: 'ready', participants: bothParticipants() },
    };
    const release = markEnteringPendingDebate();
    const { rerender } = render(<DebateCoordinator />);
    expect(screen.queryByText('Your debate is ready')).not.toBeInTheDocument();

    release();
    rerender(<DebateCoordinator />);

    await waitFor(() => expect(screen.getByText('Your debate is ready')).toBeInTheDocument());
  });

  // Counted, not boolean: two accepts can overlap, and the first to settle must not drop the
  // second's claim and let the prompt through underneath it.
  it('keeps suppressing while a second overlapping accept is still in flight', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = {
      ...activityWithDebate(),
      rematch: null,
      debate: { ...activityWithDebate().debate!, status: 'ready', participants: bothParticipants() },
    };
    const releaseFirst = markEnteringPendingDebate();
    const releaseSecond = markEnteringPendingDebate();
    const { rerender } = render(<DebateCoordinator />);

    releaseFirst();
    rerender(<DebateCoordinator />);
    expect(screen.queryByText('Your debate is ready')).not.toBeInTheDocument();

    releaseSecond();
    rerender(<DebateCoordinator />);
    await waitFor(() => expect(screen.getByText('Your debate is ready')).toBeInTheDocument());
  });

  // Still prompted anywhere else, so suppressing it above cannot swallow a real one.
  it('still prompts for a ready debate away from the rematch page', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = {
      ...activityWithDebate(),
      rematch: null,
      debate: { ...activityWithDebate().debate!, status: 'ready', participants: bothParticipants() },
    };

    render(<DebateCoordinator />);

    await waitFor(() => expect(screen.getByText('Your debate is ready')).toBeInTheDocument());
  });

  // GEO-3149. The room is already open in another of the viewer's tabs: a modal with Decline in
  // front of this one would only get in the way, so the non-blocking bar offers the way in.
  it('offers a link instead of the ready prompt when another tab has the room', async () => {
    window.localStorage.setItem(
      'geo:debate-tab-claim:debate:debate-1',
      JSON.stringify({ tabId: 'the-other-tab', at: Date.now() })
    );
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = {
      ...activityWithDebate(),
      rematch: null,
      debate: { ...activityWithDebate().debate!, status: 'ready', participants: bothParticipants() },
    };

    try {
      render(<DebateCoordinator />);

      expect(await screen.findByRole('button', { name: /Your debate is open in another tab/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
    } finally {
      window.localStorage.removeItem('geo:debate-tab-claim:debate:debate-1');
    }
  });

  // The loop this stops: the room hides itself and returns whoever opens a debate whose recording
  // was cancelled, so routing into it from here bounced the viewer back and forth — the screen
  // flickered, and the opponent's "your debate was removed" dialog reappeared after Okay.
  it('does not route into a deciding rematch whose debate had its recording cancelled', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = {
      ...activityWithRematch('deciding'),
      debate: {
        ...activityWithDebate().debate!,
        status: 'thanking',
        participants: bothParticipants(),
        recording_cancelled_at: '2026-07-02T00:01:20.000Z',
        recording_cancelled_by: 'user-against',
      },
    };

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
    // Nor may it be offered: there is nothing left to join.
    expect(screen.queryByText('Your debate is ready')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Your debate is/ })).not.toBeInTheDocument();
  });

  it('leaves an unrelated tab alone while an intact debate-again session is deciding', async () => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = activityWithRematch('deciding');

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
  });

  it.each(['complete', 'cancelled'] as const)('does not reopen a %s debate from stale activity', async status => {
    mocks.pathname = '/space/space-1/claims';
    mocks.activity = {
      ...activityWithDebate(),
      debate: {
        ...activityWithDebate().debate!,
        status,
        participants: bothParticipants(),
      },
    };

    render(<DebateCoordinator />);

    await waitFor(() => expect(mocks.push).not.toHaveBeenCalled());
    expect(screen.queryByText('Your debate is ready')).not.toBeInTheDocument();
  });

  it.each([null, { kind: 'lobby' as const }])(
    'defers cached share prompts until leaving the lobby page (room view: %s)',
    async room => {
      showSharePrompt();
      mocks.pathname = '/debate/lobby-1';
      mocks.roomAtPath = room;
      const view = render(<DebateCoordinator />);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(mocks.mediaMutate).not.toHaveBeenCalled();
      expect(mocks.handleMutate).not.toHaveBeenCalled();

      mocks.pathname = '/explore';
      mocks.roomAtPath = null;
      view.rerender(<DebateCoordinator />);

      expect(await screen.findByRole('dialog', { name: 'Your debate is ready to share!' })).toBeInTheDocument();
    }
  );

  it('waits for lobby membership to load before showing a cached share prompt', async () => {
    showSharePrompt();
    mocks.myLobby = undefined;
    const view = render(<DebateCoordinator />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    mocks.myLobby = { current_lobby_id: 'lobby-1', stepped_out: false };
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    mocks.myLobby = { current_lobby_id: null, stepped_out: false };
    view.rerender(<DebateCoordinator />);
    expect(await screen.findByRole('dialog', { name: 'Your debate is ready to share!' })).toBeInTheDocument();
  });

  it.each([false, true])('defers shares during a background membership refresh (retained: %s)', async retained => {
    showSharePrompt();
    mocks.myLobbyFetching = !retained;
    const view = render(<DebateCoordinator />);
    if (retained) {
      expect(await screen.findByRole('dialog', { name: 'Your debate is ready to share!' })).toBeInTheDocument();
    }

    // Cached membership still says no lobby while the gateway refreshes it.
    mocks.myLobbyFetching = true;
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    mocks.myLobby = { current_lobby_id: 'lobby-1', stepped_out: false };
    mocks.myLobbyFetching = false;
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    mocks.myLobby = { current_lobby_id: null, stepped_out: false };
    mocks.promptsFetching = true;
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    mocks.promptsFetching = false;
    view.rerender(<DebateCoordinator />);
    expect(await screen.findByRole('dialog', { name: 'Your debate is ready to share!' })).toBeInTheDocument();
    expect(mocks.handleMutate).not.toHaveBeenCalled();
  });

  it.each([false, true])('waits for lobby membership to end across tabs (stepped out: %s)', async steppedOut => {
    showSharePrompt();
    mocks.myLobby = { current_lobby_id: 'lobby-1', stepped_out: steppedOut };
    const view = render(<DebateCoordinator />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.handleMutate).not.toHaveBeenCalled();

    mocks.myLobby = { current_lobby_id: null, stepped_out: false };
    view.rerender(<DebateCoordinator />);

    expect(await screen.findByRole('dialog', { name: 'Your debate is ready to share!' })).toBeInTheDocument();
  });

  it.each([false, true])('refreshes a retained share prompt after lobby exit (still pending: %s)', async pending => {
    showSharePrompt();
    const prompts = mocks.prompts;
    const view = render(<DebateCoordinator />);
    expect(await screen.findByRole('dialog', { name: 'Your debate is ready to share!' })).toBeInTheDocument();

    mocks.pathname = '/debate/lobby-1';
    mocks.roomAtPath = { kind: 'lobby' };
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.handleMutate).not.toHaveBeenCalled();

    mocks.pathname = '/explore';
    mocks.roomAtPath = null;
    mocks.promptsFetching = true;
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Another tab may have shared or dismissed it while this tab was in the lobby.
    mocks.prompts = pending ? prompts : [];
    mocks.promptsFetching = false;
    view.rerender(<DebateCoordinator />);
    if (pending) {
      expect(await screen.findByRole('dialog', { name: 'Your debate is ready to share!' })).toBeInTheDocument();
    } else {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    }
    expect(mocks.handleMutate).not.toHaveBeenCalled();
  });

  it.each(['lobby', 'debate'])('does not open cached shares after a failed post-%s refresh', async flow => {
    showSharePrompt();
    const idleActivity = mocks.activity;
    const view = render(<DebateCoordinator />);
    expect(await screen.findByRole('dialog', { name: 'Your debate is ready to share!' })).toBeInTheDocument();

    mocks.pathname = flow === 'lobby' ? '/debate/lobby-1' : '/space/space-1/debates/debate-1';
    mocks.roomAtPath = flow === 'lobby' ? { kind: 'lobby' } : null;
    mocks.activity = flow === 'debate' ? activityWithDebate() : idleActivity;
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog', { name: 'Your debate is ready to share!' })).not.toBeInTheDocument();

    mocks.pathname = '/explore';
    mocks.roomAtPath = null;
    mocks.activity = idleActivity;
    mocks.promptsFetching = true;
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog', { name: 'Your debate is ready to share!' })).not.toBeInTheDocument();

    // A failed refetch keeps the old successful result in TanStack Query's data.
    mocks.promptsFetching = false;
    mocks.promptsError = true;
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog', { name: 'Your debate is ready to share!' })).not.toBeInTheDocument();

    mocks.promptsError = false;
    mocks.prompts = [];
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog', { name: 'Your debate is ready to share!' })).not.toBeInTheDocument();

    showSharePrompt();
    view.rerender(<DebateCoordinator />);
    expect(await screen.findByRole('dialog', { name: 'Your debate is ready to share!' })).toBeInTheDocument();
    expect(mocks.handleMutate).not.toHaveBeenCalled();
  });

  it('keeps an open share dialog mounted through an unrelated share refresh failure', async () => {
    showSharePrompt();
    const view = render(<DebateCoordinator />);
    const dialog = await screen.findByRole('dialog', { name: 'Your debate is ready to share!' });

    mocks.promptsError = true;
    view.rerender(<DebateCoordinator />);

    expect(screen.getByRole('dialog', { name: 'Your debate is ready to share!' })).toBe(dialog);
  });

  it('requests the exact social preview and starts preparing the MP4 on open', async () => {
    showSharePrompt();
    let resolveDownload: ((response: Response) => void) | undefined;
    mocks.fetch.mockReturnValue(new Promise(resolve => (resolveDownload = resolve)));
    mocks.mediaMutate.mockImplementation((variables, options) => {
      const url =
        variables.request.kind === 'social_preview_image'
          ? 'https://video.test/social-preview.jpg'
          : 'https://video.test/social.mp4';
      options.onSuccess({ upload: { url } });
    });

    render(<DebateCoordinator />);

    expect(await screen.findByLabelText('Social video for Debates are useful')).toHaveAttribute(
      'poster',
      'https://video.test/social-preview.jpg'
    );
    expect(mocks.mediaMutate).toHaveBeenCalledWith(
      { debateId: 'debate-1', request: { kind: 'social_preview_image' } },
      expect.any(Object)
    );
    expect(mocks.mediaMutate).toHaveBeenCalledWith(
      { debateId: 'debate-1', request: { kind: 'social_video' } },
      expect.any(Object)
    );
    expect(mocks.fetch).toHaveBeenCalledWith('https://video.test/social.mp4', { signal: expect.any(AbortSignal) });
    // Only the progress row says so: the button can already open the caption choice.
    expect(screen.getAllByText('Preparing video…')).toHaveLength(1);
    expect(screen.getByRole('progressbar', { name: 'Preparing social video' })).not.toHaveAttribute('aria-valuenow');

    resolveDownload?.(videoResponse());
    expect(await screen.findByRole('button', { name: 'Download video' })).toBeEnabled();
  });

  it('allows the social video to play while share preparation is still in progress', async () => {
    showSharePrompt();
    mockArtifactUrls();
    mocks.fetch.mockReturnValue(new Promise(() => undefined));

    render(<DebateCoordinator />);

    const player = await screen.findByLabelText('Social video for Debates are useful');
    expect(player).toBeInstanceOf(HTMLVideoElement);
    expect(player).toHaveAttribute('src', 'https://video.test/social.mp4');
    expect(player).toHaveAttribute('controls');
    expect(screen.getByRole('button', { name: 'Download video' })).toBeEnabled();
  });

  it('shares only the prepared MP4 and claim through the native share sheet', async () => {
    showSharePrompt();
    mockArtifactUrls();
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockResolvedValue(undefined);
    mocks.capture.mockImplementation(() => {
      throw new Error('Analytics unavailable');
    });

    const view = render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share video' }));
    fireEvent.click(await screen.findByRole('button', { name: 'With captions' }));

    const file = mocks.canShare.mock.calls.at(-1)?.[0].files[0] as File;
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe('debate-debate-1-social.mp4');
    expect(file.type).toBe('video/mp4');
    expect(mocks.share).toHaveBeenCalledWith({ title: 'Debates are useful', files: [file] });
    expect(mocks.share.mock.calls[0]?.[0]).not.toHaveProperty('url');
    expect(mocks.share.mock.calls[0]?.[0]).not.toHaveProperty('text');
    await waitFor(() => {
      expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_resolved', {
        debate_id: 'debate-1',
        method: 'native_share',
        captions: true,
      });
      expect(mocks.handleMutate).toHaveBeenCalledWith({ promptId: 'prompt-1', action: 'shared' }, expect.any(Object));
    });

    mocks.prompts = [];
    view.rerender(<DebateCoordinator />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.handleMutate).toHaveBeenCalledTimes(1);
  });

  it('does not reopen a cached share prompt after an active debate flow', async () => {
    showSharePrompt();
    mockArtifactUrls();
    const view = render(<DebateCoordinator />);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    mocks.activity = activityWithDebate();
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    mocks.activity = {
      online: true,
      available_to_debate: true,
      cooldown_until: null,
      match: null,
      debate: null,
      rematch: null,
      challenge: null,
    };
    mocks.promptsFetching = true;
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    mocks.prompts = [];
    mocks.promptsFetching = false;
    view.rerender(<DebateCoordinator />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the prompt open when the native share sheet is cancelled', async () => {
    showSharePrompt();
    mockArtifactUrls();
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockRejectedValue(new DOMException('Cancelled', 'AbortError'));

    render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share video' }));
    fireEvent.click(await screen.findByRole('button', { name: 'With captions' }));

    await waitFor(() => expect(mocks.share).toHaveBeenCalled());
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mocks.handleMutate).not.toHaveBeenCalledWith({ promptId: 'prompt-1', action: 'shared' });
    expect(screen.queryByText('Cancelled')).not.toBeInTheDocument();
  });

  it('shows sharing failures without handling the prompt and allows retry', async () => {
    showSharePrompt();
    mockArtifactUrls();
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockRejectedValueOnce(new Error('Share service unavailable')).mockResolvedValueOnce(undefined);

    render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share video' }));
    const captioned = await screen.findByRole('button', { name: 'With captions' });
    fireEvent.click(captioned);

    expect(await screen.findByText('Share service unavailable')).toBeInTheDocument();
    expect(mocks.handleMutate).not.toHaveBeenCalledWith({ promptId: 'prompt-1', action: 'shared' });

    fireEvent.click(captioned);
    await waitFor(() =>
      expect(mocks.handleMutate).toHaveBeenCalledWith({ promptId: 'prompt-1', action: 'shared' }, expect.any(Object))
    );
    expect(mocks.share).toHaveBeenCalledTimes(2);
  });

  it('downloads the prepared MP4 when browser file sharing is unsupported', async () => {
    showSharePrompt();
    mockArtifactUrls();
    mocks.canShare.mockReturnValue(false);

    const view = render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download video' }));
    fireEvent.click(await screen.findByRole('button', { name: 'With captions' }));

    expect(mocks.downloadClick).toHaveBeenCalledTimes(1);
    const downloadLink = mocks.downloadClick.mock.instances[0] as HTMLAnchorElement;
    expect(downloadLink.href).toBe('blob:https://geo.test/social-video');
    expect(downloadLink.download).toBe('debate-debate-1-social.mp4');
    expect(mocks.share).not.toHaveBeenCalled();
    expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_resolved', {
      debate_id: 'debate-1',
      method: 'download',
      captions: true,
    });
    await waitFor(() =>
      expect(mocks.handleMutate).toHaveBeenCalledWith({ promptId: 'prompt-1', action: 'shared' }, expect.any(Object))
    );

    mocks.prompts = [];
    view.rerender(<DebateCoordinator />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.handleMutate).toHaveBeenCalledTimes(1);
  });

  it('fetches the video without captions only once it is chosen, then needs a tap to share it', async () => {
    showSharePrompt();
    mocks.media = { artifacts: [{ kind: 'social_video' }, { kind: 'social_video_uncaptioned' }] };
    mockArtifactUrls();
    let resolveClean: ((response: Response) => void) | undefined;
    mocks.fetch.mockImplementation((url: string) =>
      url.includes('no-captions')
        ? new Promise<Response>(resolve => (resolveClean = resolve))
        : Promise.resolve(videoResponse())
    );
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockResolvedValue(undefined);

    render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share video' }));
    expect(mocks.mediaMutate).not.toHaveBeenCalledWith(
      { debateId: 'debate-1', request: { kind: 'social_video_uncaptioned' } },
      expect.any(Object)
    );

    fireEvent.click(screen.getByRole('button', { name: 'Without captions' }));
    expect(mocks.mediaMutate).toHaveBeenCalledWith(
      { debateId: 'debate-1', request: { kind: 'social_video_uncaptioned' } },
      expect.any(Object)
    );
    expect(await screen.findByRole('button', { name: /Without captions/ })).toBeDisabled();

    resolveClean?.(videoResponse());
    // The share sheet only opens from a tap, so a file that finishes later waits for one.
    expect(await screen.findByText('Ready. Tap to share.')).toBeInTheDocument();
    expect(mocks.share).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Without captions/ }));
    const file = mocks.share.mock.calls[0]?.[0].files[0] as File;
    expect(file.name).toBe('debate-debate-1-social-no-captions.mp4');
    await waitFor(() => {
      expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_resolved', {
        debate_id: 'debate-1',
        method: 'native_share',
        captions: false,
      });
      expect(mocks.handleMutate).toHaveBeenCalledWith({ promptId: 'prompt-1', action: 'shared' }, expect.any(Object));
    });
  });

  it('downloads the video without captions as soon as it is ready when sharing files is unsupported', async () => {
    showSharePrompt();
    mocks.media = { artifacts: [{ kind: 'social_video' }, { kind: 'social_video_uncaptioned' }] };
    mockArtifactUrls();
    mocks.fetch.mockImplementation(() => Promise.resolve(videoResponse()));
    mocks.canShare.mockReturnValue(false);

    render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download video' }));
    fireEvent.click(screen.getByRole('button', { name: 'Without captions' }));

    await waitFor(() => expect(mocks.downloadClick).toHaveBeenCalledTimes(1));
    const downloadLink = mocks.downloadClick.mock.instances[0] as HTMLAnchorElement;
    expect(downloadLink.download).toBe('debate-debate-1-social-no-captions.mp4');
    expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_resolved', {
      debate_id: 'debate-1',
      method: 'download',
      captions: false,
    });
  });

  it('lets people choose the video without captions before the captioned one has downloaded', async () => {
    showSharePrompt();
    mocks.media = { artifacts: [{ kind: 'social_video' }, { kind: 'social_video_uncaptioned' }] };
    mockArtifactUrls();
    mocks.fetch.mockImplementation((url: string) =>
      url.includes('no-captions') ? Promise.resolve(videoResponse()) : new Promise<Response>(() => undefined)
    );
    mocks.canShare.mockReturnValue(false);

    render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download video' }));
    fireEvent.click(screen.getByRole('button', { name: 'Without captions' }));

    await waitFor(() => expect(mocks.downloadClick).toHaveBeenCalledTimes(1));
    const downloadLink = mocks.downloadClick.mock.instances[0] as HTMLAnchorElement;
    expect(downloadLink.download).toBe('debate-debate-1-social-no-captions.mp4');
  });

  it('saves nothing when someone goes Back while the video without captions is preparing', async () => {
    showSharePrompt();
    mocks.media = { artifacts: [{ kind: 'social_video' }, { kind: 'social_video_uncaptioned' }] };
    mockArtifactUrls();
    let resolveClean: ((response: Response) => void) | undefined;
    mocks.fetch.mockImplementation((url: string) =>
      url.includes('no-captions')
        ? new Promise<Response>(resolve => (resolveClean = resolve))
        : Promise.resolve(videoResponse())
    );
    mocks.canShare.mockReturnValue(false);

    render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download video' }));
    fireEvent.click(screen.getByRole('button', { name: 'Without captions' }));
    await waitFor(() => expect(resolveClean).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    resolveClean?.(videoResponse());
    await waitFor(() => expect(mocks.createObjectURL).toHaveBeenCalledTimes(2));
    expect(mocks.downloadClick).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalledWith('debate_social_video_handoff_resolved', expect.anything());
  });

  it('marks the video without captions unavailable for a debate rendered before it existed', async () => {
    showSharePrompt();
    mockArtifactUrls();

    render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download video' }));

    expect(screen.getByRole('button', { name: /Without captions/ })).toBeDisabled();
    expect(screen.getByText('Not available for this debate')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Without captions/ }));
    expect(mocks.mediaMutate).not.toHaveBeenCalledWith(
      { debateId: 'debate-1', request: { kind: 'social_video_uncaptioned' } },
      expect.any(Object)
    );
    expect(mocks.downloadClick).not.toHaveBeenCalled();
  });

  describe('moment files (GEO-3925)', () => {
    const momentMedia = (extra: { kind: string }[] = MOMENT_ARTIFACTS) => ({
      artifacts: [{ kind: 'social_video' }, ...extra],
      moment_export: { status: 'ready', moment_count: 5, reduced_clips: 0 },
    });

    it('shares the cover as a PNG file where the device takes images', async () => {
      showSharePrompt();
      mocks.media = momentMedia();
      mockArtifactUrls();
      mocks.fetch.mockImplementation((url: string) =>
        Promise.resolve(url.endsWith('.png') ? pngResponse() : videoResponse())
      );
      mocks.canShare.mockReturnValue(true);
      mocks.share.mockResolvedValue(undefined);

      render(<DebateCoordinator />);
      fireEvent.click(await screen.findByRole('button', { name: 'Share video' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cover image' }));
      expect(mocks.mediaMutate).toHaveBeenCalledWith(
        { debateId: 'debate-1', request: { kind: 'moments_cover' } },
        expect.any(Object)
      );
      // The share sheet only opens from a tap, so the fetched cover waits for one.
      expect(await screen.findByText('Ready. Tap to share.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Cover image/ }));

      const file = mocks.share.mock.calls[0]?.[0].files[0] as File;
      expect(file.name).toBe('debate-debate-1-moments-cover.png');
      expect(file.type).toBe('image/png');
      expect(mocks.canShare).toHaveBeenLastCalledWith({ title: 'Debates are useful', files: [file] });
      await waitFor(() =>
        expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_resolved', {
          debate_id: 'debate-1',
          method: 'native_share',
          file: 'moments_cover',
        })
      );
    });

    it('downloads the cover as a PNG where the device cannot share it', async () => {
      showSharePrompt();
      mocks.media = momentMedia();
      mockArtifactUrls();
      mocks.fetch.mockImplementation((url: string) =>
        Promise.resolve(url.endsWith('.png') ? pngResponse() : videoResponse())
      );
      mocks.canShare.mockReturnValue(false);

      render(<DebateCoordinator />);
      fireEvent.click(await screen.findByRole('button', { name: 'Download video' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cover image' }));

      await waitFor(() => expect(mocks.downloadClick).toHaveBeenCalledTimes(1));
      const downloadLink = mocks.downloadClick.mock.instances[0] as HTMLAnchorElement;
      expect(downloadLink.download).toBe('debate-debate-1-moments-cover.png');
      const [blob] = mocks.createObjectURL.mock.calls.at(-1) as unknown as [File];
      expect(blob.type).toBe('image/png');
      expect(mocks.share).not.toHaveBeenCalled();
    });

    it('downloads the 9:16 video as an MP4 counted by file', async () => {
      showSharePrompt();
      mocks.media = momentMedia();
      mockArtifactUrls();
      mocks.fetch.mockImplementation(() => Promise.resolve(videoResponse()));
      mocks.canShare.mockReturnValue(false);

      render(<DebateCoordinator />);
      fireEvent.click(await screen.findByRole('button', { name: 'Download video' }));
      fireEvent.click(screen.getByRole('button', { name: '9:16 video' }));

      await waitFor(() => expect(mocks.downloadClick).toHaveBeenCalledTimes(1));
      const downloadLink = mocks.downloadClick.mock.instances[0] as HTMLAnchorElement;
      expect(downloadLink.download).toBe('debate-debate-1-moments-9x16.mp4');
      expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_resolved', {
        debate_id: 'debate-1',
        method: 'download',
        file: 'moments_9x16',
      });
    });

    it('asks the server again when a listed moment file is gone', async () => {
      showSharePrompt();
      mocks.media = momentMedia();
      mocks.mediaMutate.mockImplementation((variables, options) => {
        if (variables.request.kind === 'moments_video_portrait') {
          options.onError(new GeoChatRequestError('Not found', 'media_artifact_not_found', 404));
          return;
        }
        options.onSuccess({ upload: { url: 'https://video.test/social.mp4' } });
      });
      mocks.fetch.mockImplementation(() => Promise.resolve(videoResponse()));

      render(<DebateCoordinator />);
      fireEvent.click(await screen.findByRole('button', { name: 'Download video' }));
      // Opening the step reads the media once.
      expect(mocks.mediaRefetch).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: '4:5 video' }));

      expect(await screen.findByText('Could not prepare the video. Tap to retry.')).toBeInTheDocument();
      expect(mocks.mediaRefetch).toHaveBeenCalledTimes(2);
    });

    describe('made on request', () => {
      const exportStatus = (status: string) => ({
        artifacts: [{ kind: 'social_video' }],
        moment_export: { status, moment_count: 5, reduced_clips: 0 },
      });
      const freshRead = (media: unknown) => mocks.mediaRefetch.mockResolvedValue({ data: media, isError: false });
      const openStep = async () => fireEvent.click(await screen.findByRole('button', { name: 'Download video' }));

      it('asks for the moment files once when the fresh read has none, and again after reopening', async () => {
        showSharePrompt();
        // The cached read predates the step; only the read made on opening counts.
        mocks.media = exportStatus('ready');
        freshRead(exportStatus('unavailable'));

        const view = render(<DebateCoordinator />);
        await openStep();
        await waitFor(() => expect(mocks.requestMomentExport).toHaveBeenCalledTimes(1));
        view.rerender(<DebateCoordinator />);
        await act(async () => {});
        expect(mocks.requestMomentExport).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole('button', { name: 'Back' }));
        await openStep();
        await waitFor(() => expect(mocks.requestMomentExport).toHaveBeenCalledTimes(2));
        expect(mocks.mediaRefetch).toHaveBeenCalledTimes(2);
      });

      it.each([
        ['ready', exportStatus('ready')],
        ['preparing', exportStatus('preparing')],
        ['no moment export', { artifacts: [{ kind: 'social_video' }] }],
      ])('asks for nothing when the fresh read says %s', async (_name, media) => {
        showSharePrompt();
        freshRead(media);

        render(<DebateCoordinator />);
        await openStep();
        await waitFor(() => expect(mocks.mediaRefetch).toHaveBeenCalledTimes(1));
        await act(async () => {});
        expect(mocks.requestMomentExport).not.toHaveBeenCalled();
      });

      it('shows the rows as being made and polls only while the step is open', async () => {
        showSharePrompt();
        mocks.media = exportStatus('preparing');
        freshRead(exportStatus('preparing'));

        render(<DebateCoordinator />);
        expect(mocks.mediaOptions).toHaveBeenLastCalledWith({ pollMomentExport: false });
        await openStep();
        expect(mocks.mediaOptions).toHaveBeenLastCalledWith({ pollMomentExport: true });
        for (const name of ['9:16 video', '4:5 video', 'Cover image']) {
          const row = screen.getByRole('button', { name: new RegExp(name) });
          expect(row).toBeDisabled();
          expect(row).toHaveAttribute('aria-busy', 'true');
          expect(row).toHaveTextContent(`${name}Being made. Usually ready in about 5 minutes.`);
          expect(row.querySelector('svg')).not.toBeNull();
        }

        fireEvent.click(screen.getByRole('button', { name: 'Back' }));
        expect(mocks.mediaOptions).toHaveBeenLastCalledWith({ pollMomentExport: false });
      });
    });

    it('offers no moment rows when the server sends no moment export', async () => {
      showSharePrompt();
      mocks.media = { artifacts: [{ kind: 'social_video' }, ...MOMENT_ARTIFACTS], moment_export: null };
      mockArtifactUrls();

      render(<DebateCoordinator />);
      fireEvent.click(await screen.findByRole('button', { name: 'Download video' }));

      expect(screen.getByRole('group', { name: 'Captions' })).toBeInTheDocument();
      expect(screen.queryByText('Moments')).not.toBeInTheDocument();
      expect(screen.queryByText('Full debate')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /9:16 video/ })).not.toBeInTheDocument();
    });
  });

  it('shows a retryable preparation error and retries the same social MP4', async () => {
    showSharePrompt();
    mockArtifactUrls();
    mocks.fetch.mockRejectedValueOnce(new Error('Network interrupted')).mockResolvedValueOnce(videoResponse());

    render(<DebateCoordinator />);

    expect(await screen.findByText('Network interrupted')).toBeInTheDocument();
    expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_preparation_failed', {
      debate_id: 'debate-1',
      stage: 'video_download',
      error_name: 'Error',
      captions: true,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retry preparation' }));

    expect(await screen.findByRole('button', { name: 'Download video' })).toBeEnabled();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps active playback mounted while retrying share preparation', async () => {
    showSharePrompt();
    let socialVideoRequests = 0;
    mocks.mediaMutate.mockImplementation((variables, options) => {
      if (variables.request.kind === 'social_preview_image') {
        options.onSuccess({ upload: { url: 'https://video.test/social-preview.jpg' } });
        return;
      }
      socialVideoRequests += 1;
      if (socialVideoRequests === 1) {
        options.onSuccess({ upload: { url: 'https://video.test/social.mp4' } });
      }
    });
    mocks.fetch.mockRejectedValueOnce(new Error('Network interrupted'));

    render(<DebateCoordinator />);

    expect(await screen.findByText('Network interrupted')).toBeInTheDocument();
    const player = screen.getByLabelText('Social video for Debates are useful') as HTMLVideoElement;
    player.currentTime = 23;

    fireEvent.click(screen.getByRole('button', { name: 'Retry preparation' }));
    await waitFor(() => expect(socialVideoRequests).toBe(2));

    expect(screen.getByLabelText('Social video for Debates are useful')).toBe(player);
    expect(player.currentTime).toBe(23);
  });

  it('revokes prepared playback URLs when the prompt closes', async () => {
    showSharePrompt();
    mockArtifactUrls();

    const { rerender } = render(<DebateCoordinator />);
    await screen.findByRole('button', { name: 'Download video' });
    fireEvent.click(screen.getByRole('button', { name: 'Close share prompt' }));

    rerender(<DebateCoordinator />);
    await waitFor(() => expect(mocks.revokeObjectURL).toHaveBeenCalledWith('blob:https://geo.test/social-video'));
    expect(document.body.style.overflow).toBe('');
    expect(document.documentElement.style.overflow).toBe('');
    expect(mocks.handleMutate).toHaveBeenCalledWith({ promptId: 'prompt-1', action: 'dismissed' }, expect.any(Object));
  });

  it('uses download fallback when the browser capability probe throws', async () => {
    showSharePrompt();
    mockArtifactUrls();
    mocks.canShare.mockImplementation(() => {
      throw new TypeError('Unsupported share payload');
    });

    render(<DebateCoordinator />);

    expect(await screen.findByRole('button', { name: 'Download video' })).toBeEnabled();
  });

  it('aborts an in-flight MP4 download when the prompt closes', async () => {
    showSharePrompt();
    mockArtifactUrls();
    let downloadSignal: AbortSignal | undefined;
    mocks.fetch.mockImplementation((_url, init) => {
      downloadSignal = init.signal;
      return new Promise(() => undefined);
    });

    render(<DebateCoordinator />);
    await waitFor(() => expect(downloadSignal).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: 'Close share prompt' }));

    await waitFor(() => expect(downloadSignal?.aborted).toBe(true));
  });

  it('prevents duplicate native share requests while the share sheet is open', async () => {
    showSharePrompt();
    mockArtifactUrls();
    mocks.canShare.mockReturnValue(true);
    let resolveShare: (() => void) | undefined;
    mocks.share.mockReturnValue(new Promise<void>(resolve => (resolveShare = resolve)));

    render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share video' }));
    const captioned = await screen.findByRole('button', { name: 'With captions' });
    fireEvent.click(captioned);
    fireEvent.click(captioned);

    expect(mocks.share).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'With captions' })).toBeDisabled());

    resolveShare?.();
    await waitFor(() => expect(mocks.handleMutate).toHaveBeenCalledTimes(1));
  });

  it('retries prompt completion without sharing the video a second time', async () => {
    showSharePrompt();
    mockArtifactUrls();
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockResolvedValue(undefined);
    mocks.handleMutate
      .mockImplementationOnce((_variables, options) => options?.onError?.(new Error('Network unavailable')))
      .mockImplementationOnce((_variables, options) => options?.onSuccess?.());

    render(<DebateCoordinator />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share video' }));
    fireEvent.click(await screen.findByRole('button', { name: 'With captions' }));

    expect(
      await screen.findByText("The video was handed off, but Geo couldn't finish updating this prompt. Try again.")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Finish sharing' }));

    expect(await screen.findByRole('button', { name: 'Done' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.share).toHaveBeenCalledTimes(1);
    expect(mocks.handleMutate).toHaveBeenCalledTimes(2);
  });

  it('keeps the prompt visible when dismissing it fails and allows retry', async () => {
    showSharePrompt();
    mockArtifactUrls();
    mocks.handleMutate
      .mockImplementationOnce((_variables, options) => options?.onError?.(new Error('Network unavailable')))
      .mockImplementationOnce((_variables, options) => options?.onSuccess?.());

    render(<DebateCoordinator />);
    fireEvent.click(screen.getByRole('button', { name: 'Close share prompt' }));

    expect(await screen.findByText('Could not dismiss the share prompt. Try again.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close share prompt' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.handleMutate).toHaveBeenCalledTimes(2);
  });

  it('prevents duplicate prompt mutations while dismissal is in flight', async () => {
    showSharePrompt();
    mockArtifactUrls();
    let completeDismissal: (() => void) | undefined;
    mocks.handleMutate.mockImplementation((_variables, options) => {
      completeDismissal = options?.onSuccess;
    });

    render(<DebateCoordinator />);
    const closeButton = screen.getByRole('button', { name: 'Close share prompt' });
    fireEvent.click(closeButton);
    fireEvent.click(closeButton);

    expect(mocks.handleMutate).toHaveBeenCalledTimes(1);
    expect(closeButton).toBeDisabled();

    completeDismissal?.();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

function showSharePrompt() {
  mocks.activity = {
    online: true,
    available_to_debate: true,
    cooldown_until: null,
    match: null,
    debate: null,
    rematch: null,
    challenge: null,
  };
  mocks.prompts = [
    {
      id: 'prompt-1',
      debate_id: 'debate-1',
      source_space_id: '019fedae-72b6-7ab2-927a-df044d57c566',
      claim: 'Debates are useful',
      created_at: '2026-07-02T00:00:00.000Z',
    },
  ];
}

function mockArtifactUrls() {
  mocks.mediaMutate.mockImplementation((variables, options) => {
    const url =
      variables.request.kind === 'social_preview_image'
        ? 'https://video.test/social-preview.jpg'
        : variables.request.kind === 'social_video_uncaptioned'
          ? 'https://video.test/social-no-captions.mp4'
          : variables.request.kind === 'moments_cover'
            ? 'https://video.test/moments-cover.png'
            : 'https://video.test/social.mp4';
    options.onSuccess({ upload: { url } });
  });
}

const MOMENT_ARTIFACTS = [
  { kind: 'moments_video_vertical' },
  { kind: 'moments_video_portrait' },
  { kind: 'moments_cover' },
];

function pngResponse() {
  return new Response(new Uint8Array([137, 80, 78, 71]), {
    status: 200,
    headers: { 'content-type': 'image/png', 'content-length': '4' },
  });
}

function videoResponse() {
  return new Response(new Uint8Array([1, 2, 3, 4]), {
    status: 200,
    headers: { 'content-type': 'video/mp4', 'content-length': '4' },
  });
}

function upcomingRoom(overrides: Partial<UpcomingDebateRoom> = {}): UpcomingDebateRoom {
  return {
    room_id: 'room-1',
    starts_at: '2026-09-21T09:00:00.000Z',
    opens_at: '2026-09-21T08:50:00.000Z',
    joinable: true,
    due: false,
    others_present: false,
    rematch_session_id: null,
    ...overrides,
  };
}

/**
 * A profile challenge's picker session, named.
 *
 * The plain fixture carries `participants: []`, which is not a shape production produces for a
 * challenge — it names both people. Sessions that cannot name them fall back to routing, so a test
 * using the empty fixture exercises that fallback rather than the card.
 */
function challengeRematchActivity(): DebateActivity {
  const activity = activityWithRematch('browsing');
  return {
    ...activity,
    challenge: null,
    rematch: {
      ...activity.rematch!,
      source_debate_id: null,
      participants: [
        {
          user_id: 'user-requester',
          profile_space_id: 'profile-requester',
          display_name: 'You',
          avatar_cid: null,
          participant_slot: 1,
          consented_at: null,
        },
        {
          user_id: 'user-recipient',
          profile_space_id: 'profile-recipient',
          display_name: 'Remote speaker',
          avatar_cid: null,
          participant_slot: 2,
          consented_at: null,
        },
      ],
    },
  };
}

function activityWithRematch(status: 'deciding' | 'browsing'): DebateActivity {
  return {
    online: true,
    available_to_debate: true,
    cooldown_until: null,
    match: null,
    debate: null,
    rematch: {
      id: 'rematch-1',
      source_debate_id: 'debate-1',
      source_space_id: '019fedae-72b6-7ab2-927a-df044d57c566',
      status,
      participants: [],
      decision_expires_at: '2026-07-02T00:00:20.000Z',
      browsing_expires_at: null,
      request: null,
      converted_debate_id: null,
      recently_rejected_claim_ids: [],
      created_at: '2026-07-02T00:00:00.000Z',
      updated_at: '2026-07-02T00:00:00.000Z',
    },
    challenge: null,
  };
}

function activityWithDebate(): DebateActivity {
  return {
    online: true,
    available_to_debate: true,
    cooldown_until: null,
    match: null,
    debate: {
      id: 'debate-1',
      claim: {
        id: 'claim-1',
        space_id: 'space-1',
        claim_entity_id: 'claim-entity-1',
        claim: 'Debates should hand off without flashing the page',
        description: null,
      },
      participants: [{ user_id: 'user-for' }],
    } as NonNullable<DebateActivity['debate']>,
    rematch: null,
    challenge: null,
  };
}

/** The ready prompt describes both sides, so it only surfaces for a debate that names them. */
function bothParticipants(): NonNullable<DebateActivity['debate']>['participants'] {
  return [
    { user_id: 'user-for', profile_space_id: 'space-for', display_name: 'You', participant_slot: 1, position: true },
    {
      user_id: 'user-against',
      profile_space_id: 'space-against',
      display_name: 'Salina Mitchell',
      participant_slot: 2,
      position: false,
    },
  ] as NonNullable<DebateActivity['debate']>['participants'];
}

function idleActivity(): DebateActivity {
  return {
    online: true,
    available_to_debate: true,
    cooldown_until: null,
    match: null,
    debate: null,
    rematch: null,
    challenge: null,
  };
}

function pendingChallenge() {
  const party = (userId: string, name: string) => ({
    user_id: userId,
    profile_space_id: `space-${userId}`,
    display_name: name,
    avatar_cid: null,
  });

  return {
    id: 'challenge-1',
    status: 'pending',
    source_space_id: '019fedae-72b6-7ab2-927a-df044d57c566',
    requester: party('user-requester', 'Ada'),
    recipient: party('user-recipient', 'Grace'),
    rematch_session_id: null,
    created_at: '2026-08-12T11:00:00.000Z',
    // Comfortably ahead of the countdown filter, which drops expired challenges before they prompt.
    expires_at: '2099-01-01T00:00:00.000Z',
  } as DebateActivity['challenge'];
}

function incomingRequest() {
  const party = (userId: string, name: string, position: boolean) => ({
    user_id: userId,
    profile_space_id: `space-${userId}`,
    display_name: name,
    avatar_cid: null,
    online: true,
    available_to_debate: true,
    in_debate: false,
    online_since: '2026-08-11T11:00:00.000Z',
    position,
    position_label: position ? 'Yes' : 'No',
  });

  return {
    id: 'request-1',
    status: 'pending',
    claim: {
      id: 'claim-row-1',
      space_id: 'space-1',
      claim_entity_id: 'claim-entity-1',
      claim: 'Debates should hand off without flashing the page',
      description: null,
    },
    requester: party('user-against', 'Salina Mitchell', false),
    recipient: party('user-for', 'You', true),
    turn_format_id: null,
    created_at: '2026-08-11T12:00:00.000Z',
    expires_at: '2099-01-01T00:00:00.000Z',
  } as unknown as NonNullable<DebateRequestsResponse['incoming']>[number];
}
