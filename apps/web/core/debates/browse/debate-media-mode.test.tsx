import { act, renderHook } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DebateMediaTurnSegment } from '../api';
import type { DebateMoment } from '../moments-player/debate-moments';
import type { DebateMomentsState } from '../moments-player/use-debate-moments';
import { useDebateMediaMode } from './debate-media-mode';

const mocks = vi.hoisted(() => ({
  read: { status: 'loading', moments: [], slotNames: {} } as DebateMomentsState,
  enabledReads: [] as boolean[],
  inlineUnavailable: false,
  media: { data: undefined, isError: false } as { data: unknown; isError: boolean },
  mediaEnabled: [] as boolean[],
}));
vi.mock('../hooks', () => ({
  useDebateMedia: (_id: string, enabled: boolean) => {
    mocks.mediaEnabled.push(enabled);
    return mocks.media;
  },
}));
vi.mock('../moments-player/use-debate-moments', () => ({
  useDebateMoments: (_id: string, { enabled }: { enabled: boolean }) => {
    mocks.enabledReads.push(enabled);
    return mocks.read;
  },
}));
vi.mock('./inline-playback', () => ({ useInlinePlaybackUnavailable: () => mocks.inlineUnavailable }));

const MOMENTS = [{ id: 'm1' }] as unknown as DebateMoment[];
const READY: DebateMomentsState = { status: 'ready', moments: MOMENTS as [] & DebateMoment[], slotNames: {} };
const ERROR: DebateMomentsState = { status: 'error', moments: [], slotNames: {} };

beforeEach(() => {
  mocks.read = { status: 'loading', moments: [], slotNames: {} };
  mocks.enabledReads = [];
  mocks.inlineUnavailable = false;
  mocks.media = { data: undefined, isError: false };
  mocks.mediaEnabled = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// An edited Open rounds render: turn 2 is 70–130 s rendered but 100–160 s on the recordings.
const TURNS = [
  {
    turn_index: 0,
    participant_slot: 1,
    output_start_ms: 0,
    output_end_ms: 60_000,
    duration_ms: 60_000,
    source_start_ms: 0,
    source_end_ms: 60_000,
  },
  {
    turn_index: 1,
    participant_slot: 2,
    output_start_ms: 70_000,
    output_end_ms: 130_000,
    duration_ms: 60_000,
    source_start_ms: 100_000,
    source_end_ms: 160_000,
  },
] as unknown as DebateMediaTurnSegment[];
const AT_74S = {
  moment: {
    id: 'm1',
    durationMs: 12_000,
    debateStartMs: 72_000,
    debateEndMs: 82_000,
    cutStartMs: 69_000,
    cutEndMs: 82_250,
    captions: [],
  } as unknown as DebateMoment,
  clipMs: 5_000,
};

describe('useDebateMediaMode', () => {
  it('places Full debate pressed before the turns were read once they are, not on the rendered clock', () => {
    mocks.read = READY;
    const { result, rerender } = renderHook(() => useDebateMediaMode('d1', { enabled: true }));
    expect(mocks.mediaEnabled.every(enabled => !enabled)).toBe(true);
    act(() => result.current.showFull(AT_74S));
    // 5 s into the clip is 74 s rendered; without the turns that would start the debate 30 s early.
    expect(result.current).toMatchObject({
      mode: 'full',
      fullChosen: true,
      fullStartPending: true,
      fullStartSeconds: null,
    });
    expect(mocks.mediaEnabled.at(-1)).toBe(true);
    mocks.media = { data: { turn_segments: TURNS }, isError: false };
    rerender();
    expect(result.current).toMatchObject({ fullStartPending: false, fullStartSeconds: 104 });
  });

  it('keeps the start it placed when the turns are read again', () => {
    mocks.read = READY;
    mocks.media = { data: { turn_segments: TURNS }, isError: false };
    const { result, rerender } = renderHook(() => useDebateMediaMode('d1', { enabled: true }));
    act(() => result.current.showFull(AT_74S));
    expect(result.current.fullStartSeconds).toBe(104);
    // A background refetch with different turns does not move a debate already playing.
    mocks.media = { data: { turn_segments: [] }, isError: false };
    rerender();
    expect(result.current.fullStartSeconds).toBe(104);
  });

  it('starts a debate without turns at the rendered time once the media read settles', () => {
    mocks.read = READY;
    const { result, rerender } = renderHook(() => useDebateMediaMode('d1', { enabled: true }));
    act(() => result.current.showFull(AT_74S));
    expect(result.current.fullStartPending).toBe(true);
    mocks.media = { data: {}, isError: false };
    rerender();
    expect(result.current).toMatchObject({ fullStartPending: false, fullStartSeconds: 74 });
    // A failed media read falls back the same way.
    mocks.media = { data: undefined, isError: true };
    rerender();
    expect(result.current).toMatchObject({ fullStartPending: false, fullStartSeconds: 74 });
  });

  it('waits on nothing for Full debate from the start, or on the reel', () => {
    mocks.read = READY;
    const { result } = renderHook(() => useDebateMediaMode('d1', { enabled: true }));
    expect(result.current.fullStartPending).toBe(false);
    act(() => result.current.showFull(null));
    expect(result.current).toMatchObject({ mode: 'full', fullStartPending: false, fullStartSeconds: null });
  });

  it('starts a card with moments on its reel', () => {
    mocks.read = READY;
    const { result } = renderHook(() => useDebateMediaMode('d1', { enabled: true }));
    expect(result.current.reel).toBe(MOMENTS);
    expect(result.current.mode).toBe('moments');
    expect(result.current.pending).toBe(false);
  });

  // A read that failed or timed out has the card playing the full debate: a later answer waits for the
  // card's next viewing rather than swapping the video under the viewer.
  it('keeps the full debate for this viewing when the read answers after failing', () => {
    mocks.read = ERROR;
    const { result, rerender } = renderHook(({ enabled }) => useDebateMediaMode('d1', { enabled }), {
      initialProps: { enabled: true },
    });
    expect(result.current).toMatchObject({ reel: null, pending: false, mode: 'full' });
    mocks.read = READY;
    rerender({ enabled: true });
    expect(result.current).toMatchObject({ reel: null, pending: false, mode: 'full' });
    // The card leaves its media window and comes back: this viewing starts on the reel.
    rerender({ enabled: false });
    rerender({ enabled: true });
    expect(result.current.reel).toBe(MOMENTS);
    expect(result.current.mode).toBe('moments');
  });

  it('keeps a reel it has shown when a re-read fails', () => {
    mocks.read = READY;
    const { result, rerender } = renderHook(() => useDebateMediaMode('d1', { enabled: true }));
    mocks.read = ERROR;
    rerender();
    expect(result.current.reel).toBe(MOMENTS);
  });

  it('reads nothing and has no reel with NEXT_PUBLIC_DEBATE_CARD_MOMENTS_OFF=1', () => {
    vi.stubEnv('NEXT_PUBLIC_DEBATE_CARD_MOMENTS_OFF', '1');
    mocks.read = READY;
    const { result } = renderHook(() => useDebateMediaMode('d1', { enabled: true }));
    expect(mocks.enabledReads.every(enabled => !enabled)).toBe(true);
    expect(result.current).toMatchObject({ reel: null, pending: false, mode: 'full', fullChosen: false });
  });
});
