'use client';

import * as React from 'react';

import cx from 'classnames';
import { useAtom } from 'jotai';
import { flushSync } from 'react-dom';

import { ActionSurface } from '~/core/action-context-provider';
import type { Debate, DebateParticipant } from '~/core/debates/api';
import type { ClaimMarker } from '~/core/debates/claim-ticker';
import { compositeTopSlot } from '~/core/debates/composite-top-slot';
import type { DebatePagePlayerState } from '~/core/debates/debate-page-outcome';
import {
  forgetDebatePosition,
  useDebateResume,
  useRememberDebatePosition,
} from '~/core/debates/debate-resume-positions';
import { formatCountdownClock } from '~/core/debates/formats';
import { isOpenRoundsDebate } from '~/core/debates/open-rounds';
import { usePairReadiness } from '~/core/debates/pair-readiness';
import { useParticipantBylines } from '~/core/debates/participant-bylines';
import {
  BREAK_SETTLE_MS,
  type PlayerBreak,
  breakAnimationPositionMs,
  breakAnnouncesRound,
  breakCueAt,
  breakCuts,
  breakFirstName,
  earlyEndCueAt,
  silentAt,
} from '~/core/debates/playback-breaks';
import { type PlaybackTimeline, playbackTimeline } from '~/core/debates/playback-timeline';
import { type TurnState, speakerLabel, turnStateFromSegments } from '~/core/debates/playback-utils';
import { turnTimerRimMask } from '~/core/debates/recording-countdown-ring';
import type { RoundCue } from '~/core/debates/round-cues';
import { ROUND_CARD_MS, roundBadgeAt, roundCardAt, roundParts } from '~/core/debates/round-cues';
import { fallBackToDurableStill, speakerStillContentUrl } from '~/core/debates/speaker-still';
import {
  type AttachedStream,
  attachStreamSource,
  canPlayNativeHls,
  debateStreamsFully,
} from '~/core/debates/stream-playback';
import { type TransitionHold, useDebatePlayback } from '~/core/debates/use-debate-playback';
import { usePlaybackAnalytics } from '~/core/debates/use-playback-analytics';
import { markDebateWatched } from '~/core/debates/watched-debates';
import { FollowButton } from '~/core/follows/follow-button';
import { useMediaQuery } from '~/core/hooks/use-media-query';
import { validateSpaceId } from '~/core/io/rest/validation';
import { responsePositionLabel } from '~/core/responses/entity-response';
import { errorName } from '~/core/utils/error-name';
import { gestureUnlocksEachMediaElement, markGestureVideoUnlocked } from '~/core/utils/video/gesture-media-pool';
import { reattachVideoSource, releaseVideo } from '~/core/utils/video/release-video';

import { Avatar } from '~/design-system/avatar';
import { RetrySmall } from '~/design-system/icons/retry-small';
import { Text } from '~/design-system/text';

import { useBlockedPageTap } from './blocked-page-tap';
import { CombinedDebatePlayer } from './combined-debate-player';
import { DebateBreakOverlay, DebateEarlyEndLabels, useBreakCuts } from './debate-break-cues';
import { DebateClaimCounter } from './debate-claim-counter';
import { ClaimScrubberMarkers, DebateClaimTickerStack, useDebateClaimTicker } from './debate-claim-ticker';
import { DebateEndCard } from './debate-end-card';
import { DebateRoundBadge, DebateRoundBanner, DebateRoundCard } from './debate-round-cues';
import {
  EXPLORE_CAPTION_UNDER_SEAM_CLASS,
  EXPLORE_UNDER_TRANSPORT_CLASS,
  type ExploreMediaTools,
  ExploreReservedTool,
  ExploreRoundTool,
  ExploreSoundGlyph,
  ExploreToolsCluster,
  ExploreTransport,
} from './explore-media-tools';
import { type DebatePreviewClips, debatePreviewClips, feedFullPlaybackStartedAtom } from './feed-full-playback';
import { FeedVideo } from './feed-video';
import { Pause, Play, Speaker, SpeakerMuted } from './icons';
import { useInlinePlaybackUnavailable } from './inline-playback';
import { PLAYER_EXIT_MS, PLAYER_FURNITURE_OPACITY } from './player-overlay-styles';
import { useAnnouncementFocus } from './use-announcement-focus';
import { useDebateEndCard } from './use-debate-end-card';
import { useDebatePreviewClips, usePreviewPairSync } from './use-debate-preview-clips';
import { useOpenDebaterProfile } from './use-open-debater-profile';
import { usePlaybackAnimationClock } from './use-playback-animation-clock';
import { useVideoCutTransition } from './use-video-cut-transition';

/**
 * How many times a tile will rebuild a recording whose media pipeline died, per source (GEO-2985).
 *
 * The failure is Chrome giving up on one of the two cue-less WebM recordings — `error.code === 2`,
 * `PIPELINE_ERROR_READ: FFmpegDemuxer: demuxer seek failed` — after the element has sat in the
 * feed's look-ahead preload long enough for the browser to suspend its fetch and then resume it.
 * Nothing in the pair notices, so the tile stays blank for as long as the card is on screen while
 * its partner plays on beside it: the reported "one debater's video never loads in the explore
 * feed, but the same debate is fine full screen", where a card is reached within seconds of being
 * mounted and the window for this is far narrower.
 *
 * Three, because the repair either works on the first attempt or the source is genuinely
 * unreadable, and a retry costs a fresh fetch of a multi-megabyte recording. The budget is per
 * source rather than per element so a card that is re-ranked onto a different debate starts over.
 */
const MAX_MEDIA_RECOVERY_ATTEMPTS = 3;
/**
 * Spacing between those attempts, multiplied by the attempt number.
 *
 * Long enough that a transient fetch failure has a chance to be over, short enough that a viewer
 * looking at the card sees it heal rather than reload.
 */
const MEDIA_RECOVERY_BACKOFF_MS = 400;

/** How every big round control in the player looks, wherever it is put. */
const PLAYBACK_CONTROL_CIRCLE_CLASS = 'size-16 place-items-center rounded-full bg-white text-text shadow-card';
const CENTERED_PLAYBACK_CONTROL_CLASS = `absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 ${PLAYBACK_CONTROL_CIRCLE_CLASS}`;
/** Phones and tablets, where a tap on the page gives a debate sound (see `blocked-page-tap.ts`). */
const TOUCH_QUERY = '(hover: none), (pointer: coarse)';

/** "2 min" for the refused-autoplay prompt: whole minutes, at least one; null when the length is unknown. */
export function debateLengthLabel(durationMs: number): string | null {
  if (!(durationMs > 0)) return null;
  return `${Math.max(1, Math.round(durationMs / 60_000))} min`;
}

type DebateFeedPlayerProps = {
  debate: Debate;
  active: boolean;
  /** Remove claim overlays and suppress audible subtitles in constrained card layouts. */
  reducedOverlays?: boolean;
  /**
   * The host draws the frame: the player sits inside a card that clips it to its own corners, with
   * the claim and its controls joined on underneath (GEO-3454), so it carries no radius of its own.
   */
  framed?: boolean;
  /**
   * Load this debate's recordings without playing them — for the card the viewer is about to
   * reach. Resolving the two signed URLs is a round trip each, and until they land
   * `DebateFeedPlayer` renders the "Loading…" placeholder instead of a <video>, which is what
   * makes arriving at a card feel glitchy (GEO-2895).
   */
  preload?: boolean;
  /**
   * Detach both recordings from their <video> elements while keeping the signed URLs, so a card
   * away from the viewer holds no decoder or buffered media (GEO-3067).
   */
  releaseMedia?: boolean;
  /**
   * Buffer this debate's recordings, not just open them — for the one card the viewer is most
   * likely to reach next (GEO-2965).
   *
   * `preload` gets the URLs and the recordings' headers. Whether that is also enough to *play* is
   * up to the browser: Chrome takes a finalized recording all the way to `canplay` under
   * `preload="metadata"`, Safari and Firefox generally stop at the header. The active card holds
   * its pair until both can play, so a card arriving without that data waits for it. Raising the
   * next card to `preload="auto"` is what lets it arrive ready on every engine, and it is limited
   * to one card because it is also the one that costs real bandwidth.
   */
  buffer?: boolean;
  /**
   * Opens the claims panel — the same panel the claims pill under the player opens. The end card
   * offers it as See all; without it, See all is simply not drawn.
   */
  onOpenClaims?: () => void;
  /**
   * Asks for this debate to become the active one. Replay on the end card calls it when the debate
   * is not the active one yet, and holds the replay until it is; so does Play on a `tapToPlay` card,
   * which is how such a card learns it was tapped.
   */
  onPlaybackRequest?: () => void;
  /**
   * Start here, in seconds, the first time this debate becomes playable — from a link that named a
   * moment, such as a claim row saying where it was said.
   *
   * Applied once and never again. Every seek on these recordings is a parse walk (they are
   * MediaRecorder WebM with one cluster and no Cues), so re-applying it on a later render would
   * fight the viewer's own scrubbing and re-open GEO-2828's seek storm.
   */
  initialSeekSeconds?: number | null;
  /** Told whenever this card's playback state changes — the linked debate's card on its own page. */
  onPlaybackState?: (state: DebatePagePlayerState) => void;
  /**
   * Attach no full recording until the viewer starts one — the feeds pass
   * `DEBATE_FEED_HOLDS_FULL_PLAYBACK`. See `feed-full-playback.ts`.
   *
   * A held card signs its URLs as before, so the tap plays without a round trip, but mounts no
   * <video> for them: it shows the stills and a Play control, and neither autoplays nor buffers.
   * The first tap on any held card lifts the hold for every player in the tab — except a card
   * with Stream preview clips (`NEXT_PUBLIC_DEBATE_STREAM_PLAYBACK`), which stays on its clips
   * until it is tapped itself, or plays on its own while it is the active card if both debaters
   * have a Stream copy (`debateStreamsFully`).
   */
  holdFullPlayback?: boolean;
  /**
   * Play only when tapped (GEO-3812): the debate cards outside a feed pass it. While not `active`
   * the card shows its stills and the Play control, as a held card does, and never starts itself —
   * no autoplay, no preview clips, no Stream start. Unlike a held card its recordings stay attached
   * (paused, under the stills) whenever the card keeps its media, so Play starts them inside the
   * tap, with sound where the browser allows it, and calls `onPlaybackRequest` to be made active.
   * Supersedes `holdFullPlayback`, and never lifts the feeds' tab-wide hold.
   */
  tapToPlay?: boolean;
  /** Clips to loop on a held card in place of the stills. Defaults to `debatePreviewClips`. */
  previewClips?: DebatePreviewClips;
  /**
   * The stills the feed already painted, so the player shows the very URLs the card did instead of
   * resolving its own and fetching each image a second time.
   */
  stills?: { slot1: string | null; slot2: string | null };
  /**
   * Told where the playhead is, in seconds on the recordings' clock (`recording-clock.ts`), as it
   * moves: the moments editor (GEO-3671) sets a clip's edges from it. Only the paired player
   * reports it; the combined fallback plays the rendered video, which is on another clock.
   */
  onPlayheadChange?: (seconds: number) => void;
  /**
   * Told whose turn is playing (`participant_slot`), or null before the first turn is known: the
   * full-screen viewer gives that speaker the larger pane. Only the paired player reports it.
   */
  onSpeakerChange?: (slot: 1 | 2 | null) => void;
  /**
   * The speed both recordings play at (GEO-3773): 1, the default, everywhere but the moments
   * editor. Drift sync and the automatic break cuts keep time at it. Only the paired player plays
   * at it; the combined fallback stays at 1.
   */
  playbackRate?: number;
  /**
   * The moments editor's player (GEO-3773): it plays only when the editor says so, through `ref`.
   * No autoplay, no controls or page taps of its own, no end card, no refused prompt; implies
   * `reducedOverlays`.
   */
  editorMode?: boolean;
  /** Play with sound whatever the feed's sound setting says, writing none of it (`useDebatePlayback`). */
  forceSound?: boolean;
  /**
   * Cover jumps with the outgoing frames until both recordings can play on, as Open rounds breaks
   * are, on any format: the editor's jumps between clips go through it (`DebateFeedPlayerHandle.jumpTo`).
   */
  cutTransitions?: boolean;
  /** Hold the automatic break cuts, so they cannot race the editor stopping at a clip's end. */
  pauseBreakCuts?: boolean;
  /**
   * Report playback to analytics and mark the debate watched at its end; true by default. The
   * moments editor passes false: an admin editing a reel is not a viewer (GEO-3773).
   */
  measure?: boolean;
  /**
   * A `jumpTo` held the pair under its frames (`start`), and the hold ended: both recordings may
   * play on (`release`), or it was dropped (`cancel`) by an error, a source change or a newer jump.
   * Only for the editor's jumps, never for the automatic break cuts.
   */
  onJumpTransition?: (phase: 'start' | 'release' | 'cancel') => void;
  /** With `forceSound`: the browser refused sound, so this debate plays muted until `unmute()`. */
  onSoundBlockedChange?: (blocked: boolean) => void;
  /**
   * Drawn at the top right of the top tile — a card's Moments / Full debate button (GEO-3833). The
   * tile's turn timer and round label move down under it.
   */
  topRight?: React.ReactNode;
  /**
   * The full-screen viewer's player (GEO-3973, the prototype's `#immersive`): the viewer draws the
   * timeline, the claim over the video and the end screen, so the player draws no scrubber, no claim
   * cards, no end card and no centred Replay. Its corner keeps only sound, at the top right, and
   * the paused glyph shows at every width. Implies nothing about `reducedOverlays`.
   */
  chrome?: 'card' | 'viewer';
  /** Told when the debate plays to its end (true) and when it leaves the end again (false). */
  onEndedChange?: (ended: boolean) => void;
  /** The editor's controls. Null on the combined-video fallback, which plays another clock. */
  ref?: React.Ref<DebateFeedPlayerHandle>;
  /**
   * The Explore redesign's debate card (GEO-3967). The player fills its host's box (the card gives
   * it the prototype's 970/1044 media) with the two tiles splitting it at a 50% seam, and draws the
   * prototype's round tools in the top-right corner: sound, then the card's full screen and share.
   * Before the debate is started only full screen shows, and the Play over the stills is a small
   * dark circle that appears on hover or focus (on touch the whole picture is the tap target). The
   * sound control moves into the tools, so the top-left corner keeps only Start over and the touch
   * sound hint, and desktop's corner play/pause goes: a click on the video toggles it, as before.
   */
  exploreTools?: ExploreMediaTools;
};

/**
 * What the moments editor drives the player with (GEO-3773): primitives only, in ms on the
 * recordings' clock. None of them touches the feed's sound setting or reports analytics, except the
 * viewer's `togglePlayback`.
 */
export type DebateFeedPlayerHandle = {
  /** Start both recordings, from inside the click that asked. */
  play: () => void;
  pause: () => void;
  /** Move both recordings at once, dropping any jump still under its frames. */
  seek: (ms: number) => void;
  /**
   * Move both recordings under the outgoing frames and start them together (GEO-2965). `held` when
   * the frames were captured, so `onJumpTransition` reports how it ends; `seeked` when they could
   * not be (no frame yet, a collapsed tile) and it was a plain seek.
   */
  jumpTo: (ms: number) => 'held' | 'seeked';
  livePositionMs: () => number | null;
  /** Where the media ends, in ms on the same clock; null until it is known. The player stops itself there. */
  endMs: () => number | null;
  /** Lift a refused sound from inside the click, without touching the feed's sound setting. */
  unmute: () => void;
  /** The viewer's seek bar (GEO-3973): a measured seek, as the player's own scrubber makes. */
  scrub: (seconds: number) => void;
  /** The viewer's end screen Replay: from the start, as the player's own Replay. */
  replay: () => void;
  /**
   * The viewer's transport Play / Pause (GEO-3973): a tap on the video, as the player's own toggle
   * makes it. Unlike `play` / `pause` it is measured and may turn the sound on.
   */
  togglePlayback: () => void;
};

/** The longest `activateBothInGesture` holds pause ticks while its re-plays settle. */
const ACTIVATION_HOLD_MAX_MS = 1_500;

/**
 * Both debaters side by side, or the combined debate video where this page cannot play video
 * inline (see `inline-playback.ts`).
 */
export function DebateFeedPlayer(props: DebateFeedPlayerProps) {
  const inlineUnavailable = useInlinePlaybackUnavailable();
  if (inlineUnavailable) {
    return (
      <CombinedDebatePlayer
        debate={props.debate}
        enabled={props.active || Boolean(props.preload)}
        active={props.active}
        releaseMedia={props.releaseMedia}
        onPlaybackRequest={props.onPlaybackRequest}
        onPlaybackState={props.onPlaybackState}
        framed={props.framed}
        reducedOverlays={props.reducedOverlays || props.editorMode}
        stills={props.stills}
        measure={props.measure}
        exploreTools={props.exploreTools}
      />
    );
  }
  return <PairedDebateFeedPlayer {...props} />;
}

/** Where a sound-on came from: the Unmute control, or inferred from Play or a tap on the page (GEO-3602). */
type SoundSource = 'explicit' | 'play' | 'page_tap';

