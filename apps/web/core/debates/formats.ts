'use client';

import type { DebateOpenRounds } from './api';

export type DebateFormatId = 'dev-short' | 'standard' | 'extended-standard' | 'triple-standard';

export type DebateFormat = {
  id: DebateFormatId;
  label: string;
  turnDurationsMs: number[];
  developmentOnly?: boolean;
};

export const debateFormats: DebateFormat[] = [
  {
    id: 'dev-short',
    label: '7/7 4/4 3/3',
    turnDurationsMs: [7_000, 7_000, 4_000, 4_000, 3_000, 3_000],
    developmentOnly: true,
  },
  // GEO-3911 doubled every round in place, as GEO-2852 changed `standard` before it. A debate or
  // request keeps the turns it snapshotted, so read those (`turn_durations_ms`) wherever they exist
  // and this catalog only for a debate that has not been asked for yet.
  {
    id: 'standard',
    label: '2/2 1.5/1.5 1/1',
    turnDurationsMs: [120_000, 120_000, 90_000, 90_000, 60_000, 60_000],
  },
  {
    id: 'extended-standard',
    label: '1.5/1.5 1/1',
    turnDurationsMs: [90_000, 90_000, 60_000, 60_000],
  },
  {
    id: 'triple-standard',
    label: '1.5/1.5 1/1 1/1',
    turnDurationsMs: [90_000, 90_000, 60_000, 60_000, 60_000, 60_000],
  },
];

export const defaultDebateFormatId: DebateFormatId = process.env.NODE_ENV === 'production' ? 'standard' : 'dev-short';

export function debateFormatById(id: string | null | undefined): DebateFormat | null {
  return debateFormats.find(format => format.id === id) ?? null;
}

/** One side of a round in a format label: minutes from a minute up ("2", "1.5"), seconds below ("45"). */
function formatLabelTurn(durationMs: number) {
  const seconds = Math.max(0, Math.round(durationMs / 1_000));
  return seconds >= 60 ? String(Math.round((seconds / 60) * 100) / 100) : String(seconds);
}

/**
 * A format's label from its turns, round by round: "2/2 1.5/1.5 1/1". Every catalog label is this
 * of its own turns, which is what lets a request or debate stored under older turns ("1/1 45/45
 * 30/30") be labelled by what it will actually run rather than by what the catalog says today.
 */
export function debateFormatLabelFromTurns(turnDurationsMs: readonly number[]) {
  const rounds: string[] = [];
  for (let index = 0; index < turnDurationsMs.length; index += 2) {
    const first = formatLabelTurn(turnDurationsMs[index] ?? 0);
    const second = turnDurationsMs[index + 1];
    rounds.push(second === undefined ? first : `${first}/${formatLabelTurn(second)}`);
  }
  return rounds.join(' ');
}

/**
 * Open rounds (GEO-3166), against geo-chat `docs/open-rounds-contract.md`. It is not in
 * `debateFormats` because a client cannot ask for it: the server assigns it through its rollout
 * setting when a debate is created. These are its fixed opening turns and the rebuttal length the
 * server uses when no debate payload says otherwise.
 */
export const OPEN_ROUNDS_FORMAT_ID = 'open_rounds';
/** GEO-3911's doubled timing: a debate asked for from now on opens at 2m, rebuts at 1m 30s. */
export const openRoundsOpeningTurnDurationsMs = [120_000, 120_000] as const;
export const openRoundsDefaultRebuttalTurnMs = 90_000;
/**
 * The timing before GEO-3911, for a request too old to have snapshotted its turns (geo-chat 0144).
 * Its debate starts on these, so the card must not describe it with today's.
 */
export const originalOpenRoundsOpeningTurnDurationsMs = [60_000, 60_000] as const;
export const originalOpenRoundsDefaultRebuttalTurnMs = 45_000;

/** The request/ready card reads the same stored allowance as playback. */
export type OpenRoundsFormat = Pick<
  DebateOpenRounds,
  'max_rebuttal_rounds' | 'rebuttal_turn_ms' | 'required_rebuttal_rounds'
> & {
  turn_durations_ms?: readonly number[] | null;
};

/** Round 3 and every Extend after it in a numbered debate (GEO-3521), doubled by GEO-3911. */
export const openRoundsExtraTurnMs = 60_000;

/**
 * Whether stored Open rounds turns are GEO-3521's numbered rounds (Round 1, 2, 3 …, each shorter
 * than the last until the extra length) rather than the older opening-then-equal-rebuttals shape.
 *
 * Read from the shape, not from a length: numbered means a third pair shorter than the second.
 * That holds for 60/45/30 and for GEO-3911's 120/90/60 alike, and a legacy 60/45/45 never matches,
 * so no timing generation needs to be known here. geo-chat's `numbered_open_rounds` applies the
 * same rule; both are checked against `open-rounds-detection.vectors.json`. Read the stored turns,
 * never shortened media segments or the current rollout setting.
 */
