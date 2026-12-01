'use client';

import * as React from 'react';

import { atom, useAtom, useAtomValue, useSetAtom } from 'jotai';

import { dashlessId } from '~/core/debates/api';

import type { SpaceCallsResponse } from '../api';

/** As long as geo-chat expects the removal: past this, a series it still lists is shown again. */
export const REMOVED_SERIES_MS = 60 * 60_000;

/** Series deleted here, by dashless id, to when hiding them stops. */
export type RemovedCallSeries = Readonly<Record<string, number>>;

const removedCallSeriesAtom = atom<RemovedCallSeries>({});

export function useRemovedCallSeries() {
  return useAtomValue(removedCallSeriesAtom);
}

/** Hides a series whose deletion executed, until geo-chat reads it off the graph. */
export function useHideRemovedCallSeries() {
  const set = useSetAtom(removedCallSeriesAtom);
  return React.useCallback(
    (seriesId: string) => set(current => ({ ...current, [dashlessId(seriesId)]: Date.now() + REMOVED_SERIES_MS })),
    [set]
  );
}

function without<T>(entries: Readonly<Record<string, T>>, seriesId: string): Readonly<Record<string, T>> {
  return Object.fromEntries(Object.entries(entries).filter(([id]) => id !== dashlessId(seriesId)));
}

/** Lists the series again, as geo-chat has it. */
export function useShowRemovedCallSeries() {
  const set = useSetAtom(removedCallSeriesAtom);
  return React.useCallback((seriesId: string) => set(current => without(current, seriesId)), [set]);
}

/** Schedules whose deletion executed here, by dashless series id: the graph's index may still have them. */
const deletedSchedulesAtom = atom<Readonly<Record<string, { schedule: string; until: number }>>>({});

export function useDeletedCallSchedules() {
  const [deleted, set] = useAtom(deletedSchedulesAtom);
  const isDeleted = (seriesId: string, schedule: string) => {
    const entry = deleted[dashlessId(seriesId)];
    return entry !== undefined && entry.schedule === schedule && entry.until > Date.now();
  };
  const record = (seriesId: string, schedule: string) =>
    set(current => ({ ...current, [dashlessId(seriesId)]: { schedule, until: Date.now() + REMOVED_SERIES_MS } }));
  return { isDeleted, record };
}

/** Scheduled again: it is listed, and can be deleted again. */
export function useForgetRemovedCallSeries() {
  const show = useShowRemovedCallSeries();
  const setDeleted = useSetAtom(deletedSchedulesAtom);
  return React.useCallback(
    (seriesId: string) => {
      show(seriesId);
      setDeleted(current => without(current, seriesId));
    },
    [show, setDeleted]
  );
}

export function isSeriesRemoved(removed: RemovedCallSeries, seriesId: string, now: number) {
  const until = removed[dashlessId(seriesId)];
  return until !== undefined && until > now;
}

/** The list without a removed series and its scheduled calls. A live call goes on. */
export function withoutRemovedSeries(
  list: SpaceCallsResponse,
  removed: RemovedCallSeries,
  now: number
): SpaceCallsResponse {
  if (Object.keys(removed).length === 0) return list;
  return {
    ...list,
    calls: list.calls.filter(
      call => call.status !== 'scheduled' || !call.series || !isSeriesRemoved(removed, call.series.series_id, now)
    ),
    series: list.series?.filter(series => !isSeriesRemoved(removed, series.series_id, now)),
  };
}
