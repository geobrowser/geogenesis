'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import { TopicPillThumbnail } from './topic-image-pills';
import { CHIP_ROW_GAP_PX, CHIP_ROW_LINES, useChipRowFit } from './use-chip-row-fit';

/** One chip: a link, a button, or (with neither) a plain badge. */
export type ChipRowItem = {
  id: string;
  label: string;
  imageUrl?: string;
  href?: string;
  onSelect?: () => void;
};

/** The `data-geo-analytics-*` pair an element carries for click autocapture. */
export type ChipRowAnalytics = { label: string; intent: string };

/**
 * Chips are capped at the row's width and truncate past it, with the full name in `title`, so a long
 * name on a phone takes a line of its own instead of pushing the page sideways. `shrink-0` keeps the
 * ruler's chips at their natural width in its single unwrapped line.
 */
const CHIP_CLASS =
  'inline-flex h-7 max-w-full shrink-0 items-center gap-1.5 rounded-full border border-divider bg-white pr-2.5 pl-1 text-[13.5px] font-medium text-text no-underline transition-colors hover:border-text hover:text-[#4c1fd4]';

const TOGGLE_CLASS =
  'inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full border border-divider bg-grey-01 px-2.5 text-[13px] font-medium text-grey-04 transition-colors hover:border-text hover:text-text';

/** A chip's `h-7`. */
const CHIP_HEIGHT_PX = 28;

/** `lines` lines of chips and the gaps between them: the row's height before it is measured. */
function linesHeight(lines: number) {
  return lines * CHIP_HEIGHT_PX + (lines - 1) * CHIP_ROW_GAP_PX;
}

/**
 * One chip of a template chip row. With `measuring`, the same chip drawn as a plain `span` with the
 * same classes and text, for the hidden ruler: as wide as the real one, but no link for crawlers
 * or assistive tech to find and nothing to click.
 */
export function TemplateChip({
  item,
  analytics,
  measuring = false,
}: {
  item: ChipRowItem;
  analytics?: ChipRowAnalytics;
  measuring?: boolean;
}) {
  const label = (
    <>
      {measuring ? (
        <span className="size-5 shrink-0" />
      ) : (
        <TopicPillThumbnail label={item.label} imageUrl={item.imageUrl} />
      )}
      <span className="min-w-0 truncate">{item.label}</span>
    </>
  );

  if (measuring || (!item.href && !item.onSelect)) {
    return (
      <span className={CHIP_CLASS} title={measuring ? undefined : item.label}>
        {label}
      </span>
    );
  }

  const analyticsProps = analytics
    ? { 'data-geo-analytics-label': analytics.label, 'data-geo-analytics-intent': analytics.intent }
    : {};
  if (item.href) {
    return (
      <Link href={item.href} title={item.label} className={CHIP_CLASS} {...analyticsProps}>
        {label}
      </Link>
    );
  }
  return (
    <button
      type="button"
      onClick={item.onSelect}
      title={item.label}
      className={cx(CHIP_CLASS, 'cursor-pointer')}
      {...analyticsProps}
    >
      {label}
    </button>
  );
}

export interface FittedChipRowProps {
  items: readonly ChipRowItem[];
  /** The row's accessible name, e.g. "Subtopics". */
  label: string;
  /** What the chips are, lowercase, for the control's accessible name: "Show more subtopics". */
  noun: string;
  chipAnalytics?: ChipRowAnalytics;
  /** The control's analytics while collapsed ("Show more") and expanded ("Show less"). */
  toggleAnalytics?: { more: ChipRowAnalytics; less: ChipRowAnalytics };
  lines?: number;
  className?: string;
}

/**
 * A wrapping row of chips held to `lines` lines (two by default), measured, with "Show more" at the end when some don't
 * fit and "Show less" once it is open. When everything fits there is no control at all.
 *
 * Before the first measurement (the server's HTML) every chip is drawn, held to that many lines' height,
 * so the row never flashes tall and then snaps shut. The height cap is dropped once measured, so it
 * never clips a chip's focus ring or hover border.
 */
export function FittedChipRow({
  items,
  label,
  noun,
  chipAnalytics,
  toggleAnalytics,
  lines = CHIP_ROW_LINES,
  className,
}: FittedChipRowProps) {
  const rowId = React.useId();
  const [expanded, setExpanded] = React.useState(false);
  const contentKey = React.useMemo(() => items.map(item => `${item.id}\u0000${item.label}`).join('\u0001'), [items]);
  const { rowRef, measureRef, fitted } = useChipRowFit({ contentKey, lines });

  if (items.length === 0) return null;

  const overflows = fitted !== null && fitted < items.length;
  const shown = overflows && !expanded ? items.slice(0, fitted) : items;
  const toggleText = expanded ? 'Show less' : 'Show more';
  const analytics = toggleAnalytics ? (expanded ? toggleAnalytics.less : toggleAnalytics.more) : undefined;

  return (
    // `w-full min-w-0`: the fit reads this element's width, so it must be the space the chips may
    // fill, not the chips' own width (a shrink-wrapping parent would walk the fit down).
    <div ref={rowRef} className={cx('relative w-full min-w-0', className)}>
      <nav
        id={rowId}
        aria-label={label}
        className={cx('flex flex-wrap items-center gap-1.5', fitted === null && 'overflow-hidden')}
        style={fitted === null ? { maxHeight: linesHeight(lines) } : undefined}
      >
        {shown.map(item => (
          <TemplateChip key={item.id} item={item} analytics={chipAnalytics} />
        ))}
        {overflows && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={rowId}
            // Contains the visible text, so a voice user can say "Show more" (WCAG 2.5.3), and names
            // what it shows, since the lede above has a "Show more" of its own.
            aria-label={`${toggleText} ${noun}`}
            onClick={() => setExpanded(open => !open)}
            data-geo-analytics-label={analytics?.label}
            data-geo-analytics-intent={analytics?.intent}
            className={TOGGLE_CLASS}
          >
            {toggleText}
          </button>
        )}
      </nav>
      {/* Every chip at its natural width, then the control, out of sight, so the row can be fitted to
          its lines before it paints. Inert and hidden from assistive tech: a ruler, not a control. */}
      <div
        ref={measureRef}
        aria-hidden
        inert
        className="pointer-events-none invisible absolute top-0 left-0 flex h-0 items-center gap-1.5 overflow-hidden whitespace-nowrap"
      >
        {items.map(item => (
          <TemplateChip key={item.id} item={item} measuring />
        ))}
        <span className={TOGGLE_CLASS}>Show more</span>
      </div>
    </div>
  );
}
