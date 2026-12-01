'use client';

import * as React from 'react';

import { atom, useAtomValue, useSetAtom } from 'jotai';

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

/** Scheduled again: it is listed as geo-chat has it. */
export function useForgetRemovedCallSeries() {
  const set = useSetAtom(removedCallSeriesAtom);
  return React.useCallback(
    (seriesId: string) =>
      set(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== dashlessId(seriesId)))),
    [set]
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
