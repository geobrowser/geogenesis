import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { createRef } from 'react';

import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Debate, DebateMediaTurnSegment, DebateParticipant } from '~/core/debates/api';
import type { ClaimMarker } from '~/core/debates/claim-ticker';
import {
  RESUME_STORAGE_KEY,
  readDebateResumeSeconds,
  rememberDebatePosition,
} from '~/core/debates/debate-resume-positions';
import { PAIR_HOLD_TIMEOUT_MS, SUSPEND_GRACE_MS } from '~/core/debates/pair-readiness';
import { turnSpansForDurations, turnSpansFromSegments, turnStateFromSegments } from '~/core/debates/playback-utils';
import { turnTimerScale } from '~/core/debates/recording-countdown-ring';
import type { DebatePlaybackController } from '~/core/debates/use-debate-playback';
import { isGestureVideoUnlocked } from '~/core/utils/video/gesture-media-pool';

import { DebateFeedPlayer, type DebateFeedPlayerHandle } from './debate-feed-player';
import { feedFullPlaybackStartedAtom } from './feed-full-playback';
import { PLAYER_FURNITURE_OPACITY } from './player-overlay-styles';

const SPACE_1 = '11111111111111111111111111111111';
const SPACE_1_DASHED = '11111111-1111-1111-1111-111111111111';
const SPACE_2 = '22222222222222222222222222222222';

const mocks = vi.hoisted(() => ({
  // Where the stand-in recording is, for the cut's stall check; null reads as unknown.
  livePosition: null as (() => number | null) | null,
  controller: null as unknown,
  ticker: null as unknown,
  bylines: new Map<string, string>(),
  /** The `open` prop each render handed the stack, so a test can read the latest. */
  stackOpens: [] as boolean[],
  /** Each call's `enabled`, so a test can see when the end card's numbers are asked for. */
  endCardEnabled: [] as boolean[],
  /** Each call's `shown`, so a test can see when the card's numbers are refreshed. */
  endCardShown: [] as boolean[],
  /** Each render's `mediaAttached`, as the player handed it to the playback hook. */
  mediaAttached: [] as boolean[],
  /** Each render's `playbackRate`, as the player handed it to the playback hook (GEO-3773). */
  playbackRates: [] as (number | undefined)[],
  /** Each render's options, as the player handed them to the playback hook. */
  playbackOptions: [] as Record<string, unknown>[],
  /** Each render's `mediaAttached` argument to the analytics hook: false means it measures nothing. */
  analyticsAttached: [] as boolean[],
  /** The analytics hook's control reporter, shared across renders. */
  control: vi.fn(),
}));

// Cloudflare Stream previews (NEXT_PUBLIC_DEBATE_STREAM_PLAYBACK). Off by default here, as the
// flag is: no debate has a preview, so every test above is the flag-off player. The hook has its
// own suite; the pair sync is the real one.
const previewMocks = vi.hoisted(() => ({
  state: null as null | {
    clips: { slot1: string | null; slot2: string | null };
    available: boolean;
    hasAnyPreview: boolean;
    offsetSeconds: number;
    refresh: (slot: 1 | 2) => void;
  },
  enabled: [] as boolean[],
}));
vi.mock('./use-debate-preview-clips', async importOriginal => {
  const actual = await importOriginal<typeof import('./use-debate-preview-clips')>();
  return {
    ...actual,
    useDebatePreviewClips: (_debate: unknown, enabled: boolean) => {
      previewMocks.enabled.push(enabled);
      return (
        previewMocks.state ?? {
          clips: { slot1: null, slot2: null },
          available: false,
          hasAnyPreview: false,
          offsetSeconds: 0,
          refresh: () => {},
        }
      );
    },
  };
});

// Whether a debate plays from Stream for both debaters, which is what lets a held card autoplay.
// And whether the browser plays HLS itself (Safari, iOS), which jsdom never does.
const streamMocks = vi.hoisted(() => ({ streamsFully: false, nativeHls: false }));
vi.mock('~/core/debates/stream-playback', async importOriginal => {
  const actual = await importOriginal<typeof import('~/core/debates/stream-playback')>();
  return {
    ...actual,
    debateStreamsFully: () => streamMocks.streamsFully,
    canPlayNativeHls: () => streamMocks.nativeHls,
  };
});

// hls.js, for a stream slot in a browser without native HLS (jsdom has none).
const hlsMocks = vi.hoisted(() => {
  const instances: Array<{
    loadSource: ReturnType<typeof vi.fn>;
    attachMedia: ReturnType<typeof vi.fn>;
    config: { startPosition?: number };
  }> = [];
  class FakeHls {
    static isSupported = () => true;
    static Events = { ERROR: 'hlsError' };
    loadSource = vi.fn();
    attachMedia = vi.fn();
    startLoad = vi.fn();
    destroy = vi.fn();
    config: { startPosition?: number };
    constructor(config: { startPosition?: number } = {}) {
      this.config = config;
      instances.push(this);
    }
    on() {}
  }
  return { FakeHls, instances };
});
vi.mock('hls.js', () => ({ default: hlsMocks.FakeHls }));

const watchedMocks = vi.hoisted(() => ({ markDebateWatched: vi.fn() }));
// Follow (GEO-3236) writes through the account and reads follows; both have their own suites.
vi.mock('~/core/follows/follow-button', () => ({
  FollowButton: (props: { target: { id: string }; variant?: string; surface?: string }) => (
    <span data-testid="follow" data-id={props.target.id} data-variant={props.variant} data-surface={props.surface} />
  ),
}));
vi.mock('~/core/follows/person-follow-counts', () => ({
  usePersonFollowerCount: () => null,
  usePersonFollowers: () => null,
}));

vi.mock('~/core/debates/watched-debates', () => ({ markDebateWatched: watchedMocks.markDebateWatched }));

// The card's data is its own hook's business, tested beside it. Here only *when* it is asked for.
vi.mock('./use-debate-end-card', () => ({
  useDebateEndCard: (_debate: unknown, enabled: boolean, shown: boolean) => {
    mocks.endCardEnabled.push(enabled);
    mocks.endCardShown.push(shown);
    return {};
  },
}));

// A stand-in for the card, so the player's half is what is under test: when the card is shown, what
// it is handed for replay, and whether the claims opener reaches it.
vi.mock('./debate-end-card', () => ({
  DebateEndCard: ({ onReplay, onOpenClaims }: { onReplay: () => void; onOpenClaims?: () => void }) => (
    <div data-testid="end-card">
      <button type="button" onClick={onReplay}>
        Replay debate
      </button>
      <button type="button" onClick={() => onOpenClaims?.()}>
        open claims
      </button>
    </div>
  ),
}));

vi.mock('~/core/debates/participant-bylines', () => ({
  useParticipantBylines: () => mocks.bylines,
}));

/** The ticker's shape with nothing in it, which is what most of these tests want. */
const emptyTicker = () => ({
  cardsBySlot: new Map(),
  historyBySlot: new Map(),
  markers: [],
  answers: new Map(),
  onAnswered: vi.fn(),
  rowsByClaimId: new Map(),
  entitiesByClaimId: new Map(),
  participantByClaimId: new Map(),
});

vi.mock('~/core/debates/use-debate-playback', () => ({
  useDebatePlayback: (
    _debate: unknown,
    _enabled: boolean,
    options?: { mediaAttached?: boolean; playbackRate?: number }
  ) => {
    mocks.mediaAttached.push(options?.mediaAttached ?? true);
    mocks.playbackRates.push(options?.playbackRate);
    mocks.playbackOptions.push(options ?? {});
    return mocks.controller;
  },
}));

vi.mock('~/core/debates/use-playback-analytics', () => ({
  usePlaybackAnalytics: (_debate: unknown, _active: boolean, _controller: unknown, mediaAttached = true) => {
    mocks.analyticsAttached.push(mediaAttached);
    return { elementRef: { current: null }, control: mocks.control };
  },
}));

vi.mock('~/core/hooks/use-entity-side-panel', () => ({
  useEntitySidePanel: () => ({ openSidePanel: vi.fn(), closeSidePanel: vi.fn(), sidePanelTarget: null }),
}));

vi.mock('~/core/hooks/use-space', () => ({
  useSpace: () => ({ space: null }),
}));

// The player carries a claim ticker now, which reaches for the transcript, the sync engine and a
// query client. These tests are about the audio gate; the ticker has its own suite.
vi.mock('./debate-claim-ticker', () => ({
  useDebateClaimTicker: () => mocks.ticker,
  // Stands in for the stack so the *player's* half is what is under test: whether it opens the
  // corner, and whether it lets go when the stack is gone. Clicking it reports focus arriving,
  // which is all the player ever learns from the real one.
  DebateClaimTickerStack: ({ open, onFocusChange }: { open?: boolean; onFocusChange?: (f: boolean) => void }) => {
    mocks.stackOpens.push(open === true);
    return (
      <button type="button" data-testid="claim-stack" onClick={() => onFocusChange?.(true)}>
        stack
      </button>
    );
  },
  ClaimScrubberMarkers: ({ markers, onSeek }: { markers: ClaimMarker[]; onSeek: (ms: number) => void }) => (
    <>
      {markers.map(marker => (
        <button
          key={marker.id}
          type="button"
          aria-label={`Jump to: ${marker.text}`}
          style={{ left: `${marker.fraction * 100}%` }}
          onClick={() => onSeek(marker.seekMs)}
        />
      ))}
    </>
  ),
}));

// The Open rounds counter has its own suite; here it stands in so the player's wiring is what is
// under test: which corner each format draws, and what it is handed.
vi.mock('./debate-claim-counter', () => ({
  DebateClaimCounter: ({ history, name }: { history: unknown[]; name: string }) => (
    <button type="button" data-testid="claim-counter" data-count={history.length} data-name={name} />
  ),
}));

/**
 * `position_label` is set to the retired wording on purpose. geo-chat still sends "Verify" and
 * "Dispute" for a claim it calls factual, and the chip is named from `position` instead — so the
 * chip reading "Agree"/"Disagree" below is what proves the server's label is not the source.
 */
const participant = (slot: 1 | 2): DebateParticipant =>
  ({
    participant_slot: slot,
    profile_space_id: slot === 1 ? SPACE_1_DASHED : SPACE_2,
    position: slot === 1,
    position_label: slot === 1 ? 'Verify' : 'Dispute',
  }) as unknown as DebateParticipant;

/** Only what the player reads: its id, and the space the ticker looks for claims in. */
const debate = { id: 'debate-1', claim: { space_id: 'space-1' } } as unknown as Debate;

/**
 * A controller in the one state that matters here: playing, with a turn in progress, both
 * recordings loaded. `mutedByUser` and `turnState` are what the audio gating reads.
 */
function controllerFixture(overrides: {
  mutedByUser: boolean;
  turnSlot: 1 | 2;
  isResuming?: boolean;
  /** The browser refused to autoplay — see `useDebatePlayback`. */
  autoplayBlocked?: boolean;
  playing?: boolean;
  /** The viewer paused it, so only a tap starts it again. */
  userPaused?: boolean;
  playbackEnded?: boolean;
  subtitle?: string | null;
  /** A freshly signed recording, as `refreshSlotUrl` produces — or no recording yet, as the
   * blanking pass that precedes a different pair leaves behind. */
  urls?: { slot1: string | null; slot2: string | null };
  /** False before the media can be seeked. A seek issued then is dropped by the element. */
  ready?: boolean;
  /** Shared across re-renders where a test needs to count the calls the component made. */
  seekBoth?: ReturnType<typeof vi.fn>;
  /** Where the playhead sits, which is all a round cue reads. */
  playheadSeconds?: number;
  /** The debate's length; 0 before its turn timings are known. */
  timelineSeconds?: number;
  /** A condensed Open rounds render's breaks and picks (GEO-3277); none by default. */
  playbackBreaks?: DebatePlaybackController['playbackBreaks'];
  turnSegments?: DebateMediaTurnSegment[];
  roundTurns?: DebatePlaybackController['roundTurns'];
  /** Per-tile stills (GEO-3280); null where geo-chat cut none. */
  posters?: { slot1: string | null; slot2: string | null };
  /** Which slots were signed as the feed rendition rather than the raw recording. */
  renditions?: { slot1: boolean; slot2: boolean };
}) {
  /*
   * Four 30s turns from `turnSlot`, and `turnState` read off them rather than pinned.
   *
   * `turnSpansForDurations` takes the debate's *first* slot, so pinning `turnState.slot` to it
   * made the fixture contradict itself the moment a test moved the playhead past the first turn:
   * at 30.5s the spans say slot 2 is speaking while `turnState` still said slot 1. The reply tests
   * were then checking that a badge existed somewhere rather than that it had crossed tiles.
   */
  const turnSpans = turnSpansForDurations(overrides.turnSlot, [30_000, 30_000, 30_000, 30_000]);
  const playheadSeconds = overrides.playheadSeconds ?? 5;
  const speakingSlot = turnSpans.find(span => playheadSeconds < span.endSeconds)?.slot ?? overrides.turnSlot;

  return {
    slot1VideoRef: { current: null },
    slot2VideoRef: { current: null },
    slot1Participant: participant(1),
    slot2Participant: participant(2),
    slot1Poster: overrides.posters?.slot1 ?? null,
    slot2Poster: overrides.posters?.slot2 ?? null,
    urls: overrides.urls ?? { slot1: 'https://cdn.test/slot1.webm', slot2: 'https://cdn.test/slot2.webm' },
    renditions: overrides.renditions ?? { slot1: false, slot2: false },
    ready: overrides.ready ?? true,
    error: null,
    playing: overrides.playing ?? true,
    autoplayBlocked: overrides.autoplayBlocked ?? false,
    userPaused: overrides.userPaused ?? false,
    isScrubbing: false,
    isResuming: overrides.isResuming ?? false,
    playbackEnded: overrides.playbackEnded ?? false,
    mutedByUser: overrides.mutedByUser,
    setMutedByUser: vi.fn(),
    playheadSeconds,
    // Four 30s turns, so the whole timeline is 120s.
    timelineSeconds: overrides.timelineSeconds ?? 120,
    turnState: { slot: speakingSlot, seconds: 10, progress: 0.5 },
    turnSpans,
    // The format's count, which is what names a round. Equal to the spans here because nothing was
    // yielded early; the two part company on a debate that was.
    turnCount: 4,
    roundTurns: overrides.roundTurns ?? 4,
    turnSegments: overrides.turnSegments ?? [],
    playbackBreaks: overrides.playbackBreaks ?? { breaks: [], earlyEnds: [], picks: [] },
    activeSlot: speakingSlot,
    subtitle: overrides.subtitle ?? null,
    onPlaybackTick: vi.fn(),
    onMediaEmptied: vi.fn(),
    resyncSlot: vi.fn(),
    refreshSlotUrl: vi.fn(),
    togglePlayback: vi.fn(),
    playFromStart: vi.fn(),
    resumeBoth: vi.fn(),
    pauseBoth: vi.fn(),
    clearSoundBlocked: vi.fn(),
    holdForTransition: vi.fn(() => ({ release: vi.fn(), cancel: vi.fn() })),
    suspend: vi.fn(),
    seekBoth: overrides.seekBoth ?? vi.fn(),
    livePositionMs: () => mocks.livePosition?.() ?? null,
    recordingStartSeconds: () => 0,
    beginScrub: vi.fn(),
    endScrub: vi.fn(),
  };
}

function renderPlayer(
  overrides: {
    mutedByUser: boolean;
    turnSlot: 1 | 2;
    isResuming?: boolean;
    autoplayBlocked?: boolean;
    playing?: boolean;
  },
  reactStrictMode = false
) {
  mocks.controller = controllerFixture(overrides);
  const { container, rerender, unmount } = render(<DebateFeedPlayer debate={debate} active />, {
    reactStrictMode,
  });
  const [slot1, slot2] = Array.from(container.querySelectorAll('video'));
  return {
    slot1,
    slot2,
    unmount,
    /** Re-render with a new controller state, as the hook's own state changes would. */
    update(next: { mutedByUser: boolean; turnSlot: 1 | 2; isResuming?: boolean }) {
      mocks.controller = controllerFixture(next);
      rerender(<DebateFeedPlayer debate={debate} active />);
    },
  };
}

beforeEach(() => {
  previewMocks.state = null;
  previewMocks.enabled = [];
  hlsMocks.instances.length = 0;
  mocks.controller = null;
  mocks.ticker = emptyTicker();
  mocks.bylines = new Map();
  mocks.livePosition = null;
  mocks.stackOpens = [];
  mocks.playbackOptions = [];
  mocks.analyticsAttached = [];
  mocks.control = vi.fn();
  window.localStorage.removeItem(RESUME_STORAGE_KEY);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});

// GEO-3110. This file renders `DebateFeedPlayer` (and so `usePairReadiness`'s real `setTimeout`
// backstop, `PAIR_HOLD_TIMEOUT_MS`) roughly eighty times without ever calling `unmount()` itself —
// relying on this to tear each one down is what was missing. Left mounted, that backstop is a real
// timer that outlives this test file; if it fires after vitest has torn the file's jsdom globals
// off `globalThis` (which happens as soon as the file's tests are done, not when the timer
// chooses to fire), its callback runs with `window` genuinely undefined —
// `ReferenceError: window is not defined`, reported against whichever file happened to be running
// when that race was lost. `cleanup()` unmounts every render from the test before it, which runs
// `usePairReadiness`'s own effect cleanup and clears that timer (and any other), so none is left
// pending once the file's tests finish.
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('player layout', () => {
  it("offers Follow as a badge on each debater's face, by their personal space (GEO-3236, GEO-3305)", () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    const { container } = render(<DebateFeedPlayer debate={debate} active />);

    const follows = Array.from(container.querySelectorAll('[data-testid="follow"]'));
    expect(follows.map(follow => follow.getAttribute('data-id'))).toEqual([SPACE_1_DASHED, SPACE_2]);
    expect(follows.every(follow => follow.getAttribute('data-variant') === 'avatar')).toBe(true);
    // Pinned to the face rather than beside the name, so it is never in the name/position row.
    for (const follow of follows) {
      expect(follow.closest('button')).toBeNull();
      expect(follow.previousElementSibling?.hasAttribute('data-debater-avatar')).toBe(true);
      expect(follow.getAttribute('data-surface')).toBe('video');
    }
  });

  it('keeps both stacked videos at the original aspect ratio', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    const { container } = render(<DebateFeedPlayer debate={debate} active />);

    const player = container.querySelector('[data-debate-ready]');
    expect(player?.className).toContain('flex-col');

    const tiles = Array.from(container.querySelectorAll('[aria-label="Pause or play"]')).map(
      control => control.parentElement
    );
    expect(tiles).toHaveLength(2);
    expect(tiles.every(tile => tile?.className.includes('aspect-480/289'))).toBe(true);
  });

  /**
   * GEO-3022. The chip was dropped from the tile alongside the "Winner?" pill in #2439, which left
   * the two videos saying who was speaking but not which side they were arguing — the one thing a
   * viewer dropping into the middle of a debate cannot infer.
   */
  it("puts each debater's position immediately after their name", () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    mocks.bylines = new Map([
      [SPACE_1, 'A deliberately much longer affiliation than the participant name'],
      [SPACE_2, 'Another affiliation whose width must not place the position chip'],
    ]);
    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    const { getAllByText, getByText } = within(container);
    // Unnamed participants read as Debater, in slot order.
    const names = getAllByText('Debater');
    expect(names).toHaveLength(2);

    for (const [index, position, affiliation] of [
      [0, 'Agree', 'A deliberately much longer affiliation than the participant name'],
      [1, 'Disagree', 'Another affiliation whose width must not place the position chip'],
    ] as const) {
      const chip = getByText(position);
      const nameNode = names[index]!;
      const nameRow = nameNode.parentElement;

      expect(chip.parentElement).toBe(nameRow);
      expect(nameNode.nextElementSibling).toBe(chip);
      expect(nameRow?.nextElementSibling).toBe(getByText(affiliation));
      expect(nameNode.closest('button')?.className).toContain('items-center');
    }
  });

  it('keeps the position chip in the video playback surface', () => {
    const controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    mocks.controller = controller;

    const { container } = render(<DebateFeedPlayer debate={debate} active />);

    fireEvent.click(within(container).getByText('Agree'));
    expect(controller.togglePlayback).toHaveBeenCalledOnce();
  });

  /**
   * A test here covered an empty `position_label`, which typed non-null but arrived from geo-chat
   * and would have drawn a bare pill. The chip is named from `position` now — a non-null boolean —
   * so there is no label for the server to leave blank and the case is gone rather than untested.
   * What replaces it is the fixture above: a stale server label that must not reach the chip.
   */
  it('names the side itself rather than repeating the label geo-chat sent', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    const { queryByText, getByText } = within(container);

    expect(getByText('Agree')).not.toBeNull();
    expect(getByText('Disagree')).not.toBeNull();
    expect(queryByText('Verify')).toBeNull();
    expect(queryByText('Dispute')).toBeNull();
  });

  it('shows each participant byline below their name, clamped with the full line on hover', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    const description = 'Researcher exploring decentralized knowledge and collective intelligence.';
    mocks.bylines = new Map([
      [SPACE_1, 'Head of Product at Geo'],
      [SPACE_2, description],
    ]);

    const { getByTitle, getByText } = render(<DebateFeedPlayer debate={debate} active />);

    expect(getByText('Head of Product at Geo').hasAttribute('data-debate-byline')).toBe(true);
    expect(getByText(description).className).toContain('truncate');
    expect(getByTitle(description)).not.toBeNull();
  });

  it('names each speaker alone in the full-screen viewer, without the side or byline (GEO-3973)', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    mocks.bylines = new Map([[SPACE_1, 'Head of Product at Geo']]);

    const { container, queryByText } = render(<DebateFeedPlayer debate={debate} active chrome="viewer" />);

    expect(queryByText('Head of Product at Geo')).toBeNull();
    expect(container.querySelector('[data-debate-position-chip]')).toBeNull();
    const halves = [...container.querySelectorAll('[data-viewer-half]')].map(tile =>
      tile.getAttribute('data-viewer-half')
    );
    expect(halves.sort()).toEqual(['bottom', 'top']);
    expect(container.querySelectorAll('[data-viewer-identity]')).toHaveLength(2);
  });

  it('leaves no byline row when a participant has no affiliation or description', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });

    const { container } = render(<DebateFeedPlayer debate={debate} active />);

    expect(container.querySelector('[data-debate-byline]')).toBeNull();
  });
});

describe('poster stills (GEO-3280)', () => {
  const posters = { slot1: 'https://chat.test/still-1', slot2: 'https://chat.test/still-2' };

  it("paints each debater's still under their video before the recording has a frame", () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, posters });
    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    const stills = Array.from(container.querySelectorAll('img[data-debate-poster]'));
    expect(stills.map(img => img.getAttribute('src'))).toEqual([posters.slot1, posters.slot2]);
    // Under the video in the same button, so the video covers it once it has a frame.
    expect(stills[0].nextElementSibling?.tagName).toBe('VIDEO');
    // DOM order alone is not enough: an absolute still paints over a static video.
    expect(stills[0].nextElementSibling?.classList.contains('relative')).toBe(true);
    expect(stills[0].getAttribute('loading')).toBe('eager');
  });

  it('still shows the picture while the recording URL is being signed, instead of "Loading…"', () => {
    mocks.controller = controllerFixture({
      mutedByUser: true,
      turnSlot: 1,
      posters,
      urls: { slot1: null, slot2: null },
    });
    const { container, queryByText } = render(<DebateFeedPlayer debate={debate} active />);
    expect(container.querySelectorAll('img[data-debate-poster]')).toHaveLength(2);
    expect(queryByText('Loading…')).toBeNull();
  });

  it('keeps the plain placeholder for a debate with no stills', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, urls: { slot1: null, slot2: null } });
    const { container, queryAllByText } = render(<DebateFeedPlayer debate={debate} active />);
    expect(container.querySelector('img[data-debate-poster]')).toBeNull();
    expect(queryAllByText('Loading…')).toHaveLength(2);
  });

  it("fetches a far-away card's stills lazily", () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, posters });
    const { container } = render(<DebateFeedPlayer debate={debate} active={false} />);
    expect(container.querySelector('img[data-debate-poster]')?.getAttribute('loading')).toBe('lazy');
  });
});

describe('overlay variants', () => {
  it('removes inline claim cards while leaving claim details to the card action', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    mocks.ticker = {
      ...emptyTicker(),
      cardsBySlot: new Map([[1, [{}]]]),
    };

    const { queryByTestId } = render(<DebateFeedPlayer debate={debate} active reducedOverlays />);

    expect(queryByTestId('claim-stack')).toBeNull();
  });

  it('hides participant bylines in a compact debate card', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    mocks.bylines = new Map([
      [SPACE_1, 'Head of Product at Geo'],
      [SPACE_2, 'PhD student, Economics at Stanford'],
    ]);

    const { container } = render(<DebateFeedPlayer debate={debate} active reducedOverlays />);
    const { queryByText } = within(container);

    expect(queryByText('Head of Product at Geo')).toBeNull();
    expect(queryByText('PhD student, Economics at Stanford')).toBeNull();
  });

  it('shows subtitles only for an active, playing, muted compact debate', () => {
    const subtitle = 'A complete subtitle';
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, subtitle });
    const { queryByText, rerender } = render(<DebateFeedPlayer debate={debate} active reducedOverlays />);
    expect(queryByText(subtitle)).not.toBeNull();

    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, subtitle });
    rerender(<DebateFeedPlayer debate={debate} active reducedOverlays />);
    expect(queryByText(subtitle)).toBeNull();

    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, subtitle });
    rerender(<DebateFeedPlayer debate={debate} active reducedOverlays />);
    expect(queryByText(subtitle)).toBeNull();

    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, subtitle });
    rerender(<DebateFeedPlayer debate={debate} active={false} reducedOverlays />);
    expect(queryByText(subtitle)).toBeNull();

    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, subtitle });
    rerender(<DebateFeedPlayer debate={debate} active />);
    expect(queryByText(subtitle)).not.toBeNull();
  });

  it('preserves the current subtitle when a regular debate is paused or inactive', () => {
    const subtitle = 'The current regular-player subtitle';
    mocks.controller = controllerFixture({ mutedByUser: false, playing: false, turnSlot: 1, subtitle });
    const { queryByText, rerender } = render(<DebateFeedPlayer debate={debate} active />);
    expect(queryByText(subtitle)).not.toBeNull();

    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, subtitle });
    rerender(<DebateFeedPlayer debate={debate} active={false} />);
    expect(queryByText(subtitle)).not.toBeNull();
  });
});

