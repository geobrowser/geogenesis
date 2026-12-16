import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PastCall } from '~/core/space-calls/recording/api';

const mocks = vi.hoisted(() => ({
  query: {} as Record<string, unknown>,
  fetchNextPage: vi.fn(),
}));

vi.mock('~/core/space-calls/series/past-calls', () => ({ useSpacePastCalls: () => mocks.query }));

const { PastCallsSection } = await import('./past-calls-section');

afterEach(() => {
  cleanup();
  mocks.fetchNextPage.mockReset();
});

const call = (over: Partial<PastCall>): PastCall => ({
  call_id: 'c1',
  space_id: 'space1',
  space_name: 'Crypto',
  name: 'Weekly call',
  starts_at: '2026-10-23T15:00:02Z',
  ended_at: '2026-10-23T16:31:40Z',
  duration_seconds: 5498,
  started_by: null,
  recording: null,
  ...over,
});

function pages(calls: PastCall[], next: string | null) {
  mocks.query = {
    data: { pages: [{ calls, next_cursor: next }] },
    isError: false,
    hasNextPage: next !== null,
    isFetchingNextPage: false,
    fetchNextPage: mocks.fetchNextPage,
  };
}

describe('PastCallsSection', () => {
  it('tiles ended calls with their length, the recording still or a placeholder', () => {
    pages(
      [
        call({}),
        call({
          call_id: 'c2',
          name: 'Recorded',
          recording: { duration_seconds: 5310, thumbnail_url: 'https://still/c2.jpg', thumbnail_expires_at: null },
        }),
      ],
      null
    );
    render(<PastCallsSection spaceId="space1" />);
    expect(screen.getByRole('heading', { name: 'Past calls' })).toBeInTheDocument();
    const [plain, recorded] = screen.getAllByTestId('calls-tab-past-row');
    expect(within(plain!).getByRole('link')).toHaveAttribute('href', '/space/space1/calls/c1');
    expect(within(plain!).getByTestId('past-call-length')).toHaveTextContent('1:31:38');
    expect(within(plain!).getByTestId('past-call-placeholder')).toBeInTheDocument();
    // A recorded call is as long as its recording, as on its card and page.
    expect(within(recorded!).getByTestId('past-call-length')).toHaveTextContent('1:28:30');
    expect(recorded!.querySelector('img')).toHaveAttribute('src', 'https://still/c2.jpg');
  });

  it('falls back to the placeholder when the still fails to load', () => {
    pages(
      [
        call({
          recording: { duration_seconds: 60, thumbnail_url: 'https://still/gone.jpg', thumbnail_expires_at: null },
        }),
      ],
      null
    );
    render(<PastCallsSection spaceId="space1" />);
    fireEvent.error(document.querySelector('img')!);
    expect(screen.getByTestId('past-call-placeholder')).toBeInTheDocument();
  });

  it('folds to one row until Show all, then pages on with Show more', () => {
    pages(
      Array.from({ length: 6 }, (_, n) => call({ call_id: `c${n}`, name: `Call ${n}` })),
      'cur1'
    );
    render(<PastCallsSection spaceId="space1" />);
    expect(screen.getAllByTestId('calls-tab-past-row')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(screen.getAllByTestId('calls-tab-past-row')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(mocks.fetchNextPage).toHaveBeenCalled();
  });

  it('names the series under a call it scheduled, unless the names match', () => {
    pages(
      [
        call({ series: { series_id: 's1', name: 'Crypto Community Call' } }),
        call({ call_id: 'c2', name: 'Same', series: { series_id: 's2', name: 'Same' } }),
        call({ call_id: 'c3', name: 'On the spot', series: null }),
      ],
      null
    );
    render(<PastCallsSection spaceId="space1" />);
    const rows = screen.getAllByTestId('calls-tab-past-row');
    expect(rows[0]).toHaveTextContent('Crypto Community Call');
    expect(rows[1]?.textContent?.match(/Same/g)).toHaveLength(1);
    expect(rows[2]).toHaveTextContent('On the spot');
  });

  it('says when there are none, with no Show more', () => {
    pages([], null);
    render(<PastCallsSection spaceId="space1" />);
    expect(screen.getByText('No past calls yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says when they could not load', () => {
    mocks.query = { data: undefined, isError: true };
    render(<PastCallsSection spaceId="space1" />);
    expect(screen.getByText('Could not load past calls.')).toBeInTheDocument();
  });
});
