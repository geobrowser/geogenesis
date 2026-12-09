import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import type { ExploreFeedRow } from '~/core/explore/explore-card-item';

import { ClaimDebatesRail, railArrows, railNearEnd, railStillsReach, railStop } from './claim-debates-rail';

const cardProps = vi.fn();
vi.mock('~/partials/explore/explore-feed-card', () => ({
  ExploreFeedCard: (props: { item: { entityId: string } }) => {
    cardProps(props);
    return <article data-testid="tile">{props.item.entityId}</article>;
  },
}));
vi.mock('~/core/hooks/use-space-labels', () => ({
  useSpaceLabels: () => ({ labelsById: new Map() }),
  spaceLabel: () => undefined,
}));

/** The scroller (the section around it is a region by its heading too). */
const rail = () => document.querySelector<HTMLElement>('[role="region"][tabindex="0"]') as HTMLElement;

function row(id: string): ExploreFeedRow {
  return {
    entityId: id,
    spaceId: '11111111111111111111111111111111',
    types: [{ id: DEBATE_TYPE_ID, name: 'Debate' }],
    createdAtSec: 0,
    title: id,
    description: null,
    imageUrl: null,
    recordingUrls: [],
    debateVideoUrls: [],
    debateClaim: null,
    commentCount: 0,
  } as unknown as ExploreFeedRow;
}

describe('railStop', () => {
  const stops = [0, 420, 840, 1000];

  it('steps to the next tile past the position, else the end', () => {
    expect(railStop(1, stops, 0, 1000)).toBe(420);
    expect(railStop(1, stops, 419, 1000)).toBe(840);
    expect(railStop(1, stops, 1000, 1000)).toBe(1000);
  });

  it('steps back to the tile before the position, else the start', () => {
    expect(railStop(-1, stops, 840, 1000)).toBe(420);
    expect(railStop(-1, stops, 421, 1000)).toBe(0);
    expect(railStop(-1, stops, 0, 1000)).toBe(0);
  });
});

describe('railArrows', () => {
  it('hides the arrows when nothing overflows', () => {
    expect(railArrows({ scrollLeft: 0, scrollWidth: 800, clientWidth: 800 }).overflows).toBe(false);
  });

  it('disables each arrow at its end', () => {
    expect(railArrows({ scrollLeft: 0, scrollWidth: 2000, clientWidth: 800 })).toEqual({
      overflows: true,
      atStart: true,
      atEnd: false,
    });
    expect(railArrows({ scrollLeft: 1200, scrollWidth: 2000, clientWidth: 800 })).toEqual({
      overflows: true,
      atStart: false,
      atEnd: true,
    });
  });
});

describe('railNearEnd', () => {
  it('is within one rail width of the end', () => {
    expect(railNearEnd({ scrollLeft: 0, scrollWidth: 4000, clientWidth: 800 })).toBe(false);
    expect(railNearEnd({ scrollLeft: 2400, scrollWidth: 4000, clientWidth: 800 })).toBe(true);
  });
});

describe('railStillsReach', () => {
  it('counts the tiles starting within one rail width past the visible end', () => {
    expect(railStillsReach([0, 420, 840, 1260, 1680], 0, 600)).toBe(3);
    expect(railStillsReach([0, 420, 840, 1260, 1680], 420, 600)).toBe(4);
    expect(railStillsReach([], 0, 600)).toBe(0);
  });
});

