import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EntityLinkRowModel, EntityListSectionModel, SectionMoreModel } from '../models';
import { RelatedListSection, pairColumnsInOrder } from './related-list-section';
import { ShowMoreButton, markShowMore, showMoreOutcome } from './show-more';

// Ranking ships off (GEO-3835), as in the other template primitive tests.
vi.mock('~/core/state/feature-flags', async importOriginal => {
  const actual = await importOriginal<typeof import('~/core/state/feature-flags')>();
  return { ...actual, useFeatureFlag: () => false };
});

afterEach(cleanup);

const card = (n: number, extra: Partial<EntityLinkRowModel> = {}): EntityLinkRowModel => ({
  id: `item-${n}`,
  kind: 'source',
  kindLabel: 'Article',
  mediaType: 'article',
  title: `Card ${n}`,
  href: `/space/s/item-${n}`,
  ...extra,
});
const cards = (count: number) => Array.from({ length: count }, (_, i) => card(i));

const more = (patch: Partial<SectionMoreModel> = {}): SectionMoreModel => ({
  hasMore: true,
  isLoading: false,
  isError: false,
  onShowMore: vi.fn(),
  onRetry: vi.fn(),
  ...patch,
});

const section = (items: EntityLinkRowModel[], patch: Partial<EntityListSectionModel> = {}): EntityListSectionModel => ({
  id: 'coverage',
  title: 'Sources',
  layout: 'cards',
  items,
  ...patch,
});

/** Card titles per rail column, in DOM order. */
function railColumns(): string[][] {
  return Array.from(document.querySelectorAll('[data-masonry-col]:not([data-show-more-tile])')).map(col =>
    Array.from(col.querySelectorAll('h3')).map(h => h.textContent ?? '')
  );
}

describe('pairColumnsInOrder', () => {
  const columnOf = (cols: number[][]) => new Map(cols.flatMap((col, i) => col.map(n => [n, i] as const)));
  const range = (n: number) => Array.from({ length: n }, (_, i) => i);

  it.each([13, 14, 24])('leaves every card of 12 in its column when the list grows to %i', count => {
    const before = columnOf(pairColumnsInOrder(range(12)));
    const after = columnOf(pairColumnsInOrder(range(count)));
    for (const [n, col] of before) expect(after.get(n)).toBe(col);
  });

  it('fills a one-card last column before starting a new one', () => {
    expect(pairColumnsInOrder(range(5))).toEqual([[0, 1], [2, 3], [4]]);
    expect(pairColumnsInOrder(range(6))).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
    ]);
  });

  it('keeps one card per column for three or fewer', () => {
    expect(pairColumnsInOrder(range(3))).toEqual([[0], [1], [2]]);
  });
});

