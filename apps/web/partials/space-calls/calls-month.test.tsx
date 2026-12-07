import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PastCall, PastCallsResponse } from '~/core/space-calls/recording/api';
import type { CallListItem } from '~/core/space-calls/series/call-list';

const mocks = vi.hoisted(() => ({ total: 10, fetches: 0, failReads: false }));

vi.mock('~/core/space-calls/series/past-calls', async importOriginal => {
  const React = await import('react');
  // Every page holds a Dec 1 call, so November always reaches back past the loaded calls.
  const page = (n: number): PastCallsResponse => ({
    calls: [past(`p${n}`, new Date(2026, 11, 1, 12))],
    next_cursor: String(n),
  });
  return {
    ...(await importOriginal<typeof import('~/core/space-calls/series/past-calls')>()),
    useSpacePastCalls: () => {
      const [pages, setPages] = React.useState(() => [page(0)]);
      const read = React.useRef(pages);
      return {
        data: { pages },
        hasNextPage: pages.length < mocks.total,
        fetchNextPage: async () => {
          mocks.fetches += 1;
          if (mocks.failReads) throw new Error('503');
          read.current = [...read.current, page(read.current.length)];
          setPages(read.current);
          return { data: { pages: read.current }, hasNextPage: read.current.length < mocks.total };
        },
      };
    },
  };
});

const { CallsMonth, SpaceCallsMonth } = await import('./calls-month');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 3, 12));
});
afterEach(() => {
  cleanup();
  mocks.fetches = 0;
  mocks.failReads = false;
  vi.useRealTimers();
});

const item = (callId: string, startsAt: Date, over: Partial<CallListItem> = {}): CallListItem => ({
  callId,
  name: `Call ${callId}`,
  seriesId: null,
  seriesName: null,
  recurring: false,
  cadence: null,
  remindSeriesId: null,
  startsAt: startsAt.toISOString(),
  endsAt: null,
  status: 'scheduled',
  headcount: 0,
  avatars: [],
  hosts: [],
  entityId: null,
  ...over,
});

const past = (callId: string, startsAt: Date): PastCall => ({
  call_id: callId,
  space_id: 's1',
  space_name: null,
  name: `Past ${callId}`,
  starts_at: startsAt.toISOString(),
  ended_at: startsAt.toISOString(),
  duration_seconds: null,
  started_by: null,
  recording: null,
});

const idle = () => ({ hasMore: false, looking: false, failed: false, look: vi.fn() });

const day = (key: string) => document.querySelector<HTMLElement>(`[data-day="${key}"]`)!;

describe('CallsMonth', () => {
  it('opens on this month with each call on its day, linked to its page', () => {
    render(
      <CallsMonth
        spaceId="s1"
        listed={[item('next', new Date(2026, 11, 9, 17), { recurring: true, seriesName: 'Weekly' })]}
        past={[past('prev', new Date(2026, 11, 2, 17))]}
        older={idle()}
      />
    );
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
    expect(within(day('2026-12-09')).getByRole('link')).toHaveAttribute('href', '/space/s1/calls/next');
    expect(within(day('2026-12-09')).getByRole('link')).toHaveTextContent('5:00 PM Weekly');
    expect(within(day('2026-12-02')).getByRole('link')).toHaveTextContent('Past prev');
    expect(within(day('2026-12-03')).queryByRole('link')).not.toBeInTheDocument();
  });

  it('steps between months and back to today', () => {
    render(<CallsMonth spaceId="s1" listed={[]} past={[]} older={idle()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('heading', { name: 'January 2027' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByRole('heading', { name: 'November 2026' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
  });

  it('asks for older calls on a month change, wanting them only before the oldest loaded', () => {
    const older = { ...idle(), hasMore: true };
    const loaded = [past('p', new Date(2026, 10, 20))];
    render(<CallsMonth spaceId="s1" listed={[]} past={loaded} older={older} />);
    expect(older.look).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    // November starts before the oldest loaded call, on Nov 20; December does not.
    expect(older.look.mock.calls[0]![0](loaded)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(older.look.mock.calls[1]![0](loaded)).toBe(false);
  });

  it('reads a failing page once per month change, then waits for Load older calls', async () => {
    mocks.failReads = true;
    const { rerender } = render(<SpaceCallsMonth spaceId="s1" listed={[]} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Previous month' })));
    rerender(<SpaceCallsMonth spaceId="s1" listed={[]} />);
    await act(async () => {});
    expect(mocks.fetches).toBe(1);
    expect(screen.getByRole('status')).toHaveTextContent('Could not load older calls.');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Load older calls' })));
    expect(mocks.fetches).toBe(2);
  });

  it('reads at most three pages per month change while the month still reaches back', async () => {
    render(<SpaceCallsMonth spaceId="s1" listed={[]} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Previous month' })));
    expect(mocks.fetches).toBe(3);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Load older calls' })));
    expect(mocks.fetches).toBe(6);
  });
});