/**
 * Per-turn audio is the `muted` flag: only the debater whose turn it is is audible, and the
 * viewer's own mute wins over both. Unchanged from master — an attempt to move this gate onto
 * `volume` was reverted, since Blink's effective mute is `muted || volume === 0`, so a listening
 * element at volume 0 is exactly as stoppable off screen as a muted one.
 */
describe('DebateFeedPlayer audio gating (GEO-2947)', () => {
  it('leaves only the speaking debater audible once the viewer un-mutes', () => {
    const { slot1, slot2 } = renderPlayer({ mutedByUser: false, turnSlot: 1 });

    expect(slot1.muted).toBe(false);
    expect(slot2.muted).toBe(true);
  });

  it('moves the mute with the turn', () => {
    const { slot1, slot2 } = renderPlayer({ mutedByUser: false, turnSlot: 2 });

    expect(slot1.muted).toBe(true);
    expect(slot2.muted).toBe(false);
  });

  it("honours the viewer's mute on both elements", () => {
    const { slot1, slot2 } = renderPlayer({ mutedByUser: true, turnSlot: 1 });

    expect(slot1.muted).toBe(true);
    expect(slot2.muted).toBe(true);
  });
  it("tells the viewer whose turn it is, for the speaker's larger pane", () => {
    const onSpeakerChange = vi.fn();
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 2 });
    render(<DebateFeedPlayer debate={debate} active onSpeakerChange={onSpeakerChange} />);
    expect(onSpeakerChange).toHaveBeenLastCalledWith(2);
  });
});

describe('the Unmute tap and iOS gesture activation (GEO-3115)', () => {
  /**
   * A running element that keeps its own `paused`, as a browser does: `pause()` stops it and
   * `play()` starts it again synchronously. `calls` is every pause/play, in order.
   */
  function running(video: HTMLVideoElement) {
    let paused = false;
    const calls: Array<'pause' | 'play'> = [];
    let settle: () => void = () => {};
    Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
    video.pause = () => {
      calls.push('pause');
      paused = true;
    };
    video.play = () => {
      calls.push('play');
      paused = false;
      return new Promise<void>(resolve => (settle = resolve));
    };
    return { calls, settle: () => settle() };
  }
  const muteButton = (video: HTMLVideoElement, name: 'Mute' | 'Unmute') =>
    within(video.closest('[data-debate-slot]') as HTMLElement).getByRole('button', { name });

  it('pauses and re-plays both recordings inside the Unmute tap, before any re-render', () => {
    const { slot1, slot2 } = renderPlayer({ mutedByUser: true, turnSlot: 1 });
    const one = running(slot1);
    const two = running(slot2);
    const controller = mocks.controller as ReturnType<typeof controllerFixture>;
    // The fixture's setter changes nothing, so anything seen here was done by the handler itself.
    const atTap: unknown[] = [];
    controller.setMutedByUser.mockImplementation(() =>
      atTap.push([[...one.calls], [...two.calls], slot1.muted, slot2.muted, slot1.paused, slot2.paused])
    );

    fireEvent.click(muteButton(slot1, 'Unmute'));

    // A real paused -> playing transition on each, no mute written (the listener stays muted), and
    // both left playing.
    expect(atTap).toEqual([[['pause', 'play'], ['pause', 'play'], true, true, false, false]]);
    expect(controller.togglePlayback).not.toHaveBeenCalled();
    expect(
      within(slot1.closest('[data-debate-slot]') as HTMLElement).getByRole('button', { name: 'Pause debate' })
    ).toBeTruthy();
  });

  it('records the elements the Unmute tap unlocked, so the next card the pool hands them to has sound (GEO-3594)', () => {
    const { slot1, slot2 } = renderPlayer({ mutedByUser: true, turnSlot: 1 });
    running(slot1);
    running(slot2);

    fireEvent.click(muteButton(slot1, 'Unmute'));

    expect(isGestureVideoUnlocked(slot1)).toBe(true);
    expect(isGestureVideoUnlocked(slot2)).toBe(true);
  });

  it('holds the pause events it causes from the playback tick, then ticks once the plays settle', async () => {
    const { slot1, slot2 } = renderPlayer({ mutedByUser: true, turnSlot: 1 });
    const one = running(slot1);
    const two = running(slot2);
    const controller = mocks.controller as ReturnType<typeof controllerFixture>;

    fireEvent.click(muteButton(slot1, 'Unmute'));
    act(() => {
      slot1.dispatchEvent(new Event('pause'));
      slot2.dispatchEvent(new Event('pause'));
    });
    expect(controller.onPlaybackTick).not.toHaveBeenCalled();

    await act(async () => {
      one.settle();
      two.settle();
    });
    expect(controller.onPlaybackTick).toHaveBeenCalledTimes(1);

    // Outside an activation a pause is the ordinary tick again.
    act(() => void slot1.dispatchEvent(new Event('pause')));
    expect(controller.onPlaybackTick).toHaveBeenCalledTimes(2);
  });

  it('starts nothing when the pair is paused', () => {
    const { slot1, slot2 } = renderPlayer({ mutedByUser: true, turnSlot: 1, playing: false });
    const one = running(slot1);
    const two = running(slot2);
    slot1.pause();
    slot2.pause();
    one.calls.length = 0;
    two.calls.length = 0;

    fireEvent.click(muteButton(slot1, 'Unmute'));

    expect(one.calls).toEqual([]);
    expect(two.calls).toEqual([]);
  });

  it('touches neither element on Mute, and mutes both', () => {
    const { slot1, slot2, update } = renderPlayer({ mutedByUser: false, turnSlot: 1 });
    const one = running(slot1);
    const two = running(slot2);

    fireEvent.click(muteButton(slot1, 'Mute'));
    expect(one.calls).toEqual([]);
    expect(two.calls).toEqual([]);

    update({ mutedByUser: true, turnSlot: 1 });
    expect(slot1.muted).toBe(true);
    expect(slot2.muted).toBe(true);
  });

  it('still moves the mute with the turn after an unmute', () => {
    const { slot1, slot2, update } = renderPlayer({ mutedByUser: true, turnSlot: 1 });
    running(slot1);
    running(slot2);

    fireEvent.click(muteButton(slot1, 'Unmute'));
    update({ mutedByUser: false, turnSlot: 1 });
    expect([slot1.muted, slot2.muted]).toEqual([false, true]);

    update({ mutedByUser: false, turnSlot: 2 });
    expect([slot1.muted, slot2.muted]).toEqual([true, false]);
  });
});

describe('DebateFeedPlayer repairs a mute made behind React (GEO-2947)', () => {
  it('re-asserts the rendered mute once the resume is over', () => {
    const { slot1, update } = renderPlayer({ mutedByUser: false, turnSlot: 1, isResuming: true });

    // What the fallback does to the speaking element mid-retry, behind React's back.
    slot1.muted = true;
    expect(slot1.muted).toBe(true);

    update({ mutedByUser: false, turnSlot: 1, isResuming: false });

    expect(slot1.muted).toBe(false);
  });

  /** And it must not do it *during* the retry — that would block the play it is waiting on. */
  it('leaves the mute alone while the resume is still confirming', () => {
    const { slot1, update } = renderPlayer({ mutedByUser: false, turnSlot: 1, isResuming: true });

    slot1.muted = true;
    // A tick mid-attempt: the turn moves, so the component re-renders and the effect re-runs.
    update({ mutedByUser: false, turnSlot: 2, isResuming: true });

    expect(slot1.muted).toBe(true);
  });

  /** A mute the viewer made during the attempt wins — it is the rendered truth by then. */
  it('repairs to the newer preference, not the one the attempt started with', () => {
    const { slot1, slot2, update } = renderPlayer({ mutedByUser: false, turnSlot: 1, isResuming: true });

    slot1.muted = true;
    slot2.muted = true;
    update({ mutedByUser: true, turnSlot: 1, isResuming: false });

    expect(slot1.muted).toBe(true);
    expect(slot2.muted).toBe(true);
  });
});

describe('DebateFeedPlayer media release (GEO-2963)', () => {
  it('restores both sources after the Strict Mode cleanup rehearsal', () => {
    const { slot1, slot2 } = renderPlayer({ mutedByUser: true, turnSlot: 1 }, true);

    expect(slot1.getAttribute('src')).toBe('https://cdn.test/slot1.webm');
    expect(slot2.getAttribute('src')).toBe('https://cdn.test/slot2.webm');
  });

  it('pauses, detaches, and resets both video elements on unmount', () => {
    const pause = vi.mocked(HTMLMediaElement.prototype.pause);
    const load = vi.mocked(HTMLMediaElement.prototype.load);
    const { slot1, slot2, unmount } = renderPlayer({ mutedByUser: true, turnSlot: 1 });

    expect(slot1.getAttribute('src')).toBe('https://cdn.test/slot1.webm');
    expect(slot2.getAttribute('src')).toBe('https://cdn.test/slot2.webm');

    unmount();

    expect(pause).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenCalledTimes(2);
    expect(slot1.hasAttribute('src')).toBe(false);
    expect(slot2.hasAttribute('src')).toBe(false);
  });
});

describe('DebateFeedPlayer releaseMedia (GEO-3067)', () => {
  it('releases both videos while held back and re-attaches the same URLs on return', () => {
    const load = vi.mocked(HTMLMediaElement.prototype.load);
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    const { container, rerender } = render(<DebateFeedPlayer debate={debate} active={false} />);
    const [slot1, slot2] = Array.from(container.querySelectorAll('video'));

    rerender(<DebateFeedPlayer debate={debate} active={false} releaseMedia />);

    expect(container.querySelectorAll('video')).toHaveLength(0);
    expect(load).toHaveBeenCalledTimes(2);
    expect(slot1.hasAttribute('src')).toBe(false);
    expect(slot2.hasAttribute('src')).toBe(false);

    rerender(<DebateFeedPlayer debate={debate} active={false} />);

    const sources = Array.from(container.querySelectorAll('video')).map(video => video.getAttribute('src'));
    expect(sources).toEqual(['https://cdn.test/slot1.webm', 'https://cdn.test/slot2.webm']);
  });
});

/**
 * A refused autoplay has to reach the screen (GEO-2978).
 *
 * Three fixes went in without the control ever appearing, and every attempt to
 * check it went through a browser — which measured the hero carousel at the top
 * of Explore rather than a debate card, twice. This asks the component
 * directly: given a controller that says the browser refused, is there
 * something to tap?
 */
describe('a refused autoplay', () => {
  it('shows the play control', () => {
    const { container } = (() => {
      mocks.controller = controllerFixture({
        mutedByUser: true,
        turnSlot: 1,
        autoplayBlocked: true,
        playing: false,
      });
      return render(<DebateFeedPlayer debate={{ id: 'debate-1' } as unknown as Debate} active />);
    })();

    expect(container.querySelector('[data-debate-watch-prompt]')).not.toBeNull();
  });

  it('shows nothing extra while playback is running normally', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    const { container } = render(<DebateFeedPlayer debate={{ id: 'debate-1' } as unknown as Debate} active />);

    expect(container.querySelector('[aria-label="Resume debate"]')).toBeNull();
    expect(container.querySelector('[data-debate-watch-prompt]')).toBeNull();
  });
});

describe('ended playback', () => {
  it('centers one replay button over a compact tile, which has no room for the end card', () => {
    const controller = controllerFixture({
      mutedByUser: true,
      turnSlot: 1,
      playing: false,
      playbackEnded: true,
    });
    mocks.controller = controller;
    const { getByRole } = render(<DebateFeedPlayer debate={debate} active reducedOverlays />);

    const replayButton = getByRole('button', { name: 'Replay debate' });
    expect([...replayButton.classList]).toEqual(
      expect.arrayContaining(['top-1/2', 'left-1/2', '-translate-x-1/2', '-translate-y-1/2'])
    );

    fireEvent.click(replayButton);
    expect(controller.playFromStart).toHaveBeenCalledTimes(1);
  });
});

/**
 * The backlog opens on keyboard focus and stays open until focus leaves — a latch, because the
 * corner has to survive a keyboard moving between the cards inside it.
 *
 * Nothing releases that latch if the stack is taken away while the keyboard is in it. A removed
 * element fires no `blur`, so the stack's own handler — the only thing that ever reports focus
 * gone — never runs; see the ticker's suite, which asserts exactly that absence. The stack goes
 * when the debate ends, when the tile scrolls out of the preload window, and when a debate has
 * nothing to show yet, so this is ordinary rather than exotic.
 *
 * `pinnedSlot` is the same shape on a touch screen, where the only other release is a
 * `pointerleave` that early-returns on anything but a mouse.
 */
describe('a backlog latch outliving its stack', () => {
  const withCardsForSlot1 = () => ({
    ...emptyTicker(),
    // The stack is mocked, so only the length is read.
    cardsBySlot: new Map([[1, [{}]]]),
  });

  const renderAt = (playbackEnded: boolean) => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playbackEnded });
    return <DebateFeedPlayer debate={debate} active />;
  };

  const lastOpen = () => mocks.stackOpens[mocks.stackOpens.length - 1];

  /** Scoped to this render's own container: the suite has no cleanup between tests. */
  const stackIn = (container: HTMLElement) => container.querySelector('[data-testid="claim-stack"]');

  it('closes the corner again once the stack it was holding has gone', () => {
    mocks.ticker = withCardsForSlot1();
    const { container, rerender } = render(renderAt(false));

    // A keyboard tabs in and the corner opens into the backlog.
    fireEvent.click(stackIn(container) as HTMLElement);
    expect(lastOpen()).toBe(true);

    // The debate ends. The stack unmounts without ever reporting that focus left it.
    rerender(renderAt(true));
    expect(stackIn(container)).toBeNull();

    // Replay. The corner has no keyboard and no pointer in it, so it starts closed.
    rerender(renderAt(false));
    expect(lastOpen()).toBe(false);
  });

  /**
   * GEO-3114. On a small player the opened list is a sheet: as wide as the live card and pinned
   * below the tile's top controls, so a claim prints whole. Behind `@max-md:` only, so the wide
   * panel's 45%/62% column is untouched — and only while open, so the live card keeps the corner.
   */
  it('turns the opened corner into a sheet on a small panel, and only the opened one', () => {
    mocks.ticker = withCardsForSlot1();
    const { container } = render(renderAt(false));
    const corner = () => container.querySelector('[data-claim-corner]') as HTMLElement;

    const classes = () => [...corner().classList];

    expect(classes()).not.toContain('@max-md:top-14');
    expect(classes()).toContain('w-[calc(100%-1.75rem)]');

    fireEvent.click(stackIn(container) as HTMLElement);

    expect(classes()).toEqual(
      expect.arrayContaining(['w-[45%]', '@min-md:md:w-[62%]', '@max-md:top-14', '@max-md:w-[calc(100%-1.75rem)]'])
    );
  });

  // The same latch, released by the same cleanup: a tile scrolled out of the preload window empties
  // the ticker, which takes the stack with it.
  it('closes the corner when the ticker empties rather than the debate ending', () => {
    mocks.ticker = withCardsForSlot1();
    const { container, rerender } = render(renderAt(false));

    fireEvent.click(stackIn(container) as HTMLElement);
    expect(lastOpen()).toBe(true);

    mocks.ticker = emptyTicker();
    rerender(renderAt(false));
    expect(stackIn(container)).toBeNull();

    mocks.ticker = withCardsForSlot1();
    rerender(renderAt(false));
    expect(lastOpen()).toBe(false);
  });
});

/**
 * GEO-2985. Chrome gives up on one of the two cue-less WebM recordings — `error.code === 2`,
 * `FFmpegDemuxer: demuxer seek failed` — after the element has sat in the explore feed's
 * look-ahead preload long enough for the browser to suspend its fetch and resume it. A `<video>`
 * that reports an error is finished: nothing retries it, it paints nothing, and the debate plays
 * on in the other tile with that debater simply absent. That is the reported "one debater's video
 * never loads in the explore feed, while the same debate is fine full screen".
 */
describe('a recording whose pipeline dies is rebuilt (GEO-2985)', () => {
  const controller = () => mocks.controller as ReturnType<typeof controllerFixture>;

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /**
   * `active` defaults on. The tests about `preload` itself pass it off: an active card buffers its
   * recordings anyway (GEO-2965), which would hide whether the rebuild raised anything — and the
   * look-ahead card, which is not active, is where this failure was observed.
   */
  function renderPair({ active = true }: { active?: boolean } = {}) {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 2 });
    const { container, rerender } = render(<DebateFeedPlayer debate={debate} active={active} />);
    const [slot1, slot2] = Array.from(container.querySelectorAll('video'));
    /** Hand the pair different URLs — or none, which is how a new recording arrives. */
    const hand = (urls: { slot1: string | null; slot2: string | null }) => {
      mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 2, urls });
      rerender(<DebateFeedPlayer debate={debate} active={active} />);
    };
    return {
      slot1,
      slot2,
      container,
      hand,
      /** What `refreshSlotUrl` does to this tile: the same recording, signed again. */
      resign: (url: string) => hand({ slot1: url, slot2: 'https://cdn.test/slot2.webm' }),
    };
  }

  /** The control an exhausted tile offers, if it is offering one. */
  const retryButton = (container: HTMLElement) =>
    container.querySelector<HTMLButtonElement>('[aria-label^="Retry"][aria-label$="video"]');

  it('re-attaches the source and asks the controller to put it back in step', () => {
    const { slot1 } = renderPair();
    const src = slot1.getAttribute('src');

    fireEvent.error(slot1);
    // Spaced rather than immediate, so a transient failure has a chance to be over.
    expect(controller().resyncSlot).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(500));

    // `load()` alone cannot revive an element holding a MediaError — resource selection would run
    // against the src it already has. Detaching first is what makes this a new fetch.
    expect(slot1.getAttribute('src')).toBe(src);
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalled();
    expect(controller().resyncSlot).toHaveBeenCalledWith(1);
  });

  /**
   * The rebuild's other half, and the half that makes it work at all.
   *
   * `preload="metadata"` is what kills these recordings: MediaRecorder WebM carries no duration
   * and no cues, so the demuxer seeks to find the length, and metadata mode has already stopped
   * fetching by then. A rebuild that keeps it therefore fails identically every time — which is a
   * whole budget spent, a URL re-signed for nothing, and a tile that ends up saying the recording
   * did not load while the same recording plays fine on a page that autoplays it.
   */
  it('raises preload past the mode that killed the pipeline', () => {
    const { slot1, slot2 } = renderPair({ active: false });
    expect(slot1.preload).toBe('metadata');

    fireEvent.error(slot1);
    act(() => vi.advanceTimersByTime(500));

    expect(slot1.preload).toBe('auto');
    // The tile that is fine keeps the cheap fetch. Several of these are mounted at once.
    expect(slot2.preload).toBe('metadata');
  });

  /**
   * And raised with the re-fetch, not somewhere later.
   *
   * What the recording actually needs is the raise landing before the new fetch has got far enough
   * to fail again, and Chrome is looser about that than the spec's wording suggests: measured
   * against the 89MB slot-1 recording, raising it *after* both `load()` calls still recovers, and
   * so does deferring it by a task. Deferring it by 500ms does not — `error.code === 2` comes
   * straight back, exactly as when nothing raises it at all.
   *
   * That is a window, not a rule, and a window is not something to leave a fix sitting inside. So
   * what is pinned here is the position with margin — in the same breath as the re-fetch — by
   * watching the property at the instant each `load()` runs. It is deliberately stricter than the
   * browser demands: nothing wants the raise anywhere else, and the failure it guards against
   * (the raise drifting into an effect or a timer, where `exhausted` once put it) leaves every
   * end-state assertion green.
   */
  it('raises preload in the same breath as the rebuild re-fetches', () => {
    const { slot1 } = renderPair();
    const preloadAtLoad: string[] = [];
    vi.mocked(HTMLMediaElement.prototype.load).mockImplementation(function (this: HTMLMediaElement) {
      preloadAtLoad.push(this.preload);
    });

    fireEvent.error(slot1);
    act(() => vi.advanceTimersByTime(500));

    // Both of them: `reattachVideoSource` detaches and re-loads before it re-attaches and re-loads.
    expect(preloadAtLoad.length).toBeGreaterThan(0);
    expect(preloadAtLoad).toEqual(preloadAtLoad.map(() => 'auto'));
  });

  /**
   * The re-signed URL keeps it. `onExhausted` re-signs the recording that has just failed every
   * rebuild it was allowed under `metadata`, so handing the fresh URL that same mode would spend
   * an attempt and a multi-megabyte load proving the point a second time.
   */
  it('keeps the raised preload across a re-signed URL', () => {
    const { slot1, resign, container } = renderPair();

    fireEvent.error(slot1);
    act(() => vi.advanceTimersByTime(500));
    expect(slot1.preload).toBe('auto');

    resign('https://cdn.test/slot1-resigned.webm');

    const [resigned] = Array.from(container.querySelectorAll('video'));
    expect(resigned).toBe(slot1);
    expect(resigned.preload).toBe('auto');
  });

  /**
   * And a genuinely different recording gets the light fetch back without anything here putting it
   * back, which is what makes the escalation per-source rather than per-tile.
   *
   * `useDebatePlayback` blanks both URLs before fetching a new pair, so the element the raised
   * `preload` was written on is gone by the time the new recording has a URL, and React builds its
   * replacement from the JSX default. Pinned because the blanking pass is load-bearing from over
   * here and reads like a mere loading state from over there.
   */
  it('starts a different recording from a fresh element', () => {
    const { slot1, hand, container } = renderPair({ active: false });

    fireEvent.error(slot1);
    act(() => vi.advanceTimersByTime(500));
    expect(slot1.preload).toBe('auto');

    hand({ slot1: null, slot2: null });
    expect(container.querySelectorAll('video')).toHaveLength(0);

    hand({ slot1: 'https://cdn.test/other1.webm', slot2: 'https://cdn.test/other2.webm' });
    const [next] = Array.from(container.querySelectorAll('video'));
    expect(next).not.toBe(slot1);
    expect(next.preload).toBe('metadata');
  });

  it('repairs each tile independently', () => {
    const { slot2 } = renderPair();

    fireEvent.error(slot2);
    act(() => vi.advanceTimersByTime(500));

    expect(controller().resyncSlot).toHaveBeenCalledWith(2);
    expect(controller().resyncSlot).toHaveBeenCalledTimes(1);
  });

  // A genuinely unreadable source answers every rebuild with another error. Unbounded, that is a
  // tile re-fetching a multi-megabyte recording forever — worse than the blank tile it replaces.
  it('gives up after a bounded number of attempts', () => {
    const { slot1 } = renderPair();

    for (let attempt = 0; attempt < 6; attempt++) {
      fireEvent.error(slot1);
      act(() => vi.advanceTimersByTime(2_000));
    }

    expect(controller().resyncSlot).toHaveBeenCalledTimes(3);
  });

  /**
   * `error.code === 2` covers a dead URL as well as a dead pipeline, and every rebuild re-fetches
   * the same bytes from the same signature — so the budget running out is the moment to ask
   * whether the signature is what expired, rather than the moment to give up.
   */
  it('escalates to a freshly signed URL once the budget is spent', () => {
    const { slot1 } = renderPair();

    const exhaust = () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        fireEvent.error(slot1);
        act(() => vi.advanceTimersByTime(2_000));
      }
    };
    exhaust();

    expect(controller().refreshSlotUrl).toHaveBeenCalledWith(1);
    expect(controller().refreshSlotUrl).toHaveBeenCalledTimes(1);

    // And it stays one ask. `load()` on a dead source answers with another `error`, so without a
    // bound here the tile would re-ask on every one of them and lean on the hook's ceiling to
    // absorb it.
    exhaust();
    expect(controller().refreshSlotUrl).toHaveBeenCalledTimes(1);
  });

  it('spends a fresh budget on the re-signed recording', () => {
    const { slot1, resign } = renderPair();

    for (let attempt = 0; attempt < 4; attempt++) {
      fireEvent.error(slot1);
      act(() => vi.advanceTimersByTime(2_000));
    }
    expect(controller().resyncSlot).toHaveBeenCalledTimes(3);

    resign('https://cdn.test/slot1-resigned.webm');
    fireEvent.error(slot1);
    act(() => vi.advanceTimersByTime(500));

    expect(controller().resyncSlot).toHaveBeenCalledWith(1);
  });

  /**
   * Before the rebuild existed this state was undetectable, so saying nothing was the only option.
   * It is detected now, and a blank half of a playing debate that accounts for itself in no way is
   * the report that opened this ticket.
   */
  it('offers the viewer a retry once it has run out of its own', () => {
    const { slot1, container } = renderPair();
    expect(retryButton(container)).toBeNull();

    for (let attempt = 0; attempt < 4; attempt++) {
      fireEvent.error(slot1);
      act(() => vi.advanceTimersByTime(2_000));
    }

    const retry = retryButton(container);
    expect(retry).not.toBeNull();
    expect(container.textContent).toContain('This recording didn’t load');

    act(() => {
      fireEvent.click(retry as HTMLButtonElement);
      vi.advanceTimersByTime(2_000);
    });

    // A person asking is worth a fresh budget, and the tile goes back to showing the recording.
    expect(controller().resyncSlot).toHaveBeenCalledTimes(4);
    expect(retryButton(container)).toBeNull();
  });

  it('does not offer it over a recording that repaired itself', () => {
    const { slot1, container } = renderPair();

    fireEvent.error(slot1);
    act(() => vi.advanceTimersByTime(500));

    expect(retryButton(container)).toBeNull();
  });

  // `load()` itself can fire `error` again before the first repair has finished, and each of
  // those must not book its own rebuild.
  it('does not stack repairs while one is pending', () => {
    const { slot1 } = renderPair();

    fireEvent.error(slot1);
    fireEvent.error(slot1);
    fireEvent.error(slot1);
    act(() => vi.advanceTimersByTime(2_000));

    expect(controller().resyncSlot).toHaveBeenCalledTimes(1);
  });

  // The feed keys its cards by claim, so a re-rank hands a different debate to the same tile. A
  // repair booked for the recording that has just been replaced must not touch the new one.
  it('drops a pending repair when the tile is handed a different recording', () => {
    const { slot1 } = renderPair();

    fireEvent.error(slot1);
    slot1.setAttribute('src', 'https://cdn.test/another.webm');
    act(() => vi.advanceTimersByTime(2_000));

    expect(controller().resyncSlot).not.toHaveBeenCalled();
  });
});

