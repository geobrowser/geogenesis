import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PastCall } from '~/core/space-calls/recording/api';
import type { CallListItem } from '~/core/space-calls/series/call-list';

import { CallsMonth } from './calls-month';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 3, 12));
});
afterEach(() => {
  cleanup();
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

const day = (key: string) => document.querySelector<HTMLElement>(`[data-day="${key}"]`)!;

describe('CallsMonth', () => {
  it('opens on this month with each call on its day, linked to its page', () => {
    render(
      <CallsMonth
        spaceId="s1"
        listed={[item('next', new Date(2026, 11, 9, 17), { recurring: true, seriesName: 'Weekly' })]}
        past={[past('prev', new Date(2026, 11, 2, 17))]}
        older={{ hasMore: false, loading: false, load: vi.fn() }}
      />
    );
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
    expect(within(day('2026-12-09')).getByRole('link')).toHaveAttribute('href', '/space/s1/calls/next');
    expect(within(day('2026-12-09')).getByRole('link')).toHaveTextContent('5:00 PM Weekly');
    expect(within(day('2026-12-02')).getByRole('link')).toHaveTextContent('Past prev');
    expect(within(day('2026-12-03')).queryByRole('link')).not.toBeInTheDocument();
  });

  it('steps between months and back to today', () => {
    render(<CallsMonth spaceId="s1" listed={[]} past={[]} older={{ hasMore: false, loading: false, load: vi.fn() }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('heading', { name: 'January 2027' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByRole('heading', { name: 'November 2026' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
  });

  it('reads older past calls only for a month before the oldest loaded', () => {
    const load = vi.fn();
    const older = { hasMore: true, loading: false, load };
    const { rerender } = render(
      <CallsMonth spaceId="s1" listed={[]} past={[past('p', new Date(2026, 10, 20))]} older={older} />
    );
    expect(load).not.toHaveBeenCalled();
    // November starts before the oldest loaded call, on Nov 20.
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(load).toHaveBeenCalledOnce();
    rerender(
      <CallsMonth
        spaceId="s1"
        listed={[]}
        past={[past('p', new Date(2026, 10, 20))]}
        older={{ ...older, loading: true }}
      />
    );
    expect(load).toHaveBeenCalledOnce();
  });
});
