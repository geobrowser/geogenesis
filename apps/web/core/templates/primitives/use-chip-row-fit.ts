'use client';

import * as React from 'react';

import { fitPills } from '~/core/utils/pack-lines';

/** A chip row's `gap-1.5`, which the fit has to agree with. */
export const CHIP_ROW_GAP_PX = 6;

/** Lines of chips a row shows before the rest go behind "Show more". */
export const CHIP_ROW_LINES = 2;

/**
 * How many chips of a wrapping row fit on `lines` lines, with room kept for a trailing control
 * whenever some are left over.
 *
 * The caller draws two things: the row itself on `rowRef`, whose width is what there is to fill,
 * and a hidden ruler on `measureRef` holding every chip at its natural width followed by the
 * trailing control, in that order. `fitted` is `null` until a measurement has been taken (on the
 * server, and anywhere nothing is laid out), and the number of chips to draw after that.
 *
 * Measured in a layout effect, so the first paint is already fitted, and again whenever:
 * - the row changes width (a resize, a rotate, a panel opening beside it),
 * - a chip changes width, which is how a late web font shows up — the row's own width doesn't move
 *   when Calibre swaps in, so watching only the row would keep the fallback font's answer,
 * - the web fonts finish loading (as `line-clamp-overflow.ts` does), in case nothing resized, and
 * - `contentKey` changes: pass something that changes with the chips' ids and labels, so a rename or
 *   a different set of the same length is measured again.
 */
export function useChipRowFit({
  contentKey,
  lines = CHIP_ROW_LINES,
  gap = CHIP_ROW_GAP_PX,
}: {
  contentKey: string;
  lines?: number;
  gap?: number;
}) {
  const rowRef = React.useRef<HTMLDivElement | null>(null);
  const measureRef = React.useRef<HTMLDivElement | null>(null);
  const [fitted, setFitted] = React.useState<number | null>(null);

  React.useLayoutEffect(() => {
    const row = rowRef.current;
    const measurer = measureRef.current;
    if (!row || !measurer) return;

    const measure = () => {
      const available = row.clientWidth;
      // Not laid out (a hidden tab, jsdom): there is nothing to fit to yet. The observer below
      // answers once the row has a width.
      if (available <= 0) return;
      const children = Array.from(measurer.children) as HTMLElement[];
      const trailing = children.pop();
      setFitted(
        fitPills({
          items: children.map(child => ({ width: child.getBoundingClientRect().width, picked: false })),
          trailing: trailing?.getBoundingClientRect().width ?? 0,
          available,
          lines,
          gap,
        })
      );
    };

    measure();

    let cancelled = false;
    void document.fonts?.ready?.then(() => {
      if (!cancelled) measure();
    });

    // Guarded as the repo's other measurement sites are: a runtime without ResizeObserver keeps the
    // answer above rather than throwing inside a layout effect.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (observer) {
      observer.observe(row);
      for (const child of Array.from(measurer.children)) observer.observe(child);
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [contentKey, lines, gap]);

  return { rowRef, measureRef, fitted };
}
