'use client';

import * as React from 'react';

import cx from 'classnames';

/**
 * The band under an Explore card's vote row that slides open with the results (GEO-3963, the
 * prototype's `.vote-result`): rows 0fr → 1fr over 300ms, the body fading in 55ms after, the bar
 * filling 65ms after that. It runs the whole width of the card — it cancels the card's padding,
 * read from `--card-pad`, which `ExploreCardShell` sets — so the rule above it meets both edges.
 *
 * Always mounted, so opening it is a transition and not a pop. `animate` is the host's to give: only a
 * vote made on this card in this visit animates. A card that arrives holding a side — a returning
 * voter, or a response that resolved after the first paint — opens in place, with no motion and no
 * card growing under the reader. Reduced motion never animates.
 *
 * `flushBottom` runs the open band to the card's bottom edge too (it cancels the bottom padding), for
 * a band that ends in a full-width row of its own — "See arguments" (GEO-3975).
 */
export function ClaimResultsReveal({
  open,
  animate,
  flushBottom = false,
  children,
  className,
}: {
  open: boolean;
  animate: boolean;
  flushBottom?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      data-claim-results-reveal={open ? 'open' : 'closed'}
      data-still={animate ? undefined : ''}
      aria-hidden={open ? undefined : true}
      // `inert` too, so a closed band's controls (the note's Save) cannot take focus.
      inert={open ? undefined : true}
      className={cx(
        'group/reveal -mx-[var(--card-pad,20px)] grid',
        open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        open && flushBottom && '-mb-[var(--card-pad,20px)]',
        animate &&
          'transition-[grid-template-rows,margin-bottom] duration-300 ease-[cubic-bezier(.22,.83,.23,1)] motion-reduce:transition-none',
        className
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div
          className={cx(
            open ? 'opacity-100 delay-[55ms]' : 'opacity-0',
            animate && 'transition-opacity duration-[160ms] ease-out motion-reduce:transition-none'
          )}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
