'use client';

import * as React from 'react';

import type { DebateLobbyMember } from '~/core/debates/api';
import { publishes } from '~/core/debates/lobbies/lobby-roster';
import type { LobbyPageView } from '~/core/debates/lobbies/lobby-view';

import { callRecordingOf } from './recording/api';
import { callLongDateLabel, callTimeLabel, pastCallClockLabel } from './series/format';

export const CALL_HEADER_COPY = {
  onStage: (count: number) => `${count} on stage`,
  recording: 'Recording',
} as const;

/** "Wednesday, Oct 21 · 12:00 PM EST", in the viewer's zone; `null` without a start. */
export function callHeaderWhen(startsAt: string | null | undefined, timeZone?: string): string | null {
  if (!startsAt) return null;
  const date = callLongDateLabel(startsAt, timeZone);
  if (!date) return null;
  return [date, callTimeLabel(startsAt, null, timeZone)].filter(Boolean).join(' · ');
}

/** Who can speak: hosts, the acting host and speakers. */
export function onStageCount(members: Pick<DebateLobbyMember, 'role' | 'acting_host'>[]): number {
  return members.filter(publishes).length;
}

/** "● Recording · 14:32", ticking each second while the call records; nothing otherwise. */
export function CallRecordingClock({ lobby }: { lobby: Pick<LobbyPageView, 'call'> }) {
  const recording = callRecordingOf(lobby);
  const startedAt = recording?.status === 'recording' ? recording.started_at : null;
  const start = startedAt ? Date.parse(startedAt) : Number.NaN;
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (Number.isNaN(start)) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [start]);
  if (Number.isNaN(start)) return null;
  const clock = pastCallClockLabel(Math.max(1, (now - start) / 1000));
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full bg-red-02 px-2 py-0.5 text-footnoteMedium text-red-01"
      data-testid="call-recording-clock"
    >
      <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-red-01" />
      {CALL_HEADER_COPY.recording}
      {clock ? <span className="tabular-nums"> · {clock}</span> : null}
    </span>
  );
}
