import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as React from 'react';

import { Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GeoChatRequestError } from '~/core/debates/api';

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  reschedule: vi.fn(),
  reset: vi.fn(),
  pending: false,
  error: null as Error | null,
  viewerTimezone: 'UTC',
  /** Swapped for a real mutation where the timing of a settle is what is under test. */
  useCreate: null as (() => unknown) | null,
  /** The viewer's scheduled requests, as the reschedule screen reads the one it moves (GEO-3429). */
  requests: [] as {
    request_id: string;
    status: string;
    scheduled_start_at: string;
    scheduled_end_at?: string;
    room_id: string | null;
    viewer_must_answer?: boolean;
  }[],
  noneWork: vi.fn(),
  noneWorkReset: vi.fn(),
  noneWorkPending: false,
  noneWorkError: null as Error | null,
  /** The zone the week is drawn in, as the cached peer-schedule query has it. */
  viewerZone: undefined as string | undefined,
  /** The requests list's first read still in flight (a fresh tab from an email link). */
  listLoading: false,
  roomsLoading: false,
  finished: false as boolean | null,
  viewerId: 'user-me' as string | null,
}));

vi.mock('~/core/debates/rooms/hooks', () => ({
  useUpcomingDebateRooms: () => ({
    data: mocks.roomsLoading ? undefined : { rooms: [{ room_id: 'room-1' }] },
    isLoading: mocks.roomsLoading,
  }),
  useRoomFinished: (room: unknown) => (room ? mocks.finished : false),
}));
vi.mock('~/core/debates/use-current-geo-chat-user-id', () => ({ useCurrentGeoChatUserId: () => mocks.viewerId }));

vi.mock('~/core/debates/hooks', () => ({
  usePeerSchedule: () => ({ schedule: mocks.viewerZone ? { viewerTimezone: mocks.viewerZone } : undefined }),
}));

vi.mock('~/core/debates/rooms/scheduling-hooks', () => ({
  useCreateScheduledDebate: () =>
    mocks.useCreate?.() ?? {
      mutate: mocks.mutate,
      reset: mocks.reset,
      isPending: mocks.pending,
      error: mocks.error,
    },
  useRescheduleScheduledDebate: () => ({
    mutate: mocks.reschedule,
    reset: mocks.reset,
    isPending: mocks.pending,
    error: mocks.error,
  }),
  useScheduledDebates: () => ({
    data: mocks.listLoading ? undefined : { requests: mocks.requests },
    isLoading: mocks.listLoading,
  }),
  useNoTimeWorks: () => ({
    mutate: mocks.noneWork,
    reset: mocks.noneWorkReset,
    isPending: mocks.noneWorkPending,
    error: mocks.noneWorkError,
  }),
}));

// Can't make it is GEO-3427's own screen, tested there; here it only has to be the one that opens.
vi.mock('~/partials/scheduled-debates/scheduled-debate-notice', () => ({
  ScheduledDebateNoticeDialog: ({ requestId, initialStep }: { requestId: string; initialStep: string }) => (
    <output aria-label="notice">{`${initialStep} ${requestId}`}</output>
  ),
}));

// The week itself is covered by peer-availability.test.tsx; this suite is about what the modal
// sends, which nothing else asserts.
vi.mock('./peer-availability', async importOriginal => ({
  ...(await importOriginal<typeof import('./peer-availability')>()),
  PeerAvailability: ({
    booking,
  }: {
    booking?: {
      mode?: string;
      requestId?: string | null;
      moving?: { startsAt: string; agreed: boolean } | null;
      minutes?: number;
      lengthChoice?: { value: 30 | 60; onChange: (minutes: 30 | 60) => void } | null;
      disabled?: boolean;
      noTimeWorks?: {
        action: 'cancel' | 'decline';
        onPress: () => void;
        disabled?: boolean;
        error: string | null;
      } | null;
      onRequest: (startsAt: string, pick: { viewerIsFree: boolean | null; viewerTimezone: string }) => void;
      error: string | null;
    };
  }) => (
    <>
      <output aria-label="mode">{booking?.mode ?? ''}</output>
      <output aria-label="minutes">{booking?.minutes ?? ''}</output>
      {booking?.lengthChoice && (
        <>
          <output aria-label="length">{booking.lengthChoice.value}</output>
          <button type="button" onClick={() => booking.lengthChoice?.onChange(60)}>
            1 hour
          </button>
          <button type="button" onClick={() => booking.lengthChoice?.onChange(30)}>
            30 min
          </button>
        </>
      )}
      <output aria-label="moving">{booking?.requestId ?? ''}</output>
      <button
        type="button"
        onClick={() =>
          booking?.onRequest('2026-09-24T13:00:00.000Z', { viewerIsFree: null, viewerTimezone: mocks.viewerTimezone })
        }
      >
        pick
      </button>
      <output aria-label="error">{booking?.error ?? ''}</output>
      <output aria-label="current">
        {booking?.moving ? `${booking.moving.startsAt} ${booking.moving.agreed ? 'agreed' : 'pending'}` : ''}
      </output>
      <output aria-label="propose disabled">{booking?.disabled ? 'yes' : 'no'}</output>
      {booking?.noTimeWorks && (
        <>
          <button type="button" disabled={booking.noTimeWorks.disabled} onClick={booking.noTimeWorks.onPress}>
            none work
          </button>
          <output aria-label="none work error">{booking.noTimeWorks.error ?? ''}</output>
          <output aria-label="none work action">{booking.noTimeWorks.action}</output>
        </>
      )}
    </>
  ),
}));

