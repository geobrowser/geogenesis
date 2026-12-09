import { useQueryClient } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DebateLobbyCallDetails } from '~/core/debates/api';
import { debateQueryKeys } from '~/core/debates/hooks';
import type { LobbyPageView } from '~/core/debates/lobbies/lobby-view';
import { callLongDateLabel } from '~/core/space-calls/series/format';

const mocks = vi.hoisted(() => ({
  remind: [] as unknown[],
  flag: true,
  editor: false,
  authenticated: false,
  scope: vi.fn(),
  copy: vi.fn(),
  past: vi.fn(),
  lobby: vi.fn(),
}));

vi.mock('~/core/debates/debate-gateway', () => ({ useDebateGatewayScope: mocks.scope }));
vi.mock('~/core/debates/hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/debates/hooks')>()),
  useGeoChatAuth: () => ({ authenticated: mocks.authenticated, accountKey: 'acct', getPrivyIdentityToken: vi.fn() }),
}));
vi.mock('@tanstack/react-query', async importOriginal => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>();
  const client = new actual.QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { ...actual, useQueryClient: () => client };
});
vi.mock('~/core/debates/api', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/debates/api')>()),
  getDebateLobby: (...args: unknown[]) => mocks.lobby(...args),
}));
vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: () => mocks.flag }));
vi.mock('~/core/hooks/use-access-control', () => ({ useAccessControl: () => ({ isEditor: mocks.editor }) }));
vi.mock('~/core/space-calls/series/hooks', () => ({ useSaveCallAgenda: () => ({ mutateAsync: vi.fn() }) }));
vi.mock('~/core/debates/lobbies/lobby-header', () => ({ useCopyLink: () => ({ copied: false, copy: mocks.copy }) }));
vi.mock('~/core/space-calls/series/past-calls', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/space-calls/series/past-calls')>()),
  useSpacePastCalls: (...args: unknown[]) => mocks.past(...args),
}));
vi.mock('~/core/space-calls/recording/past-call-card', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/space-calls/recording/past-call-card')>()),
  PastCallCard: ({ call }: { call: { name: string } }) => <div data-testid="past-call-card">{call.name}</div>,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('~/partials/space-chat/space-chat-panel', () => ({
  SpaceChatPanel: ({ roomId }: { roomId: string | null }) => <div data-testid="space-chat-panel" data-room={roomId} />,
}));
vi.mock('./delete-call-dialog', () => ({
  CallManageMenu: ({ call }: { call: unknown }) => <div data-testid="manage">{JSON.stringify(call)}</div>,
  DeleteCallDialog: () => null,
}));
vi.mock('./call-remind', () => ({
  CallRemind: (props: unknown) => {
    mocks.remind.push(props);
    return <button type="button">Remind me</button>;
  },
}));

const { CallPreOpen } = await import('./call-pre-open');
const { RoomCapabilitiesProvider } = await import('~/core/debates/lobbies/room-capabilities');

beforeEach(() => mocks.past.mockReturnValue({}));

afterEach(() => {
  cleanup();
  mocks.remind = [];
  mocks.flag = true;
  mocks.editor = false;
  mocks.authenticated = false;
  mocks.scope.mockReset();
  mocks.copy.mockReset();
  mocks.past.mockReset();
});

const pastCall = (call_id: string, series_id: string | null, recorded = false) => ({
  call_id,
  space_id: 'space1',
  space_name: 'Crypto',
  name: `Call ${call_id}`,
  starts_at: '2026-10-28T16:00:00Z',
  ended_at: '2026-10-28T17:00:00Z',
  duration_seconds: 3600,
  started_by: null,
  series: series_id ? { series_id, name: 'Crypto Community Call' } : null,
  recording: recorded ? { duration_seconds: 3500, thumbnail_url: null, thumbnail_expires_at: null } : null,
});
const pastPages = (...calls: ReturnType<typeof pastCall>[]) => ({ data: { pages: [{ calls, next_cursor: null }] } });

const series = {
  series_id: 'series1',
  name: 'Crypto Community Call',
  description: 'Open discussion',
  schedule: 'DTSTART:20261104T160000Z',
  one_off: false,
};

function lobby(call: Partial<DebateLobbyCallDetails>, reminded = false): LobbyPageView {
  return {
    lobby_id: 'call1',
    name: 'Crypto Community Call',
    purpose: 'call',
    access: { status: 'not_yet_open', opens_at: '2026-11-04T15:50:00Z' },
    starts_at: '2026-11-04T16:00:00Z',
    opens_at: '2026-11-04T15:50:00Z',
    scheduled: true,
    viewer: { reminded },
    call: { space_id: 'space1', space_name: 'Crypto', started_by: null, status: 'scheduled', ...call },
  } as unknown as LobbyPageView;
}

describe('CallPreOpen', () => {
  it('copies the call’s link', () => {
    mocks.past.mockReturnValue({});
    render(<CallPreOpen lobby={lobby({ series, agenda: null })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(mocks.copy).toHaveBeenCalledOnce();
  });

  it('links a weekly series’ name to its page, and a one-off’s to nothing', () => {
    mocks.past.mockReturnValue({});
    const { rerender } = render(<CallPreOpen lobby={lobby({ series, agenda: null })} />);
    expect(screen.getByRole('link', { name: series.name })).toHaveAttribute(
      'href',
      `/space/space1/calls/series/${series.series_id}`
    );
    rerender(<CallPreOpen lobby={lobby({ series: { ...series, one_off: true }, agenda: null })} />);
    expect(screen.queryByRole('link', { name: series.name })).not.toBeInTheDocument();
  });

  it('shows a weekly series’ last call as a tile, its still once published', () => {
    mocks.past.mockReturnValue(
      pastPages(pastCall('other', 'elsewhere'), pastCall('prev', 'SERIES1'), pastCall('older', 'series1'))
    );
    const { rerender } = render(<CallPreOpen lobby={lobby({ series, agenda: null })} />);
    expect(mocks.past).toHaveBeenLastCalledWith('space1', true);
    const section = screen.getByRole('region', { name: 'Last time' });
    expect(section).toHaveTextContent('Call prev');
    expect(section).not.toHaveTextContent('Call older');
    expect(within(section).getByTestId('past-call-placeholder')).toBeInTheDocument();

    mocks.past.mockReturnValue(pastPages(pastCall('prev', 'series1', true)));
    rerender(<CallPreOpen lobby={lobby({ series, agenda: null })} />);
    expect(within(screen.getByRole('region', { name: 'Last time' })).getByRole('link')).toHaveTextContent('Call prev');
  });

  it('lets a host copy the agenda of the series’ last call', async () => {
    mocks.past.mockReturnValue(pastPages(pastCall('prev', 'series1')));
    mocks.lobby.mockResolvedValue({ call: { agenda: { body: 'Last week' } } });
    render(
      <CallPreOpen
        lobby={lobby({
          series,
          agenda: null,
          viewer: { can_edit_agenda: true, reminded: false, series_reminded: false },
        })}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit agenda' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy from last call' }));
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('Last week'));
    // Read as the lobby page reads it: cancellable, and into the same cache entry.
    expect(mocks.lobby.mock.calls[0]?.[0]).toBe('prev');
    expect(mocks.lobby.mock.calls[0]?.[3]).toBeInstanceOf(AbortSignal);
    expect(useQueryClient().getQueryData(debateQueryKeys.lobby('acct', 'prev'))).toEqual({
      call: { agenda: { body: 'Last week' } },
    });
  });

  it('reads no past calls for a one-off, and shows no Last time without one of its series', () => {
    mocks.past.mockReturnValue(pastPages(pastCall('other', 'elsewhere')));
    const { rerender } = render(<CallPreOpen lobby={lobby({ series, agenda: null })} />);
    expect(screen.queryByRole('region', { name: 'Last time' })).not.toBeInTheDocument();
    rerender(<CallPreOpen lobby={lobby({ series: { ...series, one_off: true }, agenda: null })} />);
    expect(mocks.past).toHaveBeenLastCalledWith('space1', false);
  });

  it('shows the time, the series default agenda read-only, and both reminders', () => {
    render(
      <CallPreOpen
        lobby={lobby({
          ends_at: '2026-11-04T17:00:00Z',
          series,
          agenda: null,
          viewer: { can_edit_agenda: false, reminded: false, series_reminded: true },
        })}
      />
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(callLongDateLabel('2026-11-04T16:00:00Z')!);
    expect(screen.getByText('Crypto Community Call')).toBeInTheDocument();
    expect(screen.getByTestId('pre-call-when').querySelector('time')).toHaveAttribute(
      'dateTime',
      '2026-11-04T16:00:00Z'
    );
    expect(screen.getByText('Open discussion')).toBeInTheDocument();
    expect(screen.getByText('From the series description.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /agenda/i })).not.toBeInTheDocument();
    expect(mocks.remind[0]).toMatchObject({
      spaceId: 'space1',
      callId: 'call1',
      seriesId: 'series1',
      call: false,
      series: true,
    });
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('link', { name: 'Crypto' })).toHaveAttribute('href', '/space/space1');
    expect(within(crumbs).getByRole('link', { name: 'Calls' })).toHaveAttribute('href', '/space/space1/calls');
    // The room's open time from the call's own times, not a fixed lead.
    expect(screen.getByTestId('pre-call-when')).toHaveTextContent(/The room opens 10 min before · /);
  });

  it('shows #general beside the page in a call with space chat, and says where the chat goes', () => {
    render(
      <RoomCapabilitiesProvider purpose={{ purpose: 'call', spaceId: 'space1', exitHref: '/space/space1/calls' }}>
        <CallPreOpen lobby={lobby({ series, agenda: null, chat_room_id: 'room1' })} />
      </RoomCapabilitiesProvider>
    );
    expect(within(screen.getByTestId('pre-call-chat')).getByTestId('space-chat-panel')).toHaveAttribute(
      'data-room',
      'room1'
    );
    expect(within(screen.getByTestId('pre-call-meta')).getByRole('link', { name: '# general' })).toHaveAttribute(
      'href',
      '/space/space1/chat'
    );
  });

  it('shows no chat outside a call room, or with space chat off', () => {
    render(<CallPreOpen lobby={lobby({ series, agenda: null, chat_room_id: 'room1' })} />);
    expect(screen.queryByTestId('pre-call-chat')).not.toBeInTheDocument();
    expect(screen.getByTestId('pre-call-meta')).not.toHaveTextContent('# general');
  });

  it('says scheduled calls are paused for a held call, and keeps Remind me', () => {
    render(<CallPreOpen lobby={lobby({ series, agenda: null, held: true })} />);
    expect(screen.getByText('Scheduled calls are paused.')).toBeInTheDocument();
    expect(screen.queryByText(/^Opens at/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remind me' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /join|start/i })).not.toBeInTheDocument();
  });

  it('listens to its space’s schedule events signed in only', () => {
    const { rerender } = render(<CallPreOpen lobby={lobby({ series, agenda: null })} />);
    expect(mocks.scope).toHaveBeenLastCalledWith({ scope: 'space', space_id: 'space1' }, false);
    mocks.authenticated = true;
    rerender(<CallPreOpen lobby={lobby({ series, agenda: null })} />);
    expect(mocks.scope).toHaveBeenLastCalledWith({ scope: 'space', space_id: 'space1' }, true);
  });

  it('lets a host edit a written agenda', () => {
    render(
      <CallPreOpen
        lobby={lobby({
          series,
          agenda: { body: 'Intros', updated_at: '2026-10-27T09:12:44Z', updated_by: null },
          viewer: { can_edit_agenda: true, reminded: true, series_reminded: false },
        })}
      />
    );
    expect(screen.getByText('Intros')).toBeInTheDocument();
    expect(screen.queryByText('From the series description.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit agenda' })).toBeInTheDocument();
  });

  it('reads a signed-out guest view, and gives a one-off no series reminder', () => {
    render(<CallPreOpen lobby={lobby({ series: { ...series, one_off: true }, agenda: null, viewer: null })} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Crypto Community Call');
    expect(mocks.remind[0]).toMatchObject({ seriesId: null, call: false, series: false });
  });

  it('links editors to the schedule form, one-offs included', () => {
    const edit = () => screen.queryByRole('link', { name: 'Edit' });
    const { rerender } = render(<CallPreOpen lobby={lobby({ series, agenda: null })} />);
    expect(edit()).not.toBeInTheDocument();

    mocks.editor = true;
    rerender(<CallPreOpen lobby={lobby({ series: { ...series, one_off: true }, agenda: null })} />);
    expect(edit()).toHaveAttribute('href', '/space/space1/community/series1/edit');

    mocks.flag = false;
    rerender(<CallPreOpen lobby={lobby({ series, agenda: null })} />);
    expect(edit()).not.toBeInTheDocument();
  });

  it('gives editors only, and only with the flag on, the delete menu', () => {
    const { rerender } = render(<CallPreOpen lobby={lobby({ series, agenda: null })} />);
    expect(screen.queryByTestId('manage')).not.toBeInTheDocument();
    mocks.editor = true;
    rerender(<CallPreOpen lobby={lobby({ series: { ...series, one_off: true }, agenda: null })} />);
    expect(JSON.parse(screen.getByTestId('manage').textContent!)).toMatchObject({
      spaceId: 'space1',
      callId: 'call1',
      seriesId: 'series1',
      oneOff: true,
    });
    mocks.flag = false;
    rerender(<CallPreOpen lobby={lobby({ series, agenda: null })} />);
    expect(screen.queryByTestId('manage')).not.toBeInTheDocument();
  });
});
