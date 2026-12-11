import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ExploreArguments, HideExploreArguments, useExploreArguments } from './explore-arguments';

// GEO-3975. "See more" under an Explore card's results: when it may ask for anything, what it
// shows, and that it goes away when the claim has no arguments.

type Counts = { supporting: number | null; opposing: number | null };
type Row = { entityId: string; spaceId: string; name: string };
type List = { rows: Row[]; totalCount: number | null; status: 'pending' | 'success' | 'error'; refetch: () => void };

const stance = vi.hoisted(() => ({
  counts: vi.fn(),
  claims: vi.fn(),
}));

vi.mock('~/core/claims/stance/use-claim-stance-claims', () => ({
  useClaimStanceCounts: stance.counts,
  useClaimStanceClaims: stance.claims,
}));

vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({
    children,
    entityId: _entityId,
    spaceId: _spaceId,
    ...props
  }: React.ComponentProps<'a'> & { entityId?: string; spaceId?: string }) => <a {...props}>{children}</a>,
}));

let counts: Counts;
let lists: Record<'supporting' | 'opposing', List>;

const row = (id: string, name: string): Row => ({ entityId: id, spaceId: 'space-1', name });
const list = (rows: Row[], totalCount: number | null = rows.length, status: List['status'] = 'success'): List => ({
  rows,
  totalCount,
  status,
  refetch: vi.fn(),
});

