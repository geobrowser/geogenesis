import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CallRecordingState, DebateCallPast } from '~/core/debates/api';
import type { LobbyPageView } from '~/core/debates/lobbies/lobby-view';
import { callLongDateLabel } from '~/core/space-calls/series/format';

vi.mock('~/design-system/avatar', () => ({ Avatar: () => <i /> }));
vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: () => true }));
vi.mock('~/core/debates/lobbies/lobby-header', () => ({ useCopyLink: () => ({ copied: false, copy: vi.fn() }) }));
vi.mock('~/core/debates/lobbies/lobby-voice', () => ({ useLobbyVoiceStates: () => ({ connected: false }) }));
vi.mock('~/core/debates/lobbies/lobby-moderation', () => ({ LobbyHostLists: () => <div>host lists</div> }));
vi.mock('~/core/debates/lobbies/lobby-people', () => ({
  LobbyPersonName: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
}));
vi.mock('~/core/space-calls/recording/hooks', () => ({
  useCallRecordingControl: () => ({ mutate: vi.fn() }),
  usePublishCallRecording: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
  usePollWhileProcessing: () => undefined,
}));
const replies = vi.hoisted(() => ({ count: null as number | null, read: vi.fn() }));
vi.mock('~/core/space-chat/hooks', () => ({
  useCallChatReplyTotal: (roomId: string | null, callId: string) => {
    replies.read(roomId, callId);
    return roomId ? replies.count : null;
  },
}));
const player = vi.hoisted(() => ({ props: null as unknown, past: undefined as unknown }));
vi.mock('~/core/space-calls/recording/call-recording-player', () => ({
  CallRecordingPlayer: (props: unknown) => {
    player.props = props;
    return <div data-testid="player" />;
  },
}));
vi.mock('~/core/space-calls/series/past-calls', () => ({ useSpacePastCalls: () => ({ data: player.past }) }));

const { EndedCallPage, ENDED_CALL_COPY: COPY } = await import('./ended-call-page');

afterEach(() => {
  cleanup();
  player.props = null;
  player.past = undefined;
});

const person = (n: number, role: 'host' | 'listener' = 'listener') => ({
  user_id: `u${n}`,
  profile_space_id: `p${n}`,
  display_name: `Person ${n}`,
  avatar_cid: null,
  role,
});
const past: DebateCallPast = {
  started_at: '2026-11-11T15:56:41Z',
  ended_at: '2026-11-11T17:08:03Z',
  duration_seconds: 4282,
  attendee_count: 10,
  guest_count: 4,
  attendees: [person(1, 'host'), ...Array.from({ length: 9 }, (_, i) => person(i + 2))],
};
const READY: CallRecordingState = {
  status: 'ready',
  started_at: null,
  started_by: null,
  stopped_at: null,
  end_reason: 'call_ended',
  can_start: false,
  published: false,
  duration_seconds: 4000,
};

function lobby({
  editor = false,
  guest = false,
  role = 'listener',
  recording = null as CallRecordingState | null,
} = {}) {
  return {
    lobby_id: 'call1',
    name: 'Weekly sync',
    purpose: 'call',
    starts_at: '2026-11-11T17:00:00Z',
    hosts: [person(1)],
    members: [],
    access: { status: 'closed', reason: 'ended' },
    call: {
      space_id: 'space1',
      space_name: 'Crypto',
      started_by: null,
      chat_room_id: 'room1',
      recording,
      agenda: { body: 'Intros', updated_at: 'x', updated_by: null },
      series: {
        series_id: 's',
        name: 'Crypto calls',
        description: 'Open **discussion**',
        schedule: '',
        one_off: false,
      },
      past,
    },
    viewer: guest
      ? { kind: 'guest', role: null, hosting: false }
      : { kind: 'member', role, hosting: false, can_manage_recording: editor },
  } as unknown as LobbyPageView;
}

