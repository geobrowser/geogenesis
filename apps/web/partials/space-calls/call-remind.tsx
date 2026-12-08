'use client';

import * as React from 'react';

import { lobbyErrorMessage } from '~/core/debates/lobbies/lobby-format';
import { HubPillButton } from '~/core/debates/matchmaking/hub-pill-button';
import { useCallRemindPress } from '~/core/space-calls/series/call-remind-press';

import { Text } from '~/design-system/text';

import { CALL_REMIND_COPY, CallRemindControl, RemindLabel } from './call-remind-control';

export const CALL_REMIND_FAILED = 'Could not save your reminder. Try again.';

/** Remind me for one scheduled call, signed in or out, with its failure beneath (GEO-3420). */
export function CallRemind({
  spaceId,
  callId,
  seriesId,
  call,
  series,
  analyticsLabel,
}: {
  spaceId: string;
  callId: string;
  seriesId: string | null;
  call: boolean;
  series: boolean;
  analyticsLabel?: string;
}) {
  const press = useCallRemindPress({ spaceId, callId, seriesId, call, series });
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <CallRemindControl
        reminded={press.reminded}
        hasSeries={seriesId !== null}
        pending={press.pending}
        onToggle={press.toggle}
        analyticsLabel={analyticsLabel}
      />
      {press.error ? (
        <Text as="p" variant="footnote" color="red-01" className="text-right">
          {lobbyErrorMessage(press.error, CALL_REMIND_FAILED, 'call')}
        </Text>
      ) : null}
    </div>
  );
}

/**
 * Remind me for every call of a series, from its next call: the series page's header. `weekly`
 * says "every week" for a series that meets weekly.
 */
export function SeriesRemind({
  spaceId,
  callId,
  seriesId,
  call,
  series,
  weekly,
}: {
  spaceId: string;
  callId: string;
  seriesId: string;
  call: boolean;
  series: boolean;
  weekly: boolean;
}) {
  const press = useCallRemindPress({ spaceId, callId, seriesId, call, series });
  const on = press.reminded.series;
  const label = on
    ? weekly
      ? CALL_REMIND_COPY.remindingWeekly
      : CALL_REMIND_COPY.remindingSeries
    : weekly
      ? CALL_REMIND_COPY.remindWeekly
      : CALL_REMIND_COPY.remindSeries;
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <HubPillButton
        variant={on ? 'secondary' : 'primary'}
        analyticsLabel={`Series page remind series ${on ? 'off' : 'on'}`}
        aria-pressed={on}
        pending={press.pending}
        onClick={() => press.toggle('series', !on)}
      >
        <RemindLabel>{label}</RemindLabel>
      </HubPillButton>
      {press.error ? (
        <Text as="p" variant="footnote" color="red-01" className="text-right">
          {lobbyErrorMessage(press.error, CALL_REMIND_FAILED, 'call')}
        </Text>
      ) : null}
    </div>
  );
}
