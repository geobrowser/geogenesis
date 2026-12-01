/**
 * Fitting a wrapping row of pills to a number of lines, from measured widths.
 *
 * Shared by the debate picker's facet pills and the template chip rows (subtopics, featured
 * topics), so every row that says "two lines, then More" answers it the same way.
 */

/** A `gap-2` row, the facet pills' spacing. Rows with another gap pass their own. */
const DEFAULT_GAP_PX = 8;

/**
 * Lays `widths` out as flex-wrap would across lines of `available` pixels. Returns how many lines
 * that takes, and how far along the last one it ends.
 *
 * An item that does not fit on the current line starts the next, and an item wider than a whole
 * line still takes a line of its own.
 */
export function pack(widths: number[], available: number, gap: number) {
  let lines = 1;
  let x = 0;
  for (const width of widths) {
    if (x > 0 && x + gap + width > available) {
      lines += 1;
      x = width;
    } else {
      x += (x > 0 ? gap : 0) + width;
    }
  }
  return { lines, x };
}

/**
 * How many of the unpicked items fit on `lines` lines of `available` pixels, after a leading item
 * and with a trailing one reserved whenever anything is left over — dropped here, or never measured
 * (`moreBeyond`).
 *
 * Picked items are always kept wherever they sit, so what gives way is the unpicked ones, from the
 * end. The answer is how many unpicked items, counted from the start, stay.
 *
 * A row with nothing leading leaves `leading` out: a zero-width item at the start adds no gap.
 */
export function fitPills({
  leading = 0,
  items,
  trailing,
  available,
  lines,
  gap = DEFAULT_GAP_PX,
  moreBeyond = false,
}: {
  leading?: number;
  items: { width: number; picked: boolean }[];
  trailing: number;
  available: number;
  lines: number;
  gap?: number;
  /** Options exist past `items` that were never measured, so the trailing control is always drawn. */
  moreBeyond?: boolean;
}): number {
  const unpicked = items.filter(item => !item.picked).length;
  for (let kept = unpicked; kept > 0; kept--) {
    let seen = 0;
    const widths = [leading];
    for (const item of items) {
      if (item.picked) widths.push(item.width);
      else if (seen++ < kept) widths.push(item.width);
    }
    if (kept < unpicked || moreBeyond) widths.push(trailing);
    if (pack(widths, available, gap).lines <= lines) return kept;
  }
  return 0;
}