describe('EndedCallPage', () => {
  it('says which call it was, when, how long, who hosted, and its agenda', () => {
    render(<EndedCallPage lobby={lobby()} past={past} />);
    expect(
      screen.getByRole('heading', { level: 1, name: callLongDateLabel('2026-11-11T17:00:00Z')! })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Crypto' })).toHaveAttribute('href', '/space/space1');
    const meta = screen.getByTestId('ended-call-meta');
    for (const part of ['Crypto calls', 'Ended', 'Nov 11, 2026', '1h 11m', 'Hosted by Person 1']) {
      expect(meta).toHaveTextContent(part);
    }
    expect(screen.queryByRole('region', { name: COPY.description })).not.toBeInTheDocument();
    expect(screen.queryByText('Open discussion')).not.toBeInTheDocument();
    expect(screen.getByText('Intros')).toBeInTheDocument();
  });

  it('shows the series description as the agenda when the call has none', () => {
    const view = lobby();
    view.call!.agenda = null;
    render(<EndedCallPage lobby={view} past={past} />);
    expect(screen.getByText('discussion')).toBeInTheDocument();
    expect(screen.getByText(COPY.fromSeries)).toBeInTheDocument();
  });

  it('says where its entity went, with a link to it', () => {
    const view = lobby();
    (view.call as { entity_id?: string }).entity_id = 'e1';
    render(<EndedCallPage lobby={view} past={past} />);
    const card = screen.getByTestId('ended-call-entity');
    expect(card).toHaveTextContent(COPY.publishedTo('Crypto'));
    expect(within(card).getByRole('link', { name: /Open entity/ })).toHaveAttribute(
      'href',
      expect.stringContaining('e1')
    );
  });

  it('shows a published recording as its still behind a play button, signed on play', () => {
    player.past = {
      pages: [
        { calls: [{ call_id: 'call1', recording: { thumbnail_url: 'https://still/1.jpg' } }], next_cursor: null },
      ],
    };
    render(<EndedCallPage lobby={lobby({ guest: true, recording: { ...READY, published: true } })} past={past} />);
    expect(player.props).toMatchObject({ poster: 'https://still/1.jpg', signOnPlay: true });
  });

  it('keeps a one-off’s name as its title', () => {
    const view = lobby();
    view.call!.series = { ...view.call!.series!, name: 'Weekly sync', one_off: true };
    render(<EndedCallPage lobby={view} past={past} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Weekly sync' })).toBeInTheDocument();
    expect(screen.getByTestId('ended-call-meta')).not.toHaveTextContent('Weekly sync');
    expect(screen.queryByRole('link', { name: 'All calls in this series' })).not.toBeInTheDocument();
  });

  it('links a recurring series’ page from the breadcrumb and a pill', () => {
    render(<EndedCallPage lobby={lobby()} past={past} />);
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('link', { name: 'Crypto calls' })).toHaveAttribute(
      'href',
      '/space/space1/calls/series/s'
    );
    expect(screen.getByRole('link', { name: 'All calls in this series' })).toHaveAttribute(
      'href',
      '/space/space1/calls/series/s'
    );
  });

  it.each([
    ['published and ready', { published: true }, '1h 7m'],
    ['unpublished', { published: false }, '1h 11m'],
    ['published, still processing', { published: true, status: 'processing' as const }, '1h 11m'],
    ['published, of unknown length', { published: true, duration_seconds: null }, '1h 11m'],
  ])('is as long as its past-call card says, to an editor too: %s', (_name, over, length) => {
    render(<EndedCallPage lobby={lobby({ editor: true, recording: { ...READY, ...over } })} past={past} />);
    expect(screen.getByTestId('ended-call-meta')).toHaveTextContent(length);
  });

  it('counts guests among who came, and lists people eight at a time', () => {
    render(<EndedCallPage lobby={lobby()} past={past} />);
    expect(screen.getByTestId('ended-call-stats')).toHaveTextContent('Came14');
    expect(screen.getByText(COPY.guests(4))).toBeInTheDocument();
    expect(screen.queryByText('Person 9')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: COPY.more(2) }));
    expect(screen.getByText('Person 10')).toBeInTheDocument();
  });

  it('gives counts without names when geo-chat lists nobody', () => {
    render(<EndedCallPage lobby={lobby({ guest: true })} past={{ ...past, attendees: [] }} />);
    expect(screen.getByTestId('ended-call-stats')).toHaveTextContent('Came14');
    expect(screen.queryByRole('region', { name: 'Who came' })).not.toBeInTheDocument();
  });

  it.each([
    ['a member', {}],
    ['a signed-out visitor', { guest: true }],
    ['a host who is not an editor', { role: 'host' }],
  ])('draws the same page for %s with an unpublished recording as with none', (_who, viewer) => {
    const strip = (html: string) => html.replace(/ (id|aria-controls|aria-labelledby)="[^"]*"/g, '');
    const none = render(<EndedCallPage lobby={lobby({ ...viewer, recording: null })} past={past} />);
    const without = strip(none.container.innerHTML);
    cleanup();
    for (const status of ['ready', 'processing', 'failed', 'off'] as const) {
      const { container } = render(
        <EndedCallPage lobby={lobby({ ...viewer, recording: { ...READY, status } })} past={past} />
      );
      expect(strip(container.innerHTML)).toBe(without);
      cleanup();
    }
  });

  it('gives an editor the publish row and player, and anyone a published player alone', () => {
    const { rerender } = render(<EndedCallPage lobby={lobby({ editor: true, recording: READY })} past={past} />);
    expect(screen.getByRole('button', { name: 'Publish' })).toBeInTheDocument();
    expect(screen.getByTestId('player')).toBeInTheDocument();
    rerender(<EndedCallPage lobby={lobby({ guest: true, recording: { ...READY, published: true } })} past={past} />);
    expect(screen.getByTestId('player')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /publish/i })).not.toBeInTheDocument();
  });

  it('gives a host the ban list and log', () => {
    render(<EndedCallPage lobby={lobby({ role: 'host' })} past={past} />);
    expect(screen.getByText('host lists')).toBeInTheDocument();
  });

  it('has no Chat tab until a chat is mounted, then hands it the call, space and room', () => {
    const { rerender } = render(<EndedCallPage lobby={lobby()} past={past} />);
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    const chat = vi.fn(() => <div>the chat</div>);
    rerender(<EndedCallPage lobby={lobby()} past={past} chat={chat} />);
    expect(chat).toHaveBeenCalledWith({ callId: 'call1', spaceId: 'space1', roomId: 'room1' });
    expect(screen.queryByText('the chat')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: COPY.chat }));
    expect(screen.getByText('the chat')).toBeInTheDocument();
    expect(screen.queryByText('Intros')).not.toBeInTheDocument();
  });

  it('has no Chat tab for a call without a room', () => {
    const view = lobby();
    view.call!.chat_room_id = null;
    const chat = vi.fn(() => <div>the chat</div>);
    render(<EndedCallPage lobby={view} past={past} chat={chat} />);
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(chat).not.toHaveBeenCalled();
  });

  it('shows the thread’s message count from the mounted chat’s reads, only with a chat and a room', () => {
    const stats = () => within(screen.getByTestId('ended-call-stats'));
    const chat = () => <div>the chat</div>;
    replies.count = 0;
    const { rerender } = render(<EndedCallPage lobby={lobby()} past={past} />);
    expect(replies.read).toHaveBeenLastCalledWith(null, 'call1');
    expect(stats().queryByText('Messages in thread')).not.toBeInTheDocument();
    rerender(<EndedCallPage lobby={lobby()} past={past} chat={chat} />);
    expect(replies.read).toHaveBeenLastCalledWith('room1', 'call1');
    expect(stats().getByText('Messages in thread').nextSibling).toHaveTextContent('0');
    replies.count = 12;
    const view = lobby();
    view.call!.chat_room_id = null;
    rerender(<EndedCallPage lobby={view} past={past} chat={chat} />);
    expect(stats().queryByText('Messages in thread')).not.toBeInTheDocument();
  });
});