function PairedDebateFeedPlayer({
  debate,
  active,
  preload = false,
  releaseMedia = false,
  buffer = false,
  reducedOverlays: reducedOverlaysProp = false,
  framed = false,
  onOpenClaims,
  onPlaybackRequest,
  initialSeekSeconds = null,
  onPlaybackState,
  onPlayheadChange,
  onSpeakerChange,
  holdFullPlayback: holdFullPlaybackProp = false,
  tapToPlay = false,
  previewClips,
  stills,
  playbackRate = 1,
  editorMode = false,
  forceSound = false,
  cutTransitions = false,
  pauseBreakCuts = false,
  measure = true,
  onJumpTransition,
  onSoundBlockedChange,
  topRight,
  ref,
  exploreTools,
  chrome = 'card',
  onEndedChange,
}: DebateFeedPlayerProps) {
  const reducedOverlays = reducedOverlaysProp || editorMode;
  const viewerChrome = chrome === 'viewer';
  const exploreLook = exploreTools != null;
  // Read first, so whatever decides how the debate opens can see a saved position.
  const resumeSeconds = useDebateResume(debate.id);
  // A tap-to-play card has its own hold, below, and keeps out of the feeds' one entirely.
  const holdFullPlayback = holdFullPlaybackProp && !tapToPlay;
  const [fullPlaybackStarted, setFullPlaybackStarted] = useAtom(feedFullPlaybackStartedAtom);
  /*
   * A card with Stream preview clips is held until it is tapped itself, not until any card is.
   * The tab-wide lift is what #2912 left open: one tap, and every card after it buffered its raw
   * recordings again. A card without clips keeps the tab-wide rule, since a wall of stills with
   * Play buttons is the thing that rule exists to avoid. Keyed on the debate, as the feed hands
   * one player a different debate on a re-rank.
   */
  const [startedDebateId, setStartedDebateId] = React.useState<string | null>(null);
  const cardStarted = startedDebateId === debate.id;
  /*
   * A card whose debaters both play from Stream starts itself while it is the active card, muted,
   * as the feed did before the hold: adaptive HLS buffers seconds ahead, not the raw recordings'
   * tens of MB. The next card (`buffer`) attaches too, paused, so its opening seconds are loaded
   * by the time it is reached and it starts without a beat on its clips. Derived, not remembered,
   * so a card that is neither is held again — its HLS detaches and stops fetching, and it goes
   * back to its clips. A tap still keeps a card started.
   */
  const autoStarted = (active || buffer) && debateStreamsFully(debate.recordings);
  // Signed only while this card is held and near the viewport; nothing at all with the flag off.
  const preview = useDebatePreviewClips(debate, holdFullPlayback && !cardStarted && (active || preload));
  // The hold rule keys on either slot having a preview, not on the pair being shown: a one-clip
  // debate shows stills (GEO-3641) but must not fall back to the tab-wide rule and buffer raw media.
  const fullPlaybackHeld =
    holdFullPlayback && (preview.hasAnyPreview ? !(cardStarted || autoStarted) : !fullPlaybackStarted);
  // Waiting for a tap (`tapToPlay`): drawn as a held card is, but with its media left attached.
  const tapHeld = tapToPlay && !active;
  const held = fullPlaybackHeld || tapHeld;
  // Loading is deliberately wider than playing. `useDebatePlayback`'s flag gates only the URL
  // fetch and the transcript query — playback is driven by `active` in the effect below — so a
  // preloading card fetches without autoplaying off-screen.
  // A held card is detached as a released one is, so its URLs lapse and re-sign the same way.
  const controller = useDebatePlayback(debate, active || preload, {
    mediaAttached: !releaseMedia && !fullPlaybackHeld,
    playbackRate,
    forceSound,
  });
  // What the <video> elements actually hold: a released card, a held one, or one re-signing lapsed
  // URLs, has none. A card waiting for a tap is not one of them: its elements are there, paused.
  const detached = releaseMedia || fullPlaybackHeld || controller.urlsLapsed;
  const measurement = usePlaybackAnalytics(debate, active, controller, !detached && measure);
  const {
    slot1VideoRef,
    slot2VideoRef,
    slot1Participant,
    slot2Participant,
    slot1Poster: controllerSlot1Poster,
    slot2Poster: controllerSlot2Poster,
    urls,
    renditions,
    streams,
    ready,
    error,
    playing,
    userPaused,
    autoplayBlocked,
    isScrubbing,
    isResuming,
    playbackEnded,
    mutedByUser,
    muteChosen,
    setMutedByUser,
    clearSoundBlocked,
    playheadSeconds,
    timelineSeconds,
    turnState,
    turnSpans,
    roundTurns,
    playbackBreaks,
    subtitle,
    onPlaybackTick,
    onMediaEmptied,
    resyncSlot,
    refreshSlotUrl,
    togglePlayback: togglePlaybackRaw,
    playFromStart: playFromStartRaw,
    resumeBoth,
    pauseBoth,
    holdForTransition,
    suspend,
    seekBoth: seekBothRaw,
    livePositionMs,
    recordingStartSeconds,
    beginScrub,
    endScrub,
  } = controller;
  const [animationSeekGeneration, resetAnimationSeek] = React.useReducer((generation: number) => generation + 1, 0);
  const animationSeekKey = `${debate.id}:${animationSeekGeneration}`;
  const showBylines = !reducedOverlays;
  const bylines = useParticipantBylines(debate.participants, showBylines && (active || preload));
  const bylineFor = (participant: DebateParticipant | null) => {
    if (!showBylines) return null;
    const spaceId = participant ? validateSpaceId(participant.profile_space_id) : null;
    return spaceId ? (bylines.get(spaceId) ?? null) : null;
  };
  /*
   * Both recordings, held until both can play (GEO-2965). See `pair-readiness.ts`.
   *
   * Keyed on the debate, not the card: the feed keys its cards by claim, so a re-rank hands this
   * same player a different debate, and that debate's pair has to be held on its own terms.
   */
  const slot1Src = detached ? null : urls.slot1;
  const slot2Src = detached ? null : urls.slot2;
  const slot1Poster = stills?.slot1 ?? controllerSlot1Poster;
  const slot2Poster = stills?.slot2 ?? controllerSlot2Poster;
  // Each re-attach brings new elements, so the hold re-arms for them. Derived during render so the
  // hold is in place before the autoplay effect sees the re-attached pair.
  const [attachment, setAttachment] = React.useState({ detached, generation: 0 });
  if (attachment.detached !== detached) {
    setAttachment({ detached, generation: detached ? attachment.generation : attachment.generation + 1 });
  }
  const pair = usePairReadiness({
    pairKey: `${debate.id}:${attachment.generation}`,
    slot1Ref: slot1VideoRef,
    slot2Ref: slot2VideoRef,
    slot1Src,
    slot2Src,
    active,
  });
  // Muted only because nobody chose otherwise, so a tap may turn the sound on (GEO-3602).
  const mutedByDefault = mutedByUser && !muteChosen;
  /** Sound on, from the Unmute control (`explicit`) or inferred from Play or a tap on the page. */
  const soundOn = (source: SoundSource) => {
    if (source === 'explicit') {
      setMutedByUser(false);
      return;
    }
    setMutedByUser(false, 'inferred');
    measurement.control('unmute', { source });
  };
  // The hold is for autoplay. A viewer pressing play has chosen not to wait, so every control that
  // starts playback lets the pair go first.
  const togglePlayback = (sound: SoundSource | null = mutedByDefault ? 'play' : null) => {
    measurement.control(playing ? 'pause' : playbackEnded ? 'replay' : 'play');
    if (playbackEnded) resetAnimationSeek();
    if (!playing) {
      // A tap outside a feed is a choice about that one debate, not the viewer saying they are here
      // to watch the feeds' cards, so it leaves their hold as it is.
      if (!tapToPlay) setFullPlaybackStarted(true);
      setStartedDebateId(debate.id);
    }
    pair.release();
    const starting = !playing;
    togglePlaybackRaw();
    if (!starting) return;
    // A play inside the tap unlocks the element for sound. Only if it started: on iOS before 16.4
    // every event counts as a gesture, so a swipe gets here too and is refused.
    let started = false;
    for (const video of [slot1VideoRef.current, slot2VideoRef.current]) {
      if (!video || video.paused) continue;
      markGestureVideoUnlocked(video);
      started = true;
    }
    if (started && sound && mutedByUser) soundOn(sound);
  };
  /**
   * The viewer asking to watch a held card.
   *
   * Lifting the hold is all it takes: the recordings attach, the pair waits until both can play,
   * and the autoplay effect starts them muted, as on any card before the hold. Muted because the
   * elements do not exist yet inside this tap, and iOS lets an element make sound only from a
   * gesture made on it; the mute control appears with the video. The `play` is reported once they
   * are attached and ready, as a tap-to-play card's is: `measurement` binds only to attached elements.
   */
  const pendingTapReportRef = React.useRef(false);
  const startFullPlayback = () => {
    pendingTapReportRef.current = true;
    setFullPlaybackStarted(true);
    setStartedDebateId(debate.id);
    if (!active) onPlaybackRequest?.();
  };
  const playFromStart = (control: 'replay' | 'start_over' = 'replay') => {
    measurement.control(control);
    resetAnimationSeek();
    setStartOverId(null);
    forgetDebatePosition(debate.id);
    pair.release();
    void playFromStartRaw();
  };
  /**
   * Play on a tap-to-play card that is waiting for it.
   *
   * The card is made active, and in the same tap its elements — attached, paused, under the stills —
   * are started the way the paused card's own Play starts them, so the browser counts the tap and
   * plays with sound. Where they are not there yet (the URLs still signing or re-signing), it falls
   * back to what a held card does: once active, the autoplay effect starts them, muted, and the mute
   * control is there. The `play` is reported either way, exactly once: here when the elements are
   * started, and otherwise as soon as there is media for the report to be about — reporting it now
   * would go nowhere, since `measurement` binds only to attached elements.
   */
  const playFromTap = () => {
    onPlaybackRequest?.();
    if (detached || !ready || !slot1VideoRef.current || !slot2VideoRef.current) {
      pendingTapReportRef.current = true;
      return;
    }
    pendingTapReportRef.current = false;
    if (playing) return;
    // An ended debate too: `togglePlayback` replays it, and unlike `playFromStart` it lets the sound
    // on inside this tap.
    togglePlayback();
  };
  // After `usePlaybackAnalytics` in this component, so its effect has bound to the attached
  // elements by the time this one reports to it. Only `playFromTap` and `startFullPlayback` arm it,
  // and `playFromTap` re-arms or disarms on every tap, so a tap whose card never became active cannot
  // be reported twice.
  //
  // The autoplay effect starts only a debate that is neither ended nor paused, so a tap that waited
  // on one of those — an ended debate whose URLs lapsed while it was off screen, or one the viewer
  // paused before scrolling away — is carried out here instead, or the card would land on its end
  // card or its paused glyph and need a second tap. Through `togglePlayback`, which replays an ended
  // one and reports `replay` or `play` itself; without sound, since this is no longer inside the tap.
  // (A browser that refused autoplay refuses this too, so that case keeps its "Watch the debate".)
  const landPendingTap = React.useEffectEvent(() => {
    if (playbackEnded || userPaused) togglePlayback(null);
    else measurement.control('play');
  });
  React.useEffect(() => {
    if (!active || detached || !ready || !pendingTapReportRef.current) return;
    pendingTapReportRef.current = false;
    landPendingTap();
  }, [active, detached, ready]);
  /*
   * Let both recordings make sound later, from inside the Unmute tap (GEO-3115).
   *
   * iOS only lets an element become audible from a user gesture, element by element, and refuses
   * any other unmute by pausing it. The sound moves to the other recording at each turn boundary,
   * on a media tick, so a tap that unmuted only the speaker left the next speaker's element to be
   * refused at the handoff. Not both unmuted at once instead: iOS then played neither audibly.
   *
   * It takes a real paused -> playing transition inside the gesture. A `play()` on an element that
   * is already playing is a no-op and grants nothing (#2719, measured on an iPhone: the handoff
   * stopped pausing, but the second speaker stayed inaudible all turn). Pausing and playing again,
   * in the same tick, is what a pause-then-play by the viewer does, and that made them audible.
   *
   * `muted` is not touched. The `pause` events this queues are not the viewer pausing: by the time
   * they are dispatched the element already reads as playing again, and the tick they would run is
   * held until the plays settle (`activatingRef`), then run once — so a refused `play()` still
   * reaches the pair check, which stops the debate and shows play, as it would have anyway.
   */
  const activatingRef = React.useRef(0);
  const activateBothInGesture = () => {
    const running = [slot1VideoRef.current, slot2VideoRef.current].filter(
      (video): video is HTMLVideoElement => video !== null && !video.paused
    );
    if (running.length === 0) return;
    const generation = ++activatingRef.current;
    const plays = running.map(video => {
      video.pause();
      // This tap unlocks the element for sound, so a later card the pool hands it to has it too.
      markGestureVideoUnlocked(video);
      return video.play();
    });
    const release = () => {
      if (activatingRef.current !== generation) return;
      activatingRef.current = 0;
      onPlaybackTick();
    };
    void Promise.allSettled(plays).then(release);
    // A play that neither starts nor fails (a stalled load) must not hold pause ticks for good.
    window.setTimeout(release, ACTIVATION_HOLD_MAX_MS);
  };
  const onPauseTick = () => {
    if (activatingRef.current === 0) onPlaybackTick();
  };
  /** What Unmute does on a running debate, which gives sound on a real iPhone in-app browser. */
  const unmuteInGesture = (source: SoundSource) => {
    activateBothInGesture();
    soundOn(source);
  };
  // A tap anywhere starts a refused debate, or unmutes one muted by default, with sound (GEO-3602).
  const refusedStart = autoplayBlocked && !userPaused && !playing;
  const touch = useMediaQuery(TOUCH_QUERY);
  useBlockedPageTap(active && !detached && !editorMode && (refusedStart || (playing && mutedByDefault)), () => {
    if (playing) unmuteInGesture('page_tap');
    else togglePlayback(mutedByDefault ? 'page_tap' : null);
  });
  const seekBoth = (seconds: number) => {
    measurement.control('seek');
    resetAnimationSeek();
    seekBothRaw(seconds);
  };

  /**
   * Honour a link that named a moment, once per moment.
   *
   * Waits for `ready` rather than firing on mount: before the media is seekable the request would
   * be dropped, and this is the arriving reader's one chance to land where they were sent. Latched so
   * that re-renders, a re-activation, or the viewer scrolling back to this card cannot yank the
   * playhead back to where the link pointed after they have moved it themselves.
   *
   * Latched on the debate *and* the moment, not the debate alone. Two claims extracted from the same
   * debate carry two timecodes, and following one after the other is a client-side navigation that
   * changes `initialSeekSeconds` without remounting this card — which the id-only latch swallowed, so
   * the second timecode did nothing at all.
   *
   * Not routed through the measured `seekBoth` above: this is a seek the reader asked for on the
   * previous page, not a scrub performed on this player, and counting it as one would report a
   * control interaction nobody made here.
   */
  const appliedInitialSeekRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    // No moment asked for means the last one has been let go. Without this the latch outlived the
    // request that set it: `?t=124`, then the parameter dropped, then `?t=124` again — browser Back
    // does exactly that — matched the stale latch and never seeked, though it was a new navigation
    // asking for that moment. Only a missing timecode clears it; a render that is merely not ready
    // yet keeps it, so the same request still cannot fire twice.
    if (initialSeekSeconds == null) {
      appliedInitialSeekRef.current = null;
      return;
    }
    if (!ready) return;
    const request = `${debate.id}@${initialSeekSeconds}`;
    if (appliedInitialSeekRef.current === request) return;
    appliedInitialSeekRef.current = request;
    resetAnimationSeek();
    seekBothRaw(initialSeekSeconds);
  }, [debate.id, initialSeekSeconds, ready, seekBothRaw]);

  /**
   * Pick up where this browser's viewer stopped (`resumeSeconds`, read at the top), once per debate.
   * A link that named a moment wins, and is not followed by a resume once it is dropped (browser
   * Back), which the `?t=` latch alone would allow.
   *
   * Does not wait for the elements: on a held or released card the seek waits as a pending seek,
   * and the Stream recordings start loading from it when they attach (GEO-3604) rather than from
   * 0:00 and then seeking. Waits for the debate's length: a seek is capped at it, so before it is
   * known the resume would land at 0. Placed before the autoplay effect, which runs in the same
   * commit: the pair starts from here, not from the top. An unmeasured player (the moments editor)
   * is not a viewer's, so it neither resumes nor saves a position.
   */
  const [resumeSettledId, setResumeSettledId] = React.useState<string | null>(null);

  const [startOverId, setStartOverId] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (resumeSettledId === debate.id) return;
    if (measure && initialSeekSeconds == null && resumeSeconds != null) {
      if (!ready || timelineSeconds <= 0) return;
      resetAnimationSeek();
      seekBothRaw(resumeSeconds);
      setStartOverId(debate.id);
    }
    setResumeSettledId(debate.id);
  }, [debate.id, initialSeekSeconds, measure, ready, resumeSeconds, resumeSettledId, seekBothRaw, timelineSeconds]);
  useRememberDebatePosition({
    debateId: debate.id,
    playheadSeconds,
    timelineSeconds,
    recording: measure && active && ready && playing && !isScrubbing && resumeSettledId === debate.id,
  });

  /**
   * Stopped, and only a tap will start it.
   *
   * The two ways in are different facts — the viewer paused, or the browser
   * refused — and identical from here: the video is not running and the control
   * is the only answer either accepts.
   */
  const awaitingTap = userPaused || autoplayBlocked;

  // Autoplay the debate that's in view; pause the rest. Respect an explicit
  // user pause so scrolling back doesn't fight the viewer, and don't resume
  // mid-scrub.
  //
  // And not before the pair has been let go (GEO-2965): starting one element that can play beside
  // one that cannot is what made the panels arrive one at a time.
  const pairMayStart = pair.mayStart;
  React.useEffect(() => {
    if (!ready) return;
    // A refusal is not retried: the browser gives the same answer every time, and
    // only the viewer's tap is a gesture it will accept.
    // A detached pair has no elements to start; this re-runs when they arrive.
    if (
      active &&
      !editorMode &&
      !detached &&
      pairMayStart &&
      !awaitingTap &&
      !isScrubbing &&
      !playing &&
      !playbackEnded
    ) {
      void resumeBoth();
    } else if (!active && playing) {
      suspend();
    }
  }, [
    active,
    awaitingTap,
    detached,
    editorMode,
    isScrubbing,
    pairMayStart,
    playbackEnded,
    playing,
    ready,
    resumeBoth,
    suspend,
  ]);

  // A resume still confirming when the card goes inactive or loses its media is retired, since its
  // elements may be released. Read through a ref so a resume settling doesn't re-run autoplay.
  const isResumingRef = React.useRef(isResuming);
  isResumingRef.current = isResuming;
  React.useEffect(() => {
    if ((!active || detached) && isResumingRef.current) suspend();
  }, [active, detached, suspend]);

  const hasError = error != null;
  // `ready` keeps its meaning for GEO-3074's outcome — both URLs in hand — so its `ready_ms` and
  // its `media_loading` reason stay comparable across this change. The hold is reported beside it
  // rather than folded into it.
  const pairHeld = ready && pair.holding;
  React.useEffect(() => {
    onPlaybackState?.({ ready, playing, autoplayBlocked, error: hasError, pairHeld, userPaused });
  }, [onPlaybackState, ready, playing, autoplayBlocked, hasError, pairHeld, userPaused]);
  React.useEffect(() => {
    onPlayheadChange?.(playheadSeconds);
  }, [onPlayheadChange, playheadSeconds]);
  const speakerSlot = turnState?.slot ?? null;
  React.useEffect(() => {
    onSpeakerChange?.(speakerSlot);
  }, [onSpeakerChange, speakerSlot]);

  // The live claim layer. Loaded alongside the recordings so a card is ready the moment the claim
  // it belongs to is spoken, rather than appearing a beat late on the first one.
  // Open rounds has its own playback treatment; fixed formats retain the classic overlays.
  const stamped = isOpenRoundsDebate(debate);

  const ticker = useDebateClaimTicker(debate, {
    playheadMs: playheadSeconds * 1000,
    timelineMs: timelineSeconds * 1000,
    enabled: (active || preload) && !reducedOverlays,
  });

  /**
   * Which round is playing, as a card at the top of the turn and a label beside the timer after.
   *
   * Open rounds announcements stay on the playhead through a pause, like their break graphics.
   * Fixed formats keep their existing playing-only behavior. Compact gallery tiles omit both.
   */
  const roundCard = React.useMemo(
    () =>
      (playing || stamped) && !reducedOverlays
        ? // A condensed break's own graphic already announced the round it leads into (GEO-3277).
          roundCardAt(
            turnSpans,
            roundTurns,
            playheadSeconds,
            round => breakAnnouncesRound(playbackBreaks.breaks, round),
            stamped
          )
        : null,
    [playbackBreaks.breaks, playheadSeconds, playing, reducedOverlays, roundTurns, stamped, turnSpans]
  );
  const roundBadge = React.useMemo(
    () => (playing && !reducedOverlays ? roundBadgeAt(turnSpans, roundTurns, playheadSeconds, stamped) : null),
    [playheadSeconds, playing, reducedOverlays, roundTurns, stamped, turnSpans]
  );

  /**
   * The breaks between Open rounds and the early ends (GEO-3277), drawn from the playhead like the
   * round card. Not gated on `playing`, unlike the card: the footage under a break means nothing
   * without its graphic, so a viewer who pauses or scrubs there sees the graphic held where it is.
   */
  const playheadMs = playheadSeconds * 1_000;
  const breakCue = React.useMemo(
    () => (reducedOverlays ? null : breakCueAt(playbackBreaks.breaks, playbackBreaks.picks, playheadMs)),
    [playbackBreaks.breaks, playbackBreaks.picks, playheadMs, reducedOverlays]
  );
  const cuts = React.useMemo(() => breakCuts(playbackBreaks), [playbackBreaks]);
  const scrubberTimeline = React.useMemo(() => playbackTimeline(cuts, timelineSeconds * 1000), [cuts, timelineSeconds]);
  const lengthLabel = debateLengthLabel(scrubberTimeline.durationMs);
  const seekForAutomaticCut = React.useCallback(
    (seconds: number) => seekBothRaw(seconds, { preserveTransitionHold: true }),
    [seekBothRaw]
  );
  // Open rounds always covers its cuts with frames; the editor asks for it on every format.
  const cutsCovered = stamped || cutTransitions;
  /*
   * The editor's jump in progress, if any: the hold below reports its end to the editor, and only
   * a hold taken inside `jumpTo` does — an automatic break cut in free play is not "loading the next
   * clip".
   */
  const editorJumpRef = React.useRef<{ held: boolean } | null>(null);
  const onJumpTransitionRef = React.useRef(onJumpTransition);
  React.useLayoutEffect(() => {
    onJumpTransitionRef.current = onJumpTransition;
  }, [onJumpTransition]);
  const holdForCut = React.useCallback((): TransitionHold => {
    const hold = holdForTransition();
    const jump = editorJumpRef.current;
    if (!jump) return hold;
    jump.held = true;
    onJumpTransitionRef.current?.('start');
    let settled = false;
    const settle = (phase: 'release' | 'cancel') => {
      if (settled) return;
      settled = true;
      onJumpTransitionRef.current?.(phase);
    };
    return {
      active: hold.active,
      release: () => {
        hold.release();
        settle('release');
      },
      cancel: () => {
        hold.cancel();
        settle('cancel');
      },
    };
  }, [holdForTransition]);
  const {
    slot1CanvasRef,
    slot2CanvasRef,
    seekAcrossCut,
    cancel: cancelCut,
  } = useVideoCutTransition({
    slot1VideoRef,
    slot2VideoRef,
    seek: seekForAutomaticCut,
    holdForTransition: holdForCut,
    enabled: cutsCovered && active && !isScrubbing,
    resetKey: `${animationSeekKey}:${slot1Src}:${slot2Src}`,
  });
  useBreakCuts(cuts, {
    playheadMs,
    running: playing && !isScrubbing && !pauseBreakCuts,
    seek: seekAcrossCut,
    positionMs: livePositionMs,
    rate: playbackRate,
  });

  /*
   * The editor's controls (GEO-3773). Each one reaches the playback hook directly, past
   * `togglePlayback` and the measured `seekBoth`: nothing here writes the feed's sound setting or the
   * tab's full-playback hold, and nothing reports a control to analytics. The one exception is the
   * viewer's `togglePlayback`, which is the video tap's own measured toggle.
   */
  const editorControls: DebateFeedPlayerHandle = {
    play: () => {
      pair.release();
      // Played to the end: start over, as `togglePlayback` does. The editor has no Replay of its own,
      // and a resume from the end stops again at once. The reset is committed here, inside the
      // click: left to the next render, its cut-transition cleanup would drop the hold of a jump
      // made right after this (Play reel from the end starts over, then jumps to its first clip).
      if (playbackEnded) {
        flushSync(resetAnimationSeek);
        void playFromStartRaw();
      } else void resumeBoth();
      // Started inside the click, so the element may make sound later, as `togglePlayback` marks it.
      for (const video of [slot1VideoRef.current, slot2VideoRef.current]) {
        if (video && !video.paused) markGestureVideoUnlocked(video);
      }
    },
    pause: () => {
      pauseBoth();
      cancelCut();
    },
    seek: ms => {
      // The seek first: it takes over a hold in progress, keeping its play/pause intent. Then the
      // frames that hold was showing go, at once rather than when the hold would have ended.
      seekBothRaw(ms / 1_000);
      cancelCut();
      resetAnimationSeek();
    },
    jumpTo: ms => {
      const jump = { held: false };
      editorJumpRef.current = jump;
      try {
        seekAcrossCut(ms / 1_000);
      } finally {
        editorJumpRef.current = null;
      }
      return jump.held ? 'held' : 'seeked';
    },
    livePositionMs,
    endMs: () => (timelineSeconds > 0 ? timelineSeconds * 1_000 : null),
    unmute: () => {
      activateBothInGesture();
      clearSoundBlocked();
    },
    scrub: seconds => seekBoth(seconds),
    replay: () => playFromStart('replay'),
    togglePlayback: () => togglePlayback(),
  };
  const editorControlsRef = React.useRef(editorControls);
  React.useLayoutEffect(() => {
    editorControlsRef.current = editorControls;
  });
  React.useImperativeHandle(
    ref,
    (): DebateFeedPlayerHandle => ({
      play: () => editorControlsRef.current.play(),
      pause: () => editorControlsRef.current.pause(),
      seek: ms => editorControlsRef.current.seek(ms),
      jumpTo: ms => editorControlsRef.current.jumpTo(ms),
      livePositionMs: () => editorControlsRef.current.livePositionMs(),
      endMs: () => editorControlsRef.current.endMs(),
      unmute: () => editorControlsRef.current.unmute(),
      scrub: seconds => editorControlsRef.current.scrub(seconds),
      replay: () => editorControlsRef.current.replay(),
      togglePlayback: () => editorControlsRef.current.togglePlayback(),
    }),
    []
  );
  const soundBlocked = forceSound && mutedByUser;
  React.useEffect(() => {
    onSoundBlockedChange?.(soundBlocked);
  }, [onSoundBlockedChange, soundBlocked]);
  const earlyEndCue = React.useMemo(
    () => (reducedOverlays ? null : earlyEndCueAt(playbackBreaks.earlyEnds, playheadMs)),
    [playbackBreaks.earlyEnds, playheadMs, reducedOverlays]
  );
  /**
   * Nobody holds a turn: a break, from its pick window on, or an early end's quiet. Both mics are
   * open between rounds (#2838), so this can hold talk that was never meant to be published: nobody
   * is audible through it, and it is not captioned.
   */
  const betweenTurns = React.useMemo(() => silentAt(playbackBreaks, playheadMs), [playbackBreaks, playheadMs]);
  const breakNames = { 1: breakFirstName(slot1Participant), 2: breakFirstName(slot2Participant) };

  // A card waiting for a tap offers only Play, which replays an ended debate.
  const showReplay = ready && playbackEnded && !tapHeld;
  // The end card is where an ended debate lands, except on a compact gallery tile — which has no
  // room for it and keeps the plain centred replay.
  const endCardShown = showReplay && !reducedOverlays && !viewerChrome;
  React.useEffect(() => {
    onEndedChange?.(showReplay);
  }, [onEndedChange, showReplay]);
  type AnnouncementPhase = 'clear' | 'covered' | 'returning';
  const [announcementPhase, setAnnouncementPhase] = React.useState<AnnouncementPhase>('clear');
  const announcementShown = stamped && announcementPhase === 'covered';
  const preserveAnnouncementFocus = useAnnouncementFocus(measurement.elementRef, announcementShown);
  const announcementPhaseRef = React.useRef<AnnouncementPhase>('clear');
  const completedBreaksRef = React.useRef<{ key: string; active: PlayerBreak | null; done: Set<number> }>({
    key: animationSeekKey,
    active: null,
    done: new Set(),
  });
  const currentBreak = React.useMemo(
    () => playbackBreaks.breaks.find(entry => playheadMs >= entry.decidingStartMs && playheadMs < entry.endMs),
    [playbackBreaks.breaks, playheadMs]
  );
  const finalWrapStartMs = React.useMemo(() => {
    const last = playbackBreaks.breaks.find(entry => entry.kind === 'final_end');
    return last ? last.decidingStartMs + BREAK_SETTLE_MS : null;
  }, [playbackBreaks.breaks]);
  const announcementOriginMs = currentBreak?.decidingStartMs ?? Math.round(playheadMs - (roundCard?.ageMs ?? 0));
  const announcementPositionMs = React.useCallback(() => {
    const positionMs = livePositionMs();
    return positionMs === null ? null : breakAnimationPositionMs(playbackBreaks.breaks, positionMs);
  }, [livePositionMs, playbackBreaks.breaks]);
  const syncAnnouncement = React.useCallback(
    (elapsedMs: number | null, fromFrame: boolean) => {
      const positionMs = livePositionMs() ?? playheadMs;
      const drawnPositionMs =
        elapsedMs === null
          ? breakAnimationPositionMs(playbackBreaks.breaks, positionMs)
          : announcementOriginMs + elapsedMs;
      if (completedBreaksRef.current.key !== animationSeekKey) {
        completedBreaksRef.current = { key: animationSeekKey, active: null, done: new Set() };
      }
      const history = completedBreaksRef.current;
      // Remember a cut only once the incoming turn has been published. Retain that completion
      // through stale samples and unavailable media; an explicit seek/replay clears it above.
      if (
        history.active &&
        history.active.decidingStartMs !== currentBreak?.decidingStartMs &&
        positionMs >= history.active.endMs
      ) {
        history.done.add(history.active.decidingStartMs);
        history.active = null;
      }
      const cutCompleted = currentBreak ? history.done.has(currentBreak.decidingStartMs) : false;
      if (currentBreak && !cutCompleted) history.active = currentBreak;
      let opacity = 1;
      let returning = false;
      if (stamped && !reducedOverlays) {
        if (endCardShown || (finalWrapStartMs !== null && positionMs >= finalWrapStartMs)) {
          opacity = 0;
        } else {
          // The title and returning furniture are complementary halves of the same 300ms exit.
          // Read its drawn clock, not a later seek/timeupdate or a second wall-clock transition.
          const returnOpacity = (elapsed: number, end: number) =>
            Math.max(0, Math.min(1, (elapsed - (end - PLAYER_EXIT_MS)) / PLAYER_EXIT_MS));
          if (
            currentBreak &&
            !cutCompleted &&
            breakCue &&
            drawnPositionMs >= currentBreak.decidingStartMs + BREAK_SETTLE_MS
          ) {
            opacity =
              currentBreak.kind === 'final_end'
                ? 0
                : returnOpacity(drawnPositionMs - currentBreak.decidingStartMs, breakCue.playedMs);
            returning = opacity > 0;
          } else if (!breakCue && roundCard && elapsedMs !== null) {
            opacity = returnOpacity(elapsedMs, ROUND_CARD_MS);
            returning = opacity > 0;
          }
        }
        measurement.elementRef.current?.style.setProperty('--debate-furniture-opacity', String(opacity));
      } else {
        measurement.elementRef.current?.style.removeProperty('--debate-furniture-opacity');
      }
      const next: AnnouncementPhase = opacity === 0 ? 'covered' : returning ? 'returning' : 'clear';
      if (next === announcementPhaseRef.current) return;
      if (next === 'covered') preserveAnnouncementFocus();
      announcementPhaseRef.current = next;
      // Only phase boundaries render React. Commit those inside the same frame that advances the
      // CSS clock, so furniture cannot precede the fade or reappear on a stale timeupdate sample.
      // Layout synchronization already commits before paint and must not call flushSync.
      if (fromFrame) flushSync(() => setAnnouncementPhase(next));
      else setAnnouncementPhase(next);
    },
    [
      announcementOriginMs,
      animationSeekKey,
      breakCue,
      currentBreak,
      endCardShown,
      finalWrapStartMs,
      livePositionMs,
      measurement.elementRef,
      playheadMs,
      playbackBreaks.breaks,
      reducedOverlays,
      roundCard,
      stamped,
      preserveAnnouncementFocus,
    ]
  );
  usePlaybackAnimationClock(
    measurement.elementRef,
    stamped && !reducedOverlays
      ? (breakCue ?? (roundCard ? { elapsedMs: roundCard.ageMs ?? 0, playedMs: ROUND_CARD_MS } : null))
      : null,
    playing,
    stamped
      ? { positionMs: announcementPositionMs, originMs: announcementOriginMs, resetKey: animationSeekKey }
      : undefined,
    stamped ? syncAnnouncement : undefined
  );
  // During a break's exit there is no live turn yet. Prepare the incoming timer and label so
  // they join the same crossfade rather than appearing abruptly after the automatic seek.
  const incomingSpan =
    stamped && announcementPhase === 'returning' && currentBreak && breakCue?.nextRoundIndex != null
      ? turnSpans.find(span => Math.floor(span.index / 2) === breakCue.nextRoundIndex)
      : null;
  const incomingState =
    incomingSpan && currentBreak
      ? (turnStateFromSegments(
          controller.turnSegments,
          Math.max(incomingSpan.startSeconds, currentBreak.endMs / 1000)
        ) ?? {
          slot: incomingSpan.slot,
          seconds: Math.max(
            0,
            incomingSpan.endSeconds - Math.max(incomingSpan.startSeconds, currentBreak.endMs / 1000)
          ),
          progress: 0,
        })
      : null;
  const displayedTurn = incomingState ?? turnState;
  const incomingRound = incomingSpan ? roundParts(incomingSpan.index, roundTurns) : null;
  const displayedRoundBadge = incomingRound
    ? {
        ...incomingRound,
        label: incomingRound.role ? `${incomingRound.round} · ${incomingRound.role}` : incomingRound.round,
        opacity: 1,
      }
    : roundBadge;
  // Watched to the end, whichever layout it ended in — a compact tile never shows the end card, and
  // a debate finished there must not come back as a suggestion.
  // Finished, too, is where a resume stops: the next visit opens at the beginning.
  React.useEffect(() => {
    if (!showReplay || !measure) return;
    markDebateWatched(debate.id);
    forgetDebatePosition(debate.id);
  }, [showReplay, debate.id, measure]);
  // Loaded while the debate is the active one, so its numbers are there when the video ends rather
  // than drawing empty bars and filling them in.

  /*
   * Replay from the end card, or Start over on a resumed debate, held until this player may play.
   *
   * In a row of cards only one holds playback, and pressing Replay on another first hands playback
   * over — which `active` reports a render later. Playing at once would run this debate beside the
   * one still holding playback; dropping the press made Replay take two taps, because an ended
   * debate does not resume by itself once it is handed playback. So the press asks for playback,
   * is kept, and is carried out the moment playback arrives. A Replay lapses if the debate stops
   * being ended in the meantime; a Start over if it ends, or the card moves to another debate.
   */
  const [restartPending, setRestartPending] = React.useState<'replay' | 'start_over' | null>(null);
  const restartWhenActive = (control: 'replay' | 'start_over') => {
    if (active) {
      playFromStart(control);
      return;
    }
    setRestartPending(control);
    onPlaybackRequest?.();
  };
  const replayFromEndCard = () => restartWhenActive('replay');
  // An effect event, so the effect runs on the facts that decide it rather than on every render
  // for a `playFromStart` that is a fresh function each time.
  const restartNow = React.useEffectEvent((control: 'replay' | 'start_over') => playFromStart(control));
  const startOverOffered = startOverId === debate.id;
  React.useEffect(() => {
    if (restartPending == null) return;
    const lapsed = restartPending === 'replay' ? !playbackEnded : playbackEnded || !startOverOffered;
    if (lapsed) {
      setRestartPending(null);
      return;
    }
    if (!active) return;
    setRestartPending(null);
    restartNow(restartPending);
  }, [active, playbackEnded, restartPending, startOverOffered]);
  // Refused even muted (GEO-3602): dim the frame and show one "Watch the debate" button so it doesn't
  // read as paused. Active card only: `autoplayBlocked` outlives scrolling away. Not on compact tiles,
  // which have no room for the label.
  const refusedPrompt = active && ready && refusedStart && !held && !playbackEnded && !reducedOverlays && !editorMode;
  // Playing muted only by default on a touch screen, where a tap anywhere turns the sound on.
  const soundHint = active && playing && mutedByDefault && touch && !reducedOverlays;
  const showControls = ready && (awaitingTap || showReplay) && !refusedPrompt && !editorMode;
  // An ended debate always offers a replay; a stopped one shows the paused glyph.
  // The viewer's own transport says Play for a paused debate; only a refused autoplay needs this one.
  const showPausedGlyph =
    ready && (viewerChrome ? autoplayBlocked : awaitingTap) && !playbackEnded && !held && !refusedPrompt && !editorMode;
  const offeredClips = previewClips ?? (preview.available ? preview.clips : debatePreviewClips(debate));
  /*
   * The two clips play as a pair or not at all (GEO-3641): one debater moving beside the other's
   * still, under the Play button, reads as a broken card. So a lone clip is dropped, and a clip
   * the browser refuses to play (Instagram's in-app browser decides per element) takes its partner
   * down with it, back to both stills.
   */
  const offeredPairKey =
    offeredClips.slot1 !== null && offeredClips.slot2 !== null ? `${offeredClips.slot1}|${offeredClips.slot2}` : null;
  const [refusedClipPair, setRefusedClipPair] = React.useState<string | null>(null);
  const clipsPlayable = offeredPairKey !== null && refusedClipPair !== offeredPairKey;
  const clips = clipsPlayable ? offeredClips : { slot1: null, slot2: null };
  const onPreviewRefused = React.useCallback(() => setRefusedClipPair(offeredPairKey), [offeredPairKey]);
  /*
   * Stream clips are mounted on every held card near the viewport, at `preload="metadata"`, and
   * play only on the visible one, so reaching the next card does not wait on a fetch. A clip
   * supplied any other way plays on the active card only, as it always has.
   */
  const previewNear = fullPlaybackHeld && (active || (preview.available && preload));
  const slot1PreviewRef = React.useRef<HTMLVideoElement | null>(null);
  const slot2PreviewRef = React.useRef<HTMLVideoElement | null>(null);
  usePreviewPairSync(
    slot1PreviewRef,
    slot2PreviewRef,
    preview.offsetSeconds,
    previewNear && active && clips.slot1 !== null && clips.slot2 !== null ? `${clips.slot1}|${clips.slot2}` : null
  );

  // Whether the scrubber is on screen, which the claim stack has to know as well as the scrubber
  // itself — it sits in the same bottom band and lifts clear of it. Hover is the remaining case and
  // stays in CSS (`group-hover` on both), since neither element can ask about the other in a class.
  //
  // Keyboard focus is here rather than a `focus-within:` variant for exactly that reason: tabbing
  // to the timeline has to raise the cards too, and a sibling cannot see focus land inside the
  // scrubber. Guarded on `relatedTarget` so moving between the markers and the range input — both
  // inside the wrapper — does not blink it off and on.
  const [timelineFocused, setTimelineFocused] = React.useState(false);
  const scrubberShown = showControls || timelineFocused;

  // Which debater's corner is showing their backlog rather than their live cards.
  //
  // Pointer state is tracked per tile rather than on the stack itself, because the backlog has to
  // open from anywhere over that debater's half. A claim card is on screen for a few seconds at a
  // time, so a hover target made of the cards is a target that is usually not there — and "hover to
  // see what they said" has to work in the silences, which is most of a debate.
  //
  // Per tile rather than per player so the two corners stay independent: pointing at one debater
  // opens their claims and leaves the other's alone, which is the whole reason for splitting them.
  const [pointerOverSlot, setPointerOverSlot] = React.useState<number | null>(null);
  const [focusedSlot, setFocusedSlot] = React.useState<number | null>(null);
  // Held open by the chip rather than by the pointer — the only way in on a touch screen, where
  // there is no hover to end and so no hover to hold it.
  const [pinnedSlot, setPinnedSlot] = React.useState<number | null>(null);
  /**
   * The slot whose backlog the pointer has opened, held until the pointer leaves that tile.
   *
   * A latch rather than a live test of where the pointer is. Reaching the backlog means crossing
   * into it, and a rule that closed the moment the pointer came back down would put the cards
   * permanently out of reach — no scrolling it, no expanding a claim, no answering one. So the
   * pointer opens it by going above the live card, and then the tile holds it open.
   */
  const [backlogHoverSlot, setBacklogHoverSlot] = React.useState<number | null>(null);

  /** The same condition the stack is given, so the corner's box can cap itself only when open. */
  const claimsOpenFor = (slot: number) => {
    // An Open rounds counter opens its own list; the corner keeps its live width.
    if (stamped) return false;
    // A backlog opened on purpose stays open, and a claim arriving lands at the bottom of it —
    // that is the whole point of having opened it. Same for a keyboard that has tabbed into it.
    if (pinnedSlot === slot || focusedSlot === slot) return true;
    return pointerOverSlot === slot && backlogHoverSlot === slot;
  };

  /**
   * The top edge of the live card, in viewport coordinates, per slot.
   *
   * Remembered rather than measured live, because opening the backlog makes the corner taller and
   * moves its top edge up past the pointer. Test against that and the pointer would be above the
   * corner, then inside it, then above it again — the list would flicker open and shut under a
   * stationary mouse. The line stays where the *card* drew it.
   */
  const liveCornerTop = React.useRef(new Map<number, number>());

  /**
   * The pointer moving over, or leaving, one debater's tile.
   *
   * Filtered to a real mouse. Touch browsers synthesise `pointerenter` from a tap, so without this
   * every tap on the video — including the tap that pauses it — would throw the claim corner open,
   * and nothing would close it again since there is no corresponding leave. On touch the chip is
   * the way in, deliberately and only.
   *
   * Leaving also clears the pin, so a mouse user who clicked the chip and then moved away does not
   * leave the corner stuck open behind them.
   */
  const onTileHover = (slot: number) => (event: React.PointerEvent, hovered: boolean) => {
    // An Open rounds counter answers to the pointer on itself, not the tile.
    if (stamped || event.pointerType !== 'mouse') return;
    const clearSlot = (current: number | null) => (current === slot ? null : current);

    if (!hovered) {
      setPointerOverSlot(clearSlot);
      setBacklogHoverSlot(clearSlot);
      setPinnedSlot(clearSlot);
      liveCornerTop.current.delete(slot);
      return;
    }

    setPointerOverSlot(slot);

    const live = (ticker.cardsBySlot.get(slot)?.length ?? 0) > 0;
    // Measured only while the card itself is what the corner is drawing. Once the backlog is open
    // the remembered edge is the one that counts, and reading the box again would move the line.
    // Skipped entirely with nothing live, which is most of a debate and the whole cost here.
    if (live && !claimsOpenFor(slot)) {
      const corner = event.currentTarget.querySelector('[data-claim-corner]');
      if (corner) liveCornerTop.current.set(slot, corner.getBoundingClientRect().top);
    }

    setBacklogHoverSlot(current => {
      if (current === slot) return current;
      // Nothing being presented: the backlog answers to the tile as a whole.
      if (!live) return slot;
      // A claim is up, so only the video above it asks for the backlog. The card's own band belongs
      // to the card, and a pointer resting there cannot swap the claim out mid-sentence.
      const edge = liveCornerTop.current.get(slot);
      return edge !== undefined && event.clientY < edge ? slot : current;
    });
  };

  /**
   * Whether slot's corner has a stack at all. `claimsFor` draws nothing when this is false.
   *
   * Lifted out of it so the effect below can watch the same condition: both latches that open the
   * backlog are held up here, and a stack that has gone cannot release either one.
   */
  const stackShownFor = (slot: number) => {
    if (reducedOverlays) return false;
    if (playbackEnded) return false;
    // An Open rounds counter shows from the start, at 0.
    if (stamped) return true;
    return (ticker.cardsBySlot.get(slot)?.length ?? 0) > 0 || (ticker.historyBySlot.get(slot)?.length ?? 0) > 0;
  };

  const slot1StackShown = stackShownFor(1);
  const slot2StackShown = stackShownFor(2);

  /**
   * Let go of a corner whose stack has been taken away.
   *
   * `focusedSlot` is cleared only by the stack's own `onBlur`, and a focused element removed from
   * the document fires no `blur` — the ticker's suite asserts that absence directly. So a viewer
   * who tabs into the backlog and then reaches the end of the debate, or scrolls the tile out of
   * the preload window, left the slot latched: on replay the corner opened straight into backlog
   * mode with nothing in it, and nothing short of tabbing back in and out closed it again.
   *
   * `pinnedSlot` has the same hole on a touch screen, where the only other release is a
   * `pointerleave` that early-returns on anything but a mouse — so both are cleared here.
   */
  React.useEffect(() => {
    const releaseIfGone = (shown: boolean, slot: number) => {
      if (shown) return;
      const clear = (current: number | null) => (current === slot ? null : current);
      setFocusedSlot(clear);
      setPinnedSlot(clear);
    };

    releaseIfGone(slot1StackShown, 1);
    releaseIfGone(slot2StackShown, 2);
  }, [slot1StackShown, slot2StackShown]);

  const claimsFor = (slot: number) => {
    // The viewer draws the moment's claim over the video itself.
    if (viewerChrome) return null;
    const cards = ticker.cardsBySlot.get(slot) ?? [];
    const history = ticker.historyBySlot.get(slot) ?? [];
    if (!stackShownFor(slot)) return null;

    if (stamped) {
      return (
        <DebateClaimCounter
          history={history}
          name={breakNames[slot as 1 | 2]}
          speaker={slot === 1 ? slot1Participant : slot2Participant}
          rowsByClaimId={ticker.rowsByClaimId}
          entitiesByClaimId={ticker.entitiesByClaimId}
          onAnswered={ticker.onAnswered}
        />
      );
    }

    const pinned = pinnedSlot === slot;
    const clearSlot = (current: number | null) => (current === slot ? null : current);

    return (
      <DebateClaimTickerStack
        cards={cards}
        history={history}
        open={claimsOpenFor(slot)}
        pinned={pinned}
        onTogglePinned={() => setPinnedSlot(current => (current === slot ? null : slot))}
        onFocusChange={focused => setFocusedSlot(current => (focused ? slot : clearSlot(current)))}
        participantByClaimId={ticker.participantByClaimId}
        rowsByClaimId={ticker.rowsByClaimId}
        entitiesByClaimId={ticker.entitiesByClaimId}
        onAnswered={ticker.onAnswered}
      />
    );
  };

  // Clicking the video briefly flashes the action it just took — feedback only, not a control.
  const [flash, setFlash] = React.useState<{ icon: 'play' | 'pause'; visible: boolean }>({
    icon: 'play',
    visible: false,
  });
  const flashTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
    },
    []
  );
  const toggleFromVideo = (event?: React.MouseEvent) => {
    // The editor's own controls play and pause it.
    if (editorMode) return;
    if (tapHeld) {
      playFromTap();
      return;
    }
    if (held) {
      startFullPlayback();
      return;
    }
    // In the full-screen viewer a tap on the video brings up its transport, which pauses, as the
    // prototype's tap does; the keyboard (a click with no pointer detail) still toggles here.
    if (viewerChrome && event && event.detail > 0) return;
    setFlash({ icon: playing ? 'pause' : 'play', visible: true });
    if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
    flashTimeoutRef.current = setTimeout(() => setFlash(current => ({ ...current, visible: false })), 600);
    togglePlayback();
  };

  // The Agree speaker on top, as the debates app draws a debate (GEO-3833). The tiles keep their DOM
  // order — moving a playing <video> in the document can pause it — and swap with flex `order`
  // instead. Everything that belongs to a *position* rather than a speaker goes with the position:
  // the play, mute and Start over controls ride the top tile, the scrubber and the taller scrim the
  // bottom one, and only the top identity row yields to the round card that crosses it.
  const topSlot = compositeTopSlot(debate.participants);
  const tilePositionProps = (slot: 1 | 2) =>
    slot === topSlot
      ? { className: topSlot === 2 ? 'order-1' : undefined, viewerHalf: viewerChrome ? ('top' as const) : undefined }
      : {
          className: topSlot === 2 ? 'order-2' : undefined,
          viewerHalf: viewerChrome ? ('bottom' as const) : undefined,
          // This is the half the scrubber sits in, so its claim corner is the one that has to lift
          // clear of the bar. The viewer draws no scrubber: its timeline is in its header.
          clearScrubber: viewerChrome ? undefined : scrubberShown ? ('always' as const) : ('on-hover' as const),
          // Taller than the top tile's, per the frame.
          scrimClassName: 'h-[4.625rem]',
        };
  const toggleMute = () => {
    measurement.control(mutedByUser ? 'unmute' : 'mute');
    // On a refused card, Unmute starts it with sound.
    if (mutedByUser && autoplayBlocked && !playing) {
      togglePlayback('explicit');
      return;
    }
    if (mutedByUser && playing) unmuteInGesture('explicit');
    else setMutedByUser(current => !current);
  };
  // Not on a held card: there is nothing to pause, and an unmute there would have no element to make
  // audible inside the tap.
  const soundControlShown = ready && !playbackEnded && !held && !editorMode;
  // The viewer's corner (the prototype's `.stage.expanded .tools`): sound alone, 36px, top right.
  // A pointer pauses with a tap on the video; a keyboard has no such target, so Pause is there too,
  // out of sight until it has focus.
  const viewerSound =
    viewerChrome && ready && !held && !editorMode ? (
      <div className="flex items-center gap-2">
        {!refusedPrompt && !playbackEnded ? (
          <button
            type="button"
            aria-label={playing ? 'Pause debate' : 'Play debate'}
            onClick={event => {
              event.stopPropagation();
              togglePlayback();
            }}
            className="sr-only place-items-center rounded-full bg-[#101010]/[0.38] text-white focus-visible:not-sr-only focus-visible:grid focus-visible:size-9 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            {playing ? <Pause /> : <Play />}
          </button>
        ) : null}
        <button
          type="button"
          aria-label={mutedByUser ? 'Unmute' : 'Mute'}
          onClick={event => {
            event.stopPropagation();
            toggleMute();
          }}
          className="grid size-9 place-items-center rounded-full bg-[#101010]/[0.38] text-white backdrop-blur-[8px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          {mutedByUser ? <SpeakerMuted size={20} /> : <Speaker size={20} />}
        </button>
      </div>
    ) : null;
  const topControls =
    soundControlShown && !viewerChrome ? (
      <div className="flex flex-wrap items-center gap-2">
        {/* The explore card's sound control is one of its round tools instead (`exploreTools`). */}
        {!exploreLook && (
          <>
            {/* Desktop: a persistent play/pause beside the mute control. Mobile keeps the
                  centred paused glyph and tap-to-toggle instead. */}
            {!refusedPrompt && (
              <ControlCircle
                ariaLabel={playing ? 'Pause debate' : 'Play debate'}
                onClick={() => togglePlayback()}
                className="md:hidden"
              >
                {playing ? <Pause /> : <Play />}
              </ControlCircle>
            )}
            {/* Feed debates autoplay muted, so the unmute control stays visible during
                  playback — otherwise there's no way to hear audio. Once unmuted it recedes
                  to hover-only on desktop; touch has no hover, so on mobile it stays visible
                  or there'd be no way to find it again.

                  `no-hover:` as well as `md:`, because the two ask different questions. A tablet
                  held in landscape is wider than the `md` breakpoint and still has no hover, so
                  width alone left the control faded out but tappable there — a tap aimed at
                  play/pause muted the debate instead, with nothing able to bring the control back. */}
            <ControlCircle
              ariaLabel={mutedByUser ? 'Unmute' : 'Mute'}
              onClick={toggleMute}
              className={
                mutedByUser
                  ? undefined
                  : cx(
                      'opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 md:opacity-100 no-hover:opacity-100',
                      stamped && 'duration-150 ease-out motion-reduce:transition-none'
                    )
              }
            >
              {mutedByUser ? <SpeakerMuted /> : <Speaker />}
            </ControlCircle>
          </>
        )}
        {startOverOffered && !refusedPrompt && (
          <button
            type="button"
            onClick={event => {
              event.stopPropagation();
              restartWhenActive('start_over');
            }}
            className={cx(
              'flex h-10.5 items-center gap-1 rounded-full bg-white text-smallButton text-text shadow-light',
              reducedOverlays
                ? 'w-10.5 justify-center [&>svg]:scale-[1.3]'
                : 'px-3 @max-md:w-10.5 @max-md:justify-center @max-md:px-0 @max-md:[&>svg]:scale-[1.3]'
            )}
          >
            <RetrySmall />
            <span className={reducedOverlays ? 'sr-only' : '@max-md:sr-only'}>Start over</span>
          </button>
        )}
        {/* Not a button, so a tap on it is a page tap and gives sound; Unmute is the control
                  a screen reader gets. */}
        {/* The explore card has no sound hint: its sound tool is always in reach (the prototype's). */}
        {soundHint && !exploreLook && (
          <span
            aria-hidden
            data-debate-sound-hint
            className={cx(
              'flex h-8 items-center rounded-full bg-white px-3 text-[0.8125rem] leading-none text-text shadow-light',
              startOverOffered && !refusedPrompt && '@max-md:hidden'
            )}
          >
            Tap for sound
          </span>
        )}
      </div>
    ) : null;
  // Not on the explore card: the prototype's feed card has no timeline (its moment bars are full
  // screen's); its transport steps 10 seconds instead (GEO-3967).
  const scrubberControl =
    ready && !held && !refusedPrompt && !editorMode && !exploreLook && !viewerChrome ? (
      // Always available so the viewer can seek. During playback it recedes to
      // hover-only and drops pointer-events so it can't swallow play/pause taps.
      // `pointer-events-none` does not stop keyboard focus reaching the range input, which
      // is what brings it back up for a viewer who never touches the pointer.
      <div
        onFocus={() => setTimelineFocused(true)}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTimelineFocused(false);
        }}
        className={cx(
          'transition-opacity',
          stamped && 'duration-150 ease-out motion-reduce:transition-none',
          scrubberShown
            ? 'opacity-100'
            : // `[&_button]:` as well as the wrapper itself, because the claim markers inside
              // set `pointer-events-auto` on themselves — they have to, so a drag can pass
              // between them to the range input underneath. An explicit value beats an
              // inherited one, so `pointer-events-none` here never reached them and a fully
              // transparent marker stayed clickable: a click meant to pause the video seeked
              // it instead. The descendant selector outranks the marker's own class.
              //
              // Focusability is deliberately untouched. Tabbing to a marker sets
              // `timelineFocused`, which is what brings the scrubber back into view, so the
              // keyboard route in depends on them staying in the tab order while hidden.
              'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 [&_button]:pointer-events-none group-hover:[&_button]:pointer-events-auto'
        )}
      >
        <FeedScrubber
          currentTime={playheadSeconds}
          timeline={scrubberTimeline}
          markers={reducedOverlays ? [] : ticker.markers}
          onSeek={seekBoth}
          onScrubStart={beginScrub}
          onScrubEnd={endScrub}
        />
      </div>
    ) : null;
  // The explore card's corner on the right is its round tools, so the Moments / Full debate button
  // goes top left, beside whatever controls are left there (decision B4, GEO-3963).
  const topLeftControls =
    exploreLook && topRight ? (
      <div className="flex flex-wrap items-center gap-2">
        {topRight}
        {topControls}
      </div>
    ) : (
      topControls
    );

  return (
    <ActionSurface
      className="contents"
      value={{
        component: 'debate_player',
        target_id: debate.id,
        target_type: 'debate',
        variant: reducedOverlays ? 'reduced_overlays' : 'full_overlays',
        debate_id: debate.id,
        playback_instance_id: measurement.playbackInstanceId,
        playback_position_ms: Math.round(playheadSeconds * 1000),
      }}
    >
      <div
        ref={measurement.elementRef}
        /*
         * The player's state, readable from outside React.
         *
         * Autoplay faults here are device-specific — iOS refuses in Low Power Mode
         * and headless engines do not — so the machine that reproduces them is
         * rarely one with a debugger attached. These four booleans are what
         * `PlaybackDiagnostics` reports, and what an inspector on a phone can read
         * without one. They are the difference between "the browser refused" and
         * "the app never noticed", which look identical on screen.
         */
        data-announcement={stamped && announcementShown ? 'true' : undefined}
        data-debate-ready={ready ? 'true' : 'false'}
        data-debate-active={active ? 'true' : 'false'}
        data-debate-playing={playing ? 'true' : 'false'}
        data-debate-autoplay-blocked={autoplayBlocked ? 'true' : 'false'}
        data-debate-pair-held={pairHeld ? 'true' : 'false'}
        data-debate-full-playback-held={held ? 'true' : 'false'}
        // No gap and one radius on the outside: the two tiles are a single surface in the Figma
        // frame, which is what lets the subtitle and the round card straddle the seam rather than
        // sit inside one tile.
        // 12px in the compact gallery (a profile's or claim's Activity), 16px in the feeds, and none
        // where a card frames the player and clips it to its own corners.
        //
        // `@container` so the round card sizes against the player rather than the viewport: this
        // same component is a feed card, an explore card and a fullscreen player, and a breakpoint
        // would get two of the three wrong.
        className={cx(
          // `group/stage` as well: the explore tools show on hovering the player, not the card.
          'group group/stage @container relative flex flex-col overflow-hidden focus-ring-on-dark',
          exploreLook && 'size-full',
          framed ? null : reducedOverlays ? 'rounded-lg' : 'rounded-xl',
          stamped && endCardShown && '[&_[data-debate-end-card]>section]:animate-[fadeIn_250ms_ease-out_both]'
        )}
      >
        <DebaterVideo
          inert={endCardShown}
          toggleHidden={refusedPrompt || editorMode}
          participant={slot1Participant}
          byline={bylineFor(slot1Participant)}
          src={slot1Src}
          poster={slot1Poster}
          posterFallback={speakerStillContentUrl(debate.id, 1)}
          // The explore card shows its stills wherever it is not playing, as the prototype's cards do.
          posterEager={active || preload || exploreLook}
          videoRef={slot1VideoRef}
          cutCanvasRef={cutsCovered ? slot1CanvasRef : undefined}
          // The next card's raw WebM has to be buffered to arrive playable on every engine. A feed
          // rendition is a fast-start MP4 that plays from its header, so it waits to be reached.
          // A Stream slot loads its opening segments, which is what lets it start on arrival.
          buffer={active || (buffer && !renditions.slot1)}
          stream={streams?.slot1 ?? false}
          streamStartSeconds={() => recordingStartSeconds(1)}
          onStreamFailed={() => void refreshSlotUrl(1, { abandonStream: true })}
          previewClip={previewNear ? clips.slot1 : null}
          onPreviewRefused={onPreviewRefused}
          previewActive={active}
          previewVideoRef={slot1PreviewRef}
          onPreviewError={preview.available ? () => preview.refresh(1) : undefined}
          held={held}
          // A card waiting for a tap shows its stills over its paused elements, whatever frame they hold.
          concealed={!pair.mayShow || tapHeld}
          audible={playing && turnState?.slot === 1 && !betweenTurns}
          countdown={playing && !viewerChrome && !announcementShown && displayedTurn?.slot === 1 ? displayedTurn : null}
          roundBadge={displayedTurn?.slot === 1 ? displayedRoundBadge : null}
          // Fixed formats retain the top row's crossfade. Open rounds hides both identity rows
          // and claim corners together, including lists that reach into the announcement's space.
          cardYield={stamped || topSlot !== 1 ? 0 : (roundCard?.opacity ?? 0)}
          hideForAnnouncement={announcementShown}
          stamped={stamped}
          mutedByUser={mutedByUser}
          isResuming={isResuming}
          onPlaybackTick={onPlaybackTick}
          onPauseTick={onPauseTick}
          onEmptied={onMediaEmptied}
          onRecovered={() => resyncSlot(1)}
          onExhausted={() => void refreshSlotUrl(1)}
          onToggle={toggleFromVideo}
          claims={claimsFor(1)}
          claimsOpen={claimsOpenFor(1)}
          onClaimsHoverChange={onTileHover(1)}
          topLeft={topSlot === 1 ? topLeftControls : undefined}
          topRight={topSlot === 1 && !exploreLook ? (viewerChrome ? viewerSound : topRight) : undefined}
          scrubber={topSlot === 1 ? undefined : scrubberControl}
          exploreLook={exploreLook}
          {...tilePositionProps(1)}
        />
        <DebaterVideo
          inert={endCardShown}
          toggleHidden={refusedPrompt || editorMode}
          participant={slot2Participant}
          byline={bylineFor(slot2Participant)}
          src={slot2Src}
          poster={slot2Poster}
          posterFallback={speakerStillContentUrl(debate.id, 2)}
          // The explore card shows its stills wherever it is not playing, as the prototype's cards do.
          posterEager={active || preload || exploreLook}
          videoRef={slot2VideoRef}
          cutCanvasRef={cutsCovered ? slot2CanvasRef : undefined}
          buffer={active || (buffer && !renditions.slot2)}
          stream={streams?.slot2 ?? false}
          streamStartSeconds={() => recordingStartSeconds(2)}
          onStreamFailed={() => void refreshSlotUrl(2, { abandonStream: true })}
          previewClip={previewNear ? clips.slot2 : null}
          onPreviewRefused={onPreviewRefused}
          previewActive={active}
          previewVideoRef={slot2PreviewRef}
          onPreviewError={preview.available ? () => preview.refresh(2) : undefined}
          held={held}
          concealed={!pair.mayShow || tapHeld}
          audible={playing && turnState?.slot === 2 && !betweenTurns}
          countdown={playing && !viewerChrome && !announcementShown && displayedTurn?.slot === 2 ? displayedTurn : null}
          roundBadge={displayedTurn?.slot === 2 ? displayedRoundBadge : null}
          hideForAnnouncement={announcementShown}
          cardYield={stamped || topSlot !== 2 ? 0 : (roundCard?.opacity ?? 0)}
          mutedByUser={mutedByUser}
          isResuming={isResuming}
          onPlaybackTick={onPlaybackTick}
          onPauseTick={onPauseTick}
          onEmptied={onMediaEmptied}
          onRecovered={() => resyncSlot(2)}
          onExhausted={() => void refreshSlotUrl(2)}
          onToggle={toggleFromVideo}
          claims={claimsFor(2)}
          claimsOpen={claimsOpenFor(2)}
          stamped={stamped}
          onClaimsHoverChange={onTileHover(2)}
          {...tilePositionProps(2)}
          topLeft={topSlot === 2 ? topLeftControls : undefined}
          topRight={topSlot === 2 && !exploreLook ? (viewerChrome ? viewerSound : topRight) : undefined}
          scrubber={topSlot === 1 ? scrubberControl : undefined}
          exploreLook={exploreLook}
        />

        {/* Straddling the seam between the tiles, which is the one strip of the player that is never
          a face — and the one place it cannot land on top of the claim stack.

          `text-box` trims the line box to the cap-height band, which is what makes the *glyphs*
          centre on the seam rather than the box that contains them. Calibre's metrics are
          asymmetric, so a plainly-centred pill puts the type about 2px low — visible on a rule the
          eye is already using the seam as. Figma's own frame specifies the same trim. Browsers
          without it fall back to the box being centred, which is where this started.

          `w-max` is what makes the cap above it mean anything. An absolutely positioned box with
          `left: 50%` and an automatic width is shrink-to-fit against the space *from that point to
          the container's edge* — half the tile — so the caption wrapped at 178px however high the
          max-width was set, and raising the cap to 90% changed nothing at all. Sizing to
          max-content and letting the cap do the clamping is the fix: measured on a 355px phone
          tile, the same caption goes from 178px over three lines to 239px over two.

          90% of the width on a phone, 70% above it. A subtitle is one whole transcript segment and
          those are short: across 7,359 of them the median is 27 characters, the 99th is 33, and the
          longest in the corpus is 41. At the explore card's 484px tile 70% leaves 327px of line and
          the longest segment measures 284, so on a desktop they already never wrap and widening
          would only loosen the pill around the same one line. A ~355px phone tile leaves 236px,
          which is where a segment starts folding onto a second line and taking the caption off the
          seam.

          Stood down while the round card has the seam — the two are given the same 20 pixels and
          would otherwise be printed over each other, and a card the size of this one wins that.
          It costs at most 1.8s of caption at the top of a round, and usually none: the cost is
          real only where the render retained speech from before the incoming debater's clock
          started (GEO-2754), which is the one case where they are already talking as it lands. */}
        {subtitle &&
          // The viewer draws no round card (see below), so its captions do not stand down for one.
          (stamped ? !announcementShown : (!roundCard || viewerChrome) && !breakCue && !endCardShown) &&
          (!betweenTurns || (stamped && Boolean(breakCue))) &&
          !refusedPrompt &&
          (!reducedOverlays || (active && playing && mutedByUser)) && (
            <span
              data-debate-subtitle=""
              style={stamped ? { opacity: PLAYER_FURNITURE_OPACITY } : undefined}
              className={cx(
                'pointer-events-none absolute top-1/2 left-1/2 z-20 w-max max-w-[70%] -translate-x-1/2 -translate-y-1/2 rounded-sm bg-black/78 px-1.5 py-1.5 text-center text-[1rem] leading-tight text-white',
                !stamped && '[text-box:trim-both_cap_alphabetic] md:max-w-[90%]',
                exploreLook && EXPLORE_UNDER_TRANSPORT_CLASS,
                exploreLook && EXPLORE_CAPTION_UNDER_SEAM_CLASS
              )}
            >
              {subtitle}
            </span>
          )}

        {/* Not in the full-screen viewer: the prototype draws no round title over its panes. */}
        {viewerChrome ? null : stamped ? (
          <DebateRoundBanner
            cue={roundCard}
            sharedClock
            playing={playing}
            clock={{ positionMs: livePositionMs, originMs: playheadMs - (roundCard?.ageMs ?? 0) }}
          />
        ) : (
          <DebateRoundCard cue={roundCard} />
        )}
        {!endCardShown && (
          <>
            <DebateBreakOverlay
              cue={breakCue}
              sharedClock
              clock={{ positionMs: livePositionMs, originMs: playheadMs - (breakCue?.elapsedMs ?? 0) }}
              roundTurns={roundTurns}
              playing={playing}
            />
            <DebateEarlyEndLabels
              cue={earlyEndCue}
              names={breakNames}
              topSlot={topSlot}
              playing={playing}
              clock={{
                positionMs: livePositionMs,
                originMs: Math.round(playheadMs - (earlyEndCue?.ageMs ?? 0)),
                resetKey: animationSeekKey,
              }}
            />
          </>
        )}

        {/* The replay and resume states are mutually exclusive, so they share one centered control.
          Replay is shown at every width; the ordinary paused control stays mobile-only because
          desktop retains its persistent corner play/pause control while playback is in progress. */}
        {/* The explore card's transport sits in the same middle and has its own play, so its paused
            glyph stands down there: one play control on the card (Preston's round 8). */}
        {((showReplay && !endCardShown && !editorMode && !viewerChrome) || (showPausedGlyph && !exploreLook)) && (
          <button
            type="button"
            aria-label={showReplay ? 'Replay debate' : 'Resume debate'}
            data-explore-centered-play=""
            onClick={showReplay ? () => playFromStart() : () => togglePlayback()}
            className={cx(
              CENTERED_PLAYBACK_CONTROL_CLASS,
              'z-30',
              showReplay && !viewerChrome ? 'grid [&>svg]:scale-[2]' : viewerChrome ? 'grid' : 'hidden md:grid'
            )}
          >
            {showReplay ? <RetrySmall /> : <Play />}
          </button>
        )}

        {refusedPrompt && (
          <>
            {/* Under the names and the corner controls (`z-10`), over the video and its scrim. */}
            <div
              aria-hidden
              data-debate-refused-dim
              className="pointer-events-none absolute inset-0 z-[5] bg-black/50"
            />
            <button
              type="button"
              data-debate-watch-prompt
              aria-label={lengthLabel ? `Watch the debate · ${lengthLabel}` : 'Watch the debate'}
              onClick={() => togglePlayback()}
              className="absolute top-1/2 left-1/2 z-30 flex h-14 -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full bg-white pr-6 pl-4 text-[1.0625rem] leading-none font-medium whitespace-nowrap text-text shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <Play />
              <span>
                Watch the debate
                {lengthLabel && <span className="text-grey-04"> · {lengthLabel}</span>}
              </span>
            </button>
          </>
        )}

        {/* A held card's one control, at every width: nothing plays until it is pressed.

            On the explore card it is the prototype's poster Play (`#stream .poster-play`): a 50px
            dark circle that is invisible until the picture is hovered or the button has keyboard
            focus. On touch it never shows; a tap anywhere on the stills plays, as it does here. */}
        {held &&
          (exploreLook ? (
            <button
              type="button"
              aria-label="Play debate"
              data-explore-poster-play=""
              onClick={tapHeld ? playFromTap : startFullPlayback}
              className="group/poster absolute top-1/2 left-1/2 z-30 grid size-[50px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-white focus-visible:outline-none"
            >
              <span
                className={cx(
                  'grid size-[50px] scale-[.94] place-items-center rounded-full bg-[#15151589] opacity-0',
                  'transition-[opacity,transform] duration-[160ms] motion-reduce:transition-none',
                  'group-hover/stage:scale-100 group-hover/stage:opacity-100',
                  'group-focus-visible/poster:scale-100 group-focus-visible/poster:opacity-100'
                )}
              >
                <Play />
              </span>
            </button>
          ) : (
            <button
              type="button"
              aria-label="Play debate"
              onClick={tapHeld ? playFromTap : startFullPlayback}
              className={cx(CENTERED_PLAYBACK_CONTROL_CLASS, 'z-30 grid')}
            >
              <Play />
            </button>
          ))}

        {exploreTools && (
          <ExploreToolsCluster>
            {/* Before the debate starts only full screen, as the prototype has it. Sound holds its slot
                hidden meanwhile, so full screen does not move when it joins. */}
            <ExploreReservedTool shown={soundControlShown}>
              <ExploreRoundTool aria-label={mutedByUser ? 'Unmute' : 'Mute'} onClick={toggleMute}>
                <ExploreSoundGlyph muted={mutedByUser} />
              </ExploreRoundTool>
            </ExploreReservedTool>
            {exploreTools.fullScreen}
          </ExploreToolsCluster>
        )}

        {/* The prototype's transport, once the debate is started: up while paused, and on hover. */}
        {exploreLook && soundControlShown && !refusedPrompt && (
          <ExploreTransport
            paused={!playing}
            onRewind={() => seekBoth(Math.max(0, playheadSeconds - 10))}
            onTogglePause={() => togglePlayback()}
            onForward={() =>
              seekBoth(
                timelineSeconds > 0 ? Math.min(timelineSeconds - 0.1, playheadSeconds + 10) : playheadSeconds + 10
              )
            }
          />
        )}

        {/* Desktop only — mobile already shows the centred paused glyph in this spot. Not on the
            explore card, whose transport is in this spot and flips its own play and pause. */}
        {!exploreLook && (
          <div
            aria-hidden
            data-playback-feedback
            className={cx(
              CENTERED_PLAYBACK_CONTROL_CLASS,
              'pointer-events-none z-30 grid transition-[opacity,scale] md:hidden',
              stamped ? 'duration-200 ease-out motion-reduce:scale-100 motion-reduce:transition-none' : 'duration-300',
              flash.visible ? 'scale-100 opacity-100' : stamped ? 'scale-[1.025] opacity-0' : 'scale-110 opacity-0'
            )}
          >
            {flash.icon === 'pause' ? <Pause /> : <Play />}
          </div>
        )}

        <ActionSurface
          className="contents"
          trackImpression={endCardShown}
          value={{ component: 'debate_end_card', target_id: debate.id, target_type: 'debate' }}
        >
          <MeasuredEndCard
            debate={debate}
            enabled={active && ready && !reducedOverlays}
            shown={endCardShown}
            onOpenClaims={onOpenClaims}
            onReplay={replayFromEndCard}
          />
        </ActionSurface>

        {error && (
          <Text as="p" variant="metadata" color="red-01" className="absolute inset-x-0 -bottom-6 text-center">
            {error}
          </Text>
        )}
      </div>
    </ActionSurface>
  );
}

