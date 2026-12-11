import { act, cleanup, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { requestFeedPlayback, useFeedPlayingCard } from './feed-playing-card';

// The viewport is 844 tall under a 44px navbar, so its middle is at 444.
const MIDDLE = 444;

/** A card whose centre sits `offset` px below the middle of the screen. */
function Card({
  id,
  offset,
  candidate,
  onScreen = true,
  head,
}: {
  id: string;
  offset: number;
  candidate: boolean;
  onScreen?: boolean;
  /** The feed scope's `--app-head-height`. */
  head?: string;
}) {
  const [element, setElement] = React.useState<HTMLDivElement | null>(null);
  if (element && head) element.style.setProperty('--app-head-height', head);
  if (element) {
    element.getBoundingClientRect = () =>
      ({ top: MIDDLE + offset - 100, height: 200, bottom: MIDDLE + offset + 100 }) as DOMRect;
  }
  const playing = useFeedPlayingCard(id, element, candidate, onScreen);
  return <div ref={setElement} data-testid={id} data-playing={String(playing)} />;
}

const playing = (id: string) => screen.getByTestId(id).getAttribute('data-playing');

function scrollTo(next: React.ReactElement, rerender: (ui: React.ReactElement) => void) {
  rerender(next);
  act(() => {
    window.dispatchEvent(new Event('scroll'));
  });
}

beforeEach(() => {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
  // Run the scroll handler's frame at once.
  window.requestAnimationFrame = (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  };
});

afterEach(cleanup);

describe('useFeedPlayingCard', () => {
  it('plays only the candidate nearest the middle of the screen when two qualify', () => {
    render(
      <>
        <Card id="leaving" offset={-300} candidate />
        <Card id="arriving" offset={120} candidate />
      </>
    );
    expect(playing('arriving')).toBe('true');
    expect(playing('leaving')).toBe('false');
  });

  // Explore's redesign sets the head to its own (204px here): the middle moves down to 524.
  it("finds the middle under the feed's head, as the snap does", () => {
    render(
      <>
        <Card id="under-navbar" offset={0} candidate head="204px" />
        <Card id="under-head" offset={70} candidate head="204px" />
      </>
    );
    expect(playing('under-head')).toBe('true');
    expect(playing('under-navbar')).toBe('false');
  });

  it('plays a lone candidate wherever it is, and nothing that is not one', () => {
    render(
      <>
        <Card id="only" offset={-300} candidate />
        <Card id="out" offset={0} candidate={false} />
      </>
    );
    expect(playing('only')).toBe('true');
    expect(playing('out')).toBe('false');
  });

  it('hands playback over as the scroll brings the next card to the middle', () => {
    const { rerender } = render(
      <>
        <Card id="first" offset={0} candidate />
        <Card id="second" offset={500} candidate />
      </>
    );
    expect(playing('first')).toBe('true');

    scrollTo(
      <>
        <Card id="first" offset={-420} candidate />
        <Card id="second" offset={80} candidate />
      </>,
      rerender
    );
    expect(playing('second')).toBe('true');
    expect(playing('first')).toBe('false');
  });

  it('keeps the current card while the other is only slightly nearer the middle', () => {
    const { rerender } = render(
      <>
        <Card id="first" offset={0} candidate />
        <Card id="second" offset={500} candidate />
      </>
    );
    scrollTo(
      <>
        <Card id="first" offset={-250} candidate />
        <Card id="second" offset={240} candidate />
      </>,
      rerender
    );
    expect(playing('first')).toBe('true');
    expect(playing('second')).toBe('false');
  });

  it('passes playback to the other candidate the moment the playing card stops being one', () => {
    const { rerender } = render(
      <>
        <Card id="first" offset={0} candidate />
        <Card id="second" offset={300} candidate />
      </>
    );
    expect(playing('first')).toBe('true');
    rerender(
      <>
        <Card id="first" offset={0} candidate={false} />
        <Card id="second" offset={300} candidate />
      </>
    );
    expect(playing('first')).toBe('false');
    expect(playing('second')).toBe('true');
  });

  it('lets go when the playing card unmounts', () => {
    const { rerender } = render(
      <>
        <Card id="first" offset={0} candidate />
        <Card id="second" offset={300} candidate />
      </>
    );
    rerender(<Card id="second" offset={300} candidate />);
    expect(playing('second')).toBe('true');
  });

  it('plays at most one card at every frame of a fling through five', () => {
    const feed = (shift: number) => (
      <>
        {[0, 1, 2, 3, 4].map(index => {
          const offset = index * 520 - shift;
          // In view enough to be a candidate while its centre is within ~1.5 cards of the middle.
          return <Card key={index} id={`card-${index}`} offset={offset} candidate={Math.abs(offset) < 600} />;
        })}
      </>
    );
    const { rerender } = render(feed(0));
    for (let shift = 0; shift <= 2080; shift += 40) {
      scrollTo(feed(shift), rerender);
      const players = [0, 1, 2, 3, 4].filter(index => playing(`card-${index}`) === 'true');
      expect(players.length).toBeLessThanOrEqual(1);
    }
    // At rest on the last card, it is the one playing.
    expect(playing('card-4')).toBe('true');
  });

  it('gives an exact tie to the card first in the page, whichever put itself forward first', () => {
    const feed = (holder: boolean, upper: boolean) => (
      <>
        <Card id="upper" offset={-200} candidate={upper} />
        <Card id="holder" offset={0} candidate={holder} />
        <Card id="lower" offset={200} candidate />
      </>
    );
    const { rerender } = render(feed(true, false));
    rerender(feed(true, true));
    expect(playing('holder')).toBe('true');
    rerender(feed(false, true));
    expect(playing('upper')).toBe('true');
    expect(playing('lower')).toBe('false');
  });

  describe('a press (GEO-3967)', () => {
    it('plays the pressed card at once when it is a candidate, though the other is nearer the middle', () => {
      render(
        <>
          <Card id="upper" offset={-40} candidate />
          <Card id="lower" offset={300} candidate />
        </>
      );
      expect(playing('upper')).toBe('true');
      act(() => requestFeedPlayback('lower'));
      expect(playing('lower')).toBe('true');
      expect(playing('upper')).toBe('false');
    });

    it('plays a pressed card as soon as it becomes a candidate, though the other is still nearer', () => {
      const { rerender } = render(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={480} candidate={false} />
        </>
      );
      act(() => requestFeedPlayback('lower'));
      expect(playing('upper')).toBe('true');
      // The press's own scroll brings it in; the card above is still nearer the middle.
      scrollTo(
        <>
          <Card id="upper" offset={-150} candidate />
          <Card id="lower" offset={330} candidate />
        </>,
        rerender
      );
      expect(playing('lower')).toBe('true');
      expect(playing('upper')).toBe('false');
    });

    it('holds the pressed card while it is a candidate, then the middle decides again', () => {
      const { rerender } = render(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={300} candidate />
        </>
      );
      act(() => requestFeedPlayback('lower'));
      expect(playing('lower')).toBe('true');
      rerender(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={300} candidate={false} />
        </>
      );
      expect(playing('upper')).toBe('true');
      // Back in view: no longer pressed, so the card nearer the middle keeps playing.
      rerender(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={300} candidate />
        </>
      );
      expect(playing('upper')).toBe('true');
      expect(playing('lower')).toBe('false');
    });

    it('is forgotten when the pressed card leaves the screen before it gets there', () => {
      const { rerender } = render(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={480} candidate={false} />
        </>
      );
      act(() => requestFeedPlayback('lower'));
      rerender(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={480} candidate={false} onScreen={false} />
        </>
      );
      rerender(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={200} candidate />
        </>
      );
      expect(playing('upper')).toBe('true');
    });

    it('does not block anyone once the pressed card unmounts', () => {
      const { rerender } = render(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={300} candidate />
          <Card id="third" offset={700} candidate={false} />
        </>
      );
      act(() => requestFeedPlayback('lower'));
      expect(playing('lower')).toBe('true');
      rerender(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="third" offset={700} candidate={false} />
        </>
      );
      expect(playing('upper')).toBe('true');
      // A new card under the same name is not the pressed one.
      rerender(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={300} candidate />
        </>
      );
      expect(playing('upper')).toBe('true');
    });

    it('is forgotten when the pressed card unmounts before it becomes a candidate', () => {
      const tree = (lower: boolean) => (
        <>
          <Card id="upper" offset={0} candidate />
          {lower ? <Card id="lower" offset={300} candidate={false} /> : null}
        </>
      );
      const { rerender } = render(tree(true));
      act(() => requestFeedPlayback('lower'));
      rerender(tree(false));
      // Even a card that comes back under the same name was never pressed.
      rerender(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={300} candidate />
        </>
      );
      expect(playing('upper')).toBe('true');
    });

    it("ends when the viewer scrolls by hand, but not with the press's own scroll", () => {
      const { rerender } = render(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={300} candidate />
        </>
      );
      act(() => requestFeedPlayback('lower'));
      // The press's smooth scroll: scroll events with no gesture.
      scrollTo(
        <>
          <Card id="upper" offset={-60} candidate />
          <Card id="lower" offset={240} candidate />
        </>,
        rerender
      );
      expect(playing('lower')).toBe('true');
      // The viewer swipes back up: the card nearer the middle takes over.
      act(() => {
        window.dispatchEvent(new Event('touchmove'));
      });
      scrollTo(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={300} candidate />
        </>,
        rerender
      );
      expect(playing('upper')).toBe('true');
      expect(playing('lower')).toBe('false');
    });

    it('ends with a scroll key, but not with a key that does not scroll', () => {
      const { rerender } = render(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={300} candidate />
        </>
      );
      act(() => requestFeedPlayback('lower'));
      // A letter typed somewhere, then a scroll the viewer did not make: the press holds.
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
      });
      scrollTo(
        <>
          <Card id="upper" offset={-10} candidate />
          <Card id="lower" offset={290} candidate />
        </>,
        rerender
      );
      expect(playing('lower')).toBe('true');
      // Page Up moves the page by hand: the card nearer the middle takes over.
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp' }));
      });
      scrollTo(
        <>
          <Card id="upper" offset={0} candidate />
          <Card id="lower" offset={300} candidate />
        </>,
        rerender
      );
      expect(playing('upper')).toBe('true');
      expect(playing('lower')).toBe('false');
    });

    it('keeps the press at the end of the feed when a wheel gesture moves nothing', () => {
      render(
        <>
          <Card id="upper" offset={-100} candidate />
          <Card id="lower" offset={300} candidate />
        </>
      );
      act(() => requestFeedPlayback('lower'));
      act(() => {
        window.dispatchEvent(new Event('wheel'));
      });
      expect(playing('lower')).toBe('true');
    });
  });

  // A swipe snaps a claim card into the middle: the debate above shows its footer but not its video.
  it('stops a lone debate once its video is mostly under the navbar, and starts it again when it shows', () => {
    const { rerender } = render(<Card id="debate" offset={0} candidate />);
    expect(playing('debate')).toBe('true');
    // Its bottom at 444 - 480 + 100 = 64: 20 of its 200px show under the 44px navbar (10%).
    scrollTo(<Card id="debate" offset={-480} candidate />, rerender);
    expect(playing('debate')).toBe('false');
    // 90px showing (45%): not enough to start again.
    scrollTo(<Card id="debate" offset={-410} candidate />, rerender);
    expect(playing('debate')).toBe('false');
    // 130px (65%): plays.
    scrollTo(<Card id="debate" offset={-370} candidate />, rerender);
    expect(playing('debate')).toBe('true');
    // 90px again: kept, between the two thresholds.
    scrollTo(<Card id="debate" offset={-410} candidate />, rerender);
    expect(playing('debate')).toBe('true');
  });

  it("measures the card's video, not its footer", () => {
    function CardWithVideo({ offset }: { offset: number }) {
      const [element, setElement] = React.useState<HTMLDivElement | null>(null);
      if (element) {
        const media = element.firstElementChild as HTMLElement;
        // A 400px card whose top 200px is the video.
        element.getBoundingClientRect = () =>
          ({ top: MIDDLE + offset - 200, height: 400, bottom: MIDDLE + offset + 200 }) as DOMRect;
        media.getBoundingClientRect = () =>
          ({ top: MIDDLE + offset - 200, height: 200, bottom: MIDDLE + offset }) as DOMRect;
      }
      const isPlaying = useFeedPlayingCard('card', element, true);
      return (
        <div ref={setElement} data-testid="card" data-playing={String(isPlaying)}>
          <div data-debate-card-media="" />
        </div>
      );
    }
    const { rerender } = render(<CardWithVideo offset={0} />);
    expect(playing('card')).toBe('true');
    // The card is 55% on screen under the navbar, but its video shows 10%.
    scrollTo(<CardWithVideo offset={-380} />, rerender);
    expect(playing('card')).toBe('false');
  });
});
