import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SpaceCallsResponse } from '~/core/space-calls/api';
import { callLongDateLabel } from '~/core/space-calls/series/format';

const mocks = vi.hoisted(() => ({
  flag: true,
  calls: undefined as SpaceCallsResponse | undefined,
  isError: false,
  search: '',
}));

vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: () => mocks.flag }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mocks.search) }));
vi.mock('~/core/space-calls/hooks', () => ({
  useSpaceCalls: () => ({ data: mocks.calls, isError: mocks.isError }),
}));
vi.mock('~/core/debates/lobbies/lobby-people', () => ({ LobbyAvatarStack: () => null }));
vi.mock('./past-calls-section', () => ({ PastCallsSection: () => <section aria-label="Past" /> }));
vi.mock('./geo-publisher-notice', () => ({
  GeoPublisherNotice: ({ viewerIsEditor }: { viewerIsEditor: boolean }) => (
    <div data-testid="geo-publisher-notice" data-editor={String(viewerIsEditor)} />
  ),
}));
vi.mock('./delete-call-dialog', () => ({
  CallManageMenu: ({ call, onPick }: { call: { oneOff: boolean }; onPick: (target: object) => void }) => (
    <button type="button" data-one-off={String(call.oneOff)} onClick={() => onPick({ call, what: 'call' })}>
      Manage
    </button>
  ),
  DeleteCallDialog: () => <div role="dialog" />,
}));
vi.mock('./calls-month', () => ({
  SpaceCallsMonth: ({ listed }: { listed: { callId: string }[] }) => (
    <div data-testid="calls-month">{listed.map(call => call.callId).join(',')}</div>
  ),
}));
vi.mock('./call-remind', () => ({ CallRemind: () => <button type="button">Remind me</button> }));

const { SpaceCallsTab } = await import('./space-calls-tab');

afterEach(() => {
  cleanup();
  mocks.flag = true;
  mocks.calls = undefined;
  mocks.isError = false;
  mocks.search = '';
});

const live = {
  call_id: 'call1',
  name: 'Weekly call',
  starts_at: '2026-10-23T15:00:02Z',
  started_by: null,
  hosts: [],
  headcount: 2,
  avatars: [],
  as_of: '2026-10-23T15:04:11Z',
};