function MeasuredEndCard({
  debate,
  enabled,
  shown,
  onOpenClaims,
  onReplay,
}: {
  debate: Debate;
  enabled: boolean;
  shown: boolean;
  onOpenClaims?: () => void;
  onReplay: () => void;
}) {
  const card = useDebateEndCard(debate, enabled, shown);
  return shown ? <DebateEndCard card={card} onOpenClaims={onOpenClaims} onReplay={onReplay} /> : null;
}

function DebaterVideo({
  participant,
  byline,
  src,
  poster = null,
  posterFallback = null,
  posterEager = false,
  videoRef,
  cutCanvasRef,
  buffer = false,
  previewClip = null,
  onPreviewRefused,
  previewActive = true,
  previewVideoRef,
  onPreviewError,
  stream = false,
  streamStartSeconds,
  onStreamFailed,
  held = false,
  concealed = false,
  audible,
  countdown,
  roundBadge,
  cardYield = 0,
  mutedByUser,
  isResuming,
  onPlaybackTick,
  onPauseTick = onPlaybackTick,
  onEmptied,
  onRecovered,
  onExhausted,
  onToggle,
  claims,
  claimsOpen = false,
  onClaimsHoverChange,
  clearScrubber = 'never',
  topLeft,
  topRight,
  scrubber,
  scrimClassName = 'h-14',
  inert = false,
  toggleHidden = false,
  stamped = false,
  hideForAnnouncement = false,
  viewerHalf,
  className,
  exploreLook = false,
}: {
  participant: DebateParticipant | null;
  byline: string | null;
  src: string | null;
  /**
   * A still of this debater, painted under the video so the tile has a picture before the recording
   * has a frame (GEO-3280). Behind rather than the `poster` attribute: the tile is held invisible
   * while its partner cannot show a frame, and an attribute poster would hide with it.
   */
  poster?: string | null;
  /** The durable route for the still, for when `poster` is a presigned URL that has lapsed. */
  posterFallback?: string | null;
  /** Fetch the still now rather than when it nears the viewport: the active card and the preloading one. */
  posterEager?: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  cutCanvasRef?: React.RefObject<HTMLCanvasElement | null>;
  /** Ask the browser to buffer this recording rather than stop at its header. See the player's `buffer`. */
  buffer?: boolean;
  /** A short muted clip to loop while there is no `src`, over the still. See the player's `previewClips`. */
  previewClip?: string | null;
  /** The browser refused to play `previewClip`. */
  onPreviewRefused?: () => void;
  /** Whether this card is the visible one: its clip plays and fetches whole. Others wait at metadata. */
  previewActive?: boolean;
  /** The clip element, for the player to keep the pair's two clips in step. */
  previewVideoRef?: React.RefObject<HTMLVideoElement | null>;
  /** The clip element failed, so its URL may have lapsed. */
  onPreviewError?: () => void;
  /** `src` is a Cloudflare Stream HLS manifest; see `attachStreamSource`. */
  stream?: boolean;
  /** Where in the recording the Stream source loads first, read when it starts loading. */
  streamStartSeconds?: () => number | null;
  /** hls.js gave up on the Stream source: play this slot without Stream instead. */
  onStreamFailed?: () => void;
  /** The player is holding the full recording: no `src` is coming until the viewer asks, so say nothing is loading. */
  held?: boolean;
  /**
   * Keep the element invisible while its partner cannot show a frame yet (GEO-2965).
   *
   * Invisible rather than unmounted: the element has to exist to load, and loading is what the
   * hold is waiting on.
   */
  concealed?: boolean;
  audible: boolean;
  countdown: TurnState;
  /** The round, beside this tile's timer for as long as this tile's turn runs. */
  roundBadge?: RoundCue | null;
  /**
   * Out of reach entirely: covered by the end card, so nothing on it — the play/pause surface, the
   * scrubber, the name's profile link — should take keyboard focus or be read out underneath it.
   */
  inert?: boolean;
  /** Keep the tile's play/pause surface tappable but out of the tab order and hidden from AT. */
  toggleHidden?: boolean;
  /** Use the Open rounds playback treatment. */
  stamped?: boolean;
  /** Hide identity and claims in the same frame as the other announcement furniture. */
  hideForAnnouncement?: boolean;
  /**
   * The full-screen viewer's tile (GEO-3973): which half of its stage this is, for the viewer to lift
   * the speaking half's name above its vote overlay. The name is drawn alone there, without the side
   * or the byline, as the prototype's `.identity` is.
   */
  viewerHalf?: 'top' | 'bottom';
  /** On the tile's root: its flex `order`, which puts the Agree speaker on top (GEO-3833). */
  className?: string;
  /**
   * How much of this tile's bottom band the round card or the break's banner has taken, 0–1.
   *
   * The card's own opacity, handed straight back, so the name crossfades against it rather than
   * running a timer of its own; the banner's is all or nothing, and the transition fades it. See
   * where it is applied below.
   */
  cardYield?: number;
  mutedByUser: boolean;
  isResuming: boolean;
  onPlaybackTick: () => void;
  /** What a `pause` event runs; the player holds it while it re-plays both inside a gesture. */
  onPauseTick?: () => void;
  /** This tile's element lost its media: a source dropped or reloaded. */
  onEmptied?: () => void;
  /** This tile's recording was rebuilt after its pipeline died — put it back in step with its
   * partner. See {@link MAX_MEDIA_RECOVERY_ATTEMPTS}. */
  onRecovered?: () => void;
  /** Every rebuild of this recording failed — re-sign it, in case the URL is what is broken. */
  onExhausted?: () => void;
  onToggle: (event?: React.MouseEvent) => void;
  /** This debater's claim corner, if they have anything to show right now. */
  claims?: React.ReactNode;
  /** Whether the corner is showing the scrollable backlog rather than the live card. */
  claimsOpen?: boolean;
  /** The pointer entering or leaving this tile, which opens their backlog. */
  onClaimsHoverChange?: (event: React.PointerEvent, hovered: boolean) => void;
  /** Whether the claim corner has to sit above the scrubber, which only one tile hosts. */
  /** Whether what sits in the bottom band — the claim corner and the debater's name — lifts clear
   * of the scrubber, and whether it does so always or only while the player is hovered. */
  clearScrubber?: 'never' | 'on-hover' | 'always';
  topLeft?: React.ReactNode;
  /** The card's mode button, top right; the turn timer and round label sit under it. */
  topRight?: React.ReactNode;
  scrubber?: React.ReactNode;
  scrimClassName?: string;
  /**
   * The explore card's tile (GEO-3967): half of the host's box instead of its own 480/289, and the
   * prototype's identity (a 36px face, the name at 15/500, 21px in from the left and 15px up; 14
   * and 11 on phones).
   */
  exploreLook?: boolean;
}) {
  const name = participant ? speakerLabel(participant) : 'Debater';

  const muted = !audible || mutedByUser;

  /*
   * `preload` only ever goes up for the life of an element.
   *
   * `rebuild` below raises the DOM property to `auto` directly, and React writes a prop only when
   * its *own* previous value changes — so a prop that could fall back to `metadata` when this card
   * stops being the active or next one would write straight over that raise, on the one element
   * that was shown to need it. Latching makes every transition React can make metadata -> auto,
   * which never undoes anything. The latch drops when the element does (no `src`), so a
   * different debate's element starts from the default again.
   */
  const [buffered, setBuffered] = React.useState(false);
  if (src && buffer && !buffered) setBuffered(true);
  if (!src && buffered) setBuffered(false);

  /**
   * Re-assert the rendered mute after a resume (GEO-2947).
   *
   * `playBothWithMutedFallback` mutes both elements to retry a blocked play and cannot put them
   * back: it does not know what this component renders `muted` from, and anything it captured is
   * a confirm window out of date by the time it could write it. React will not repair that either
   * — it writes a DOM property only when its *own* previous value differs, and a mute it never
   * made is invisible to it — so the element would play audibly under a UI showing muted.
   *
   * Not while a resume is confirming: the retry depends on the mute it just made, and writing over
   * it mid-attempt would block the play this is trying to let happen. `isResuming` falling is
   * itself what runs this effect again, so the repair lands the moment the attempt is over.
   *
   * This is why `playFromStart` no longer writes `muted` either. The value it has (`mutedByUser`)
   * is not the value rendered here, so repairing from the hook moved the divergence rather than
   * closing it. `muted` has one owner: this render.
   */
  React.useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video || isResuming) return;
    video.muted = muted;
  }, [isResuming, muted, src, videoRef]);

  /**
   * Pausing is not enough to return a media decoder or its buffered data on mobile browsers.
   * Detach the source and force the element back to its empty resource state whenever this tile
   * is evicted. The setup repairs the source too because React Strict Mode deliberately exercises
   * an effect cleanup/setup cycle without removing the DOM node in development (GEO-2963).
   */
  const streamRef = React.useRef<AttachedStream | null>(null);
  const onStreamFailedRef = React.useRef(onStreamFailed);
  const streamStartSecondsRef = React.useRef(streamStartSeconds);
  React.useEffect(() => {
    onStreamFailedRef.current = onStreamFailed;
    streamStartSecondsRef.current = streamStartSeconds;
  }, [onStreamFailed, streamStartSeconds]);
  // Asked once per element: Safari and iOS play the manifest as `src`, everything else through hls.js.
  const nativeHls = React.useMemo(() => canPlayNativeHls(), []);
  // Where sound is granted element by element (iOS), the elements come from a pool that taps unlock,
  // so the debate the viewer scrolls to can play with sound (GEO-3594).
  const pooledVideo = React.useMemo(() => gestureUnlocksEachMediaElement(), []);
  const hlsManaged = stream && !nativeHls;
  React.useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    if (stream) {
      // Never started here: `buffered` below starts it, which is the HLS spelling of the
      // `preload` choice the plain element gets.
      let failed = false;
      const attached = attachStreamSource(video, src, {
        autoStartLoad: false,
        nativeHls,
        startPosition: () => streamStartSecondsRef.current?.() ?? null,
        onFatalError: () => {
          if (failed) return;
          failed = true;
          onStreamFailedRef.current?.();
        },
      });
      streamRef.current = attached;
      return () => {
        attached.destroy();
        streamRef.current = null;
        releaseVideo(video);
      };
    }

    if (video.getAttribute('src') !== src) video.setAttribute('src', src);

    return () => releaseVideo(video);
  }, [nativeHls, src, stream, videoRef]);
  React.useEffect(() => {
    if (buffered) streamRef.current?.startLoad();
  }, [buffered, src, stream]);

  /**
   * Rebuild this recording when the browser gives up on it (GEO-2985).
   *
   * A `<video>` that reports an error is finished: nothing retries it, it paints nothing, and the
   * debate goes on playing in the other tile with this debater simply absent. The pair's own
   * machinery cannot help — every correction in `useDebatePlayback` is about *where* the two
   * elements are, and this one is nowhere.
   *
   * The repair is to detach and re-fetch the source with `preload` raised to `auto`. The recording
   * is fine and the URL is fine; what was wrong was how the element was asking for it, and the
   * same URL loads to `HAVE_ENOUGH_DATA` on the first rebuild once it asks differently — the
   * measurement is on the raise itself, in `rebuild` below. `onRecovered` then brings the tile
   * back to wherever its partner has got to.
   *
   * Bounded and spaced, because the one thing worse than a blank tile is a tile refetching a
   * multi-megabyte recording in a loop.
   *
   * What the budget covers is a pipeline that died on a URL that still works, which is what was
   * diagnosed and what a rebuild answers. It cannot answer a URL that has itself stopped working
   * — `error.code === 2` is `MEDIA_ERR_NETWORK` and covers both — because every attempt re-fetches
   * the same bytes from the same signature. So exhausting it escalates once to `onExhausted`,
   * which re-signs this recording; the new `src` resets everything here and the budget is spent
   * again on a source that is genuinely new.
   *
   * Past that the tile says so rather than going quiet. Before this existed the state was
   * undetectable, so silence was the only option; it is detected now, and a blank half of a
   * playing debate with no account of itself is the report that opened this ticket.
   */
  const recoveryAttemptsRef = React.useRef(0);
  const recoveryTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [exhausted, setExhausted] = React.useState(false);
  /**
   * Whether this source has already been escalated.
   *
   * A ref beside the state because `load()` on a dead source fires `error` again, and more than
   * once inside a tick — so the render's copy of `exhausted` is stale exactly when it is being
   * read. The hook's own ceiling would absorb the repeats, but a tile that keeps asking is a tile
   * relying on somebody else's bound.
   */
  const escalatedRef = React.useRef(false);

  const cancelRecovery = React.useCallback(() => {
    if (recoveryTimerRef.current === null) return;
    clearTimeout(recoveryTimerRef.current);
    recoveryTimerRef.current = null;
  }, []);

  // A new recording is a new budget — including the one `onExhausted` has just re-signed — and any
  // repair still pending belongs to the old one.
  //
  // Nothing puts `preload` back, deliberately. It looks like it wants a reset — `rebuild` writes
  // that DOM property directly, which React cannot see and never reconciles — but there is no
  // case that needs one. A genuinely different recording rarely reaches a live element: the hook
  // blanks both URLs before fetching the new pair (`setUrls({slot1: null, slot2: null})`), which
  // unmounts the `<video>` and takes the raised `preload` with it, and the replacement is built from
  // the JSX default. (Since GEO-2965 cached the URL lookup, a re-rank onto a debate whose URLs are
  // already cached can resolve inside the same batch as the blanking and hand the live element the
  // new pair directly. It then keeps `auto`, which costs a buffer and breaks nothing; the source
  // swap itself is handled by the release effect above.) The other `src` change a live element sees is `onExhausted` re-signing *this*
  // recording — the one that has just failed every rebuild it was allowed under `metadata` (see `rebuild`).
  // Putting it back there would hand the fresh URL the same mode that killed the old one, and buy another
  // wasted attempt and another blank half-second before the next rebuild raised it again.
  React.useEffect(() => {
    recoveryAttemptsRef.current = 0;
    escalatedRef.current = false;
    setExhausted(false);
    return cancelRecovery;
  }, [cancelRecovery, src]);

  const rebuild = React.useCallback(
    (attempt: number) => {
      recoveryTimerRef.current = setTimeout(() => {
        recoveryTimerRef.current = null;
        const current = videoRef.current;
        // The tile may have been handed a different recording, or unmounted, while we waited.
        if (!current || !src || current.getAttribute('src') !== src) return;
        /*
         * Raised before the re-attach, because this is what the rebuild is actually for.
         *
         * `preload="metadata"` is what kills these recordings: MediaRecorder WebM ships without a
         * duration and without cues, so the demuxer has to seek to work out how long the file is,
         * and in metadata mode the browser has already stopped fetching by the time it asks —
         * `PIPELINE_ERROR_READ: FFmpegDemuxer: demuxer seek failed`, on a URL that is perfectly
         * good. A rebuild that leaves it alone therefore reproduces the failure exactly, every
         * time: measured against the 89MB slot-1 recording of debate `01a0ca25`, three rebuilds
         * failed three times and the re-signed URL failed too, which is the tile that sat there
         * saying so. At `auto` the same element loads to `HAVE_ENOUGH_DATA` on the first attempt.
         *
         * Here rather than inside `reattachVideoSource`, because this is a fact about these
         * recordings, not about re-attaching a video source — and here rather than anywhere later,
         * because the raise has to reach the element before the new fetch gets far. Chrome allows
         * more room than that implies (raising it after both `load()` calls still recovers, and so
         * does a task's delay), but only so much: at 500ms the same recording comes straight back
         * with `error.code === 2`, exactly as if nothing had been raised. This is the position
         * that does not depend on knowing where the edge is.
         */
        current.preload = 'auto';
        reattachVideoSource(current, src);
        onRecovered?.();
      }, MEDIA_RECOVERY_BACKOFF_MS * attempt);
    },
    [onRecovered, src, videoRef]
  );

  const onMediaError = () => {
    const video = videoRef.current;
    if (!video || !src) return;
    // hls.js owns this element's source and reports its own failures (`onStreamFailed`); the
    // rebuild below re-fetches a URL as `src`, which an HLS manifest is not, outside Safari.
    if (hlsManaged) return;
    // Already repairing. `load()` itself can fire `error` again, so this guard is what keeps a
    // failing source from spinning.
    if (recoveryTimerRef.current !== null) return;

    if (recoveryAttemptsRef.current >= MAX_MEDIA_RECOVERY_ATTEMPTS) {
      // Out of attempts on this URL. One escalation to a freshly signed one, then the tile is
      // honest about it.
      if (escalatedRef.current) return;
      escalatedRef.current = true;
      setExhausted(true);
      onExhausted?.();
      return;
    }

    rebuild(++recoveryAttemptsRef.current);
  };

  /** The viewer asking for what the automatic attempts could not get. */
  const retry = () => {
    if (recoveryTimerRef.current !== null) return;
    recoveryAttemptsRef.current = 0;
    escalatedRef.current = false;
    setExhausted(false);
    rebuild(1);
  };

  const openProfile = useOpenDebaterProfile(participant);
  const onIdentityClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    // The position sits inside the name row for layout, but it remains part of the video's
    // play/pause surface rather than becoming a second link to the participant's profile.
    if (event.target instanceof Element && event.target.closest('[data-debate-position-chip]')) {
      event.stopPropagation();
      onToggle();
      return;
    }
    openProfile(event);
  };

  /**
   * Whether the keyboard is on this tile's name, which overrides the round card's crossfade.
   *
   * The same answer the scrubber gives a few hundred lines up, and for the same reason: fading a
   * control out does not take it out of the tab order, so a viewer tabbing during the card would
   * otherwise land on an invisible button and open a profile they could not see themselves
   * choosing. Making it `inert` or `disabled` for the card's 1.8s closes that, but at a worse
   * price — it blurs anyone already standing there, dumping them on `document.body` and losing
   * their place in the middle of a video. Bringing it back into view instead keeps the control
   * visible exactly for the person who needs to see it.
   */
  const [nameFocused, setNameFocused] = React.useState(false);

  return (
    <div
      onPointerEnter={event => onClaimsHoverChange?.(event, true)}
      onPointerMove={event => onClaimsHoverChange?.(event, true)}
      onPointerLeave={event => onClaimsHoverChange?.(event, false)}
      // Which half of the debate this is, readable from outside React like the player's own state
      // above it. The turn overlays move between the tiles as the turn does, and "on the right
      // tile" is otherwise only checkable by counting DOM order.
      data-debate-slot={participant?.participant_slot}
      data-viewer-half={viewerHalf}
      inert={inert}
      className={cx(
        'relative w-full overflow-hidden bg-grey-01',
        exploreLook ? 'min-h-0 flex-1 basis-0' : 'aspect-480/289',
        className
      )}
    >
      {/* Clicking anywhere on the video toggles pause/play. */}
      <button
        type="button"
        aria-label="Pause or play"
        tabIndex={toggleHidden ? -1 : undefined}
        aria-hidden={toggleHidden || undefined}
        onClick={onToggle}
        className="absolute inset-0 z-0 focus-visible:outline-none focus-visible:after:pointer-events-none focus-visible:after:absolute focus-visible:after:inset-0 focus-visible:after:border-2 focus-visible:after:border-(--focus-ring-color)"
      >
        {poster && (
          <img
            src={poster}
            onError={posterFallback ? fallBackToDurableStill(posterFallback) : undefined}
            alt=""
            data-debate-poster=""
            aria-hidden
            draggable={false}
            loading={posterEager ? 'eager' : 'lazy'}
            fetchPriority={posterEager ? 'high' : 'auto'}
            decoding="async"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          />
        )}
        {src ? (
          <FeedVideo
            pooled={pooledVideo}
            videoRef={videoRef}
            // Both tiles fade in together, and only once both have a frame — see `concealed`.
            // `relative` so it stacks above the absolutely positioned still; a static video paints
            // under any positioned sibling whatever the DOM order.
            // The fade in is slower than the fade out: the still is cut ten seconds into the
            // debater's first turn, not at the frame playback starts on, so a quick fade reads as a
            // jump cut between two poses. Hiding stays quick.
            className={cx(
              'relative h-full w-full object-cover transition-opacity',
              concealed ? 'opacity-0 duration-200' : 'opacity-100 duration-500'
            )}
            // `metadata` by default: enough to paint a frame and know the shape of the recording,
            // without pulling a multi-megabyte file down for a card nobody has reached yet — the
            // feed keeps several of these mounted at once. `auto` for the active card and the one
            // after it, which are about to play (`buffered`), and for any element `rebuild` raised.
            // Never `auto` on a native-HLS Stream source: on iOS 27 a seek made under `auto` before
            // playback (the pair's preposition) never completes. The element plays on, but
            // `currentTime` stays at the seek target and `timeupdate` stops, which freezes the
            // captions and the turn clock. iOS loads nothing ahead for a paused manifest under
            // either value, so `metadata` costs nothing there.
            preload={buffered && !(stream && nativeHls) ? 'auto' : 'metadata'}
            src={hlsManaged ? undefined : src}
            // The viewer's own mute — plus the listening debater's, where `volume` is a no-op.
            muted={muted}
            onEmptied={onEmptied}
            onEnded={onPlaybackTick}
            onError={onMediaError}
            onLoadedMetadata={onPlaybackTick}
            onPause={onPauseTick}
            onPlay={onPlaybackTick}
            onTimeUpdate={onPlaybackTick}
          />
        ) : previewClip ? (
          // Muted, so it may autoplay anywhere; small, so it is fetched whole.
          <PreviewClip
            // One component per URL, so a re-signed clip is started, and its refusal heard, afresh.
            key={previewClip}
            src={previewClip}
            active={previewActive}
            videoRef={previewVideoRef}
            onError={onPreviewError}
            onRefused={onPreviewRefused}
          />
        ) : (
          <div
            className={cx(
              'relative grid h-full place-items-center text-grey-04',
              // Transparent over a still, so the picture shows through while the URL is being signed.
              poster ? 'bg-transparent' : 'bg-bg'
            )}
          >
            {!poster && !held && 'Loading…'}
          </div>
        )}
        {cutCanvasRef && (
          <canvas
            ref={cutCanvasRef}
            aria-hidden
            data-video-cut-frame
            className="pointer-events-none absolute inset-0 size-full opacity-0"
          />
        )}
      </button>

      {/* What a tile says when its recording cannot be revived.

          Deliberately the same control the player uses for replay — a circle with `RetrySmall` in
          it — because it is the same offer, made about one debater rather than about the debate.
          Stacked with its own label rather than borrowing the centred position, so the two read as
          one thing and neither lands on the bottom band: the scrim and the debater's name stay
          visible underneath, which is what says *whose* video is missing.

          The label is what makes the state legible rather than merely actionable. A lone button on
          a grey rectangle reads as a video that has not started yet, which is the one conclusion a
          viewer must not draw here.

          `pointer-events-none` on the stack, `auto` on the button: everything else in this tile is
          a click target for play/pause, and an invisible full-tile layer would swallow it. */}
      {exhausted && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2">
          <button
            type="button"
            aria-label={`Retry ${name}'s video`}
            onClick={event => {
              event.stopPropagation();
              retry();
            }}
            className={cx(
              PLAYBACK_CONTROL_CIRCLE_CLASS,
              'pointer-events-auto grid [--focus-ring-color:var(--color-text)] [&>svg]:scale-[1.5]'
            )}
          >
            <RetrySmall />
          </button>
          <Text as="p" variant="metadata" color="grey-04">
            This recording didn&rsquo;t load
          </Text>
        </div>
      )}

      {/* Bottom gradient scrim for legibility of the overlaid controls. All the way to black, per
          the frame — the name that sits on it is regular weight and carries no text shadow. */}
      <div
        className={cx(
          'pointer-events-none absolute inset-x-0 bottom-0 z-1 bg-linear-to-b from-black/0 to-black',
          scrimClassName
        )}
      />

      {/* With a button at the top right (Moments or Full debate), the top-left controls stop short of
          it and wrap onto a second row instead of running under it: on a ~300px gallery card, Play,
          Mute, Start over and the button do not fit one row (GEO-3833). The host sets the button's
          width in `--debate-top-right-width` when it draws a smaller one. */}
      {topLeft && (
        <div
          className={cx(
            'absolute top-3 left-3 flex items-center gap-2',
            Boolean(topRight) && 'max-w-[calc(100%-var(--debate-top-right-width,7rem)-1.75rem)]',
            stamped ? 'z-30' : 'z-10'
          )}
        >
          {topLeft}
        </div>
      )}

      {topRight && (
        <div
          className={cx(
            'absolute z-[12]',
            // The viewer's sound sits where the prototype's `.stage.expanded .tools` does.
            viewerHalf
              ? `top-[22px] right-4 md:top-2.5 md:right-2.5 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:top-2 [@media(min-width:550px)_and_(max-height:520px)_and_(orientation:landscape)]:right-2`
              : 'top-3 right-3'
          )}
        >
          {topRight}
        </div>
      )}

      {/* The explore card has no turn timer or round label: the prototype's card shows neither. */}
      {countdown && !exploreLook && (
        <CountdownBadge
          seconds={countdown.seconds}
          progress={countdown.progress}
          smooth={stamped}
          lowered={Boolean(topRight)}
        />
      )}
      {countdown && !exploreLook && (
        <DebateRoundBadge cue={roundBadge ?? null} stamped={stamped} lowered={Boolean(topRight)} />
      )}

      {/* This debater's claims, in the bottom-right of their own tile. One corner each rather than
          one for the player: a viewer is looking at whoever is talking, and a shared corner asks
          the eye to leave the speaker in order to read what the speaker is saying.

          The height cap is on this box rather than on the list inside it. A percentage max-height
          resolves against the parent's height, and the list's parent is content-sized — so capping
          the list made it 63% of a box it had itself defined, and the whole stack ended up pinned to
          the top of the tile instead of the bottom. Here the percentage is of the tile, which the
          aspect ratio makes definite, and `bottom-3` keeps it anchored where it belongs.

          60% is roughly the 168px of a 291px tile the frame gives the stack. Left to fill the tile
          the open list climbed to the debater's chin — more of their face than it needs, and
          further than the edge fade can dissolve.

          360px and two lines — a departure from the frame's 209px and three lines, and a
          deliberate one.

          Measured over all 854 published claims in Calibre at 16/17: at the frame's 209px the
          median claim runs to *four* lines and only 30% are shown whole. Width and lines both buy
          legibility, but width is what keeps the card short, and a short card is what keeps it
          below the speaker's chin — the face is in the middle of the tile, so height costs more
          than width does. Two lines at 360px show 62% of claims whole against three lines at 260px
          showing 66%: the same reading in a card 17px shorter.

          75% is where the explore card's 484px tile lands on the 360 cap; the cap is what holds a
          far wider fullscreen player to the same card rather than a 450px one. Half the tile was
          tried and reverted — 242px reads better as a corner label but shows only about 13% of
          claims whole, which is a look bought with most of the legibility.

          Back on the name's own line, and drawn over it — `z-[11]` against the name's `z-10`,
          under the subtitle's `z-20`. The corner had been lifted clear of the name, which cost 26px
          of the tile's height for a gap nobody asked for. Sharing the line is what lets the card
          have the full width: the name is still there and still a link the moment no card covers
          it, and behind a card it goes under 30% dark and a 44px blur rather than being switched
          off, which is the one thing that reads worse than either.

          A phone splits the difference by state rather than picking one width. A live card takes
          the whole tile — 93% of ~361px is 337, a 313px line, where two lines hold about 45% of
          claims whole — because one claim over a video is there to be read at a glance and there
          is nothing else in the band to share with. The backlog drops back to 62%, because a list
          you have opened to scroll through should leave the debate visible behind it, and that is
          also where the dissolve earns its place again.

          `items-end` because that cap is a cap, not a width. A flex column stretches its children
          by default, which drew the little claims chip as a 209px bar with two words adrift in it.
          The cards ask for the full width themselves; everything else here should be its own size,
          against the edge the corner is anchored to.

          No height cap here any more. It used to carry one, which was wrong twice over: measured
          against the tile, so the same class meant a different number of cards on a phone than on
          a desktop; and shared with the chip, so on a phone the chip's 43px came out of the list's
          budget and left one card, most of it under the dissolve. The list caps itself in px now —
          see `max-h-[9.75rem]` on the scroll box, which is sized against the cards rather than
          against the picture.

          `justify-end` is still load-bearing: it overflows *downward* once its content is taller
          than its box, which is how a second card used to push the newest one 78px below the
          corner and into the tile's own `overflow-hidden`. Nothing here may set a height the
          content can exceed. */}
      {/* Not on the explore card, whose speakers carry only a face and a name (the prototype's). */}
      {claims && !exploreLook && (
        <div
          data-claim-corner
          inert={hideForAnnouncement}
          data-yield={hideForAnnouncement || undefined}
          style={{
            opacity: hideForAnnouncement ? 0 : stamped ? PLAYER_FURNITURE_OPACITY : 1,
            visibility: hideForAnnouncement ? 'hidden' : undefined,
          }}
          className={cx(
            'pointer-events-none absolute right-3 bottom-3 z-[11] flex flex-col items-end justify-end duration-150',
            stamped
              ? 'transition-[padding-bottom] ease-out motion-reduce:transition-none'
              : 'transition-[padding-bottom,opacity]',
            // Hidden counters and lists cannot intercept clicks or keyboard focus under the popup.
            '[&[data-yield]_*]:pointer-events-none!',
            // Two widths, by state rather than by screen. A live claim takes the whole tile,
            // because it is one line of somebody's argument and there is nothing to read it
            // against. `100% - 1.75rem` rather than a percentage: the corner hangs off `right-3`,
            // so subtracting that 12px and the name's own `left-4` 16px lands the card's left edge
            // exactly on the avatar below it, which is the line the eye already has.
            //
            // The backlog is a list you have opened to scroll, and it should leave the debate
            // visible behind it — so it gives most of the picture back, and at that width the
            // dissolve at its top edge reads as the edge of a list rather than as damage.
            //
            // `@min-md:` on the phone width, because `md:` here is a *custom* max-width variant and
            // Tailwind emits custom variants after its own container queries — so a bare `md:w-[62%]`
            // would beat the `@max-md:` sheet width below on every phone. Scoping it to a wide player
            // keeps it exactly where it applied before: a phone-width viewport with a player of
            // 448px or more (a tablet in portrait), and nowhere else.
            claimsOpen ? 'w-[45%] @min-md:md:w-[62%]' : 'w-[calc(100%-1.75rem)] max-w-[45rem]',
            // A small player (`@max-md`: a phone, or the compact gallery) opens the list as a sheet
            // instead (GEO-3114): the live card's full width, so a claim prints whole in a few
            // lines rather than eight at 45%, and pinned below the tile's top controls (`top-14`
            // clears the mute control, which runs 12px to 54px on a phone) so the list can be as
            // tall as the tile allows. It covers the face only while the viewer has it open: the
            // chip under it ("Hide"), or a pointer leaving the tile, puts it away. The live card
            // needs nothing here, as it docks itself to one line (see `ClaimCardSmallPanel`).
            claimsOpen && '@max-md:top-14 @max-md:w-[calc(100%-1.75rem)]',
            // `pb-5` clears `FeedScrubber`'s own `h-5` band — keep the two in step. Every spelling
            // is written out because Tailwind generates classes by scanning this source text, so a
            // composed `group-hover:${…}` would produce a rule that does not exist.
            clearScrubber === 'always' && 'pb-5',
            clearScrubber === 'on-hover' && 'group-hover:pb-5'
          )}
        >
          {claims}
        </div>
      )}

      {/* Debater identity — who is speaking and which side they are arguing — opening their
          personal space in the side panel. On the left, opposite the claim corner.

          The position chip shares the name's row, before the byline gets its own row. Keeping
          those as separate flex rows means a long byline can use the available identity width
          without pushing the chip away from the name. The chip cannot shrink, so at narrow widths
          the name truncates first and the short stance remains readable.

          The row is `pointer-events-none` with the button opting back in, because it now spans the
          band rather than hugging the name: everything it covers and does not use belongs to the
          pause/play surface underneath.

          A generous 55%, and it no longer rations the claim corner's width: the corner shares this
          row and draws over it rather than sitting beside it. It also stays put under a claim
          card — it used to fade out under those, which cost the viewer the link to the debater's
          profile exactly when they were reading something that debater had said.

          Open rounds uses the shared announcement flag to hide this row and the claims together.
          The following crossfade applies to fixed-format playback.

          The round card is the one thing it does yield to, and the difference is attribution. A
          claim card is a quotation and the name under it is who said it, so the two belong on
          screen together. A round card attributes nothing, sits across this exact band, and is
          gone in under two seconds — and a lower third under a title card is something no
          broadcast does, because neither gets read.

          It crossfades against the card's own opacity rather than running a timer, so the name
          leaves as the card arrives and is back as it goes: one movement, and nothing to fall out
          of step with a scrub.

          `opacity` is in the transition because the value it crossfades against arrives about four
          times a second — `playheadSeconds` is maintained by `timeupdate`, which
          `use-debate-playback.ts` documents at that rate — and the card's fades are 250ms and
          300ms. Left to the playhead alone the name would step once and be gone rather than
          leaving, and where it landed in that step would vary from round to round. Letting CSS
          interpolate between the samples is the whole fix here, and it works *here* because this
          row is always mounted and so always has a value to interpolate from; the card and the
          badge are drawn only inside their windows, so they have no from-state on the way in and
          nothing to animate into on the way out. Those two would need a clock, and do not have one.

          Its link goes with it for the pointer — an invisible profile button in the middle of the
          pause surface is a misclick waiting to happen — but not for the keyboard, which keeps the
          row in the tab order and brings it back into view on focus. `pointer-events-none` does
          not touch focusability, which is what makes those two separable. */}
      <div
        data-debater-row
        data-viewer-identity={viewerHalf ? '' : undefined}
        inert={hideForAnnouncement}
        onFocus={() => setNameFocused(true)}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setNameFocused(false);
        }}
        style={{
          opacity: hideForAnnouncement ? 0 : stamped ? PLAYER_FURNITURE_OPACITY : nameFocused ? 1 : 1 - cardYield,
          visibility: hideForAnnouncement ? 'hidden' : undefined,
        }}
        className={cx(
          'pointer-events-none absolute z-10 flex items-center duration-150',
          exploreLook
            ? 'bottom-[15px] left-[21px] w-[calc(100%-42px)] gap-[7px] md:bottom-[11px] md:left-[14px] md:w-[calc(100%-28px)]'
            : 'bottom-3 left-4 w-[calc(100%-2rem)] gap-2',
          stamped
            ? 'transition-[padding-bottom] ease-out motion-reduce:transition-none'
            : 'transition-[padding-bottom,opacity]',
          cardYield > 0.5 && '[&_[data-debater-avatar]]:pointer-events-none [&_button]:pointer-events-none',
          // Lifts with the claim stack, and for the same reason: the name shares the bottom band
          // with the scrubber, so the scrubber appearing would otherwise draw a track through it.
          // Padding rather than `bottom`, because the box is pinned by its bottom edge — the
          // padding grows it upward and carries the content with it.
          clearScrubber === 'always' && 'pb-5',
          clearScrubber === 'on-hover' && 'group-hover:pb-5'
        )}
      >
        {/* The face, with Follow as a "+" pinned to its bottom edge (GEO-3305), the way short-video
            apps do it: a pill beside the name and the position chip was one chip too many for the
            band. The badge can't sit inside a button, so the face is its own pointer target for the
            profile, out of the tab order because the name button is the same link for the keyboard.
            A face already followed has no badge; see `FollowButton`'s `avatar` variant. */}
        <span className="pointer-events-auto relative shrink-0">
          <span
            aria-hidden
            data-debater-avatar
            onClick={openProfile}
            className={cx(
              'block cursor-pointer overflow-hidden rounded-full bg-white',
              exploreLook ? 'size-9' : 'size-8'
            )}
          >
            <Avatar
              avatarUrl={participant?.avatar_cid}
              value={participant?.profile_space_id}
              size={exploreLook ? 36 : 32}
            />
          </span>
          {participant && validateSpaceId(participant.profile_space_id) ? (
            <FollowButton
              target={{ kind: 'person', id: participant.profile_space_id, name }}
              variant="avatar"
              surface="video"
            />
          ) : null}
        </span>
        <button
          type="button"
          onClick={onIdentityClick}
          // The app's text shadow, so the white identity reads on a bright frame with no chip under it.
          className="pointer-events-auto flex max-w-[55%] min-w-0 items-center text-left [text-shadow:0_2px_5px_#000000ee]"
        >
          <span className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-2">
              {/* The debates app's identity metrics (GEO-3833): a 14px name and the stance as
                  plain 11px text beside it rather than a chip. */}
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
              {/* Named from the side rather than read off `position_label`, for the same reason
                  the room tile is: geo-chat still calls a factual claim's sides "Verify" and
                  "Dispute", which is a word this app no longer has a way to publish. `position`
                  is a non-null boolean, so the label is always a real one and the participant is
                  the only thing left to guard. */}
              {/* The prototype's identity is the face, the "+" and the name: no side, no byline. */}
              {participant && !exploreLook && !viewerHalf && (
                <span data-debate-position-chip className="shrink-0 text-[11px] leading-4 font-medium text-white">
                  {responsePositionLabel(participant.position)}
                </span>
              )}
            </span>
            {byline && !exploreLook && !viewerHalf && (
              <span data-debate-byline title={byline} className="mt-0.5 truncate text-[11px] leading-[15px] text-white">
                {byline}
              </span>
            )}
          </span>
        </button>
      </div>

      {scrubber && <div className="absolute inset-x-0 bottom-0 z-10">{scrubber}</div>}
    </div>
  );
}

