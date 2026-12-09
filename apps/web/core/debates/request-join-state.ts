import { type OpenRoundsFormat, debateFormatLabelFromTurns, openRoundsMaxSpeakingTimeMs } from './formats';

export type DebateJoinState = {
  micOn: boolean;
  cameraOn: boolean;
};

type DebateJoinStateCopy = {
  summary: string;
  announcement: string;
};

export function describeJoinState({ micOn, cameraOn }: DebateJoinState): DebateJoinStateCopy {
  if (micOn && cameraOn) {
    return { summary: 'Joining with mic and camera on', announcement: 'You will join with mic and camera on.' };
  }
  if (micOn) {
    return {
      summary: 'Joining with mic on, camera off',
      announcement: 'You will join with your mic on and camera off.',
    };
  }
  if (cameraOn) {
    return { summary: 'Joining muted', announcement: 'You will join muted, with your camera on.' };
  }
  return { summary: 'Joining listening only', announcement: 'You will join listening only.' };
}

export type DebateMediaPermission = 'granted' | 'denied' | 'prompt' | 'unsupported';

export function mayAutoStartPreview(permission: DebateMediaPermission): boolean {
  return permission === 'granted';
}

export function isMediaBlocked(permission: DebateMediaPermission): boolean {
  return permission === 'denied';
}

/**
 * The format, in one line, with the total speaking time it comes to. A fixed format is labelled
 * from the same turns it is totalled from, so a request stored under older turns (GEO-3911) never
 * reads "2/2 1.5/1.5 1/1 · 4 min 30s total". Without a `label` none is made up.
 */
export function describeFormatLine({
  label,
  turnDurationsMs,
  isOpenRounds = false,
  openRounds,
}: {
  label: string | null;
  turnDurationsMs: readonly number[];
  isOpenRounds?: boolean;
  openRounds?: OpenRoundsFormat | null;
}): string {
  const openingMs = turnDurationsMs.reduce((total, ms) => total + ms, 0);
  const lineLabel =
    label && !isOpenRounds && turnDurationsMs.length > 0 ? debateFormatLabelFromTurns(turnDurationsMs) : label;
  const withLabel = (time: string) => (lineLabel ? `${lineLabel} · ${time}` : time);

  if (!isOpenRounds) return withLabel(`${formatTotalSpeakingTime(openingMs)} total`);

  if (openRounds) {
    return withLabel(`up to ${formatTotalSpeakingTime(openRoundsMaxSpeakingTimeMs(openRounds))} total`);
  }

  return withLabel(`at least ${formatTotalSpeakingTime(openingMs)}`);
}

/** Whole minutes where it divides, otherwise minutes and seconds — never a bare second count. */
export function formatTotalSpeakingTime(totalMs: number): string {
  const totalSeconds = Math.round(totalMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds}s`;
}

/** A join choice carried between screens; `cameraOn` is unset where no camera was offered. */
export type DebateJoinChoice = {
  micOn: boolean;
  cameraOn?: boolean;
};

/**
 * How a screen starts, per device: the person's choice (a card, the picker or the room they came
 * from), then what the lobby they stepped out of carried, then the screen's own default.
 */
export function resolveJoinChoice(
  chosen: DebateJoinChoice | null,
  lobby: DebateJoinChoice | null,
  fallback: DebateJoinState
): DebateJoinState {
  return {
    micOn: chosen?.micOn ?? lobby?.micOn ?? fallback.micOn,
    cameraOn: chosen?.cameraOn ?? lobby?.cameraOn ?? fallback.cameraOn,
  };
}

/**
 * What `ensurePreview` should be asked for to hold a given join state.
 *
 * Never less than what is already open: a kind that is live is always named, so the request cannot
 * close it. The ready room mutes rather than closes — unmuting has to be instant, and closing the
 * device would put the browser's permission prompt in the middle of a call.
 *
 * Never more than the state wants, either, which is what keeps a card's choice intact on arrival.
 * Asking for both kinds unconditionally there opened a camera the person had chosen to leave off,
 * prompted them for it, and — if they said no — left the preview in an error state where the ready
 * room hides its own toggles, so there was no way back.
 */
export function kindsForJoinState(
  next: { audioMuted: boolean; videoEnabled: boolean },
  liveKinds: readonly string[]
): { audio: boolean; video: boolean } {
  const kinds = new Set(liveKinds);
  return {
    audio: !next.audioMuted || kinds.has('audio'),
    video: next.videoEnabled || kinds.has('video'),
  };
}

export function joinStateNeedsOpening(
  next: { audioMuted: boolean; videoEnabled: boolean },
  liveKinds: readonly string[]
): boolean {
  const kinds = new Set(liveKinds);
  return (!next.audioMuted && !kinds.has('audio')) || (next.videoEnabled && !kinds.has('video'));
}