describe('SpaceCallsTab', () => {
  it('says calls are off with the flag off', () => {
    mocks.flag = false;
    render(<SpaceCallsTab spaceId="space1" />);
    expect(screen.getByText('Calls are not available yet.')).toBeInTheDocument();
  });

  it('lists the live call with Join call', () => {
    mocks.calls = { space_id: 'space1', supported: true, viewer_can_start: null, calls: [live] };
    render(<SpaceCallsTab spaceId="space1" />);
    expect(screen.getByRole('link', { name: 'Join call' })).toHaveAttribute('href', '/space/space1/calls/call1');
    expect(screen.getByRole('heading', { name: 'Live and upcoming' })).toBeInTheDocument();
    expect(screen.queryByText('No calls scheduled.')).not.toBeInTheDocument();
    expect(screen.queryByText('New call')).not.toBeInTheDocument();
  });

  it('lists scheduled calls with Remind me, then Past', () => {
    mocks.calls = {
      space_id: 'space1',
      supported: true,
      viewer_can_start: null,
      calls: [{ ...live, call_id: 'next', status: 'scheduled', name: 'Next call', as_of: null }],
      viewer: null,
    };
    render(<SpaceCallsTab spaceId="space1" />);
    expect(screen.getByRole('link', { name: /:\s?Next call$/ })).toHaveAttribute('href', '/space/space1/calls/next');
    expect(screen.getByRole('button', { name: 'Remind me' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Upcoming' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Past' })).toBeInTheDocument();
  });

  it('shows live calls first as cards, then upcoming ones with a day badge and their cadence', () => {
    const rule = 'DTSTART:20261104T170000Z\nRRULE:FREQ=WEEKLY';
    const weekly = { series_id: 'w', name: 'Weekly call', description: null, schedule: rule, one_off: false };
    const once = { series_id: 'o', name: 'Town hall', description: null, schedule: '', one_off: true };
    const at = '2026-11-04T17:00:00Z';
    mocks.calls = {
      space_id: 'space1',
      supported: true,
      viewer_can_start: null,
      calls: [
        {
          ...live,
          call_id: 'w2',
          name: 'Week 12',
          status: 'scheduled',
          starts_at: at,
          series: { series_id: 'w', name: 'Weekly call' },
        },
        {
          ...live,
          call_id: 'o1',
          name: 'AMA',
          status: 'scheduled',
          starts_at: at,
          series: { series_id: 'o', name: 'Town hall' },
        },
        { ...live, series: { series_id: 'w', name: 'Weekly call' } },
      ],
      series: [weekly, once],
      viewer: null,
    };
    render(<SpaceCallsTab spaceId="space1" />);
    const cards = within(screen.getByTestId('calls-tab-upcoming')).getAllByRole('listitem');
    expect(cards.map(card => card.dataset.testid)).toEqual([
      'calls-tab-live-row',
      'calls-tab-upcoming-row',
      'calls-tab-upcoming-row',
    ]);
    expect(within(cards[0]).getByText('Live · 2 here')).toBeInTheDocument();
    expect(within(cards[0]).queryByTestId('call-date-badge')).not.toBeInTheDocument();
    // A series' card is its name, the badge saying which call.
    expect(
      within(cards[1]).getByRole('link', { name: new RegExp(`^${callLongDateLabel(at)}:\\s?Weekly call$`) })
    ).toBeInTheDocument();
    expect(within(cards[1]).getByText('Weekly')).toBeInTheDocument();
    // Its weekday and start, in the viewer's zone.
    expect(within(cards[1]).getByTestId('call-card-when')).toHaveTextContent(
      new RegExp(`^${new Date(at).toLocaleDateString('en-US', { weekday: 'long' })} · \\d{1,2}:\\d{2} [AP]M \\S+$`)
    );
    expect(within(cards[1]).getByTestId('call-date-badge')).toHaveTextContent(
      new Date(at).toLocaleDateString('en-US', { day: 'numeric' })
    );
    expect(
      within(cards[2]).getByRole('link', { name: new RegExp(`^${callLongDateLabel(at)}:\\s?AMA$`) })
    ).toBeInTheDocument();
    expect(within(cards[2]).getByText('One-off')).toBeInTheDocument();
    // A recurring series' page, from its card's cadence and beside the toggle; a one-off has none.
    expect(within(cards[1]).getByRole('link', { name: 'Weekly' })).toHaveAttribute(
      'href',
      '/space/space1/calls/series/w'
    );
    expect(screen.getByRole('link', { name: 'Weekly call series' })).toHaveAttribute(
      'href',
      '/space/space1/calls/series/w'
    );
    expect(screen.queryByRole('link', { name: 'Town hall series' })).not.toBeInTheDocument();
    expect(within(cards[2]).queryByRole('link', { name: 'One-off' })).not.toBeInTheDocument();
  });

  it('shows one row of cards, live first, until Show all', () => {
    const scheduled = (n: number) => ({
      ...live,
      call_id: `s${n}`,
      name: `Call ${n}`,
      status: 'scheduled' as const,
      starts_at: `2026-11-0${n}T17:00:00Z`,
      as_of: null,
    });
    mocks.calls = {
      space_id: 'space1',
      supported: true,
      viewer_can_start: null,
      calls: [live, scheduled(1), scheduled(2), scheduled(3), scheduled(4), scheduled(5)],
      viewer: null,
    };
    render(<SpaceCallsTab spaceId="space1" />);
    const section = screen.getByTestId('calls-tab-upcoming');
    expect(within(section).getAllByRole('listitem')).toHaveLength(4);
    expect(within(section).getAllByRole('listitem')[0]).toHaveAttribute('data-testid', 'calls-tab-live-row');
    fireEvent.click(within(section).getByRole('button', { name: 'Show all 6' }));
    expect(within(section).getAllByRole('listitem')).toHaveLength(6);
    expect(within(section).queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();
  });

  it('switches to a month of the live and upcoming calls, and back to the list', () => {
    mocks.calls = {
      space_id: 'space1',
      supported: true,
      viewer_can_start: null,
      calls: [live, { ...live, call_id: 'next', status: 'scheduled', name: 'Next call', as_of: null }],
      viewer: null,
    };
    render(<SpaceCallsTab spaceId="space1" />);
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Calendar' }));
    expect(screen.getByTestId('calls-month')).toHaveTextContent('call1,next');
    expect(screen.queryByRole('region', { name: 'Past' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(screen.queryByTestId('calls-month')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Past' })).toBeInTheDocument();
  });

  it('offers an editor scheduling', () => {
    mocks.calls = { space_id: 'space1', supported: true, viewer_can_start: true, calls: [] };
    render(<SpaceCallsTab spaceId="space1" />);
    expect(screen.getByRole('link', { name: 'New call' })).toHaveAttribute('href', '/space/space1/community/new');
    expect(screen.getByText('No calls scheduled.')).toBeInTheDocument();
    expect(screen.getByTestId('geo-publisher-notice')).toHaveAttribute('data-editor', 'true');
  });

  it('tells the Geo publisher notice a non-editor is not one', () => {
    mocks.calls = { space_id: 'space1', supported: true, viewer_can_start: null, calls: [] };
    render(<SpaceCallsTab spaceId="space1" />);
    expect(screen.getByTestId('geo-publisher-notice')).toHaveAttribute('data-editor', 'false');
  });

  it('says a proposal is waiting on governance rather than scheduled', () => {
    mocks.search = 'scheduled=series1&outcome=pending';
    mocks.calls = { space_id: 'space1', supported: true, viewer_can_start: true, calls: [] };
    render(<SpaceCallsTab spaceId="space1" />);
    const notice = screen.getByTestId('calls-tab-scheduled-notice');
    expect(notice).toHaveAttribute('data-outcome', 'pending');
    expect(notice).toHaveTextContent('waiting on governance');
    expect(screen.getByRole('link', { name: 'Open Governance' })).toHaveAttribute('href', '/space/space1/governance');
  });

  it('drops the governance note once geo-chat lists the passed schedule', () => {
    mocks.search = `scheduled=series1&outcome=pending&schedule=${encodeURIComponent('DTSTART:20261103T170000Z')}`;
    mocks.calls = {
      space_id: 'space1',
      supported: true,
      viewer_can_start: true,
      calls: [],
      series: [
        {
          series_id: 'series1',
          name: 'Weekly',
          description: null,
          schedule: 'DTSTART:20261103T170000Z\r\n',
          one_off: true,
        },
      ],
    };
    render(<SpaceCallsTab spaceId="space1" />);
    expect(screen.queryByTestId('calls-tab-scheduled-notice')).not.toBeInTheDocument();
  });

  it('says a space without calls has none', () => {
    mocks.calls = { space_id: 'space1', supported: false, viewer_can_start: null, calls: [] };
    render(<SpaceCallsTab spaceId="space1" />);
    expect(screen.getByText('This space does not have calls.')).toBeInTheDocument();
  });

  it('gives editors only a delete menu, on upcoming rows only, whose dialog outlives its row', () => {
    const row = {
      ...live,
      call_id: 'next',
      status: 'scheduled' as const,
      as_of: null,
      series: { series_id: 'one', name: 'Once' },
    };
    const list: SpaceCallsResponse = {
      space_id: 'space1',
      supported: true,
      viewer_can_start: null,
      calls: [live, row],
      series: [{ series_id: 'one', name: 'Once', description: null, schedule: '', one_off: true }],
    };
    mocks.calls = list;
    const { rerender } = render(<SpaceCallsTab spaceId="space1" />);
    expect(screen.queryByRole('button', { name: 'Manage' })).not.toBeInTheDocument();

    mocks.calls = { ...list, viewer_can_start: true };
    rerender(<SpaceCallsTab spaceId="space1" key="editor" />);
    const manage = screen.getByRole('button', { name: 'Manage' });
    expect(manage).toHaveAttribute('data-one-off', 'true');
    fireEvent.click(manage);
    mocks.calls = { ...list, viewer_can_start: true, calls: [] };
    rerender(<SpaceCallsTab spaceId="space1" key="editor" />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
