'use client';

import * as React from 'react';

import cx from 'classnames';

import { speakerStillContentUrl } from '~/core/debates/speaker-still';
import { type ExploreFeedItem, type ExploreFeedRow, toExploreFeedItem } from '~/core/explore/explore-card-item';
import { spaceLabel, useSpaceLabels } from '~/core/hooks/use-space-labels';
import { ID } from '~/core/id';

import { ExploreFeedCard } from '~/partials/explore/explore-feed-card';

/**
 * Where a rail arrow scrolls to: the next tile's left edge past the current position, or the
 * previous one before it, clamped to the scroll range (the prototype's `pageRelated`). `stops` are
 * the tiles' offsets from the first tile, already clamped to `end`. The 2px slack keeps a position
 * rounded a pixel short of a stop from stepping to that same stop.
 */
export function railStop(direction: -1 | 1, stops: readonly number[], position: number, end: number): number {
  if (direction > 0) return stops.find(stop => stop > position + 2) ?? end;
  for (let index = stops.length - 1; index >= 0; index -= 1) {
    if (stops[index] < position - 2) return stops[index];
  }
  return 0;
}

export type RailArrows = { overflows: boolean; atStart: boolean; atEnd: boolean };

/** The arrows' state from the scroller's geometry: hidden with nothing to scroll, disabled at either end. */
export function railArrows({
  scrollLeft,
  scrollWidth,
  clientWidth,
}: {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}): RailArrows {
  const end = scrollWidth - clientWidth;
  return { overflows: end > 1, atStart: scrollLeft <= 1, atEnd: scrollLeft >= end - 1 };
}

/** Within one rail width of the end: time to load the next page, so it is there before the reader is. */
export function railNearEnd({
  scrollLeft,
  scrollWidth,
  clientWidth,
}: {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}): boolean {
  return scrollLeft + 2 * clientWidth >= scrollWidth - 1;
}

const TILE_SELECTOR = '[data-claim-rail-tile]';

/**
 * A tile's stills by their durable routes — the very URLs its player paints once the debate loads,
 * so they are one fetch either way. The rail is below the fold: a tile only mounts its player once
 * it is on screen, and waiting for the debate to resolve its stills left it a grey box while the
 * reader looked at it (the prototype's tiles show their stills at once). A debate cut before stills
 * existed 404s here and stays the grey it would have been anyway.
 */
export function withRailStills(item: ExploreFeedItem): ExploreFeedItem {
  if (item.debatePosters) return item;
  const debateId = ID.hexToUuid(item.entityId);
  return {
    ...item,
    debatePosters: { slot1: speakerStillContentUrl(debateId, 1), slot2: speakerStillContentUrl(debateId, 2) },
  };
}

/** How many tiles, from the first, start at most one rail-width past the visible end. */
export function railStillsReach(tileLefts: readonly number[], scrollLeft: number, clientWidth: number): number {
  const limit = scrollLeft + 2 * clientWidth;
  let reach = 0;
  while (reach < tileLefts.length && tileLefts[reach] < limit) reach += 1;
  return reach;
}

/**
 * "Debates “<claim>”": the claim's other debates under the claim page (GEO-3974), as the Explore
 * debate card without its meta row or heading — the section's heading names the claim once. A row
 * that scrolls sideways with arrows that step a tile at a time (hidden when nothing overflows,
 * disabled at the ends), and arrow keys on the focused rail. Every tile is tap-to-play, so playing
 * one stops the left card or any other tile: one debate plays at a time in the app.
 *
 * Copy and metrics from the prototype's `.related-section` (guest.css, app.js `renderRelated`).
 */
