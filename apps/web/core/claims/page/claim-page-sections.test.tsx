import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ClaimTopicPillModel, EntityLinkRowModel } from '~/core/templates/models';

import { ClaimPageSections, MAX_SOURCES, SECTIONS_SETTLE_DEADLINE_MS, VISIBLE_TOPICS } from './claim-page-sections';
import type { ClaimPageSectionsData } from './use-claim-page-sections';

const mocks = vi.hoisted(() => ({
  near: true,
  signedIn: false,
  data: null as unknown as ClaimPageSectionsData,
  enabledCalls: [] as boolean[],
}));

vi.mock('~/core/hooks/use-near-viewport', () => ({
  useNearViewport: () => ({ ref: () => {}, element: null, nearViewport: mocks.near }),
}));
vi.mock('./use-claim-page-sections', () => ({
  useClaimPageSections: ({ enabled }: { enabled: boolean }) => {
    mocks.enabledCalls.push(enabled);
    return mocks.data;
  },
}));
vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => ({ ready: true, authenticated: mocks.signedIn }),
}));
vi.mock('~/core/templates/adapters/use-live-entity-actions', () => ({
  useLiveEntityActions: () => ({ onAddSource: vi.fn() }),
}));
vi.mock('~/core/templates/primitives/related-list-section', () => ({
  RichMediaCard: ({
    item,
    className,
    analyticsLabel,
  }: {
    item: EntityLinkRowModel;
    className?: string;
    analyticsLabel?: string;
  }) => (
    <article data-testid="source-card" data-label={analyticsLabel} className={className}>
      {item.title}
    </article>
  ),
}));

function topic(n: number): ClaimTopicPillModel {
  return { id: `t${n}`, label: `Topic ${n}`, imageUrl: null, href: `/space/topic-space/t${n}` };
}

function source(n: number): EntityLinkRowModel {
  return { id: `s${n}`, kind: 'source', kindLabel: 'Source', title: `Source ${n}`, externalUrl: `https://x.com/${n}` };
}

function claimItem(n: number): EntityLinkRowModel {
  return {
    id: `c${n}`,
    kind: 'claim',
    kindLabel: 'Claim',
    title: `More claim ${n}`,
    meta: n === 1 ? 'A description' : undefined,
    href: `/space/s/c${n}`,
  };
}

function settled(overrides: Partial<ClaimPageSectionsData> = {}): ClaimPageSectionsData {
  return {
    entity: null,
    topics: [],
    sources: [],
    moreClaims: [],
    topicsSettled: true,
    sourcesSettled: true,
    moreClaimsSettled: true,
    ...overrides,
  };
}