/**
 * The classic ring stays the same size and colour throughout playback. 40px since GEO-3911, so a
 * turn's "2:00" fits inside the rim; the round badge beside it sits clear of that.
 */
function CountdownBadge({
  seconds,
  progress,
  smooth = false,
  lowered = false,
}: {
  seconds: number;
  progress: number;
  smooth?: boolean;
  /** Under the card's mode button, which takes the corner (GEO-3833). */
  lowered?: boolean;
}) {
  const remaining = 1 - Math.max(0, Math.min(1, progress));
  const ringMask = turnTimerRimMask('2px');
  return (
    <div
      data-turn-timer="steady"
      style={smooth ? { opacity: PLAYER_FURNITURE_OPACITY } : undefined}
      className={cx('absolute right-3 z-10 size-10', lowered ? 'top-14' : 'top-3')}
    >
      <div className="grid size-10 place-items-center rounded-full bg-linear-to-b from-black/50 to-black/25">
        <span
          data-turn-timer-rim
          className={cx(
            'col-start-1 row-start-1 size-9 rounded-full',
            smooth && 'transition-[--turn-timer-rim] duration-250 ease-linear motion-reduce:transition-none'
          )}
          style={{
            ...(smooth && { '--turn-timer-rim': `${remaining * 360}deg` }),
            backgroundImage: smooth
              ? 'conic-gradient(#ffffff var(--turn-timer-rim), rgba(255,255,255,0.3) 0deg)'
              : `conic-gradient(#ffffff ${remaining * 360}deg, rgba(255,255,255,0.3) 0deg)`,
            maskImage: ringMask,
            WebkitMaskImage: ringMask,
          }}
        />
        <span className="col-start-1 row-start-1 grid place-items-center text-[0.875rem] leading-none font-medium text-white tabular-nums">
          {formatCountdownClock(Math.ceil(seconds))}
        </span>
      </div>
    </div>
  );
}

