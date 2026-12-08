'use client';

import * as React from 'react';

import cx from 'classnames';

/**
 * The Explore redesign's video tools (GEO-3967): round buttons in the media's top-right corner —
 * sound, full screen, share, in that order — from the prototype's `.stage .tools` (`.round`: 38px,
 * `#16161650` under an 8px blur, a 21px glyph, 8px apart, 12px from the corner).
 *
 * The card supplies full screen and share, which lead out of the player; the player adds sound,
 * which only it can toggle, and decides which of them show: before the debate is started only full
 * screen, as the prototype hides the rest while its poster Play is up.
 */
export type ExploreMediaTools = {
  fullScreen: React.ReactNode;
  /** Null while the card cannot share yet (the debate is outside its media window). */
  share: React.ReactNode | null;
};

/**
 * One round tool. The 4px `before:` ring widens the touch target on phones without growing the
 * circle, as the prototype does under 700px.
 */
export const EXPLORE_ROUND_TOOL_CLASS = cx(
  'relative grid size-[38px] shrink-0 place-items-center rounded-full bg-[#16161650] text-white backdrop-blur-[8px]',
  'transition-colors hover:bg-[#111111]/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white',
  '[&_svg]:size-[21px]',
  "md:before:absolute md:before:-inset-1 md:before:rounded-[inherit] md:before:content-['']"
);

/**
 * Where the tools sit and when they show, from the prototype's rules for `.stage .tools`:
 *  - hidden until the media is hovered or something in it has focus, fading in over 160ms;
 *  - always shown where there is no hover (`no-hover:`, `@media (hover: none)`), since a touch has
 *    nothing to reveal them with.
 *
 * Hidden tools also stop taking the pointer, so a click on their corner reaches the video under
 * them. The host needs `group/stage`, which the player's root carries.
 */
export const EXPLORE_TOOLS_CLUSTER_CLASS = cx(
  'absolute top-3 right-3 z-30 flex items-center gap-2',
  'pointer-events-none opacity-0 transition-opacity duration-[160ms] ease-out motion-reduce:transition-none',
  'group-focus-within/stage:pointer-events-auto group-focus-within/stage:opacity-100',
  'group-hover/stage:pointer-events-auto group-hover/stage:opacity-100',
  'no-hover:pointer-events-auto no-hover:opacity-100'
);

/** How far a tile's own top-right badges (turn timer, round) drop to clear the tools: 12 + 38 + 8. */
export const EXPLORE_TOOLS_CLEARANCE_CLASS = 'pointer-events-none absolute inset-x-0 top-[46px] bottom-0';

export function ExploreToolsCluster({ children }: { children: React.ReactNode }) {
  return (
    // Marked so a click on a tool is never read as a click on the video (`clickAsksToPlay`).
    <div data-explore-media-tools="" className={EXPLORE_TOOLS_CLUSTER_CLASS}>
      {children}
    </div>
  );
}

type ExploreRoundToolProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type'> & {
  'aria-label': string;
  ref?: React.Ref<HTMLButtonElement>;
};

/** A round tool that acts in place (sound, share); full screen is a link, see `FullscreenLink`. */
export function ExploreRoundTool({ onClick, ...props }: ExploreRoundToolProps) {
  return (
    <button
      type="button"
      {...props}
      onClick={event => {
        // The tile under the tools toggles playback on a click.
        event.stopPropagation();
        onClick?.(event);
      }}
      className={EXPLORE_ROUND_TOOL_CLASS}
    />
  );
}