/**
 * A link that named a moment — the timecode on a claim extracted from this debate — and the one
 * chance the player gets to honour it.
 *
 * Three things have to hold at once, and they pull against each other. The seek cannot fire on mount,
 * because before the media is seekable the element drops it and the reader lands at zero. It cannot
 * fire more than once, because the feed re-renders and re-activates cards as the viewer scrolls, and
 * a second seek would yank the playhead back to where the link pointed after they had moved it
 * themselves. And it has to fire again for a different debate, because the same mounted card is
 * reused as the feed scrolls from one to the next.
 */
describe('a seek asked for by the link that brought the reader here', () => {
  function renderWithSeek(initialSeekSeconds: number | null, { ready = true }: { ready?: boolean } = {}) {
    // One recorder, but a *fresh* function identity on every render — which is what the controller
    // hook hands back, and what makes the effect re-run. An identity held stable across renders
    // would keep the effect from running a second time at all, so the latch under test would never
    // be asked to do anything and the test would pass against no latch whatsoever.
    const seeks: number[] = [];
    const makeSeek = () => vi.fn((seconds: number) => void seeks.push(seconds));

    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, ready, seekBoth: makeSeek() });
    const view = render(<DebateFeedPlayer debate={debate} active initialSeekSeconds={initialSeekSeconds} />);

    return {
      seeks,
      /** Re-render as the feed does, optionally with the media now seekable or a different debate. */
      update(next: { ready?: boolean; active?: boolean; debateId?: string; seekSeconds?: number | null } = {}) {
        mocks.controller = controllerFixture({
          mutedByUser: true,
          turnSlot: 1,
          ready: next.ready ?? ready,
          seekBoth: makeSeek(),
        });
        view.rerender(
          <DebateFeedPlayer
            debate={next.debateId == null ? debate : ({ ...debate, id: next.debateId } as typeof debate)}
            active={next.active ?? true}
            initialSeekSeconds={'seekSeconds' in next ? next.seekSeconds : initialSeekSeconds}
          />
        );
      },
    };
  }

  it('waits for the media to be seekable rather than firing on mount', () => {
    const player = renderWithSeek(124, { ready: false });

    expect(player.seeks).toEqual([]);

    player.update({ ready: true });

    expect(player.seeks).toEqual([124]);
  });

  it('fires once, and not again when the card re-renders or is scrolled back to', () => {
    const player = renderWithSeek(124);

    expect(player.seeks).toEqual([124]);

    player.update();
    // Out of view and back again, which is what scrolling past a card and returning to it looks like.
    player.update({ active: false });
    player.update({ active: true });

    expect(player.seeks).toEqual([124]);
  });

  it('fires again for a different debate, because the same card is reused down the feed', () => {
    const player = renderWithSeek(124);
    expect(player.seeks).toEqual([124]);

    player.update({ debateId: 'debate-2' });

    expect(player.seeks).toEqual([124, 124]);
  });

  /**
   * Two claims extracted from one debate carry two timecodes, and following one after the other is a
   * client-side navigation: `initialSeekSeconds` changes and this card is not remounted. Latched on the
   * debate alone, the second timecode did nothing at all.
   */
  it('fires again for a different moment in the same debate', () => {
    const player = renderWithSeek(124);
    expect(player.seeks).toEqual([124]);

    player.update({ seekSeconds: 500 });

    expect(player.seeks).toEqual([124, 500]);
  });

  it('still does not re-seek when the same moment is asked for again', () => {
    const player = renderWithSeek(124);

    player.update({ seekSeconds: 124 });
    player.update();

    expect(player.seeks).toEqual([124]);
  });

  /**
   * A timecode, then none, then the same timecode again is a new request for that moment — it is what
   * browser Back produces after following a link and then a plain one. The latch kept the first request
   * through the gap, so the return matched it and the player never seeked.
   */
  it('seeks again for the same moment once the timecode has gone and come back', () => {
    const player = renderWithSeek(124);
    expect(player.seeks).toEqual([124]);

    player.update({ seekSeconds: null });
    expect(player.seeks).toEqual([124]);

    player.update({ seekSeconds: 124 });
    expect(player.seeks).toEqual([124, 124]);
  });

  // Letting go of the latch is for a missing timecode only. A render that is merely not ready must not
  // clear it, or the same request would fire twice across a buffering stall.
  it('does not let go of the latch just because the media is not ready', () => {
    const player = renderWithSeek(124);

    player.update({ ready: false });
    player.update({ ready: true });

    expect(player.seeks).toEqual([124]);
  });

  it('does nothing at all when the link named no moment', () => {
    const player = renderWithSeek(null);

    player.update();

    expect(player.seeks).toEqual([]);
  });
});

describe('resuming where this browser left a debate', () => {
  function renderResumable({
    initialSeekSeconds = null,
    ready = true,
    releaseMedia = false,
    playheadSeconds = 5,
    playing = true,
    timelineSeconds = 120,
    active = true,
    playbackEnded = false,
    autoplayBlocked = false,
    holdFullPlayback = false,
    measure = true,
    onPlaybackRequest,
  }: {
    active?: boolean;
    holdFullPlayback?: boolean;
    measure?: boolean;
    playbackEnded?: boolean;
    autoplayBlocked?: boolean;
    onPlaybackRequest?: () => void;
    initialSeekSeconds?: number | null;
    ready?: boolean;
    releaseMedia?: boolean;
    playheadSeconds?: number;
    playing?: boolean;
    timelineSeconds?: number;
  } = {}) {
    const seeks: number[] = [];
    const makeSeek = () => vi.fn((seconds: number) => void seeks.push(seconds));
    let props = {
      initialSeekSeconds,
      ready,
      releaseMedia,
      playheadSeconds,
      playing,
      timelineSeconds,
      active,
      playbackEnded,
      autoplayBlocked,
      debateId: debate.id,
    };

    const element = () => (
      <DebateFeedPlayer
        debate={props.debateId === debate.id ? debate : ({ ...debate, id: props.debateId } as typeof debate)}
        active={props.active}
        onPlaybackRequest={onPlaybackRequest}
        releaseMedia={props.releaseMedia}
        initialSeekSeconds={props.initialSeekSeconds}
        holdFullPlayback={holdFullPlayback}
        measure={measure}
      />
    );
    const fixture = () =>
      controllerFixture({
        mutedByUser: true,
        turnSlot: 1,
        ready: props.ready,
        playing: props.playing,
        playheadSeconds: props.playheadSeconds,
        timelineSeconds: props.timelineSeconds,
        playbackEnded: props.playbackEnded,
        autoplayBlocked: props.autoplayBlocked,
        seekBoth: makeSeek(),
      });

    mocks.controller = fixture();
    const view = render(element());

    return {
      seeks,
      controller: () => mocks.controller as ReturnType<typeof controllerFixture>,
      update(next: Partial<typeof props> = {}) {
        props = { ...props, ...next };
        mocks.controller = fixture();
        view.rerender(element());
      },
      unmount: view.unmount,
    };
  }

  const startOver = () => screen.queryByRole('button', { name: 'Start over' });

  it('opens a debate watched part of the way a few seconds before where the viewer stopped', () => {
    rememberDebatePosition(debate.id, 80, 120);

    const player = renderResumable();

    expect(player.seeks).toEqual([75]);
    expect(startOver()).not.toBeNull();
  });

  it('starts a debate never watched at the beginning, with no Start over', () => {
    const player = renderResumable();

    expect(player.seeks).toEqual([]);
    expect(startOver()).toBeNull();
  });

  it('waits for the recordings to be signed, without saving over the position it waits for', () => {
    rememberDebatePosition(debate.id, 80, 120);
    const player = renderResumable({ ready: false });
    expect(player.seeks).toEqual([]);
    expect(readDebateResumeSeconds(debate.id)).toBe(75);

    player.update({ ready: true });
    expect(player.seeks).toEqual([75]);
  });

  it('seeks a held card to its saved position before its videos attach', () => {
    getDefaultStore().set(feedFullPlaybackStartedAtom, false);
    try {
      rememberDebatePosition(debate.id, 80, 120);
      const player = renderResumable({ playing: false, holdFullPlayback: true });

      expect(document.querySelectorAll('video')).toHaveLength(0);
      expect(player.seeks).toEqual([75]);

      fireEvent.click(screen.getByRole('button', { name: 'Play debate' }));

      expect(document.querySelectorAll('video')).toHaveLength(2);
      expect(player.seeks).toEqual([75]);
    } finally {
      getDefaultStore().set(feedFullPlaybackStartedAtom, false);
    }
  });

  it("waits for the debate's length before resuming", () => {
    rememberDebatePosition(debate.id, 80, 120);
    const player = renderResumable({ timelineSeconds: 0 });

    expect(player.seeks).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Start over' })).toBeNull();
    // Playing from 0 while it waits must not forget the position either.
    player.update({ playheadSeconds: 8, playing: false });
    expect(readDebateResumeSeconds(debate.id)).toBe(75);

    player.update({ timelineSeconds: 120 });
    expect(player.seeks).toEqual([75]);
    expect(screen.queryByRole('button', { name: 'Start over' })).not.toBeNull();
  });

  it('does not chase its own saves back while the debate plays on', () => {
    rememberDebatePosition(debate.id, 80, 120);
    const player = renderResumable({ playheadSeconds: 75 });

    // Each of these is saved, so a resume read live would seek again every few seconds.
    for (const seconds of [76, 82, 90, 101]) player.update({ playheadSeconds: seconds });

    expect(player.seeks).toEqual([75]);
    expect(readDebateResumeSeconds(debate.id)).toBe(96);
  });

  it('lets a link that named a moment win, and does not resume once that link is dropped', () => {
    rememberDebatePosition(debate.id, 80, 120);
    const player = renderResumable({ initialSeekSeconds: 30 });

    expect(player.seeks).toEqual([30]);
    expect(startOver()).toBeNull();

    // Browser Back to the same debate without `?t=`: the viewer is already where the link put them.
    player.update({ initialSeekSeconds: null });
    expect(player.seeks).toEqual([30]);
  });

  it('reads its own position for a different debate on the same card', () => {
    rememberDebatePosition(debate.id, 80, 120);
    rememberDebatePosition('debate-2', 50, 120);
    const player = renderResumable({ playing: false });

    player.update({ debateId: 'debate-2' });

    expect(player.seeks).toEqual([75, 45]);
  });

  it('Start over plays from the beginning and forgets the position', () => {
    rememberDebatePosition(debate.id, 80, 120);
    const player = renderResumable({ playing: false });

    fireEvent.click(startOver()!);

    expect(player.controller().playFromStart).toHaveBeenCalledOnce();
    expect(readDebateResumeSeconds(debate.id)).toBeNull();
    expect(startOver()).toBeNull();
  });

  it('Start over on a card that does not hold playback asks for it, and starts over once handed it', () => {
    rememberDebatePosition(debate.id, 80, 120);
    const onPlaybackRequest = vi.fn();
    const player = renderResumable({ active: false, playing: false, onPlaybackRequest });

    fireEvent.click(startOver()!);

    // Playing now would run beside the card that holds playback, then be paused by it.
    expect(onPlaybackRequest).toHaveBeenCalledOnce();
    expect(player.controller().playFromStart).not.toHaveBeenCalled();
    expect(readDebateResumeSeconds(debate.id)).toBe(75);
    expect(startOver()).not.toBeNull();

    player.update({ active: true });

    expect(player.controller().playFromStart).toHaveBeenCalledOnce();
    expect(readDebateResumeSeconds(debate.id)).toBeNull();
    expect(startOver()).toBeNull();
  });

  it('leaves a refused card to the Watch the debate prompt, and offers Start over once it plays', () => {
    rememberDebatePosition(debate.id, 80, 120);
    const player = renderResumable({ playing: false, autoplayBlocked: true });
    const prompt = document.querySelector<HTMLElement>('[data-debate-watch-prompt]');

    expect(prompt).not.toBeNull();
    expect(startOver()).toBeNull();

    fireEvent.click(prompt!);
    expect(player.controller().togglePlayback).toHaveBeenCalledOnce();
    player.update({ playing: true, autoplayBlocked: false });

    expect(document.querySelector('[data-debate-watch-prompt]')).toBeNull();
    expect(startOver()).not.toBeNull();
  });

  it('drops a held Start over once the card moves to another debate', () => {
    rememberDebatePosition(debate.id, 80, 120);
    const player = renderResumable({ active: false, playing: false, onPlaybackRequest: vi.fn() });
    fireEvent.click(startOver()!);

    player.update({ debateId: 'debate-2' });
    player.update({ active: true });

    expect(player.controller().playFromStart).not.toHaveBeenCalled();
    expect(readDebateResumeSeconds(debate.id)).toBe(75);
  });

  it('drops a held Start over once the debate ends', () => {
    rememberDebatePosition(debate.id, 80, 120);
    const player = renderResumable({ active: false, playing: false, onPlaybackRequest: vi.fn() });
    fireEvent.click(startOver()!);

    player.update({ playbackEnded: true });
    player.update({ active: true });

    expect(player.controller().playFromStart).not.toHaveBeenCalled();
  });

  it('saves where the viewer stopped when they pause', () => {
    const player = renderResumable({ playheadSeconds: 40 });
    player.update({ playheadSeconds: 43 });
    expect(readDebateResumeSeconds(debate.id)).toBe(35);

    // Under the save interval while playing; written once playback stops.
    player.update({ playheadSeconds: 43, playing: false });
    expect(readDebateResumeSeconds(debate.id)).toBe(38);
  });

  it('saves where the viewer stopped when the player goes away', () => {
    const player = renderResumable({ playheadSeconds: 40 });
    player.update({ playheadSeconds: 44 });

    player.unmount();

    expect(readDebateResumeSeconds(debate.id)).toBe(39);
  });

  it('saves nothing for a viewer who watched only the first few seconds', () => {
    const player = renderResumable({ playheadSeconds: 3 });
    player.update({ playheadSeconds: 12, playing: false });

    expect(readDebateResumeSeconds(debate.id)).toBeNull();
  });

  it('forgets the position once the debate is finished', () => {
    rememberDebatePosition(debate.id, 80, 120);
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, playbackEnded: true });

    render(<DebateFeedPlayer debate={debate} active />);

    expect(readDebateResumeSeconds(debate.id)).toBeNull();
  });

  // The moments editor (GEO-3773) passes measure={false}: an admin editing a reel is not a viewer.
  it('neither resumes nor saves a position on a player that does not measure', () => {
    rememberDebatePosition(debate.id, 80, 120);
    const player = renderResumable({ playheadSeconds: 40, measure: false });
    player.update({ playheadSeconds: 50, playing: false });

    expect(player.seeks).toEqual([]);
    expect(startOver()).toBeNull();
    expect(readDebateResumeSeconds(debate.id)).toBe(75);
  });
});

describe('the round it is playing', () => {
  const at = (playheadSeconds: number, extra: { playing?: boolean } = {}) =>
    controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds, ...extra });

  it('announces the round once, on the seam between the tiles', () => {
    mocks.controller = at(0.5);
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    const cards = [...container.querySelectorAll('[data-round-card]')];

    // One card for the player, not one per tile: the round is about both of them.
    expect(cards).toHaveLength(1);
    expect(cards[0].getAttribute('data-round-card')).toBe('Round 1 · Opening');
  });

  it('takes the top tile\u2019s name with it and gives it straight back', () => {
    // A lower third under a title card is something no broadcast does, because neither gets read.
    // It crossfades against the card, so at full card the name is gone and a second later it is
    // not — and the bottom tile's name, half a player away, never moves.
    mocks.ticker = emptyTicker();

    mocks.controller = at(0.5);
    const up = render(<DebateFeedPlayer debate={debate} active />).container;
    const [topUnder, bottomUnder] = [...up.querySelectorAll('[data-debater-row]')] as HTMLElement[];
    expect(topUnder.style.opacity).toBe('0');
    expect(bottomUnder.style.opacity).toBe('1');

    mocks.controller = at(12);
    const after = render(<DebateFeedPlayer debate={debate} active />).container;
    expect((after.querySelector('[data-debater-row]') as HTMLElement).style.opacity).toBe('1');
  });

  it('brings the name back for a viewer who tabs to it under the card', () => {
    // Fading a control out does not take it out of the tab order. Rather than make it `inert` for
    // the card's 1.8s — which would blur anyone already standing there — the row comes back into
    // view when the keyboard reaches it, the same answer the scrubber gives.
    mocks.controller = at(0.5);
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    const row = container.querySelector('[data-debater-row]') as HTMLElement;
    expect(row.style.opacity).toBe('0');

    fireEvent.focus(row.querySelector('button') as HTMLElement);
    expect(row.style.opacity).toBe('1');

    // And leaves again once focus goes somewhere outside the row.
    fireEvent.blur(row.querySelector('button') as HTMLElement, { relatedTarget: container });
    expect(row.style.opacity).toBe('0');
  });

  it('lets CSS carry the crossfade between playhead samples', () => {
    // The playhead arrives about four times a second against a 250ms fade, so without this the
    // name steps once and is gone rather than leaving — and where it lands in that step varies
    // from round to round. The row can do this because it is always mounted; the card and the
    // badge are drawn only inside their windows and have nothing to interpolate from.
    mocks.controller = at(0.5);
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    const row = container.querySelector('[data-debater-row]') as HTMLElement;

    expect([...row.classList]).toContain('transition-[padding-bottom,opacity]');
  });

  it('does not leave an invisible profile link on the pause surface', () => {
    mocks.controller = at(0.5);
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    const row = container.querySelector('[data-debater-row]') as HTMLElement;

    expect([...row.classList]).toContain('[&_button]:pointer-events-none');
  });

  it('keeps the seam to itself while it is up', () => {
    const subtitle = 'The line under the round card';
    mocks.controller = { ...at(0.5), subtitle };
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    expect(container.querySelector('[data-round-card]')).not.toBeNull();
    expect(container.textContent).not.toContain(subtitle);
  });

  it('draws no round chip or turn timer in the full-screen viewer (GEO-3973)', () => {
    mocks.controller = at(12);
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active chrome="viewer" />);
    expect(container.querySelector('[data-round-badge]')).toBeNull();
    expect(container.querySelector('[data-turn-timer]')).toBeNull();
  });

  it("measures the viewer's transport Play and Pause as a tap's own toggle (GEO-3973)", () => {
    mocks.controller = at(12);
    mocks.ticker = emptyTicker();
    const ref = createRef<DebateFeedPlayerHandle>();

    render(<DebateFeedPlayer ref={ref} debate={debate} active chrome="viewer" />);
    act(() => ref.current!.togglePlayback());
    expect((mocks.controller as ReturnType<typeof controllerFixture>).togglePlayback).toHaveBeenCalledOnce();
    expect(mocks.control).toHaveBeenCalledWith('pause');
  });

  it('parks it beside the timer for the rest of the turn', () => {
    mocks.controller = at(12);
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    expect(container.querySelector('[data-round-card]')).toBeNull();
    // Only the speaking tile has a timer, so only it carries the label.
    const badges = [...container.querySelectorAll('[data-round-badge]')];
    expect(badges).toHaveLength(1);
    expect(badges[0].getAttribute('data-round-badge')).toBe('Round 1 · Opening');
  });

  it('does not announce the round again when the other debater replies', () => {
    // Turn 2 of 4 starts at 30s. The badge is already carrying the round; a second card would be
    // the same announcement made twice.
    mocks.controller = at(30.5);
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    expect(container.querySelector('[data-round-card]')).toBeNull();
    expect(container.querySelector('[data-round-badge]')?.getAttribute('data-round-badge')).toBe('Round 1 · Opening');
  });

  it('carries the badge across to the tile whose turn it now is', () => {
    // The same round on the other debater: the badge belongs to the timer, and the timer follows
    // the speaker. Slot 1 opens, so at 12s it is on slot 1's tile and at 30.5s on slot 2's.
    mocks.ticker = emptyTicker();

    mocks.controller = at(12);
    const opening = render(<DebateFeedPlayer debate={debate} active />).container;
    expect(opening.querySelector('[data-debate-slot="1"] [data-round-badge]')).not.toBeNull();
    expect(opening.querySelector('[data-debate-slot="2"] [data-round-badge]')).toBeNull();

    mocks.controller = at(30.5);
    const reply = render(<DebateFeedPlayer debate={debate} active />).container;
    expect(reply.querySelector('[data-debate-slot="2"] [data-round-badge]')).not.toBeNull();
    expect(reply.querySelector('[data-debate-slot="1"] [data-round-badge]')).toBeNull();
  });

  it('names the round in words a screen reader can read', () => {
    // The card is aria-hidden, so this badge is the only non-visual route to the one thing the
    // page states nowhere else: whether this turn is an opening, a rebuttal or a closing.
    mocks.controller = at(12);
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    const badge = container.querySelector('[data-round-badge]') as HTMLElement;

    expect(badge.hasAttribute('aria-hidden')).toBe(false);
    expect(badge.querySelector('.sr-only')?.textContent).toBe('Round 1, Opening');
  });

  it('names the round the playhead is actually in', () => {
    mocks.controller = at(60.5);
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    expect(container.querySelector('[data-round-card]')?.getAttribute('data-round-card')).toBe('Round 2 · Rebuttal');
  });

  it('stands down while the viewer has the debate paused', () => {
    // A card frozen on a paused tile is an announcement with no turn behind it.
    mocks.controller = at(0.5, { playing: false });
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    expect(container.querySelector('[data-round-card]')).toBeNull();
    expect(container.querySelector('[data-round-badge]')).toBeNull();
  });

  it('stays off a compact gallery tile, where there is no room for a phrase', () => {
    mocks.controller = at(0.5);
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active reducedOverlays />);
    expect(container.querySelector('[data-round-card]')).toBeNull();
    expect(container.querySelector('[data-round-badge]')).toBeNull();
  });
});

