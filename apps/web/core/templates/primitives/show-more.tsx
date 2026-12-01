'use client';

import * as React from 'react';

import cx from 'classnames';

import type { SectionMoreModel } from '../models';

/** The control's words (GEO-3920). Approved copy: keep them exactly as written. */
export const SHOW_MORE_LABEL = 'Show more';
export const SHOW_MORE_LOADING_LABEL = 'Loading…';
export const SHOW_MORE_ERROR_LABEL = "Couldn't load more. Try again";

type ShowMoreProps = {
  more: SectionMoreModel;
  /** `sources`, `timeline`: names the analytics intent (`show_more_sources`, `retry_show_more_sources`). */
  section: string;
  /** Called just before the read starts, so the section can tell its rows apart from the new ones. */
  onBeforeShowMore?: () => void;
};

/**
 * One press reads the next rows, whatever state the read is in: "Show more" asks, "Loading…" ignores
 * presses (a second read is never queued), and the error copy retries the read that failed.
 *
 * `aria-disabled`, never `disabled`, while loading: a disabled button drops focus to `<body>`, and
 * the section moves focus from here to the first new row when the read lands.
 */
function useShowMorePress({ more, section, onBeforeShowMore }: ShowMoreProps) {
  const { isLoading, isError, onShowMore, onRetry } = more;
  const onClick = React.useCallback(() => {
    if (isLoading) return;
    onBeforeShowMore?.();
    if (isError) onRetry();
    else onShowMore();
  }, [isError, isLoading, onBeforeShowMore, onRetry, onShowMore]);

  return {
    onClick,
    label: isLoading ? SHOW_MORE_LOADING_LABEL : isError ? SHOW_MORE_ERROR_LABEL : SHOW_MORE_LABEL,
    attrs: {
      'aria-disabled': isLoading || undefined,
      'aria-busy': isLoading || undefined,
      'data-geo-analytics-label': 'Template show more',
      'data-geo-analytics-intent': isError ? `retry_show_more_${section}` : `show_more_${section}`,
    },
  };
}

/** A pill under a list, in the podcast show's "Load more episodes" style. Renders nothing once nothing is left. */
export const ShowMoreButton = React.forwardRef<HTMLButtonElement, ShowMoreProps & { className?: string }>(
  function ShowMoreButton({ className, ...props }, ref) {
    const { onClick, label, attrs } = useShowMorePress(props);
    if (!props.more.hasMore) return null;
    return (
      <div className={cx('flex items-center justify-center pt-1', className)}>
        <button
          ref={ref}
          type="button"
          onClick={onClick}
          {...attrs}
          className={cx(
            'inline-flex h-8 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-4 text-[13.5px] font-medium text-text transition-colors hover:border-text aria-disabled:cursor-default aria-disabled:opacity-50',
            props.more.isError && 'text-red-01'
          )}
        >
          {label}
        </button>
      </div>
    );
  }
);

/**
 * The last thing in a card rail: new cards land where the reader is already looking.
 *
 * Not a scroll-snap target where the rail shows more than one column: browsers re-snap to the element
 * they were snapped to after a layout change, and a snapped tile with columns inserted before it
 * would carry the rail past the new cards. On a phone a column is 84% of the rail, so the tile takes a
 * column's width and snaps like one, or the rail could never scroll far enough to show it; the rail
 * puts its scroll position back after an append so that re-snap can't move it either.
 */
export const ShowMoreTile = React.forwardRef<HTMLButtonElement, ShowMoreProps>(function ShowMoreTile(props, ref) {
  const { onClick, label, attrs } = useShowMorePress(props);
  if (!props.more.hasMore) return null;
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      {...attrs}
      data-masonry-col
      data-show-more-tile
      className={cx(
        'flex min-h-[120px] w-[84cqw] shrink-0 cursor-pointer snap-start items-center justify-center self-stretch rounded-xl border border-dashed border-grey-02 bg-white px-4 text-[15px] font-medium text-text transition-colors hover:border-text aria-disabled:cursor-default aria-disabled:text-grey-04 aria-disabled:hover:border-grey-02 @[540px]:w-40 @[540px]:snap-align-none',
        props.more.isError && 'text-red-01'
      )}
    >
      {label}
    </button>
  );
});

/** The element a reader lands on in a new row: the link around its title, else its first link or button. */
export function firstFocusableIn(element: Element | null | undefined): HTMLElement | null {
  if (!element) return null;
  return (
    element.querySelector('h3')?.closest<HTMLElement>('a[href], button') ??
    element.querySelector<HTMLElement>('a[href]') ??
    element.querySelector<HTMLElement>('button:not([disabled])') ??
    null
  );
}

/** Where a list stood at a "Show more" press: its length and the id of its last row. */
export type ShowMoreMark = { count: number; lastId: string | null };

export function markShowMore(ids: readonly string[]): ShowMoreMark {
  return { count: ids.length, lastId: ids.at(-1) ?? null };
}

/**
 * What became of the list since `mark`: still `waiting` for the read, `appended` to (the rows from
 * `mark.count` on are new), or `stale`. Stale means a row was put in above the press point (a "+" add)
 * or the list is another topic's (the side panel swaps topics without a remount). Either way, the
 * press is no longer what changed the list.
 */
export function showMoreOutcome(mark: ShowMoreMark, ids: readonly string[]): 'waiting' | 'appended' | 'stale' {
  const lastId = mark.count > 0 ? (ids[mark.count - 1] ?? null) : null;
  if (lastId !== mark.lastId) return 'stale';
  return ids.length > mark.count ? 'appended' : 'waiting';
}

/**
 * Moves focus to the first appended row once a "Show more" read lands, when the control still had
 * focus (or was removed with it, because that was the last page). A reader who clicked elsewhere
 * keeps their focus. A press whose list changed some other way first (see `showMoreOutcome`) is
 * forgotten, so a failed read can't move focus later.
 *
 * Call `markPending()` from `onBeforeShowMore`; `focusRow(index)` returns the element to focus for
 * the row at `index` in the section's current order, which `ids` lists.
 */
export function useFocusFirstAppended({
  ids,
  controlRef,
  focusRow,
}: {
  ids: readonly string[];
  controlRef: React.RefObject<HTMLElement | null>;
  focusRow: (index: number) => HTMLElement | null;
}) {
  const pending = React.useRef<ShowMoreMark | null>(null);
  const markPending = React.useCallback(() => {
    pending.current = markShowMore(ids);
  }, [ids]);

  React.useLayoutEffect(() => {
    const mark = pending.current;
    if (mark === null) return;
    const outcome = showMoreOutcome(mark, ids);
    if (outcome === 'waiting') return;
    pending.current = null;
    if (outcome === 'stale') return;
    const active = typeof document === 'undefined' ? null : document.activeElement;
    const controlHadFocus =
      active === null || active === document.body || (controlRef.current !== null && active === controlRef.current);
    if (!controlHadFocus) return;
    focusRow(mark.count)?.focus();
  }, [controlRef, ids, focusRow]);

  return markPending;
}
