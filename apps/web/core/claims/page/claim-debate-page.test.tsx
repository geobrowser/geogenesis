import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { Provider, createStore } from 'jotai';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FULLSCREEN_QUEUE_PARAM, readFullscreenQueue } from '~/core/debates/browse/fullscreen-queue';

import { ClaimDebatePage } from './claim-debate-page';
import { claimPageOwnsHeadAtom } from '~/atoms';

const routerPush = vi.hoisted(() => vi.fn());
const search = vi.hoisted(() => ({ current: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPush, back: () => {} }),
  useSearchParams: () => new URLSearchParams(search.current),
}));
const debateReads = vi.hoisted(() => [] as Array<[string, boolean]>);
vi.mock('~/core/debates/hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/debates/hooks')>()),
  useDebate: (id: string, enabled: boolean) => {
    debateReads.push([id, enabled]);
    return { data: undefined, isError: false };
  },
}));
const preloads = vi.hoisted(() => [] as unknown[][]);
vi.mock('react-dom', async importOriginal => ({
  ...(await importOriginal<typeof import('react-dom')>()),
  preload: (...args: unknown[]) => preloads.push(args),
}));
const LOADED = {
  title: 'A claim',
  left: { kind: 'debate', item: { entityId: 'lead', spaceId: 's' } },
  isLeftMissing: false,
  debateRows: [],
  leftDebateId: 'lead',
};
const pageData = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('./use-claim-debate-page-data', () => ({
  useClaimDebatePageData: () => pageData.current ?? LOADED,
  arrivalStartAt: () => null,
}));
vi.mock('./claim-argument-panel', () => ({ ClaimArgumentPanel: () => <div data-testid="argument-panel" /> }));
// The lead card's full-screen link, as the debate card wires it.
vi.mock('~/partials/explore/explore-feed-card', async () => {
  const { useExploreFullscreenOpen } = await vi.importActual<
    typeof import('~/partials/explore/explore-fullscreen-queue')
  >('~/partials/explore/explore-fullscreen-queue');
  function ExploreFeedCard({ item }: { item: { entityId: string; spaceId: string } }) {
    const href = `/space/${item.spaceId}/${item.entityId}`;
    const onClick = useExploreFullscreenOpen(href, item.entityId, item.spaceId);
    return (
      <div data-testid="left-card">
        <a href={href} onClick={onClick}>
          Full screen
        </a>
      </div>
    );
  }
  return { ExploreFeedCard };
});
vi.mock('~/partials/explore/explore-card/explore-arguments', () => ({
  HideExploreArguments: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="hide-arguments">{children}</div>
  ),
}));
const relatedDebates = vi.hoisted(() => ({ current: [] as unknown[], settled: false, args: [] as unknown[] }));
vi.mock('./use-related-debates', () => ({
  useRelatedDebates: (args: unknown) => {
    relatedDebates.args.push(args);
    return { debates: relatedDebates.current, settled: relatedDebates.settled };
  },
}));
vi.mock('./claim-page-sections', () => ({
  ClaimPageSections: ({ className, aboveSettled }: { className?: string; aboveSettled?: boolean }) => (
    <div data-testid="claim-page-sections" data-above-settled={String(aboveSettled)} className={className} />
  ),
}));

afterEach(() => {
  cleanup();
  relatedDebates.current = [];
  routerPush.mockReset();
  window.sessionStorage.clear();
  relatedDebates.settled = false;
  relatedDebates.args = [];
  search.current = '';
  debateReads.length = 0;
  preloads.length = 0;
});

function relatedDebate(id: string) {
  return {
    id,
    claimId: `claim-${id}`,
    claimTitle: `Claim ${id}`,
    date: 'Dec 1, 2026',
    duration: '',
    votesLabel: '',
    participants: [
      { name: 'Alice', position: 'Agree', communityColor: '#000', avatarUrl: null },
      { name: 'Bob', position: 'Disagree', communityColor: '#000', avatarUrl: null },
    ],
    href: `/space/s/claim-${id}?debate=${id}`,
    spaceId: `space-${id}`,
  };
}

