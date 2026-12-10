import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import * as React from 'react';

import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ClaimDebatePage } from './claim-debate-page';
import { claimPageOwnsHeadAtom } from '~/atoms';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));
const LOADED = { title: 'A claim', left: { item: {} }, isLeftMissing: false };
const pageData = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('./use-claim-debate-page-data', () => ({
  useClaimDebatePageData: () => pageData.current ?? LOADED,
  arrivalStartAt: () => null,
}));
vi.mock('./claim-argument-panel', () => ({ ClaimArgumentPanel: () => <div data-testid="argument-panel" /> }));
vi.mock('~/partials/explore/explore-feed-card', () => ({ ExploreFeedCard: () => <div data-testid="left-card" /> }));
vi.mock('~/partials/explore/explore-card/explore-arguments', () => ({
  HideExploreArguments: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="hide-arguments">{children}</div>
  ),
}));

afterEach(cleanup);

describe('ClaimDebatePage', () => {
  it('sticks the "← Explore" header at the panel top, under the app head this page sets to 0', () => {
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    const header = screen.getByRole('button', { name: 'Back to Explore' }).closest('header') as HTMLElement;
    expect(header).toHaveClass('sticky', 'top-[calc(var(--app-head-height,44px)+var(--claim-frame-top,0px))]');
    expect(header.closest('[data-claim-page]')).toHaveClass('[--app-head-height:0px]', '[--claim-frame-top:16px]');
  });

  // R8: the page is "Explore", not "Explorer", in what the reader sees and in the analytics label.
  it('labels the back row Explore', () => {
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    const back = screen.getByRole('button', { name: 'Back to Explore' });
    expect(back).toHaveTextContent(/^Explore$/);
    expect(back).toHaveAttribute('data-geo-analytics-label', 'Back to Explore');
    expect(back).toHaveAttribute('data-geo-analytics-intent', 'back_to_explore');
  });

  // The prototype draws the claim page in Explore's white panel (guest.css `main`): gutters, a
  // rounded top edge, the back row inside it.
  it('sits in a rounded white panel inside the gutters, with the back row inside it', () => {
    const { container } = render(<ClaimDebatePage claimId="c" spaceId="s" />);
    const section = container.querySelector('[data-claim-page]') as HTMLElement;
    expect(section).toHaveClass(
      'mt-[var(--claim-frame-top)]',
      'mr-[var(--claim-frame-right)]',
      'bg-white',
      'max-[700px]:[--claim-frame-top:4px]'
    );
    // Its side gutters are margins: a full width on top would push it past the window's right edge.
    expect(section).not.toHaveClass('w-full');
    const frame = section.firstElementChild as HTMLElement;
    expect(frame).toHaveAttribute('data-claim-page-frame');
    expect(frame).toHaveClass('sticky', 'top-[var(--claim-frame-top)]', 'pointer-events-none');
    expect(frame.firstElementChild).toHaveClass('rounded-t-[var(--claim-frame-radius)]', 'border', 'border-b-0');
    // The header comes after the edge, inside the same panel.
    expect(frame.nextElementSibling).toHaveAttribute('data-claim-back-header');
  });

  // Under GEO-3965's app frame, the column is already framed: no second gutter or edge.
  it('adds no gutter or edge of its own inside the app frame', () => {
    const { container } = render(<ClaimDebatePage claimId="c" spaceId="s" />);
    const section = container.querySelector('[data-claim-page]') as HTMLElement;
    expect(section).toHaveClass('[:root:has([data-app-frame])_&]:m-0');
    expect(section.querySelector('[data-claim-page-frame]')).toHaveClass('[:root:has([data-app-frame])_&]:hidden');
  });

  // GEO-3975: the panel lists every argument, so the cards here leave out "See more". The wrapper
  // has been re-resolved by hand in merges; one header, one card and one panel is the page drawn once.
  it('draws the page once, inside HideExploreArguments', () => {
    const { container } = render(<ClaimDebatePage claimId="c" spaceId="s" />);
    const hidden = screen.getByTestId('hide-arguments');
    expect(container.querySelectorAll('[data-claim-page]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-claim-back-header]')).toHaveLength(1);
    expect(screen.getAllByTestId('left-card')).toHaveLength(1);
    expect(screen.getAllByTestId('argument-panel')).toHaveLength(1);
    expect(hidden).toContainElement(container.querySelector('[data-claim-page]') as HTMLElement);
    expect(hidden).toContainElement(screen.getByTestId('left-card'));
    expect(hidden).toContainElement(screen.getByTestId('argument-panel'));
  });

  // The section is the @container, which its own container query can't restyle: the 46px phone row
  // has to be set below it, on the header and the columns (the panel's phone height reads it too).
  it('sets the phone back row height below the container, where its query applies', () => {
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    const header = screen.getByRole('button', { name: 'Back to Explore' }).closest('header') as HTMLElement;
    const phoneRow = '@max-[840px]/claimpage:[--claim-back-height:46px]';
    expect(header).toHaveClass(phoneRow);
    expect(header.nextElementSibling).toHaveClass(phoneRow);
    expect(header.closest('[data-claim-page]')).not.toHaveClass(phoneRow);
  });

  it("takes the navbar's place while mounted, so the page has one head", () => {
    const store = createStore();
    const view = render(
      <Provider store={store}>
        <ClaimDebatePage claimId="c" spaceId="s" />
      </Provider>
    );
    expect(store.get(claimPageOwnsHeadAtom)).toBe(true);
    view.unmount();
    expect(store.get(claimPageOwnsHeadAtom)).toBe(false);
  });

  // The skeleton is the lead card's box, so the panel under it on phones does not move when the card
  // replaces it (it was a 4:5 block, 67px taller than the card on a 390px phone).
  it("holds the lead card in the debate card's own box, headed by the claim, while the page data loads", () => {
    pageData.current = { title: 'A claim', left: null, isLeftMissing: false };
    try {
      const { container } = render(<ClaimDebatePage claimId="c" spaceId="s" />);
      const skeleton = container.querySelector('[data-claim-lead-skeleton]') as HTMLElement;
      expect(skeleton).toHaveAttribute('aria-busy', 'true');
      expect(skeleton).toHaveClass('p-5', 'md:p-4', '[--card-pad:20px]', 'md:[--card-pad:16px]');
      expect(skeleton.style.getPropertyValue('--explore-media-width')).not.toBe('');
      const media = skeleton.querySelector('[data-claim-lead-skeleton-media]') as HTMLElement;
      expect(media).toHaveClass('aspect-[970/1044]');
      // Full width in the column, as the card's media is here.
      expect(skeleton.parentElement?.className).toContain('[data-claim-lead-skeleton-media]');
      const heading = screen.getByRole('heading', { level: 1, name: 'A claim' });
      expect(heading.parentElement).toHaveClass('mt-[var(--card-pad,20px)]');
      expect(skeleton.lastElementChild).toHaveClass('mt-6', 'h-[50px]', 'md:mt-5', 'md:h-[44px]');
    } finally {
      pageData.current = null;
    }
  });

  it('holds one line for the heading until the claim has loaded', () => {
    pageData.current = { title: null, left: null, isLeftMissing: false };
    try {
      const { container } = render(<ClaimDebatePage claimId="c" spaceId="s" />);
      const skeleton = container.querySelector('[data-claim-lead-skeleton]') as HTMLElement;
      expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
      expect(skeleton.querySelector('h2')?.textContent).toBe('\u00a0');
    } finally {
      pageData.current = null;
    }
  });
});
