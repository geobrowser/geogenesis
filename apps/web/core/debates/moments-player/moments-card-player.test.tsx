import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActionContextProvider } from '~/core/action-context-provider';
import { isGestureVideoUnlocked, resetGestureVideoPoolForTests } from '~/core/utils/video/gesture-media-pool';

import type { Debate } from '../api';
import type { DebateMoment } from './debate-moments';
import { momentExpandSeconds } from './moment-expand-time';
import { MomentsCardPlayer, type MomentsCardPlayerHandle, type MomentsCardPlayerProps } from './moments-card-player';

const mocks = vi.hoisted(() => ({
  /** Every speaker's byline, where a test wants one drawn. */
  byline: null as string | null,
  capture: vi.fn(),
  push: vi.fn(),
  markDebateWatched: vi.fn(),
  setMuted: vi.fn(),
  sound: { muted: true, muteChosen: false },
  pooled: false,
  /** What the next `play()` does: start, or be refused by the autoplay policy. */
  refuse: false,
  play: vi.fn(function (this: HTMLMediaElement) {
    if (mocks.refuse) return Promise.reject(Object.assign(new Error('refused'), { name: 'NotAllowedError' }));
    Object.defineProperty(this, 'paused', { configurable: true, value: false });
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  }),
  pause: vi.fn(function (this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', { configurable: true, value: true });
    this.dispatchEvent(new Event('pause'));
  }),
}));

vi.mock('~/core/analytics', () => ({ capture: mocks.capture }));
vi.mock('~/core/marketing-events', () => ({ WATCH_DEBATE_MS: 30_000, pushMarketingEvent: mocks.push }));
vi.mock('../watched-debates', () => ({ markDebateWatched: mocks.markDebateWatched }));
vi.mock('../use-debate-playback', () => ({
  useFeedSoundPreference: () => ({ ...mocks.sound, setMuted: mocks.setMuted }),
}));
vi.mock('../participant-bylines', () => ({
  useParticipantBylines: () => ({ get: () => mocks.byline ?? undefined }),
}));
vi.mock('../browse/use-open-debater-profile', () => ({ useOpenDebaterProfile: () => () => {} }));
vi.mock('~/core/follows/follow-button', () => ({ FollowButton: () => null }));
vi.mock('~/design-system/avatar', () => ({ Avatar: () => null }));
vi.mock('~/core/utils/video/gesture-media-pool', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/utils/video/gesture-media-pool')>()),
  gestureUnlocksEachMediaElement: () => mocks.pooled,
}));

const DEBATE_ID = 'fd51f935-2063-4617-8039-7b672b23364c';

const MOMENTS: DebateMoment[] = [0, 1, 2].map(i => ({
  id: `clip-${i}`,
  momentIndex: i,
  claimIndex: i,
  claimText: null,
  participantSlot: (i % 2) + 1,
  clipUrl: `https://chat.test/debates/${DEBATE_ID}/moments/clip-${i}/content`,
  durationMs: 10_000,
  debateStartMs: 20_000 + i * 60_000,
  debateEndMs: 30_000 + i * 60_000,
  cutStartMs: 19_750 + i * 60_000,
  cutEndMs: 30_250 + i * 60_000,
  captions: [{ startMs: 0, endMs: 4000, text: `Caption of moment ${i + 1}` }],
}));

const DEBATE = {
  id: DEBATE_ID,
  participants: [
    { participant_slot: 1, display_name: 'Ada', position: false, profile_space_id: 'a', position_label: 'Disagree' },
    { participant_slot: 2, display_name: 'Blaise', position: true, profile_space_id: 'b', position_label: 'Agree' },
  ],
} as unknown as Debate;

function renderPlayer(
  overrides: Partial<MomentsCardPlayerProps> = {},
  wrap: (node: React.ReactNode) => React.ReactNode = node => node
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props: MomentsCardPlayerProps = {
    debate: DEBATE,
    moments: MOMENTS,
    stills: { slot1: 'https://still/1.jpg', slot2: 'https://still/2.jpg' },
    topSlot: 1,
    active: true,
    mountMedia: true,
    upNext: false,
    tapToPlay: false,
    onShowFullDebate: () => {},
    ...overrides,
  };
  const ui = (next: Partial<MomentsCardPlayerProps> = {}) => (
    <QueryClientProvider client={client}>{wrap(<MomentsCardPlayer {...props} {...next} />)}</QueryClientProvider>
  );
  const result = render(ui());
  return { ...result, update: (next: Partial<MomentsCardPlayerProps>) => result.rerender(ui(next)) };
}