describe('ClaimDebatePage', () => {
  // Parity C6: Related debates must never repeat the debate on the left.
  it('tells Related debates which debate leads, so it leaves that one out', () => {
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    expect(relatedDebates.args.at(-1)).toMatchObject({ leadDebateId: 'lead', spaceId: 's' });
  });

  // A static import: at launch the server sends the page itself, which hydrates as it is.
  it('server-renders and hydrates with no recoverable errors', async () => {
    const page = () => (
      <Provider store={createStore()}>
        <ClaimDebatePage claimId="c" spaceId="s" />
      </Provider>
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(page());
    expect(container.querySelector('[data-claim-page]')).not.toBeNull();
    expect(container.querySelector('[data-testid="left-card"]')).not.toBeNull();
    document.body.appendChild(container);
    const recoverable = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, page(), { onRecoverableError: recoverable });
    });
    expect(recoverable).not.toHaveBeenCalled();
    act(() => root?.unmount());
    container.remove();
  });

  // The lead's stills wait on a linked debate for their order: its read and stills start with the page.
  it("starts the linked debate's read and stills with the page", () => {
    search.current = 'debate=lead';
    pageData.current = { ...LOADED, left: null };
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    expect(debateReads).toContainEqual(['lead', true]);
    for (const slot of [1, 2]) {
      expect(preloads).toContainEqual([
        expect.stringMatching(new RegExp(`lead.*speaker_still_slot_${slot}`)),
        { as: 'image', fetchPriority: 'high' },
      ]);
    }
    pageData.current = null;
  });

  it('reads no debate up front when the link names none', () => {
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    expect(debateReads.every(([, enabled]) => !enabled)).toBe(true);
    expect(preloads).toEqual([]);
  });

  // Preston, 9 Dec: full screen from the claim page is the prototype's viewer, as from Explore.
  it("opens the lead debate's full screen as the viewer, stepping on through Related debates and closing back here", () => {
    relatedDebates.current = [relatedDebate('d1'), relatedDebate('d2')];
    window.history.replaceState(null, '', '/space/s/c?debate=lead');
    render(<ClaimDebatePage claimId="c" spaceId="s" />);

    expect(fireEvent.click(screen.getByText('Full screen'))).toBe(false);
    const pushed = new URL(routerPush.mock.calls[0]?.[0] as string, 'https://geo.test');
    expect(pushed.pathname).toBe('/space/s/lead');
    expect(readFullscreenQueue(pushed.searchParams.get(FULLSCREEN_QUEUE_PARAM))).toMatchObject({
      source: 'claim',
      feed: null,
      returnHref: '/space/s/c?debate=lead',
      entries: [
        { debateId: 'lead', spaceId: 's' },
        { debateId: 'd1', spaceId: 'space-d1', closeHref: '/space/s/claim-d1?debate=d1' },
        { debateId: 'd2', spaceId: 'space-d2', closeHref: '/space/s/claim-d2?debate=d2' },
      ],
    });
    // Close on the lead goes Back here; on a Related debate, to that debate's page.
    expect(readFullscreenQueue(pushed.searchParams.get(FULLSCREEN_QUEUE_PARAM))?.entries[0]).not.toHaveProperty(
      'closeHref'
    );
    window.history.replaceState(null, '', '/');
  });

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

  // GEO-3974 round 8: the Topic page's Recent debates carousel, titled "Related debates".
  it('draws Related debates as the Topic page carousel, with a heading and labelled arrows', () => {
    relatedDebates.current = [relatedDebate('d1'), relatedDebate('d2')];
    render(<ClaimDebatePage claimId="c" spaceId="s" />);

    const section = screen.getByRole('region', { name: 'Related debates' });
    expect(section).toHaveAttribute('id', 'related-debates');
    expect(screen.getByRole('heading', { level: 2, name: 'Related debates' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scroll debates left' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scroll debates right' })).toBeInTheDocument();
    const card = screen.getByRole('link', { name: 'Watch debate: Claim d1' });
    expect(card).toHaveAttribute('href', '/space/s/claim-d1?debate=d1');
    expect(card).toHaveAttribute('data-geo-analytics-label', 'Claim page related debate');
    expect(section.querySelectorAll('[data-debate-gallery-card]')).toHaveLength(2);
  });

  // GEO-3993: Topics, Sources and More claims follow Related debates, in the same column. The page's
  // bottom padding is on the box around both, which starts under the columns and only grows: on the
  // sections, an empty sections box was pushed off screen when Related debates landed (CLS 0.023).
  it('puts the lower sections after Related debates, in its column, both inside the bottom padding', () => {
    relatedDebates.current = [relatedDebate('d1')];
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    const related = screen.getByRole('region', { name: 'Related debates' });
    const sections = screen.getByTestId('claim-page-sections');
    expect(related.nextElementSibling).toBe(sections);
    expect(sections).toHaveClass('max-w-[1124px]', '@max-[840px]/claimpage:max-w-[520px]');
    expect(sections).not.toHaveClass('pb-[clamp(48px,7cqw,100px)]');
    expect(related).not.toHaveClass('pb-[clamp(48px,7cqw,100px)]');
    const padded = related.parentElement as HTMLElement;
    expect(padded).toBe(sections.parentElement);
    expect(padded).toHaveClass('pb-[clamp(48px,7cqw,100px)]', '@max-[840px]/claimpage:pb-10');
    expect(padded.previousElementSibling).toHaveClass('grid', 'grid-cols-2');
  });

  it('puts the lower sections right after the columns when there are no Related debates', () => {
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    const sections = screen.getByTestId('claim-page-sections');
    expect(sections.previousElementSibling).toBeNull();
    expect(sections.parentElement?.previousElementSibling).toHaveClass('grid', 'grid-cols-2');
    expect(sections.parentElement?.previousElementSibling).not.toHaveClass('mb-12');
  });

  // Drawn before Related debates, the sections were pushed down by it.
  it('holds the lower sections until Related debates has settled', () => {
    pageData.current = { title: 'A claim', left: null, isLeftMissing: false };
    try {
      const { rerender } = render(<ClaimDebatePage claimId="c" spaceId="s" />);
      expect(screen.getByTestId('claim-page-sections')).toHaveAttribute('data-above-settled', 'false');
      relatedDebates.settled = true;
      rerender(<ClaimDebatePage claimId="c" spaceId="s" />);
      expect(screen.getByTestId('claim-page-sections')).toHaveAttribute('data-above-settled', 'true');
    } finally {
      pageData.current = null;
    }
  });

  // With no lead debate the page has no Related debates to wait for.
  it('does not hold the lower sections when the claim has no debate to lead with', () => {
    pageData.current = { title: 'A claim', left: null, isLeftMissing: true };
    try {
      render(<ClaimDebatePage claimId="c" spaceId="s" />);
      expect(screen.getByTestId('claim-page-sections')).toHaveAttribute('data-above-settled', 'true');
    } finally {
      pageData.current = null;
    }
  });

  it('draws no Related debates section when there are none', () => {
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    expect(screen.queryByRole('region', { name: 'Related debates' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Related debates' })).toBeNull();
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