beforeEach(() => {
  counts = { supporting: null, opposing: null };
  lists = { supporting: list([]), opposing: list([]) };
  stance.counts.mockImplementation(() => counts);
  stance.claims.mockImplementation(({ side }: { side: 'supporting' | 'opposing' }) => lists[side]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function Host({ open = true, votedHere = false }: { open?: boolean; votedHere?: boolean }) {
  const state = useExploreArguments({ claimId: 'claim-1', spaceId: 'space-1', open, votedHere });
  return <ExploreArguments claimId="claim-1" spaceId="space-1" state={state} />;
}

const countsEnabled = () => stance.counts.mock.calls.map(([args]) => (args as { enabled: boolean }).enabled);
const lastCountsEnabled = () => countsEnabled().at(-1);
const toggle = () => screen.getByRole('button', { name: /^See (more|less)$/ });

describe('See more arguments requests', () => {
  it('asks for nothing when the results are open on mount (a returning voter)', () => {
    render(<Host open votedHere={false} />);

    expect(toggle()).toHaveTextContent('See more');
    expect(countsEnabled().every(enabled => enabled === false)).toBe(true);
    expect(stance.claims).not.toHaveBeenCalled();
  });

  it('asks for the counts, not the lists, after a vote on this card', () => {
    render(<Host open votedHere />);

    expect(lastCountsEnabled()).toBe(true);
    expect(stance.claims).not.toHaveBeenCalled();
  });

  it('asks for nothing while the results are closed, even after a vote', () => {
    render(<Host open={false} votedHere />);

    expect(screen.queryByRole('button', { name: /^See (more|less)$/ })).toBeNull();
    expect(countsEnabled().every(enabled => enabled === false)).toBe(true);
  });

  it('asks for the counts and three per side once the reader taps', () => {
    render(<Host open votedHere={false} />);
    fireEvent.click(toggle());

    expect(lastCountsEnabled()).toBe(true);
    const sides = stance.claims.mock.calls.map(([args]) => args as { side: string; pageSize: number });
    expect(new Set(sides.map(args => args.side))).toEqual(new Set(['supporting', 'opposing']));
    expect(sides.every(args => args.pageSize === 3)).toBe(true);
  });

  it('is left out, and asks for nothing, inside HideExploreArguments', () => {
    render(
      <HideExploreArguments>
        <Host open votedHere />
      </HideExploreArguments>
    );

    expect(screen.queryByRole('button', { name: /^See (more|less)$/ })).toBeNull();
    expect(countsEnabled().every(enabled => enabled === false)).toBe(true);
  });
});

describe('See more arguments row', () => {
  it('opens into both sides and closes again', () => {
    counts = { supporting: 12, opposing: 7 };
    lists = {
      supporting: list([row('s1', 'Trials found output held'), row('s2', 'Less burnout')], 12),
      opposing: list([row('o1', 'Hospitals cannot close a day')], 7),
    };
    render(<Host open votedHere />);

    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle());

    expect(toggle()).toHaveTextContent('See less');
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(toggle()).toHaveAttribute('data-geo-analytics-intent', 'collapse_arguments');
    expect(toggle()).toHaveAttribute('data-geo-analytics-label', 'Explore arguments see less');
    const supporting = screen.getByRole('region', { name: /Supporting claims/ });
    expect(within(supporting).getByRole('heading')).toHaveTextContent('Supporting claims12');
    expect(within(supporting).getByRole('link', { name: 'Trials found output held' })).toHaveAttribute(
      'href',
      '/space/space-1/s1'
    );
    // The link keeps the padded tap target; the two-line clamp sits on an unpadded inner box, because a clamped
    // box clips at its padding edge and padding on it would show the top of a third line.
    const argumentLink = within(supporting).getByRole('link', { name: 'Trials found output held' });
    expect(argumentLink).toHaveClass('block', 'py-[9px]');
    expect(argumentLink).not.toHaveClass('line-clamp-2');
    const clamped = argumentLink.querySelector('.line-clamp-2');
    expect(clamped).toHaveTextContent('Trials found output held');
    expect(clamped?.className).not.toMatch(/(^|\s)(p|py|pt|pb)-/);
    expect(within(screen.getByRole('region', { name: /Opposing claims/ })).getAllByRole('link')).toHaveLength(1);

    fireEvent.click(toggle());
    expect(toggle()).toHaveTextContent('See more');
    expect(toggle()).toHaveAttribute('data-geo-analytics-intent', 'expand_arguments');
    expect(toggle()).toHaveAttribute('data-geo-analytics-label', 'Explore arguments see more');
    expect(screen.queryByRole('region', { name: /Supporting claims/ })).toBeNull();
  });

  it('shows at most three per side', () => {
    lists.supporting = list(
      [row('s1', 'One'), row('s2', 'Two'), row('s3', 'Three'), row('s4', 'Four (a curated row on top)')],
      9
    );
    counts = { supporting: 4, opposing: 4 };
    render(<Host open votedHere />);
    fireEvent.click(toggle());

    expect(within(screen.getByRole('region', { name: /Supporting claims/ })).getAllByRole('link')).toHaveLength(3);
  });

  it('says a side is empty and hides its zero count', () => {
    counts = { supporting: 2, opposing: 0 };
    lists = { supporting: list([row('s1', 'One'), row('s2', 'Two')]), opposing: list([], 0) };
    render(<Host open votedHere />);
    fireEvent.click(toggle());

    const opposing = screen.getByRole('region', { name: /Opposing claims/ });
    expect(within(opposing).getByRole('heading')).toHaveTextContent(/^Opposing claims$/);
    expect(within(opposing).getByText('No opposing claims yet.')).toBeInTheDocument();
  });

  it('draws loading lines and no count while a side loads', () => {
    lists = { supporting: list([], 5, 'pending'), opposing: list([], 3, 'pending') };
    counts = { supporting: 4, opposing: 4 };
    render(<Host open votedHere />);
    fireEvent.click(toggle());

    const supporting = screen.getByRole('region', { name: /Supporting claims/ });
    expect(within(supporting).getByRole('heading')).toHaveTextContent(/^Supporting claims$/);
    expect(supporting.querySelector('[aria-busy="true"]')?.querySelectorAll('.animate-pulse')).toHaveLength(3);
    expect(within(supporting).getByRole('status', { name: 'Loading supporting claims' })).toBeInTheDocument();
  });

  it('offers a retry when a side fails', () => {
    lists.opposing = list([], null, 'error');
    counts = { supporting: 4, opposing: 4 };
    render(<Host open votedHere />);
    fireEvent.click(toggle());

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(lists.opposing.refetch).toHaveBeenCalledTimes(1);
  });

  // After a vote here the row waits for the counts: drawn and then taken away at 0/0, it shrank the
  // card by its 48px a moment after the tap (most claims have no arguments).
  it('waits for the counts after a vote, and never draws for a claim with no arguments', () => {
    const { rerender } = render(<Host open votedHere />);
    expect(screen.queryByRole('button', { name: /^See (more|less)$/ })).toBeNull();

    counts = { supporting: 0, opposing: 0 };
    rerender(<Host open votedHere />);
    expect(screen.queryByRole('button', { name: /^See (more|less)$/ })).toBeNull();
  });

  it('eases the row open once the counts say there are arguments', () => {
    const { container, rerender } = render(<Host open votedHere />);
    const box = container.firstElementChild as HTMLElement;
    expect(box).toHaveClass('grid-rows-[0fr]', 'transition-[grid-template-rows]');
    expect(box).toHaveAttribute('inert');

    counts = { supporting: 2, opposing: 0 };
    rerender(<Host open votedHere />);
    expect(box).toHaveClass('grid-rows-[1fr]');
    expect(box).not.toHaveAttribute('inert');
    expect(toggle()).toBeInTheDocument();
  });

  it('stays, open and focused, when both sides come back empty after a tap', () => {
    lists = { supporting: list([], null, 'pending'), opposing: list([], null, 'pending') };
    const { rerender } = render(<Host open votedHere={false} />);
    toggle().focus();
    fireEvent.click(toggle());

    counts = { supporting: 0, opposing: 0 };
    lists = { supporting: list([], 0), opposing: list([], 0) };
    rerender(<Host open votedHere={false} />);

    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(toggle()).toHaveFocus();
    expect(screen.getByText('No supporting claims yet.')).toBeInTheDocument();
    expect(screen.getByText('No opposing claims yet.')).toBeInTheDocument();
  });

  it('stays while only one side is empty', () => {
    counts = { supporting: 0, opposing: 1 };
    render(<Host open votedHere />);

    expect(toggle()).toBeInTheDocument();
  });
});
