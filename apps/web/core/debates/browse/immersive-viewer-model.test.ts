import { describe, expect, it } from 'vitest';

import {
  OVERLAY_VISIBLE_MS,
  momentAtTime,
  revealOverlay,
  sameClaimText,
  tickOverlay,
  viewerDocumentTitle,
  viewerTimecode,
} from './immersive-viewer-model';

const keepNothing = { voted: false, focused: false, paused: false, docked: false };

/** Runs the clock in 200 ms ticks for `ms`, as the viewer's interval does. */
function run(ms: number, opts: Parameters<typeof tickOverlay>[2]) {
  let clock = revealOverlay(0);
  let away = false;
  for (let now = 200; now <= ms; now += 200) ({ clock, away } = tickOverlay(clock, now, opts));
  return away;
}

describe('momentAtTime (GEO-3973)', () => {
  const moments = [
    { start: 50, end: 60 },
    { start: 10, end: 20 },
    { start: 30, end: 40 },
  ];

  it('finds the moment whose range holds the time, in play order rather than time order', () => {
    expect(momentAtTime(moments, 12)).toBe(1);
    expect(momentAtTime(moments, 55)).toBe(0);
  });

  it('falls back to the latest moment that started before the time, or the first', () => {
    expect(momentAtTime(moments, 25)).toBe(1);
    expect(momentAtTime(moments, 45)).toBe(2);
    expect(momentAtTime(moments, 2)).toBe(0);
  });
});

describe('the vote overlay clock (GEO-3973)', () => {
  it('fades after 7 s of Full debate playing', () => {
    expect(run(OVERLAY_VISIBLE_MS - 200, { fullMode: true, playing: true, keep: keepNothing })).toBe(false);
    expect(run(OVERLAY_VISIBLE_MS, { fullMode: true, playing: true, keep: keepNothing })).toBe(true);
  });

  it('stays up in Moments mode, while paused, and while anything keeps it', () => {
    expect(run(20_000, { fullMode: false, playing: true, keep: keepNothing })).toBe(false);
    expect(run(20_000, { fullMode: true, playing: false, keep: keepNothing })).toBe(false);
    for (const key of ['voted', 'focused', 'paused', 'docked'] as const) {
      expect(run(20_000, { fullMode: true, playing: true, keep: { ...keepNothing, [key]: true } })).toBe(false);
    }
  });

  it('counts at most 200 ms per tick, so a hidden tab coming back does not hide it at once', () => {
    const { away, clock } = tickOverlay(revealOverlay(0), 60_000, {
      fullMode: true,
      playing: true,
      keep: keepNothing,
    });
    expect(away).toBe(false);
    expect(clock.remainingMs).toBe(OVERLAY_VISIBLE_MS - 200);
  });
});

describe('viewerTimecode', () => {
  it('pads to mm:ss', () => {
    expect(viewerTimecode(0)).toBe('00:00');
    expect(viewerTimecode(65.7)).toBe('01:05');
    expect(viewerTimecode(3725)).toBe('62:05');
    expect(viewerTimecode(Number.NaN)).toBe('00:00');
  });
});

describe('sameClaimText', () => {
  it('ignores case and spacing, and never matches an empty claim', () => {
    expect(sameClaimText(' AI  should be  paused ', 'ai should be paused')).toBe(true);
    expect(sameClaimText('AI should be paused', 'AI should not be paused')).toBe(false);
    expect(sameClaimText(null, '')).toBe(false);
  });
});

describe('viewerDocumentTitle (GEO-3973)', () => {
  it('names the debate as its entity does: the claim, then the debaters by slot', () => {
    expect(
      viewerDocumentTitle({
        claim: { claim: ' Cities should ban cars ' },
        participants: [
          { participant_slot: 2, display_name: 'Ben' },
          { participant_slot: 1, display_name: 'Ana' },
        ],
      })
    ).toBe('Cities should ban cars | Ana vs. Ben');
  });

  it('says Anonymous for a debater with no name, and the claim alone with no debaters', () => {
    expect(
      viewerDocumentTitle({
        claim: { claim: 'X' },
        participants: [
          { participant_slot: 1, display_name: ' ' },
          { participant_slot: 2, display_name: null },
        ],
      })
    ).toBe('X | Anonymous vs. Anonymous');
    expect(viewerDocumentTitle({ claim: { claim: 'X' }, participants: [] })).toBe('X');
  });
});