export function ClaimDebatesRail({
  claimName,
  rows,
  hasNextPage,
  isFetchingNextPage,
  loadError = false,
  fetchNextPage,
}: {
  claimName: string;
  /** The claim's debates, in Best order, without the one on the left. */
  rows: readonly ExploreFeedRow[];
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  /**
   * A page failed. Scrolling no longer loads — every scroll frame near the end would start the
   * query's refetch again, cancelling the last — and the row ends with a Retry instead.
   */
  loadError?: boolean;
  fetchNextPage: () => void;
}) {
  const headingId = React.useId();
  const railId = React.useId();
  const scrollerRef = React.useRef<HTMLDivElement | null>(null);
  const [arrows, setArrows] = React.useState<RailArrows>({ overflows: false, atStart: true, atEnd: true });

  const spaceIds = React.useMemo(() => [...new Set(rows.map(row => row.spaceId))], [rows]);
  const { labelsById } = useSpaceLabels(spaceIds);
  // Tiles whose stills load ahead of their player: none until the rail is within a screen of the
  // window, then those up to a rail-width past what shows (growing as the rail scrolls), so the
  // stills are in hand when a tile arrives without the whole row competing with the page above.
  const hasRows = rows.length > 0;
  const sectionRef = React.useRef<HTMLElement | null>(null);
  const [railNear, setRailNear] = React.useState(false);
  const [stillsReach, setStillsReach] = React.useState(0);
  React.useEffect(() => {
    const section = sectionRef.current;
    if (!section || railNear || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) setRailNear(true);
      },
      { rootMargin: '0px 0px 100% 0px' }
    );
    observer.observe(section);
    return () => observer.disconnect();
    // `hasRows`: the section only mounts with rows.
  }, [railNear, hasRows]);

  const items = React.useMemo(
    () =>
      rows.map((row, index) => {
        const item = toExploreFeedItem(row, spaceLabel(labelsById, row.spaceId));
        return railNear && index < stillsReach ? withRailStills(item) : item;
      }),
    [labelsById, rows, railNear, stillsReach]
  );

  // Read in the scroll handler, which is attached once.
  const loadMoreRef = React.useRef({ hasNextPage, isFetchingNextPage, loadError, fetchNextPage });
  React.useEffect(() => {
    loadMoreRef.current = { hasNextPage, isFetchingNextPage, loadError, fetchNextPage };
  });

  React.useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    let frame = 0;
    const measure = () => {
      frame = 0;
      const geometry = {
        scrollLeft: scroller.scrollLeft,
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
      };
      const reach = railStillsReach(
        Array.from(scroller.querySelectorAll<HTMLElement>(TILE_SELECTOR), tile => tile.offsetLeft),
        scroller.scrollLeft,
        scroller.clientWidth
      );
      setStillsReach(current => Math.max(current, reach));
      const next = railArrows(geometry);
      setArrows(current =>
        current.overflows === next.overflows && current.atStart === next.atStart && current.atEnd === next.atEnd
          ? current
          : next
      );
      const more = loadMoreRef.current;
      if (more.hasNextPage && !more.isFetchingNextPage && !more.loadError && railNearEnd(geometry)) {
        more.fetchNextPage();
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };

    measure();
    scroller.addEventListener('scroll', schedule, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(scroller);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', schedule);
      observer?.disconnect();
    };
    // Re-measure when tiles are added: a new page changes the scroll width without a resize.
  }, [hasRows, rows.length, hasNextPage, isFetchingNextPage, loadError]);

  const step = React.useCallback((direction: -1 | 1) => {
    const scroller = scrollerRef.current;
    const first = scroller?.querySelector<HTMLElement>(TILE_SELECTOR);
    if (!scroller || !first) return;
    const end = scroller.scrollWidth - scroller.clientWidth;
    const firstLeft = first.getBoundingClientRect().left;
    const stops = Array.from(scroller.querySelectorAll<HTMLElement>(TILE_SELECTOR), tile =>
      Math.min(end, Math.round(tile.getBoundingClientRect().left - firstLeft))
    );
    const reduceMotion =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({
      left: railStop(direction, stops, scroller.scrollLeft, end),
      behavior: reduceMotion ? 'instant' : 'smooth',
    });
  }, []);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Only the rail itself: a key pressed on a tile's control (a slider, a pill) is that control's.
    if (event.target !== event.currentTarget) return;
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    step(event.key === 'ArrowRight' ? 1 : -1);
  };

  if (!hasRows) return null;

  return (
    <section
      ref={sectionRef}
      aria-labelledby={headingId}
      className={cx(
        'mx-auto w-[calc(100%-2*var(--gutter))] max-w-[1124px] pt-8 pb-[clamp(48px,7cqw,100px)] [--gutter:clamp(18px,3.35cqw,40px)]',
        'min-h-[min(85dvh,900px)]',
        '@max-[840px]/claimpage:min-h-0 @max-[840px]/claimpage:max-w-[520px] @max-[840px]/claimpage:pt-6 @max-[840px]/claimpage:pb-10 @max-[840px]/claimpage:[--gutter:16px]',
        '@max-[380px]/claimpage:[--gutter:9px]'
      )}
    >
      <header className="mb-3 flex min-h-9 items-center justify-between gap-[18px] @max-[840px]/claimpage:mb-[7px] @max-[840px]/claimpage:gap-2.5">
        <h2
          id={headingId}
          title={claimName}
          className="m-0 flex min-w-0 items-baseline gap-[.24em] text-[clamp(18px,1.95cqw,23px)] leading-[1.2] font-[580] tracking-[-0.04em] text-[#585858]"
        >
          <span>Debates</span>{' '}
          <span className="flex max-w-[min(34ch,100%)] min-w-0 text-[#151515]">
            “<span className="min-w-0 truncate">{claimName}</span>”
          </span>
        </h2>
        {arrows.overflows ? (
          <div
            role="group"
            aria-label="Browse other debates"
            className="flex flex-none gap-3 @max-[840px]/claimpage:gap-1.5"
          >
            <RailArrow direction={-1} railId={railId} disabled={arrows.atStart} onStep={step} />
            <RailArrow direction={1} railId={railId} disabled={arrows.atEnd} onStep={step} />
          </div>
        ) : null}
      </header>

      <div
        id={railId}
        ref={scrollerRef}
        role="region"
        aria-labelledby={headingId}
        tabIndex={0}
        onKeyDown={onKeyDown}
        className={cx(
          'relative flex snap-x snap-mandatory items-start gap-6 overflow-x-auto overscroll-x-contain pt-2 pb-6',
          '[scrollbar-width:none] @max-[840px]/claimpage:gap-4 [&::-webkit-scrollbar]:hidden'
        )}
      >
        {items.map((item, index) => (
          <div
            key={item.entityId}
            data-claim-rail-tile=""
            className={cx(
              'min-w-0 flex-none basis-[min(396px,86cqw)] snap-start',
              '@max-[380px]/claimpage:basis-[clamp(86cqw,300px,calc(100cqw-18px))]',
              // The prototype's `.related-card`: a tighter card than the feed's.
              '[&_[data-debate-card-surface]]:rounded-[18px] [&_[data-debate-card-surface]]:p-[var(--card-pad)] [&_[data-debate-card-surface]]:[--card-pad:14px]',
              '@max-[380px]/claimpage:[&_[data-debate-card-surface]]:[--card-pad:11px]',
              '[&_[data-debate-card-media]]:rounded-[15px]'
            )}
          >
            <ExploreFeedCard
              item={item}
              listId="claim_page_rail"
              itemPosition={index + 1}
              look="explore"
              compactDebateChrome
              hideDebateTitle
              // Stills handed over before the tile is on screen must not queue ahead of the page's debate.
              debatePosterPriority="low"
              // An unwatchable debate falls back to the generic card, still headed: it must not
              // link to this same claim page (and write Explore's return marker from here).
              titleLinked={false}
              hideJoinButton
            />
          </div>
        ))}
        {/* Only while there is more to load: `loadError` is also a failed background refetch. */}
        {loadError && hasNextPage ? (
          <p className="m-0 flex flex-none items-center gap-2 self-center px-2 text-[14px] text-[#606060]">
            Couldn't load more debates.
            <button
              type="button"
              onClick={fetchNextPage}
              className="font-medium text-[#151515] underline underline-offset-2"
            >
              Retry
            </button>
          </p>
        ) : null}
      </div>
    </section>
  );
}

function RailArrow({
  direction,
  railId,
  disabled,
  onStep,
}: {
  direction: -1 | 1;
  railId: string;
  disabled: boolean;
  onStep: (direction: -1 | 1) => void;
}) {
  const label = direction < 0 ? 'Previous debates' : 'Next debates';
  return (
    <button
      type="button"
      aria-controls={railId}
      aria-label={label}
      disabled={disabled}
      onClick={() => onStep(direction)}
      data-geo-analytics-label={label}
      data-geo-analytics-intent="claim_debates_rail_step"
      className={cx(
        'grid size-9 place-items-center rounded-full bg-[#151515] text-white transition-[background-color,transform] duration-[140ms]',
        'enabled:active:scale-[.94] disabled:cursor-default disabled:bg-[#ececec] motion-reduce:transition-none pointer-coarse:size-11'
      )}
    >
      <svg
        viewBox="0 0 20 20"
        aria-hidden="true"
        className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"
      >
        <path d={direction < 0 ? 'm12.5 4-6 6 6 6' : 'm7.5 4 6 6-6 6'} />
      </svg>
    </button>
  );
}