export function hasNumberedOpenRoundsTurns(turns: readonly number[]) {
  const second = turns[2];
  const third = turns[4];
  return turns.length >= 6 && second !== undefined && third !== undefined && third < second;
}

/**
 * How long each turn of an Extend round runs, from the debate's or request's own stored turns:
 * the third pair when numbered, else the rebuttal pair, else (only the opening is stored) three
 * quarters of the opening, which is each generation's rebuttal. geo-chat's `extra_round_turn_ms`
 * mirrors it against the same vectors.
 */
export function openRoundsExtensionTurnMs(turns: readonly number[]) {
  if (hasNumberedOpenRoundsTurns(turns)) return turns[4]!;
  if (turns.length >= 4) return turns[2]!;
  const opening = turns[0];
  return opening === undefined ? openRoundsDefaultRebuttalTurnMs : Math.floor((opening * 3) / 4);
}

/** The rebuttal rounds that run before the first decision window. `0` from a geo-chat that does not send it. */
export function openRoundsRequiredRebuttalRounds(openRounds: Pick<DebateOpenRounds, 'required_rebuttal_rounds'>) {
  return Math.max(0, openRounds.required_rebuttal_rounds ?? 0);
}

/**
 * Required turns only. A request too old to have a snapshot started on the original timing, with
 * all its 45-second rounds, so it is described with that rather than with today's catalog.
 */
export function openRoundsInitialTurnDurationsMs(format: OpenRoundsFormat): readonly number[] {
  const required = openRoundsRequiredRebuttalRounds(format);
  return (
    format.turn_durations_ms?.slice(0, (required + 1) * 2) ?? [
      ...originalOpenRoundsOpeningTurnDurationsMs,
      ...Array.from({ length: required * 2 }, () => originalOpenRoundsDefaultRebuttalTurnMs),
    ]
  );
}

/** One allowance feeds both the detailed request card and its compact speaking-time summary. */
export function openRoundsMaxSpeakingTimeMs(format: OpenRoundsFormat) {
  const initial = openRoundsInitialTurnDurationsMs(format);
  const optionalRounds = Math.max(0, format.max_rebuttal_rounds - openRoundsRequiredRebuttalRounds(format));
  return initial.reduce((total, ms) => total + ms, 0) + optionalRounds * format.rebuttal_turn_ms * 2;
}

export function isOpenRoundsFormatId(id: string | null | undefined) {
  return id === OPEN_ROUNDS_FORMAT_ID;
}

export function isDebateFormatId(id: string | null | undefined): id is DebateFormatId {
  return debateFormatById(id) !== null;
}

export type DebateTurnRole = 'opening' | 'response' | 'rebuttal' | 'closing';

/**
 * What a turn *is*, from its position in the format (GEO-2852).
 *
 * Derived from the turn count rather than the format id, because everything downstream of a
 * started debate reads `turn_durations_ms` off the debate row and never sees the id again — a
 * debate recorded under the old four-turn `standard` still has to label its turns correctly.
 *
 * Two rounds keep their existing reading: open, then rebut. A third round makes the middle one the
 * rebuttal and hands the last one to closing arguments, which is the round GEO-2852 added.
 */
export function debateTurnRole(turnIndex: number, turnCount: number): DebateTurnRole {
  const roundCount = Math.ceil(turnCount / 2);
  const roundIndex = Math.floor(turnIndex / 2);
  if (roundIndex <= 0) return 'opening';
  if (roundIndex >= roundCount - 1) return roundCount >= 3 ? 'closing' : 'rebuttal';
  if (roundIndex === roundCount - 2) return 'rebuttal';
  return 'response';
}

export function debateRoundSummaries(format: DebateFormat) {
  const rounds: string[] = [];
  for (let index = 0; index < format.turnDurationsMs.length; index += 2) {
    const first = formatTurnDuration(format.turnDurationsMs[index] ?? 0);
    const second = formatTurnDuration(format.turnDurationsMs[index + 1] ?? 0);
    rounds.push(`${first} / ${second}`);
  }
  return rounds;
}

export function debateTimingSummary(format: DebateFormat) {
  return debateRoundSummaries(format).join(' · ');
}

/** One turn's length: "2m", "1m 30s", "45s". */
export function formatTurnDuration(durationMs: number) {
  const seconds = Math.max(0, Math.round(durationMs / 1_000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
}

/** A countdown as a clock: "2:00", "1:30", "0:45". Turns run past a minute since GEO-3911. */
export function formatCountdownClock(remainingSeconds: number) {
  const seconds = Math.max(0, Math.floor(remainingSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
