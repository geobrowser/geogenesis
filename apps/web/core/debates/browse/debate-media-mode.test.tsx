import { renderHook } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DebateMoment } from '../moments-player/debate-moments';
import type { DebateMomentsState } from '../moments-player/use-debate-moments';
import { useDebateMediaMode } from './debate-media-mode';

const mocks = vi.hoisted(() => ({
  read: { status: 'loading', moments: [], slotNames: {} } as DebateMomentsState,
  enabledReads: [] as boolean[],
  inlineUnavailable: false,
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
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('useDebateMediaMode', () => {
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