describe('a card rail with Show more', () => {
  it('pairs cards in order, while a rail without it keeps its balanced packing', () => {
    // Card 0 is heavy (a thumbnail), so balanced packing puts card 3 under it, not card 1.
    const items = [card(0, { thumbnailUrl: 'https://example.com/a.png' }), card(1), card(2), card(3)];
    const { rerender } = render(<RelatedListSection section={section(items)} />);
    expect(railColumns()).toEqual([
      ['Card 0', 'Card 3'],
      ['Card 1', 'Card 2'],
    ]);

    rerender(<RelatedListSection section={section(items, { more: more() })} />);
    expect(railColumns()).toEqual([
      ['Card 0', 'Card 1'],
      ['Card 2', 'Card 3'],
    ]);
  });

  it('ends with a tile that reads the next page, and goes once nothing is left', () => {
    const onShowMore = vi.fn();
    const { rerender } = render(<RelatedListSection section={section(cards(4), { more: more({ onShowMore }) })} />);

    const tile = screen.getByRole('button', { name: 'Show more' });
    expect(tile).toHaveAttribute('data-geo-analytics-label', 'Template show more');
    expect(tile).toHaveAttribute('data-geo-analytics-intent', 'show_more_sources');
    // Last in the rail, after every card column.
    expect(tile.parentElement?.lastElementChild).toBe(tile);
    fireEvent.click(tile);
    expect(onShowMore).toHaveBeenCalledTimes(1);

    rerender(<RelatedListSection section={section(cards(4), { more: more({ hasMore: false }) })} />);
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    // Still paired: the layout doesn't change when the last page lands.
    expect(railColumns()).toEqual([
      ['Card 0', 'Card 1'],
      ['Card 2', 'Card 3'],
    ]);
  });

  it('reads "Loading…" and ignores presses while loading, without dropping focus', () => {
    const onShowMore = vi.fn();
    render(<RelatedListSection section={section(cards(4), { more: more({ isLoading: true, onShowMore }) })} />);

    const tile = screen.getByRole('button', { name: 'Loading…' });
    expect(tile).toHaveAttribute('aria-disabled', 'true');
    expect(tile).toHaveAttribute('aria-busy', 'true');
    // aria-disabled, never disabled: a disabled button would drop focus to <body>.
    expect(tile).not.toBeDisabled();
    fireEvent.click(tile);
    expect(onShowMore).not.toHaveBeenCalled();
  });

  it('offers a retry after a failed read', () => {
    const onRetry = vi.fn();
    const onShowMore = vi.fn();
    render(<RelatedListSection section={section(cards(4), { more: more({ isError: true, onRetry, onShowMore }) })} />);

    const tile = screen.getByRole('button', { name: "Couldn't load more. Try again" });
    expect(tile).toHaveAttribute('data-geo-analytics-intent', 'retry_show_more_sources');
    fireEvent.click(tile);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onShowMore).not.toHaveBeenCalled();
  });

  it('moves focus from the tile to the first new card when the page lands', () => {
    const { rerender } = render(<RelatedListSection section={section(cards(4), { more: more() })} />);
    const tile = screen.getByRole('button', { name: 'Show more' });
    tile.focus();
    fireEvent.click(tile);

    rerender(<RelatedListSection section={section(cards(6), { more: more() })} />);
    expect(document.activeElement).toBe(screen.getAllByRole('link', { name: /Card 4/ })[0]);
  });

  it('leaves focus alone when the reader moved on before the page landed', () => {
    const { rerender } = render(
      <>
        <RelatedListSection section={section(cards(4), { more: more() })} />
        <input aria-label="elsewhere" />
      </>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    const elsewhere = screen.getByRole('textbox', { name: 'elsewhere' });
    act(() => elsewhere.focus());

    rerender(
      <>
        <RelatedListSection section={section(cards(6), { more: more() })} />
        <input aria-label="elsewhere" />
      </>
    );
    expect(document.activeElement).toBe(elsewhere);
  });

  it('forgets a press when the list turns into another topic’s before the page lands', () => {
    // The side panel swaps topics without remounting: topic B's longer first page is not A's next page.
    const otherTopic = (count: number) =>
      Array.from({ length: count }, (_, i) => card(i, { id: `b-${i}`, title: `Other ${i}`, href: `/space/s/b-${i}` }));
    const { rerender } = render(<RelatedListSection section={section(cards(4), { more: more() })} />);
    const tile = screen.getByRole('button', { name: 'Show more' });
    tile.focus();
    fireEvent.click(tile);

    rerender(<RelatedListSection section={section(otherTopic(6), { more: more() })} />);
    expect(document.activeElement).toBe(tile);
    // Nor does a later page of B's, which the reader never asked for from this press.
    rerender(<RelatedListSection section={section(otherTopic(8), { more: more() })} />);
    expect(document.activeElement).toBe(tile);
  });

  /** The rail's scroller, with a `scrollLeft` that holds what is set (jsdom's is always 0). */
  function railScroller(): { el: HTMLElement; left: number } {
    const el = document.querySelector('[data-masonry-col]')!.parentElement!;
    const state = { el, left: 0 };
    Object.defineProperty(el, 'scrollLeft', {
      configurable: true,
      get: () => state.left,
      set: (value: number) => {
        state.left = value;
      },
    });
    return state;
  }

  it('puts the rail back where the reader pressed once the page lands, past a browser re-snap', () => {
    const { rerender } = render(<RelatedListSection section={section(cards(4), { more: more() })} />);
    const scroller = railScroller();
    scroller.left = 300;
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    // The browser re-snaps to the tile as the new columns go in before it.
    scroller.left = 900;

    rerender(<RelatedListSection section={section(cards(6), { more: more() })} />);
    expect(scroller.left).toBe(300);
  });

  it('leaves the rail where it is when the list turned into another topic’s first', () => {
    const otherTopic = (count: number) =>
      Array.from({ length: count }, (_, i) => card(i, { id: `b-${i}`, title: `Other ${i}`, href: `/space/s/b-${i}` }));
    const { rerender } = render(<RelatedListSection section={section(cards(4), { more: more() })} />);
    const scroller = railScroller();
    scroller.left = 300;
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    scroller.left = 900;

    rerender(<RelatedListSection section={section(otherTopic(6), { more: more() })} />);
    expect(scroller.left).toBe(900);
  });
});

describe('showMoreOutcome', () => {
  const ids = (...list: string[]) => list;

  it('waits while the list is as it was, and sees rows added after the press point', () => {
    const mark = markShowMore(ids('a', 'b'));
    expect(showMoreOutcome(mark, ids('a', 'b'))).toBe('waiting');
    expect(showMoreOutcome(mark, ids('a', 'b', 'c'))).toBe('appended');
  });

  it('calls a list stale once a row went in above the press point, or it is another list', () => {
    const mark = markShowMore(ids('a', 'b'));
    expect(showMoreOutcome(mark, ids('new', 'a', 'b'))).toBe('stale');
    expect(showMoreOutcome(mark, ids('x', 'y', 'z'))).toBe('stale');
    expect(showMoreOutcome(mark, ids('a'))).toBe('stale');
  });
});

describe('ShowMoreButton', () => {
  it('renders nothing once nothing is left', () => {
    const { rerender } = render(<ShowMoreButton more={more()} section="timeline" />);
    expect(screen.getByRole('button', { name: 'Show more' })).toHaveAttribute(
      'data-geo-analytics-intent',
      'show_more_timeline'
    );
    rerender(<ShowMoreButton more={more({ hasMore: false })} section="timeline" />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
