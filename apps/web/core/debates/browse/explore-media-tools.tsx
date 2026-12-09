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

export function ExploreToolsCluster({ children }: { children: React.ReactNode }) {
  return (
    // Marked so a click on a tool is never read as a click on the video (`clickAsksToPlay`).
    <div data-explore-media-tools="" className={EXPLORE_TOOLS_CLUSTER_CLASS}>
      {children}
    </div>
  );
}

/**
 * Whether the reader has touched the player yet. The prototype's feed never plays on its own, so a
 * card at rest shows only full screen, and share comes with the reader's first Play. The explore card
 * plays on its own instead, so on a phone, where nothing hovers, share waits for the reader's first
 * touch on the player rather than for the video's first frame. Sound is not held back: the card
 * plays muted, and its sound tool is the reader's way to sound (the prototype never shows a playing
 * card without it). A pointer device reveals the tools on hover, so there they show as soon as the
 * debate plays, as the prototype's do over a playing card.
 *
 * A click, a key or keyboard focus inside the player counts: a screen reader's activation may arrive
 * as a click alone, and a hidden tool is out of the accessibility tree until then. Nothing that
 * fires before a tap's click counts, since revealing share then moves the tool under the finger.
 *
 * Spread `stageProps` on the player's `group/stage` root.
 */
export function useExploreStageEngaged() {
  const [engaged, setEngaged] = React.useState(false);
  const stageProps = React.useMemo(() => {
    const engage = () => setEngaged(true);
    return {
      // Not on pointerdown: share would appear mid-tap and shift the tools left, so the click
      // landed on the tool next to the one pressed (a first tap on sound opened full screen).
      onClickCapture: engage,
      onKeyDownCapture: engage,
      // Keyboard focus only, for the same reason: a phone focuses a tapped button before its click.
      onFocusCapture: (event: React.FocusEvent) => {
        if (focusIsVisible(event.target)) engage();
      },
    };
  }, []);
  return { engaged, stageProps };
}

function focusIsVisible(target: EventTarget) {
  try {
    return target instanceof Element && target.matches(':focus-visible');
  } catch {
    return false;
  }
}

