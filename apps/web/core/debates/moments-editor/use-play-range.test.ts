import { act, renderHook } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DebateFeedPlayerHandle } from '../browse/debate-feed-player';
import type { EditorClip } from './reel';
import {
  type PlaySegment,
  RANGE_MEDIA_END_LEAD_MS,
  RANGE_STALL_MS,
  atMediaEnd,
  nextRangeStep,
  reelSegments,
  usePlayRange,
} from './use-play-range';

/**
 * A player whose position runs off the (fake) wall clock at its rate, as the real pair does. Jumps
 * land where they are sent; `outcome` says whether they were held under frames.
 */
function fakePlayer() {
  let base = 0;
  let at = Date.now();
  let running = false;
  let rate = 1;
  // The media's end, where the real pair stops itself; null: unknown, it runs on.
  let end: number | null = null;
  const position = () => Math.min(running ? base + (Date.now() - at) * rate : base, end ?? Infinity);
  const rebase = () => {
    base = position();
    at = Date.now();
  };
  const state = {
    outcome: 'seeked' as 'held' | 'seeked',
    /** Runs inside `jumpTo`, before it returns: for transitions reported synchronously. */
    duringJump: null as null | (() => void),
  };
  /** Where the player was each time the range paused it. */
  const pausedAt: number[] = [];
  const handle = {
    play: vi.fn(),
    pause: vi.fn(() => {
      pausedAt.push(position());
      rebase();
      running = false;
    }),
    seek: vi.fn(),
    jumpTo: vi.fn((ms: number): 'held' | 'seeked' => {
      base = ms;
      at = Date.now();
      state.duringJump?.();
      return state.outcome;
    }),
    livePositionMs: vi.fn((): number | null => position()),
    endMs: vi.fn((): number | null => end),
    unmute: vi.fn(),
    scrub: vi.fn(),
    replay: vi.fn(),
    togglePlayback: vi.fn(),
  } satisfies DebateFeedPlayerHandle;
  return Object.assign(state, {
    pausedAt,
    handle,
    run(next: boolean) {
      rebase();
      running = next;
    },
    speed(next: number) {
      rebase();
      rate = next;
    },
    mediaEnd(ms: number) {
      end = ms;
    },
  });
}

type Props = { rate: number; playing: boolean; failed: boolean; clipsKey: string };

function setup(initial: Partial<Props> = {}) {
  const player = fakePlayer();
  const onEnd = vi.fn();
  // One ref for the hook's life, as the editor's `useRef` is.
  const handle = { current: player.handle };
  let props: Props = { rate: 1, playing: false, failed: false, clipsKey: 'a,b', ...initial };
  player.run(props.playing);
  player.speed(props.rate);
  const hook = renderHook((current: Props) => usePlayRange({ handle, onEnd, ...current }), {
    initialProps: props,
  });
  const update = (next: Partial<Props>) => {
    props = { ...props, ...next };
    if (next.playing !== undefined) player.run(next.playing);
    if (next.rate !== undefined) player.speed(next.rate);
    hook.rerender(props);
  };
  return { ...hook, player, onEnd, update };
}

