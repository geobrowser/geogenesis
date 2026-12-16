import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { spaceCallKeys } from '~/core/space-calls/query-keys';
import type { SpaceChatCall } from '~/core/space-chat/api';

import { CALL_CARD_COPY, CALL_LIST_RECHECK_JITTER_MS, CallMessageCard } from './call-message-card';
import { SPACE_CHAT_VIEW_COPY } from './space-chat-view';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  guestView: vi.fn(),
  memberView: vi.fn(),
  authenticated: false,
  past: { data: undefined as unknown, isPending: false },
}));
vi.mock('~/core/debates/debate-gateway', () => ({ useDebateGatewayScope: () => undefined }));
vi.mock('~/core/debates/api', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/debates/api')>()),
  getDebateLobbyGuestView: mocks.guestView,
  getDebateLobby: mocks.memberView,
}));
vi.mock('~/core/debates/hooks', () => ({
  debateQueryKeys: { lobby: (accountKey: string | null, id: string) => ['lobby', accountKey, id] },
  debateQueryNetworkOptions: { retry: false, refetchOnReconnect: false, refetchOnWindowFocus: false },
  useGeoChatAuth: () => ({
    ready: true,
    authenticated: mocks.authenticated,
    accountKey: mocks.authenticated ? 'acct' : null,
    getPrivyIdentityToken: vi.fn(),
  }),
}));
vi.mock('~/core/space-calls/api', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/space-calls/api')>()),
  listSpaceCalls: mocks.list,
}));
vi.mock('~/core/debates/lobbies/lobby-guest-hooks', () => ({
  guestViewQueryKey: (id: string) => ['guest-view', id],
}));
vi.mock('~/core/space-calls/series/past-calls', () => ({ useSpacePastCalls: () => mocks.past }));

const call: SpaceChatCall = { call_id: 'c1', name: 'Weekly', status: 'live', starts_at: '', ended_at: null };
const row = (status = 'live') => ({
  call_id: 'c1',
  status,
  headcount: 3,
  avatars: [],
  hosts: [],
  started_by: null,
  starts_at: '',
  name: 'Weekly',
});
const listOf = (...calls: unknown[]) => ({ space_id: 's', supported: true, viewer_can_start: null, calls });

let client: QueryClient;
const card = (shown = call) => (
  <QueryClientProvider client={client}>
    <CallMessageCard spaceId="s" call={shown} threadLine={null} />
  </QueryClientProvider>
);
/** The list as read before the card showed, fresh enough not to be read again by itself. */
const cached = (...calls: unknown[]) => client.setQueryData(spaceCallKeys.viewerList('s', null), listOf(...calls));
const recheck = () => act(() => vi.advanceTimersByTimeAsync(CALL_LIST_RECHECK_JITTER_MS + 1));
const join = () => screen.queryByRole('link', { name: CALL_CARD_COPY.join });

beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  mocks.list.mockReset();
  mocks.guestView.mockReset();
  mocks.memberView.mockReset();
  mocks.authenticated = false;
  mocks.past = { data: undefined, isPending: false };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('CallMessageCard live state (GEO-3885)', () => {
  it.each([
    ['without the call', []],
    ['with it still scheduled', [row('scheduled')]],
  ])('stays live over a list cached before the call opened, %s, and reads it again', async (_name, before) => {
    cached(...before);
    mocks.list.mockResolvedValue(listOf(row()));
    render(card());
    expect(join()).toBeInTheDocument();
    await recheck();
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(join()).toBeInTheDocument();
    expect(screen.getByText(CALL_CARD_COPY.here(3))).toBeInTheDocument();
  });

  it('ends once a list read after the message lacks the call', async () => {
    cached();
    mocks.list.mockResolvedValue(listOf());
    render(card());
    await recheck();
    expect(join()).not.toBeInTheDocument();
    await recheck();
    expect(mocks.list).toHaveBeenCalledTimes(1);
  });

  it('reads once though the list differs each time', async () => {
    cached();
    let reads = 0;
    mocks.list.mockImplementation(async () => listOf({ ...row(), call_id: 'other', headcount: (reads += 1) }));
    render(card());
    for (let round = 0; round < 4; round += 1) await recheck();
    expect(reads).toBe(1);
    expect(join()).not.toBeInTheDocument();
  });

  it('ends a call that ended while the tab was open', async () => {
    cached(row());
    mocks.list.mockResolvedValue(listOf());
    render(card());
    await recheck();
    expect(join()).toBeInTheDocument();
    expect(mocks.list).not.toHaveBeenCalled();
    act(() => void cached());
    await recheck();
    expect(join()).not.toBeInTheDocument();
  });

  it('stays live when the list cannot be read again', async () => {
    cached();
    mocks.list.mockRejectedValue(new Error('down'));
    render(card());
    await recheck();
    expect(join()).toBeInTheDocument();
  });

  it('ignores an answer already on its way when the message arrived', async () => {
    let answerOld = (_: unknown) => {};
    mocks.list.mockImplementationOnce(() => new Promise(resolve => (answerOld = resolve)));
    mocks.list.mockResolvedValue(listOf(row()));
    render(card());
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(async () => answerOld(listOf()));
    expect(join()).toBeInTheDocument();
    await recheck();
    expect(join()).toBeInTheDocument();
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it('takes an ended or cancelled message over a list that still has the call', () => {
    cached(row());
    const { rerender } = render(card({ ...call, status: 'ended' }));
    expect(join()).not.toBeInTheDocument();
    rerender(card({ ...call, status: 'cancelled' }));
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});

const person = (n: number) => ({
  user_id: `u${n}`,
  profile_space_id: `${n}`.padStart(32, '0'),
  display_name: `Person ${n}`,
  avatar_cid: null,
});
const pastCall = (fields: object) => ({
  call_id: 'c1',
  started_by: null,
  duration_seconds: null,
  recording: null,
  ...fields,
});
const PUBLISHED = { duration_seconds: 60, thumbnail_url: null, thumbnail_expires_at: null };
const pastList = (...calls: object[]) => ({ pages: [{ calls, next_cursor: null }] });
const guestLobby = (call: object, hosts: object[] = []) => ({ lobby: { hosts, call } });
const ended = { ...call, status: 'ended' as const };
const host = () => screen.queryByTestId('space-chat-call-host');

describe('CallMessageCard host', () => {
  it('names a live call’s starter, else its first host, with the Host tag', () => {
    cached({ ...row(), started_by: person(1), hosts: [person(2)] });
    const { rerender } = render(card());
    expect(host()).toHaveTextContent(`Person 1${SPACE_CHAT_VIEW_COPY.host}`);
    act(() => void cached({ ...row(), started_by: null, hosts: [person(2)] }));
    rerender(card());
    expect(host()).toHaveTextContent('Person 2');
  });

  it('names an ended call’s starter from the past calls, reading nothing more signed out', async () => {
    mocks.past = { data: pastList(pastCall({ started_by: person(3) })), isPending: false };
    render(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(host()).toHaveTextContent('Person 3');
    expect(mocks.guestView).not.toHaveBeenCalled();
  });

  it('reads a scheduled call’s host from the call, once', async () => {
    mocks.past = { data: pastList(pastCall({})), isPending: false };
    mocks.guestView.mockResolvedValue(guestLobby({ started_by: null }, [person(4)]));
    const { unmount } = render(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(host()).toHaveTextContent('Person 4');
    unmount();
    render(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(host()).toHaveTextContent('Person 4');
    expect(mocks.guestView).toHaveBeenCalledTimes(1);
  });

  it('reads nothing while the past calls load, or once the call page has the view', async () => {
    mocks.past = { data: undefined, isPending: true };
    const { rerender } = render(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.guestView).not.toHaveBeenCalled();
    client.setQueryData(['guest-view', 'c1'], guestLobby({ status: 'ended', started_by: person(5) }));
    mocks.past = { data: pastList(), isPending: false };
    rerender(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(host()).toHaveTextContent('Person 5');
    expect(mocks.guestView).not.toHaveBeenCalled();
  });

  it('reads the ended call over a view cached before it ended', async () => {
    mocks.past = { data: pastList(pastCall({})), isPending: false };
    client.setQueryData(['guest-view', 'c1'], guestLobby({ status: 'scheduled', started_by: null }, [person(6)]));
    mocks.guestView.mockResolvedValue(guestLobby({ status: 'ended', started_by: person(7) }));
    render(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(host()).toHaveTextContent('Person 7');
    expect(mocks.guestView).toHaveBeenCalledTimes(1);
  });

  it('reads nothing for a card far off screen', async () => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );
    try {
      mocks.past = { data: pastList(), isPending: false };
      render(card(ended));
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(mocks.guestView).not.toHaveBeenCalled();
      expect(host()).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('names no one on a scheduled or cancelled call', () => {
    cached({ ...row('scheduled'), started_by: person(1), hosts: [person(1)] });
    const { rerender } = render(card({ ...call, status: 'scheduled' }));
    expect(host()).not.toBeInTheDocument();
    rerender(card({ ...call, status: 'cancelled' }));
    expect(host()).not.toBeInTheDocument();
    expect(mocks.guestView).not.toHaveBeenCalled();
  });
});

describe('CallMessageCard people (GEO-3885)', () => {
  const people = () => screen.queryByTestId('space-chat-call-people');

  it('shows who came to an ended call from its view, read once, first five, signed in', async () => {
    mocks.authenticated = true;
    mocks.past = { data: pastList(pastCall({ started_by: person(1) })), isPending: false };
    const attendees = [1, 2, 3, 4, 5, 6].map(n => ({ ...person(n), role: 'listener' }));
    mocks.memberView.mockResolvedValue({ hosts: [], call: { status: 'ended', past: { attendees } } });
    const { unmount } = render(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(people()!.querySelectorAll('li')).toHaveLength(5);
    unmount();
    render(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.memberView).toHaveBeenCalledTimes(1);
  });

  it('shows who came signed out once the recording is published', async () => {
    mocks.past = { data: pastList(pastCall({ started_by: person(1), recording: PUBLISHED })), isPending: false };
    const attendees = [1, 2, 3].map(n => ({ ...person(n), role: 'listener' }));
    mocks.guestView.mockResolvedValue(guestLobby({ status: 'ended', started_by: person(1), past: { attendees } }));
    render(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(people()!.querySelectorAll('li')).toHaveLength(3);
  });

  it('reads nothing signed out for an unpublished call whose past row names the host', async () => {
    mocks.past = { data: pastList(pastCall({ started_by: person(1) })), isPending: false };
    render(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.guestView).not.toHaveBeenCalled();
    expect(people()).toBeNull();
  });

  it('shows who came signed out from the view read for the host, once the recording is published', async () => {
    mocks.past = { data: pastList(pastCall({})), isPending: false };
    const attendees = [1, 2].map(n => ({ ...person(n), role: 'listener' }));
    mocks.guestView.mockResolvedValue(guestLobby({ status: 'ended', started_by: person(1), past: { attendees } }));
    render(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(people()!.querySelectorAll('li')).toHaveLength(2);
  });

  it('shows no one while nobody is named', async () => {
    mocks.past = { data: pastList(pastCall({})), isPending: false };
    mocks.guestView.mockResolvedValue(guestLobby({ status: 'ended', started_by: person(1), past: { attendees: [] } }));
    render(card(ended));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(people()).toBeNull();
  });

  it('shows who is in a live call from its row', () => {
    cached({ ...row(), avatars: [person(1), person(2)] });
    render(card());
    expect(people()).toBeInTheDocument();
  });
});

describe('CallMessageCard length', () => {
  it('gives an ended call’s length from the past calls', () => {
    mocks.past = { data: pastList(pastCall({ started_by: person(1), duration_seconds: 52 * 60 })), isPending: false };
    render(card({ ...ended, starts_at: '2026-11-11T16:00:00Z' }));
    expect(screen.getByTestId('space-chat-call-card')).toHaveTextContent(/ended · \w{3}, Nov 11 · 52m/);
  });

  it('prefers the published recording’s length, as the ended page does', () => {
    mocks.past = {
      data: pastList(
        pastCall({ started_by: person(1), duration_seconds: 52 * 60, recording: { duration_seconds: 45 * 60 } })
      ),
      isPending: false,
    };
    render(card(ended));
    expect(screen.getByTestId('space-chat-call-card')).toHaveTextContent(/ended · .*45m/);
    expect(screen.getByTestId('space-chat-call-card')).not.toHaveTextContent('52m');
  });

  it('leaves it out while unknown', () => {
    mocks.past = { data: pastList(pastCall({ started_by: person(1) })), isPending: false };
    render(card(ended));
    expect(screen.getByTestId('space-chat-call-card')).toHaveTextContent(`Weekly · ${CALL_CARD_COPY.ended}`);
    expect(screen.getByTestId('space-chat-call-card')).not.toHaveTextContent(/·\s*\d+m/);
  });
});

describe('CallMessageCard title', () => {
  const series = { series_id: 'ser1', name: 'Community call' };
  const listWithSeries = (oneOff: boolean) => ({
    ...listOf(),
    series: [{ series_id: 'ser1', name: 'Community call', schedule: '', one_off: oneOff, description: null }],
  });
  const dated = { ...ended, starts_at: '2026-12-02T16:00:00Z' };

  it('titles a recurring series’ call by its date under the series, as the Calls tab does', () => {
    client.setQueryData(spaceCallKeys.viewerList('s', null), listWithSeries(false));
    mocks.past = { data: pastList(pastCall({ started_by: person(1), series })), isPending: false };
    render(card(dated));
    const text = screen.getByTestId('space-chat-call-card').textContent!;
    expect(text).toMatch(/^Community call · \w+day, Dec 2 · ended(?! ·)/);
  });

  it('keeps the name of a one-off series’ call, with its series beside it', () => {
    client.setQueryData(spaceCallKeys.viewerList('s', null), listWithSeries(true));
    mocks.past = { data: pastList(pastCall({ started_by: person(1), series })), isPending: false };
    render(card(dated));
    expect(screen.getByTestId('space-chat-call-card')).toHaveTextContent(
      /^Community call · Weekly · ended · \w{3}, Dec 2/
    );
  });
});