describe('the end card', () => {
  const ended = (extra: { subtitle?: string } = {}) =>
    controllerFixture({ mutedByUser: false, turnSlot: 1, playing: false, playbackEnded: true, ...extra });

  it('lands an ended debate on the end card, which takes over replay', () => {
    const controller = ended();
    mocks.controller = controller;
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    const card = within(container).getByTestId('end-card');
    const replays = within(container).getAllByRole('button', { name: 'Replay debate' });

    // One replay, and it is the card's rather than a second one over the middle of the video.
    expect(replays).toHaveLength(1);
    expect(card.contains(replays[0])).toBe(true);

    fireEvent.click(replays[0]);
    expect(controller.playFromStart).toHaveBeenCalledTimes(1);
  });

  it('is not drawn while the debate is still playing', () => {
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1 });
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    expect(within(container).queryByTestId('end-card')).toBeNull();
  });

  it('stays off a compact tile', () => {
    mocks.controller = ended();
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active reducedOverlays />);
    expect(within(container).queryByTestId('end-card')).toBeNull();
  });

  it('records a debate watched to the end even on a compact tile, which never shows the end card', () => {
    watchedMocks.markDebateWatched.mockClear();
    mocks.controller = ended();
    mocks.ticker = emptyTicker();

    render(<DebateFeedPlayer debate={debate} active reducedOverlays />);
    expect(watchedMocks.markDebateWatched).toHaveBeenCalledWith(debate.id);
  });

  it('does not record a debate that is still playing', () => {
    watchedMocks.markDebateWatched.mockClear();
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1 });
    mocks.ticker = emptyTicker();

    render(<DebateFeedPlayer debate={debate} active />);
    expect(watchedMocks.markDebateWatched).not.toHaveBeenCalled();
  });

  it('hands the claims opener through to the card', () => {
    mocks.controller = ended();
    mocks.ticker = emptyTicker();
    const onOpenClaims = vi.fn();

    const { container } = render(<DebateFeedPlayer debate={debate} active onOpenClaims={onOpenClaims} />);
    fireEvent.click(within(container).getByRole('button', { name: 'open claims' }));

    expect(onOpenClaims).toHaveBeenCalledTimes(1);
  });

  it('stands the subtitle down under the card', () => {
    const subtitle = 'The last line of the debate';
    mocks.controller = ended({ subtitle });
    mocks.ticker = emptyTicker();

    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    expect(container.textContent).not.toContain(subtitle);
  });

  it('takes the tiles under the card out of reach, and gives them back once it goes', () => {
    // The play/pause surface, the scrubber and the name links are still in the DOM under the card;
    // without this a keyboard tabbed onto controls it could not see and restarted the video behind it.
    mocks.ticker = emptyTicker();

    mocks.controller = ended();
    const covered = render(<DebateFeedPlayer debate={debate} active />).container;
    const coveredTiles = [...covered.querySelectorAll('[data-debate-slot]')];
    expect(coveredTiles).toHaveLength(2);
    expect(coveredTiles.every(tile => tile.hasAttribute('inert'))).toBe(true);

    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1 });
    const playing = render(<DebateFeedPlayer debate={debate} active />).container;
    expect([...playing.querySelectorAll('[data-debate-slot]')].some(tile => tile.hasAttribute('inert'))).toBe(false);
  });

  it('holds a replay pressed before this player may play, and carries it out when it may', () => {
    // In a row of cards the first press hands playback over, which arrives a render later. Playing
    // at once would run beside the old owner; dropping the press made Replay take two taps.
    const controller = ended();
    mocks.controller = controller;
    mocks.ticker = emptyTicker();

    const { container, rerender } = render(<DebateFeedPlayer debate={debate} active={false} />);
    fireEvent.click(within(container).getByRole('button', { name: 'Replay debate' }));
    expect(controller.playFromStart).not.toHaveBeenCalled();

    rerender(<DebateFeedPlayer debate={debate} active />);
    expect(controller.playFromStart).toHaveBeenCalledTimes(1);
  });

  it('asks to become the active debate when Replay is pressed on one that is not', () => {
    // The debates feed has no click capture to hand playback over, so without asking, the replay
    // waited on the scroll observer — and fired whenever the viewer next landed on the debate.
    const controller = ended();
    mocks.controller = controller;
    mocks.ticker = emptyTicker();
    const onPlaybackRequest = vi.fn();

    const { container, rerender } = render(
      <DebateFeedPlayer debate={debate} active={false} onPlaybackRequest={onPlaybackRequest} />
    );
    fireEvent.click(within(container).getByRole('button', { name: 'Replay debate' }));
    expect(onPlaybackRequest).toHaveBeenCalledTimes(1);

    rerender(<DebateFeedPlayer debate={debate} active onPlaybackRequest={onPlaybackRequest} />);
    expect(controller.playFromStart).toHaveBeenCalledTimes(1);
  });

  it('does not ask for playback when the debate already has it', () => {
    const controller = ended();
    mocks.controller = controller;
    mocks.ticker = emptyTicker();
    const onPlaybackRequest = vi.fn();

    const { container } = render(<DebateFeedPlayer debate={debate} active onPlaybackRequest={onPlaybackRequest} />);
    fireEvent.click(within(container).getByRole('button', { name: 'Replay debate' }));

    expect(onPlaybackRequest).not.toHaveBeenCalled();
    expect(controller.playFromStart).toHaveBeenCalledTimes(1);
  });

  it("tells the card's numbers when the card is on screen, so they can be brought up to date", () => {
    mocks.ticker = emptyTicker();

    mocks.endCardShown = [];
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1 });
    render(<DebateFeedPlayer debate={debate} active />);
    expect(mocks.endCardShown.at(-1)).toBe(false);

    mocks.endCardShown = [];
    mocks.controller = ended();
    render(<DebateFeedPlayer debate={debate} active />);
    expect(mocks.endCardShown.at(-1)).toBe(true);
  });

  it('lets a held replay lapse if the debate stops being ended first', () => {
    const controller = ended();
    mocks.controller = controller;
    mocks.ticker = emptyTicker();

    const { container, rerender } = render(<DebateFeedPlayer debate={debate} active={false} />);
    fireEvent.click(within(container).getByRole('button', { name: 'Replay debate' }));

    mocks.controller = { ...controller, playbackEnded: false };
    rerender(<DebateFeedPlayer debate={debate} active={false} />);
    mocks.controller = controller;
    rerender(<DebateFeedPlayer debate={debate} active />);

    expect(controller.playFromStart).not.toHaveBeenCalled();
  });

  it("asks for the card's numbers while the debate is active, so they are there when it ends", () => {
    mocks.ticker = emptyTicker();

    mocks.endCardEnabled = [];
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1 });
    render(<DebateFeedPlayer debate={debate} active />);
    expect(mocks.endCardEnabled.at(-1)).toBe(true);

    mocks.endCardEnabled = [];
    render(<DebateFeedPlayer debate={debate} active={false} />);
    expect(mocks.endCardEnabled.at(-1)).toBe(false);

    mocks.endCardEnabled = [];
    render(<DebateFeedPlayer debate={debate} active reducedOverlays />);
    expect(mocks.endCardEnabled.at(-1)).toBe(false);
  });
});

/**
 * GEO-2965. Both recordings are held until both can play, then started together — the report was
 * one panel painting and running, subtitles and countdown already moving, beside a grey tile.
 *
 * jsdom's media elements never load, so each test sets `readyState` and `networkState` by hand and
 * fires the event a browser would, which is all the hold listens to.
 */
describe('the pair becomes watchable together (GEO-2965)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setMedia(video: HTMLVideoElement, state: { readyState: number; networkState?: number }, event?: string) {
    Object.defineProperty(video, 'readyState', { configurable: true, value: state.readyState });
    Object.defineProperty(video, 'networkState', { configurable: true, value: state.networkState ?? 2 });
    if (event) fireEvent(video, new Event(event));
  }

  /** A stopped card whose URLs have landed, which is where autoplay decides whether to start it. */
  function renderHeld({
    active = true,
    onPlaybackState,
  }: {
    active?: boolean;
    onPlaybackState?: (state: unknown) => void;
  } = {}) {
    const fixture = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false });
    mocks.controller = fixture;
    const view = render(<DebateFeedPlayer debate={debate} active={active} onPlaybackState={onPlaybackState} />);
    const [slot1, slot2] = Array.from(view.container.querySelectorAll('video'));
    const root = view.container.querySelector('[data-debate-ready]') as HTMLElement;
    const rerender = (next: { active?: boolean; debateId?: string } = {}) =>
      view.rerender(
        <DebateFeedPlayer
          debate={next.debateId ? ({ ...debate, id: next.debateId } as Debate) : debate}
          active={next.active ?? active}
          onPlaybackState={onPlaybackState}
        />
      );
    return { fixture, slot1, slot2, root, rerender };
  }

  const concealed = (video: HTMLVideoElement) => video.className.includes('opacity-0');

  it('starts neither recording while only one of them can play', () => {
    const { fixture, slot1, slot2, root } = renderHeld();
    expect(fixture.resumeBoth).not.toHaveBeenCalled();
    expect(root.getAttribute('data-debate-pair-held')).toBe('true');

    act(() => setMedia(slot1, { readyState: 4 }, 'canplay'));

    expect(fixture.resumeBoth).not.toHaveBeenCalled();
    // And neither is drawn: slot 1 alone has a frame, and drawing it is the asymmetry.
    expect(concealed(slot1)).toBe(true);
    expect(concealed(slot2)).toBe(true);
  });

  it('starts and reveals both the moment the second can play', () => {
    const { fixture, slot1, slot2, root } = renderHeld();
    act(() => setMedia(slot1, { readyState: 4 }, 'canplay'));
    act(() => setMedia(slot2, { readyState: 3 }, 'canplay'));

    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
    expect(concealed(slot1)).toBe(false);
    expect(concealed(slot2)).toBe(false);
    expect(root.getAttribute('data-debate-pair-held')).toBe('false');
  });

  it('does not wait at all for a pair the look-ahead already loaded', () => {
    const { fixture, slot1, slot2, rerender } = renderHeld({ active: false });
    act(() => {
      setMedia(slot1, { readyState: 4 }, 'canplaythrough');
      setMedia(slot2, { readyState: 4 }, 'canplaythrough');
    });
    expect(fixture.resumeBoth).not.toHaveBeenCalled();

    rerender({ active: true });

    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
  });

  it('reveals a look-ahead pair together once both have a frame, without starting it', () => {
    const { fixture, slot1, slot2 } = renderHeld({ active: false });
    act(() => setMedia(slot1, { readyState: 2 }, 'loadeddata'));
    expect(concealed(slot1)).toBe(true);

    act(() => setMedia(slot2, { readyState: 2 }, 'loadeddata'));

    expect(concealed(slot1)).toBe(false);
    expect(concealed(slot2)).toBe(false);
    expect(fixture.resumeBoth).not.toHaveBeenCalled();
  });

  it('plays whatever is ready once the hold times out', () => {
    const { fixture, slot1, slot2 } = renderHeld();
    act(() => setMedia(slot1, { readyState: 4 }, 'canplay'));

    act(() => vi.advanceTimersByTime(PAIR_HOLD_TIMEOUT_MS - 1));
    expect(fixture.resumeBoth).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
    // Revealed as it starts: holding slot 1 invisible while it plays would be the same asymmetry
    // the other way round.
    expect(concealed(slot1)).toBe(false);
    expect(concealed(slot2)).toBe(false);
  });

  it('runs the timeout only while the card is the one being watched', () => {
    const { fixture, rerender } = renderHeld({ active: false });
    act(() => vi.advanceTimersByTime(PAIR_HOLD_TIMEOUT_MS * 2));
    rerender({ active: true });
    expect(fixture.resumeBoth).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(PAIR_HOLD_TIMEOUT_MS));
    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
  });

  // iOS Safari ignores `preload`: the element opens its header, goes idle, and will not fetch more
  // until it is played. Waiting for it would only run out the clock.
  it('stops holding for an element the browser has stopped loading short of playable', () => {
    const { fixture, slot1, slot2 } = renderHeld();
    act(() => setMedia(slot1, { readyState: 4 }, 'canplay'));
    act(() => setMedia(slot2, { readyState: 1, networkState: 1 }, 'suspend'));
    expect(fixture.resumeBoth).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(SUSPEND_GRACE_MS));

    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
  });

  // The same browser, arriving at a look-ahead card: its `suspend` fired before the card was the
  // active one, and no second one is coming.
  it('stops holding for an element that was already idle when the card became active', () => {
    const { fixture, slot1, slot2, rerender } = renderHeld({ active: false });
    act(() => {
      setMedia(slot1, { readyState: 1, networkState: 1 }, 'suspend');
      setMedia(slot2, { readyState: 1, networkState: 1 }, 'suspend');
    });

    rerender({ active: true });
    expect(fixture.resumeBoth).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(SUSPEND_GRACE_MS));

    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
  });

  // Where the raise to `preload="auto"` is honoured, the idle element starts fetching again inside
  // the grace, and the pair is held for it as it should be.
  it('keeps holding an idle element that resumes fetching once the card is active', () => {
    const { fixture, slot1, slot2, rerender } = renderHeld({ active: false });
    act(() => {
      setMedia(slot1, { readyState: 4, networkState: 1 }, 'canplay');
      setMedia(slot2, { readyState: 1, networkState: 1 }, 'suspend');
    });

    rerender({ active: true });
    act(() => setMedia(slot2, { readyState: 1, networkState: 2 }, 'loadstart'));
    act(() => vi.advanceTimersByTime(SUSPEND_GRACE_MS));

    expect(fixture.resumeBoth).not.toHaveBeenCalled();
    act(() => setMedia(slot2, { readyState: 4 }, 'canplay'));
    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
  });

  // Chrome fires `suspend` a millisecond before `canplay` on these files. Read as "stopped", that
  // would release every pair on the first element's suspend and hold nothing at all.
  it('keeps holding when a suspend is followed by the element becoming playable', () => {
    const { fixture, slot1, slot2 } = renderHeld();
    act(() => setMedia(slot1, { readyState: 1, networkState: 1 }, 'suspend'));
    act(() => setMedia(slot1, { readyState: 4, networkState: 1 }, 'canplay'));

    act(() => vi.advanceTimersByTime(SUSPEND_GRACE_MS));
    expect(fixture.resumeBoth).not.toHaveBeenCalled();

    act(() => setMedia(slot2, { readyState: 4 }, 'canplay'));
    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
  });

  // The playback hook moves a fresh pair to where the debate starts as soon as both know their
  // shape. Data at the old position says nothing about data at the new one.
  it('keeps holding while an element is seeking to where it will start', () => {
    const { fixture, slot1, slot2 } = renderHeld();
    act(() => setMedia(slot1, { readyState: 4 }, 'canplay'));
    Object.defineProperty(slot2, 'seeking', { configurable: true, value: true });
    act(() => setMedia(slot2, { readyState: 4 }, 'seeking'));
    expect(fixture.resumeBoth).not.toHaveBeenCalled();

    Object.defineProperty(slot2, 'seeking', { configurable: true, value: false });
    act(() => setMedia(slot2, { readyState: 4 }, 'seeked'));
    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
  });

  it('lets a failed recording through to the rebuild rather than holding its partner', () => {
    const { fixture, slot1, slot2 } = renderHeld();
    act(() => setMedia(slot1, { readyState: 4 }, 'canplay'));
    Object.defineProperty(slot2, 'error', { configurable: true, value: { code: 2 } });
    act(() => {
      fireEvent.error(slot2);
    });

    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
  });

  it('lets a tap start playback without waiting', () => {
    const { fixture, slot1 } = renderHeld();
    fireEvent.click(slot1.closest('button') as HTMLElement);

    expect(fixture.togglePlayback).toHaveBeenCalledTimes(1);
    expect(concealed(slot1)).toBe(false);
  });

  it('never holds a pair again once it has been let go, whatever its elements do later', () => {
    const { fixture, slot1, slot2, rerender } = renderHeld();
    act(() => {
      setMedia(slot1, { readyState: 4 }, 'canplay');
      setMedia(slot2, { readyState: 4 }, 'canplay');
    });
    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);

    // A seek drops `readyState` while the element fetches the new position; scrolling away and
    // back re-runs autoplay. Neither is a new pair.
    act(() => setMedia(slot2, { readyState: 1 }, 'waiting'));
    rerender({ active: false });
    rerender({ active: true });

    expect(concealed(slot2)).toBe(false);
    expect(fixture.resumeBoth).toHaveBeenCalledTimes(2);
  });

  it('holds a different debate handed to the same card on its own terms', () => {
    const { fixture, slot1, slot2, rerender } = renderHeld();
    act(() => {
      setMedia(slot1, { readyState: 4 }, 'canplay');
      setMedia(slot2, { readyState: 4 }, 'canplay');
    });
    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
    act(() => {
      setMedia(slot1, { readyState: 0 });
      setMedia(slot2, { readyState: 0 });
    });

    rerender({ debateId: 'debate-2' });

    expect(concealed(slot1)).toBe(true);
    expect(fixture.resumeBoth).toHaveBeenCalledTimes(1);
  });

  // GEO-3074's outcome must read the same as before: `ready` still means "URLs in hand", and the
  // hold is reported beside it.
  it('reports the hold to the page outcome without changing what ready means', () => {
    const states: unknown[] = [];
    const { slot1, slot2 } = renderHeld({ onPlaybackState: state => states.push(state) });

    expect(states.at(-1)).toEqual({
      ready: true,
      playing: false,
      autoplayBlocked: false,
      error: false,
      pairHeld: true,
      userPaused: false,
    });

    act(() => {
      setMedia(slot1, { readyState: 4 }, 'canplay');
      setMedia(slot2, { readyState: 4 }, 'canplay');
    });

    expect(states.at(-1)).toMatchObject({ ready: true, pairHeld: false });
  });

  it('buffers the active card and keeps the look-ahead default for the others', () => {
    const active = renderHeld();
    expect(active.slot1.preload).toBe('auto');
    expect(active.slot2.preload).toBe('auto');
  });
});

