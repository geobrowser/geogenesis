'use client';

import * as React from 'react';

import cx from 'classnames';
import { useRouter } from 'next/navigation';

import type { Debate, DebateMediaTurnSegment } from '~/core/debates/api';
import { compositeTopSlot } from '~/core/debates/composite-top-slot';
import type { DebatePagePlayerState } from '~/core/debates/debate-page-outcome';
import { useDebateMedia } from '~/core/debates/hooks';
import type { DebateMoment } from '~/core/debates/moments-player/debate-moments';
import { momentExpandSeconds } from '~/core/debates/moments-player/moment-expand-time';
import { MomentsCardPlayer, type MomentsCardPlayerHandle } from '~/core/debates/moments-player/moments-card-player';
import { useDrawableDebateClaims } from '~/core/debates/use-drawable-debate-claims';
import { useComments } from '~/core/hooks/use-comments';
import { useMediaQuery } from '~/core/hooks/use-media-query';

import { ClaimPositions } from './debate-claim-footer';
import { DebateFeedPlayer, type DebateFeedPlayerHandle } from './debate-feed-player';
import { DebateInteractionBar } from './debate-interaction-bar';
import { type DebateMediaMode, type MomentPosition, useDebateMediaMode } from './debate-media-mode';
import {
  type MomentSpan,
  type OverlayClock,
  momentAtTime,
  revealOverlay,
  sameClaimText,
  tickOverlay,
  viewerTimecode,
  viewerTitleId,
} from './immersive-viewer-model';
import { useInlinePlaybackUnavailable } from './inline-playback';
import { DebateShareDialog } from './lazy-share-dialog';
import { useDebateShareAction } from './use-debate-share-action';

export { viewerTitleId };

/**
 * The full-screen viewer opened from Explore (GEO-3973): the prototype's dark `#immersive` viewer,
 * built on #3184's Moments / Full debate player. A dark panel over the dimmed page holds the
 * debate's title, its timeline (the timecode and seek bar in Full debate mode, "Moment X of N" and
 * a bar per moment in Moments mode) with the switch between the two, and the video with the current
 * moment's claim to vote on over the speaking half. Close and Previous / Next sit beside the panel.
 *
 * The queue it steps through, the URL, Back and Close are `useFullscreenQueue`'s and the feed's, as
 * before: each debate is one snap item of the feed's scroller, so a swipe, an arrow key and the
 * pager all move the same way and report the same `debate_navigation`.
 */

/** The prototype's landscape phone rule: the header beside the timeline and the overlay docked below. */
const LANDSCAPE_QUERY = '(min-width: 550px) and (max-height: 520px) and (orientation: landscape)';
// Tailwind only builds classes it reads whole in the source, so the landscape variant is written out
// in full in every class below rather than built from a constant.

/**
 * The panel's size, as the prototype's `.full-inner`: 520 x 827 at most, 128px clear of the sides
 * and 48px of the height, on the viewport rather than `%` so the controls outside the panel can be
 * placed from the same numbers. A phone takes the whole screen less a 4-6px edge, a landscape phone
 * up to 980px wide.
 */
/** What Tab can land on inside the viewer, for its wrap at the ends. */
const FOCUSABLE = 'button, input, textarea, select, a[href], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

const VIEWER_SIZE_CLASS = cx(
  '[--viewer-w:min(520px,calc(100vw-128px),max(370px,calc((100dvh-64px)*0.62878)))]',
  '[--viewer-h:min(calc(var(--viewer-w)*827/520),calc(100dvh-48px))]',
  '[--viewer-pb:min(3dvh,30px)]',
  'md:[--viewer-h:min(calc(100dvh-12px),827px)] md:[--viewer-pb:0px] md:[--viewer-w:min(calc(100vw-8px),520px)]',
  `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:[--viewer-h:calc(100dvh-8px)] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:[--viewer-pb:0px] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:[--viewer-w:min(calc(100vw-16px),980px)]`
);

