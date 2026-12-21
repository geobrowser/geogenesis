import { describe, expect, it } from 'vitest';

import formatContract from './debate-formats.contract.json';
import {
  debateFormatById,
  debateFormatLabelFromTurns,
  debateFormats,
  debateTimingSummary,
  debateTurnRole,
  defaultDebateFormatId,
  formatCountdownClock,
  formatTurnDuration,
  hasNumberedOpenRoundsTurns,
  openRoundsExtensionTurnMs,
  openRoundsInitialTurnDurationsMs,
  openRoundsMaxSpeakingTimeMs,
  openRoundsOpeningTurnDurationsMs,
} from './formats';
import openRoundsVectors from './open-rounds-detection.vectors.json';

describe('debate formats', () => {
  /**
   * geo-chat keeps its own copy of this catalog (`DebateFormat` in `crates/debates`) and is the
   * one that writes `turn_durations_ms` onto the debate row; this copy only previews turns in the
   * request dialog. `debate-formats.contract.json` is the shape both sides agree on (GEO-2956):
   * this test holds `formats.ts` to it, geo-chat's tests hold its constructors to its own copy,
   * and geo-chat's CI diffs that copy against this file on `master`. A change here therefore
   * fails geo-chat's CI until geo-chat ships the same change.
   */
  it('matches the catalog contract shared with geo-chat', () => {
    expect(
      debateFormats.map(format => ({ id: format.id, label: format.label, turn_durations_ms: format.turnDurationsMs }))
    ).toEqual(formatContract);
  });

  it('formats round summaries', () => {
    const format = debateFormatById('triple-standard');

    expect(format).not.toBeNull();
    expect(debateTimingSummary(format!)).toBe('1m 30s / 1m 30s · 1m / 1m · 1m / 1m');
  });

  it('runs standard at 2m, 1m 30s and 1m a side (GEO-3911)', () => {
    expect(debateFormatById('standard')).toMatchObject({
      label: '2/2 1.5/1.5 1/1',
      turnDurationsMs: [120_000, 120_000, 90_000, 90_000, 60_000, 60_000],
    });
    expect(debateFormatById('dev-short')?.turnDurationsMs).toEqual([7_000, 7_000, 4_000, 4_000, 3_000, 3_000]);
  });

  it('labels every catalog format from its own turns', () => {
    for (const format of debateFormats) {
      expect(debateFormatLabelFromTurns(format.turnDurationsMs)).toBe(format.label);
    }
  });

  it('labels turns stored before GEO-3911 the way they were labelled then', () => {
    expect(debateFormatLabelFromTurns([60_000, 60_000, 45_000, 45_000, 30_000, 30_000])).toBe('1/1 45/45 30/30');
    expect(debateFormatLabelFromTurns([45_000, 45_000, 30_000, 30_000])).toBe('45/45 30/30');
  });

  it('writes a turn as minutes and seconds', () => {
    expect([120_000, 90_000, 60_000, 45_000, 30_000].map(formatTurnDuration)).toEqual([
      '2m',
      '1m 30s',
      '1m',
      '45s',
      '30s',
    ]);
  });

  it('writes a countdown as a clock', () => {
    expect([120, 100, 90, 60, 45, 9, 0, -1].map(formatCountdownClock)).toEqual([
      '2:00',
      '1:40',
      '1:30',
      '1:00',
      '0:45',
      '0:09',
      '0:00',
      '0:00',
    ]);
  });

  it('defaults to a configured format id', () => {
    expect(debateFormatById(defaultDebateFormatId)).not.toBeNull();
  });

  it('reads a third round as the closing argument', () => {
    expect([0, 1, 2, 3, 4, 5].map(index => debateTurnRole(index, 6))).toEqual([
      'opening',
      'opening',
      'rebuttal',
      'rebuttal',
      'closing',
      'closing',
    ]);
  });

  it('keeps the two-round reading for debates recorded before the closing round', () => {
    // Old debates replay from their own `turn_durations_ms`, so a four-turn debate must still
    // label its last round a rebuttal rather than inventing a closing argument it never had.
    expect([0, 1, 2, 3].map(index => debateTurnRole(index, 4))).toEqual(['opening', 'opening', 'rebuttal', 'rebuttal']);
  });

  it('puts the rebuttal second-to-last when a format has more rounds', () => {
    expect([0, 2, 4, 6].map(index => debateTurnRole(index, 8))).toEqual(['opening', 'response', 'rebuttal', 'closing']);
  });
});

describe('Open rounds allowance previews', () => {
  const turns = [60_000, 60_000, 45_000, 45_000, 30_000, 30_000];
  it('uses the same stored required turns for cards and total speaking time', () => {
    const format = {
      max_rebuttal_rounds: 10,
      required_rebuttal_rounds: 2,
      rebuttal_turn_ms: 30_000,
      turn_durations_ms: turns,
    };
    expect(openRoundsInitialTurnDurationsMs(format)).toEqual(turns);
    expect(openRoundsMaxSpeakingTimeMs(format)).toBe(750_000);
    expect(hasNumberedOpenRoundsTurns(turns)).toBe(true);
    // A ready prompt can arrive after an extension. Do not count appended turns twice.
    expect(openRoundsMaxSpeakingTimeMs({ ...format, turn_durations_ms: [...turns, 30_000, 30_000] })).toBe(750_000);
  });
  it('counts required rounds inside the cap and hides all optional time at the required-only cap', () => {
    expect(
      openRoundsMaxSpeakingTimeMs({
        max_rebuttal_rounds: 2,
        required_rebuttal_rounds: 2,
        rebuttal_turn_ms: 30_000,
        turn_durations_ms: turns,
      })
    ).toBe(270_000);
  });
  it('preserves all 45-second rounds for legacy/custom required counts without a snapshot', () => {
    const format = { max_rebuttal_rounds: 10, required_rebuttal_rounds: 2, rebuttal_turn_ms: 45_000 };
    expect(openRoundsInitialTurnDurationsMs(format)).toEqual([60_000, 60_000, 45_000, 45_000, 45_000, 45_000]);
    expect(openRoundsMaxSpeakingTimeMs(format)).toBe(1_020_000);
  });
  it('opens a new debate at the doubled timing (GEO-3911)', () => {
    expect(openRoundsOpeningTurnDurationsMs).toEqual([120_000, 120_000]);
    const doubled = [120_000, 120_000, 90_000, 90_000, 60_000, 60_000];
    expect(
      openRoundsMaxSpeakingTimeMs({
        max_rebuttal_rounds: 10,
        required_rebuttal_rounds: 2,
        rebuttal_turn_ms: openRoundsExtensionTurnMs(doubled),
        turn_durations_ms: doubled,
      })
    ).toBe(1_500_000);
  });
});

/**
 * geo-chat's `numbered_open_rounds` and `extra_round_turn_ms` read the same file, so the two
 * copies of the rule cannot drift: a shape only one side classifies differently fails here or there.
 */
describe('Open rounds detection vectors', () => {
  it.each(openRoundsVectors.vectors)('$name', vector => {
    expect(hasNumberedOpenRoundsTurns(vector.turn_durations_ms)).toBe(vector.numbered);
    expect(openRoundsExtensionTurnMs(vector.turn_durations_ms)).toBe(vector.extension_turn_ms);
  });

  it('covers every timing generation, numbered and not', () => {
    const shapes = openRoundsVectors.vectors.map(vector => `${vector.turn_durations_ms[0]}:${vector.numbered}`);
    expect(new Set(shapes)).toEqual(new Set(['60000:false', '60000:true', '120000:false', '120000:true']));
  });
});