describe('open rounds breaks in published playback (GEO-3277)', () => {
  // On the player's clock: Round 1 (index) ends at 60 s, they pick until 64 s, then 8 s of reveal and
  // count-in before Round 2 (index) starts at 72 s. The player shows a round title from 60.3 s,
  // cuts from 61.2 to 70.8 s under that title, then crossfades back to furniture over 71.7–72 s.
  const extendBreak = {
    kind: 'extend' as const,
    roundIndex: 0,
    nextRoundIndex: 1,
    decidingStartMs: 60_000,
    startMs: 64_000,
    endMs: 72_000,
  };
  const pick = (round: number, slot: 1 | 2, value: 'extend' | 'end', at: string) => ({
    round_index: round,
    participant_slot: slot,
    pick: value,
    previous_pick: null,
    turn_index: round * 2 + 1,
    during_decision: true,
    at,
    output_ms: 0,
  });
  const breaks = (overrides: Partial<DebatePlaybackController['playbackBreaks']>) => ({
    breaks: [],
    earlyEnds: [],
    picks: [],
    ...overrides,
  });
  // Picks are placed on the player's clock from the debate's start.
  const startedDebate = {
    ...debate,
    open_rounds: { required_rebuttal_rounds: 1 },
    started_at: '2026-10-13T19:00:00.000Z',
  } as unknown as Debate;
  const renderAt = (
    playheadSeconds: number,
    overrides: Parameters<typeof controllerFixture>[0] extends infer T ? Partial<T> : never
  ) => {
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds, ...overrides });
    return render(<DebateFeedPlayer debate={startedDebate} active />);
  };

  const stamps = (container: HTMLElement) =>
    [...container.querySelectorAll('[data-debate-stamp]')].map(stamp => stamp.getAttribute('data-debate-stamp'));

  // Both identity rows leave with the caption and claim corners, then return during the title exit.
  it('hides both debaters’ names while the round title holds, in sync with the caption', () => {
    const playbackBreaks = breaks({
      breaks: [extendBreak],
      picks: [pick(0, 1, 'extend', '2026-10-13T19:01:01.000Z'), pick(0, 2, 'extend', '2026-10-13T19:01:03.000Z')],
    });
    const rows = (container: HTMLElement) =>
      ([...container.querySelectorAll('[data-debater-row]')] as HTMLElement[]).map(row => row.style.opacity);

    const { container, rerender } = renderAt(61.5, { playbackBreaks });
    expect(rows(container)).toEqual(['0', '0']);

    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds: 62, playbackBreaks });
    rerender(<DebateFeedPlayer debate={startedDebate} active />);
    expect(container.querySelector('[data-debate-banner]')).not.toBeNull();
    expect(rows(container)).toEqual(['0', '0']);

    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 2, playheadSeconds: 72.5, playbackBreaks });
    rerender(<DebateFeedPlayer debate={startedDebate} active />);
    expect(rows(container)).toEqual([PLAYER_FURNITURE_OPACITY, PLAYER_FURNITURE_OPACITY]);
  });

  it.each(['lead_in', 'extend', 'final_end'] as const)(
    'shows only the title throughout a %s announcement, regardless of the saved picks',
    kind => {
      for (const choice of ['extend', 'end', null] as const) {
        const playbackBreaks = breaks({
          breaks: [{ ...extendBreak, kind, nextRoundIndex: kind === 'final_end' ? null : 1 }],
          picks: choice ? [pick(0, 1, choice, '2026-10-13T19:01:01.000Z')] : [],
        });
        const { container, rerender, unmount } = renderAt(60.05, { playbackBreaks });
        for (const [seconds, playing] of [
          [60.05, true],
          [60.6, true],
          [61.5, false],
          [62, true],
        ] as const) {
          mocks.controller = controllerFixture({
            mutedByUser: false,
            turnSlot: 1,
            playheadSeconds: seconds,
            playing,
            playbackBreaks,
          });
          rerender(<DebateFeedPlayer debate={startedDebate} active />);
          const banner = container.querySelector<HTMLElement>('[data-debate-banner]')!;
          expect(banner.textContent).toBe(kind === 'final_end' ? 'That’s a wrap' : 'Round 2Rebuttal');
          expect(banner.style.animationDelay).toContain('300ms');
          expect(banner.style.animationPlayState).toBe('paused');
          expect(container.querySelector('[data-debate-question]')).toBeNull();
          expect(container.querySelector('[data-debate-banner-sub]')).toBeNull();
          expect(stamps(container)).toEqual([]);
          expect(container.querySelector('[data-debate-pick-out]')).toBeNull();
          expect(container.querySelector('[data-debate-break]')?.textContent).not.toMatch(
            /Keep debating|opens|didn't pick|No pick/
          );
        }
        unmount();
      }
    }
  );

  it('announces the next round with only its number and role', () => {
    const { container } = renderAt(60.6, { playbackBreaks: breaks({ breaks: [extendBreak] }) });
    const banner = container.querySelector('[data-debate-banner="round"]')!;
    expect([...banner.querySelectorAll('span')].map(span => span.textContent)).toEqual(['Round 2', 'Rebuttal']);
    expect(banner.querySelector('[data-debate-banner-sub]')).toBeNull();
  });

  // The playhead's first sample in a break lands up to a quarter of a second in. Graphics mounted
  // only once a sample passed their start lost their roll-in: the dim came first, and the banner
  // just appeared. Both are on the page from the start, held to start together.
  it.each(['lead_in', 'extend', 'final_end'] as const)('brings the dim and %s title in together', kind => {
    const entry = { ...extendBreak, kind, nextRoundIndex: kind === 'final_end' ? null : 1 };
    const { container } = renderAt(60.05, { playbackBreaks: breaks({ breaks: [entry] }) });
    const dim = container.querySelector('[data-debate-dim]') as HTMLElement;
    const banner = container.querySelector('[data-debate-banner]') as HTMLElement;
    expect(banner).not.toBeNull();
    expect(dim.style.animationDelay).toContain('300ms');
    expect(banner.style.animationDelay).toContain('300ms');
  });

  it('fades the announcement out in place after the mid-title cut', () => {
    const { container } = renderAt(71.85, { playbackBreaks: breaks({ breaks: [extendBreak] }) });
    const out = container.querySelector('[data-debate-banner-out]') as HTMLElement;
    expect(out.className).toContain('fadeIn_300ms_linear_reverse_both');
    expect(out.className).not.toContain('banner-out');
    // The title exits over the final 0.3 s of its kept 2.4 s, after the frame blend.
    expect(out.style.animationDelay).toContain('2100ms');
    expect(out.style.animationPlayState).toBe('paused');
  });

  it('holds the title at the playhead while paused and follows a scrub into the announcement', () => {
    const playbackBreaks = breaks({ breaks: [extendBreak] });
    const { container, rerender } = renderAt(60.4, { playbackBreaks, playing: false });
    const root = container.querySelector('[data-debate-break="extend"]') as HTMLElement;
    const player = root.closest('[data-debate-ready]') as HTMLElement;
    expect(root.style.getPropertyValue('--break-t')).toBe('');
    expect(player.style.getPropertyValue('--break-t')).toBe('400');
    const banner = container.querySelector('[data-debate-banner]') as HTMLElement;
    expect(banner.style.animationPlayState).toBe('paused');
    expect(banner.style.animationDelay).toContain('300ms');
    mocks.controller = controllerFixture({
      mutedByUser: false,
      turnSlot: 1,
      playheadSeconds: 61.2,
      playbackBreaks,
      playing: false,
    });
    rerender(<DebateFeedPlayer debate={startedDebate} active />);
    expect(player.style.getPropertyValue('--break-t')).toBe('1200');
  });

  /** Gives the recording a position on the debate's clock: running on with the fake clock from `fromS`, or held. */
  const recordingAt = (fromS: number, { stalled = false } = {}) => {
    const start = Date.now();
    let held = stalled;
    mocks.livePosition = () => (held ? fromS : fromS + (Date.now() - start) / 1_000) * 1_000;
    return { resume: () => (held = false) };
  };

  it('cuts under the held title to silent footage before the next round, and not while paused', () => {
    vi.useFakeTimers();
    try {
      const seekBoth = vi.fn();
      // The cut is 1.2 s in, at 61.2 s, and retains 1.2 s before the speaker starts.
      renderAt(60.35, { playbackBreaks: breaks({ breaks: [extendBreak] }), seekBoth });
      recordingAt(60.35);
      vi.advanceTimersByTime(800);
      expect(seekBoth).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(seekBoth).toHaveBeenCalledWith(70.8, { preserveTransitionHold: true });

      cleanup();

      window.localStorage.removeItem(RESUME_STORAGE_KEY);
      const pausedSeek = vi.fn();
      renderAt(62.3, { playbackBreaks: breaks({ breaks: [extendBreak] }), seekBoth: pausedSeek, playing: false });
      vi.advanceTimersByTime(5_000);
      expect(pausedSeek).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // GEO-3773: the moments editor plays at 2x. The player hands the rate to the playback hook, and the
  // cut, 850 ms of recording ahead, fires after 425 ms of wall time rather than 850.
  it('plays at the rate it is given and times the cut at it', () => {
    vi.useFakeTimers();
    try {
      mocks.playbackRates = [];
      const seekBoth = vi.fn();
      mocks.controller = controllerFixture({
        mutedByUser: false,
        turnSlot: 1,
        playheadSeconds: 60.35,
        playbackBreaks: breaks({ breaks: [extendBreak] }),
        seekBoth,
      });
      render(<DebateFeedPlayer debate={startedDebate} active playbackRate={2} />);
      const start = Date.now();
      mocks.livePosition = () => (60.35 + (2 * (Date.now() - start)) / 1_000) * 1_000;
      expect(mocks.playbackRates.at(-1)).toBe(2);

      vi.advanceTimersByTime(400);
      expect(seekBoth).not.toHaveBeenCalled();
      vi.advanceTimersByTime(50);
      expect(seekBoth).toHaveBeenCalledWith(70.8, { preserveTransitionHold: true });

      cleanup();
      mocks.playbackRates = [];
      renderAt(60.35, { playbackBreaks: breaks({ breaks: [extendBreak] }) });
      expect(mocks.playbackRates.at(-1)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  // A stall to buffer stops the recording and not the wall clock. The cut waits for the recording to
  // reach it rather than jumping past the speaker's last words (Copilot, #2843).
  it.each(['pointer', 'keyboard'] as const)(
    'clears a slow cut on a no-op %s scrub before playback can resume',
    input => {
      vi.useFakeTimers();
      try {
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
          drawImage: vi.fn(),
        } as unknown as CanvasRenderingContext2D);
        const { container, rerender } = renderAt(61.1, { playbackBreaks: breaks({ breaks: [extendBreak] }) });
        const controller = mocks.controller as ReturnType<typeof controllerFixture>;
        const videos = [...container.querySelectorAll('video')];
        const animate = vi.fn();
        for (const canvas of container.querySelectorAll('canvas')) canvas.animate = animate;
        for (const video of videos) {
          for (const [key, value] of Object.entries({
            videoWidth: 640,
            videoHeight: 480,
            clientWidth: 480,
            clientHeight: 289,
            readyState: 2,
            seeking: true,
          })) {
            Object.defineProperty(video, key, { value, configurable: true });
          }
        }
        act(() => vi.advanceTimersByTime(100));
        const canvases = [...container.querySelectorAll('canvas')];
        expect(canvases.map(canvas => canvas.style.opacity)).toEqual(['1', '1']);
        const hold = controller.holdForTransition.mock.results[0].value;
        const thumb = within(container).getByRole('slider', { name: 'Debate timeline' });
        if (input === 'pointer') fireEvent.pointerDown(thumb);
        else fireEvent.keyDown(thumb, { key: 'Home' });
        expect(controller.beginScrub).toHaveBeenCalledOnce();
        // The real controller's state update on scrub start; the thumb never issues a seek.
        controller.isScrubbing = true;
        controller.playing = false;
        rerender(<DebateFeedPlayer debate={startedDebate} active />);
        expect(canvases.map(canvas => canvas.style.opacity)).toEqual(['0', '0']);
        expect(hold.cancel).toHaveBeenCalledOnce();
        if (input === 'pointer') fireEvent.pointerUp(thumb);
        else fireEvent.keyUp(thumb, { key: 'Home' });
        expect(controller.endScrub).toHaveBeenCalledOnce();
        controller.isScrubbing = false;
        controller.playing = true;
        controller.playheadSeconds = 70.8;
        rerender(<DebateFeedPlayer debate={startedDebate} active />);
        act(() => {
          videos.forEach(video => {
            Object.defineProperty(video, 'seeking', { value: false });
            video.dispatchEvent(new Event('seeked'));
          });
          vi.advanceTimersByTime(1000);
        });
        expect(animate).not.toHaveBeenCalled();
        expect(hold.release).not.toHaveBeenCalled();
        expect(controller.seekBoth).toHaveBeenCalledTimes(1);
      } finally {
        cleanup();
        vi.useRealTimers();
      }
    }
  );

  it('coordinates automatic captured-frame cuts with the playback controller hold', () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      const { container, unmount } = renderAt(61.1, { playbackBreaks: breaks({ breaks: [extendBreak] }) });
      const controller = mocks.controller as ReturnType<typeof controllerFixture>;
      for (const video of container.querySelectorAll('video')) {
        for (const [key, value] of Object.entries({
          videoWidth: 640,
          videoHeight: 480,
          clientWidth: 480,
          clientHeight: 289,
          readyState: 2,
          seeking: true,
        })) {
          Object.defineProperty(video, key, { value, configurable: true });
        }
      }
      act(() => vi.advanceTimersByTime(100));
      expect(controller.seekBoth).toHaveBeenCalledWith(70.8, { preserveTransitionHold: true });
      expect(controller.holdForTransition).toHaveBeenCalledOnce();
      const hold = controller.holdForTransition.mock.results[0].value;
      expect(hold.release).not.toHaveBeenCalled();
      unmount();
      expect(hold.cancel).toHaveBeenCalledOnce();
      expect(hold.release).not.toHaveBeenCalled();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('holds a cut while the recording has stalled short of it, and makes it once the recording gets there', () => {
    vi.useFakeTimers();
    try {
      const seekBoth = vi.fn();
      renderAt(61.1, { playbackBreaks: breaks({ breaks: [extendBreak] }), seekBoth });
      const recording = recordingAt(61.1, { stalled: true });
      vi.advanceTimersByTime(2_000);
      expect(seekBoth).not.toHaveBeenCalled();

      recording.resume();
      vi.advanceTimersByTime(900);
      expect(seekBoth).toHaveBeenCalledWith(70.8, { preserveTransitionHold: true });
    } finally {
      vi.useRealTimers();
    }
  });

  // Copilot, #2843: a cut's timer that fires late, with the recording already past where the cut
  // leads, must not seek back there.
  it('leaves a recording alone that is already past where a late cut would take it', () => {
    vi.useFakeTimers();
    try {
      const seekBoth = vi.fn();
      renderAt(61.1, { playbackBreaks: breaks({ breaks: [extendBreak] }), seekBoth });
      mocks.livePosition = () => 75_000;
      vi.advanceTimersByTime(2_000);
      expect(seekBoth).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not announce a round twice: the round card stands down after a break that announced it', () => {
    // The fixture's turns are 30 s each, so Round 2 (index 1) starts at 60 s.
    const { container } = renderAt(60.5, {
      playbackBreaks: breaks({ breaks: [{ ...extendBreak, decidingStartMs: 50_000, startMs: 52_000, endMs: 60_000 }] }),
    });
    expect(container.querySelector('[data-round-card]')).toBeNull();
  });

  it('shows only the wrap title even when a debater did not pick', () => {
    const finalEnd = { ...extendBreak, kind: 'final_end' as const, roundIndex: 1, nextRoundIndex: null };
    const { container } = renderAt(60.6, {
      playbackBreaks: breaks({ breaks: [finalEnd], picks: [pick(1, 1, 'extend', '2026-10-13T19:01:01.000Z')] }),
    });
    expect(stamps(container)).toEqual([]);
    const banner = container.querySelector('[data-debate-banner="wrap"]')!;
    expect(banner.textContent).toBe('That’s a wrap');
    expect(banner.firstElementChild?.getAttribute('style')).toContain('--font-calibre');
    expect(container.querySelector('[data-debate-break]')?.textContent).toBe('That’s a wrap');
  });

  it('announces a required round with the banner alone, since nobody picked', () => {
    const leadIn = { ...extendBreak, kind: 'lead_in' as const, startMs: 60_000, endMs: 68_000 };
    const { container } = renderAt(60.5, { playbackBreaks: breaks({ breaks: [leadIn] }) });
    expect(container.querySelector('[data-debate-question]')).toBeNull();
    expect(stamps(container)).toEqual([]);
    expect(container.querySelector('[data-debate-banner="round"]')?.textContent).toMatch(/^Round 2Rebuttal/);
  });

  it('stamps "Ended early" and bands whose turn it is over an early end’s quiet', () => {
    const turnSegments: DebateMediaTurnSegment[] = [
      { turn_index: 0, participant_slot: 1, output_start_ms: 0, output_end_ms: 30_000, duration_ms: 30_000 },
      { turn_index: 1, participant_slot: 2, output_start_ms: 33_000, output_end_ms: 63_000, duration_ms: 30_000 },
    ];
    const { container } = renderAt(31, {
      turnSegments,
      playbackBreaks: breaks({
        earlyEnds: [{ turnIndex: 0, nextTurnIndex: 1, startMs: 30_000, endMs: 33_000, endedSlot: 1, nextSlot: 2 }],
      }),
    });
    // In the breaks' design: a stamp on the debater who ended, a banner for the next speaker.
    expect(container.querySelector('[data-debate-stamp="ended"]')?.textContent).toBe('Ended early');
    const next = container.querySelector('[data-debate-banner="turn"]');
    expect(next?.textContent).toMatch(/’s turn$/);
    expect(next?.className).toContain('rounded-full');
    expect(container.querySelector('[data-debate-stamp="ended"]')?.className).toContain('border-dashed');
  });

  it('holds the next-speaker delay on the playhead while paused, and follows a scrub into the cue', () => {
    vi.useFakeTimers();
    try {
      const playbackBreaks = breaks({
        earlyEnds: [{ turnIndex: 0, nextTurnIndex: 1, startMs: 30_000, endMs: 33_000, endedSlot: 1, nextSlot: 2 }],
      });
      const { container, rerender } = renderAt(30.2, { playbackBreaks, playing: false });
      const next = container.querySelector('[data-debate-banner="turn"]') as HTMLElement;
      const clock = next.parentElement?.parentElement?.parentElement as HTMLElement;
      expect(next.style.animationDelay).toContain('600ms');
      expect(next.style.animationPlayState).toBe('paused');
      expect(clock.style.getPropertyValue('--break-t')).toBe('200');
      act(() => vi.advanceTimersByTime(2_000));
      expect(clock.style.getPropertyValue('--break-t')).toBe('200');

      mocks.controller = controllerFixture({
        mutedByUser: false,
        turnSlot: 1,
        playheadSeconds: 30.9,
        playbackBreaks,
        playing: false,
      });
      rerender(<DebateFeedPlayer debate={startedDebate} active />);
      expect(clock.style.getPropertyValue('--break-t')).toBe('900');
    } finally {
      vi.useRealTimers();
    }
  });

  // GEO-3347: the stamp, its dim and the banner used to cut out in one frame.
  it('lets "Ended early" and the turn banner leave rather than cutting them', () => {
    vi.useFakeTimers();
    try {
      const turnSegments: DebateMediaTurnSegment[] = [
        { turn_index: 0, participant_slot: 1, output_start_ms: 0, output_end_ms: 30_000, duration_ms: 30_000 },
        { turn_index: 1, participant_slot: 2, output_start_ms: 33_000, output_end_ms: 63_000, duration_ms: 30_000 },
      ];
      const playbackBreaks = breaks({
        earlyEnds: [{ turnIndex: 0, nextTurnIndex: 1, startMs: 30_000, endMs: 33_000, endedSlot: 1, nextSlot: 2 }],
      });
      const { container, rerender } = renderAt(33.2, { turnSegments, playbackBreaks });
      const stamp = () => container.querySelector('[data-debate-stamp="ended"]');
      const banner = () => container.querySelector('[data-debate-banner="turn"]');
      expect(stamp()?.closest('[data-room-leaving]')).toBeNull();

      // Past the cue's hold: both are still drawn, on their way out.
      mocks.controller = controllerFixture({
        mutedByUser: false,
        turnSlot: 2,
        playheadSeconds: 34,
        turnSegments,
        playbackBreaks,
      });
      rerender(<DebateFeedPlayer debate={startedDebate} active />);
      expect(stamp()?.closest('[data-room-leaving]')).not.toBeNull();
      expect(banner()?.closest('[data-room-leaving]')?.className).toContain('fadeIn_300ms_linear_reverse_both');

      act(() => vi.advanceTimersByTime(300));
      expect(stamp()).toBeNull();
      expect(banner()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // Both mics are open between rounds now: nothing said while nobody holds a turn may be heard or
  // captioned, including an older render's lead-in kept at the front of the next turn.
  it('keeps a break silent and uncaptioned, then plays the round', () => {
    const playbackBreaks = breaks({
      breaks: [{ ...extendBreak, decidingStartMs: 60_000, startMs: 60_000, endMs: 68_000 }],
    });
    const { container, rerender } = renderAt(62, { playbackBreaks, subtitle: 'Talk between rounds' });
    const [slot1] = Array.from(container.querySelectorAll('video'));
    expect(slot1.muted).toBe(true);
    expect(container.textContent).not.toContain('Talk between rounds');

    mocks.controller = controllerFixture({
      mutedByUser: false,
      turnSlot: 1,
      playheadSeconds: 70,
      playbackBreaks,
      subtitle: 'The round itself',
    });
    rerender(<DebateFeedPlayer debate={startedDebate} active />);
    expect(slot1.muted).toBe(false);
    expect(container.textContent).toContain('The round itself');
  });
});

it.each([false, true])('measures the visible end-card root after completion (Open rounds: %s)', async openRounds => {
  const observed = new Set<Element>();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe = (element: Element) => observed.add(element);
      disconnect() {}
    }
  );
  try {
    const value = openRounds
      ? ({ ...debate, open_rounds: { required_rebuttal_rounds: 1 } } as unknown as Debate)
      : debate;
    const controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    mocks.controller = controller;
    const { container, rerender } = render(<DebateFeedPlayer debate={value} active />);
    expect(container.querySelector('[data-testid="end-card"]')).toBeNull();
    controller.playing = false;
    controller.playbackEnded = true;
    rerender(<DebateFeedPlayer debate={value} active />);
    const card = within(container).getByTestId('end-card');
    await waitFor(() => expect(observed.has(card)).toBe(true));
  } finally {
    cleanup();
    vi.unstubAllGlobals();
  }
});

describe('Open rounds in-app player: round labels, timer and claims (GEO-3314, GEO-3316, GEO-3317)', () => {
  const openRounds = { ...debate, open_rounds: { required_rebuttal_rounds: 1 } } as unknown as Debate;
  const at = (playheadSeconds: number) => controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds });

  it('opens with stacked outlined type', () => {
    mocks.controller = at(0.5);
    const { container } = render(<DebateFeedPlayer debate={openRounds} active />);
    expect(container.querySelector('[data-round-banner]')?.getAttribute('data-round-banner')).toBe('Round 1 · Opening');
    expect(container.querySelector('[data-round-card]')).toBeNull();
    expect(container.querySelector('[data-round-banner]')?.textContent).toBe('Round 1Opening');
    expect(container.innerHTML).not.toContain('bg-purple');
  });

  it('mounts the opening at frame zero and drives its entry and exit from one held clock', () => {
    mocks.controller = at(0);
    const { container } = render(<DebateFeedPlayer debate={openRounds} active />);
    const banner = container.querySelector('[data-round-banner]') as HTMLElement;
    expect(banner).not.toBeNull();
    expect(banner.style.getPropertyValue('--break-t')).toBe('');
    expect((banner.closest('[data-debate-ready]') as HTMLElement).style.getPropertyValue('--break-t')).toBe('0');
    const exit = container.querySelector('[data-round-banner-out]') as HTMLElement;
    expect(exit.style.animationDelay).toContain('1500ms');
    expect((exit.firstElementChild as HTMLElement).style.animationDelay).toContain('0ms');
    expect(exit.style.animationPlayState).toBe('paused');
    expect((exit.firstElementChild as HTMLElement).style.animationPlayState).toBe('paused');
  });

  it('keeps the round card in a fixed-format debate', () => {
    mocks.controller = at(0.5);
    const { container } = render(<DebateFeedPlayer debate={debate} active />);
    expect(container.querySelector('[data-round-card]')).not.toBeNull();
    expect(container.querySelector('[data-round-banner]')).toBeNull();
  });

  it('labels the round beside the timer with the same existing style in both formats', () => {
    mocks.controller = at(12);
    const open = render(<DebateFeedPlayer debate={openRounds} active />).container;
    const tag = open.querySelector('[data-round-badge] [data-round-tag]');
    expect(tag?.className).not.toContain('uppercase');
    expect(tag?.textContent).toBe('Round 1 · Opening');

    mocks.controller = at(12);
    const fixed = render(<DebateFeedPlayer debate={debate} active />).container;
    expect(open.querySelector('[data-round-badge]')?.className).toBe(
      fixed.querySelector('[data-round-badge]')?.className
    );
    expect(tag?.className).toBe(fixed.querySelector('[data-round-badge] [aria-hidden]')?.className);
    expect(fixed.querySelector('[data-round-badge] [data-round-tag]')).toBeNull();
  });

  it('keeps the classic timer plain throughout the last ten seconds in both formats', () => {
    for (const format of [openRounds, debate]) {
      for (const seconds of [18, 10, 8, 5, 4, 1, 0]) {
        mocks.controller = { ...at(12), turnState: { slot: 1, seconds, progress: 0.75 } };
        const { container, unmount } = render(<DebateFeedPlayer debate={format} active />);
        const timer = container.querySelector('[data-turn-timer]');
        expect(timer?.getAttribute('data-turn-timer')).toBe('steady');
        expect(timer?.innerHTML).not.toMatch(/bg-red|animate-|swell|glow/);
        expect((timer as HTMLElement).style.opacity).toBe(format === openRounds ? PLAYER_FURNITURE_OPACITY : '');
        expect(timer?.querySelector('[data-turn-timer-rim]')?.getAttribute('style')).toContain('90deg');
        expect(timer?.querySelector('[data-turn-timer-rim]')?.className.includes('transition-[--turn-timer-rim]')).toBe(
          format === openRounds
        );
        expect(container.querySelector('[data-round-badge]')?.getAttribute('style')).not.toContain('right:');
        unmount();
      }
    }
  });

  it('draws a claim counter in each corner from the start, and the live cards only in a fixed format', () => {
    mocks.controller = at(12);
    const open = render(<DebateFeedPlayer debate={openRounds} active />).container;
    expect(open.querySelectorAll('[data-testid="claim-counter"]')).toHaveLength(2);
    expect(open.querySelector('[data-testid="claim-stack"]')).toBeNull();

    mocks.controller = at(12);
    const fixed = render(<DebateFeedPlayer debate={debate} active />).container;
    expect(fixed.querySelector('[data-testid="claim-counter"]')).toBeNull();
  });
});

describe('turnTimerScale', () => {
  it('grows a step a second from 10 s, holds at 1.3x from 5 s, and is 1 otherwise', () => {
    expect(turnTimerScale(20)).toBe(1);
    expect(turnTimerScale(9.5)).toBeCloseTo(1.06);
    // The fifth pulse, at 6 s, is the one that reaches the full size.
    expect(turnTimerScale(6.2)).toBeCloseTo(1.24);
    expect(turnTimerScale(5.5)).toBeCloseTo(1.3);
    expect(turnTimerScale(3)).toBe(1.3);
  });
});

describe('Open rounds edited progress bar', () => {
  const openRounds = { ...debate, open_rounds: { required_rebuttal_rounds: 1 } } as unknown as Debate;
  const playbackBreaks: DebatePlaybackController['playbackBreaks'] = {
    breaks: [
      { kind: 'lead_in', roundIndex: 0, nextRoundIndex: 1, decidingStartMs: 30_000, startMs: 30_000, endMs: 38_000 },
      { kind: 'extend', roundIndex: 1, nextRoundIndex: 2, decidingStartMs: 70_000, startMs: 74_000, endMs: 82_000 },
      {
        kind: 'final_end',
        roundIndex: 2,
        nextRoundIndex: null,
        decidingStartMs: 110_000,
        startMs: 117_000,
        endMs: 120_000,
      },
    ],
    earlyEnds: [{ turnIndex: 4, nextTurnIndex: 5, startMs: 90_000, endMs: 93_000, endedSlot: 1, nextSlot: 2 }],
    picks: [],
  };
  const at = (playheadSeconds: number, seekBoth = vi.fn()) =>
    controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds, playbackBreaks, seekBoth, playing: false });

  it('keeps the thumb and fill continuous through every automatic edit and reaches the end', () => {
    mocks.controller = at(31.2);
    const { getByRole, rerender } = render(<DebateFeedPlayer debate={openRounds} active />);
    const slider = getByRole('slider', { name: 'Debate timeline' }) as HTMLInputElement;
    const fill = slider.parentElement!.querySelector('span')!;
    expect(Number(slider.max)).toBe(94.4);
    for (const [before, after, expected] of [
      [31.2, 36.8, 31.2],
      [71.2, 80.8, 65.6],
      [90, 93, 74.8],
      [112.6, 120, 94.4],
    ]) {
      let previousWidth = '';
      for (const seconds of [before, after]) {
        mocks.controller = at(seconds);
        rerender(<DebateFeedPlayer debate={openRounds} active />);
        expect(Number(slider.value)).toBeCloseTo(expected);
        if (previousWidth) expect(fill.style.width).toBe(previousWidth);
        previousWidth = fill.style.width;
      }
    }
    expect(fill.style.width).toBe('100%');
  });

  it('maps dragging and keyboard seeks back to the retained footage on either side of edits', () => {
    const seek = vi.fn();
    const controller = at(40, seek);
    mocks.controller = controller;
    const { getByRole } = render(<DebateFeedPlayer debate={openRounds} active />);
    const slider = getByRole('slider', { name: 'Debate timeline' });
    fireEvent.pointerDown(slider);
    expect(controller.beginScrub).toHaveBeenCalledOnce();
    for (const [displaySeconds, sourceSeconds] of [
      [31.15, 31.15],
      [31.2, 36.8],
      [40, 45.6],
      [65.6, 80.8],
      [94.4, 120],
    ]) {
      fireEvent.change(slider, { target: { value: String(displaySeconds) } });
      expect(seek.mock.lastCall?.[0]).toBeCloseTo(sourceSeconds);
    }
    fireEvent.pointerUp(slider);
    expect(controller.endScrub).toHaveBeenCalledOnce();
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    fireEvent.change(slider, { target: { value: '40' } });
    expect(seek.mock.lastCall?.[0]).toBeCloseTo(45.6);
    fireEvent.keyUp(slider, { key: 'ArrowLeft' });
    expect(controller.beginScrub).toHaveBeenCalledTimes(2);
    expect(controller.endScrub).toHaveBeenCalledTimes(2);
  });

  it('positions claim markers on the edited track but seeks to their precise recording timestamps', () => {
    const seek = vi.fn();
    mocks.controller = at(85, seek);
    mocks.ticker = {
      ...emptyTicker(),
      markers: [
        {
          id: 'claim-after-round-3',
          text: 'An exact claim',
          atMs: 85_000,
          seekMs: 85_250,
          fraction: 85 / 120,
          count: 1,
        },
      ],
    };
    const { getByRole } = render(<DebateFeedPlayer debate={openRounds} active initialSeekSeconds={85.25} />);
    const marker = getByRole('button', { name: 'Jump to: An exact claim' });
    expect(parseFloat(marker.style.left)).toBeCloseTo((69.8 / 94.4) * 100);
    // Incoming deep links and claim clicks both remain on the source clock.
    expect(seek).toHaveBeenLastCalledWith(85.25);
    seek.mockClear();
    fireEvent.click(marker);
    expect(seek).toHaveBeenCalledExactlyOnceWith(85.25);
  });

  it('retains the original track and seek positions for fixed-format debates', () => {
    const seek = vi.fn();
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds: 85.25, seekBoth: seek });
    const { getByRole } = render(<DebateFeedPlayer debate={debate} active />);
    const slider = getByRole('slider', { name: 'Debate timeline' }) as HTMLInputElement;
    expect(Number(slider.max)).toBe(120);
    expect(Number(slider.value)).toBe(85.25);
    fireEvent.change(slider, { target: { value: '40' } });
    expect(seek).toHaveBeenCalledExactlyOnceWith(40);
  });
});

describe('fixed-format announcement clock', () => {
  it('does not read the announcement media clock on fixed-format playhead samples', () => {
    const position = vi.fn(() => 12000);
    mocks.livePosition = position;
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds: 12 });
    const { rerender } = render(<DebateFeedPlayer debate={debate} active />);
    position.mockClear();
    for (const playheadSeconds of [12.25, 12.5, 12.75]) {
      mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds });
      rerender(<DebateFeedPlayer debate={debate} active />);
    }
    expect(position).not.toHaveBeenCalled();
  });
});

