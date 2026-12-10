import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ExploreTopicsFeed } from './explore-topics-feed';

const mocks = vi.hoisted(() => ({
  options: null as Record<string, unknown> | null,
  result: {} as Record<string, unknown>,
  fetchNextPage: vi.fn(),
}));

vi.mock('@tanstack/react-query', () => ({
  useInfiniteQuery: (options: Record<string, unknown>) => {
    mocks.options = options;
    return { fetchNextPage: mocks.fetchNextPage, refetch: vi.fn(), ...mocks.result };
  },
}));

vi.mock('./explore-feed-card', () => ({
  ExploreFeedCard: ({ item, look }: { item: { entityId: string }; look?: string }) => (
    <div data-testid="card" data-look={look}>
      {item.entityId}
    </div>
  ),
}));

const topic = (id: string) => ({ entityId: id, spaceId: 's', types: [] });
const page = (ids: string[], nextCursor: string | null = 'x1.-.22') => ({
  claims: [],
  topics: ids.map(topic),
  nextCursor,
});

beforeEach(() => {
  mocks.fetchNextPage.mockReset();
  mocks.result = {};
});
afterEach(cleanup);

describe('ExploreTopicsFeed', () => {
  it('pages the topic stream alone for the tab and sort', () => {
    mocks.result = {
      status: 'success',
      data: { pages: [page(['t1', 't2']), page(['t2', 't3'], null)] },
      hasNextPage: false,
    };
    render(<ExploreTopicsFeed sort="for-you" time={undefined} spaceId="space" onReset={() => {}} />);
    expect(mocks.options?.queryKey).toEqual(['explore-inserts', 'mix.1', 'best', null, 'space', 'topics']);
    // A topic two pages both returned shows once.
    expect(screen.getAllByTestId('card').map(card => card.textContent)).toEqual(['t1', 't2', 't3']);
  });

  // The format is the redesign's alone: its topic cards, in the feed's column and gap.
  it("draws the redesign's topic cards in the feed's card column", () => {
    mocks.result = { status: 'success', data: { pages: [page(['t1'], null)] }, hasNextPage: false };
    render(<ExploreTopicsFeed sort="best" time={undefined} spaceId={null} onReset={() => {}} />);
    const card = screen.getByTestId('card');
    expect(card.getAttribute('data-look')).toBe('explore');
    expect(card.closest('[data-explore-card-column]')).not.toBeNull();
  });

  it('says the view is empty and offers the way back', () => {
    mocks.result = { status: 'success', data: { pages: [page([], null)] }, hasNextPage: false };
    const onReset = vi.fn();
    render(<ExploreTopicsFeed sort="best" time={undefined} spaceId={null} onReset={onReset} />);
    fireEvent.click(screen.getByRole('button', { name: 'See featured debates' }));
    expect(onReset).toHaveBeenCalled();
  });

  it('waits for the reader after a page whose stream ran late, rather than asking in a loop', () => {
    mocks.result = { status: 'success', data: { pages: [page(['t1']), page([])] }, hasNextPage: true };
    render(<ExploreTopicsFeed sort="best" time={undefined} spaceId={null} onReset={() => {}} />);
    expect(mocks.fetchNextPage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(1);
  });
});