export function ImmersiveViewerShell({
  children,
  sidePanel,
  labelledBy,
  hasPrevious,
  hasNext,
  onStep,
  returnHref,
  backToSource,
  closeHref,
}: {
  /** The feed's scroller, one debate per snap item. */
  children: React.ReactNode;
  sidePanel: React.ReactNode;
  /** The active debate's title, which names the dialog. */
  labelledBy: string | undefined;
  hasPrevious: boolean;
  hasNext: boolean;
  onStep: (delta: -1 | 1) => void;
  returnHref: string;
  /** Latched when the page opened, not read from `history.state` now: see `FullscreenQueue`. */
  backToSource: boolean;
  /** The debate on screen's own page, where Close lands instead (a claim page's Related debate). */
  closeHref?: string;
}) {
  const close = useViewerClose(returnHref, backToSource, closeHref);
  const shellRef = React.useRef<HTMLDivElement | null>(null);
  const latest = React.useRef({ close, onStep, hasPrevious, hasNext });
  latest.current = { close, onStep, hasPrevious, hasNext };

  // The prototype's keys: Escape closes, Up and Down step, Tab stays inside the viewer. Keys aimed
  // at something outside it (the share dialog, the comments panel) are theirs.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shell = shellRef.current;
      const target = event.target instanceof Element ? event.target : null;
      if (!shell || event.defaultPrevented) return;
      if (target && target !== document.body && !shell.contains(target)) return;
      const { close, onStep, hasPrevious, hasNext } = latest.current;
      if (event.key === 'Escape') {
        // A comment being written in the side panel keeps its draft: Escape there is the field's.
        if (target?.closest('textarea, [contenteditable="true"], input:not([type="range"])')) return;
        event.preventDefault();
        close();
        return;
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        if (target?.closest('input, [data-viewer-bar], [data-viewer-overlay]')) return;
        event.preventDefault();
        const delta = event.key === 'ArrowUp' ? -1 : 1;
        if (delta === -1 ? hasPrevious : hasNext) onStep(delta);
        return;
      }
      if (event.key === 'Tab') {
        const focusable = Array.from(shell.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
          element =>
            !(element as HTMLButtonElement).disabled &&
            element.getClientRects().length > 0 &&
            !element.closest('[inert]')
        );
        if (focusable.length === 0) return;
        const first = focusable[0]!;
        const last = focusable[focusable.length - 1]!;
        if (event.shiftKey && (document.activeElement === first || document.activeElement === shell)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // Focus moves into the viewer as it opens, as the prototype's does, so the keys reach it.
  React.useEffect(() => {
    shellRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      ref={shellRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      tabIndex={-1}
      data-immersive-viewer=""
      className={cx(
        'fixed inset-0 z-[75] flex [color-scheme:dark] outline-none',
        // The dimmed page: the prototype's rgb(25 25 25 / 91%) over a 16px blur.
        'bg-[rgb(25_25_25/0.91)] backdrop-blur-[16px]',
        VIEWER_SIZE_CLASS
      )}
    >
      <div className="relative min-w-0 flex-1">
        {children}
        <ViewerControls hasPrevious={hasPrevious} hasNext={hasNext} onStep={onStep} onClose={close} />
      </div>
      {sidePanel}
    </div>
  );
}

/**
 * Close: Back to where full screen was opened (Explore, or a claim page) when this tab came from it,
 * else the page the queue came from. A debate with its own page to close to replaces the viewer's
 * entry with it, so Back from there still reaches where full screen was opened.
 */
function useViewerClose(returnHref: string, backToSource: boolean, closeHref: string | undefined) {
  const router = useRouter();
  return React.useCallback(() => {
    if (closeHref) router.replace(closeHref);
    else if (backToSource) router.back();
    else router.push(returnHref);
  }, [backToSource, closeHref, returnHref, router]);
}

/**
 * Close and Previous / Next, the prototype's `.viewer-close` and `.viewer-pager`: 36px circles 20px
 * right of the panel, Close level with its top and the pager at its middle. On a phone they are
 * 44px and sit in the panel's header, top right.
 */
function ViewerControls({
  hasPrevious,
  hasNext,
  onStep,
  onClose,
}: {
  hasPrevious: boolean;
  hasNext: boolean;
  onStep: (delta: -1 | 1) => void;
  onClose: () => void;
}) {
  // Where the panel's top is: centred in the screen less the gap the prototype leaves below it.
  const panelTop = 'top-[calc((100dvh-var(--viewer-pb)-var(--viewer-h))/2)]';
  const besidePanel = 'left-[calc(50%+var(--viewer-w)/2+20px)]';
  const phoneRight = 'md:right-[calc((100vw-var(--viewer-w))/2+6px)]';
  return (
    <>
      <ViewerControlButton
        label="Close full view"
        intent="close_fullscreen"
        onClick={onClose}
        className={cx(
          'absolute',
          panelTop,
          besidePanel,
          'md:top-[18px] md:left-auto',
          phoneRight,
          `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:top-[9px] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:right-[calc((100vw-var(--viewer-w))/2+6px)] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:left-auto`
        )}
      >
        <path
          d="M23.382 11.523c.302-.302.792-.302 1.094 0a.774.774 0 0 1 0 1.094L19.093 18l5.383 5.383a.774.774 0 0 1-1.094 1.094L18 19.094l-5.383 5.383a.774.774 0 0 1-1.094-1.094L16.906 18l-5.383-5.383a.774.774 0 0 1 1.094-1.094L18 16.906l5.382-5.383Z"
          fill="currentColor"
        />
      </ViewerControlButton>
      <div
        role="group"
        aria-label="Navigate debates"
        className={cx(
          'absolute grid -translate-y-1/2 gap-3',
          'top-[calc((100dvh-var(--viewer-pb))/2)]',
          besidePanel,
          'md:top-[18px] md:left-auto md:flex md:translate-y-0 md:gap-0',
          'md:right-[calc((100vw-var(--viewer-w))/2+50px)]',
          `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:top-[9px] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:left-auto [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:flex [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:translate-y-0 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:gap-0`,
          `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:right-[calc((100vw-var(--viewer-w))/2+50px)]`
        )}
      >
        <ViewerControlButton
          label="Previous debate"
          intent="debate_fullscreen_step"
          disabled={!hasPrevious}
          onClick={() => onStep(-1)}
        >
          <path
            d="M11.292 21.207a1 1 0 0 1 0-1.414l6-6a1 1 0 0 1 1.415 0l6 6a1 1 0 0 1-1.415 1.414L18 15.914l-5.293 5.293a1 1 0 0 1-1.415 0Z"
            fill="currentColor"
          />
        </ViewerControlButton>
        <ViewerControlButton
          label="Next debate"
          intent="debate_fullscreen_step"
          disabled={!hasNext}
          onClick={() => onStep(1)}
        >
          <path
            d="M24.708 14.793a1 1 0 0 1 0 1.414l-6 6a1 1 0 0 1-1.415 0l-6-6a1 1 0 0 1 1.415-1.414L18 20.086l5.293-5.293a1 1 0 0 1 1.415 0Z"
            fill="currentColor"
          />
        </ViewerControlButton>
      </div>
    </>
  );
}

function ViewerControlButton({
  label,
  intent,
  disabled = false,
  onClick,
  className,
  children,
}: {
  label: string;
  intent: string;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      data-geo-analytics-label={label}
      data-geo-analytics-intent={intent}
      className={cx(
        // 36px on #ffffff0b; on a phone a 44px target around a 34px circle on #ffffff12.
        'group/control grid size-9 place-items-center rounded-full bg-white/[0.043] text-white transition-colors hover:bg-white/[0.125]',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:pointer-events-none disabled:opacity-35',
        'md:size-11 md:bg-transparent md:p-[5px] md:hover:bg-transparent',
        `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:size-11 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:bg-transparent [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:p-[5px]`,
        className
      )}
    >
      <svg
        viewBox="0 0 36 36"
        aria-hidden="true"
        className={cx(
          'size-9 rounded-full md:size-[34px] md:bg-white/[0.07]',
          `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:size-[34px]`
        )}
      >
        {children}
      </svg>
    </button>
  );
}

/** The playhead of the active Full debate, kept out of React state so only the seek bar re-renders as it moves. */
function usePlayheadStore() {
  const [store] = React.useState(() => {
    let seconds = 0;
    const listeners = new Set<() => void>();
    return {
      get: () => seconds,
      set: (next: number) => {
        if (next === seconds) return;
        seconds = next;
        for (const listener of listeners) listener();
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  });
  return store;
}

type PlayheadStore = ReturnType<typeof usePlayheadStore>;

export type ImmersiveViewerItemProps = {
  debate: Debate;
  /** The debate's own space: comments and share use it. */
  spaceId: string;
  active: boolean;
  /** Moments or Full debate: the viewer's, kept across Previous / Next as the prototype keeps it. */
  mode: DebateMediaMode;
  onModeChange: (mode: DebateMediaMode) => void;
  /** Where the opened debate starts on the full debate, from the Explore card. Null elsewhere. */
  initialSeekSeconds: number | null;
  preload: boolean;
  buffer: boolean;
  releaseMedia: boolean;
  root: HTMLElement | null;
  onActivate: () => void;
  onPlaybackRequest: () => void;
  onOpenComments: () => void;
  /** The opened debate's page outcome, as the feed's card reports it. */
  onPlaybackState?: (state: DebatePagePlayerState) => void;
};

/** One debate in the viewer: the prototype's `.full-inner` panel, a snap item of the feed's scroller. */
export function ImmersiveViewerItem({
  debate,
  spaceId,
  active,
  mode,
  onModeChange,
  initialSeekSeconds,
  preload,
  buffer,
  releaseMedia,
  root,
  onActivate,
  onPlaybackRequest,
  onOpenComments,
  onPlaybackState,
}: ImmersiveViewerItemProps) {
  const itemRef = React.useRef<HTMLElement | null>(null);
  const media = useDebateMediaMode(debate.id, { enabled: !releaseMedia, initialMode: mode });
  const turns = useDebateMedia(debate.id, !releaseMedia && media.reel !== null).data?.turn_segments;
  const fullMode = media.mode === 'full';
  // A browser that cannot play inline (TikTok's) gets the combined video, which has its own Play
  // and no handle: the viewer's transport and seek bar would do nothing there, so they stand down.
  const inlineUnavailable = useInlinePlaybackUnavailable();
  const viewerControls = !(fullMode && inlineUnavailable);
  const reel = media.reel;
  const titleId = viewerTitleId(debate.id);

  const playerRef = React.useRef<DebateFeedPlayerHandle | null>(null);
  const reelRef = React.useRef<MomentsCardPlayerHandle | null>(null);
  const [header, setHeader] = React.useState<HTMLElement | null>(null);
  const playhead = usePlayheadStore();
  const [momentIndex, setMomentIndex] = React.useState(0);
  /** The reel's first moment when the viewer switches to it from the full debate. */
  const [reelStart, setReelStart] = React.useState(0);
  const [ended, setEnded] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  /** Whose turn the full debate is playing: that speaker gets the larger pane. */
  const [speakerSlot, setSpeakerSlot] = React.useState<1 | 2 | null>(null);
  /** The full debate is paused by the viewer: the transport stays up. */
  const [fullHeld, setFullHeld] = React.useState(false);
  const [reelTransport, setReelTransport] = React.useState({ paused: true, held: false });
  /** Bumped by a seek and by focus moving inside the panel: the claim over the video comes back. */
  const [revealCount, bumpReveal] = React.useReducer((count: number) => count + 1, 0);
  // A landscape phone's stage is wide and short: the stacked moments clip fits it instead of covering
  // it, which would leave a strip across both faces.
  const landscape = useMediaQuery(LANDSCAPE_QUERY);

  // The mode is the viewer's, not each debate's: one switched earlier and come back to with Previous
  // takes the mode the viewer is in now, as the prototype's single viewer does.
  const { reel: mediaReel, mode: mediaMode, showFull: mediaShowFull, showMoments: mediaShowMoments } = media;
  React.useEffect(() => {
    if (!active || !mediaReel || mediaMode === mode) return;
    if (mode === 'full') mediaShowFull(null);
    else mediaShowMoments();
  }, [active, mediaReel, mediaMode, mode, mediaShowFull, mediaShowMoments]);

  // The moments on the full debate's clock, for the claim over the video in Full debate mode.
  const spans = React.useMemo(() => momentSpans(reel, turns), [reel, turns]);
  const latestSpans = React.useRef(spans);
  latestSpans.current = spans;
  const onPlayheadChange = React.useCallback(
    (seconds: number) => {
      playhead.set(seconds);
      if (latestSpans.current.length > 0) setMomentIndex(momentAtTime(latestSpans.current, seconds));
    },
    [playhead]
  );

  React.useEffect(() => {
    const element = itemRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= 0.6)) onActivate();
      },
      { root, threshold: [0.6] }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [onActivate, root]);

  const switchMode = () => {
    if (ended || !reel) return;
    if (media.mode === 'moments') {
      reelRef.current?.showFullDebate();
      return;
    }
    // To the moment the full debate is in, as the prototype's `switchMode` selects it.
    setReelStart(spans.length > 0 ? momentAtTime(spans, playhead.get()) : 0);
    media.showMoments();
    onModeChange('moments');
  };
  const showFull = React.useCallback(
    (start: MomentPosition | null) => {
      media.showFull(start);
      onModeChange('full');
    },
    [media, onModeChange]
  );

  const onPlayerState = React.useCallback(
    (state: DebatePagePlayerState) => {
      setPlaying(state.playing);
      setFullHeld(fullTransportHeld(state));
      onPlaybackState?.(state);
    },
    [onPlaybackState]
  );
  // A mode switch is a new player: whatever the last one said about its end is its own.
  React.useEffect(() => {
    setEnded(false);
  }, [media.mode]);

  const replay = () => {
    if (fullMode) playerRef.current?.replay();
    else reelRef.current?.replay();
  };
  // Play / Pause says what the player's own control says (its keyboard Play / Pause in the corner, the
  // reel's middle third), and a press is that control's measured toggle, in every state.
  const transport: ViewerTransport = {
    paused: fullMode ? !playing : reelTransport.paused,
    held: fullMode ? fullHeld : reelTransport.held,
    toggle: () => {
      if (fullMode) playerRef.current?.togglePlayback();
      else reelRef.current?.togglePause();
    },
    skip: seconds => {
      if (!fullMode) {
        reelRef.current?.skip(seconds);
        return;
      }
      const end = playerRef.current?.endMs();
      const target = Math.max(0, playhead.get() + seconds);
      playerRef.current?.scrub(end != null && end > 0 ? Math.min(target, end / 1000 - 0.1) : target);
      bumpReveal();
    },
  };

  const moment = reel?.[Math.min(momentIndex, reel.length - 1)] ?? null;
  const topSlot = compositeTopSlot(debate.participants);
  // The moment's speaker docks the claim; the turn's speaker gets the larger pane (50/50 until known).
  const speakingHalf: 'top' | 'bottom' = moment?.participantSlot === topSlot ? 'top' : 'bottom';
  const paneHalf: 'top' | 'bottom' | null =
    fullMode && speakerSlot !== null ? (speakerSlot === topSlot ? 'top' : 'bottom') : null;

  return (
    <section
      ref={itemRef}
      data-debate-feed-item={debate.id}
      data-viewer-item=""
      // Off-screen debates are not part of the dialog: Tab and screen readers stay on the one shown.
      inert={!active}
      className={cx(
        'flex h-full snap-start snap-always items-center justify-center pb-[var(--viewer-pb)]',
        'md:px-1 md:py-1.5',
        `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:px-2 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:py-1`
      )}
    >
      <article
        aria-labelledby={titleId}
        // A keyboard has no tap on the video: moving focus through the panel brings the claim back,
        // so Tab can reach Agree / Disagree after the overlay has faded.
        onFocusCapture={bumpReveal}
        className={cx(
          'relative flex h-[var(--viewer-h)] w-[var(--viewer-w)] flex-col rounded-[24px] bg-[#1b1b1b] font-redesign text-[#f8f8f8] shadow-[0_15px_36px_#0005]'
        )}
      >
        <header
          className={cx(
            'grid shrink-0 grid-cols-[minmax(0,1fr)] gap-2.5 px-4 pt-6 pb-4',
            'md:gap-2 md:px-3 md:pt-3 md:pb-2.5',
            `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:min-h-[54px] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:grid-cols-[minmax(0,1fr)_minmax(175px,1fr)] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:items-center [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:gap-3 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:py-1.5 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:pr-[145px] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:pl-3.5`
          )}
        >
          <h2
            id={titleId}
            title={debate.claim.claim}
            className={cx(
              'mx-0.5 truncate text-[16px] leading-[21px] font-[450] tracking-[-0.3px] text-white',
              'md:mr-[130px] md:flex md:min-h-11 md:items-center md:leading-5 md:whitespace-normal',
              `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:m-0 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:line-clamp-2 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:min-h-0 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:leading-[19px] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:whitespace-normal`
            )}
          >
            {debate.claim.claim}
          </h2>
          <div className="flex min-w-0 items-center gap-3">
            <div ref={setHeader} className="flex h-8 min-w-0 flex-1 items-center gap-1.5">
              {fullMode && viewerControls ? (
                <ViewerSeekBar playhead={playhead} playerRef={playerRef} active={active} onSeek={bumpReveal} />
              ) : null}
            </div>
            {reel ? (
              <button
                type="button"
                onClick={switchMode}
                disabled={ended}
                aria-label={fullMode ? 'Switch to moments' : 'Watch full debate'}
                data-debate-media-mode={media.mode}
                data-geo-analytics-label={fullMode ? 'Moments' : 'Full debate'}
                data-geo-analytics-intent="debate_media_mode"
                className="rounded-3xl flex h-8 shrink-0 items-center justify-center gap-1.5 bg-white/[0.047] px-2.5 text-[15px] font-normal tracking-[-0.25px] text-[#c8c8c8] transition-colors hover:bg-white/[0.125] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                {fullMode ? <MomentsGlyph /> : <FullDebateGlyph />}
                <span>{fullMode ? 'Moments' : 'Full debate'}</span>
              </button>
            ) : null}
          </div>
        </header>

        <ViewerStage
          debate={debate}
          spaceId={spaceId}
          active={active}
          fullMode={fullMode}
          playing={fullMode ? playing : true}
          ended={ended}
          moment={moment}
          momentKey={`${media.mode}:${momentIndex}:${revealCount}`}
          speakingHalf={speakingHalf}
          paneHalf={paneHalf}
          controls={viewerControls}
          onReplay={replay}
          onOpenComments={onOpenComments}
          transport={transport}
        >
          {!fullMode && reel ? (
            <MomentsCardPlayer
              ref={reelRef}
              debate={debate}
              moments={reel}
              topSlot={topSlot}
              active={active}
              mountMedia={!releaseMedia}
              upNext={buffer && !active}
              tapToPlay={false}
              onPlaybackRequest={onPlaybackRequest}
              onShowFullDebate={showFull}
              framed
              surface="debate_feed"
              viewer={{
                header,
                fit: landscape ? 'contain' : 'cover',
                initialIndex: reelStart,
                onMomentChange: setMomentIndex,
                onFinishedChange: setEnded,
                onTransportChange: setReelTransport,
              }}
            />
          ) : (
            <DebateFeedPlayer
              ref={playerRef}
              debate={debate}
              chrome="viewer"
              // While the moments read, or the turns placing a chosen moment, are out, the player
              // shows its stills and loads nothing, so no saved place resumes first.
              active={active && !media.pending && !media.fullStartPending}
              preload={preload && !media.pending && !media.fullStartPending}
              buffer={buffer && !media.pending && !media.fullStartPending}
              holdFullPlayback={false}
              releaseMedia={releaseMedia || media.pending || media.fullStartPending}
              initialSeekSeconds={media.fullChosen ? media.fullStartSeconds : initialSeekSeconds}
              framed
              onPlaybackRequest={onPlaybackRequest}
              onPlaybackState={onPlayerState}
              onPlayheadChange={onPlayheadChange}
              onSpeakerChange={setSpeakerSlot}
              onEndedChange={setEnded}
            />
          )}
        </ViewerStage>
      </article>
    </section>
  );
}

/** Each moment's spoken range on the recordings' clock, which the full player's playhead reads. */
function momentSpans(
  reel: DebateMoment[] | null,
  turns: readonly DebateMediaTurnSegment[] | null | undefined
): MomentSpan[] {
  if (!reel) return [];
  return reel.map(moment => {
    const start = momentExpandSeconds(moment, 0, turns);
    if (start === null) return { start: Infinity, end: -Infinity };
    const length =
      moment.debateStartMs !== null && moment.debateEndMs !== null
        ? (moment.debateEndMs - moment.debateStartMs) / 1000
        : (moment.durationMs ?? 0) / 1000;
    return { start, end: start + Math.max(1, length) };
  });
}

/**
 * The Full debate timeline, the prototype's `#elapsed` and `#full-seek`: the timecode, then an 8px
 * track (#414141, white as it plays) under a transparent range input. The seek lands on release, so
 * a drag is one measured seek rather than one per pixel.
 */
function ViewerSeekBar({
  playhead,
  playerRef,
  active,
  onSeek,
}: {
  playhead: PlayheadStore;
  playerRef: React.RefObject<DebateFeedPlayerHandle | null>;
  active: boolean;
  onSeek: () => void;
}) {
  const seconds = React.useSyncExternalStore(playhead.subscribe, playhead.get, playhead.get);
  const [dragging, setDragging] = React.useState<number | null>(null);
  const draggingRef = React.useRef<number | null>(null);
  const endMs = playerRef.current?.endMs() ?? null;
  const max = endMs !== null && endMs > 0 ? endMs / 1000 : Math.max(seconds, 1);
  const value = Math.min(dragging ?? seconds, max);
  const label = viewerTimecode(value);
  // Only a value the viewer moved: a Tab landing here (its keyup) or a press that moved nothing
  // seeks nowhere.
  const commit = () => {
    const next = draggingRef.current;
    if (next === null) return;
    draggingRef.current = null;
    setDragging(null);
    playerRef.current?.scrub(next);
    onSeek();
  };
  return (
    <>
      <span className="text-[14px] whitespace-nowrap text-[#c6c6c6] tabular-nums" data-viewer-timecode="">
        {label}
      </span>
      <span
        className="relative h-8 min-w-0 flex-1"
        style={{ '--progress': `${(100 * value) / max}%` } as React.CSSProperties}
      >
        <input
          type="range"
          aria-label="Debate playback position"
          aria-valuetext={label}
          min={0}
          max={max}
          step={0.1}
          value={value}
          disabled={!active}
          data-geo-analytics-label="Debate playback position"
          data-geo-analytics-intent="debate_viewer_seek"
          onChange={event => {
            draggingRef.current = Number(event.currentTarget.value);
            setDragging(draggingRef.current);
          }}
          // On the window, so a drag released off the bar still lands.
          onPointerDown={() => {
            const release = () => {
              window.removeEventListener('pointerup', release);
              window.removeEventListener('pointercancel', release);
              commit();
            };
            window.addEventListener('pointerup', release);
            window.addEventListener('pointercancel', release);
          }}
          onKeyUp={commit}
          className="peer absolute inset-0 m-0 size-full cursor-pointer opacity-0"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-[#414141] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-[3px] peer-focus-visible:outline-white"
        >
          <i className="block h-full w-[var(--progress)] rounded-full bg-white" />
        </span>
      </span>
    </>
  );
}

/**
 * Whether the full-mode transport stays up without a tap (GEO-3973): only for a pause the viewer
 * made. A debate loading, held for its pair, or about to autoplay after Next / Previous is not
 * paused, and a refused or failed one has the player's own control on screen.
 */
function fullTransportHeld(state: DebatePagePlayerState): boolean {
  return state.ready && !state.playing && state.userPaused === true && !state.autoplayBlocked && !state.error;
}

/** The viewer's transport (the prototype's `.transport`): back 10s, pause or play, on 10s. */
type ViewerTransport = {
  /** The button says Play. */
  paused: boolean;
  /** Up without a tap. */
  held: boolean;
  toggle: () => void;
  skip: (seconds: number) => void;
};

/** How long a tap keeps the transport up while the debate plays, as the prototype's `transport()`. */
const TRANSPORT_SHOW_MS = 3000;

/**
 * The speaking half's name, lifted above the vote overlay docked at the bottom of that half: the
 * prototype's pane is a column of identity, 8px (6px on a phone), then the overlay, inside a 16px
 * (10px) inset. Written out whole for each half so Tailwind builds them.
 */
const LIFTED_IDENTITY_CLASS = {
  top: '[&_[data-viewer-half=top]_[data-viewer-identity]]:bottom-[calc(var(--viewer-overlay-h)+24px)] md:[&_[data-viewer-half=top]_[data-viewer-identity]]:bottom-[calc(var(--viewer-overlay-h)+16px)]',
  bottom:
    '[&_[data-viewer-half=bottom]_[data-viewer-identity]]:bottom-[calc(var(--viewer-overlay-h)+24px)] md:[&_[data-viewer-half=bottom]_[data-viewer-identity]]:bottom-[calc(var(--viewer-overlay-h)+16px)]',
} as const;

/**
 * The full debate's split: the speaking pane takes 65.75% of the stage, as the prototype's
 * `#full-media` panes do; the other speaker keeps the rest. The live caption follows the seam. Not on a short landscape phone, where the
 * panes sit side by side. Written out whole for each half so Tailwind builds them.
 */
const SPEAKING_PANE_CLASS = {
  top: '[@media_not_all_and_(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:[&_[data-debate-slot][data-viewer-half=top]]:grow-[65.75] [@media_not_all_and_(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:[&_[data-debate-slot][data-viewer-half=bottom]]:grow-[34.25] [@media_not_all_and_(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:[&_[data-debate-subtitle]]:top-[65.75%]',
  bottom:
    '[@media_not_all_and_(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:[&_[data-debate-slot][data-viewer-half=top]]:grow-[34.25] [@media_not_all_and_(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:[&_[data-debate-slot][data-viewer-half=bottom]]:grow-[65.75] [@media_not_all_and_(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:[&_[data-debate-subtitle]]:top-[34.25%]',
} as const;

/**
 * The video, the vote overlay on the speaking half and the end screen: the prototype's `#full-media`
 * stage. The overlay shows the current moment's claim with Agree / Disagree on it, comments and
 * share, docked at the bottom of the speaking half with that speaker's name lifted above it; in Full
 * debate mode it fades after 7 s of playing unless the viewer voted, paused or is in it
 * (`tickOverlay`), and a new moment, a tap on the video, a seek or focus moving in the panel brings
 * it back. A tap also brings up the transport for 3 s, and it stays up while the debate is paused.
 */
function ViewerStage({
  debate,
  spaceId,
  active,
  fullMode,
  playing,
  ended,
  moment,
  momentKey,
  speakingHalf,
  paneHalf,
  controls,
  onReplay,
  onOpenComments,
  transport,
  children,
}: {
  debate: Debate;
  spaceId: string;
  active: boolean;
  fullMode: boolean;
  playing: boolean;
  ended: boolean;
  moment: DebateMoment | null;
  /** Changes with the moment on screen and the mode: the overlay comes back for each. */
  momentKey: string;
  /** The half whose moment claim is docked. */
  speakingHalf: 'top' | 'bottom';
  /** The half whose speaker has the turn in the full debate, larger; null for an even split. */
  paneHalf: 'top' | 'bottom' | null;
  /** Whether the viewer draws its transport: not over a player with its own controls. */
  controls: boolean;
  onReplay: () => void;
  onOpenComments: () => void;
  transport: ViewerTransport;
  children: React.ReactNode;
}) {
  const docked = useMediaQuery(LANDSCAPE_QUERY);
  const [voted, setVoted] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const [away, setAway] = React.useState(false);
  const clockRef = React.useRef<OverlayClock>(revealOverlay(0));

  const reveal = React.useCallback(() => {
    clockRef.current = revealOverlay(performance.now());
    setAway(false);
  }, []);
  // A new moment, a mode switch, the debate becoming the one shown: the claim comes back.
  React.useEffect(() => {
    reveal();
  }, [momentKey, active, reveal]);

  const keep = { voted, focused, paused: !playing, docked };
  const latestState = React.useRef({ fullMode, playing, keep });
  latestState.current = { fullMode, playing, keep };
  React.useEffect(() => {
    if (!active || !fullMode) return;
    clockRef.current = { ...clockRef.current, lastTickMs: performance.now() };
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const { clock, away } = tickOverlay(clockRef.current, performance.now(), latestState.current);
      clockRef.current = clock;
      setAway(away);
    }, 200);
    return () => window.clearInterval(timer);
  }, [active, fullMode]);
  const hidden = fullMode && away && !voted && !focused && playing && !docked;

  // The transport: up for 3 s after a tap, and while the debate is paused or it has focus.
  const [tapCount, bumpTap] = React.useReducer((count: number) => count + 1, 0);
  const [tapped, setTapped] = React.useState(false);
  const [transportFocused, setTransportFocused] = React.useState(false);
  React.useEffect(() => {
    if (tapCount === 0) return;
    setTapped(true);
    const timer = window.setTimeout(() => setTapped(false), TRANSPORT_SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [tapCount]);
  // The transport unmounts off screen and on the end screen without a blur, so a hold from the
  // keyboard would otherwise outlive it and keep it up over the debate when it comes back.
  const transportMounted = active && !ended && controls;
  const replayRef = React.useRef<HTMLButtonElement | null>(null);
  const transportFocusedRef = React.useRef(transportFocused);
  transportFocusedRef.current = transportFocused;
  React.useEffect(() => {
    if (transportMounted) return;
    // Ended under the keyboard (Forward 10 seconds near the end): the button it was on went with the
    // transport, so focus goes to Replay, the one control left, rather than to the page.
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (ended && transportFocusedRef.current && lost) replayRef.current?.focus({ preventScroll: true });
    setTransportFocused(false);
  }, [transportMounted, ended]);
  const transportShown = transportMounted && (transport.held || tapped || transportFocused);
  const onStagePress = (event: React.PointerEvent) => {
    reveal();
    // A press on the overlay is a vote or an action, not a tap on the video.
    if (event.target instanceof Element && event.target.closest('[data-viewer-overlay]')) return;
    bumpTap();
  };

  const claim = useMomentClaim(debate, moment, active);
  const share = useDebateShareAction();
  const { totalCount: commentCount } = useComments({ entityId: debate.id, spaceId });
  // A side held on an earlier moment's claim says nothing about one with no vote to hold.
  const hasTarget = claim.target !== null;
  React.useEffect(() => {
    if (!hasTarget) setVoted(false);
  }, [hasTarget]);

  // The overlay's height, for the speaking half's name to sit above it.
  const [overlay, setOverlay] = React.useState<HTMLDivElement | null>(null);
  const [overlayHeight, setOverlayHeight] = React.useState(0);
  React.useEffect(() => {
    if (!overlay) {
      setOverlayHeight(0);
      return;
    }
    const measure = () => setOverlayHeight(Math.round(overlay.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(overlay);
    return () => observer.disconnect();
  }, [overlay]);
  const lifted = claim.text != null && !hidden && !docked && overlayHeight > 0;
  // The transport sits in the larger pane, or with the claim when the split is even.
  const transportHalf = paneHalf ?? speakingHalf;

  const actions = (
    <DebateInteractionBar
      commentCount={commentCount}
      onComment={onOpenComments}
      onShare={share.onOpen}
      shareOpen={share.open}
      variant="circles"
      tone="viewer"
    />
  );

  return (
    <div
      data-speaking-half={speakingHalf}
      style={
        {
          ...(lifted ? { '--viewer-overlay-h': `${overlayHeight}px` } : null),
          // What the transport keeps clear of at the foot of the speaking half: the overlay and the name
          // above it (16 + 8 + 32px), or the name alone.
          '--viewer-transport-clear': lifted && transportHalf === speakingHalf ? `${overlayHeight + 56}px` : '44px',
        } as React.CSSProperties
      }
      className={cx(
        'relative min-h-0 flex-1',
        lifted && LIFTED_IDENTITY_CLASS[speakingHalf],
        `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:grid [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:grid-rows-[minmax(0,1fr)_auto]`
      )}
      // Any press on the video brings the claim and the transport back, as the prototype's tap on the
      // stage does.
      onPointerDownCapture={onStagePress}
    >
      <div
        className={cx(
          'absolute inset-0 z-[1] flex flex-col overflow-hidden rounded-[19px] bg-[#151515]',
          // The full player (its root carries `data-debate-ready`, under a `contents` wrapper) fills the
          // stage, and its two tiles share the height instead of keeping their card aspect; on a
          // landscape phone they sit side by side, as the prototype's panes do.
          '[&_[data-debate-ready]]:min-h-0 [&_[data-debate-ready]]:flex-1 [&_[data-debate-slot]]:aspect-auto [&_[data-debate-slot]]:min-h-0 [&_[data-debate-slot]]:flex-1',
          // The speaker gets the larger pane, moving with the turn.
          paneHalf && SPEAKING_PANE_CLASS[paneHalf],
          '[&_[data-debate-slot]]:transition-[flex-grow] [&_[data-debate-slot]]:duration-300 motion-reduce:[&_[data-debate-slot]]:transition-none',
          `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:relative [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:inset-auto [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:[&_[data-debate-ready]]:flex-row`
        )}
      >
        {children}
      </div>

      {transportMounted ? (
        <div
          data-viewer-transport=""
          data-shown={transportShown ? 'true' : undefined}
          inert={!transportShown}
          aria-hidden={!transportShown || undefined}
          // Keyboard focus holds it up. A click focuses the button too (Chrome, Firefox), and that must
          // not keep it over a playing debate past the tap's 3 s.
          onFocus={event => setTransportFocused(keyboardFocused(event.target))}
          // A key pressed on a button a click focused is the keyboard too: without this, Space on a
          // clicked Play would drop the transport, and focus with it, as the debate starts.
          onKeyDown={() => setTransportFocused(true)}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTransportFocused(false);
          }}
          className={cx(
            'absolute left-1/2 z-[15] flex -translate-x-1/2 -translate-y-1/2 items-center gap-6',
            'transition-[opacity,scale,top] duration-150 motion-reduce:transition-none',
            // In the speaking pane, centred in the room above its name and overlay. The prototype puts
            // it min(23%, 100px) into its 65.75% pane, which would land on the overlay at short heights.
            paneHalf
              ? paneHalf === 'top'
                ? 'top-[calc((65.75%-var(--viewer-transport-clear))/2)]'
                : 'top-[calc(34.25%+(65.75%-var(--viewer-transport-clear))/2)]'
              : transportHalf === 'top'
                ? 'top-[calc((50%-var(--viewer-transport-clear))/2)]'
                : 'top-[calc(50%+(50%-var(--viewer-transport-clear))/2)]',
            `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:top-[45%]`,
            transportShown ? 'opacity-100' : 'pointer-events-none scale-[0.94] opacity-0'
          )}
        >
          <TransportButton label="Rewind 10 seconds" onClick={() => transport.skip(-10)}>
            <SkipGlyph back />
          </TransportButton>
          <TransportButton label={transport.paused ? 'Play debate' : 'Pause debate'} onClick={transport.toggle}>
            {transport.paused ? <TransportPlayGlyph /> : <TransportPauseGlyph />}
          </TransportButton>
          <TransportButton label="Forward 10 seconds" onClick={() => transport.skip(10)}>
            <SkipGlyph />
          </TransportButton>
        </div>
      ) : null}

      {claim.text ? (
        <div
          data-viewer-overlay-dock=""
          className={cx(
            // The speaking pane, inset as the prototype's, the overlay at its foot.
            'pointer-events-none absolute inset-x-0 z-[20] flex flex-col justify-end p-4 md:p-2.5',
            !paneHalf ? 'h-1/2' : paneHalf === speakingHalf ? 'h-[65.75%]' : 'h-[34.25%]',
            'transition-[height] duration-300 motion-reduce:transition-none',
            speakingHalf === 'top' ? 'top-0' : 'bottom-0',
            `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:relative [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:inset-auto [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:row-start-2 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:block [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:h-auto [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:p-0`
          )}
        >
          <div
            ref={setOverlay}
            data-viewer-overlay=""
            data-away={hidden ? 'true' : undefined}
            aria-hidden={hidden || undefined}
            inert={hidden}
            onFocus={() => setFocused(true)}
            onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
            }}
            className={cx(
              // At most the half less the name's 52px above it, scrolling inside past that.
              'pointer-events-auto max-h-[calc(100%-52px)] min-h-0 shrink overflow-auto overscroll-contain rounded-[19px] border border-white/25 bg-[rgb(20_17_19/0.58)] p-3 text-white',
              'transition-[opacity,translate] duration-[220ms,280ms] motion-reduce:transition-none',
              hidden ? 'invisible translate-y-full opacity-0' : 'opacity-100',
              'md:rounded-2xl md:p-2.5',
              `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:grid [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:max-h-[38dvh] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:grid-cols-[minmax(0,1fr)_minmax(245px,48%)] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:items-center [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:gap-3.5 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:rounded-none [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:border-0 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:bg-[#222] [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:px-3.5 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:py-2`
            )}
          >
            <p className="m-0 w-full text-[16px] leading-5 font-[450] tracking-[-0.3px]">{claim.text}</p>
            <div
              className={cx(
                'mt-4',
                `[@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:mt-0`
              )}
            >
              {claim.target ? (
                <ClaimPositions
                  key={`${claim.target.space_id}:${claim.target.claim_entity_id}`}
                  claim={claim.target}
                  enabled={active}
                  look="viewer"
                  onHoldsSideChange={setVoted}
                  wideActions={false}
                  actions={actions}
                />
              ) : (
                // A moment whose claim the graph does not list: nothing to vote on, but the debate's
                // comments and share stay.
                <div className="flex justify-end">{actions}</div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {ended ? (
        // The prototype's `.end-screen`: the stage blurred under one centred Replay, a 46px white pill.
        <div
          data-viewer-end-screen=""
          className="absolute inset-0 z-[40] grid place-items-center rounded-[19px] bg-[#100e10]/30 p-[22px] backdrop-blur-[20px]"
        >
          <button
            ref={replayRef}
            type="button"
            onClick={onReplay}
            data-geo-analytics-label="Replay"
            data-geo-analytics-intent="debate_viewer_replay"
            className="grid h-[46px] place-items-center rounded-[24px] bg-white px-0 text-center text-[16px] leading-none text-[#151515] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Replay
          </button>
        </div>
      ) : null}

      <DebateShareDialog
        open={share.open}
        onOpenChange={share.onOpenChange}
        debate={debate}
        spaceId={spaceId}
        openerRef={share.openerRef}
      />
    </div>
  );
}

/** Focus that came from the keyboard: `:focus-visible`, or any focus where the browser can't say. */
function keyboardFocused(element: Element): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}

/** One of the transport's circles: 36px (38px on a phone) on #16161650 over an 8px blur. */
function TransportButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={event => {
        event.stopPropagation();
        onClick();
      }}
      className="grid size-9 place-items-center rounded-full bg-[rgb(22_22_22/0.314)] text-white backdrop-blur-[8px] hover:bg-[#1119] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white md:size-[38px]"
    >
      {children}
    </button>
  );
}

/** The prototype's `skipIcon`: a circular arrow with "10" in it, mirrored for back. */
function SkipGlyph({ back = false }: { back?: boolean }) {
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

function TransportPlayGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6">
      <path d="M8 5.5v13l10.5-6.5L8 5.5Z" fill="currentColor" />
    </svg>
  );
}

function TransportPauseGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6">
      <rect x="6.5" y="5" width="3.5" height="14" rx="1" fill="currentColor" />
      <rect x="14" y="5" width="3.5" height="14" rx="1" fill="currentColor" />
    </svg>
  );
}

/**
 * The claim over the video. The debate's own claim (voted on as itself) when there is no moment or
 * the moment's claim is the debate's; else the moment's claim, voted on as that claim where the
 * debate's claims include it, and with no vote where the graph does not list it, so a vote never
 * lands on a claim other than the one shown.
 */
function useMomentClaim(debate: Debate, moment: DebateMoment | null, enabled: boolean) {
  const { transcript } = useDrawableDebateClaims(debate, enabled && moment?.claimText != null);
  const momentText = moment?.claimText ?? null;
  return React.useMemo(() => {
    const own = { text: debate.claim.claim, target: debate.claim.claim_entity_id ? debate.claim : null };
    if (!momentText || sameClaimText(momentText, debate.claim.claim)) return own;
    const match = transcript.claims.all.find(claim => claim.spaceId && sameClaimText(claim.text, momentText));
    return {
      text: momentText,
      target: match
        ? { ...debate.claim, claim_entity_id: match.id, space_id: match.spaceId!, claim: match.text }
        : null,
    };
  }, [debate.claim, momentText, transcript.claims.all]);
}

/** The prototype's `assets/guest/full-moments.svg`: two bars and a card, shown in full mode to switch back. */
function MomentsGlyph() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      data-mode-glyph="moments"
      className="size-[18px] opacity-80"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3.125 4.7917V15.2084" />
      <path d="M6.458 3.9583V16.0416" />
      <path d="M16.874 5.0897V14.9104C16.874 15.3042 16.599 15.6443 16.213 15.7257L10.797 16.8708C10.279 16.9803 9.791 16.5851 9.791 16.0555V3.9447C9.791 3.4151 10.279 3.0198 10.797 3.1293L16.213 4.2744C16.599 4.3559 16.874 4.6959 16.874 5.0897Z" />
    </svg>
  );
}

/** The prototype's `assets/native/mode-debate.svg` (a clapperboard), shown in moments mode to watch it all. */
function FullDebateGlyph() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      data-mode-glyph="full"
      className="size-[18px] opacity-80"
      stroke="currentColor"
      strokeWidth="1.25"
    >
      <g opacity="0.72">
        <path
          d="M4.79167 3.125H15.2083C16.1288 3.125 16.875 3.87119 16.875 4.79167V15.2083C16.875 16.1288 16.1288 16.875 15.2083 16.875H4.79167C3.87119 16.875 3.125 16.1288 3.125 15.2083V4.79167C3.125 3.87119 3.87119 3.125 4.79167 3.125Z"
          strokeLinejoin="round"
        />
        <path d="M3.33301 7.29175H16.6663" />
        <path d="M6.875 7.29167L8.54167 3.125" />
        <path d="M11.458 7.29167L13.1247 3.125" />
      </g>
    </svg>
  );
}