describe('Open rounds in-app player: announcement visibility', () => {
  const openRounds = { ...debate, open_rounds: { required_rebuttal_rounds: 1 } } as unknown as Debate;

  // Advance the media independently of React's quarter-second time samples.
  const mediaFrames = (startMs: number) => {
    let positionMs = startMs;
    let id = 0;
    const pending = new Map<number, FrameRequestCallback>();
    mocks.livePosition = () => positionMs;
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(callback => {
      pending.set(++id, callback);
      return id;
    });
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(frame => {
      pending.delete(frame);
    });
    return (ms: number, beforePaint?: () => void) => {
      positionMs = ms;
      const callbacks = [...pending.values()];
      pending.clear();
      act(() => {
        callbacks.forEach(callback => callback(performance.now()));
        beforePaint?.();
      });
    };
  };
  const furniture = (container: HTMLElement) => [
    ...container.querySelectorAll<HTMLElement>('[data-debater-row], [data-claim-corner]'),
  ];
  const expectFurniture = (container: HTMLElement, hidden: boolean, opacity = hidden ? 0 : 1) => {
    const player = container.querySelector<HTMLElement>('[data-debate-ready]')!;
    expect(Number(player.style.getPropertyValue('--debate-furniture-opacity'))).toBeCloseTo(opacity);
    // A second CSS transition would lag behind the title's media-clock fade.
    expect(player.className).not.toContain('transition-[--debate-furniture-opacity]');
    for (const element of furniture(container)) {
      expect(element.style.opacity).toBe(hidden ? '0' : PLAYER_FURNITURE_OPACITY);
      expect(element.style.visibility).toBe(hidden ? 'hidden' : '');
      expect(element.hasAttribute('inert')).toBe(hidden);
    }
  };
  const breakAtSixty = (kind: 'lead_in' | 'extend' | 'final_end') => ({
    breaks: [
      {
        kind,
        roundIndex: 0,
        nextRoundIndex: kind === 'final_end' ? null : 1,
        decidingStartMs: 60_000,
        startMs: 64_000,
        endMs: 72_000,
      },
    ],
    earlyEnds: [],
    picks: [],
  });

  it.each(['lead_in', 'extend', 'final_end'] as const)(
    'hides every covered element in the %s fade start frame',
    kind => {
      const frame = mediaFrames(60_050);
      mocks.controller = controllerFixture({
        mutedByUser: false,
        turnSlot: 1,
        playheadSeconds: 60.05,
        subtitle: 'The current subtitle',
        playbackBreaks: breakAtSixty(kind),
      });
      const { container, queryByText } = render(<DebateFeedPlayer debate={openRounds} active />);
      const player = container.querySelector('[data-debate-ready]') as HTMLElement;
      const overlay = container.querySelector('[data-debate-break]') as HTMLElement;
      expectFurniture(container, false);
      expect(queryByText('The current subtitle')).not.toBeNull();
      frame(60_299);
      expect(player.style.getPropertyValue('--break-t')).toBe('299');
      expectFurniture(container, false);
      frame(60_300, () => expectFurniture(container, true));
      // The dim, title/question, and background visibility all read the same clock and commit before paint.
      expect(player.style.getPropertyValue('--break-t')).toBe('300');
      expect(overlay.style.getPropertyValue('--break-t')).toBe('');
      expectFurniture(container, true);
      expect(queryByText('The current subtitle')).toBeNull();
      expect(container.querySelector('[data-turn-timer]')).toBeNull();
      expect(container.querySelector('[data-round-badge]')).toBeNull();
      frame(60_300); // buffering cannot advance either the fade or the background visibility.
      expectFurniture(container, true);
    }
  );

  it.each([0, 60, 120])('crossfades furniture with the round title starting at %s seconds', start => {
    const frame = mediaFrames(start * 1000 + 1400);
    const turnSegments = [
      {
        turn_index: start / 30,
        participant_slot: 1,
        output_start_ms: start * 1000,
        output_end_ms: (start + 30) * 1000,
        duration_ms: 30000,
      },
    ] as DebateMediaTurnSegment[];
    const at = (playheadSeconds: number, playing = true) => ({
      ...controllerFixture({
        mutedByUser: false,
        turnSlot: 1,
        playheadSeconds,
        playing,
        turnSegments,
        subtitle: 'Speaking again',
      }),
      turnSpans: turnSpansFromSegments(turnSegments),
    });
    mocks.controller = at(start + 1.4);
    const { container, rerender, queryByText } = render(<DebateFeedPlayer debate={openRounds} active />);
    expectFurniture(container, true);
    expect(container.querySelector('[data-round-banner-out]')?.getAttribute('style')).toContain('1500ms');
    frame(start * 1000 + 1500, () => expectFurniture(container, true));
    frame(start * 1000 + 1650, () => expectFurniture(container, false, 0.5));
    expect(queryByText('Speaking again')).not.toBeNull();
    for (const selector of ['[data-turn-timer]', '[data-round-badge]']) {
      expect((container.querySelector(selector) as HTMLElement).style.opacity).toBe(PLAYER_FURNITURE_OPACITY);
    }
    // A paused fade holds exactly halfway, rather than letting a wall-clock CSS transition finish.
    mocks.controller = at(start + 1.65, false);
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    frame(start * 1000 + 1650);
    expectFurniture(container, false, 0.5);
    mocks.controller = at(start + 1.65);
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    frame(start * 1000 + 1800, () => expectFurniture(container, false));
    // Late samples cannot replay the shared exit or hide restored furniture.
    for (const age of [1.72, 1.9, 1.75, 2]) {
      mocks.controller = at(start + age);
      rerender(<DebateFeedPlayer debate={openRounds} active />);
      expectFurniture(container, false);
      frame(start * 1000 + 1850);
      expectFurniture(container, false);
    }
  });

  it('keeps restored names and counters visible when the media clock jitters backwards across the opening boundary', () => {
    const frame = mediaFrames(1_400);
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds: 1.4 });
    const { container } = render(<DebateFeedPlayer debate={openRounds} active />);
    expectFurniture(container, true);
    for (const ms of [1_801, 1_795, 1_820, 1_780, 1_840]) {
      frame(ms, () => expectFurniture(container, false));
    }
  });

  it('does not replay the opening after a stale sample arrives while the media clock is unavailable', () => {
    const frame = mediaFrames(1_400);
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds: 1.4 });
    const { container, rerender } = render(<DebateFeedPlayer debate={openRounds} active />);
    frame(1_850);
    expectFurniture(container, false);
    mocks.livePosition = null;
    for (const sample of [1.9, 1.72, 1.95, 0.5, 1.75]) {
      mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds: sample });
      rerender(<DebateFeedPlayer debate={openRounds} active />);
      expectFurniture(container, false);
    }
  });

  it.each(['lead_in', 'extend'] as const)('holds the %s title continuously across the video seek and blend', kind => {
    const frame = mediaFrames(61_200);
    const playbackBreaks = breakAtSixty(kind);
    const at = (playheadSeconds: number, playing = true) =>
      controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds, playing, playbackBreaks });
    mocks.controller = at(61.2);
    const { container, rerender } = render(<DebateFeedPlayer debate={openRounds} active />);
    const player = container.querySelector<HTMLElement>('[data-debate-ready]')!;
    const banner = container.querySelector('[data-debate-banner]');
    expect(player.style.getPropertyValue('--break-t')).toBe('1200');
    expectFurniture(container, true);
    // The automatic seek changes the raw clock by 9.6 s, but cannot advance the title's phase.
    frame(70_800);
    expect(player.style.getPropertyValue('--break-t')).toBe('1200');
    expectFurniture(container, true);
    mocks.controller = at(70.8);
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    expect(container.querySelector('[data-debate-banner]')).toBe(banner);
    frame(70_800); // decoding/buffering holds the announcement, too.
    expect(player.style.getPropertyValue('--break-t')).toBe('1200');
    frame(71_200); // the 400ms video blend is complete, with 500ms left before the title's exit.
    expect(player.style.getPropertyValue('--break-t')).toBe('1600');
    expectFurniture(container, true);
    mocks.controller = at(71.2, false);
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    expect(player.style.getPropertyValue('--break-t')).toBe('1600');
    mocks.controller = at(71.2);
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    frame(71_700, () => expectFurniture(container, true));
    frame(71_850, () => expectFurniture(container, false, 0.5));
    frame(72_000, () => expectFurniture(container, false));
  });

  it.each(['lead_in', 'extend'] as const)('crossfades furniture with the %s title after its round cut', kind => {
    const frame = mediaFrames(71_700);
    const playbackBreaks = breakAtSixty(kind);
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds: 71.7, playbackBreaks });
    const { container, rerender } = render(<DebateFeedPlayer debate={openRounds} active />);
    expectFurniture(container, true);
    const exitAt = 71_700;
    const fadeEnd = exitAt + 300;
    frame(exitAt, () => expectFurniture(container, true));
    const out = container.querySelector('[data-debate-banner-out]') as HTMLElement;
    expect(out.style.animationDelay).toContain('2100ms');
    frame(exitAt + 150, () => expectFurniture(container, false, 0.5));
    // Buffering and small backwards reads keep the title and furniture in the same phase.
    frame(exitAt + 150, () => expectFurniture(container, false, 0.5));
    frame(exitAt + 140, () => expectFurniture(container, false, 0.5));
    frame(fadeEnd, () => expectFurniture(container, false));
    frame(72_000, () => expectFurniture(container, false));
    for (const sample of [72.1, 62.9, 72.2]) {
      mocks.controller = controllerFixture({
        mutedByUser: false,
        turnSlot: 2,
        playheadSeconds: sample,
        playbackBreaks,
      });
      rerender(<DebateFeedPlayer debate={openRounds} active />);
      expectFurniture(container, false);
      frame(72_200);
      expectFurniture(container, false);
    }
    mocks.livePosition = null;
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 2, playheadSeconds: 62.9, playbackBreaks });
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    expectFurniture(container, false);
    const seekBack = vi.fn<(seconds: number) => void>();
    seekBack.mockImplementation(seconds => {
      mocks.controller = controllerFixture({
        mutedByUser: false,
        turnSlot: 2,
        playheadSeconds: seconds,
        playbackBreaks,
        seekBoth: seekBack,
      });
    });
    seekBack(62.9);
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    fireEvent.change(container.querySelector('input[type="range"]') as HTMLInputElement, {
      target: { value: '60.9' },
    });
    expect((container.querySelector('[data-debate-ready]') as HTMLElement).style.getPropertyValue('--break-t')).toBe(
      '900'
    );
    expectFurniture(container, true);
  });

  it.each([1, 2] as const)('fades in the incoming timer on slot %s after the cut and keeps it into the round', slot => {
    const frame = mediaFrames(71_600);
    const playbackBreaks = breakAtSixty('extend');
    const turnSegments: DebateMediaTurnSegment[] = [
      { turn_index: 0, participant_slot: 1, output_start_ms: 0, output_end_ms: 30_000, duration_ms: 30_000 },
      { turn_index: 1, participant_slot: 2, output_start_ms: 30_000, output_end_ms: 60_000, duration_ms: 30_000 },
      {
        turn_index: 2,
        participant_slot: slot,
        output_start_ms: 72_000,
        output_end_ms: 102_000,
        countdown_start_ms: 72_000,
        duration_ms: 30_000,
      },
    ];
    const at = (playheadSeconds: number) => ({
      ...controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds, turnSegments, playbackBreaks }),
      turnSpans: turnSpansFromSegments(turnSegments),
      turnState: turnStateFromSegments(turnSegments, playheadSeconds),
    });
    mocks.controller = at(71.6);
    const { container, rerender } = render(<DebateFeedPlayer debate={openRounds} active />);
    expect(container.querySelector('[data-turn-timer]')).toBeNull();
    frame(71_850, () => expectFurniture(container, false, 0.5));
    const tile = container.querySelector(`[data-debate-slot="${slot}"]`)!;
    const timer = tile.querySelector<HTMLElement>('[data-turn-timer]')!;
    const badge = tile.querySelector<HTMLElement>('[data-round-badge]')!;
    expect(timer.textContent).toBe('0:30');
    expect(timer.style.opacity).toBe(PLAYER_FURNITURE_OPACITY);
    expect(badge.style.opacity).toBe(PLAYER_FURNITURE_OPACITY);
    expect(badge.getAttribute('data-round-badge')).toBe('Round 2 · Rebuttal');
    // Preparing the visual countdown must not open the mic during the break.
    for (const video of container.querySelectorAll('video')) expect(video.muted).toBe(true);
    frame(72_000);
    mocks.controller = at(72);
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    expectFurniture(container, false);
    expect(tile.querySelector('[data-turn-timer]')).toBe(timer);
    expect(tile.querySelector('[data-round-badge]')).toBe(badge);
    expect(timer.textContent).toBe('0:30');
  });

  it('does not flash the background between the final wrap and the end card, and restores it on replay', () => {
    const frame = mediaFrames(63_100);
    const playbackBreaks = breakAtSixty('final_end');
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds: 63.1, playbackBreaks });
    const { container, rerender } = render(<DebateFeedPlayer debate={openRounds} active />);
    expectFurniture(container, true);
    frame(72_000);
    expectFurniture(container, true);
    mocks.controller = controllerFixture({
      mutedByUser: false,
      turnSlot: 1,
      playheadSeconds: 72.1,
      playbackBreaks,
      playbackEnded: false,
    });
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    expectFurniture(container, true);
    mocks.controller = controllerFixture({
      mutedByUser: false,
      turnSlot: 1,
      playheadSeconds: 72.1,
      playbackBreaks,
      playbackEnded: true,
    });
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    expectFurniture(container, true);
    frame(12_000);
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds: 12, playbackBreaks });
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    expectFurniture(container, false);
  });

  it('hides and restores covered furniture together through every round, a pause, and the final wrap', () => {
    const subtitle = 'The current subtitle';
    const at = (playheadSeconds: number, playing = true, finalWrap = false) =>
      controllerFixture({
        mutedByUser: false,
        turnSlot: 1,
        playheadSeconds,
        playing,
        subtitle,
        playbackBreaks: {
          breaks: finalWrap
            ? [
                {
                  kind: 'final_end',
                  roundIndex: 1,
                  nextRoundIndex: null,
                  decidingStartMs: 60_000,
                  startMs: 64_000,
                  endMs: 72_000,
                },
              ]
            : [],
          earlyEnds: [],
          picks: [],
        },
      });
    mocks.controller = at(12);
    const { container, rerender, queryByText } = render(<DebateFeedPlayer debate={openRounds} active />);
    const top = container.querySelector('[data-debate-slot="1"]') as HTMLElement;
    const row = top.querySelector('[data-debater-row]') as HTMLElement;
    const furniture = [...container.querySelectorAll<HTMLElement>('[data-debater-row], [data-claim-corner]')];
    expect(furniture).toHaveLength(4);
    fireEvent.focus(row.querySelector('button') as HTMLElement);
    fireEvent.click(top.querySelector('[data-testid="claim-counter"]') as HTMLElement);

    for (const [seconds, playing, wrap] of [
      [0.1, true, false],
      [0.5, false, false],
      [1.4, true, false],
      [60.1, true, false],
      [62.2, true, true],
      [63, false, true],
    ] as const) {
      mocks.controller = at(seconds, playing, wrap);
      rerender(<DebateFeedPlayer debate={openRounds} active />);
      expect(container.querySelector(wrap ? '[data-debate-banner="wrap"]' : '[data-round-banner]')).not.toBeNull();
      for (const element of furniture) {
        expect(element.style.opacity).toBe('0');
        expect(element.style.visibility).toBe('hidden');
        expect(element.hasAttribute('inert')).toBe(true);
        expect(element.className).not.toContain('transition-[padding-bottom,opacity]');
      }
      expect(queryByText(subtitle)).toBeNull();
      expect(container.querySelector('[data-turn-timer]')).toBeNull();
      expect(container.querySelector('[data-round-badge]')).toBeNull();
    }

    mocks.controller = at(12);
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    for (const element of furniture) {
      expect(element.style.opacity).toBe(PLAYER_FURNITURE_OPACITY);
      expect(element.style.visibility).toBe('');
      expect(element.hasAttribute('inert')).toBe(false);
    }
    expect(queryByText(subtitle)).not.toBeNull();
    expect(container.querySelector('[data-turn-timer]')).not.toBeNull();
    expect(container.querySelector('[data-round-badge]')).not.toBeNull();
  });

  it.each([
    '[data-debate-slot="1"] [data-debater-row] button',
    '[data-debate-slot="1"] [data-claim-corner] button',
    '[data-debate-slot="2"] [data-debater-row] button',
    '[data-debate-slot="2"] [data-claim-corner] button',
  ])('moves focus from %s before hiding and restores it during the shared fade-in', selector => {
    const frame = mediaFrames(60050);
    mocks.controller = controllerFixture({
      mutedByUser: false,
      turnSlot: 1,
      playheadSeconds: 60.05,
      playbackBreaks: breakAtSixty('extend'),
    });
    const { container } = render(<DebateFeedPlayer debate={openRounds} active />);
    const original = container.querySelector<HTMLElement>(selector)!;
    const persistent = original
      .closest('[data-debate-slot]')!
      .querySelector<HTMLElement>('[aria-label="Pause or play"]')!;
    const focus = persistent.focus.bind(persistent);
    vi.spyOn(persistent, 'focus').mockImplementation(options => {
      expect(original.closest('[inert]')).toBeNull();
      focus(options);
    });
    act(() => original.focus());
    expect(document.activeElement).toBe(original);
    frame(60300);
    expect(document.activeElement).toBe(persistent);
    expectFurniture(container, true);
    frame(72000 - 150);
    expect(document.activeElement).toBe(original);
  });

  it('does not restore announcement focus after the viewer chooses another control, even if they return', () => {
    const frame = mediaFrames(60050);
    mocks.controller = controllerFixture({
      mutedByUser: false,
      turnSlot: 1,
      playheadSeconds: 60.05,
      playbackBreaks: breakAtSixty('extend'),
    });
    const { container } = render(<DebateFeedPlayer debate={openRounds} active />);
    const original = container.querySelector<HTMLElement>('[data-debater-row] button')!;
    const persistent = container.querySelectorAll<HTMLElement>('[aria-label="Pause or play"]');
    act(() => original.focus());
    frame(60300);
    expect(document.activeElement).toBe(persistent[0]);
    act(() => {
      persistent[1].focus();
      persistent[0].focus();
    });
    frame(71850);
    expect(document.activeElement).toBe(persistent[0]);
  });

  it('does not carry a covered Open rounds announcement into a fixed-format card', () => {
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds: 0.5 });
    const { container, rerender } = render(<DebateFeedPlayer debate={openRounds} active />);
    expect(furniture(container).every(element => element.hasAttribute('inert'))).toBe(true);
    rerender(<DebateFeedPlayer debate={debate} active />);
    for (const element of furniture(container)) {
      expect(element.hasAttribute('inert')).toBe(false);
      expect(element.style.visibility).toBe('');
    }
  });

  it('puts play and pause feedback above the popup without dismissing a paused announcement', () => {
    const controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playheadSeconds: 0.5 });
    mocks.controller = controller;
    const { container, rerender } = render(<DebateFeedPlayer debate={openRounds} active />);
    const video = container.querySelector('[aria-label="Pause or play"]') as HTMLElement;
    fireEvent.click(video);
    expect(controller.togglePlayback).toHaveBeenCalledOnce();
    const feedback = container.querySelector('[data-playback-feedback]') as HTMLElement;
    expect(feedback.className).toContain('z-30');
    expect(feedback.className).toContain('opacity-100');

    mocks.controller = { ...controller, playing: false };
    rerender(<DebateFeedPlayer debate={openRounds} active />);
    expect(container.querySelector('[data-round-banner]')).not.toBeNull();
    fireEvent.click(video);
    expect(controller.togglePlayback).toHaveBeenCalledTimes(2);
    expect(feedback.className).toContain('z-30');
    expect(feedback.className).toContain('opacity-100');
  });

  // Copilot, #2843: under a banner the corner faded out but stayed clickable, and an open list faded
  // with it.
  it('keeps an active claim list hidden while an announcement covers it', () => {
    const extend = {
      kind: 'extend' as const,
      roundIndex: 0,
      nextRoundIndex: 1,
      decidingStartMs: 60_000,
      startMs: 64_000,
      endMs: 72_000,
    };
    mocks.controller = controllerFixture({
      mutedByUser: false,
      turnSlot: 1,
      playheadSeconds: 62,
      playbackBreaks: { breaks: [extend], earlyEnds: [], picks: [] },
    });
    const { container } = render(<DebateFeedPlayer debate={openRounds} active />);
    const corner = () => container.querySelector('[data-debate-slot="1"] [data-claim-corner]') as HTMLElement;
    expect(corner().style.opacity).toBe('0');
    expect(corner().hasAttribute('data-yield')).toBe(true);

    act(() => (container.querySelector('[data-debate-slot="1"] [data-testid="claim-counter"]') as HTMLElement).click());
    expect(corner().style.opacity).toBe('0');
    expect(corner().style.visibility).toBe('hidden');
    expect(corner().hasAttribute('inert')).toBe(true);
    expect(corner().hasAttribute('data-yield')).toBe(true);
  });

  it('never shows a Last word label, including before a pick', () => {
    // Round 2's closing turn (index 3) ends at 120 s and an Extend pick follows it.
    const turnSegments: DebateMediaTurnSegment[] = [
      { turn_index: 2, participant_slot: 1, output_start_ms: 60_000, output_end_ms: 90_000, duration_ms: 30_000 },
      { turn_index: 3, participant_slot: 2, output_start_ms: 90_000, output_end_ms: 120_000, duration_ms: 30_000 },
    ];
    const playbackBreaks = {
      breaks: [
        {
          kind: 'extend' as const,
          roundIndex: 1,
          nextRoundIndex: 2,
          decidingStartMs: 120_000,
          startMs: 124_000,
          endMs: 132_000,
        },
      ],
      earlyEnds: [],
      picks: [],
    };
    const tagAt = (seconds: number) => {
      mocks.controller = controllerFixture({
        mutedByUser: false,
        turnSlot: 1,
        playheadSeconds: seconds,
        turnSegments,
        playbackBreaks,
      });
      const { container } = render(<DebateFeedPlayer debate={openRounds} active />);
      return [...container.querySelectorAll('[data-last-word]')];
    };
    expect(tagAt(100)).toEqual([]);
    expect(tagAt(70)).toEqual([]);
  });
});

describe('holding the full recordings until the viewer asks (feed bandwidth)', () => {
  beforeEach(() => {
    getDefaultStore().set(feedFullPlaybackStartedAtom, false);
    mocks.mediaAttached = [];
  });
  afterEach(() => {
    getDefaultStore().set(feedFullPlaybackStartedAtom, false);
  });

  const stills = { slot1: 'https://cdn.test/still-1.jpg', slot2: 'https://cdn.test/still-2.jpg' };

  it('mounts no recording on a held card, shows the stills and a Play control, and starts nothing', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, getByRole, queryByRole } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    expect(container.querySelectorAll('video')).toHaveLength(0);
    expect(container.querySelectorAll('[data-debate-poster]')).toHaveLength(2);
    expect(getByRole('button', { name: 'Play debate' })).toBeTruthy();
    // Nothing to mute, and nothing to scrub, until there is a recording.
    expect(queryByRole('button', { name: 'Unmute' })).toBeNull();
    expect(container.querySelector('input[type="range"]')).toBeNull();
    expect(container.querySelector('[data-debate-full-playback-held="true"]')).toBeTruthy();
    // Detached, so the hook lapses and re-signs its URLs as it does for a released card.
    expect(mocks.mediaAttached.at(-1)).toBe(false);
    const controller = mocks.controller as DebatePlaybackController;
    expect(controller.resumeBoth).not.toHaveBeenCalled();
  });

  it('says nothing is loading on a held card without a still', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false });
    const { container } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    expect(container.textContent).not.toContain('Loading');
  });

  it('attaches both recordings when Play is pressed', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, getByRole, queryByRole } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    fireEvent.click(getByRole('button', { name: 'Play debate' }));

    const videos = Array.from(container.querySelectorAll('video'));
    expect(videos.map(video => video.getAttribute('src'))).toEqual([
      'https://cdn.test/slot1.webm',
      'https://cdn.test/slot2.webm',
    ]);
    expect(container.querySelector('[data-debate-full-playback-held="false"]')).toBeTruthy();
    // The pair's own controls take over from the held card's one.
    expect(queryByRole('button', { name: 'Unmute' })).toBeTruthy();
    expect(mocks.mediaAttached.at(-1)).toBe(true);
    expect(getDefaultStore().get(feedFullPlaybackStartedAtom)).toBe(true);
  });

  it('reports the Play that lifts the hold once, after the recordings attach', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });

    const attachedWhenReported: boolean[] = [];
    mocks.control = vi.fn(() => attachedWhenReported.push(mocks.analyticsAttached.at(-1) ?? false));
    const { getByRole } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    fireEvent.click(getByRole('button', { name: 'Play debate' }));

    expect(mocks.control).toHaveBeenCalledOnce();
    expect(mocks.control).toHaveBeenCalledWith('play');
    expect(attachedWhenReported).toEqual([true]);
  });

  it('reports a held card’s Play pressed while scrolling in only once it is active', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { getByRole, rerender } = render(<DebateFeedPlayer debate={debate} active={false} holdFullPlayback />);

    fireEvent.click(getByRole('button', { name: 'Play debate' }));
    expect(mocks.control).not.toHaveBeenCalled();

    rerender(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
    expect(mocks.control).toHaveBeenCalledOnce();
    expect(mocks.control).toHaveBeenCalledWith('play');
  });

  it('reports the Play from a tap on a held card’s video, after the recordings attach', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const attachedWhenReported: boolean[] = [];
    mocks.control = vi.fn(() => attachedWhenReported.push(mocks.analyticsAttached.at(-1) ?? false));
    const { getAllByRole } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    fireEvent.click(getAllByRole('button', { name: 'Pause or play' })[0]);

    expect(mocks.control).toHaveBeenCalledOnce();
    expect(mocks.control).toHaveBeenCalledWith('play');
    expect(attachedWhenReported).toEqual([true]);
  });

  it('reports each Play and Pause after the hold lifts once each, as before the hold', () => {
    const fixture = (playing: boolean) =>
      controllerFixture({ mutedByUser: true, turnSlot: 1, playing, posters: stills });
    mocks.controller = fixture(false);
    const { getAllByRole, getByRole, rerender } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    fireEvent.click(getByRole('button', { name: 'Play debate' }));
    mocks.controller = fixture(true);
    rerender(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
    fireEvent.click(getAllByRole('button', { name: 'Pause debate' })[0]);
    mocks.controller = fixture(false);
    rerender(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
    fireEvent.click(getAllByRole('button', { name: 'Play debate' })[0]);

    expect(mocks.control.mock.calls.map(([control]) => control)).toEqual(['play', 'pause', 'play']);
  });

  it("gives the full-screen viewer's keyboard a Pause beside sound, the corner's only other control (GEO-3973)", () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: true });
    const { getAllByRole } = render(<DebateFeedPlayer debate={debate} active chrome="viewer" />);

    const pause = getAllByRole('button', { name: 'Pause debate' });
    expect(pause).toHaveLength(1);
    expect(pause[0]!.className).toContain('sr-only');
    fireEvent.click(pause[0]!);

    expect(mocks.control).toHaveBeenCalledWith('pause');
  });

  it("leaves a tap on the viewer's video to its transport, and a paused debate's Play to it too (GEO-3973)", () => {
    const controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: true });
    mocks.controller = controller;
    const { getAllByRole, queryByRole, rerender } = render(<DebateFeedPlayer debate={debate} active chrome="viewer" />);
    const tile = getAllByRole('button', { name: 'Pause or play' })[0]!;

    // A pointer's click carries a click count; the viewer's stage shows its transport for it.
    fireEvent.click(tile, { detail: 1 });
    expect(controller.togglePlayback).not.toHaveBeenCalled();
    // Enter or Space on the focused tile is a click with none, and still pauses.
    fireEvent.click(tile, { detail: 0 });
    expect(controller.togglePlayback).toHaveBeenCalledOnce();

    mocks.controller = { ...controller, playing: false, userPaused: true };
    rerender(<DebateFeedPlayer debate={debate} active chrome="viewer" />);
    expect(queryByRole('button', { name: 'Resume debate' })).toBeNull();
  });

  it('keeps a Play tap while scrolling into view and starts only once active', () => {
    const fixture = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    mocks.controller = fixture;
    const { container, getByRole, rerender } = render(
      <DebateFeedPlayer debate={debate} active={false} holdFullPlayback />
    );
    fireEvent.click(getByRole('button', { name: 'Play debate' }));
    const videos = Array.from(container.querySelectorAll('video'));
    expect(videos).toHaveLength(2);
    for (const video of videos) {
      Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
      fireEvent(video, new Event('canplay'));
    }
    expect(fixture.resumeBoth).not.toHaveBeenCalled();

    rerender(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
    expect(fixture.resumeBoth).toHaveBeenCalledOnce();
  });

  it('lifts the hold from a tap anywhere on the video, too', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, getAllByRole } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    fireEvent.click(getAllByRole('button', { name: 'Pause or play' })[0]);

    expect(container.querySelectorAll('video')).toHaveLength(2);
    // The tap lifted the hold; it did not also toggle the not-yet-attached pair.
    const controller = mocks.controller as DebatePlaybackController;
    expect(controller.togglePlayback).not.toHaveBeenCalled();
  });

  it('lifts the hold for every player once the viewer has started one', () => {
    getDefaultStore().set(feedFullPlaybackStartedAtom, true);
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, posters: stills });
    const { container, queryByRole } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    expect(container.querySelectorAll('video')).toHaveLength(2);
    expect(queryByRole('button', { name: 'Play debate' })).toBeNull();
  });

  it('plays as before when the card is not held', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, posters: stills });
    const { container, queryByRole } = render(<DebateFeedPlayer debate={debate} active />);

    expect(container.querySelectorAll('video')).toHaveLength(2);
    expect(queryByRole('button', { name: 'Play debate' })).toBeNull();
    expect(mocks.mediaAttached.at(-1)).toBe(true);
  });

  it('loops both supplied preview clips on the active held card, and shows both stills for a lone clip', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const pair = { slot1: 'https://cdn.test/preview-1.mp4', slot2: 'https://cdn.test/preview-2.mp4' };
    const { container, rerender } = render(
      <DebateFeedPlayer debate={debate} active holdFullPlayback previewClips={pair} />
    );

    const clips = Array.from(container.querySelectorAll<HTMLVideoElement>('video[data-debate-preview-clip]'));
    expect(clips.map(clip => clip.getAttribute('src'))).toEqual([pair.slot1, pair.slot2]);
    for (const clip of clips) {
      expect(clip.muted).toBe(true);
      expect(clip.loop).toBe(true);
    }
    // Only clips: the full recordings are still held.
    expect(container.querySelectorAll('video')).toHaveLength(2);

    // GEO-3641: one debater moving beside the other's still reads as broken, so neither moves.
    rerender(
      <DebateFeedPlayer debate={debate} active holdFullPlayback previewClips={{ slot1: pair.slot1, slot2: null }} />
    );
    expect(container.querySelectorAll('video')).toHaveLength(0);

    rerender(<DebateFeedPlayer debate={debate} active={false} holdFullPlayback previewClips={pair} />);
    expect(container.querySelectorAll('video')).toHaveLength(0);
  });

  it("leaves the next card's feed rendition at metadata and still buffers a raw recording", () => {
    getDefaultStore().set(feedFullPlaybackStartedAtom, true);
    mocks.controller = controllerFixture({
      mutedByUser: true,
      turnSlot: 1,
      playing: false,
      renditions: { slot1: true, slot2: false },
    });
    const { container } = render(<DebateFeedPlayer debate={debate} active={false} preload buffer holdFullPlayback />);

    const [slot1, slot2] = Array.from(container.querySelectorAll('video'));
    expect(slot1.getAttribute('preload')).toBe('metadata');
    expect(slot2.getAttribute('preload')).toBe('auto');
  });
});