function ControlCircle({
  children,
  ariaLabel,
  onClick,
  className,
}: {
  children: React.ReactNode;
  ariaLabel: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={event => {
        event.stopPropagation();
        onClick();
      }}
      className={cx(
        'grid size-10.5 place-items-center rounded-full bg-white text-text shadow-light [&>svg]:scale-[1.3]',
        className
      )}
    >
      {children}
    </button>
  );
}

// Only the keys that actually move a range thumb should pause playback. Firing on every
// key means Tab/Shift while the slider is focused would start a scrub whose keyup lands on
// another element, leaving playback stuck paused.
const isScrubKey = (key: string) =>
  key.startsWith('Arrow') || key === 'Home' || key === 'End' || key === 'PageUp' || key === 'PageDown';

function FeedScrubber({
  currentTime,
  timeline,
  markers,
  onSeek,
  onScrubStart,
  onScrubEnd,
}: {
  currentTime: number;
  timeline: PlaybackTimeline;
  markers: ClaimMarker[];
  onSeek: (seconds: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
}) {
  const duration = timeline.durationMs / 1000;
  const bounded = timeline.toPlaybackMs(currentTime * 1000) / 1000;
  const progress = duration > 0 ? (bounded / duration) * 100 : 0;
  const displayedMarkers = React.useMemo(
    () =>
      markers.map(marker => ({
        ...marker,
        fraction: timeline.durationMs > 0 ? timeline.toPlaybackMs(marker.atMs) / timeline.durationMs : 0,
      })),
    [markers, timeline]
  );
  return (
    <div className="relative flex h-5 items-center px-3 [--track-height:5px]">
      <div className="relative h-(--track-height) w-full overflow-hidden rounded-full bg-white/40">
        <span className="absolute inset-y-0 left-0 rounded-full bg-white" style={{ width: `${progress}%` }} />
      </div>
      {/* Above the range input, which is the only way a marker can be clicked at all: the input is
          transparent but covers the whole bar, so at a lower z it swallowed every marker click and
          scrubbed to the pixel instead of seeking to the claim. The comment here used to claim the
          opposite, which is how it survived.

          The markers' wrapper is `pointer-events-none`, so only the targets themselves intercept
          and a drag starting anywhere else along the bar still reaches the input. Those targets are
          no longer the 2px hashes, though: they are up to 12px wide, clamped to the gap to the next
          claim — a mean 10% of the track, 44% on the densest debate in the corpus. See
          {@link MARKER_HIT_WIDTH_PX} for why that ceiling and not 24. */}
      {/* Only placement uses the edited clock; claim clicks retain their precise source timestamps. */}
      <ClaimScrubberMarkers markers={displayedMarkers} onSeek={ms => onSeek(ms / 1000)} className="z-3" />
      <span
        className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.35)]"
        style={{ left: `calc(12px + ${progress}% * (100% - 24px) / 100%)` }}
      />
      <input
        className="absolute inset-0 z-2 m-0 h-5 w-full cursor-pointer appearance-none bg-transparent opacity-0"
        type="range"
        min="0"
        max={duration > 0 ? duration : 1}
        step="0.05"
        value={bounded}
        aria-label="Debate timeline"
        onChange={event => onSeek(timeline.toSourceMs(Number(event.currentTarget.value) * 1000) / 1000)}
        // Pause playback for the duration of the drag so the play clock doesn't fight the
        // seek. onLostPointerCapture reliably fires when a range drag ends (the input
        // captures the pointer on pointerdown), even if the pointer leaves the thumb.
        onPointerDown={onScrubStart}
        onPointerUp={onScrubEnd}
        onLostPointerCapture={onScrubEnd}
        onKeyDown={e => isScrubKey(e.key) && onScrubStart()}
        onKeyUp={e => isScrubKey(e.key) && onScrubEnd()}
      />
    </div>
  );
}