describe('ClaimDebatesRail', () => {
  let geometry = { scrollWidth: 0, clientWidth: 0 };
  beforeEach(() => {
    cardProps.mockReset();
    geometry = { scrollWidth: 0, clientWidth: 0 };
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(() => geometry.scrollWidth);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => geometry.clientWidth);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const props = { hasNextPage: false, isFetchingNextPage: false, fetchNextPage: () => {} };

  it('draws nothing without other debates', () => {
    const { container } = render(<ClaimDebatesRail claimName="AI will" rows={[]} {...props} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('heads the rail with the claim in quotes and draws each debate as a headless explore card', () => {
    render(<ClaimDebatesRail claimName="AI will make people lonelier" rows={[row('a'), row('b')]} {...props} />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Debates “AI will make people lonelier”');
    expect(screen.getAllByTestId('tile').map(tile => tile.textContent)).toEqual(['a', 'b']);
    expect(cardProps).toHaveBeenCalledWith(
      // `titleLinked: false`: an unwatchable debate's fallback card keeps a heading, which must not
      // link back to this same claim page.
      expect.objectContaining({ look: 'explore', compactDebateChrome: true, hideDebateTitle: true, titleLinked: false })
    );
    // jsdom lays nothing out, so nothing overflows: no arrows.
    expect(screen.queryByRole('button', { name: 'Next debates' })).toBeNull();
  });

  it('hands tiles their stills once the rail nears the window, so they are not grey on arrival', () => {
    let near: IntersectionObserverCallback = () => {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          near = callback;
        }
        observe() {}
        disconnect() {}
      }
    );
    geometry = { scrollWidth: 2000, clientWidth: 800 };
    const id = 'ab'.repeat(16);
    const posters = () =>
      (cardProps.mock.lastCall?.[0] as { item: { debatePosters?: { slot1: string } } }).item.debatePosters;
    render(<ClaimDebatesRail claimName="C" rows={[row(id)]} {...props} />);
    expect(posters()).toBeUndefined();

    act(() => near([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(posters()?.slot1).toMatch(/\/debates\/abab[0-9a-f]+\/media\/artifacts\/speaker_still_slot_1\/content$/);
    // Ahead of the tile being on screen, so behind the page's own debate in the queue.
    expect(cardProps.mock.lastCall?.[0]).toMatchObject({ debatePosterPriority: 'low' });
  });

  it('shows the arrows when the row overflows, Previous disabled at the start', () => {
    geometry = { scrollWidth: 2000, clientWidth: 800 };
    render(<ClaimDebatesRail claimName="C" rows={[row('a'), row('b'), row('c')]} {...props} />);
    expect(screen.getByRole('button', { name: 'Previous debates' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next debates' })).toBeEnabled();
  });

  it('steps a tile with the arrow keys on the focused rail', () => {
    geometry = { scrollWidth: 2000, clientWidth: 800 };
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo as unknown as HTMLElement['scrollTo'];
    render(<ClaimDebatesRail claimName="C" rows={[row('a'), row('b')]} {...props} />);
    const scroller = rail();
    fireEvent.keyDown(scroller, { key: 'ArrowRight' });
    expect(scrollTo).toHaveBeenCalledTimes(1);
    // A key on a control inside a tile is that control's.
    fireEvent.keyDown(screen.getAllByTestId('tile')[0], { key: 'ArrowRight' });
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('loads the next page once the reader nears the end', () => {
    geometry = { scrollWidth: 1200, clientWidth: 800 };
    const fetchNextPage = vi.fn();
    render(
      <ClaimDebatesRail
        claimName="C"
        rows={[row('a'), row('b')]}
        hasNextPage
        isFetchingNextPage={false}
        fetchNextPage={fetchNextPage}
      />
    );
    expect(fetchNextPage).toHaveBeenCalled();
  });

  it('does not load while a page is loading or when there is none', () => {
    geometry = { scrollWidth: 1200, clientWidth: 800 };
    const fetchNextPage = vi.fn();
    const { rerender } = render(
      <ClaimDebatesRail claimName="C" rows={[row('a')]} hasNextPage isFetchingNextPage fetchNextPage={fetchNextPage} />
    );
    rerender(
      <ClaimDebatesRail
        claimName="C"
        rows={[row('a')]}
        hasNextPage={false}
        isFetchingNextPage={false}
        fetchNextPage={fetchNextPage}
      />
    );
    act(() => {
      fireEvent.scroll(rail());
    });
    expect(fetchNextPage).not.toHaveBeenCalled();
  });

  it('stops loading on scroll after a failed page and offers Retry instead', () => {
    geometry = { scrollWidth: 1200, clientWidth: 800 };
    const fetchNextPage = vi.fn();
    render(
      <ClaimDebatesRail
        claimName="C"
        rows={[row('a'), row('b')]}
        hasNextPage
        isFetchingNextPage={false}
        loadError
        fetchNextPage={fetchNextPage}
      />
    );
    act(() => {
      fireEvent.scroll(rail());
      fireEvent.scroll(rail());
    });
    expect(fetchNextPage).not.toHaveBeenCalled();
    expect(screen.getByText("Couldn't load more debates.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('offers no Retry for a failed refetch when every debate is already loaded', () => {
    render(
      <ClaimDebatesRail
        claimName="C"
        rows={[row('a'), row('b')]}
        hasNextPage={false}
        isFetchingNextPage={false}
        loadError
        fetchNextPage={vi.fn()}
      />
    );
    expect(screen.queryByText("Couldn't load more debates.")).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });
});