describe('tap to play, outside a feed (GEO-3812)', () => {
  beforeEach(() => {
    getDefaultStore().set(feedFullPlaybackStartedAtom, false);
    mocks.mediaAttached = [];
    streamMocks.streamsFully = false;
  });
  afterEach(() => {
    getDefaultStore().set(feedFullPlaybackStartedAtom, false);
    streamMocks.streamsFully = false;
  });

  const stills = { slot1: 'https://cdn.test/still-1.jpg', slot2: 'https://cdn.test/still-2.jpg' };

  /** An element that keeps its own `paused`, as a browser's does, so a play inside the tap shows. */
  function playable(video: HTMLVideoElement) {
    let paused = true;
    Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
    video.play = () => {
      paused = false;
      return Promise.resolve();
    };
  }

  /** A paused controller whose toggle starts both elements, as `resumeBoth` does inside a tap. */
  function pausedController(overrides: Partial<Parameters<typeof controllerFixture>[0]> = {}) {
    const controller = controllerFixture({
      mutedByUser: true,
      turnSlot: 1,
      playing: false,
      posters: stills,
      ...overrides,
    });
    controller.togglePlayback.mockImplementation(() => {
      for (const video of document.querySelectorAll('video')) void video.play();
    });
    mocks.controller = controller;
    return controller;
  }

  it('waits on its stills and Play with its recordings attached, paused, and starts nothing', () => {
    const controller = pausedController();
    previewMocks.enabled = [];
    const { container, getByRole, queryByRole } = render(
      <DebateFeedPlayer debate={debate} active={false} preload tapToPlay holdFullPlayback />
    );

    expect(getByRole('button', { name: 'Play debate' })).toBeTruthy();
    expect(container.querySelector('[data-debate-full-playback-held="true"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-debate-poster]')).toHaveLength(2);
    // The elements exist, so a tap can start them — hidden, so the stills are what shows, even once
    // both have a frame they could paint over them.
    const videos = Array.from(container.querySelectorAll('video'));
    expect(videos).toHaveLength(2);
    for (const video of videos) {
      Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
      fireEvent(video, new Event('canplay'));
    }
    for (const video of videos) expect(video.classList.contains('opacity-0')).toBe(true);
    expect(mocks.mediaAttached.at(-1)).toBe(true);
    // Nothing else of the player's until it plays.
    expect(queryByRole('button', { name: 'Unmute' })).toBeNull();
    expect(container.querySelector('input[type="range"]')).toBeNull();
    expect(controller.resumeBoth).not.toHaveBeenCalled();
    expect(controller.togglePlayback).not.toHaveBeenCalled();
    // And no preview loop in place of the stills.
    expect(previewMocks.enabled.every(enabled => !enabled)).toBe(true);
  });

  it.each([
    ['a full card', false],
    ['a compact gallery card', true],
  ])('on %s, starts both recordings inside the tap, with sound, reported once', (_label, reducedOverlays) => {
    const controller = pausedController();
    const onPlaybackRequest = vi.fn();
    const { container, getByRole, queryByRole, rerender } = render(
      <DebateFeedPlayer
        debate={debate}
        active={false}
        preload
        tapToPlay
        holdFullPlayback
        reducedOverlays={reducedOverlays}
        onPlaybackRequest={onPlaybackRequest}
      />
    );
    const videos = Array.from(container.querySelectorAll('video'));
    videos.forEach(playable);

    fireEvent.click(getByRole('button', { name: 'Play debate' }));

    expect(onPlaybackRequest).toHaveBeenCalledOnce();
    // Started inside the tap, not left for the autoplay effect a render later, which is what lets
    // the browser give it sound: so the sound goes on, and the elements are unlocked for it.
    expect(controller.togglePlayback).toHaveBeenCalledOnce();
    expect(videos.every(video => !video.paused)).toBe(true);
    expect(videos.every(isGestureVideoUnlocked)).toBe(true);
    expect(controller.setMutedByUser).toHaveBeenCalledWith(false, 'inferred');
    expect(mocks.control.mock.calls).toEqual([['play'], ['unmute', { source: 'play' }]]);
    // A tap on one debate is not the viewer opting the feeds out of their hold.
    expect(getDefaultStore().get(feedFullPlaybackStartedAtom)).toBe(false);

    mocks.controller = { ...controller, playing: true };
    rerender(
      <DebateFeedPlayer
        debate={debate}
        active
        preload
        tapToPlay
        holdFullPlayback
        reducedOverlays={reducedOverlays}
        onPlaybackRequest={onPlaybackRequest}
      />
    );
    expect(queryByRole('button', { name: 'Play debate' })).toBeNull();
    expect(container.querySelector('[data-debate-full-playback-held="false"]')).toBeTruthy();
    for (const video of container.querySelectorAll('video')) expect(video.classList.contains('opacity-0')).toBe(false);
    expect(mocks.control).toHaveBeenCalledTimes(2);
  });

  it('plays from a tap anywhere on the video, too', () => {
    const controller = pausedController();
    const onPlaybackRequest = vi.fn();
    const { getAllByRole } = render(
      <DebateFeedPlayer debate={debate} active={false} tapToPlay onPlaybackRequest={onPlaybackRequest} />
    );

    fireEvent.click(getAllByRole('button', { name: 'Pause or play' })[0]);

    expect(onPlaybackRequest).toHaveBeenCalledOnce();
    expect(controller.togglePlayback).toHaveBeenCalledOnce();
  });

  it('never lifts the feeds’ hold while it plays, pauses and plays again', () => {
    const controller = pausedController();
    const { getAllByRole } = render(<DebateFeedPlayer debate={debate} active tapToPlay holdFullPlayback />);

    fireEvent.click(getAllByRole('button', { name: 'Play debate' })[0]);

    expect(controller.togglePlayback).toHaveBeenCalledOnce();
    expect(getDefaultStore().get(feedFullPlaybackStartedAtom)).toBe(false);
  });

  it('reports a tap made before its media is ready once, when the media arrives', () => {
    const controller = pausedController({ ready: false });
    const onPlaybackRequest = vi.fn();
    const props = { debate, preload: true, tapToPlay: true, onPlaybackRequest };
    const { getByRole, rerender } = render(<DebateFeedPlayer {...props} active={false} />);

    fireEvent.click(getByRole('button', { name: 'Play debate' }));
    expect(onPlaybackRequest).toHaveBeenCalledOnce();
    // Nothing to start inside the tap; once active, the autoplay effect starts it (muted).
    expect(controller.togglePlayback).not.toHaveBeenCalled();
    expect(mocks.control).not.toHaveBeenCalled();

    rerender(<DebateFeedPlayer {...props} active />);
    expect(mocks.control).not.toHaveBeenCalled();

    mocks.controller = { ...controller, ready: true };
    rerender(<DebateFeedPlayer {...props} active />);
    expect(mocks.control.mock.calls).toEqual([['play']]);

    rerender(<DebateFeedPlayer {...props} active />);
    expect(mocks.control).toHaveBeenCalledOnce();
  });

  it('neither loops preview clips nor starts from Stream while it waits', () => {
    streamMocks.streamsFully = true;
    const controller = pausedController();
    const pair = { slot1: 'https://cdn.test/preview-1.mp4', slot2: 'https://cdn.test/preview-2.mp4' };
    const { container, getByRole } = render(
      <DebateFeedPlayer debate={debate} active={false} preload buffer tapToPlay holdFullPlayback previewClips={pair} />
    );

    expect(container.querySelector('video[data-debate-preview-clip]')).toBeNull();
    expect(getByRole('button', { name: 'Play debate' })).toBeTruthy();
    expect(controller.resumeBoth).not.toHaveBeenCalled();
  });

  it('comes back from a pause and a scroll away on Play, resuming where it was', () => {
    // Paused, scrolled away (its tap let go), and back: inactive again, so Play, and Play resumes.
    const controller = pausedController({ playheadSeconds: 42 });
    const { getByRole, queryByRole } = render(<DebateFeedPlayer debate={debate} active={false} tapToPlay />);
    expect(queryByRole('button', { name: 'Resume debate' })).toBeNull();

    fireEvent.click(getByRole('button', { name: 'Play debate' }));

    expect(controller.togglePlayback).toHaveBeenCalledOnce();
    expect(controller.playFromStart).not.toHaveBeenCalled();
    expect(controller.seekBoth).not.toHaveBeenCalled();
  });

  it('offers only Play on an ended debate that is waiting, and Play replays it', () => {
    const controller = pausedController({ playbackEnded: true });
    const { getByRole, queryByRole, container } = render(<DebateFeedPlayer debate={debate} active={false} tapToPlay />);
    container.querySelectorAll('video').forEach(video => playable(video));
    expect(queryByRole('button', { name: 'Replay debate' })).toBeNull();

    fireEvent.click(getByRole('button', { name: 'Play debate' }));

    // The controller's toggle replays an ended debate; going through it is what lets the sound on.
    expect(controller.togglePlayback).toHaveBeenCalledOnce();
    expect(controller.setMutedByUser).toHaveBeenCalledWith(false, 'inferred');
    expect(mocks.control.mock.calls).toEqual([['replay'], ['unmute', { source: 'play' }]]);
  });

  // The autoplay effect starts neither an ended debate nor a paused one, so a tap that had to wait
  // for its media (URLs re-signing after a while off screen) would land on the end card or the
  // paused glyph and need a second tap.
  it.each([
    ['an ended debate', { playbackEnded: true }, 'replay'],
    ['a debate the viewer paused', { userPaused: true }, 'play'],
  ] as const)('carries out a tap that waited on its media, on %s', (_label, state, reported) => {
    const controller = { ...pausedController(), ...state, urlsLapsed: true };
    mocks.controller = controller;
    const onPlaybackRequest = vi.fn();
    const props = { debate, preload: true, tapToPlay: true, onPlaybackRequest };
    const { getByRole, rerender } = render(<DebateFeedPlayer {...props} active={false} />);

    fireEvent.click(getByRole('button', { name: 'Play debate' }));
    expect(onPlaybackRequest).toHaveBeenCalledOnce();
    expect(controller.togglePlayback).not.toHaveBeenCalled();

    mocks.controller = { ...controller, urlsLapsed: false };
    rerender(<DebateFeedPlayer {...props} active />);

    expect(controller.togglePlayback).toHaveBeenCalledOnce();
    // Reported once, as what it was, and with no sound inferred: the tap is long over.
    expect(mocks.control.mock.calls).toEqual([[reported]]);
    expect(controller.setMutedByUser).not.toHaveBeenCalled();
  });
});

describe('Cloudflare Stream previews and full playback (NEXT_PUBLIC_DEBATE_STREAM_PLAYBACK)', () => {
  beforeEach(() => {
    getDefaultStore().set(feedFullPlaybackStartedAtom, false);
    streamMocks.streamsFully = false;
    streamMocks.nativeHls = false;
  });
  afterEach(() => {
    getDefaultStore().set(feedFullPlaybackStartedAtom, false);
    streamMocks.streamsFully = false;
    streamMocks.nativeHls = false;
  });

  const stills = { slot1: 'https://cdn.test/still-1.jpg', slot2: 'https://cdn.test/still-2.jpg' };
  const bothClips = { slot1: 'https://stream.test/p1.mp4', slot2: 'https://stream.test/p2.mp4' };
  const withPreview = (clips: { slot1: string | null; slot2: string | null }, refresh = vi.fn()) => {
    previewMocks.state = { clips, available: true, hasAnyPreview: true, offsetSeconds: 0.2, refresh };
    return refresh;
  };
  const clipSrcs = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('video[data-debate-preview-clip]')).map(clip => clip.getAttribute('src'));

  it('with no preview the held card is as before: stills only, and the hold lifts after a tap elsewhere', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, rerender } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
    expect(container.querySelectorAll('video')).toHaveLength(0);

    act(() => getDefaultStore().set(feedFullPlaybackStartedAtom, true));
    rerender(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
    expect(container.querySelectorAll('video')).toHaveLength(2);
    expect(container.querySelectorAll('video[data-debate-preview-clip]')).toHaveLength(0);
  });

  it('loops both muted preview clips on the active held card, and keeps them after a tap elsewhere', () => {
    withPreview(bothClips);
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, rerender } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    expect(clipSrcs(container)).toEqual([bothClips.slot1, bothClips.slot2]);
    const clips = Array.from(container.querySelectorAll<HTMLVideoElement>('video[data-debate-preview-clip]'));
    for (const clip of clips) {
      expect(clip.muted).toBe(true);
      expect(clip.loop).toBe(true);
      expect(clip.getAttribute('preload')).toBe('auto');
    }
    expect(container.querySelectorAll('video')).toHaveLength(2);
    expect(mocks.mediaAttached.at(-1)).toBe(false);

    // Another card was played: this one has previews, so it stays on them.
    act(() => getDefaultStore().set(feedFullPlaybackStartedAtom, true));
    rerender(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
    expect(clipSrcs(container)).toEqual([bothClips.slot1, bothClips.slot2]);
    expect(container.querySelectorAll('video')).toHaveLength(2);
    expect(container.querySelector('[data-debate-full-playback-held="true"]')).toBeTruthy();
  });

  it('shows both stills, and no clip, when only one clip is ready (GEO-3641)', () => {
    withPreview({ slot1: null, slot2: bothClips.slot2 });
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, getByRole } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    expect(clipSrcs(container)).toEqual([]);
    expect(container.querySelectorAll('[data-debate-poster]')).toHaveLength(2);
    expect(getByRole('button', { name: 'Play debate' })).toBeTruthy();
  });

  it('keeps a one-clip debate held per card: stills after a tap elsewhere, autoplay when fully streamed (GEO-3641)', () => {
    // The hook offers no clips for a one-clip debate, but it still has a preview.
    previewMocks.state = {
      clips: { slot1: null, slot2: null },
      available: false,
      hasAnyPreview: true,
      offsetSeconds: 0,
      refresh: vi.fn(),
    };
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, rerender } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
    expect(container.querySelectorAll('video')).toHaveLength(0);

    // Another card was played: this one is still held, so it does not attach its raw recordings.
    act(() => getDefaultStore().set(feedFullPlaybackStartedAtom, true));
    rerender(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
    expect(container.querySelectorAll('video')).toHaveLength(0);
    expect(container.querySelector('[data-debate-full-playback-held="true"]')).toBeTruthy();
    expect(mocks.mediaAttached.at(-1)).toBe(false);

    // Fully streamed, it starts on its own as before.
    streamMocks.streamsFully = true;
    rerender(<DebateFeedPlayer debate={{ ...debate }} active holdFullPlayback />);
    expect(container.querySelector('[data-debate-full-playback-held="true"]')).toBeFalsy();
    expect(mocks.mediaAttached.at(-1)).toBe(true);
  });

  it('drops both clips back to stills when the browser refuses either, and Play still starts the debate (GEO-3641)', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      return this.getAttribute('src') === bothClips.slot2
        ? Promise.reject(new DOMException('refused', 'NotAllowedError'))
        : Promise.resolve();
    });
    try {
      withPreview(bothClips);
      mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
      const { container, getByRole } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

      expect(clipSrcs(container)).toEqual([bothClips.slot1, bothClips.slot2]);
      await vi.waitFor(() => expect(clipSrcs(container)).toEqual([]));
      expect(container.querySelectorAll('[data-debate-poster]')).toHaveLength(2);

      fireEvent.click(getByRole('button', { name: 'Play debate' }));
      expect(Array.from(container.querySelectorAll('video')).map(video => video.getAttribute('src'))).toEqual([
        'https://cdn.test/slot1.webm',
        'https://cdn.test/slot2.webm',
      ]);
    } finally {
      play.mockRestore();
    }
  });

  it('hears a refusal of a re-signed clip too (GEO-3641)', async () => {
    const refreshed = 'https://stream.test/p2-fresh.mp4';
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      return this.getAttribute('src') === refreshed
        ? Promise.reject(new DOMException('refused', 'NotAllowedError'))
        : Promise.resolve();
    });
    try {
      withPreview(bothClips);
      mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
      const { container, rerender } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
      await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
      expect(clipSrcs(container)).toEqual([bothClips.slot1, bothClips.slot2]);

      withPreview({ slot1: bothClips.slot1, slot2: refreshed });
      rerender(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
      await vi.waitFor(() => expect(clipSrcs(container)).toEqual([]));
    } finally {
      play.mockRestore();
    }
  });

  it('keeps both clips when a play is interrupted rather than refused', async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockImplementation(() => Promise.reject(new DOMException('interrupted', 'AbortError')));
    try {
      withPreview(bothClips);
      mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
      const { container } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

      await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
      await Promise.resolve();
      expect(clipSrcs(container)).toEqual([bothClips.slot1, bothClips.slot2]);
    } finally {
      play.mockRestore();
    }
  });

  it('mounts a nearby card’s clips at metadata, and signs nothing for a card far away', () => {
    withPreview(bothClips);
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, rerender } = render(
      <DebateFeedPlayer debate={debate} active={false} preload holdFullPlayback />
    );
    const clips = Array.from(container.querySelectorAll('video[data-debate-preview-clip]'));
    expect(clips.map(clip => clip.getAttribute('preload'))).toEqual(['metadata', 'metadata']);
    expect(previewMocks.enabled.at(-1)).toBe(true);

    rerender(<DebateFeedPlayer debate={debate} active={false} holdFullPlayback />);
    expect(container.querySelectorAll('video')).toHaveLength(0);
    expect(previewMocks.enabled.at(-1)).toBe(false);
  });

  it('asks the hook to re-sign a clip whose element fails', () => {
    const refresh = withPreview(bothClips);
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    fireEvent.error(container.querySelectorAll('video[data-debate-preview-clip]')[1]);
    expect(refresh).toHaveBeenCalledWith(2);
  });

  it('plays the full recordings on Play, and stops signing previews for that card', () => {
    withPreview(bothClips);
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, getByRole } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    fireEvent.click(getByRole('button', { name: 'Play debate' }));

    expect(container.querySelectorAll('video[data-debate-preview-clip]')).toHaveLength(0);
    expect(Array.from(container.querySelectorAll('video')).map(video => video.getAttribute('src'))).toEqual([
      'https://cdn.test/slot1.webm',
      'https://cdn.test/slot2.webm',
    ]);
    expect(previewMocks.enabled.at(-1)).toBe(false);
    expect(mocks.mediaAttached.at(-1)).toBe(true);
  });

  it('hands a stream slot to hls.js where there is no native HLS, and leaves the other slot a plain src', async () => {
    mocks.controller = {
      ...controllerFixture({
        mutedByUser: true,
        turnSlot: 1,
        urls: { slot1: 'https://stream.test/v1/manifest/video.m3u8', slot2: 'https://cdn.test/slot2.webm' },
      }),
      streams: { slot1: true, slot2: false },
    };
    const { container } = render(<DebateFeedPlayer debate={debate} active />);

    const [slot1, slot2] = Array.from(container.querySelectorAll('video'));
    expect(slot1.hasAttribute('src')).toBe(false);
    expect(slot2.getAttribute('src')).toBe('https://cdn.test/slot2.webm');
    await vi.waitFor(() => expect(hlsMocks.instances).toHaveLength(1));
    expect(hlsMocks.instances[0].loadSource).toHaveBeenCalledWith('https://stream.test/v1/manifest/video.m3u8');
    expect(hlsMocks.instances[0].attachMedia).toHaveBeenCalledWith(slot1);
  });

  it('loads a stream slot from where the controller says its recording starts (GEO-3604)', async () => {
    const recordingStartSeconds = vi.fn((slot: 1 | 2) => (slot === 1 ? 4.92 : 3.38));
    mocks.controller = {
      ...controllerFixture({
        mutedByUser: true,
        turnSlot: 1,
        urls: { slot1: 'https://stream.test/v1/manifest/video.m3u8', slot2: 'https://cdn.test/slot2.webm' },
      }),
      streams: { slot1: true, slot2: false },
      recordingStartSeconds,
    };
    render(<DebateFeedPlayer debate={debate} active />);

    await vi.waitFor(() => expect(hlsMocks.instances).toHaveLength(1));
    // The active card buffers at once, so the position goes in as config.
    expect(hlsMocks.instances[0].config.startPosition).toBe(4.92);
    expect(recordingStartSeconds).toHaveBeenCalledWith(1);
  });

  it('keeps a native-HLS stream slot at metadata on the active card, where iOS strands a seek made under auto', () => {
    streamMocks.nativeHls = true;
    mocks.controller = {
      ...controllerFixture({
        mutedByUser: true,
        turnSlot: 1,
        urls: { slot1: 'https://stream.test/v1/manifest/video.m3u8', slot2: 'https://cdn.test/slot2.webm' },
      }),
      streams: { slot1: true, slot2: false },
    };
    const { container } = render(<DebateFeedPlayer debate={debate} active />);

    const [slot1, slot2] = Array.from(container.querySelectorAll('video'));
    expect(slot1.getAttribute('src')).toBe('https://stream.test/v1/manifest/video.m3u8');
    expect(slot1.getAttribute('preload')).toBe('metadata');
    // A raw recording is still buffered: the stranded seek is native HLS only.
    expect(slot2.getAttribute('preload')).toBe('auto');
  });

  it('starts muted after the tap, as today: unmuting is the viewer’s own tap', () => {
    withPreview(bothClips);
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, getByRole } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

    fireEvent.click(getByRole('button', { name: 'Play debate' }));

    const controller = mocks.controller as DebatePlaybackController;
    expect(controller.setMutedByUser).not.toHaveBeenCalled();
    expect(Array.from(container.querySelectorAll('video')).every(video => video.muted)).toBe(true);
  });

  describe('autoplaying the on-screen card when both debaters play from Stream', () => {
    const fullSrcs = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('video:not([data-debate-preview-clip])')).map(video =>
        video.getAttribute('src')
      );

    it('attaches the full recordings, muted, on the active card without a tap', () => {
      streamMocks.streamsFully = true;
      withPreview(bothClips);
      mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
      const { container } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

      expect(container.querySelectorAll('video[data-debate-preview-clip]')).toHaveLength(0);
      expect(fullSrcs(container)).toEqual(['https://cdn.test/slot1.webm', 'https://cdn.test/slot2.webm']);
      expect(mocks.mediaAttached.at(-1)).toBe(true);
      expect(container.querySelector('[data-debate-full-playback-held="false"]')).toBeTruthy();
      expect(Array.from(container.querySelectorAll('video')).every(video => video.muted)).toBe(true);
      // Starting it is not a tap: the tab-wide hold stays where it was for cards without clips.
      expect(getDefaultStore().get(feedFullPlaybackStartedAtom)).toBe(false);
    });

    it('holds it again, back on its clips, once it is no longer the active card', () => {
      streamMocks.streamsFully = true;
      withPreview(bothClips);
      mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
      const { container, rerender } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);
      expect(mocks.mediaAttached.at(-1)).toBe(true);

      rerender(<DebateFeedPlayer debate={debate} active={false} preload holdFullPlayback />);
      expect(mocks.mediaAttached.at(-1)).toBe(false);
      expect(fullSrcs(container)).toEqual([]);
      expect(clipSrcs(container)).toEqual([bothClips.slot1, bothClips.slot2]);
      expect(container.querySelector('[data-debate-full-playback-held="true"]')).toBeTruthy();
    });

    it('does not start a nearby card that is not the active one', () => {
      streamMocks.streamsFully = true;
      withPreview(bothClips);
      mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
      const { container } = render(<DebateFeedPlayer debate={debate} active={false} preload holdFullPlayback />);

      expect(mocks.mediaAttached.at(-1)).toBe(false);
      expect(fullSrcs(container)).toEqual([]);
    });

    it('keeps the tap on a card where either debater is still on the raw recording', () => {
      withPreview(bothClips);
      mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
      const { container, getByRole } = render(<DebateFeedPlayer debate={debate} active holdFullPlayback />);

      expect(mocks.mediaAttached.at(-1)).toBe(false);
      expect(fullSrcs(container)).toEqual([]);
      expect(getByRole('button', { name: 'Play debate' })).toBeTruthy();
    });
  });
});

