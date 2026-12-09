import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SpaceCallsResponse } from '~/core/space-calls/api';
import type { PastCall, PastCallsResponse } from '~/core/space-calls/recording/api';

const mocks = vi.hoisted(() => ({
  flag: true,
  editor: false,
  calls: undefined as SpaceCallsResponse | undefined,
  /** Page `n` of the space's past calls; `total` pages in all. */
  page: (n: number): PastCallsResponse => ({ calls: [], next_cursor: String(n) }),
  total: 1,
  fetches: 0,
  /** Makes each page read after the first fail. */
  failReads: false,
}));

vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: () => mocks.flag }));
vi.mock('~/core/hooks/use-access-control', () => ({ useAccessControl: () => ({ isEditor: mocks.editor }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('~/core/space-calls/hooks', () => ({ useSpaceCalls: () => ({ data: mocks.calls, isError: false }) }));
vi.mock('~/core/space-calls/series/past-calls', async importOriginal => {
  const React = await import('react');
  return {
    ...(await importOriginal<typeof import('~/core/space-calls/series/past-calls')>()),
    useSpacePastCalls: () => {
      const [pages, setPages] = React.useState(() => [mocks.page(0)]);
      const read = React.useRef(pages);
      return {
        data: { pages },
        hasNextPage: pages.length < mocks.total,
        fetchNextPage: async () => {
          mocks.fetches += 1;
          if (mocks.failReads) throw new Error('503');
          read.current = [...read.current, mocks.page(read.current.length)];
          setPages(read.current);
          return { data: { pages: read.current }, hasNextPage: read.current.length < mocks.total };
        },
      };
    },
  };
});
vi.mock('~/core/debates/lobbies/lobby-people', () => ({ LobbyAvatarStack: () => null }));
vi.mock('~/core/space-calls/call-entity-link', () => ({ CallEntityLink: () => null }));
vi.mock('./call-remind', () => ({
  CallRemind: () => <button type="button">Remind me</button>,
  SeriesRemind: ({ weekly }: { weekly: boolean }) => (
    <button type="button">{weekly ? 'Remind me every week' : 'Remind me every call'}</button>
  ),
}));
vi.mock('./delete-call-dialog', () => ({ DeleteCallDialog: () => <div role="dialog" />, CallManageMenu: () => null }));

const { CallSeriesPage, meetsWeekly } = await import('./call-series-page');

afterEach(() => {
  cleanup();
  mocks.flag = true;
  mocks.editor = false;
  mocks.calls = undefined;
  mocks.page = n => ({ calls: [], next_cursor: String(n) });
  mocks.total = 1;
  mocks.fetches = 0;
  mocks.failReads = false;
});

const SERIES = 'a'.repeat(32);
const weekly = {
  series_id: SERIES,
  name: 'Weekly call',
  description: 'Every **Wednesday**',
  schedule: 'DTSTART:20261104T170000Z\nRRULE:FREQ=WEEKLY',
  one_off: false,
};
const row = (call_id: string, series_id: string) => ({
  call_id,
  name: call_id,
  status: 'scheduled' as const,
  starts_at: '2026-12-09T17:00:00Z',
  started_by: null,
  hosts: [],
  headcount: 0,
  avatars: [],
  as_of: null,
  series: { series_id, name: 'x' },
});
const past = (call_id: string, series_id: string | null): PastCall => ({
  call_id,
  space_id: 's1',
  space_name: null,
  name: `Past ${call_id}`,
  starts_at: '2026-11-25T17:00:00Z',
  ended_at: '2026-11-25T18:00:00Z',
  duration_seconds: 3600,
  started_by: null,
  series: series_id ? { series_id, name: 'Weekly call' } : null,
  recording: null,
});

describe('meetsWeekly', () => {
  const series = (rule: string) => ({ schedule: `DTSTART:20261104T170000Z\nRRULE:${rule}`, one_off: false });
  it('holds only for one day every week', () => {
    expect(meetsWeekly(series('FREQ=WEEKLY'))).toBe(true);
    expect(meetsWeekly(series('FREQ=WEEKLY;BYDAY=WE'))).toBe(true);
    expect(meetsWeekly(series('FREQ=WEEKLY;INTERVAL=2'))).toBe(false);
    expect(meetsWeekly(series('FREQ=WEEKLY;BYDAY=SU,MO'))).toBe(false);
    expect(meetsWeekly(series('FREQ=MONTHLY'))).toBe(false);
    expect(meetsWeekly({ ...series('FREQ=WEEKLY'), one_off: true })).toBe(false);
  });
});

describe('CallSeriesPage', () => {
  it('shows the series, its upcoming calls and past calls, and no other series’', () => {
    mocks.calls = {
      space_id: 's1',
      supported: true,
      viewer_can_start: null,
      calls: [row('mine', SERIES), row('theirs', 'b'.repeat(32))],
      series: [weekly],
      viewer: null,
    };
    mocks.page = () => ({ calls: [past('p1', SERIES), past('p2', 'b'.repeat(32))], next_cursor: null });
    render(<CallSeriesPage spaceId="s1" seriesId={SERIES} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Weekly call' })).toBeInTheDocument();
    const header = document.querySelector('header')!;
    expect(within(header).getByTestId('call-series-schedule')).toHaveTextContent(
      /^Every \w+day · \d.+ · chat in # general$/
    );
    expect(within(header).getByRole('link', { name: '# general' })).toHaveAttribute('href', '/space/s1/chat');
    expect(within(header).getByText('Wednesday')).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Remind me every week' })).toBeInTheDocument();
    const upcoming = screen.getByTestId('call-series-upcoming');
    expect(within(upcoming).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Upcoming' })).toBe(upcoming);
    // Each upcoming row has its own Remind me.
    expect(within(upcoming).getByRole('button', { name: 'Remind me' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Past calls · 1' })).toBeInTheDocument();
    expect(within(screen.getByTestId('call-series-past')).getByText('Past p1')).toBeInTheDocument();
    expect(screen.queryByText('Past p2')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Calls' })).toHaveAttribute('href', '/space/s1/calls');
    expect(screen.queryByRole('link', { name: 'Series settings' })).not.toBeInTheDocument();
  });

  it('puts a live call of the series first, as its own card under Live now', () => {
    mocks.calls = {
      space_id: 's1',
      supported: true,
      viewer_can_start: null,
      calls: [row('next', SERIES), { ...row('now', SERIES), status: 'live', headcount: 2 }],
      series: [weekly],
      viewer: null,
    };
    render(<CallSeriesPage spaceId="s1" seriesId={SERIES} />);
    const live = screen.getByRole('region', { name: 'Live now' });
    expect(within(live).getByText('2 here')).toBeInTheDocument();
    expect(within(live).getByRole('link', { name: 'Join call' })).toHaveAttribute('href', '/space/s1/calls/now');
    const upcoming = screen.getByTestId('call-series-upcoming');
    expect(within(upcoming).getAllByTestId('call-series-upcoming-row')).toHaveLength(1);
    expect(live.compareDocumentPosition(upcoming) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('reads at most three past pages per Show more while none is the series’', async () => {
    mocks.calls = { space_id: 's1', supported: true, viewer_can_start: null, calls: [], series: [weekly] };
    mocks.total = 10;
    render(<CallSeriesPage spaceId="s1" seriesId={SERIES} />);
    expect(screen.getByText('No past calls of this series found yet.')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Show more' })));
    expect(mocks.fetches).toBe(3);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Show more' })));
    expect(mocks.fetches).toBe(6);
  });

  it('reads a failing page once per Show more, and says so', async () => {
    mocks.calls = { space_id: 's1', supported: true, viewer_can_start: null, calls: [], series: [weekly] };
    mocks.total = 10;
    mocks.failReads = true;
    const { rerender } = render(<CallSeriesPage spaceId="s1" seriesId={SERIES} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Show more' })));
    rerender(<CallSeriesPage spaceId="s1" seriesId={SERIES} />);
    await act(async () => {});
    expect(mocks.fetches).toBe(1);
    expect(screen.getByRole('status')).toHaveTextContent('Could not load more past calls.');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Show more' })));
    expect(mocks.fetches).toBe(2);
  });

  it('stops a Show more at the page that adds one of the series’ calls', async () => {
    mocks.calls = { space_id: 's1', supported: true, viewer_can_start: null, calls: [], series: [weekly] };
    mocks.total = 10;
    mocks.page = n => ({ calls: n === 2 ? [past('found', SERIES)] : [past(`x${n}`, null)], next_cursor: String(n) });
    render(<CallSeriesPage spaceId="s1" seriesId={SERIES} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Show more' })));
    expect(mocks.fetches).toBe(2);
    expect(screen.getByText('Past found')).toBeInTheDocument();
  });

  it('names a series no longer listed from its past calls, with no upcoming calls', () => {
    mocks.calls = { space_id: 's1', supported: true, viewer_can_start: null, calls: [], series: [] };
    mocks.page = () => ({ calls: [past('p1', SERIES)], next_cursor: null });
    render(<CallSeriesPage spaceId="s1" seriesId={SERIES} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Weekly call' })).toBeInTheDocument();
    expect(screen.getByText('This series has no upcoming calls.')).toBeInTheDocument();
  });

  it('gives editors the schedule form, and says calls are off with the flag off', () => {
    mocks.editor = true;
    mocks.calls = { space_id: 's1', supported: true, viewer_can_start: true, calls: [], series: [weekly] };
    const { rerender } = render(<CallSeriesPage spaceId="s1" seriesId={SERIES} />);
    expect(screen.getByRole('link', { name: 'Series settings' })).toHaveAttribute(
      'href',
      `/space/s1/community/${SERIES}/edit`
    );
    mocks.flag = false;
    rerender(<CallSeriesPage spaceId="s1" seriesId={SERIES} />);
    expect(screen.getByText('Calls are not available yet.')).toBeInTheDocument();
  });
});