const slot = (n: 0 | 1) => screen.getByTestId(`moment-video-slot-${n}`);
const videoIn = (n: 0 | 1) => slot(n).querySelector('video') as HTMLVideoElement;

/** The element has decoded a frame and is playing at `seconds`. */
function playing(video: HTMLVideoElement, seconds = 1) {
  Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
  Object.defineProperty(video, 'duration', { configurable: true, value: 10 });
  Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: seconds });
  fireEvent(video, new Event('loadeddata'));
  fireEvent(video, new Event('playing'));
  fireEvent.timeUpdate(video);
}

function ended(video: HTMLVideoElement) {
  Object.defineProperty(video, 'paused', { configurable: true, value: true });
  fireEvent(video, new Event('pause'));
  fireEvent(video, new Event('ended'));
}

const events = (name: string) =>
  mocks.capture.mock.calls.filter(([event]) => event === name).map(([, props]) => props as Record<string, unknown>);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.byline = null;
  mocks.sound = { muted: true, muteChosen: false };
  mocks.pooled = false;
  mocks.refuse = false;
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(mocks.play);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(mocks.pause);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  resetGestureVideoPoolForTests();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('MomentsCardPlayer', () => {
  it('plays the first moment muted on an active feed card, marked for the in-app fullscreen detector', () => {
    const { container } = renderPlayer();
    expect(container.querySelector('[data-debate-slot="1"]')).not.toBeNull();
    const first = videoIn(0);
    expect(first.getAttribute('src')).toBe(MOMENTS[0]!.clipUrl);
    expect(first.preload).toBe('auto');
    expect(first.muted).toBe(true);
    expect(mocks.play).toHaveBeenCalled();
    // The spare holds nothing until the first moment is showing.
    expect(videoIn(1).getAttribute('src')).toBeNull();
    expect(screen.getByRole('button', { name: 'Moment 1 of 3' })).toHaveAttribute('aria-current', 'true');
  });

  it('loads the next moment in the spare while one plays, and swaps on its first frame with the last frame held', () => {
    vi.useFakeTimers();
    renderPlayer();
    act(() => playing(videoIn(0)));
    expect(screen.queryByTestId('moments-poster')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(videoIn(1).getAttribute('src')).toBe(MOMENTS[1]!.clipUrl);
    expect(videoIn(1).preload).toBe('auto');

    mocks.play.mockClear();
    act(() => ended(videoIn(0)));
    // The next moment starts in the spare; until it has a frame the old one stays on top.
    expect(mocks.play.mock.contexts).toContain(videoIn(1));
    expect(slot(0).style.opacity).toBe('1');
    expect(slot(1).style.opacity).toBe('0');
    act(() => playing(videoIn(1)));
    expect(slot(1).style.opacity).toBe('1');
    expect(slot(0).style.opacity).toBe('0');
    // Both elements stay: the first still holds its clip, the reel never reloads into one element.
    expect(videoIn(0).getAttribute('src')).toBe(MOMENTS[0]!.clipUrl);
    expect(screen.getByRole('button', { name: 'Moment 2 of 3' })).toHaveAttribute('aria-current', 'true');
    expect(events('debate_moment_ended').map(event => [event.moment_id, event.end_reason])).toEqual([
      ['clip-0', 'completed'],
    ]);
  });

  it('steps with the outer thirds and pauses with the middle one', () => {
    renderPlayer();
    act(() => playing(videoIn(0)));
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(screen.getByRole('button', { name: 'Moment 2 of 3' })).toHaveAttribute('aria-current', 'true');
    expect(videoIn(1).getAttribute('src')).toBe(MOMENTS[1]!.clipUrl);
    fireEvent.click(screen.getByRole('button', { name: 'Previous moment' }));
    // Back to the element that still holds the first moment.
    expect(screen.getByRole('button', { name: 'Moment 1 of 3' })).toHaveAttribute('aria-current', 'true');
    act(() => playing(videoIn(0)));

    fireEvent.click(screen.getByRole('button', { name: 'Pause moment' }));
    expect(videoIn(0).paused).toBe(true);
    expect(screen.getByRole('button', { name: 'Play moment' })).toBeInTheDocument();
    expect(screen.getByTestId('play-indicator')).toBeInTheDocument();

    expect(events('debate_playback_control').map(event => [event.control, event.trigger, event.seek_kind])).toEqual([
      ['seek', 'manual', 'moment_next'],
      ['seek', 'manual', 'moment_previous'],
      ['pause', 'manual', undefined],
    ]);
    expect(events('debate_moment_ended').map(event => event.end_reason)).toEqual(['skipped', 'skipped']);
  });

  it('jumps to a moment from its bar', () => {
    renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Moment 3 of 3' }));
    expect(screen.getByRole('button', { name: 'Moment 3 of 3' })).toHaveAttribute('aria-current', 'true');
    expect(events('debate_playback_control')[0]).toMatchObject({ control: 'seek', seek_kind: 'moment_jump' });
  });

  it('rests on the last frame when the reel ends, marks the debate watched, and restarts from moment 1 on a tap', () => {
    renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Moment 3 of 3' }));
    const last = slot(0).getAttribute('data-moment-index') === '2' ? videoIn(0) : videoIn(1);
    act(() => playing(last));
    act(() => ended(last));
    expect(mocks.markDebateWatched).toHaveBeenCalledWith(DEBATE_ID);
    expect(screen.getByTestId('play-indicator')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Play moment' }));
    expect(screen.getByRole('button', { name: 'Moment 1 of 3' })).toHaveAttribute('aria-current', 'true');
    expect(events('debate_playback_control').at(-1)).toMatchObject({ control: 'replay', trigger: 'manual' });
  });

  it('holds no elements when the card lets its media go, and shows the stills', () => {
    const { update } = renderPlayer({ active: false, mountMedia: false });
    expect(document.querySelector('video')).toBeNull();
    expect(screen.getByTestId('moments-poster')).toBeInTheDocument();
    update({ active: true, mountMedia: true });
    expect(videoIn(0).getAttribute('src')).toBe(MOMENTS[0]!.clipUrl);
  });

  it("keeps a held card's stills over a loaded first frame until it plays, the durable ones where the host has none", () => {
    renderPlayer({ active: false, tapToPlay: true, mountMedia: true, stills: null });
    const video = videoIn(0);
    act(() => {
      Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
      Object.defineProperty(video, 'paused', { configurable: true, value: true });
      fireEvent.loadedData(video);
    });
    const poster = screen.getByTestId('moments-poster');
    const srcs = Array.from(poster.querySelectorAll('img')).map(img => img.getAttribute('src'));
    expect(srcs).toHaveLength(2);
    for (const src of srcs) expect(src).toMatch(/\/media\/artifacts\/speaker_still_slot_[12]\/content$/);
    act(() => {
      Object.defineProperty(video, 'paused', { configurable: true, value: false });
      playing(video);
    });
    expect(screen.queryByTestId('moments-poster')).toBeNull();
  });

  it('keeps master’s stills on a flag-off card: each half as it loads, cut on the first frame', () => {
    renderPlayer({ active: false, upNext: true });
    for (const img of Array.from(screen.getByTestId('moments-poster').querySelectorAll('img'))) {
      expect(img).not.toHaveClass('opacity-0');
    }
    act(() => {
      Object.defineProperty(videoIn(0), 'readyState', { configurable: true, value: 4 });
      fireEvent.loadedData(videoIn(0));
    });
    expect(screen.queryByTestId('moments-poster')).toBeNull();
    expect(screen.queryByTestId('moments-poster-leaving')).toBeNull();
  });

  it('lets an up-next autoplay card’s stills go on its loaded frame, so none fade as it arrives', () => {
    renderPlayer({ active: false, upNext: true });
    act(() => {
      Object.defineProperty(videoIn(0), 'readyState', { configurable: true, value: 4 });
      fireEvent.loadedData(videoIn(0));
    });
    expect(screen.queryByTestId('moments-poster')).toBeNull();
  });

  it('brings the stills back over a released card’s fresh elements, held until it plays again', () => {
    const { update } = renderPlayer({ active: true, tapToPlay: true, mountMedia: true });
    act(() => {
      Object.defineProperty(videoIn(0), 'readyState', { configurable: true, value: 4 });
      Object.defineProperty(videoIn(0), 'paused', { configurable: true, value: false });
      playing(videoIn(0));
    });
    expect(screen.queryByTestId('moments-poster')).toBeNull();
    update({ active: false, mountMedia: false });
    update({ active: false, mountMedia: true });
    const video = videoIn(0);
    act(() => {
      Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
      Object.defineProperty(video, 'paused', { configurable: true, value: true });
      fireEvent.loadedData(video);
    });
    expect(screen.getByTestId('moments-poster')).toBeInTheDocument();
  });

  it('drops an autoplay card’s stills on the first frame after its elements come back', () => {
    const { update } = renderPlayer({ active: true });
    act(() => {
      Object.defineProperty(videoIn(0), 'readyState', { configurable: true, value: 4 });
      fireEvent.loadedData(videoIn(0));
    });
    expect(screen.queryByTestId('moments-poster')).toBeNull();
    update({ active: false, mountMedia: false });
    update({ active: true, mountMedia: true });
    expect(screen.getByTestId('moments-poster')).toBeInTheDocument();
    act(() => {
      Object.defineProperty(videoIn(0), 'readyState', { configurable: true, value: 4 });
      fireEvent.loadedData(videoIn(0));
    });
    expect(screen.queryByTestId('moments-poster')).toBeNull();
  });

  it('loads the up-next card’s first moment ahead without playing it', () => {
    renderPlayer({ active: false, upNext: true });
    expect(videoIn(0).preload).toBe('auto');
    expect(mocks.play).not.toHaveBeenCalled();
  });

  it('mounts a tap-to-play card paused, and starts it with sound inside the tap', () => {
    const onPlaybackRequest = vi.fn();
    renderPlayer({ active: false, tapToPlay: true, onPlaybackRequest });
    const first = videoIn(0);
    expect(first.preload).toBe('metadata');
    expect(mocks.play).not.toHaveBeenCalled();
    // No thirds while it waits: the whole picture is Play.
    expect(screen.queryByRole('button', { name: 'Next moment' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Play moment' }));
    expect(onPlaybackRequest).toHaveBeenCalledTimes(1);
    // In the same tap, not after a render: that is what gives the element sound.
    expect(mocks.play.mock.contexts).toContain(first);
    expect(first.muted).toBe(false);
    expect(mocks.setMuted).toHaveBeenCalledWith(false, 'inferred');
  });

  it('shows Tap to play when the browser refuses a muted start, and starts on the tap', async () => {
    mocks.refuse = true;
    renderPlayer();
    await act(async () => {});
    const tap = screen.getByRole('button', { name: 'Tap to play' });
    mocks.refuse = false;
    fireEvent.click(tap);
    expect(screen.queryByRole('button', { name: 'Tap to play' })).toBeNull();
    expect(videoIn(0).paused).toBe(false);
  });

  it("tells the viewer's transport a refused reel would play on a press, without holding it up (GEO-3973)", async () => {
    mocks.refuse = true;
    const ref = React.createRef<MomentsCardPlayerHandle>();
    const onTransportChange = vi.fn();
    renderPlayer({ ref, viewer: { header: null, onTransportChange } });
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Tap to play' })).toBeInTheDocument();
    expect(onTransportChange).toHaveBeenLastCalledWith({ paused: true, held: false });
    mocks.refuse = false;
    act(() => ref.current!.togglePause());
    expect(videoIn(0).paused).toBe(false);
  });

  it('puts the Agree speaker on top: a canvas over each element when Agree recorded in slot 2', () => {
    renderPlayer({ topSlot: 2 });
    expect(screen.getAllByTestId('moment-swap-canvas')).toHaveLength(2);
    const [top] = screen.getAllByTestId('reel-speaker');
    expect(top).toHaveTextContent('Blaise');
  });

  it("in the full-screen viewer: names alone on halves the viewer can lift, and its transport's pause and skip (GEO-3973)", () => {
    const ref = React.createRef<MomentsCardPlayerHandle>();
    const onTransportChange = vi.fn();
    mocks.byline = 'Head of Product at Geo';
    const space = (n: number) => String(n).repeat(32);
    const debate = {
      ...DEBATE,
      participants: DEBATE.participants!.map((p, i) => ({ ...p, profile_space_id: space(i + 1) })),
    } as Debate;
    renderPlayer({ ref, debate, viewer: { header: null, onTransportChange } });
    expect(screen.queryByText('Head of Product at Geo')).toBeNull();
    const speakers = screen.getAllByTestId('reel-speaker');
    expect(speakers.map(speaker => speaker.closest('[data-viewer-half]')?.getAttribute('data-viewer-half'))).toEqual([
      'top',
      'bottom',
    ]);
    expect(speakers[0]).toHaveAttribute('data-viewer-identity');
    expect(speakers[0]).not.toHaveTextContent('Disagree');
    expect(speakers[1]).not.toHaveTextContent('Agree');

    act(() => playing(videoIn(0), 4));
    act(() => ref.current!.skip(10));
    expect(videoIn(0).currentTime).toBeCloseTo(9.9);
    act(() => ref.current!.skip(-10));
    expect(videoIn(0).currentTime).toBe(0);

    expect(onTransportChange).toHaveBeenLastCalledWith({ paused: false, held: false });
    act(() => ref.current!.togglePause());
    expect(videoIn(0).paused).toBe(true);
    expect(onTransportChange).toHaveBeenLastCalledWith({ paused: true, held: true });
    // The viewer's transport says Play; the clip draws no second one.
    expect(screen.queryByTestId('play-indicator')).toBeNull();
  });

  it('draws no canvas when slot 1 is already on top', () => {
    renderPlayer({ topSlot: 1 });
    expect(screen.queryByTestId('moment-swap-canvas')).toBeNull();
  });

  it('switches to the full debate at the moment on screen, and reports the switch', () => {
    const onShowFullDebate = vi.fn();
    renderPlayer({ onShowFullDebate });
    act(() => {
      Object.defineProperty(videoIn(0), 'readyState', { configurable: true, value: 4 });
      Object.defineProperty(videoIn(0), 'currentTime', { configurable: true, writable: true, value: 3 });
      fireEvent.timeUpdate(videoIn(0));
    });
    expect(screen.queryByRole('link', { name: 'Open full debate' })).toBeNull();
    // One button, naming the mode the card is not on.
    expect(screen.queryByRole('button', { name: 'Moments' })).toBeNull();
    const full = screen.getByRole('button', { name: 'Full debate' });
    expect(full).toHaveAttribute('data-geo-analytics-intent', 'debate_media_mode');
    expect(onShowFullDebate).not.toHaveBeenCalled();
    fireEvent.click(full);
    // The moment and 3 s into its clip; the host places it on the recordings' clock (22 s here, with
    // no source times) once it has the turns.
    expect(onShowFullDebate).toHaveBeenCalledWith({ moment: MOMENTS[0], clipMs: 3_000 });
    expect(momentExpandSeconds(MOMENTS[0]!, 3_000, [])).toBe(22);
    expect(events('debate_moment_ended').at(-1)).toMatchObject({ end_reason: 'switched_to_full' });
    expect(events('debate_navigation')).toHaveLength(0);
  });

  it('offers the full debate in place when the reel cannot play', () => {
    const onShowFullDebate = vi.fn();
    renderPlayer({ moments: [MOMENTS[0]!], onShowFullDebate });
    act(() => {
      fireEvent.error(videoIn(0));
    });
    act(() => {
      fireEvent.error(videoIn(0));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Watch full debate' }));
    expect(onShowFullDebate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link', { name: 'Watch full debate' })).toBeNull();
  });

  it('reports a full-screen feed card as the app does', () => {
    renderPlayer({ surface: 'debate_feed', barOverClip: true, framed: true });
    fireEvent.click(screen.getByRole('button', { name: 'Full debate' }));
    expect(events('debate_moment_ended').at(-1)).toMatchObject({
      end_reason: 'switched_to_full',
      playback_surface: 'fullscreen_moment',
      component: 'debate_feed_card',
    });
  });

  it('shows the moment’s caption', () => {
    renderPlayer();
    expect(screen.getByText('Caption of moment 1')).toBeInTheDocument();
  });

  it('borrows its two elements from the gesture pool where sound is granted per element', () => {
    mocks.pooled = true;
    const { container } = renderPlayer();
    expect(container.querySelectorAll('[data-feed-video-host]')).toHaveLength(2);
    expect(container.querySelectorAll('video')).toHaveLength(2);
  });

  it('gives the other element its own sound grant in the tap, so the reel keeps sound when it swaps back', () => {
    mocks.pooled = true;
    renderPlayer();
    act(() => playing(videoIn(0)));
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    act(() => playing(videoIn(1)));
    // Slot 0 has played moment 1 (muted, from autoplay), so the pool's own tap unlock passes it over.
    Object.defineProperty(videoIn(0), 'played', { configurable: true, value: { length: 1 } });
    expect(isGestureVideoUnlocked(videoIn(0))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Unmute all videos' }));
    expect(isGestureVideoUnlocked(videoIn(1))).toBe(true);
    // Moment 3 goes back to slot 0: it was played inside the same tap, which is iOS's grant.
    expect(mocks.play.mock.contexts).toContain(videoIn(0));
    expect(isGestureVideoUnlocked(videoIn(0))).toBe(true);
  });

  it('lets a spare whose preload failed go, so the reel loads that moment afresh and fails over', () => {
    vi.useFakeTimers();
    renderPlayer();
    act(() => playing(videoIn(0)));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(videoIn(1).getAttribute('src')).toBe(MOMENTS[1]!.clipUrl);
    act(() => {
      fireEvent.error(videoIn(1));
    });
    expect(videoIn(1).getAttribute('src')).toBeNull();
    // Not preloaded again while moment 1 plays.
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(videoIn(1).getAttribute('src')).toBeNull();

    act(() => ended(videoIn(0)));
    expect(screen.getByRole('button', { name: 'Moment 2 of 3' })).toHaveAttribute('aria-current', 'true');
    expect(videoIn(1).getAttribute('src')).toBe(MOMENTS[1]!.clipUrl);
    // Its retry was the preload: a second failure skips on to moment 3 instead of hanging.
    act(() => {
      fireEvent.error(videoIn(1));
    });
    expect(screen.getByRole('button', { name: 'Moment 3 of 3' })).toHaveAttribute('aria-current', 'true');
    expect(events('debate_playback_quality').at(-1)).toMatchObject({
      quality_kind: 'failed',
      failure_action: 'skipped',
    });
  });

  it('lets a failed spare go on the pooled path too, so that moment loads again when it is reached', () => {
    vi.useFakeTimers();
    mocks.pooled = true;
    renderPlayer();
    act(() => playing(videoIn(0)));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(videoIn(1).getAttribute('src')).toBe(MOMENTS[1]!.clipUrl);
    act(() => {
      fireEvent.error(videoIn(1));
    });
    // A pooled element ignores an undefined `src` prop, so the player drops the failed source itself.
    expect(videoIn(1).getAttribute('src')).toBeNull();

    act(() => ended(videoIn(0)));
    expect(screen.getByRole('button', { name: 'Moment 2 of 3' })).toHaveAttribute('aria-current', 'true');
    expect(videoIn(1).getAttribute('src')).toBe(MOMENTS[1]!.clipUrl);
  });

  it('reports the list the card is in and its place, from the card’s action scope', () => {
    renderPlayer({}, node => (
      <ActionContextProvider value={{ list_id: 'profile_activity', item_position: 3, feed_arm: 'b' }}>
        {node}
      </ActionContextProvider>
    ));
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(events('debate_playback_control')[0]).toMatchObject({
      list_id: 'profile_activity',
      item_position: 3,
      feed_arm: 'b',
      asset_kind: 'clip',
    });
  });

  it('falls back to the explore list outside any list', () => {
    renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(events('debate_playback_control')[0]).toMatchObject({ list_id: 'explore' });
  });

  it('measures nothing while the window is not focused, as the full player does', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'performance', 'Date'] });
    vi.mocked(document.hasFocus).mockReturnValue(false);
    renderPlayer();
    act(() => playing(videoIn(0)));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(events('debate_exposed')).toHaveLength(0);
    expect(events('debate_moment_ended')).toHaveLength(0);

    vi.mocked(document.hasFocus).mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(events('debate_exposed')).toHaveLength(1);
  });
});

// GEO-3963: on the Explore redesign's card the reel is drawn as the prototype's feed card.
describe('MomentsCardPlayer explore look', () => {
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
  /** Every tool laid out in the cluster, shown or held, in order. */
  const laidOutTools = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('[data-explore-media-tools] [aria-label]')).map(tool =>
      tool.getAttribute('aria-label')
    );

  it('has no moments bar, and keeps the poster Play and only full screen until it plays', () => {
    const { container } = renderPlayer({ exploreTools, active: false, upNext: true });

    expect(screen.queryByTestId('moments-bar')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Moment \d of/ })).toBeNull();
    // No frame yet: the stills cover the box rather than a black one.
    expect(screen.getByTestId('moments-poster')).toBeInTheDocument();
    // The card up next decodes its clip's first frame without playing: that frame takes over from the
    // stills there and then, so the card scrolls in on the frame it starts from (no swap at rest).
    Object.defineProperty(videoIn(0), 'readyState', { configurable: true, value: 2 });
    fireEvent(videoIn(0), new Event('loadeddata'));
    expect(screen.queryByTestId('moments-poster')).toBeNull();
    const play = screen.getByRole('button', { name: 'Play debate' });
    expect(play.hasAttribute('data-explore-poster-play')).toBe(true);
    expect(toolNames(container)).toEqual(['Watch this debate full screen']);
    expect(screen.queryByTestId('moment-tap-controls')).toBeNull();
  });

  it('holds the slot of sound from the start, hidden and out of reach, so full screen never moves', () => {
    const { container, update } = renderPlayer({ exploreTools, active: false, upNext: true });
    // No share among the tools: the card's action row has it (Preston's round 8). Full screen is last,
    // in the corner, from the start.
    const order = ['Unmute all videos', 'Watch this debate full screen'];
    // Before it has played only full screen shows, but sound is laid out beside it.
    expect(laidOutTools(container)).toEqual(order);
    const reserved = Array.from(container.querySelectorAll('[data-explore-tool-reserved]'));
    expect(reserved).toHaveLength(1);
    for (const slot of reserved) {
      // Hidden (out of the accessibility tree), out of the tab order and taking no taps.
      expect(slot).toHaveClass('invisible', 'pointer-events-none!');
      expect(slot.hasAttribute('inert')).toBe(true);
    }
    // The cluster's own box never takes a tap either: a tap on a held slot reaches the media.
    expect(container.querySelector('[data-explore-media-tools]')).toHaveClass('pointer-events-none');

    update({ active: true, upNext: false });
    playing(videoIn(0), 2);
    expect(laidOutTools(container)).toEqual(order);
    expect(toolNames(container)).toEqual(order);
    expect(container.querySelector('[data-explore-tool-reserved]')).toBeNull();
    expect(container.querySelector('[inert]')).toBeNull();
  });

  it('fades the stills off the first frame over 200ms, a cut under reduced motion', () => {
    vi.useFakeTimers();
    renderPlayer({ exploreTools, active: false, upNext: true });
    Object.defineProperty(videoIn(0), 'readyState', { configurable: true, value: 2 });
    fireEvent(videoIn(0), new Event('loadeddata'));
    // The stills stay over the frame, going transparent with a transition rather than at once.
    expect(screen.queryByTestId('moments-poster')).toBeNull();
    const leaving = screen.getByTestId('moments-poster-leaving');
    expect(leaving).toHaveClass('opacity-0', 'transition-opacity', 'duration-200', 'motion-reduce:transition-none');
    act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(screen.getByTestId('moments-poster-leaving')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByTestId('moments-poster-leaving')).toBeNull();
  });

  it('brings the stills back at once, not fading in, when the media is let go', () => {
    const { update } = renderPlayer({ exploreTools });
    playing(videoIn(0), 2);
    update({ active: false, mountMedia: false });
    expect(screen.getByTestId('moments-poster')).not.toHaveClass('transition-opacity');
    expect(screen.getByTestId('moments-poster')).not.toHaveClass('opacity-0');
  });

  it('shows the two speakers’ stills together, once both have loaded', () => {
    renderPlayer({ exploreTools, active: false, mountMedia: false });
    const [first, second] = Array.from(screen.getByTestId('moments-poster').querySelectorAll('img'));
    // Grey until both are in, rather than the top half and then the bottom.
    expect(first).toHaveClass('opacity-0');
    expect(second).toHaveClass('opacity-0');
    fireEvent.load(first!);
    expect(first).toHaveClass('opacity-0');
    expect(second).toHaveClass('opacity-0');
    // A still that fails lets the other show rather than holding it back.
    fireEvent.error(second!);
    expect(first).not.toHaveClass('opacity-0');
    expect(second).not.toHaveClass('opacity-0');
  });

  it('keeps the stills over a clip that fails before its first frame', () => {
    const { unmount } = renderPlayer({ exploreTools, active: false, upNext: true });
    // A load that never reaches a decoded frame leaves the stills up, not a black box.
    Object.defineProperty(videoIn(0), 'readyState', { configurable: true, value: 1 });
    fireEvent(videoIn(0), new Event('loadeddata'));
    act(() => {
      fireEvent.error(videoIn(0));
    });
    expect(screen.getByTestId('moments-poster')).toBeInTheDocument();
    unmount();
  });

  it('brings the stills back over the box when the explore card lets its media go', () => {
    const { update } = renderPlayer({ exploreTools });
    playing(videoIn(0), 2);
    expect(screen.queryByTestId('moments-poster')).toBeNull();
    // Leaving the window drops the elements: the stills cover the box again until fresh ones paint.
    update({ active: false, mountMedia: false });
    expect(document.querySelector('video')).toBeNull();
    expect(screen.getByTestId('moments-poster')).toBeInTheDocument();
    update({ active: false, upNext: true, mountMedia: true });
    expect(screen.getByTestId('moments-poster')).toBeInTheDocument();
  });

  it('once playing: stills down, sound and full screen, and the transport while paused', () => {
    const { container } = renderPlayer({ exploreTools });
    playing(videoIn(0), 4);

    expect(screen.queryByTestId('moments-poster')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play debate' })).toBeNull();
    // The card's box is wider than the clip: filled, not pillarboxed.
    expect(videoIn(0).className).toContain('object-cover');
    expect(toolNames(container)).toEqual(['Unmute all videos', 'Watch this debate full screen']);
    expect(container.querySelector('[data-explore-transport]')?.getAttribute('data-explore-transport')).toBe('playing');

    fireEvent.click(screen.getByRole('button', { name: 'Pause video' }));
    expect(container.querySelector('[data-explore-transport]')?.getAttribute('data-explore-transport')).toBe('paused');
    expect(screen.queryByTestId('play-indicator')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Rewind 10 seconds' }));
    expect(videoIn(0).currentTime).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Forward 10 seconds' }));
    // Held inside the clip: 10s long, so it stops short of the end.
    expect(videoIn(0).currentTime).toBeCloseTo(9.9);
  });

  it('shows its transport as playing, not paused, while a clip it was asked to play is starting', () => {
    const { container } = renderPlayer({ exploreTools });
    playing(videoIn(0), 4);
    const state = () => container.querySelector('[data-explore-transport]')?.getAttribute('data-explore-transport');

    fireEvent.click(screen.getByRole('button', { name: 'Pause video' }));
    fireEvent(videoIn(0), new Event('pause'));
    expect(state()).toBe('paused');

    // Play pressed; the element has not started yet (its play() still pending, no 'play' event), as
    // when the card takes its elements back after scrolling away and the clip is loading again.
    const play = mocks.play.getMockImplementation()!;
    mocks.play.mockImplementation(() => new Promise<void>(() => {}));
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Play video' }));
      expect(screen.getByTestId('moment-starting')).toBeInTheDocument();
      expect(state()).toBe('playing');
      // The spinner stands down under the transport while it is up, not beside it.
      expect(screen.getByTestId('moment-starting')).toHaveClass(
        'group-has-[[data-explore-transport-shown]]/stage:invisible'
      );
    } finally {
      mocks.play.mockImplementation(play);
    }

    // It starts: the spinner goes, the transport stays as it was.
    fireEvent(videoIn(0), new Event('play'));
    expect(state()).toBe('playing');
    expect(screen.queryByTestId('moment-starting')).toBeNull();
  });

  it('centers its transport on the whole media box, and stands the caption down under it', () => {
    const { container } = renderPlayer({ exploreTools });
    playing(videoIn(0), 2);

    const transport = container.querySelector('[data-explore-transport]') as HTMLElement;
    // Over both tiles, not the top one (Preston's round 8).
    expect(transport).toHaveClass('top-1/2', '-translate-y-1/2');
    expect(transport).not.toHaveClass('top-1/4');
    // The caption sits on that line: it hides while the transport is up.
    const caption = screen.getByText('Caption of moment 1').closest('p');
    expect(caption).toHaveClass('group-has-[[data-explore-transport-shown]]/stage:invisible');
    // One play control: no poster Play beside the transport.
    expect(container.querySelector('[data-explore-poster-play]')).toBeNull();
  });

  it('keeps the default card’s caption as it was', () => {
    renderPlayer();
    expect(screen.getByText('Caption of moment 1').closest('p')?.className).not.toContain('group-has-');
  });

  it('labels each speaker with a face and a name only, and has no Moments / Full debate switch', () => {
    renderPlayer({ exploreTools });

    for (const speaker of screen.getAllByTestId('reel-speaker')) {
      expect(speaker.textContent).not.toMatch(/Agree|Disagree/);
    }
    // The switch is full screen's (Preston, GEO-3967).
    expect(screen.queryByRole('button', { name: 'Full debate' })).toBeNull();
  });

  it('keeps the default card as it was', () => {
    renderPlayer();
    expect(screen.getByTestId('moments-bar')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unmute all videos' })).toBeInTheDocument();
    expect(document.querySelector('[data-explore-media-tools]')).toBeNull();
    expect(videoIn(0).className).toContain('object-contain');
    expect(screen.getAllByTestId('reel-speaker')[0]!.textContent).toMatch(/Agree|Disagree/);
    expect(screen.getByRole('button', { name: 'Full debate' })).toBeInTheDocument();
  });
});