describe('the moments editor player (GEO-3773)', () => {
  type Controller = ReturnType<typeof controllerFixture>;
  const extendBreak = {
    kind: 'extend' as const,
    roundIndex: 0,
    nextRoundIndex: 1,
    decidingStartMs: 60_000,
    startMs: 64_000,
    endMs: 72_000,
  };
  const openRounds = {
    ...debate,
    open_rounds: { required_rebuttal_rounds: 1 },
    started_at: '2026-10-13T19:00:00.000Z',
  } as unknown as Debate;

  beforeEach(() => watchedMocks.markDebateWatched.mockClear());

  function renderEditor(
    overrides: Partial<Parameters<typeof controllerFixture>[0]> = {},
    props: Partial<React.ComponentProps<typeof DebateFeedPlayer>> = {},
    playerDebate: Debate = debate
  ) {
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, ...overrides });
    const ref = createRef<DebateFeedPlayerHandle>();
    const onJumpTransition = vi.fn();
    const element = (extra: typeof props = {}) => (
      <DebateFeedPlayer
        ref={ref}
        debate={playerDebate}
        active
        editorMode
        forceSound
        cutTransitions
        measure={false}
        onJumpTransition={onJumpTransition}
        {...props}
        {...extra}
      />
    );
    const view = render(element());
    return {
      ...view,
      ref,
      onJumpTransition,
      controller: mocks.controller as Controller,
      rerenderWith: (extra: typeof props) => view.rerender(element(extra)),
    };
  }

  /** Both tiles with a frame to capture, as a decoded video has. */
  function framesReady(container: HTMLElement) {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    for (const video of container.querySelectorAll('video')) {
      for (const [key, value] of Object.entries({
        videoWidth: 640,
        videoHeight: 480,
        clientWidth: 480,
        clientHeight: 289,
        readyState: 2,
        seeking: true,
      })) {
        Object.defineProperty(video, key, { value, configurable: true });
      }
    }
  }

  it('stacks the two tiles at the feed aspect, as the feed does, not side by side', () => {
    const { container } = renderEditor();
    const tiles = [...container.querySelectorAll<HTMLElement>('[data-debate-slot]')];
    expect(tiles.map(tile => tile.dataset.debateSlot)).toEqual(['1', '2']);
    for (const tile of tiles) {
      expect(tile.className).toContain('aspect-480/289');
      expect(tile.className).not.toContain('h-full');
    }
    expect(tiles[0].parentElement).toBe(tiles[1].parentElement);
    expect(tiles[0].parentElement?.className).toContain('flex-col');
    expect(tiles[0].parentElement?.className).not.toMatch(/\bgrid-cols-2\b/);
  });

  it('never starts itself, and draws none of the feed controls', () => {
    vi.useFakeTimers();
    try {
      const { container, controller } = renderEditor({ playing: false, autoplayBlocked: true });
      act(() => vi.advanceTimersByTime(PAIR_HOLD_TIMEOUT_MS + 500));

      expect(controller.resumeBoth).not.toHaveBeenCalled();
      expect(within(container).queryByRole('button', { name: /Unmute|Mute|Play debate|Resume debate/ })).toBeNull();
      expect(within(container).queryByRole('slider', { name: 'Debate timeline' })).toBeNull();
      expect(container.querySelector('[data-debate-watch-prompt]')).toBeNull();
      // A click on the video is the editor's to give a meaning to, not a feed toggle.
      fireEvent.click(container.querySelectorAll('[aria-label="Pause or play"]')[0]);
      expect(controller.togglePlayback).not.toHaveBeenCalled();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('passes the speed and the forced sound to the playback hook', () => {
    renderEditor({}, { playbackRate: 2 });
    expect(mocks.playbackOptions.at(-1)).toMatchObject({ playbackRate: 2, forceSound: true });
  });

  it('plays, pauses and seeks through the hook directly, writing no feed state and no analytics', () => {
    const { ref, controller } = renderEditor({ playing: false });

    act(() => ref.current!.play());
    expect(controller.resumeBoth).toHaveBeenCalledOnce();
    act(() => ref.current!.pause());
    expect(controller.pauseBoth).toHaveBeenCalledOnce();
    act(() => ref.current!.seek(12_500));
    expect(controller.seekBoth).toHaveBeenCalledWith(12.5);

    expect(controller.togglePlayback).not.toHaveBeenCalled();
    expect(controller.setMutedByUser).not.toHaveBeenCalled();
    expect(getDefaultStore().get(feedFullPlaybackStartedAtom)).toBe(false);
    expect(mocks.control).not.toHaveBeenCalled();
  });

  it("reports where the media ends, so the editor's ranges can tell the debate's end from a stall", () => {
    const { ref } = renderEditor();
    expect(ref.current!.endMs()).toBe(120_000);
  });

  it('starts over from Play once the debate has played to its end, since the editor has no Replay', () => {
    const { ref, controller } = renderEditor({ playing: false, playbackEnded: true });

    act(() => ref.current!.play());
    expect(controller.playFromStart).toHaveBeenCalledOnce();
    expect(controller.resumeBoth).not.toHaveBeenCalled();
    expect(controller.togglePlayback).not.toHaveBeenCalled();
    expect(mocks.control).not.toHaveBeenCalled();
  });

  it('keeps a jump made right after Play at the end under its frames: the restart does not drop it', () => {
    vi.useFakeTimers();
    try {
      const { ref, container, controller, onJumpTransition } = renderEditor({ playing: false, playbackEnded: true });
      framesReady(container);

      // Play reel after the debate ended: Play starts over, then the range jumps to its first clip.
      act(() => {
        ref.current!.play();
        ref.current!.jumpTo(70_000);
      });

      expect(controller.playFromStart).toHaveBeenCalledOnce();
      expect(onJumpTransition.mock.calls).toEqual([['start']]);
      expect(controller.holdForTransition.mock.results[0].value.cancel).not.toHaveBeenCalled();
      expect([...container.querySelectorAll('canvas')].map(canvas => canvas.style.opacity)).toEqual(['1', '1']);
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('marks a recording it started inside the click as allowed sound', () => {
    const { ref, container } = renderEditor({ playing: false });
    const [slot1] = Array.from(container.querySelectorAll('video'));
    Object.defineProperty(slot1, 'paused', { value: false, configurable: true });

    act(() => ref.current!.play());

    expect(isGestureVideoUnlocked(slot1)).toBe(true);
  });

  it('lifts a refused sound from inside the click without touching the feed sound setting', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const { ref, container, controller } = renderEditor({ mutedByUser: true });
    const videos = Array.from(container.querySelectorAll('video'));
    for (const video of videos) Object.defineProperty(video, 'paused', { value: false, configurable: true });

    act(() => ref.current!.unmute());

    expect(controller.clearSoundBlocked).toHaveBeenCalledOnce();
    expect(controller.setMutedByUser).not.toHaveBeenCalled();
    // Paused and played again in the same tick: what lets iOS give each recording sound.
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('reports a refused sound only while it forces sound', () => {
    const onSoundBlockedChange = vi.fn();
    const { rerenderWith } = renderEditor({ mutedByUser: true }, { onSoundBlockedChange });
    expect(onSoundBlockedChange).toHaveBeenLastCalledWith(true);

    rerenderWith({ onSoundBlockedChange, forceSound: false });
    expect(onSoundBlockedChange).toHaveBeenLastCalledWith(false);
  });

  it('mounts the cut canvases on a fixed-format debate when asked to cover cuts', () => {
    const { container } = renderEditor();
    expect(container.querySelectorAll('canvas')).toHaveLength(2);

    cleanup();
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1 });
    const feed = render(<DebateFeedPlayer debate={debate} active />);
    expect(feed.container.querySelectorAll('canvas')).toHaveLength(0);
  });

  it('jumps under captured frames, and says when the hold starts and ends', () => {
    vi.useFakeTimers();
    try {
      const { ref, container, controller, onJumpTransition } = renderEditor();
      framesReady(container);

      let outcome: string | undefined;
      act(() => {
        outcome = ref.current!.jumpTo(70_000);
      });

      expect(outcome).toBe('held');
      expect(controller.seekBoth).toHaveBeenCalledWith(70, { preserveTransitionHold: true });
      expect(controller.holdForTransition).toHaveBeenCalledOnce();
      expect(onJumpTransition.mock.calls).toEqual([['start']]);

      // The hold runs out (or both can play on): it is released, once.
      act(() => {
        for (const video of container.querySelectorAll('video')) video.dispatchEvent(new Event('seeked'));
        vi.advanceTimersByTime(PAIR_HOLD_TIMEOUT_MS + 500);
      });
      const hold = controller.holdForTransition.mock.results[0].value;
      expect(hold.release).toHaveBeenCalledOnce();
      expect(onJumpTransition.mock.calls).toEqual([['start'], ['release']]);
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('falls back to a plain seek with no frame to capture, and reports no hold', () => {
    const { ref, controller, onJumpTransition } = renderEditor();

    let outcome: string | undefined;
    act(() => {
      outcome = ref.current!.jumpTo(70_000);
    });

    expect(outcome).toBe('seeked');
    expect(controller.seekBoth).toHaveBeenCalledWith(70, { preserveTransitionHold: true });
    expect(onJumpTransition).not.toHaveBeenCalled();
  });

  it('drops the frames of a jump at once when a seek takes over', () => {
    vi.useFakeTimers();
    try {
      const { ref, container, controller, onJumpTransition } = renderEditor();
      framesReady(container);
      act(() => {
        ref.current!.jumpTo(70_000);
      });
      const canvases = [...container.querySelectorAll('canvas')];
      expect(canvases.map(canvas => canvas.style.opacity)).toEqual(['1', '1']);

      act(() => ref.current!.seek(10_000));

      expect(canvases.map(canvas => canvas.style.opacity)).toEqual(['0', '0']);
      expect(controller.seekBoth).toHaveBeenLastCalledWith(10);
      expect(onJumpTransition).toHaveBeenLastCalledWith('cancel');
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('reports no hold for an automatic break cut, and makes none while the editor holds them', () => {
    vi.useFakeTimers();
    try {
      const playbackBreaks = { breaks: [extendBreak], earlyEnds: [], picks: [] };
      const { container, controller, onJumpTransition } = renderEditor(
        { playheadSeconds: 61.1, playbackBreaks },
        {},
        openRounds
      );
      framesReady(container);
      act(() => vi.advanceTimersByTime(200));
      expect(controller.holdForTransition).toHaveBeenCalledOnce();
      expect(onJumpTransition).not.toHaveBeenCalled();

      cleanup();
      const held = renderEditor({ playheadSeconds: 61.1, playbackBreaks }, { pauseBreakCuts: true }, openRounds);
      act(() => vi.advanceTimersByTime(5_000));
      expect(held.controller.seekBoth).not.toHaveBeenCalled();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('measures nothing: no analytics through play, pause, seek, jumps and the end, and no watched mark', () => {
    const { ref, rerenderWith } = renderEditor({ playing: false });
    act(() => {
      ref.current!.play();
      ref.current!.jumpTo(30_000);
      ref.current!.seek(40_000);
      ref.current!.pause();
    });
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playbackEnded: true, playing: false });
    rerenderWith({});

    expect(mocks.analyticsAttached.length).toBeGreaterThan(0);
    expect(mocks.analyticsAttached.every(attached => attached === false)).toBe(true);
    expect(mocks.control).not.toHaveBeenCalled();
    expect(watchedMocks.markDebateWatched).not.toHaveBeenCalled();
  });

  it('still measures and marks the debate watched for every other player', () => {
    mocks.controller = controllerFixture({ mutedByUser: false, turnSlot: 1, playbackEnded: true, playing: false });
    render(<DebateFeedPlayer debate={debate} active />);

    expect(mocks.analyticsAttached.at(-1)).toBe(true);
    expect(watchedMocks.markDebateWatched).toHaveBeenCalledWith(debate.id);
  });
});

// GEO-3833: the debates app draws the Agree speaker on top. The tiles swap by flex `order`, never by
// DOM order (moving a playing <video> pauses it), and the controls that belong to a *position* — play,
// mute and Start over on top, the scrubber at the bottom — must follow the swap onto the right tile.
describe('Agree speaker on top', () => {
  const withLabels = (slot1: string, slot2: string) =>
    ({
      ...debate,
      participants: [
        { participant_slot: 1, position_label: slot1 },
        { participant_slot: 2, position_label: slot2 },
      ],
    }) as unknown as Debate;

  const tile = (container: HTMLElement, slot: 1 | 2) =>
    container.querySelector(`[data-debate-slot="${slot}"]`) as HTMLElement;

  it('puts slot 2 on top when it argues Agree, with the top controls and the scrubber on the right tiles', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false });
    const { container } = render(<DebateFeedPlayer debate={withLabels('Disagree', ' agree ')} active />);
    const top = tile(container, 2);
    const bottom = tile(container, 1);

    // DOM order kept; drawn order swapped.
    expect(container.querySelectorAll('[data-debate-slot]')[0]).toBe(bottom);
    expect(top.classList.contains('order-1')).toBe(true);
    expect(bottom.classList.contains('order-2')).toBe(true);

    expect(within(top).getByRole('button', { name: 'Unmute' })).toBeTruthy();
    expect(within(bottom).queryByRole('button', { name: 'Unmute' })).toBeNull();
    expect(within(bottom).getByRole('slider', { name: 'Debate timeline' })).toBeTruthy();
    expect(within(top).queryByRole('slider', { name: 'Debate timeline' })).toBeNull();
  });

  it.each([
    ['no agree label yet', withLabels('Verify', 'Dispute')],
    ['agree already in slot 1', withLabels('Agree', 'Disagree')],
    ['no participants', debate],
  ])('keeps slot 1 on top with %s', (_label, subject) => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false });
    const { container } = render(<DebateFeedPlayer debate={subject} active />);
    const top = tile(container, 1);
    const bottom = tile(container, 2);

    expect(top.classList.contains('order-1')).toBe(false);
    expect(top.classList.contains('order-2')).toBe(false);
    expect(bottom.classList.contains('order-1')).toBe(false);
    expect(within(top).getByRole('button', { name: 'Unmute' })).toBeTruthy();
    expect(within(bottom).getByRole('slider', { name: 'Debate timeline' })).toBeTruthy();
    expect(within(top).queryByRole('slider', { name: 'Debate timeline' })).toBeNull();
  });
});

describe("the explore card's round tools (GEO-3967)", () => {
  beforeEach(() => {
    getDefaultStore().set(feedFullPlaybackStartedAtom, false);
    mocks.mediaAttached = [];
  });
  afterEach(() => {
    getDefaultStore().set(feedFullPlaybackStartedAtom, false);
  });

  const stills = { slot1: 'https://cdn.test/still-1.jpg', slot2: 'https://cdn.test/still-2.jpg' };
  const exploreTools = {
    fullScreen: (
      <a href="/full" aria-label="Watch this debate full screen">
        full
      </a>
    ),
  };
  /** The tools shown: a slot held for a tool that has not joined yet is laid out but not shown. */
  const toolNames = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('[data-explore-media-tools] [aria-label]'))
      .filter(tool => tool.closest('[data-explore-tool-reserved]') === null)
      .map(tool => tool.getAttribute('aria-label'));

  it('holds the slot of sound hidden before it starts, so full screen does not move', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, getByRole } = render(
      <DebateFeedPlayer debate={debate} active holdFullPlayback exploreTools={exploreTools} />
    );
    const laidOut = () =>
      Array.from(container.querySelectorAll('[data-explore-media-tools] [aria-label]')).map(tool =>
        tool.getAttribute('aria-label')
      );
    // No share among the tools: the card's action row has it (Preston's round 8). Full screen is last,
    // in the corner, from the start.
    const order = ['Unmute', 'Watch this debate full screen'];
    expect(laidOut()).toEqual(order);
    const reserved = Array.from(container.querySelectorAll('[data-explore-tool-reserved]'));
    expect(reserved).toHaveLength(1);
    for (const slot of reserved) {
      expect(slot.classList.contains('invisible')).toBe(true);
      expect(slot.classList.contains('pointer-events-none!')).toBe(true);
      expect(slot.hasAttribute('inert')).toBe(true);
    }

    fireEvent.click(getByRole('button', { name: 'Play debate' }));
    expect(laidOut()).toEqual(order);
    expect(container.querySelector('[data-explore-tool-reserved]')).toBeNull();
  });

  it('shows only full screen before the debate is started, over a poster Play that waits for hover', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, getByRole } = render(
      <DebateFeedPlayer debate={debate} active holdFullPlayback exploreTools={exploreTools} />
    );

    expect(toolNames(container)).toEqual(['Watch this debate full screen']);
    const play = getByRole('button', { name: 'Play debate' });
    expect(play.hasAttribute('data-explore-poster-play')).toBe(true);
    // The prototype's dark 50px circle, shown on hover or keyboard focus — not the white one.
    expect(play.className).not.toContain('bg-white');
    expect(play.firstElementChild?.className).toContain('opacity-0');
    expect(play.firstElementChild?.className).toContain('group-hover/stage:opacity-100');
    expect(play.firstElementChild?.className).toContain('group-focus-visible/poster:opacity-100');
  });

  it('puts sound and full screen in the corner once it is started, and nothing at top left', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, posters: stills });
    const { container, getByRole, getAllByRole, queryByRole } = render(
      <DebateFeedPlayer debate={debate} active holdFullPlayback exploreTools={exploreTools} />
    );

    fireEvent.click(getByRole('button', { name: 'Play debate' }));

    expect(toolNames(container)).toEqual(['Unmute', 'Watch this debate full screen']);
    // One sound control, and no corner play/pause: a click on the video toggles playback.
    expect(getAllByRole('button', { name: 'Unmute' })).toHaveLength(1);
    expect(queryByRole('button', { name: 'Play debate' })).toBeNull();
    expect(queryByRole('button', { name: 'Pause debate' })).toBeNull();
  });

  it('keeps the default player as it was without the tools', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false });
    const { container, getByRole } = render(<DebateFeedPlayer debate={debate} active />);

    expect(container.querySelector('[data-explore-media-tools]')).toBeNull();
    const unmute = getByRole('button', { name: 'Unmute' });
    expect(unmute.closest('[data-debate-slot]')).not.toBeNull();
    expect(getByRole('button', { name: 'Play debate' }).closest('[data-debate-slot]')).not.toBeNull();
  });

  it('turns the sound on from the round tool, without toggling playback', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    const { container } = render(<DebateFeedPlayer debate={debate} active exploreTools={exploreTools} />);
    const controller = mocks.controller as ReturnType<typeof controllerFixture>;

    const sound = within(container.querySelector('[data-explore-media-tools]') as HTMLElement).getByRole('button', {
      name: 'Unmute',
    });
    fireEvent.click(sound);

    expect(mocks.control).toHaveBeenCalledWith('unmute');
    expect(controller.togglePlayback).not.toHaveBeenCalled();
  });

  it('shows the tools on hover or focus, and always where there is no hover', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    const { container } = render(<DebateFeedPlayer debate={debate} active exploreTools={exploreTools} />);

    const tools = container.querySelector('[data-explore-media-tools]') as HTMLElement;
    for (const name of [
      'opacity-0',
      'pointer-events-none',
      'group-hover/stage:opacity-100',
      'group-focus-within/stage:opacity-100',
      'no-hover:opacity-100',
      // The cluster's own box never takes a tap; its tools do while it shows.
      'no-hover:*:pointer-events-auto',
      'group-hover/stage:*:pointer-events-auto',
    ]) {
      expect(tools.className).toContain(name);
    }
    expect(container.querySelector('[data-debate-ready]')?.className).toContain('group/stage');
  });

  it('draws the prototype card: no timeline, no side or byline, no claims corner, and a transport once started', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false });
    const { container, queryByRole, getByRole } = render(
      <DebateFeedPlayer debate={debate} active exploreTools={exploreTools} />
    );

    expect(queryByRole('slider', { name: 'Debate timeline' })).toBeNull();
    expect(container.querySelector('[data-debate-position-chip]')).toBeNull();
    expect(container.querySelector('[data-debate-byline]')).toBeNull();
    expect(container.querySelector('[data-claim-corner]')).toBeNull();
    expect(container.querySelector('[data-turn-timer]')).toBeNull();
    // Paused: the transport is up, with Play in the middle.
    expect(container.querySelector('[data-explore-transport]')?.getAttribute('data-explore-transport')).toBe('paused');
    expect(getByRole('button', { name: 'Rewind 10 seconds' })).toBeTruthy();
    expect(getByRole('button', { name: 'Forward 10 seconds' })).toBeTruthy();
  });

  it('has one play control while paused: the transport, centered, with no paused glyph or flash under it', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, playing: false, userPaused: true });
    const { container, queryByRole } = render(<DebateFeedPlayer debate={debate} active exploreTools={exploreTools} />);

    const transport = container.querySelector('[data-explore-transport]') as HTMLElement;
    expect(transport.getAttribute('data-explore-transport')).toBe('paused');
    expect(transport.className).toContain('top-1/2');
    expect(transport.className).not.toContain('top-1/4');
    // The default player's centered Resume glyph would sit in the same middle (Preston's round 8).
    expect(queryByRole('button', { name: 'Resume debate' })).toBeNull();
    expect(container.querySelector('[data-playback-feedback]')).toBeNull();
  });

  it('stands its caption down while the transport is up, which sits on the same line', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1, subtitle: 'On the seam' });
    const { getByText } = render(<DebateFeedPlayer debate={debate} active exploreTools={exploreTools} />);
    expect(getByText('On the seam').className).toContain('group-has-[[data-explore-transport-shown]]/stage:invisible');
  });

  // Preston's round 8: a caption read through a centered play control. Replay is one: it carries the
  // marker `EXPLORE_UNDER_TRANSPORT_CLASS` keys on, so the caption stands down while it is there.
  it('marks its centered Replay so the caption stands down under it', () => {
    mocks.controller = controllerFixture({
      mutedByUser: true,
      turnSlot: 1,
      playing: false,
      playbackEnded: true,
    });
    const { getByRole } = render(
      <DebateFeedPlayer debate={debate} active reducedOverlays exploreTools={exploreTools} />
    );
    expect(getByRole('button', { name: 'Replay debate' }).hasAttribute('data-explore-centered-play')).toBe(true);
  });

  it('keeps the default player’s paused glyph, feedback and caption without the tools', () => {
    mocks.controller = controllerFixture({
      mutedByUser: true,
      turnSlot: 1,
      playing: false,
      userPaused: true,
      subtitle: 'On the seam',
    });
    const { container, queryByRole, getByText } = render(<DebateFeedPlayer debate={debate} active />);

    expect(getByText('On the seam').className).not.toContain('group-has-');

    expect(queryByRole('button', { name: 'Resume debate' })).not.toBeNull();
    expect(container.querySelector('[data-playback-feedback]')).not.toBeNull();
  });

  it('puts the Moments / Full debate button top left, beside no sound control of its own', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    const { getByTestId } = render(
      <DebateFeedPlayer
        debate={debate}
        active
        exploreTools={exploreTools}
        topRight={
          <button type="button" data-testid="mode">
            Moments
          </button>
        }
      />
    );

    const mode = getByTestId('mode');
    expect(mode.closest('.absolute.top-3.left-3')).not.toBeNull();
    expect(mode.closest('.absolute.top-3.right-3')).toBeNull();
  });

  it("splits the card's box between the two tiles instead of keeping their own ratio", () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    const { container } = render(<DebateFeedPlayer debate={debate} active exploreTools={exploreTools} />);

    expect(container.querySelector('[data-debate-ready]')?.className).toContain('size-full');
    const tiles = Array.from(container.querySelectorAll('[data-debate-slot]'));
    expect(tiles).toHaveLength(2);
    for (const tile of tiles) {
      expect(tile.className).toContain('flex-1');
      expect(tile.className).not.toContain('aspect-480/289');
    }
  });
});

// GEO-3833: on a ~300px gallery card, Play, Mute and Start over do not fit one row beside the
// Moments / Full debate button. They stop short of it and wrap instead of running under it.
describe('DebateFeedPlayer top-left controls beside a top-right button', () => {
  const controlsRow = () => screen.getByRole('button', { name: 'Unmute' }).parentElement!;

  it('stop short of the button and wrap', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    render(
      <DebateFeedPlayer
        debate={debate}
        active
        topRight={
          <button type="button" data-testid="mode">
            Full debate
          </button>
        }
      />
    );

    expect(controlsRow().classList.contains('flex-wrap')).toBe(true);
    expect(controlsRow().parentElement!.className).toContain(
      'max-w-[calc(100%-var(--debate-top-right-width,7rem)-1.75rem)]'
    );
  });

  it('keep the whole row without one', () => {
    mocks.controller = controllerFixture({ mutedByUser: true, turnSlot: 1 });
    render(<DebateFeedPlayer debate={debate} active />);

    expect(controlsRow().parentElement!.className).not.toContain('max-w-');
  });
});