const clipA: PlaySegment = { key: 'a', start_ms: 10_000, end_ms: 20_000 };
const clipB: PlaySegment = { key: 'b', start_ms: 40_000, end_ms: 50_000 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('nextRangeStep', () => {
  it('waits for the end, then jumps to the next clip, or ends after the last', () => {
    expect(nextRangeStep([clipA, clipB], 0, 15_000)).toEqual({ kind: 'wait', remainingMs: 5_000 });
    expect(nextRangeStep([clipA, clipB], 0, 20_000)).toEqual({ kind: 'jump', index: 1, toMs: 40_000 });
    expect(nextRangeStep([clipA, clipB], 1, 50_500)).toEqual({ kind: 'end' });
  });

  it("ends a segment just before the media's end, and a segment that runs past it", () => {
    const stop = 20_000 - RANGE_MEDIA_END_LEAD_MS;
    expect(nextRangeStep([clipA, clipB], 0, 15_000, 20_000)).toEqual({ kind: 'wait', remainingMs: stop - 15_000 });
    expect(nextRangeStep([clipA, clipB], 0, stop, 20_000)).toEqual({ kind: 'jump', index: 1, toMs: 40_000 });
    // A carried span past the end: the player stops itself at 18 s, and that ends the clip.
    expect(nextRangeStep([clipA], 0, 18_000, 18_000)).toEqual({ kind: 'end' });
    expect(atMediaEnd(stop, 20_000)).toBe(false);
    expect(atMediaEnd(19_960, 20_000)).toBe(true);
    expect(atMediaEnd(19_960, null)).toBe(false);
  });

  it('plays straight on into a clip that starts under 150 ms away', () => {
    const touching = { key: 'b', start_ms: 20_100, end_ms: 30_000 };
    expect(nextRangeStep([clipA, touching], 0, 19_990)).toEqual({ kind: 'continue', index: 1 });
  });
});

describe('reelSegments', () => {
  const clip = (key: string, start_ms: number, end_ms: number) => ({ key, start_ms, end_ms }) as EditorClip;
  const clips = [clip('a', 1_000, 5_000), clip('b', 8_000, 12_000)];

  it('plays the played cuts and skips a clip without one', () => {
    expect(reelSegments(clips, [{ start_ms: 900, end_ms: 5_400 }, null], false)).toEqual([
      { key: 'a', start_ms: 900, end_ms: 5_400 },
    ]);
  });

  it("plays a carried reel's clip spans, since it has no played cuts", () => {
    expect(reelSegments(clips, [null, null], true)).toEqual([
      { key: 'a', start_ms: 1_000, end_ms: 5_000 },
      { key: 'b', start_ms: 8_000, end_ms: 12_000 },
    ]);
  });
});

describe('usePlayRange', () => {
  it('starts a paused pair inside the click, then moves it under the hold', () => {
    const { result, player } = setup({ playing: false });
    player.outcome = 'held';

    act(() => result.current.start('clip', [clipA]));

    expect(player.handle.play).toHaveBeenCalledOnce();
    expect(player.handle.jumpTo).toHaveBeenCalledWith(10_000);
    expect(player.handle.play.mock.invocationCallOrder[0]).toBeLessThan(
      player.handle.jumpTo.mock.invocationCallOrder[0]
    );
    expect(player.handle.seek).not.toHaveBeenCalled();
    expect(result.current.state).toMatchObject({ kind: 'playing', key: 'a', loading: true });
    expect(result.current.active).toBe(true);

    act(() => result.current.onTransition('release'));
    expect(result.current.state).toMatchObject({ kind: 'playing', loading: false });
  });

  it('stops at the end at 2x', () => {
    const { result, player, onEnd } = setup({ playing: true, rate: 2 });

    act(() => result.current.start('clip', [clipA]));
    act(() => vi.advanceTimersByTime(4_990));
    expect(player.handle.pause).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(20));

    expect(player.handle.pause).toHaveBeenCalledOnce();
    expect(Math.abs(player.pausedAt[0] - 20_000)).toBeLessThan(60);
    expect(onEnd).toHaveBeenCalledWith('clip');
    expect(result.current.state).toEqual({ kind: 'idle' });
  });

  it('stops within a frame of the end when the speed goes from 1x to 2x mid-clip', () => {
    const { result, player, update } = setup({ playing: true, rate: 1 });
    act(() => result.current.start('clip', [clipA]));
    act(() => vi.advanceTimersByTime(2_000));

    // 12 s in, 8 s of clip left: 4 s of wall time at 2x, not the 8 s the 1x timer was waiting.
    act(() => update({ rate: 2 }));
    act(() => vi.advanceTimersByTime(4_100));

    expect(player.handle.pause).toHaveBeenCalledOnce();
    expect(Math.abs(player.pausedAt[0] - 20_000)).toBeLessThan(60);
  });

  it('ends at once on a position past the end, with the timer never firing (a throttled tab)', () => {
    const { result, player } = setup({ playing: true });
    act(() => result.current.start('clip', [clipA]));

    act(() => result.current.onPlayhead(20_010));

    expect(player.handle.pause).toHaveBeenCalledOnce();
    expect(result.current.state).toEqual({ kind: 'idle' });
  });

  it('jumps to the next clip under the hold, loading until the hold releases', () => {
    const { result, player } = setup({ playing: true });
    player.outcome = 'held';
    act(() => result.current.start('reel', [clipA, clipB]));
    act(() => result.current.onTransition('release'));

    act(() => vi.advanceTimersByTime(10_000));

    expect(player.handle.jumpTo).toHaveBeenLastCalledWith(40_000);
    expect(player.handle.pause).not.toHaveBeenCalled();
    expect(result.current.state).toMatchObject({ kind: 'playing', key: 'b', index: 1, loading: true });

    act(() => result.current.onTransition('release'));
    expect(result.current.state).toMatchObject({ kind: 'playing', key: 'b', loading: false });
    act(() => vi.advanceTimersByTime(10_000));
    expect(player.handle.pause).toHaveBeenCalledOnce();
  });

  it('does not wait for a hold that never was: a plain seek is not loading', () => {
    const { result, player } = setup({ playing: true });
    act(() => result.current.start('reel', [clipA, clipB]));
    act(() => vi.advanceTimersByTime(10_000));

    expect(player.handle.jumpTo).toHaveBeenLastCalledWith(40_000);
    expect(result.current.state).toMatchObject({ kind: 'playing', index: 1, loading: false });
  });

  it('plays straight on into a clip that starts right where the last one ends', () => {
    const { result, player } = setup({ playing: true });
    act(() => result.current.start('reel', [clipA, { key: 'b', start_ms: 20_050, end_ms: 30_000 }]));
    act(() => vi.advanceTimersByTime(10_000));

    expect(player.handle.jumpTo).toHaveBeenCalledOnce();
    expect(result.current.state).toMatchObject({ kind: 'playing', key: 'b', index: 1 });
  });

  it('stalls when the hold is dropped, and Play resumes the clip where it stopped', () => {
    const { result, player, update } = setup({ playing: true });
    player.outcome = 'held';
    act(() => result.current.start('reel', [clipA, clipB]));
    act(() => result.current.onTransition('release'));
    act(() => vi.advanceTimersByTime(3_000));

    act(() => result.current.onTransition('start'));
    act(() => update({ playing: false }));
    // Not ours: a stop by the player is a stall, not an end.
    expect(result.current.state).toMatchObject({ kind: 'stalled', key: 'a' });

    act(() => result.current.retry());
    expect(player.handle.play).toHaveBeenCalledOnce();
    expect(player.handle.jumpTo).toHaveBeenLastCalledWith(13_000);
    expect(result.current.state).toMatchObject({ kind: 'playing', key: 'a', loading: true });

    act(() => result.current.onTransition('cancel'));
    expect(result.current.state).toMatchObject({ kind: 'stalled' });
  });

  it('ignores the cancel of the jump its own jump replaced, and takes a release reported at once', () => {
    const { result, player } = setup({ playing: true });
    player.outcome = 'held';
    player.duringJump = () => result.current.onTransition('cancel');
    act(() => result.current.start('clip', [clipA]));
    expect(result.current.state).toMatchObject({ kind: 'playing', loading: true });

    // A hidden tab releases the hold before `jumpTo` even returns.
    player.duringJump = () => {
      result.current.onTransition('start');
      result.current.onTransition('release');
    };
    act(() => result.current.start('clip', [clipA]));
    expect(result.current.state).toMatchObject({ kind: 'playing', loading: false });
  });

  it('stalls at once when the start it is waiting for fails or is refused', () => {
    const { result, update } = setup({ playing: false });
    act(() => result.current.start('clip', [clipA]));
    expect(result.current.state).toMatchObject({ kind: 'playing' });

    // Never playing, so no stop to notice: only the failure says so, well before the watchdog.
    act(() => update({ failed: true }));

    expect(result.current.state).toMatchObject({ kind: 'stalled' });
  });

  it('stalls when a start never comes, and carries on if it comes late', () => {
    const { result, update } = setup({ playing: false });
    act(() => result.current.start('clip', [clipA]));
    act(() => vi.advanceTimersByTime(RANGE_STALL_MS - 100));
    expect(result.current.state).toMatchObject({ kind: 'playing' });

    act(() => vi.advanceTimersByTime(200));
    expect(result.current.state).toMatchObject({ kind: 'stalled' });

    act(() => update({ playing: true }));
    expect(result.current.state).toMatchObject({ kind: 'playing', loading: false });
  });

  it('ends, not stalls, when the debate itself ends where the last clip does', () => {
    const { result, onEnd, update } = setup({ playing: true });
    act(() => result.current.start('reel', [clipA]));
    // The player reaches the debate's end and stops a moment before the end timer would fire.
    act(() => vi.advanceTimersByTime(9_990));
    act(() => update({ playing: false }));

    expect(result.current.state).toEqual({ kind: 'idle' });
    expect(onEnd).toHaveBeenCalledWith('reel');
  });

  it('still stalls on a stop short of the end', () => {
    const { result, player, update } = setup({ playing: true });
    player.mediaEnd(60_000);
    act(() => result.current.start('reel', [clipA, clipB]));
    act(() => vi.advanceTimersByTime(5_000));
    act(() => update({ playing: false }));

    expect(result.current.state).toMatchObject({ kind: 'stalled', index: 0 });
  });

  // A reordered reel: the clip that ends where the debate ends plays first.
  const late: PlaySegment = { key: 'late', start_ms: 15_000, end_ms: 20_000 };
  const early: PlaySegment = { key: 'early', start_ms: 2_000, end_ms: 5_000 };

  it('jumps on a playing pair when a non-last clip ends at the debate end', () => {
    const { result, player } = setup({ playing: true });
    player.mediaEnd(20_000);
    act(() => result.current.start('reel', [late, early]));
    player.handle.play.mockClear();

    // The end timer gets there just before the player would stop itself.
    act(() => vi.advanceTimersByTime(5_000 - RANGE_MEDIA_END_LEAD_MS));

    expect(player.handle.jumpTo).toHaveBeenLastCalledWith(2_000);
    expect(player.handle.play).not.toHaveBeenCalled();
    expect(result.current.state).toMatchObject({ kind: 'playing', key: 'early', index: 1 });
  });

  it('starts the next clip when the player stopped itself at the debate end, reported by position first', () => {
    const { result, player, update } = setup({ playing: true });
    player.mediaEnd(20_000);
    player.outcome = 'held';
    act(() => result.current.start('reel', [late, early]));
    act(() => result.current.onTransition('release'));
    player.handle.play.mockClear();

    // A late timer (a throttled tab): the final position arrives while `playing` is still true,
    // then the stop, in the same render.
    vi.mocked(player.handle.livePositionMs).mockReturnValue(20_000);
    act(() => {
      result.current.onPlayhead(20_000);
      update({ playing: false });
    });
    expect(player.handle.jumpTo).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(0));

    expect(player.handle.play).toHaveBeenCalledOnce();
    expect(player.handle.jumpTo).toHaveBeenLastCalledWith(2_000);
    expect(player.handle.play.mock.invocationCallOrder[0]).toBeLessThan(
      player.handle.jumpTo.mock.invocationCallOrder[1]
    );
    expect(result.current.state).toMatchObject({ kind: 'playing', key: 'early', loading: true });
  });

  it('starts the next clip when the stop at the debate end is all it hears', () => {
    const { result, player, update } = setup({ playing: true });
    player.mediaEnd(20_000);
    act(() => result.current.start('reel', [late, early]));
    player.handle.play.mockClear();
    vi.mocked(player.handle.livePositionMs).mockReturnValue(20_000);

    act(() => update({ playing: false }));
    act(() => vi.advanceTimersByTime(0));

    expect(result.current.state).toMatchObject({ kind: 'playing', key: 'early', index: 1 });
    expect(player.handle.play).toHaveBeenCalledOnce();
    expect(player.handle.jumpTo).toHaveBeenLastCalledWith(2_000);
  });

  it('ends, not stalls, on a last clip that runs past the media end', () => {
    const { result, player, onEnd, update } = setup({ playing: true });
    player.mediaEnd(18_000);
    act(() => result.current.start('reel', [clipA]));
    vi.mocked(player.handle.livePositionMs).mockReturnValue(18_000);

    act(() => update({ playing: false }));

    expect(result.current.state).toEqual({ kind: 'idle' });
    expect(onEnd).toHaveBeenCalledWith('reel');
  });

  it('skips a clip that starts after the media has ended', () => {
    const { result, player } = setup({ playing: true });
    player.mediaEnd(30_000);
    let skipped: string[] = [];
    act(() => {
      skipped = result.current.start('reel', [clipB, clipA]);
    });

    expect(skipped).toEqual(['b']);
    expect(player.handle.jumpTo).toHaveBeenCalledWith(10_000);
    expect(result.current.state).toMatchObject({ kind: 'playing', key: 'a', index: 0 });
  });

  it('says what it skipped when every clip starts after the media has ended, and plays nothing', () => {
    const { result, player } = setup({ playing: false });
    player.mediaEnd(30_000);
    let skipped: string[] = [];
    act(() => {
      skipped = result.current.start('clip:b', [clipB]);
    });

    expect(skipped).toEqual(['b']);
    expect(player.handle.play).not.toHaveBeenCalled();
    expect(player.handle.jumpTo).not.toHaveBeenCalled();
    expect(result.current.state).toEqual({ kind: 'idle' });
  });

  it('keeps a playing clip, and its end, when a Play has nothing to play', () => {
    const { result, player, onEnd } = setup({ playing: true });
    player.mediaEnd(30_000);
    act(() => result.current.start('clip:a', [clipA]));
    let skipped: string[] = [];
    act(() => {
      skipped = result.current.start('clip:b', [clipB]);
    });

    expect(skipped).toEqual(['b']);
    expect(result.current.state).toMatchObject({ kind: 'playing', id: 'clip:a', key: 'a' });
    // Clip A's end timer still runs: the player is paused at its end, not left playing on.
    act(() => vi.advanceTimersByTime(10_000));
    expect(player.handle.pause).toHaveBeenCalledOnce();
    expect(onEnd).toHaveBeenCalledWith('clip:a');
  });

  it('stops, and pauses the player, when the clips change under it', () => {
    const { result, player, update } = setup({ playing: true, clipsKey: 'a,b' });
    act(() => result.current.start('reel', [clipA, clipB]));

    act(() => update({ clipsKey: 'b,a' }));

    expect(result.current.state).toEqual({ kind: 'idle' });
    expect(player.handle.pause).toHaveBeenCalledOnce();
    // The pause it made is not taken for a stall, and nothing fires later.
    act(() => update({ playing: false }));
    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current.state).toEqual({ kind: 'idle' });
  });
});
