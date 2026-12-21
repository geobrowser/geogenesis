'use client';

import * as React from 'react';

import cx from 'classnames';

/**
 * The Explore redesign's video tools (GEO-3967): round buttons in the media's top-right corner —
 * sound, then full screen — from the prototype's `.stage .tools` (`.round`: 38px, `#16161650` under
 * an 8px blur, a 21px glyph, 8px apart, 12px from the corner).
 *
 * The card supplies full screen, which leads out of the player; the player adds sound, which only it
 * can toggle, and decides which of them show: before the debate is started only full screen, as the
 * prototype hides the rest while its poster Play is up. Share is not one of them: it lives in the
 * card's action row, and two of it on one card is one too many (Preston's round 8).
 */
export type ExploreMediaTools = {
  fullScreen: React.ReactNode;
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
 * them. The cluster's own box never takes it, only the tools in it (`*:`), so a slot held for a tool
 * that has not joined yet (`ExploreReservedTool`) passes a tap through to the media as well. The host
 * needs `group/stage`, which the player's root carries.
 */
export const EXPLORE_TOOLS_CLUSTER_CLASS = cx(
  'pointer-events-none absolute top-3 right-3 z-30 flex items-center gap-2',
  'opacity-0 transition-opacity duration-[160ms] ease-out motion-reduce:transition-none',
  'group-focus-within/stage:opacity-100 group-focus-within/stage:*:pointer-events-auto',
  'group-hover/stage:opacity-100 group-hover/stage:*:pointer-events-auto',
  'no-hover:opacity-100 no-hover:*:pointer-events-auto'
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
 * A tool that joins the cluster later (sound, once the card has played). Its slot is held from the
 * start, so the tools already shown do not move left when it arrives: the cluster is anchored at the
 * right. Until then it is laid out but `visibility: hidden` and `inert`, so it is out of the
 * accessibility tree and the tab order and takes no taps: a tap on its corner reaches the media under
 * it, never a tool. The wrapper is `display: contents` either way, so the tool is not remounted when
 * it shows and the cluster lays it out as its own child.
 */
export function ExploreReservedTool({ shown, children }: { shown: boolean; children: React.ReactNode }) {
  return (
    <span
      data-explore-tool-reserved={shown ? undefined : ''}
      inert={!shown}
      className={cx('contents', !shown && 'pointer-events-none! invisible')}
    >
      {children}
    </span>
  );
}

type ExploreRoundToolProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type'> & {
  'aria-label': string;
  ref?: React.Ref<HTMLButtonElement>;
};

/** A round tool that acts in place (sound, the transport); full screen is a link, see `FullscreenLink`. */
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
 * The prototype's glyphs for the tools (`assets/native/{sound,muted,expand}.svg`) and its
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

/** The reaction row's curved share arrow, for the players that draw a share of their own. */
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

/** How long the transport stays up after the pointer last moved over a playing card: the prototype's. */
export const EXPLORE_TRANSPORT_IDLE_MS = 3000;

/**
 * The prototype's `.transport` (GEO-3967): back 10 seconds, play or pause, on 10 seconds, three
 * round tools 24px apart. Centered on the whole media box, both tiles, rather than on the speaker's
 * tile as the prototype's sits (Preston's round 8: "centered over the ENTIRE media box"); its poster
 * Play is centered there too, so the card's one play control never moves.
 *
 * It shows while the card is paused and, on a desktop, for three seconds after the pointer moves over
 * the picture while it plays, as the prototype's `transport(true)` on a hover does, and while the
 * pointer or keyboard focus rests on it. On touch it shows only while paused. The caption sits on the same
 * line, so while the transport is up it marks itself `data-explore-transport-shown` and the players'
 * captions stand down under it (`EXPLORE_UNDER_TRANSPORT_CLASS`). The host needs
 * `group/stage`.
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
  const ref = React.useRef<HTMLDivElement>(null);
  const [woken, setWoken] = React.useState(false);
  const [held, setHeld] = React.useState(false);
  // A press focuses the button it lands on too (Chrome, Android's included), and a tap leaves no
  // pointer to take that focus away again: held on it, the transport would stay up over a playing
  // card, and its caption stay down. Only focus that comes from the keyboard holds it.
  const pressed = React.useRef(false);

  React.useEffect(() => {
    const stage = ref.current?.closest<HTMLElement>('.group\\/stage');
    if (!stage) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      setWoken(true);
      clearTimeout(timer);
      timer = setTimeout(() => setWoken(false), EXPLORE_TRANSPORT_IDLE_MS);
    };
    const sleep = () => {
      clearTimeout(timer);
      setWoken(false);
    };
    stage.addEventListener('pointermove', wake);
    stage.addEventListener('pointerleave', sleep);
    return () => {
      clearTimeout(timer);
      stage.removeEventListener('pointermove', wake);
      stage.removeEventListener('pointerleave', sleep);
    };
  }, []);

  const shown = paused || woken || held;

  return (
    <div
      ref={ref}
      data-explore-transport={paused ? 'paused' : 'playing'}
      data-explore-transport-shown={shown ? '' : undefined}
      onPointerEnter={event => event.pointerType === 'mouse' && setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onPointerDown={() => {
        pressed.current = true;
      }}
      onPointerCancel={() => {
        pressed.current = false;
      }}
      onClickCapture={() => {
        pressed.current = false;
      }}
      onFocus={() => {
        if (!pressed.current) setHeld(true);
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHeld(false);
      }}
      className={cx(
        'absolute top-1/2 left-1/2 z-30 flex -translate-x-1/2 -translate-y-1/2 items-center gap-6',
        'transition-[opacity,scale] duration-[160ms] motion-reduce:transition-none',
        shown ? 'opacity-100' : 'pointer-events-none scale-[.94] opacity-0'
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

/**
 * For what a player draws in the middle of its media, the caption and the loading spinner: the card's
 * play controls are centered there too, so they stand down while one shows and come back as it goes
 * (Preston's round 8: a caption read through the paused play button). Those are the transport while it
 * is up (`data-explore-transport-shown`), a centered control that is always visible while rendered,
 * like Replay (`data-explore-centered-play`), and the poster Play (`data-explore-poster-play`), which
 * shows only while the picture is hovered or the button has keyboard focus. By visibility, which an
 * inline opacity on them does not override.
 */
/**
 * A caption on a phone's Explore card: two lines at that width, so centred on the seam it covered the
 * top speaker's name (parity F9). It hangs 6px below the seam instead, over the top of the lower tile.
 */
export const EXPLORE_CAPTION_UNDER_SEAM_CLASS = 'md:translate-y-1.5';

export const EXPLORE_UNDER_TRANSPORT_CLASS = cx(
  'group-has-[[data-explore-transport-shown]]/stage:invisible',
  'group-has-[[data-explore-centered-play]]/stage:invisible',
  'group-hover/stage:group-has-[[data-explore-poster-play]]/stage:invisible',
  'group-has-[[data-explore-poster-play]:focus-visible]/stage:invisible'
);
