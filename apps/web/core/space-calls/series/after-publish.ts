'use client';

import { GeoChatRequestError, dashlessId } from '~/core/debates/api';
import { useGeoChatAuth } from '~/core/debates/hooks';
import { sameId } from '~/core/debates/rooms/room-presence';

import { type SpaceCallsResponse, refreshCallSeries } from '../api';
import { spaceCallsTabPath } from '../routes';
import { useForgetRemovedCallSeries } from './removed-series';
import { sameSchedule } from './same-schedule';
import { type ScheduleOutcome, readScheduleOutcome } from './schedule-outcome';

/** Auto publish ahead as geo-chat reads it: 1 to 10, or `0` for none. The graph may hold any integer. */
export function listedCount(count: number) {
  return Number.isInteger(count) && count >= 1 ? Math.min(count, 10) : 0;
}

/** Query params the Calls tab reads to show a just-published series before geo-chat lists it. */
const SERIES_PARAM = 'scheduled';
const OUTCOME_PARAM = 'outcome';
const SCHEDULE_PARAM = 'schedule';
const AHEAD_PARAM = 'ahead';

export type ScheduledParams = {
  seriesId: string;
  outcome: ScheduleOutcome;
  schedule: string | null;
  /** The published Auto publish ahead, `0` when unset. */
  autoPublishAhead?: number | null;
};

export function scheduledCallsTabHref(spaceId: string, params: ScheduledParams) {
  const search = new URLSearchParams({ [SERIES_PARAM]: dashlessId(params.seriesId), [OUTCOME_PARAM]: params.outcome });
  if (params.schedule) search.set(SCHEDULE_PARAM, params.schedule);
  if (typeof params.autoPublishAhead === 'number') search.set(AHEAD_PARAM, String(params.autoPublishAhead));
  return `${spaceCallsTabPath(spaceId)}?${search}`;
}

export function parseScheduledParams(params: Pick<URLSearchParams, 'get'>): ScheduledParams | null {
  const seriesId = params.get(SERIES_PARAM);
  const outcome = params.get(OUTCOME_PARAM);
  if (!seriesId) return null;
  if (outcome !== 'executed' && outcome !== 'pending' && outcome !== 'unknown') return null;
  const ahead = params.get(AHEAD_PARAM);
  return {
    seriesId,
    outcome,
    schedule: params.get(SCHEDULE_PARAM),
    autoPublishAhead: ahead !== null && /^\d+$/.test(ahead) ? Number(ahead) : null,
  };
}

/** geo-chat lists the series as published, so the optimistic note can go. */
export function seriesSynced(list: Pick<SpaceCallsResponse, 'series'> | undefined, params: ScheduledParams) {
  const series = list?.series?.find(row => sameId(row.series_id, params.seriesId));
  if (!series) return false;
  // An older geo-chat sends no count to compare.
  const ahead = params.autoPublishAhead == null ? null : listedCount(params.autoPublishAhead);
  if (ahead !== null && series.publish_ahead !== undefined && listedCount(series.publish_ahead ?? 0) !== ahead)
    return false;
  return params.schedule === null || sameSchedule(series.schedule, params.schedule);
}

/**
 * After a schedule publish (GEO-3420): refreshes geo-chat if executed and returns the Calls tab href.
 * Other failures are left to the sweep. A refusal (403, or 503 `call_series_disabled` with scheduled
 * calls off) means the list won't catch up, so no note.
 */
export function useAfterSeriesPublish(spaceId: string) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const forgetRemoved = useForgetRemovedCallSeries(spaceId);
  return async ({
    seriesId,
    proposalId,
    schedule,
    autoPublishAhead,
  }: {
    seriesId: string;
    proposalId: string;
    schedule: string;
    autoPublishAhead: number;
  }) => {
    const outcome = await readScheduleOutcome({ spaceId, proposalId });
    if (outcome === 'executed') {
      forgetRemoved(seriesId);
      const refused = await refreshCallSeries(
        spaceId,
        { series_id: dashlessId(seriesId), schedule, auto_publish_ahead: listedCount(autoPublishAhead) },
        getPrivyIdentityToken,
        accountKey
      ).then(
        () => false,
        error =>
          error instanceof GeoChatRequestError &&
          (error.status === 403 || (error.status === 503 && error.code === 'call_series_disabled'))
      );
      if (refused) return spaceCallsTabPath(spaceId);
    }
    return scheduledCallsTabHref(spaceId, { seriesId, outcome, schedule, autoPublishAhead });
  };
}