const { CLOSE_WAIT_MS, PeerAvailabilityBookingModal } = await import('./peer-availability-booking-modal');
const { Toast } = await import('~/core/hooks/use-toast');

/** The toast lives in a jotai atom, so each render gets its own store or one test's toast leaks into the next. */
const withToast = (children: React.ReactNode) => (
  <Provider>
    {children}
    <Toast />
  </Provider>
);

afterEach(() => {
  cleanup();
  mocks.mutate = vi.fn();
  mocks.reschedule = vi.fn();
  mocks.reset = vi.fn();
  mocks.pending = false;
  mocks.error = null;
  mocks.viewerTimezone = 'UTC';
  mocks.useCreate = null;
  mocks.requests = [];
  mocks.noneWork = vi.fn();
  mocks.noneWorkReset = vi.fn();
  mocks.noneWorkPending = false;
  mocks.noneWorkError = null;
  mocks.viewerZone = undefined;
  mocks.listLoading = false;
  mocks.roomsLoading = false;
  mocks.finished = false;
  mocks.viewerId = 'user-me';
  vi.useRealTimers();
});

const setup = (userId = 'user-them', onClose = vi.fn()) => ({
  user: userEvent.setup(),
  onClose,
  ...render(<PeerAvailabilityBookingModal open userId={userId} peerName="Ada" onClose={onClose} />),
});

describe('what reaches the server', () => {
  it('books the person whose week is open, for one slot', async () => {
    const { user } = setup('user-them');

    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    const sent = mocks.mutate.mock.calls[0][0];
    expect(sent.opponentUserId).toBe('user-them');
    expect(sent.startsAt.toISOString()).toBe('2026-09-24T13:00:00.000Z');
    // A slot is 30 minutes; a wrong duration here books a debate of the wrong length.
    expect(sent.minutes).toBe(30);
  });

  it('carries whichever person the modal was opened for', async () => {
    const { user } = setup('user-someone-else');

    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(mocks.mutate.mock.calls[0][0].opponentUserId).toBe('user-someone-else');
  });

  it('clears the last outcome on close, so the next week does not open showing it', () => {
    const { onClose } = setup();

    screen.getByLabelText('Close').click();

    expect(onClose).toHaveBeenCalled();
    expect(mocks.reset).toHaveBeenCalled();
  });
});

