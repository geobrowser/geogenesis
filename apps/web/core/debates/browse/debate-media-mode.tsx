'use client';

import * as React from 'react';

import cx from 'classnames';

import { useDebateMedia } from '../hooks';
import type { DebateMoment } from '../moments-player/debate-moments';
import { momentExpandSeconds } from '../moments-player/moment-expand-time';
import { useDebateMoments } from '../moments-player/use-debate-moments';
import { useInlinePlaybackUnavailable } from './inline-playback';

/**
 * What a debate card's video shows (GEO-3833): the debate's moments one after another, or the full
 * debate's two synchronized recordings. A card with moments starts on them, and the viewer switches
 * with the button at the video's top right. One without any has only the full debate, and no button.
 */
export type DebateMediaMode = 'moments' | 'full';

/** Where in the reel the viewer pressed Full debate: a moment and the position in its clip. */
export type MomentPosition = { moment: DebateMoment; clipMs: number };

/** `seconds`: the start placed on the recordings' clock, fixed once the turns are first read. */
type ModeChoice = { mode: DebateMediaMode; start: MomentPosition | null; seconds?: number | null };

const ON_MOMENTS: ModeChoice = { mode: 'moments', start: null };

/**
 * `NEXT_PUBLIC_DEBATE_CARD_MOMENTS_OFF=1` turns the cards' moments off everywhere: no read, no reel and
 * no switch, so every card plays the full debate as before GEO-3833.
 */
export function debateCardMomentsOff(): boolean {
  return process.env.NEXT_PUBLIC_DEBATE_CARD_MOMENTS_OFF === '1';
}

export type DebateMediaModeState = {
  /** The moments to play, or null when the card has only the full debate. */
  reel: DebateMoment[] | null;
  /** The moments read has not settled: the card shows its stills and loads no recording yet. */
  pending: boolean;
  /** What the video shows now. Always `full` without a reel. */
  mode: DebateMediaMode;
  /**
   * Where the full debate starts, in seconds on the recordings' clock: the moment the viewer was
   * watching when they switched, or null for the beginning.
   */
  fullStartSeconds: number | null;
  /**
   * The full debate was chosen at a moment but the turns that place it on the recordings' clock
   * are still being read: the full player waits rather than start at the wrong second.
   */
  fullStartPending: boolean;
  /** The viewer chose the full debate here, so it plays without waiting for a tap on a held card. */
  fullChosen: boolean;
  showFull: (start: MomentPosition | null) => void;
  showMoments: () => void;
};

/**
 * The moments read and the mode for one card.
 *
 * `enabled` is the card's media window (an Explore card near the viewport, a feed card inside its
 * preload window). The read runs only inside it, and the mode goes back to Moments each time the card
 * leaves it, so every card the viewer reaches starts on its moments: the choice belongs to one
 * viewing of one card, not to the feed.
 *
 * Nothing is read where the browser cannot play inline (TikTok): the full player hands over to its
 * combined player there, and there is no reel or button. Nor with {@link debateCardMomentsOff}.
 *
 * A reel stays once it has been shown, even if its own Retry re-read fails, so it can say the refresh
 * failed instead of turning into the full player. A first read that fails leaves the full debate.
 */
export function useDebateMediaMode(
  debateId: string,
  {
    enabled,
    initialMode = 'moments',
    priority,
  }: { enabled: boolean; initialMode?: DebateMediaMode; priority?: RequestPriority }
): DebateMediaModeState {
  const inlineUnavailable = useInlinePlaybackUnavailable();
  const noReel = inlineUnavailable || debateCardMomentsOff();
  const read = useDebateMoments(debateId, { enabled: enabled && !noReel, priority });
  const [shownReel, setShownReel] = React.useState<DebateMoment[] | null>(null);
  // A card whose first read failed (or timed out) plays the full debate for the rest of this viewing:
  // a later read that succeeds never swaps a playing card into the reel.
  const [fullOnly, setFullOnly] = React.useState(false);
  if (enabled && !noReel && !fullOnly && shownReel === null && read.status === 'error') setFullOnly(true);
  if (!enabled && fullOnly) setFullOnly(false);
  const readyReel = !noReel && !fullOnly && read.status === 'ready' && read.moments.length > 0 ? read.moments : null;
  if (readyReel && readyReel !== shownReel) setShownReel(readyReel);
  const reel = readyReel ?? (!noReel && !fullOnly && read.status === 'error' ? shownReel : null);
  const pending = !noReel && !fullOnly && read.status === 'loading';

  // The viewer's choice on this viewing of the card; null until they press the button.
  const [choice, setChoice] = React.useState<ModeChoice | null>(null);
  // Out of the media window: the next viewing starts where every card does.
  if (!enabled && choice !== null) setChoice(null);

  const showFull = React.useCallback((start: MomentPosition | null) => setChoice({ mode: 'full', start }), []);
  const showMoments = React.useCallback(() => setChoice(ON_MOMENTS), []);

  const mode = reel ? (choice?.mode ?? initialMode) : 'full';
  // Placed once the media read settles; a debate without turns (or whose read failed) keeps the
  // rendered time. The same cached read the full player makes.
  const start = reel && choice?.mode === 'full' ? choice.start : null;
  const placed = choice?.seconds !== undefined;
  const mediaRead = useDebateMedia(debateId, enabled && start !== null && !placed);
  const turnsSettled = mediaRead.data !== undefined || mediaRead.isError;
  if (choice && start && !placed && turnsSettled) {
    setChoice({ ...choice, seconds: momentExpandSeconds(start.moment, start.clipMs, mediaRead.data?.turn_segments) });
  }
  const fullStartSeconds = start ? (choice?.seconds ?? null) : null;
  return {
    reel,
    pending,
    mode,
    fullStartSeconds,
    fullStartPending: start !== null && !placed,
    fullChosen: reel !== null && choice?.mode === 'full',
    showFull,
    showMoments,
  };
}

const LABELS: Record<DebateMediaMode, string> = { moments: 'Moments', full: 'Full debate' };

/**
 * The button at the top right of a debate card's video that switches it to whichever of its moments
 * or the full debate it is not showing: "Full debate" on the moments, "Moments" on the full debate.
 * Drawn by whichever player is showing, in the same place and the same style, so it does not move as
 * the video under it changes. The player that draws it moves its own top-right furniture out of its
 * way.
 *
 * `compact` is the ~300px gallery card's (a profile's Activity): the same words, smaller, so the
 * button and the player's top-left controls share the row.
 */
export function DebateMediaModeToggle({
  mode,
  onChange,
  compact = false,
  className,
}: {
  mode: DebateMediaMode;
  onChange: (mode: DebateMediaMode) => void;
  compact?: boolean;
  className?: string;
}) {
  const next: DebateMediaMode = mode === 'moments' ? 'full' : 'moments';
  const label = LABELS[next];
  return (
    <button
      type="button"
      data-debate-media-mode={mode}
      data-geo-analytics-label={label}
      data-geo-analytics-intent="debate_media_mode"
      onClick={() => onChange(next)}
      className={cx(
        'z-[12] flex cursor-pointer items-center rounded-full bg-[#151515]/60 leading-none font-semibold whitespace-nowrap text-white backdrop-blur-sm transition-colors hover:bg-[#151515]/75 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white',
        compact ? 'h-7 px-2.5 text-[11px]' : 'h-9 px-3.5 text-[13px]',
        className
      )}
    >
      {label}
    </button>
  );
}
