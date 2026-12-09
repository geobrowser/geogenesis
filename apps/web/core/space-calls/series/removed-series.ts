'use client';

import * as React from 'react';

import { atom, useAtom, useSetAtom } from 'jotai';

import { dashlessId } from '~/core/debates/api';

import type { SpaceCallsResponse } from '../api';
import { sameSchedule } from './same-schedule';

/** As long as geo-chat expects the removal: past this, a series it still lists is shown again. */
export const REMOVED_SERIES_MS = 60 * 60_000;

/** The series' schedules when it was deleted, on the graph and as listed, and when hiding it stops. */
export type RemovedCallSeriesMark = { until: number; schedules: readonly string[] };

/** Series deleted here, by {@link removedSeriesKey}: an entity can be a series in several spaces. */
export type RemovedCallSeries = Readonly<Record<string, RemovedCallSeriesMark>>;

const removedCallSeriesAtom = atom<RemovedCallSeries>({});

export function removedSeriesKey(spaceId: string, seriesId: string) {
  return `${dashlessId(spaceId)}:${dashlessId(seriesId)}`;
}

/** The marks still in force at `now`; the same object when none has lapsed. */
export function withoutLapsedMarks(removed: RemovedCallSeries, now: number): RemovedCallSeries {
  const kept = Object.entries(removed).filter(([, mark]) => mark.until > now);
  return kept.length === Object.keys(removed).length ? removed : Object.fromEntries(kept);
}

export function useRemovedCallSeries() {
  const [removed, set] = useAtom(removedCallSeriesAtom);
  const nextLapse = Object.values(removed).reduce<number | null>(
    (soonest, mark) => (soonest === null || mark.until < soonest ? mark.until : soonest),
    null
  );
  // Lists are read against the clock, and nothing else re-renders them when a mark lapses.
  React.useEffect(() => {
    if (nextLapse === null) return;
    const timer = setTimeout(
      () => set(current => withoutLapsedMarks(current, Date.now())),
      Math.max(0, nextLapse - Date.now()) + 1
    );
    return () => clearTimeout(timer);
  }, [nextLapse, set]);
  return removed;
}

/** Hides a series whose deletion executed, until geo-chat reads it off the graph. */
export function useHideRemovedCallSeries(spaceId: string) {
  const set = useSetAtom(removedCallSeriesAtom);
  return React.useCallback(
    (seriesId: string, schedules: readonly string[]) =>
      set(current => ({
        ...current,
        [removedSeriesKey(spaceId, seriesId)]: { until: Date.now() + REMOVED_SERIES_MS, schedules },
      })),
    [set, spaceId]
  );
}

function without<T>(entries: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> {
  return Object.fromEntries(Object.entries(entries).filter(([id]) => id !== key));
}

/** Lists the series again, as geo-chat has it. */
export function useShowRemovedCallSeries(spaceId: string) {
  const set = useSetAtom(removedCallSeriesAtom);
  return React.useCallback(
    (seriesId: string) => set(current => without(current, removedSeriesKey(spaceId, seriesId))),
    [set, spaceId]
  );
}

/** Schedules whose deletion executed here: the graph's index may still have them. */
const deletedSchedulesAtom = atom<Readonly<Record<string, { schedule: string; until: number }>>>({});

export function useDeletedCallSchedules(spaceId: string) {
  const [deleted, set] = useAtom(deletedSchedulesAtom);
  const isDeleted = (seriesId: string, schedule: string) => {
    const entry = deleted[removedSeriesKey(spaceId, seriesId)];
    return entry !== undefined && sameSchedule(entry.schedule, schedule) && entry.until > Date.now();
  };
  const record = (seriesId: string, schedule: string) =>
    set(current => ({
      ...current,
      [removedSeriesKey(spaceId, seriesId)]: { schedule, until: Date.now() + REMOVED_SERIES_MS },
    }));
  return { isDeleted, record };
}

/** Scheduled again: it is listed, and can be deleted again. */
export function useForgetRemovedCallSeries(spaceId: string) {
  const show = useShowRemovedCallSeries(spaceId);
  const setDeleted = useSetAtom(deletedSchedulesAtom);
  return React.useCallback(
    (seriesId: string) => {
      show(seriesId);
      setDeleted(current => without(current, removedSeriesKey(spaceId, seriesId)));
    },
    [show, setDeleted, spaceId]
  );
}

/** Hidden here. A listed schedule it did not have when deleted means someone scheduled it again. */
export function isSeriesRemoved(
  removed: RemovedCallSeries,
  list: Pick<SpaceCallsResponse, 'series'> | undefined,
  { spaceId, seriesId, now }: { spaceId: string; seriesId: string; now: number }
) {
  const mark = removed[removedSeriesKey(spaceId, seriesId)];
  if (mark === undefined || mark.until <= now) return false;
  const listed = list?.series?.find(series => dashlessId(series.series_id) === dashlessId(seriesId))?.schedule;
  if (listed === undefined || mark.schedules.length === 0) return true;
  return mark.schedules.some(schedule => sameSchedule(schedule, listed));
}

/** The list without a removed series and its scheduled calls. A live call goes on. */
export function withoutRemovedSeries(
  list: SpaceCallsResponse,
  removed: RemovedCallSeries,
  spaceId: string,
  now: number
): SpaceCallsResponse {
  if (Object.keys(removed).length === 0) return list;
  const hidden = (seriesId: string) => isSeriesRemoved(removed, list, { spaceId, seriesId, now });
  return {
    ...list,
    calls: list.calls.filter(call => call.status !== 'scheduled' || !call.series || !hidden(call.series.series_id)),
    series: list.series?.filter(series => !hidden(series.series_id)),
  };
}
