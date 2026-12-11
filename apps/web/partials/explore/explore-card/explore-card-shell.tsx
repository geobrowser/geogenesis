'use client';

import * as React from 'react';

import cx from 'classnames';

/**
 * Which rendition of an Explore card to draw. `'default'` is today's card, unchanged; `'explore'` is
 * the redesign (GEO-3963), drawn only where `exploreRedesign` is on.
 */
export type ExploreCardLook = 'default' | 'explore';

/**
 * The Explore redesign's card frame (GEO-3963, the prototype's `.moment-card` / `.claim-card` /
 * `.topic-card`): white, a 24px radius (20px on phones), 20px of padding (16px on phones), a soft two-layer
 * shadow and a 1px #ececec rule drawn inside it so it never adds to the card's size.
 *
 * It sets `--card-pad` to its padding. The results band (`ClaimResultsReveal`) reads it to run the full
 * width of the card, and the debate footer reads it for the gap under the media, so a change here moves
 * them together.
 *
 * A class rather than only a component, for a card whose root has to stay its own element — the
 * article that carries its analytics surface.
 */
export const EXPLORE_CARD_SHELL_CLASS = cx(
  'relative flex min-w-0 flex-col rounded-[24px] bg-white p-5 text-[#151515] [--card-pad:20px]',
  'shadow-[0_2px_5px_rgba(0,0,0,0.022),0_6px_18px_rgba(0,0,0,0.034)]',
  "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-[#ececec] after:content-['']",
  'md:rounded-[20px] md:p-4 md:[--card-pad:16px]',
  // The prototype's Geist, as the page around it; the card is drawn only with the redesign on.
  'font-redesign'
);

export function ExploreCardShell({
  children,
  className,
  ...props
}: React.ComponentPropsWithoutRef<'div'> & { ref?: React.Ref<HTMLDivElement> }) {
  return (
    <div data-explore-card-shell="" {...props} className={cx(EXPLORE_CARD_SHELL_CLASS, className)}>
      {children}
    </div>
  );
}