/**
 * A held card's muted, looping clip.
 *
 * Only the visible card's plays, and only it fetches the clip whole; one further down the feed
 * holds its header (`metadata`) so reaching it paints a frame at once without every mounted card
 * pulling a clip. Muted, so it may autoplay anywhere, and never unmuted: sound starts only from
 * the viewer's tap on the full recording.
 */
function PreviewClip({
  src,
  active,
  videoRef,
  onError,
  onRefused,
}: {
  src: string;
  active: boolean;
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  onError?: () => void;
  onRefused?: () => void;
}) {
  const ownRef = React.useRef<HTMLVideoElement | null>(null);
  const setRef = React.useCallback(
    (element: HTMLVideoElement | null) => {
      ownRef.current = element;
      if (videoRef) videoRef.current = element;
    },
    [videoRef]
  );
  const onRefusedRef = React.useRef(onRefused);
  React.useEffect(() => {
    onRefusedRef.current = onRefused;
  }, [onRefused]);
  // Started here while visible, including on mount: `autoPlay` alone is refused silently, and a
  // refusal has to reach the card so it can drop both clips. One scrolled past is stopped, so an
  // off-screen card is not decoding.
  const wasActiveRef = React.useRef<boolean | null>(null);
  React.useEffect(() => {
    const video = ownRef.current;
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active;
    if (!video || wasActive === active) return;
    if (active) {
      try {
        void video.play()?.catch(reason => {
          if (errorName(reason) === 'NotAllowedError') onRefusedRef.current?.();
        });
      } catch {
        // No promise to report on: the still under it shows.
      }
    } else if (wasActive !== null) {
      video.pause();
    }
  }, [active]);

  return (
    <video
      key={src}
      ref={setRef}
      data-debate-preview-clip=""
      className="relative h-full w-full object-cover"
      src={src}
      muted
      loop
      autoPlay={active}
      playsInline
      preload={active ? 'auto' : 'metadata'}
      onError={onError}
    />
  );
}
