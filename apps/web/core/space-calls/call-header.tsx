'use client';

import * as React from 'react';

import Link from 'next/link';

import type { DebateLobbyMember } from '~/core/debates/api';
import { publishes } from '~/core/debates/lobbies/lobby-roster';
import type { LobbyPageView } from '~/core/debates/lobbies/lobby-view';
import { NavUtils } from '~/core/utils/utils';

import { callRecordingOf } from './recording/api';
import { spaceCallSeriesPath, spaceCallsTabPath } from './routes';
import { callDateLabel, callLongDateLabel, callTimeLabel, pastCallClockLabel } from './series/format';

export const CALL_HEADER_COPY = {
  space: 'Space',
  calls: 'Calls',
  onStage: (count: number) => `${count} on stage`,
  recording: 'Recording',
} as const;

/** A live call's linked breadcrumb (GEO-3885): space, Calls, a recurring series, then the call's date. */
export function CallHeaderCrumbs({ lobby }: { lobby: Pick<LobbyPageView, 'call' | 'starts_at'> }) {
  const call = lobby.call;
  if (!call) return null;
  const series = call.series && !call.series.one_off ? call.series : null;
  const date = lobby.starts_at ? callDateLabel(lobby.starts_at) : null;
  const crumbs: { label: string; href: string | null }[] = [
    { label: call.space_name ?? CALL_HEADER_COPY.space, href: NavUtils.toSpace(call.space_id) },
    { label: CALL_HEADER_COPY.calls, href: spaceCallsTabPath(call.space_id) },
    ...(series ? [{ label: series.name, href: spaceCallSeriesPath(call.space_id, series.series_id) }] : []),
    ...(date ? [{ label: date, href: null }] : []),
  ];
  return (
    <nav
      aria-label="Breadcrumb"
      className="flex flex-wrap items-center gap-1.5 text-footnoteMedium text-grey-04"
      data-testid="call-header-crumbs"
    >
      {crumbs.map((crumb, index) => (
        <React.Fragment key={`${crumb.label}-${index}`}>
          {index > 0 ? <span aria-hidden>/</span> : null}
          {crumb.href ? (
            <Link href={crumb.href} className="hover:text-text">
              {crumb.label}
            </Link>
          ) : (
            <span aria-current="page">{crumb.label}</span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}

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