/** Share, hidden on a phone until the reader has touched the player. */
export function ExploreEngagedTool({ engaged, children }: { engaged: boolean; children: React.ReactNode }) {
  return (
    <span
      data-explore-engaged-tool={engaged ? 'shown' : 'rest'}
      className={cx('contents', !engaged && 'no-hover:hidden')}
    >
      {children}
    </span>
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

/*
 * The prototype's glyphs for the tools (`assets/native/{sound,muted,expand,share}.svg`) and its
 * transport (`skipIcon`, `glyph('play' | 'pause')`), white, so the tools read as the prototype's
 * rather than the app's player icons. Sized by `EXPLORE_ROUND_TOOL_CLASS` (21px) or the transport.
 */
export function ExploreSoundGlyph({ muted }: { muted: boolean }) {
  return muted ? (
    <svg viewBox="0 0 22 22" fill="none" aria-hidden="true" data-explore-glyph="muted">
      <path
        d="M4.90875 7.10441H3.43758C2.42506 7.10441 1.60425 7.92522 1.60425 8.93774V13.0627C1.60425 14.0753 2.42506 14.8961 3.43758 14.8961H4.90875C5.29322 14.8961 5.66796 15.0169 5.97997 15.2416L10.5031 18.4983C10.8063 18.7165 11.2292 18.4999 11.2292 18.1263V3.87418C11.2292 3.5006 10.8063 3.28394 10.5031 3.50223L5.97997 6.75889C5.66796 6.98354 5.29322 7.10441 4.90875 7.10441Z"
        stroke="currentColor"
        strokeWidth="1.4375"
        strokeLinecap="round"
      />
      <path
        d="M19.7087 9.1665L17.7641 11.111M17.7641 11.111L15.8196 13.0556M17.7641 11.111L15.8196 9.1665M17.7641 11.111L19.7087 13.0556"
        stroke="currentColor"
        strokeWidth="1.4375"
        strokeLinecap="round"
      />
    </svg>
  ) : (
    <svg viewBox="0 0 17 22" fill="none" aria-hidden="true" data-explore-glyph="sound">
      <path
        d="M4.90875 7.10441H3.43758C2.42506 7.10441 1.60425 7.92522 1.60425 8.93774V13.0627C1.60425 14.0753 2.42506 14.8961 3.43758 14.8961H4.90875C5.29322 14.8961 5.66796 15.0169 5.97997 15.2416L10.5031 18.4983C10.8063 18.7165 11.2292 18.4999 11.2292 18.1263V3.87418C11.2292 3.5006 10.8063 3.28394 10.5031 3.50223L5.97997 6.75889C5.66796 6.98354 5.29322 7.10441 4.90875 7.10441Z"
        stroke="currentColor"
        strokeWidth="1.375"
        strokeLinecap="round"
      />
      <path
        d="M14.176 9.1665C14.488 9.70583 14.6666 10.332 14.6666 10.9999C14.6666 11.6678 14.488 12.2939 14.176 12.8333"
        stroke="currentColor"
        strokeWidth="1.375"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ExploreExpandGlyph() {
  return (
    <svg viewBox="0 0 22 22" fill="none" aria-hidden="true" data-explore-glyph="expand">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill="currentColor"
        d="M11 5.27087C11 4.89118 11.3078 4.58337 11.6875 4.58337H16.7292C17.1089 4.58337 17.4167 4.89118 17.4167 5.27087V10.3125C17.4167 10.6922 17.1089 11 16.7292 11C16.3495 11 16.0417 10.6922 16.0417 10.3125V5.95837H11.6875C11.3078 5.95837 11 5.65057 11 5.27087ZM5.27087 11C5.65057 11 5.95837 11.3078 5.95837 11.6875V16.0417H10.3125C10.6922 16.0417 11 16.3495 11 16.7292C11 17.1089 10.6922 17.4167 10.3125 17.4167H5.27087C4.89118 17.4167 4.58337 17.1089 4.58337 16.7292V11.6875C4.58337 11.3078 4.89118 11 5.27087 11Z"
      />
    </svg>
  );
}

/** The tools' share button draws the reaction row's curved arrow (one glyph for both). */
export { ExploreShareGlyph } from './explore-reaction-glyphs';

function SkipGlyph({ back }: { back: boolean }) {
  return (
    <svg viewBox="0 0 28 28" aria-hidden="true" className="size-6">
      <path
        d="M20 6A10 10 0 1 0 24 14M20 2V7H15"
        transform={back ? 'translate(28 0) scale(-1 1)' : undefined}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text x="14" y="18" fill="currentColor" fontSize="10" fontWeight="600" textAnchor="middle">
        10
      </text>
    </svg>
  );
}

/** The prototype's `glyph('play')`, for its poster Play and transport. */
export function ExplorePlayGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6">
      <path fill="currentColor" d="m7 4 14 8-14 8z" />
    </svg>
  );
}

function PauseGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6">
      <path fill="currentColor" d="M6 4h4v16H6zm8 0h4v16h-4z" />
    </svg>
  );
}

/**
 * The prototype's `.transport` (GEO-3967): back 10 seconds, play or pause, on 10 seconds, three
 * round tools 24px apart in the middle of the top tile. It shows while the card is paused and, on a
 * desktop, while the picture is hovered; playing, it is out of the way (the prototype hides it three
 * seconds after a tap). The host needs `group/stage`.
 */
export function ExploreTransport({
  paused,
  onRewind,
  onTogglePause,
  onForward,
}: {
  paused: boolean;
  onRewind: () => void;
  onTogglePause: () => void;
  onForward: () => void;
}) {
  return (
    <div
      data-explore-transport={paused ? 'paused' : 'playing'}
      className={cx(
        'absolute top-1/4 left-1/2 z-30 flex -translate-x-1/2 -translate-y-1/2 items-center gap-6',
        'transition-[opacity,scale] duration-[160ms] motion-reduce:transition-none',
        paused
          ? 'opacity-100'
          : 'pointer-events-none scale-[.94] opacity-0 group-hover/stage:pointer-events-auto group-hover/stage:scale-100 group-hover/stage:opacity-100 no-hover:pointer-events-none no-hover:opacity-0'
      )}
    >
      <ExploreRoundTool aria-label="Rewind 10 seconds" onClick={onRewind}>
        <SkipGlyph back />
      </ExploreRoundTool>
      <ExploreRoundTool aria-label={paused ? 'Play video' : 'Pause video'} onClick={onTogglePause}>
        {paused ? <ExplorePlayGlyph /> : <PauseGlyph />}
      </ExploreRoundTool>
      <ExploreRoundTool aria-label="Forward 10 seconds" onClick={onForward}>
        <SkipGlyph back={false} />
      </ExploreRoundTool>
    </div>
  );
}