beforeEach(() => {
  mocks.near = true;
  mocks.signedIn = false;
  mocks.data = settled();
  mocks.enabledCalls = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderSections() {
  return render(<ClaimPageSections claimId="claim" spaceId="space" className="pb-10" />);
}

describe('ClaimPageSections', () => {
  it('reads nothing until the reader scrolls near', () => {
    mocks.near = false;
    mocks.data = settled({ topicsSettled: false, sourcesSettled: false, moreClaimsSettled: false });
    const { container } = renderSections();
    expect(mocks.enabledCalls).toEqual([false]);
    expect(container.querySelector('[data-claim-page-sections]')).toBeEmptyDOMElement();
  });

  it('draws Topics, Sources, More claims in this topic, in that order, each an h2-labelled region', () => {
    mocks.data = settled({ topics: [topic(1)], sources: [source(1)], moreClaims: [claimItem(1)] });
    renderSections();

    const headings = screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent);
    expect(headings).toEqual(['Topics', 'Sources', 'More claims in this topic']);
    for (const name of headings) expect(screen.getByRole('region', { name: name! })).toBeInTheDocument();
  });

  it('leaves out every empty section, and draws nothing at all when all are empty', () => {
    const { container } = renderSections();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(container.querySelector('[data-claim-page-sections]')).toBeEmptyDOMElement();
  });

  it('keeps Sources with its "+ Add source" for a signed-in reader with none yet', () => {
    mocks.signedIn = true;
    mocks.data = settled({ moreClaims: [claimItem(1)] });
    renderSections();

    const sources = screen.getByRole('region', { name: 'Sources' });
    expect(within(sources).getByRole('button', { name: 'Add source' })).toHaveTextContent('Add source');
    expect(within(sources).queryByTestId('source-card')).toBeNull();
  });

  it('offers "+ Add source" beside the cards, to anyone, when there are sources', () => {
    mocks.data = settled({ sources: [source(1)] });
    renderSections();
    expect(
      within(screen.getByRole('region', { name: 'Sources' })).getByRole('button', { name: 'Add source' })
    ).toBeInTheDocument();
  });

  it('draws at most six source cards, in the redesign card edge, labelled for analytics', () => {
    mocks.data = settled({ sources: Array.from({ length: MAX_SOURCES + 2 }, (_, i) => source(i)) });
    renderSections();
    const cards = screen.getAllByTestId('source-card');
    expect(cards).toHaveLength(MAX_SOURCES);
    expect(cards[0]).toHaveClass('rounded-[20px]', 'border-[#ececec]');
    expect(cards[0]).toHaveAttribute('data-label', 'Claim page source');
  });

  it("links each topic chip to the topic's own space, with an analytics label", () => {
    mocks.data = settled({ topics: [topic(1)] });
    renderSections();
    const chip = screen.getByRole('link', { name: 'Topic 1' });
    expect(chip).toHaveAttribute('href', '/space/topic-space/t1');
    expect(chip).toHaveAttribute('data-geo-analytics-label', 'Claim page topic');
    expect(chip).toHaveAttribute('data-geo-analytics-intent', 'open_topic');
    expect(chip).toHaveClass('min-h-11', 'rounded-full', 'border-[#ececec]');
  });

  it('shows the first topics and a "+N" chip that expands to the rest', () => {
    mocks.data = settled({ topics: Array.from({ length: VISIBLE_TOPICS + 3 }, (_, i) => topic(i)) });
    renderSections();
    const region = screen.getByRole('region', { name: 'Topics' });
    expect(within(region).getAllByRole('link')).toHaveLength(VISIBLE_TOPICS);

    const more = within(region).getByRole('button', { name: 'Show 3 more topics' });
    expect(more).toHaveTextContent('+3');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    expect(within(region).getAllByRole('link')).toHaveLength(VISIBLE_TOPICS + 3);
    expect(within(region).getByRole('button', { name: 'Show fewer topics' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('draws More claims as whole-row links with no vote controls', () => {
    mocks.data = settled({ moreClaims: [claimItem(1), claimItem(2)] });
    renderSections();
    const region = screen.getByRole('region', { name: 'More claims in this topic' });
    const row = within(region).getByRole('link', { name: /More claim 1/ });
    expect(row).toHaveAttribute('href', '/space/s/c1');
    expect(row).toHaveTextContent('A description');
    expect(row).toHaveAttribute('data-geo-analytics-label', 'Claim page more claim');
    expect(within(region).queryByRole('button')).toBeNull();
  });

  // A section only appears once those above it have settled, so it never pushes one already drawn.
  it('holds a later section until the ones above it have settled', () => {
    mocks.data = settled({ moreClaims: [claimItem(1)], sourcesSettled: false });
    const { rerender } = renderSections();
    expect(screen.queryByRole('region', { name: 'More claims in this topic' })).toBeNull();

    mocks.data = settled({ moreClaims: [claimItem(1)], sources: [source(1)] });
    rerender(<ClaimPageSections claimId="claim" spaceId="space" className="pb-10" />);
    expect(screen.getByRole('region', { name: 'Sources' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'More claims in this topic' })).toBeInTheDocument();
  });

  // Adding a source changes the hydration read's key, so its data goes back to loading. The drawn
  // sections stay, and so does the add in progress inside Sources.
  it('keeps drawn sections when their data refetches', () => {
    mocks.signedIn = true;
    mocks.data = settled({ sources: [source(1)], moreClaims: [claimItem(1)] });
    const { rerender } = renderSections();
    const sources = screen.getByRole('region', { name: 'Sources' });

    mocks.data = settled({ sources: [source(1), source(2)], moreClaims: [claimItem(1)], sourcesSettled: false });
    rerender(<ClaimPageSections claimId="claim" spaceId="space" className="pb-10" />);
    expect(screen.getByRole('region', { name: 'Sources' })).toBe(sources);
    expect(screen.getAllByTestId('source-card')).toHaveLength(2);
    expect(screen.getByRole('region', { name: 'More claims in this topic' })).toBeInTheDocument();
  });

  it('stops holding a section for one above it that never answers', () => {
    vi.useFakeTimers();
    mocks.data = settled({ moreClaims: [claimItem(1)], sourcesSettled: false });
    renderSections();
    act(() => vi.advanceTimersByTime(SECTIONS_SETTLE_DEADLINE_MS - 1));
    expect(screen.queryByRole('region', { name: 'More claims in this topic' })).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole('region', { name: 'More claims in this topic' })).toBeInTheDocument();
  });

  // A related-debate card opens another claim's page in the same tree: what settled for the last
  // claim says nothing about this one, so its sections wait for its own reads again.
  it('waits again for a new claim', () => {
    mocks.signedIn = true;
    mocks.data = settled({ sources: [source(1)] });
    const { rerender } = renderSections();
    expect(screen.getByRole('region', { name: 'Sources' })).toBeInTheDocument();

    mocks.data = settled({ sources: [source(1)], sourcesSettled: false });
    rerender(<ClaimPageSections claimId="other-claim" spaceId="space" className="pb-10" />);
    expect(screen.queryByRole('region', { name: 'Sources' })).toBeNull();
  });

  // Related debates lands above the sections: drawn first, they were pushed down by it on screen.
  it('draws nothing until what is above has settled, then keeps it drawn', () => {
    mocks.data = settled({ topics: [topic(1)], moreClaims: [claimItem(1)] });
    const { container, rerender } = render(<ClaimPageSections claimId="claim" spaceId="space" aboveSettled={false} />);
    expect(screen.queryByRole('region', { name: 'Topics' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'More claims in this topic' })).toBeNull();
    // Empty, the root is a bare box: no padding to be pushed down.
    expect((container.firstElementChild as HTMLElement).className).toBe('');
    expect(container.firstElementChild?.childElementCount).toBe(0);

    rerender(<ClaimPageSections claimId="claim" spaceId="space" aboveSettled />);
    expect(screen.getByRole('region', { name: 'Topics' })).toBeInTheDocument();
    rerender(<ClaimPageSections claimId="claim" spaceId="space" aboveSettled={false} />);
    expect(screen.getByRole('region', { name: 'More claims in this topic' })).toBeInTheDocument();
  });

  it('stops waiting for what is above at the deadline', () => {
    vi.useFakeTimers();
    mocks.data = settled({ topics: [topic(1)] });
    render(<ClaimPageSections claimId="claim" spaceId="space" aboveSettled={false} />);
    act(() => vi.advanceTimersByTime(SECTIONS_SETTLE_DEADLINE_MS - 1));
    expect(screen.queryByRole('region', { name: 'Topics' })).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole('region', { name: 'Topics' })).toBeInTheDocument();
  });

  it('starts the wait over for a new claim, and leaves no timer behind on unmount', () => {
    vi.useFakeTimers();
    mocks.data = settled({ moreClaims: [claimItem(1)], sourcesSettled: false });
    const { rerender, unmount } = renderSections();
    act(() => vi.advanceTimersByTime(SECTIONS_SETTLE_DEADLINE_MS));
    expect(screen.getByRole('region', { name: 'More claims in this topic' })).toBeInTheDocument();

    rerender(<ClaimPageSections claimId="other-claim" spaceId="space" className="pb-10" />);
    expect(screen.queryByRole('region', { name: 'More claims in this topic' })).toBeNull();
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('names a single hidden topic in the singular', () => {
    mocks.data = settled({ topics: Array.from({ length: VISIBLE_TOPICS + 1 }, (_, i) => topic(i)) });
    renderSections();
    expect(screen.getByRole('button', { name: 'Show 1 more topic' })).toHaveTextContent('+1');
  });

  it('labels "+ Add source" for the claim page in analytics', () => {
    mocks.signedIn = true;
    renderSections();
    expect(screen.getByRole('button', { name: 'Add source' })).toHaveAttribute(
      'data-geo-analytics-label',
      'Claim page add source'
    );
  });

  // `odd:border-r` outranks a bare `@max-[840px]:border-r-0`, which left a doubled right edge on
  // every other row in one column.
  it('drops the More claims center rule in one column with a rule as specific as the one it undoes', () => {
    mocks.data = settled({ moreClaims: [claimItem(1), claimItem(2)] });
    renderSections();
    const row = screen.getByRole('link', { name: /More claim 1/ }).closest('li');
    expect(row).toHaveClass('odd:border-r', '@max-[840px]/claimpage:odd:border-r-0');
    expect(row).not.toHaveClass('@max-[840px]/claimpage:border-r-0');
  });
});
