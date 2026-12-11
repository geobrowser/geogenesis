'use client';

import { useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import cx from 'classnames';
import { createPortal } from 'react-dom';

import { useActionScope } from '~/core/action-context-provider';
import { FollowButton } from '~/core/follows/follow-button';
import { validateSpaceId } from '~/core/io/rest/validation';
import { responsePositionLabel } from '~/core/responses/entity-response';
import {
  gestureUnlocksEachMediaElement,
  markGestureVideoUnlocked,
  unlockGestureVideo,
} from '~/core/utils/video/gesture-media-pool';
import { reattachVideoSource, releaseVideo } from '~/core/utils/video/release-video';
import { renderSwappedVideo } from '~/core/utils/video/swapped-video-frame';

import { Avatar } from '~/design-system/avatar';

import type { Debate, DebateParticipant } from '../api';
import { useBlockedPageTap } from '../browse/blocked-page-tap';
import { DebateMediaModeToggle, type MomentPosition } from '../browse/debate-media-mode';
import {
  EXPLORE_CAPTION_UNDER_SEAM_CLASS,
  EXPLORE_UNDER_TRANSPORT_CLASS,
  type ExploreMediaTools,
  ExplorePlayGlyph,
  ExploreReservedTool,
  ExploreRoundTool,
  ExploreSoundGlyph,
  ExploreToolsCluster,
  ExploreTransport,
} from '../browse/explore-media-tools';
import { FeedVideo } from '../browse/feed-video';
import { Speaker, SpeakerMuted } from '../browse/icons';
import { useOpenDebaterProfile } from '../browse/use-open-debater-profile';
import { speakerShortLabel } from '../debater-name';
import { useParticipantBylines } from '../participant-bylines';
import { speakerStillContentUrl } from '../speaker-still';
import { useFeedSoundPreference } from '../use-debate-playback';
import { markDebateWatched } from '../watched-debates';
import { ClipPlaybackAnalytics, type ClipSurface, type MomentEndReason } from './clip-playback-analytics';
import { type DebateMoment, momentCaptionAt } from './debate-moments';
import { segmentFill } from './debate-moments-player';
import { initialStoryState, storyReducer } from './story-state';
import { debateMomentsQueryKey } from './use-debate-moments';

/** How long the clip on screen has to have played before the spare loads the next one. */
const PRELOAD_NEXT_DELAY_MS = 1000;
/** Clip-tick cadence for the measurement, as the full player's. */
const SAMPLE_INTERVAL_MS = 500;

export type MomentsCardPlayerProps = {
  debate: Debate;
  moments: DebateMoment[];
  /** The speakers' stills, painted until the first clip shows a frame. */
  stills?: { slot1: string | null; slot2: string | null } | null;
  /** The slot the Agree speaker is in, drawn on top (`compositeTopSlot`). */
  topSlot: 1 | 2;
  /** The card is the one the viewer is watching: it plays (a feed card in view, a tapped card). */
  active: boolean;
  /**
   * Whether the card holds its two `<video>` elements. Off, it shows the stills and holds nothing.
   * The card mounts them only while it is on screen or up next, so a feed's far cards download
   * nothing.
   */
  mountMedia: boolean;
  /** The card is up next in a feed: its first clip loads ahead, so it starts the moment it is reached. */
  upNext: boolean;
  /** The card plays only once tapped (outside a feed, GEO-3812). */
  tapToPlay: boolean;
  /** A tap-to-play card's Play, called inside the tap so the card becomes the active one. */
  onPlaybackRequest?: () => void;
  /**
   * The viewer switched this card to the full debate, with the button at the top right or from a
   * reel that could not play. Told the moment on screen and the place in its clip, so the full
   * debate can start there (see `useDebateMediaMode`).
   */
  onShowFullDebate: (start: MomentPosition | null) => void;
  /**
   * Draw the moments bar over the clip on every size, as on a phone, so the reel takes exactly the
   * two-tile player's height and switching between them moves nothing below (the full-screen feed,
   * whose card is sized without a row above the video).
   */
  barOverClip?: boolean;
  /** The host's frame clips the clip (the full-screen feed's card), so the clip draws no corners. */
  framed?: boolean;
  /** Where the card is, for its measurement: Explore (and the other card hosts), or the full-screen feed. */
  surface?: 'explore' | 'debate_feed';
  /** A ~300px gallery card's: the Moments / Full debate button at its compact size. */
  compact?: boolean;
  /**
   * The Explore redesign's card (GEO-3963), drawn as the prototype's feed card: the clip fills the
   * card's media box with no moments bar (the bars are full screen's), the speakers' stills until it
   * first plays with the prototype's 50px Play over them, the round tools at the top right (sound,
   * then the card's full screen and share), the transport while paused, and each speaker as a face,
   * a "+" and a name. No Moments / Full debate button: that switch is full screen's.
   */
  exploreTools?: ExploreMediaTools;
  /**
   * The full-screen viewer's reel (GEO-3973, the prototype's `#immersive`): the moment bars and
   * "Moment X of N" are drawn in the viewer's header instead of over the clip, the Moments / Full
   * debate button is the viewer's, the clip fills the viewer's media area, and the viewer learns
   * which moment is on screen and when the reel has finished.
   */
  viewer?: MomentsViewerChrome;
  /** The viewer's controls: its header button and its end screen's Replay. */
  ref?: React.Ref<MomentsCardPlayerHandle>;
};

export type MomentsViewerChrome = {
  /** Where the bars go: the viewer header's playback row. Null until it has mounted. */
  header: HTMLElement | null;
  /** How the clip fills the viewer's stage: `cover` (the default), or `contain` on a short, wide one. */
  fit?: 'cover' | 'contain';
  /** The moment to start on: the one the full debate was at when the viewer switched. */
  initialIndex?: number;
  /** The moment on screen, as it changes (and once on mount). */
  onMomentChange?: (index: number) => void;
  /** The last moment has ended (true), or the reel was started again (false). */
  onFinishedChange?: (finished: boolean) => void;
  /**
   * For the viewer's transport: `paused` when its middle button would play (what the clip's own middle
   * third says, so the two never name opposite actions), `held` while the viewer paused the reel.
   */
  onTransportChange?: (state: { paused: boolean; held: boolean }) => void;
};

export type MomentsCardPlayerHandle = {
  /** The header's "Full debate": to the full debate at the moment on screen. */
  showFullDebate: () => void;
  /** The end screen's Replay: the reel from its first moment. */
  replay: () => void;
  /** The viewer's transport: its middle button, as a tap on the clip's middle third. */
  togglePause: () => void;
  /** The viewer's transport: 10s back or on, inside the moment on screen as the prototype's `skipTime`. */
  skip: (seconds: number) => void;
};

type SlotIndex = 0 | 1;

/**
 * The Explore card's moments reel (GEO-3833), as the debates app's card plays it
 * (debates-react-native `LiveMomentPlayer.tsx`): the debate's moment clips one after another, a
 * bar per moment, thirds to step back, pause and step on, captions at the seam, and the button
 * that switches the card to the full debate at the moment on screen (`DebateMediaModeToggle`).
 *
 * Two `<video>` elements, alternating as the app's two players do: while one plays its moment, the
 * other loads the next, and the swap waits for the new clip's first frame with the old one's last
 * frame still showing — so a hand-off is a cut, not a black frame and a spinner. Both come from the
 * gesture pool (`FeedVideo pooled`) on iOS, so the tap that gave one card sound reaches the next
 * card's elements too (GEO-3594).
 *
 * The clip is both speakers stacked in one picture. When the Agree speaker recorded in slot 2, a
 * canvas over each element paints its halves exchanged, as the app does.
 *
 * Not `DebateMomentsPlayer`, which the ranking compare view and the Best debates popup use: that
 * one plays a single element after a press, with a full-debate mode. Only its pure pieces are
 * shared (`story-state.ts`, `segmentFill`, the moments read).
 */
export function MomentsCardPlayer(props: MomentsCardPlayerProps) {
  // A re-cut reel (new clip ids) starts from a fresh state.
  return <MomentsCardReel key={props.moments.map(moment => moment.id).join(',')} {...props} />;
}

function MomentsCardReel({
  debate,
  moments,
  stills,
  topSlot,
  active,
  mountMedia,
  upNext,
  tapToPlay,
  onPlaybackRequest,
  onShowFullDebate,
  barOverClip = false,
  framed = false,
  surface = 'explore',
  compact = false,
  exploreTools,
  viewer,
  ref,
}: MomentsCardPlayerProps) {
  const exploreLook = exploreTools != null;
  const queryClient = useQueryClient();
  // The viewer can start the reel on a later moment; every card starts on the first.
  const [startIndex] = React.useState(() =>
    Math.min(Math.max(0, Math.floor(viewer?.initialIndex ?? 0)), Math.max(0, moments.length - 1))
  );
  const [story, dispatch] = React.useReducer(storyReducer, moments.length, count => ({
    ...initialStoryState(count),
    index: startIndex,
  }));
  const count = moments.length;
  const index = Math.min(story.index, count - 1);
  const moment = moments[index]!;

  /** Which moment each element holds. Slot 0 starts on the first one shown. */
  const [slots, setSlots] = React.useState<[number | null, number | null]>([startIndex, null]);
  /** The element holding the moment on screen. */
  const [currentSlot, setCurrentSlot] = React.useState<SlotIndex>(0);
  /** The element drawn on top. It becomes `currentSlot` once that one has a frame to show. */
  const [visibleSlot, setVisibleSlot] = React.useState<SlotIndex>(0);
  /** A clip has a frame up (a tap-to-play one, has played): the stills give way until the elements go. */
  const [painted, setPainted] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  /** The reel has played at all: the explore card keeps its poster Play up until then. */
  const [played, setPlayed] = React.useState(false);
  const [userPaused, setUserPaused] = React.useState(false);
  /** The browser refused to start the clip without a tap: "Tap to play". */
  const [blocked, setBlocked] = React.useState(false);
  /** The browser made this card play muted though the viewer wants sound (iOS, per element). */
  const [soundBlocked, setSoundBlocked] = React.useState(false);
  const [clip, setClip] = React.useState({ index: startIndex, ms: 0, durationMs: null as number | null });
  const [failed, setFailed] = React.useState(false);
  const [retrying, setRetrying] = React.useState(false);
  const [retryError, setRetryError] = React.useState<string | null>(null);

  const slot0Ref = React.useRef<HTMLVideoElement | null>(null);
  const slot1Ref = React.useRef<HTMLVideoElement | null>(null);
  const refs = React.useMemo(() => [slot0Ref, slot1Ref] as const, []);
  const pooled = React.useMemo(() => gestureUnlocksEachMediaElement(), []);
  const attemptsRef = React.useRef(new Map<number, number>());
  /** Where the viewer was when the card let its elements go, so it picks up there when it is back. */
  const resumeRef = React.useRef<{ index: number; ms: number } | null>(null);

  const sound = useFeedSoundPreference();
  const muted = sound.muted || soundBlocked;
  const mutedByDefault = muted && !sound.muteChosen;

  const clipMs = clip.index === index ? clip.ms : 0;
  const clipLengthMs = (clip.index === index ? clip.durationMs : null) ?? moment.durationMs;

  // Measurement, one per card presentation. The list and position are the card's own (its feed,
  // a profile's gallery, a claim's tab) and the feed arm behind it, as its votes and shares report.
  const scope = useActionScope();
  const scopeRef = React.useRef(scope);
  scopeRef.current = scope;
  const [analytics] = React.useState(
    () =>
      new ClipPlaybackAnalytics(debate.id, (): ClipSurface => {
        const scope = scopeRef.current;
        return {
          playback_surface: surface === 'debate_feed' ? 'fullscreen_moment' : 'explore',
          component: surface === 'debate_feed' ? 'debate_feed_card' : 'explore_feed_card',
          list_id: scope.list_id ?? (surface === 'debate_feed' ? 'debate_feed' : 'explore'),
          target_id: debate.id,
          target_type: 'debate',
          item_position: scope.item_position,
          feed_version: scope.feed_version,
          feed_arm: scope.feed_arm,
          feed_experiment_id: scope.feed_experiment_id,
          feed_exploration: scope.feed_exploration,
          feed_slot: scope.feed_slot,
        };
      })
  );
  React.useEffect(() => () => analytics.dispose(), [analytics]);

  const wantPlay = active && mountMedia && !userPaused && !story.finished && !blocked && !failed;
  const live = active && mountMedia;

  /** Show moment `target`: in the element already holding it, else the one not on screen. */
  const moveTo = (target: number, reason: MomentEndReason = 'skipped') => {
    if (target < 0 || target >= count) return;
    analytics.show(moments[target]!, target, reason);
    const holding: SlotIndex | null = slots[0] === target ? 0 : slots[1] === target ? 1 : null;
    const slot: SlotIndex = holding ?? (visibleSlot === 0 ? 1 : 0);
    if (holding === null) setSlots(current => (slot === 0 ? [target, current[1]] : [current[0], target]));
    else {
      // Already loaded (the moment just played, or the one preloaded): from its start.
      const video = refs[slot].current;
      if (video && video.readyState >= 1) video.currentTime = 0;
    }
    setCurrentSlot(slot);
    setFailed(false);
    setClip({ index: target, ms: 0, durationMs: null });
    dispatch({ type: 'goTo', index: target });
  };

  // The moment on screen, measured: shown on mount, and live while the card plays.
  React.useEffect(() => {
    analytics.show(moments[index]!, index);
  }, [analytics, moments, index]);
  React.useEffect(() => {
    const update = () => analytics.setLive(live && inForeground());
    update();
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
    };
  }, [analytics, live]);

  // The app pauses a card that stops being the one shown and plays the one that becomes it.
  const wasActiveRef = React.useRef(active);
  React.useEffect(() => {
    const was = wasActiveRef.current;
    wasActiveRef.current = active;
    if (was === active || userPaused || story.finished || !mountMedia) return;
    analytics.control(active ? 'autoplay_resume' : 'autoplay_pause', 'autoplay');
  }, [active, analytics, mountMedia, story.finished, userPaused]);

  const start = React.useCallback(
    (video: HTMLVideoElement) => {
      analytics.wantPlay(performance.now());
      const attempt = video.play();
      void attempt?.catch((error: unknown) => {
        const name = (error as { name?: unknown } | null)?.name;
        if (name !== 'NotAllowedError') return;
        // Refused with sound: play this card muted rather than not at all, and let the next card
        // ask again (GEO-3594). Refused muted too: the viewer has to tap.
        if (!video.muted) setSoundBlocked(true);
        else setBlocked(true);
      });
    },
    [analytics]
  );

  // Play what should be playing; silence and stop everything else.
  const currentSrc = slots[currentSlot] === null ? null : moments[slots[currentSlot]!]?.clipUrl;
  React.useEffect(() => {
    if (!mountMedia) return;
    refs.forEach((ref, slot) => {
      const video = ref.current;
      if (!video || slot === currentSlot) return;
      video.muted = true;
      if (!video.paused) video.pause();
    });
    const video = refs[currentSlot].current;
    if (!video) return;
    video.muted = muted;
    if (wantPlay) {
      if (video.paused) start(video);
    } else if (!video.paused) video.pause();
  }, [currentSlot, currentSrc, mountMedia, muted, refs, start, wantPlay]);

  // Swap to the moment's element once it has a frame to show; the other keeps its last frame till then.
  React.useEffect(() => {
    if (!mountMedia) return;
    const video = refs[currentSlot].current;
    if (!video) return;
    const present = () => {
      if (video.readyState < 2) return;
      setVisibleSlot(currentSlot);
      // A clip waiting for a tap may hold a black first frame: its stills stay until it plays.
      if (!tapToPlay || !video.paused) setPainted(true);
    };
    present();
    const events = ['loadeddata', 'playing', 'seeked'] as const;
    for (const event of events) video.addEventListener(event, present);
    return () => {
      for (const event of events) video.removeEventListener(event, present);
    };
  }, [currentSlot, currentSrc, mountMedia, refs, tapToPlay]);

  // Once the moment on screen is showing and playing, the spare loads the next one.
  const spare: SlotIndex = currentSlot === 0 ? 1 : 0;
  const nextIndex = index + 1 < count ? index + 1 : null;
  const preloadNext = mountMedia && active && playing && visibleSlot === currentSlot && nextIndex !== null;
  React.useEffect(() => {
    if (!preloadNext || nextIndex === null || slots[spare] === nextIndex) return;
    // Its preload failed once already: it loads when it is reached, with its one retry used.
    if (attemptsRef.current.has(nextIndex)) return;
    const timer = window.setTimeout(() => {
      setSlots(current => (spare === 0 ? [nextIndex, current[1]] : [current[0], nextIndex]));
    }, PRELOAD_NEXT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [nextIndex, preloadNext, slots, spare]);

  // Letting the elements go: remember the place, so the card picks up there when they are back.
  React.useEffect(() => {
    if (mountMedia) return;
    setPlaying(false);
    setBlocked(false);
    // Fresh elements have no frame yet: the stills cover the box until one decodes, not black.
    setPainted(false);
    // The elements are fresh when they come back: the moment on screen goes in slot 0.
    setSlots([index, null]);
    setCurrentSlot(0);
    setVisibleSlot(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on the release itself
  }, [mountMedia]);

  // The measurement's clock.
  React.useEffect(() => {
    if (!mountMedia) return;
    const tick = () => {
      const video = refs[currentSlot].current;
      const inView = live && inForeground();
      const mediaMs = video ? video.currentTime * 1000 : 0;
      const durationMs = Math.round(
        moment.durationMs ?? (video && Number.isFinite(video.duration) ? video.duration * 1000 : 0)
      );
      const eligible =
        inView &&
        video !== null &&
        !video.paused &&
        !video.ended &&
        !video.seeking &&
        video.readyState >= 3 &&
        slots[currentSlot] === index;
      analytics.sample({
        now: performance.now(),
        mediaMs,
        durationMs,
        eligible,
        muted: video?.muted ?? true,
        inView,
      });
    };
    tick();
    const timer = window.setInterval(tick, SAMPLE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [analytics, currentSlot, index, live, moment.durationMs, mountMedia, refs, slots]);

  const forSlot = (slot: SlotIndex) => slot === currentSlot && slots[slot] === index;

  const onTimeUpdate = (slot: SlotIndex) => {
    const video = refs[slot].current;
    if (!video || !forSlot(slot) || video.readyState < 1) return;
    const durationMs = Number.isFinite(video.duration) && video.duration > 0 ? video.duration * 1000 : null;
    setClip({ index, ms: video.currentTime * 1000, durationMs });
  };

  const onLoadedMetadata = (slot: SlotIndex) => {
    const video = refs[slot].current;
    const resume = resumeRef.current;
    if (!video || !forSlot(slot) || !resume || resume.index !== index) return;
    resumeRef.current = null;
    video.currentTime = resume.ms / 1000;
  };

  const onEnded = (slot: SlotIndex) => {
    if (!forSlot(slot)) return;
    analytics.completed();
    if (index + 1 < count) {
      moveTo(index + 1, 'completed');
      return;
    }
    // The reel's last moment played out: it rests on its last frame, and the next play restarts it.
    // Watched, so "Watch another debate" and the end card's picks pass over it (D17).
    dispatch({ type: 'clipEnded' });
    setPlaying(false);
    markDebateWatched(debate.id);
  };

  const onError = (slot: SlotIndex) => {
    if (slot !== currentSlot) {
      // The spare failed to preload. An element whose load failed reports nothing more, so leaving
      // it holding that moment would stall the reel on it. Let it go: the moment loads afresh when
      // it is reached, and fails over from there (its one retry counted here).
      const held = slots[slot];
      if (held === null) return;
      attemptsRef.current.set(held, (attemptsRef.current.get(held) ?? 0) + 1);
      // Drop its source too: a pooled element (iOS) keeps its `src` when the prop goes undefined, so
      // the same URL coming back would write nothing and never load again.
      const video = refs[slot].current;
      if (video) releaseVideo(video);
      setSlots(current => (slot === 0 ? [null, current[1]] : [current[0], null]));
      return;
    }
    if (!forSlot(slot)) return;
    const video = refs[slot].current;
    const attempt = attemptsRef.current.get(index) ?? 0;
    attemptsRef.current.set(index, attempt + 1);
    if (attempt === 0 && video) {
      // Once more from the stable URL, which also renews a lapsed signature.
      analytics.failed('unknown', 'retried', attempt + 1);
      reattachVideoSource(video, moment.clipUrl);
      if (wantPlay) start(video);
      return;
    }
    if (index + 1 < count) {
      // One failed clip does not stop the reel: on to the next moment, as the app does.
      analytics.failed('unknown', 'skipped', attempt + 1);
      moveTo(index + 1, 'skipped');
      return;
    }
    analytics.failed('unknown', 'gave_up', attempt + 1);
    analytics.end('skipped');
    setPlaying(false);
    setFailed(true);
  };

  // Every slot's `play` / `pause` reports only for the moment on screen.
  const onPlay = (slot: SlotIndex) => {
    if (!forSlot(slot)) return;
    setPlaying(true);
    setPlayed(true);
    setBlocked(false);
  };
  const onPause = (slot: SlotIndex) => {
    if (!forSlot(slot)) return;
    setPlaying(false);
    analytics.interrupt();
  };

  /**
   * Inside a tap: give the other element its own grant too, where each element needs one (iOS), so
   * the reel keeps its sound when it swaps back to it. The app primes both moment players in a sound
   * tap for the same reason (debates-react-native `primeMomentAudioFromGesture`, GEO-3788).
   */
  const grantOtherInTap = () => {
    if (!pooled) return;
    const other = refs[currentSlot === 0 ? 1 : 0].current;
    if (other) unlockGestureVideo(other);
  };

  /** Starts the moment on screen inside the viewer's tap, with sound if they have not chosen mute. */
  const playInTap = (giveSound: boolean) => {
    const video = refs[currentSlot].current;
    if (giveSound && mutedByDefault) {
      sound.setMuted(false, 'inferred');
      setSoundBlocked(false);
      if (video) video.muted = false;
    }
    if (!video) return;
    if (video.ended) video.currentTime = 0;
    start(video);
    // A play inside the tap unlocks the element for sound, for whichever card the pool gives it to next.
    if (!video.paused) markGestureVideoUnlocked(video);
    grantOtherInTap();
  };

  const restart = () => {
    analytics.control('replay', 'manual');
    attemptsRef.current.clear();
    if (index === 0) {
      const video = refs[currentSlot].current;
      if (video) video.currentTime = 0;
      dispatch({ type: 'restart' });
      analytics.replay();
    } else moveTo(0, 'skipped');
    setUserPaused(false);
  };

  /** Play on a card that is waiting: a tap-to-play card's Play, or Tap to play on a refused one. */
  const playFromTap = () => {
    if (!active) onPlaybackRequest?.();
    setBlocked(false);
    setUserPaused(false);
    if (story.finished) {
      restart();
      return;
    }
    if (active) analytics.control('play', 'manual');
    else analytics.controlOnOpen('play', 'manual');
    playInTap(true);
  };

  const togglePause = () => {
    if (story.finished) {
      restart();
      return;
    }
    if (blocked || !active) {
      playFromTap();
      return;
    }
    if (userPaused || !playing) {
      setUserPaused(false);
      analytics.control('play', 'manual');
      playInTap(true);
    } else {
      setUserPaused(true);
      analytics.control('pause', 'manual');
      refs[currentSlot].current?.pause();
    }
  };

  const step = (direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0) {
      // The first moment's left edge replays it, as a story does.
      const video = refs[currentSlot].current;
      if (video) video.currentTime = 0;
      setClip({ index, ms: 0, durationMs: clip.durationMs });
      analytics.control('seek', 'manual', { seek_kind: 'moment_previous' });
      return;
    }
    if (target >= count) return;
    analytics.control('seek', 'manual', { seek_kind: direction === 1 ? 'moment_next' : 'moment_previous' });
    moveTo(target, 'skipped');
  };

  const jump = (target: number) => {
    if (target === index && !story.finished) return;
    analytics.control('seek', 'manual', { seek_kind: 'moment_jump' });
    if (story.finished && target === index) {
      restart();
      return;
    }
    setUserPaused(false);
    moveTo(target, 'skipped');
  };

  /** The explore transport's 10 seconds back or on, inside the moment's clip (the prototype's `skipTime`). */
  const skip = (deltaSeconds: number) => {
    const video = refs[currentSlot].current;
    if (!video) return;
    const end = Number.isFinite(video.duration) && video.duration > 0 ? video.duration - 0.1 : Infinity;
    video.currentTime = Math.max(0, Math.min(end, video.currentTime + deltaSeconds));
    analytics.control('seek', 'manual', { seek_kind: deltaSeconds < 0 ? 'rewind' : 'forward' });
  };

  /** Mute and Unmute, for every card: the shared preference. */
  const toggleMute = () => {
    const video = refs[currentSlot].current;
    if (muted) {
      analytics.control('unmute', 'manual');
      sound.setMuted(false, 'explicit');
      setSoundBlocked(false);
      grantOtherInTap();
      if (!video) return;
      video.muted = false;
      if (blocked) {
        playFromTap();
        return;
      }
      if (!video.paused) {
        // iOS grants sound on a paused -> playing change inside the tap; a play() on a running
        // element grants nothing (GEO-3115).
        video.pause();
        markGestureVideoUnlocked(video);
        start(video);
      }
    } else {
      analytics.control('mute', 'manual');
      sound.setMuted(true, 'explicit');
      if (video) video.muted = true;
    }
  };

  // A tap anywhere on the page starts a refused reel, or gives sound to one muted by default (GEO-3602).
  useBlockedPageTap(live && (blocked || (playing && mutedByDefault)), () => {
    if (blocked) playFromTap();
    else {
      analytics.control('unmute', 'manual', { source: 'page_tap' });
      sound.setMuted(false, 'inferred');
      setSoundBlocked(false);
      grantOtherInTap();
      const video = refs[currentSlot].current;
      if (video && !video.paused) {
        video.muted = false;
        video.pause();
        markGestureVideoUnlocked(video);
        start(video);
      }
    }
  });

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    setRetryError(null);
    try {
      // The read is cached for good (`staleTime: Infinity`), so it has to be asked again. A re-cut
      // reel has new clip ids, which remounts this player on its first moment.
      await queryClient.refetchQueries(
        { queryKey: debateMomentsQueryKey(debate.id), exact: true },
        { throwOnError: true }
      );
      attemptsRef.current.delete(index);
      setFailed(false);
      setUserPaused(false);
      const video = refs[currentSlot].current;
      if (video) {
        reattachVideoSource(video, moment.clipUrl);
        analytics.replay();
        start(video);
      }
    } catch {
      setRetryError('Could not refresh the clips. Please retry or watch the full debate.');
    } finally {
      setRetrying(false);
    }
  };

  /** To the full debate, at the moment on screen. This reel's media goes as it unmounts. */
  const showFullDebate = () => {
    analytics.end('switched_to_full');
    onShowFullDebate({ moment, clipMs });
  };

  // The viewer's header button and end screen drive the reel from outside it.
  const controlsRef = React.useRef({ showFullDebate, replay: restart, togglePause, skip });
  controlsRef.current = { showFullDebate, replay: restart, togglePause, skip };
  React.useImperativeHandle(
    ref,
    (): MomentsCardPlayerHandle => ({
      showFullDebate: () => controlsRef.current.showFullDebate(),
      replay: () => controlsRef.current.replay(),
      togglePause: () => controlsRef.current.togglePause(),
      skip: seconds => controlsRef.current.skip(seconds),
    }),
    []
  );
  // `togglePause` plays in each of these: a finished, paused, loading, refused or failed reel.
  const offersPlay = story.finished || userPaused || !playing;
  const onTransportChange = viewer?.onTransportChange;
  React.useEffect(() => {
    onTransportChange?.({ paused: offersPlay, held: userPaused });
  }, [onTransportChange, offersPlay, userPaused]);
  const onMomentChange = viewer?.onMomentChange;
  React.useEffect(() => {
    onMomentChange?.(index);
  }, [index, onMomentChange]);
  const onFinishedChange = viewer?.onFinishedChange;
  React.useEffect(() => {
    onFinishedChange?.(story.finished);
  }, [onFinishedChange, story.finished]);

  // Remember the place as it plays, for when the card lets its elements go and takes them back.
  React.useEffect(() => {
    resumeRef.current = clipMs > 0 ? { index, ms: clipMs } : null;
  }, [clipMs, index]);

  const caption = !blocked && !failed ? momentCaptionAt(moment.captions, clipMs) : null;
  const coverClip = viewer != null && viewer.fit !== 'contain';
  const waitingForTap = !active && tapToPlay;
  // In the viewer a finished reel is under its end screen, which has its own Replay, and a paused one
  // under the viewer's transport, which has its own Play.
  const showPlayIndicator =
    !waitingForTap && !blocked && !failed && !viewer && (story.finished || (userPaused && active));
  const starting = wantPlay && !playing && !failed;

  const participants = debate.participants ?? [];
  const bySlot = (slot: number) => participants.find(person => person.participant_slot === slot) ?? null;
  const top = bySlot(topSlot);
  const bottom = bySlot(topSlot === 2 ? 1 : 2);
  // The explore card draws no bylines.
  const bylines = useParticipantBylines(participants, mountMedia && !exploreLook);
  const bylineOf = (participant: DebateParticipant | null) => {
    const id = participant ? validateSpaceId(participant.profile_space_id) : null;
    return id ? (bylines.get(id) ?? null) : null;
  };

  // A host without the feed's stills (a profile's or a claim's tab) gets the durable ones.
  const stillOf = (slot: 1 | 2) =>
    (slot === 1 ? stills?.slot1 : stills?.slot2) ?? speakerStillContentUrl(debate.id, slot);
  const posterTop = stillOf(topSlot === 2 ? 2 : 1);
  const posterBottom = stillOf(topSlot === 2 ? 1 : 2);

  const cardBars = (
    <div
      data-testid="moments-bar"
      className={cx(
        barOverClip
          ? 'pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center gap-1 bg-gradient-to-b from-black/40 to-transparent px-3 pt-2.5 pb-4'
          : 'flex h-7 items-center gap-2 md:pointer-events-none md:absolute md:inset-x-0 md:top-0 md:z-30 md:h-auto md:gap-1 md:bg-gradient-to-b md:from-black/40 md:to-transparent md:px-3 md:pt-2.5 md:pb-4'
      )}
    >
      {moments.map((m, i) => (
        <button
          key={m.id}
          type="button"
          aria-label={`Moment ${i + 1} of ${count}`}
          aria-current={i === index ? 'true' : undefined}
          onClick={() => jump(i)}
          className={cx(
            'group/segment flex min-w-0 flex-1 cursor-pointer items-center',
            barOverClip ? 'pointer-events-auto h-3' : 'h-full md:pointer-events-auto md:h-3'
          )}
        >
          <span
            className={cx(
              'block w-full overflow-hidden rounded-full',
              barOverClip ? 'h-[3px] bg-white/[0.38]' : 'h-1 bg-[#ebebeb] md:h-[3px] md:bg-white/[0.38]'
            )}
          >
            <span
              data-testid={`moment-segment-${i}`}
              className={cx('block h-full rounded-full', barOverClip ? 'bg-white' : 'bg-[#151515] md:bg-white')}
              style={{ width: `${segmentFill(i, index, clipMs, clipLengthMs) * 100}%` }}
            />
          </span>
        </button>
      ))}
    </div>
  );
  const viewerBars = (
    // The prototype's header row in Moments mode: "Moment X of N", then a 5px bar per moment.
    <span className="flex min-w-0 flex-1 items-center gap-1.5" data-testid="moments-bar">
      <span className="text-[13px] whitespace-nowrap text-[#c6c6c6]" data-viewer-moment-label="">
        Moment {index + 1} of {count}
      </span>
      <span role="group" aria-label="Debate moments" className="flex min-w-0 flex-1 gap-1">
        {moments.map((m, i) => (
          <button
            key={m.id}
            type="button"
            aria-label={`Moment ${i + 1} of ${count}`}
            aria-current={i === index ? 'true' : undefined}
            data-viewer-bar=""
            data-geo-analytics-label="Moment bar"
            data-geo-analytics-intent="debate_viewer_moment"
            onClick={() => jump(i)}
            className="block min-w-0 flex-1 cursor-pointer py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <span className="block h-[5px] w-full overflow-hidden rounded-full bg-white/[0.19]">
              <span
                data-testid={`moment-segment-${i}`}
                className="block h-full rounded-full bg-white"
                style={{ width: `${segmentFill(i, index, clipMs, clipLengthMs) * 100}%` }}
              />
            </span>
          </button>
        ))}
      </span>
    </span>
  );

  return (
    <div
      className={cx('relative w-full', (exploreLook || viewer) && 'group/stage size-full')}
      data-moments-card-player=""
      data-debate-slot={topSlot}
    >
      {/* The moments: a row of bars above the clip on a desktop, over its top edge on a phone. The
          explore card has none: the prototype draws its bars in full screen only, and the viewer
          draws them in its own header. */}
      {viewer ? (viewer.header ? createPortal(viewerBars, viewer.header) : null) : !exploreLook ? cardBars : null}

      <div
        data-testid="moments-clip"
        className={cx(
          'relative isolate w-full overflow-hidden bg-[#151515] select-none',
          // The explore card's media box sizes the clip, and clips its corners.
          exploreLook || viewer ? 'size-full' : 'aspect-[480/578]',
          !framed && !exploreLook && !viewer && 'rounded-[20px]'
        )}
      >
        {mountMedia &&
          ([0, 1] as const).map(slot => {
            const held = slots[slot];
            const src = held === null ? undefined : moments[held]?.clipUrl;
            const current = slot === currentSlot;
            return (
              <div
                key={slot}
                data-testid={`moment-video-slot-${slot}`}
                data-moment-index={held ?? undefined}
                className="absolute inset-0"
                style={{ opacity: visibleSlot === slot ? 1 : 0, zIndex: visibleSlot === slot ? 1 : 0 }}
              >
                <FeedVideo
                  pooled={pooled}
                  videoRef={refs[slot]}
                  // The explore card's box is wider than the clip: it fills it, as the prototype's
                  // panes do, rather than pillarboxing.
                  className={cx(
                    'absolute inset-0 size-full',
                    exploreLook || coverClip ? 'object-cover' : 'object-contain'
                  )}
                  // The clip on screen loads in full on the card in play and the one up next; a
                  // tap-to-play card only reads enough to start inside the tap. The spare holds the
                  // next moment, loading while this one plays.
                  preload={current ? (active || upNext ? 'auto' : 'metadata') : 'auto'}
                  src={src}
                  muted={current ? muted : true}
                  onTimeUpdate={() => onTimeUpdate(slot)}
                  onLoadedMetadata={() => onLoadedMetadata(slot)}
                  onEnded={() => onEnded(slot)}
                  onError={() => onError(slot)}
                  onPlay={() => onPlay(slot)}
                  onPause={() => onPause(slot)}
                />
                {topSlot === 2 ? (
                  <SwappedFrame videoRef={refs[slot]} src={src} cover={exploreLook || coverClip} />
                ) : null}
              </div>
            );
          })}

        {/* The stills, in the order the clip is drawn, until the first frame. The explore card does
            not hold them till play: the clip's own first frame shows as soon as it is decoded, so
            the card up next scrolls in on the frame it starts from rather than swapping at rest. */}
        {exploreLook || viewer ? (
          <ReelStills top={posterTop ?? null} bottom={posterBottom ?? null} painted={painted} />
        ) : !painted ? (
          // Master's stills for today's cards: each half as it loads, gone on the first frame.
          <div
            className="pointer-events-none absolute inset-0 z-[2] flex flex-col"
            aria-hidden="true"
            data-testid="moments-poster"
          >
            {[posterTop, posterBottom].map((src, i) => (
              <div key={i} className="relative w-full flex-1 overflow-hidden bg-grey-01">
                {src ? (
                  <img src={src} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
                ) : null}
              </div>
            ))}
          </div>
        ) : null}

        <ReelSpeaker
          participant={top}
          byline={bylineOf(top)}
          className="top-0"
          exploreLook={exploreLook}
          viewerHalf={viewer ? 'top' : undefined}
        />
        <ReelSpeaker
          participant={bottom}
          byline={bylineOf(bottom)}
          className="bottom-0"
          exploreLook={exploreLook}
          viewerHalf={viewer ? 'bottom' : undefined}
        />

        {caption ? (
          <p
            className={cx(
              'pointer-events-none absolute inset-x-4 top-1/2 z-[6] m-0 flex -translate-y-1/2 justify-center',
              exploreLook && EXPLORE_UNDER_TRANSPORT_CLASS,
              // Phones: it wraps there, so it hangs from the seam instead of covering the top speaker's name.
              exploreLook && EXPLORE_CAPTION_UNDER_SEAM_CLASS
            )}
          >
            <span
              className={cx(
                'line-clamp-3 text-center text-[14px] leading-[18px] font-semibold text-white',
                // The prototype's `.caption`: 3px 9px, a 7px corner, 84% black.
                exploreLook
                  ? 'rounded-[7px] bg-[rgba(12,12,12,0.84)] px-[9px] py-[3px]'
                  : 'rounded-[4px] bg-black px-2 py-1'
              )}
            >
              {caption}
            </span>
          </p>
        ) : null}

        {/* The explore card: a click on the picture pauses or plays, and the transport steps. */}
        {exploreLook && played && !waitingForTap && !blocked && !failed ? (
          <button
            type="button"
            aria-label={story.finished || userPaused || !playing ? 'Play moment' : 'Pause moment'}
            onClick={togglePause}
            className="absolute inset-0 z-[5] cursor-pointer focus-visible:outline-none"
          />
        ) : null}

        {/* Thirds: back a moment, pause or play, on a moment. */}
        {!exploreLook && !waitingForTap && !blocked && !failed ? (
          <div className="absolute inset-0 z-[5] flex" data-testid="moment-tap-controls">
            <button
              type="button"
              aria-label="Previous moment"
              onClick={() => step(-1)}
              className="h-full w-1/3 cursor-pointer focus-visible:outline-none"
            />
            <button
              type="button"
              aria-label={offersPlay ? 'Play moment' : 'Pause moment'}
              onClick={togglePause}
              className="h-full w-1/3 cursor-pointer focus-visible:outline-none"
            />
            <button
              type="button"
              aria-label="Next moment"
              onClick={() => step(1)}
              className="h-full w-1/3 cursor-pointer focus-visible:outline-none"
            />
          </div>
        ) : null}

        {/* The prototype's poster Play: a 50px dark circle over the stills, up on hover or focus. */}
        {exploreLook && !failed && !blocked && (waitingForTap || (!played && !active)) ? (
          <button
            type="button"
            aria-label="Play debate"
            data-explore-poster-play=""
            // In a feed the card's own click brings it into view, where it plays; outside one the
            // press is the card's Play.
            onClick={waitingForTap ? playFromTap : undefined}
            className="group/poster absolute top-1/2 left-1/2 z-[7] grid size-[50px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-white focus-visible:outline-none"
          >
            <span
              className={cx(
                'grid size-[50px] scale-[.94] place-items-center rounded-full bg-[#15151589] opacity-0',
                'transition-[opacity,transform] duration-[160ms] motion-reduce:transition-none',
                'group-hover/stage:scale-100 group-hover/stage:opacity-100',
                'group-focus-visible/poster:scale-100 group-focus-visible/poster:opacity-100'
              )}
            >
              <ExplorePlayGlyph />
            </span>
          </button>
        ) : null}

        {!exploreLook && waitingForTap && !failed ? (
          <button
            type="button"
            aria-label="Play moment"
            onClick={playFromTap}
            className="absolute inset-0 z-[7] grid cursor-pointer place-items-center focus-visible:outline-none"
          >
            <span aria-hidden className="grid size-14 place-items-center rounded-[14px] bg-[#151515cc] text-white">
              <PlayGlyph />
            </span>
          </button>
        ) : null}

        {blocked && !failed ? (
          <button
            type="button"
            onClick={playFromTap}
            className="absolute inset-0 z-[7] grid cursor-pointer place-items-center bg-black/30 focus-visible:outline-none"
          >
            <span className="flex items-center gap-2 rounded-full bg-[#151515cc] px-4 py-2.5 text-[15px] font-semibold text-white">
              <PlayGlyph size={14} />
              Tap to play
            </span>
          </button>
        ) : null}

        {showPlayIndicator && !exploreLook ? (
          <span
            aria-hidden="true"
            data-testid="play-indicator"
            className="pointer-events-none absolute top-[45%] left-1/2 z-[8] grid size-12 -translate-x-1/2 place-items-center rounded-[14px] bg-[#151515cc] text-white"
          >
            <PlayGlyph />
          </span>
        ) : null}

        {starting && !waitingForTap && !blocked ? (
          // Only if the clip is slow to start: it fades in after a beat, so a quick start shows nothing.
          <span
            aria-hidden="true"
            data-testid="moment-starting"
            className={cx(
              'pointer-events-none absolute top-[45%] left-1/2 z-[8] -translate-x-1/2 animate-[fadeIn_200ms_400ms_ease-out_both] rounded-full bg-[#151515cc] p-3.5',
              exploreLook && EXPLORE_UNDER_TRANSPORT_CLASS
            )}
          >
            <span className="block size-6 animate-spin rounded-full border-2 border-white/30 border-t-white" />
          </span>
        ) : null}

        {failed ? (
          <div className="absolute top-[45%] left-1/2 z-[9] flex max-w-[85%] -translate-x-1/2 flex-col items-center gap-3 rounded-[14px] bg-[#151515cc] p-3 text-center text-white">
            {retryError ? <span className="text-[12px]">{retryError}</span> : null}
            <button type="button" disabled={retrying} onClick={() => void retry()} className="font-semibold">
              {retrying ? 'Refreshing video…' : 'Retry video'}
            </button>
            <button type="button" onClick={showFullDebate} className="font-semibold">
              Watch full debate
            </button>
          </div>
        ) : null}

        {exploreLook && played && active && !waitingForTap && !blocked && !failed ? (
          <ExploreTransport
            // Not while a clip it was asked to play is still starting: that wants to play, and the
            // spinner says so; the transport would stand over it.
            paused={story.finished || userPaused || (!playing && !starting)}
            onRewind={() => skip(-10)}
            onTogglePause={togglePause}
            onForward={() => skip(10)}
          />
        ) : null}

        {exploreTools ? (
          <ExploreToolsCluster>
            {/* Before it has played only full screen, as the prototype has it under its Play. Sound holds
                its slot hidden until then, so full screen does not move when it joins. */}
            <ExploreReservedTool shown={played}>
              <ExploreRoundTool aria-label={muted ? 'Unmute all videos' : 'Mute all videos'} onClick={toggleMute}>
                <ExploreSoundGlyph muted={muted} />
              </ExploreRoundTool>
            </ExploreReservedTool>
            {exploreTools.fullScreen}
          </ExploreToolsCluster>
        ) : null}

        {/* Sound, top-left: every card's, as the global preference. On the explore card it is one of
            the round tools above. */}
        {!exploreLook && (
          <button
            type="button"
            aria-label={muted ? 'Unmute all videos' : 'Mute all videos'}
            onClick={toggleMute}
            className={cx(
              'absolute z-[10] grid size-9 place-items-center rounded-full text-white',
              viewer
                ? // The prototype's viewer: sound alone, 36px at the top right of the stage.
                  `top-[22px] right-4 bg-[#101010]/[0.38] backdrop-blur-[8px] md:top-2.5 md:right-2.5 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:top-2 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:right-2`
                : cx('left-3 bg-[#151515]/60 backdrop-blur-sm', barOverClip ? 'top-6' : 'top-3 md:top-6')
            )}
          >
            {muted ? <SpeakerMuted size={viewer ? 20 : 18} /> : <Speaker size={viewer ? 20 : 18} />}
          </button>
        )}

        {/* Moments or the full debate, top-right: the same button the full player draws there. The
            explore card has none: its switch is full screen's (Preston, GEO-3967). */}
        {!exploreLook && !viewer && (
          <DebateMediaModeToggle
            mode="moments"
            onChange={showFullDebate}
            compact={compact}
            className={cx('absolute right-3', barOverClip ? 'top-6' : 'top-3 md:top-6')}
          />
        )}
      </div>
    </div>
  );
}

/** A canvas over one element, painting its two halves exchanged (Agree on top). */
function SwappedFrame({
  videoRef,
  src,
  cover = false,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  src: string | undefined;
  /** Fill the frame as the element's `object-cover` does (the explore card). */
  cover?: boolean;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  React.useLayoutEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    return renderSwappedVideo(video, canvas, cover ? 'cover' : 'contain');
  }, [videoRef, src, cover]);
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="moment-swap-canvas"
      className="pointer-events-none absolute inset-0 size-full"
    />
  );
}

/**
 * One speaker on the clip, as the app labels a half: face with Follow, name, side and byline. In the
 * full-screen viewer (`viewerHalf`) the name alone, as the prototype's `.identity`, on a half the
 * viewer can lift above its vote overlay.
 */
function ReelSpeaker({
  participant,
  byline,
  className,
  exploreLook = false,
  viewerHalf,
}: {
  participant: DebateParticipant | null;
  byline: string | null;
  className: string;
  /** The prototype's `.identity`: a 36px face, its "+", and a 15px name; no side or byline. */
  exploreLook?: boolean;
  viewerHalf?: 'top' | 'bottom';
}) {
  const openProfile = useOpenDebaterProfile(participant);
  if (!participant) return null;
  const name = speakerShortLabel(participant);
  return (
    <div className={cx('pointer-events-none absolute inset-x-0 z-[6] h-1/2', className)} data-viewer-half={viewerHalf}>
      <div
        className={cx(
          'absolute flex min-w-0 items-center',
          exploreLook
            ? 'bottom-[15px] left-[21px] w-[calc(100%-42px)] gap-[7px] md:bottom-[11px] md:left-[14px] md:w-[calc(100%-28px)]'
            : 'bottom-3 left-3 w-[calc(100%-1.5rem)] gap-2'
        )}
        data-testid="reel-speaker"
        data-viewer-identity={viewerHalf ? '' : undefined}
      >
        <span className="pointer-events-auto relative shrink-0">
          <span
            aria-hidden
            onClick={openProfile}
            className={cx(
              'block cursor-pointer overflow-hidden rounded-full bg-white',
              exploreLook ? 'size-9' : 'size-8'
            )}
          >
            <Avatar
              avatarUrl={participant.avatar_cid}
              value={participant.profile_space_id}
              size={exploreLook ? 36 : 32}
            />
          </span>
          {validateSpaceId(participant.profile_space_id) ? (
            <FollowButton
              target={{ kind: 'person', id: participant.profile_space_id, name }}
              variant="avatar"
              surface="video"
            />
          ) : null}
        </span>
        <button
          type="button"
          onClick={openProfile}
          className="pointer-events-auto flex max-w-[60%] min-w-0 flex-col text-left [text-shadow:0_2px_5px_#000000ee]"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={cx(
                'truncate text-white',
                exploreLook
                  ? 'text-[15px] leading-[18px] font-medium tracking-[-0.4px]'
                  : 'text-[14px] leading-[18px] font-semibold'
              )}
            >
              {name}
            </span>
            {exploreLook || viewerHalf ? null : (
              <span className="shrink-0 text-[11px] leading-4 font-medium text-white">
                {responsePositionLabel(participant.position)}
              </span>
            )}
          </span>
          {byline && !exploreLook && !viewerHalf ? (
            <span className="mt-0.5 truncate text-[11px] leading-[15px] text-white">{byline}</span>
          ) : null}
        </button>
      </div>
    </div>
  );
}

/** How long the stills take to fade off the clip's first frame. */
const STILLS_FADE_MS = 200;

const subscribeNothing = () => () => {};

/**
 * The speakers' stills over the media box until the clip has a frame to show.
 *
 * They fade off that frame over `STILLS_FADE_MS` rather than cut: on a card that was not preloaded the
 * clip paints moments after the stills, in another pose, and a cut there reads as a jump (GEO-3992 has
 * the per-moment image that would match it). Under `prefers-reduced-motion` it is a cut. A card that
 * was preloaded painted its frame before it came on screen, so its fade is over by then.
 *
 * The two halves show together: on a card mounted in the browser both stay grey until both images
 * have loaded (or failed), rather than the top half and then the bottom. A card that came with the
 * server's HTML shows its stills as they arrive: they may already be on screen at hydration (the lead
 * card's are its largest paint), and hiding a painted half would be a flash of its own.
 */
function ReelStills({ top, bottom, painted }: { top: string | null; bottom: string | null; painted: boolean }) {
  const [gone, setGone] = React.useState(false);
  React.useEffect(() => {
    if (!painted) {
      setGone(false);
      return;
    }
    const timer = window.setTimeout(() => setGone(true), STILLS_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [painted]);

  const mountedInBrowser = React.useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  );
  // Read once: whether this card was rendered in the browser, or came with the server's HTML.
  const [pairHalves] = React.useState(mountedInBrowser);
  const [loaded, setLoaded] = React.useState<ReadonlySet<string>>(() => new Set());
  const markLoaded = React.useCallback(
    (src: string) => setLoaded(current => (current.has(src) ? current : new Set(current).add(src))),
    []
  );
  const together = [top, bottom].every(src => !src || loaded.has(src));

  if (painted && gone) return null;
  return (
    <div
      className={cx(
        'pointer-events-none absolute inset-0 z-[2] flex flex-col',
        painted && 'opacity-0 transition-opacity duration-200 ease-out motion-reduce:transition-none'
      )}
      aria-hidden="true"
      data-testid={painted ? 'moments-poster-leaving' : 'moments-poster'}
    >
      {[top, bottom].map((src, i) => (
        <div key={i} className="relative w-full flex-1 overflow-hidden bg-grey-01">
          {src ? (
            <img
              src={src}
              alt=""
              draggable={false}
              // A cached image is complete before it can fire `load`; a failed one is complete too, and
              // lets the other half show rather than holding it back.
              ref={image => {
                if (image?.complete) markLoaded(src);
              }}
              onLoad={() => markLoaded(src)}
              onError={() => markLoaded(src)}
              className={cx('absolute inset-0 h-full w-full object-cover', pairHalves && !together && 'opacity-0')}
            />
          ) : null}
        </div>
      ))}
    </div>
  );
}

function PlayGlyph({ size = 20 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className="ml-0.5">
      <path fill="currentColor" d="M7 4L21 12L7 20Z" />
    </svg>
  );
}

/** In the foreground, by the full player's rule (`usePlaybackAnalytics`): visible and focused. */
function inForeground() {
  return document.visibilityState === 'visible' && document.hasFocus();
}