// Leaving the week open after a sent request read as nothing having happened.
describe('a sent request', () => {
  const succeed = (fn: 'mutate' | 'reschedule') => {
    mocks[fn] = vi.fn((_vars, options) => options?.onSuccess?.({ scheduled_start_at: '2026-09-24T13:00:00.000Z' }));
  };

  it('closes the week and confirms in a toast', async () => {
    succeed('mutate');
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(withToast(<PeerAvailabilityBookingModal open userId="user-them" peerName="Ada" onClose={onClose} />));

    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.reset).toHaveBeenCalled();
    expect(await screen.findByText(/^Requested .*Ada has to accept before the room is booked\.$/)).toBeInTheDocument();
  });

  it('says a moved request was proposed, not requested', async () => {
    succeed('reschedule');
    mocks.requests = [
      { request_id: 'req', status: 'pending', scheduled_start_at: '2026-09-23T13:00:00Z', room_id: null },
    ];
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      withToast(
        <PeerAvailabilityBookingModal
          open
          userId="user-them"
          peerName="Ada"
          rescheduleRequestId="req"
          onClose={onClose}
        />
      )
    );

    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/^Proposed .* instead\. Ada has to accept the new time/)).toBeInTheDocument();
  });

  // The week names its times in the viewer's saved zone, which need not be the browser's.
  it("confirms in the week's zone, not the browser's", async () => {
    succeed('mutate');
    mocks.viewerTimezone = 'Asia/Kathmandu';
    const user = userEvent.setup();
    render(withToast(<PeerAvailabilityBookingModal open userId="user-them" peerName="Ada" onClose={vi.fn()} />));

    await user.click(screen.getByRole('button', { name: 'pick' }));

    // 13:00Z is 18:45 in Kathmandu.
    expect((await screen.findByText(/^Requested /)).textContent).toContain('6:45');
  });

  it('falls back to the neutral label, never an id, rather than an ungrammatical "They has"', async () => {
    succeed('mutate');
    const user = userEvent.setup();
    render(withToast(<PeerAvailabilityBookingModal open userId="user-0123456789" onClose={vi.fn()} />));

    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(await screen.findByText(/Debater has to accept/)).toBeInTheDocument();
  });

  // The callbacks ride on the mutate call, and closing resets the mutation, which is what detaches
  // them. A real mutation settled by hand, since a mock that settles at once cannot be closed first.
  describe('settling after the week was closed', () => {
    const inFlight = () => {
      let settle: (value: { scheduled_start_at: string }) => void = () => {};
      function useHeldMutation() {
        return useMutation({
          mutationFn: () =>
            new Promise<{ scheduled_start_at: string }>(resolve => {
              settle = resolve;
            }),
        });
      }
      mocks.useCreate = useHeldMutation;
      return { settle: () => act(async () => settle({ scheduled_start_at: '2026-09-24T13:00:00.000Z' })) };
    };

    const renderFor = (client: QueryClient, peer: { userId: string; name: string }, onClose: () => void) => (
      <QueryClientProvider client={client}>
        {withToast(<PeerAvailabilityBookingModal open userId={peer.userId} peerName={peer.name} onClose={onClose} />)}
      </QueryClientProvider>
    );

    it('still confirms when the week stays open (control)', async () => {
      const request = inFlight();
      const onClose = vi.fn();
      const user = userEvent.setup();
      render(renderFor(new QueryClient(), { userId: 'user-ada', name: 'Ada' }, onClose));

      await user.click(screen.getByRole('button', { name: 'pick' }));
      await request.settle();

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(await screen.findByText(/Ada has to accept/)).toBeInTheDocument();
    });

    it("neither closes the next person's week nor toasts the last one", async () => {
      const request = inFlight();
      const client = new QueryClient();
      const onClose = vi.fn();
      const user = userEvent.setup();
      const { rerender } = render(renderFor(client, { userId: 'user-ada', name: 'Ada' }, onClose));

      await user.click(screen.getByRole('button', { name: 'pick' }));
      await user.click(screen.getByLabelText('Close'));
      rerender(renderFor(client, { userId: 'user-bob', name: 'Bob' }, onClose));
      await request.settle();

      // Once, by hand. A second call would be the late success closing Bob's week.
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/has to accept/)).not.toBeInTheDocument();
    });
  });

  it('stays open when the request is refused', async () => {
    const { user, onClose } = setup();

    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('a refused invitation', () => {
  const LIMIT =
    'you have 100 invitations to this person waiting for an answer; wait for some to be answered before sending more';

  it("hands geo-chat's message to the footer", () => {
    mocks.error = new GeoChatRequestError(LIMIT, 'too_many_open_invitations', 409);
    setup();

    expect(screen.getByLabelText('error')).toHaveTextContent(LIMIT);
  });

  it('still sends a retry, and clears the refusal on close', async () => {
    mocks.error = new GeoChatRequestError(LIMIT, 'too_many_open_invitations', 409);
    const { user, onClose } = setup();

    await user.click(screen.getByRole('button', { name: 'pick' }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);

    screen.getByLabelText('Close').click();
    expect(onClose).toHaveBeenCalled();
    expect(mocks.reset).toHaveBeenCalled();
  });
});

// A scheduling email's "Choose different time" (GEO-2933). Declining and booking afresh would tell the
// proposer "declined, find someone else" before a second invite from the same person arrived.
describe('choosing a different time for an existing request', () => {
  const REQUEST_ID = '6676b145-0970-4c1c-bfbc-7497d9721b39';

  it('moves that request to the picked slot and proposes nothing new', async () => {
    const user = userEvent.setup();
    mocks.requests = [
      { request_id: REQUEST_ID, status: 'pending', scheduled_start_at: '2026-09-23T13:00:00Z', room_id: null },
    ];
    render(
      <PeerAvailabilityBookingModal
        open
        userId="user-them"
        peerName="Ada"
        rescheduleRequestId={REQUEST_ID}
        onClose={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.reschedule).toHaveBeenCalledTimes(1);
    const sent = mocks.reschedule.mock.calls[0][0];
    expect(sent.requestId).toBe(REQUEST_ID);
    expect(sent.startsAt.toISOString()).toBe('2026-09-24T13:00:00.000Z');
    expect(sent.minutes).toBe(30);
    expect(screen.getByLabelText('mode')).toHaveTextContent('reschedule');
    // Named to the week too, so its analytics can say which debate was being moved (GEO-3432).
    expect(screen.getByLabelText('moving')).toHaveTextContent(REQUEST_ID);
  });

  it('keeps an hour-long debate an hour when it moves (GEO-3544)', async () => {
    const user = userEvent.setup();
    mocks.requests = [
      {
        request_id: REQUEST_ID,
        status: 'pending',
        scheduled_start_at: '2026-09-23T13:00:00Z',
        scheduled_end_at: '2026-09-23T14:00:00Z',
        room_id: null,
      },
    ];
    render(
      <PeerAvailabilityBookingModal
        open
        userId="user-them"
        peerName="Ada"
        rescheduleRequestId={REQUEST_ID}
        onClose={vi.fn()}
      />
    );

    // The week offers only starts a whole hour fits from, not the half-hours a new request takes.
    expect(screen.getByLabelText('minutes')).toHaveTextContent('60');
    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(mocks.reschedule.mock.calls[0][0].minutes).toBe(60);
  });

  it('books a new request when no request is named', async () => {
    const { user } = setup();

    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(mocks.reschedule).not.toHaveBeenCalled();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('mode')).toHaveTextContent('request');
    expect(screen.getByLabelText('moving')).toBeEmptyDOMElement();
  });
});

// geo-chat's refusals of a move (reschedule of an accepted debate), which otherwise arrive as a
// code and a JSON detail nobody should have to read.
describe('a refused move', () => {
  const REQUEST_ID = '6676b145-0970-4c1c-bfbc-7497d9721b39';
  const renderMoving = () =>
    render(
      <PeerAvailabilityBookingModal
        open
        userId="user-them"
        peerName="Ada"
        rescheduleRequestId={REQUEST_ID}
        onClose={vi.fn()}
      />
    );

  it.each([
    [
      'debate_already_started',
      'someone has already joined this debate',
      'This debate has already started, so its time can no longer be changed.',
    ],
    ['schedule_conflict', '{"conflicting_request_id":"x"}', 'You already have a debate at that time. Pick another.'],
    [
      'reschedule_refused',
      '{"reason":"too_many_reschedules","limit":5}',
      'This debate has been moved too many times. Cancel it and send a new request instead.',
    ],
    ['reschedule_refused', '{"reason":"not_open"}', 'This debate has already been declined, cancelled or expired.'],
  ])('says %s plainly', (code, detail, said) => {
    mocks.error = new GeoChatRequestError(detail, code, 409);
    renderMoving();
    expect(screen.getByLabelText('error')).toHaveTextContent(said);
  });

  it("keeps any other refusal's own message", () => {
    mocks.error = new GeoChatRequestError('the debate must end after it starts', 'invalid_schedule_span', 400);
    renderMoving();
    expect(screen.getByLabelText('error')).toHaveTextContent('the debate must end after it starts');
  });

  it('leaves a new request refused with the same code on its own message', () => {
    mocks.error = new GeoChatRequestError('that time is already committed', 'schedule_conflict', 409);
    setup();
    expect(screen.getByLabelText('error')).toHaveTextContent('that time is already committed');
  });
});

// GEO-3429: the reschedule screen names the debate it moves, can call it off when no time works,
// and won't let an agreed debate be closed on without saying it is still on.
describe('moving a debate', () => {
  const REQUEST_ID = '6676b145-0970-4c1c-bfbc-7497d9721b39';
  const START = '2026-10-22T17:00:00Z';
  const moving = (
    status: 'accepted' | 'pending',
    onClose = vi.fn(),
    extra: Partial<React.ComponentProps<typeof PeerAvailabilityBookingModal>> = {}
  ) => {
    // An agreed debate has its room; a pending one has none yet.
    mocks.requests = [
      {
        request_id: REQUEST_ID.replace(/-/g, ''),
        status,
        scheduled_start_at: START,
        room_id: status === 'accepted' ? 'room-1' : null,
        viewer_must_answer: status === 'pending',
      },
    ];
    render(
      withToast(
        <PeerAvailabilityBookingModal
          open
          userId="user-them"
          peerName="Ada Lovelace"
          rescheduleRequestId={REQUEST_ID}
          onClose={onClose}
          {...extra}
        />
      )
    );
    return { user: userEvent.setup(), onClose };
  };

  it('hands the week the debate it moves', () => {
    moving('accepted');
    expect(screen.getByLabelText('current')).toHaveTextContent(`${START} agreed`);
  });

  it('says nothing about a request it cannot find, and offers no way to call it off', () => {
    render(
      <PeerAvailabilityBookingModal
        open
        userId="user-them"
        peerName="Ada"
        rescheduleRequestId={REQUEST_ID}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByLabelText('current')).toBeEmptyDOMElement();
    expect(screen.queryByRole('button', { name: 'none work' })).not.toBeInTheDocument();
  });

  it('calls it off when no time works, then closes and says so', async () => {
    const { user, onClose } = moving('accepted');
    mocks.noneWork.mockImplementation((_vars, options) => options?.onSuccess?.({ status: 'cancelled' }));

    await user.click(screen.getByRole('button', { name: 'none work' }));

    expect(mocks.noneWork).toHaveBeenCalledWith({ requestId: REQUEST_ID }, expect.anything());
    expect(onClose).toHaveBeenCalledTimes(1);
    // No "still on" warning on the way out: it isn't.
    expect(screen.queryByRole('dialog', { name: /still on/ })).not.toBeInTheDocument();
    expect(await screen.findByText('Debate cancelled.')).toBeInTheDocument();
  });

  it.each([0, 2])('does not offer free-times email for an outgoing own invite moved %i times', rescheduleCount => {
    const ownInvite = {
      request_id: REQUEST_ID,
      status: 'pending',
      scheduled_start_at: START,
      room_id: null,
      invited_by_user_id: 'user-me',
      proposed_by_user_id: 'user-me',
      reschedule_count: rescheduleCount,
      viewer_must_answer: false,
      participants: [
        { user_id: 'user-me', accepted: true },
        { user_id: 'user-them', accepted: null },
      ],
    };
    mocks.requests = [ownInvite];
    const onClose = vi.fn();
    render(
      withToast(
        <PeerAvailabilityBookingModal
          open
          userId="user-them"
          peerName="Ada"
          rescheduleRequestId={REQUEST_ID}
          onClose={onClose}
        />
      )
    );

    expect(screen.queryByRole('button', { name: 'none work' })).not.toBeInTheDocument();
    expect(mocks.noneWork).not.toHaveBeenCalled();
  });

  it('still offers free times for an invitee who counterproposed', () => {
    const counter = {
      request_id: REQUEST_ID,
      scheduled_start_at: START,
      status: 'pending',
      room_id: null,
      invited_by_user_id: 'user-them',
      proposed_by_user_id: 'user-me',
      viewer_must_answer: false,
    };
    mocks.requests = [counter];
    render(
      <PeerAvailabilityBookingModal
        open
        userId="user-them"
        peerName="Ada"
        rescheduleRequestId={REQUEST_ID}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByRole('button', { name: 'none work' })).toBeEnabled();
    expect(screen.getByLabelText('none work action')).toHaveTextContent('cancel');
  });

  it.each(['declined', 'cancelled', 'expired', 'superseded'])('disables rescheduling a %s request', async status => {
    const resolved = { request_id: REQUEST_ID, scheduled_start_at: START, status, room_id: null };
    mocks.requests = [resolved];
    render(
      <PeerAvailabilityBookingModal
        open
        userId="user-them"
        peerName="Ada"
        rescheduleRequestId={REQUEST_ID}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByLabelText('propose disabled')).toHaveTextContent('yes');
    await userEvent.setup().click(screen.getByRole('button', { name: 'pick' }));
    expect(mocks.reschedule).not.toHaveBeenCalled();
  });

  it('offers no active-booking controls for a converted room awaiting its sweep', async () => {
    mocks.finished = true;
    const { user, onClose } = moving('accepted');
    expect(screen.getByLabelText('current')).toBeEmptyDOMElement();
    expect(screen.queryByRole('button', { name: 'none work' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('propose disabled')).toHaveTextContent('yes');
    await user.click(screen.getByRole('button', { name: 'pick' }));
    expect(mocks.reschedule).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: /still on/ })).not.toBeInTheDocument();
  });

  it.each(['rooms', 'session'])('bounds a Close while the %s read is unresolved', read => {
    vi.useFakeTimers();
    if (read === 'rooms') mocks.roomsLoading = true;
    else mocks.finished = null;
    const { onClose } = moving('accepted');
    expect(screen.queryByRole('button', { name: 'none work' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('propose disabled')).toHaveTextContent('yes');
    act(() => screen.getByLabelText('Close').click());
    expect(onClose).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(CLOSE_WAIT_MS));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: /still on/ })).not.toBeInTheDocument();
  });

  it('warns before closing on an agreed debate, and Keep closes', async () => {
    const { user, onClose } = moving('accepted');

    await user.click(screen.getByLabelText('Close'));

    expect(onClose).not.toHaveBeenCalled();
    const warning = screen.getByRole('dialog', { name: /^Your debate is still on for / });
    expect(warning).toHaveTextContent('Ada will expect you then.');
    await user.click(screen.getByRole('button', { name: /^Keep / }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('goes back to the times from the warning', async () => {
    const { user, onClose } = moving('accepted');

    await user.click(screen.getByLabelText('Close'));
    await user.click(screen.getByRole('button', { name: 'Back to times' }));

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: /still on/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'pick' })).toBeInTheDocument();
  });

  it('drops the close warning when the opponent proposes a new, unaccepted time', async () => {
    const onClose = vi.fn();
    const modal = () => (
      <PeerAvailabilityBookingModal
        open
        userId="user-them"
        peerName="Ada"
        rescheduleRequestId={REQUEST_ID}
        onClose={onClose}
      />
    );
    const agreed = { request_id: REQUEST_ID, status: 'accepted', scheduled_start_at: START, room_id: 'room-1' };
    mocks.requests = [agreed];
    const { rerender } = render(modal());
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Close'));
    expect(screen.getByRole('dialog', { name: /^Your debate is still on/ })).toBeInTheDocument();

    mocks.requests = [{ ...agreed, status: 'pending', room_id: null, scheduled_start_at: '2026-10-23T17:00:00Z' }];
    rerender(modal());

    expect(screen.queryByRole('dialog', { name: /still on/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('current')).toHaveTextContent('2026-10-23T17:00:00Z pending');
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.reschedule).not.toHaveBeenCalled();
  });

  it("opens Can't make it from the warning", async () => {
    const { user, onClose } = moving('accepted');

    await user.click(screen.getByLabelText('Close'));
    await user.click(screen.getByRole('button', { name: 'I can’t make it' }));

    expect(screen.getByLabelText('notice')).toHaveTextContent(`cant ${REQUEST_ID}`);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes an unanswered request straight away: nothing is booked to warn about', async () => {
    const { user, onClose } = moving('pending');

    await user.click(screen.getByLabelText('Close'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: /still on/ })).not.toBeInTheDocument();
  });

  // Review of #2979: one request at a time, and no "still on" while one is in flight.
  it('holds Propose while None of these work is in flight', () => {
    mocks.noneWorkPending = true;
    moving('accepted');

    expect(screen.getByLabelText('propose disabled')).toHaveTextContent('yes');
    expect(screen.getByRole('button', { name: 'none work' })).toBeDisabled();
  });

  // Never held open: a request with no timeout can hang, and "still on" may be about to be untrue.
  it.each([
    ['the Close button', (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByLabelText('Close'))],
    ['Escape', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
  ])('closes with %s, without the warning, while a request is in flight', async (_how, press) => {
    mocks.noneWorkPending = true;
    const { user, onClose } = moving('accepted');

    await press(user);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: /still on/ })).not.toBeInTheDocument();
  });

  // As for a new request: a None of these work that lands after the week was closed neither
  // toasts nor closes anything.
  it('detaches a None of these work that settles after the week was closed', async () => {
    let settle: () => void = () => {};
    mocks.noneWork.mockImplementation((_vars, options) => {
      settle = () => options?.onSuccess?.();
    });
    mocks.noneWorkReset.mockImplementation(() => {
      settle = () => {};
    });
    const { user, onClose } = moving('accepted');

    await user.click(screen.getByRole('button', { name: 'none work' }));
    await user.click(screen.getByLabelText('Close'));
    await user.click(screen.getByRole('button', { name: /^Keep / }));
    act(() => settle());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/your free times to pick from/)).not.toBeInTheDocument();
  });

  it('holds None of these work while a move is in flight', () => {
    mocks.pending = true;
    moving('accepted');
    expect(screen.getByRole('button', { name: 'none work' })).toBeDisabled();
  });

  it('keeps a refusal on screen after the refetch resolves the request', () => {
    mocks.noneWorkError = new Error('gone');
    mocks.requests = [];
    render(
      <PeerAvailabilityBookingModal
        open
        userId="user-them"
        peerName="Ada"
        rescheduleRequestId={REQUEST_ID}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByLabelText('none work error')).toHaveTextContent('gone');
    // Nothing left to call off.
    expect(screen.getByRole('button', { name: 'none work' })).toBeDisabled();
  });

  it('says an unanswered invite was not cancelled', async () => {
    const { user } = moving('pending');
    expect(screen.getByLabelText('none work action')).toHaveTextContent('decline');
    mocks.noneWork.mockImplementation((_vars, options) => options?.onSuccess?.({ status: 'declined' }));

    await user.click(screen.getByRole('button', { name: 'none work' }));

    expect(await screen.findByText('Request declined.')).toBeInTheDocument();
    expect(screen.queryByText(/Debate cancelled/)).not.toBeInTheDocument();
  });

  it('confirms the returned outcome when an agreed debate became pending before cancellation', async () => {
    const { user } = moving('accepted');
    mocks.noneWork.mockImplementation((_vars, options) => options?.onSuccess?.({ status: 'declined' }));

    await user.click(screen.getByRole('button', { name: 'none work' }));

    expect(await screen.findByText('Request declined.')).toBeInTheDocument();
    expect(screen.queryByText(/Debate cancelled/)).not.toBeInTheDocument();
  });

  it.each(['room_late_notice', 'room_waiting_status'] as const)(
    'closes from %s without the warning: the viewer is the one waiting',
    async entry => {
      const { user, onClose } = moving('accepted', vi.fn(), { entry });

      // Nor "none of these work", which would tell the late one the waiter can't make it.
      expect(screen.queryByRole('button', { name: 'none work' })).not.toBeInTheDocument();
      await user.click(screen.getByLabelText('Close'));

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog', { name: /still on/ })).not.toBeInTheDocument();
    }
  );

  it("hands Can't make it back to a caller that is that screen, rather than opening a second", async () => {
    const onCantMakeIt = vi.fn();
    const { user } = moving('accepted', vi.fn(), { onCantMakeIt });

    await user.click(screen.getByLabelText('Close'));
    await user.click(screen.getByRole('button', { name: 'I can’t make it' }));

    expect(onCantMakeIt).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('notice')).not.toBeInTheDocument();
  });

  it("names the time in the week's zone, as the card and chips do", async () => {
    mocks.viewerZone = 'America/New_York';
    const { user } = moving('accepted');

    await user.click(screen.getByLabelText('Close'));

    expect(screen.getByRole('dialog', { name: 'Your debate is still on for Thu, Oct 22, 1pm' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep 1pm' })).toBeInTheDocument();
  });

  // Copilot on #2979: from an email in a fresh tab the list may not be in yet. A Close then waits
  // for it rather than skipping the warning, and never for long.
  describe('a Close before the requests list has loaded', () => {
    const agreedRequest = [
      { request_id: REQUEST_ID.replace(/-/g, ''), status: 'accepted', scheduled_start_at: START, room_id: 'room-1' },
    ];
    const renderLoading = (onClose = vi.fn()) => {
      mocks.listLoading = true;
      const element = () =>
        withToast(
          <PeerAvailabilityBookingModal
            open
            userId="user-them"
            peerName="Ada Lovelace"
            rescheduleRequestId={REQUEST_ID}
            onClose={onClose}
          />
        );
      const view = render(element());
      return { onClose, land: () => view.rerender(element()) };
    };

    it('warns once the list shows the debate was agreed', () => {
      const { onClose, land } = renderLoading();

      act(() => screen.getByLabelText('Close').click());
      expect(onClose).not.toHaveBeenCalled();

      mocks.listLoading = false;
      mocks.requests = agreedRequest;
      land();

      expect(screen.getByRole('dialog', { name: /^Your debate is still on/ })).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('just closes once the list shows nothing agreed', () => {
      const { onClose, land } = renderLoading();

      act(() => screen.getByLabelText('Close').click());
      mocks.listLoading = false;
      mocks.requests = [];
      land();

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog', { name: /still on/ })).not.toBeInTheDocument();
    });

    it(`closes anyway after ${CLOSE_WAIT_MS} ms if the list never comes`, () => {
      vi.useFakeTimers();
      const { onClose } = renderLoading();

      act(() => screen.getByLabelText('Close').click());
      act(() => vi.advanceTimersByTime(CLOSE_WAIT_MS - 1));
      expect(onClose).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(1));

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('waits for nothing outside reschedule mode', () => {
      mocks.listLoading = true;
      const onClose = vi.fn();
      render(<PeerAvailabilityBookingModal open userId="user-them" peerName="Ada" onClose={onClose} />);

      act(() => screen.getByLabelText('Close').click());

      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});

// GEO-3428: moving a debate is answering for it, so no nudge popup opens over the week.
describe('the nudge popup', () => {
  it('is held back while a week is open, booking or moving', async () => {
    const { useScheduledNoticeOpen } = await import('~/core/debates/rooms/scheduled-notice-open');
    function Probe() {
      return <output aria-label="notice open">{String(useScheduledNoticeOpen())}</output>;
    }
    const { rerender } = render(
      <>
        <Probe />
        <PeerAvailabilityBookingModal open userId="user-them" peerName="Ada" onClose={vi.fn()} />
      </>
    );
    expect(screen.getByLabelText('notice open')).toHaveTextContent('true');
    rerender(
      <>
        <Probe />
        <PeerAvailabilityBookingModal
          open
          userId="user-them"
          peerName="Ada"
          rescheduleRequestId="req-1"
          onClose={vi.fn()}
        />
      </>
    );
    expect(screen.getByLabelText('notice open')).toHaveTextContent('true');
    rerender(
      <>
        <Probe />
        <PeerAvailabilityBookingModal open={false} userId="user-them" peerName="Ada" onClose={vi.fn()} />
      </>
    );
    expect(screen.getByLabelText('notice open')).toHaveTextContent('false');
  });
});

// GEO-4008: a new request can be an hour; a move keeps whatever it was booked for.
describe('the length of a new request', () => {
  const REQUEST_ID = '6676b145-0970-4c1c-bfbc-7497d9721b39';
  const hourLong = {
    request_id: REQUEST_ID,
    status: 'pending',
    scheduled_start_at: '2026-09-23T13:00:00Z',
    scheduled_end_at: '2026-09-23T14:00:00Z',
    room_id: null,
  };
  const reschedule = () =>
    render(
      withToast(
        <PeerAvailabilityBookingModal
          open
          userId="user-them"
          peerName="Ada"
          rescheduleRequestId={REQUEST_ID}
          onClose={vi.fn()}
        />
      )
    );

  it('starts at 30 min and sends an hour once 1 hour is picked', async () => {
    const { user } = setup();
    expect(screen.getByLabelText('length')).toHaveTextContent('30');
    expect(screen.getByLabelText('minutes')).toHaveTextContent('30');

    await user.click(screen.getByRole('button', { name: '1 hour' }));
    expect(screen.getByLabelText('minutes')).toHaveTextContent('60');
    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(mocks.mutate.mock.calls[0][0].minutes).toBe(60);
  });

  it('clears an earlier refusal when the length changes', async () => {
    const { user } = setup();
    mocks.reset.mockClear();

    await user.click(screen.getByRole('button', { name: '1 hour' }));

    expect(mocks.reset).toHaveBeenCalled();
  });

  it('leaves a request that is sending alone when the length changes', async () => {
    mocks.pending = true;
    const { user } = setup();
    mocks.reset.mockClear();

    await user.click(screen.getByRole('button', { name: '1 hour' }));

    // A reset would detach its onSuccess: no toast, the week left open, Send enabled for a second one.
    expect(mocks.reset).not.toHaveBeenCalled();
    expect(screen.getByLabelText('length')).toHaveTextContent('60');
  });

  it('opens the next week back at 30 min', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: '1 hour' }));

    await user.click(screen.getByLabelText('Close'));
    expect(screen.getByLabelText('length')).toHaveTextContent('30');
    await user.click(screen.getByRole('button', { name: 'pick' }));
    expect(mocks.mutate.mock.calls[0][0].minutes).toBe(30);
  });

  it('says the length in the toast', async () => {
    mocks.mutate = vi.fn((_vars, options) =>
      options?.onSuccess?.({
        scheduled_start_at: '2026-09-24T13:00:00.000Z',
        scheduled_end_at: '2026-09-24T14:00:00.000Z',
      })
    );
    const user = userEvent.setup();
    render(withToast(<PeerAvailabilityBookingModal open userId="user-them" peerName="Ada" onClose={vi.fn()} />));

    await user.click(screen.getByRole('button', { name: '1 hour' }));
    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(
      await screen.findByText(/^Requested .* for 1 hour\. Ada has to accept before the room is booked\.$/)
    ).toBeInTheDocument();
  });

  it('offers no length when moving a debate, and keeps an hour an hour, toast included', async () => {
    mocks.requests = [hourLong];
    mocks.reschedule = vi.fn((_vars, options) =>
      options?.onSuccess?.({
        scheduled_start_at: '2026-09-24T13:00:00.000Z',
        scheduled_end_at: '2026-09-24T14:00:00.000Z',
      })
    );
    const user = userEvent.setup();
    reschedule();

    expect(screen.queryByLabelText('length')).not.toBeInTheDocument();
    expect(screen.getByLabelText('minutes')).toHaveTextContent('60');
    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(mocks.reschedule.mock.calls[0][0].minutes).toBe(60);
    expect(
      await screen.findByText(/^Proposed .* for 1 hour instead\. Ada has to accept the new time/)
    ).toBeInTheDocument();
  });

  it('names no length for a move until the debate being moved has loaded', () => {
    mocks.requests = [hourLong];
    mocks.listLoading = true;
    reschedule();

    // Rather than "30 min" about an hour, while the list is still on its way.
    expect(screen.getByLabelText('minutes')).toBeEmptyDOMElement();
  });
});
