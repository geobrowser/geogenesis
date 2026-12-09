'use client';

import { useInfiniteQuery } from '@tanstack/react-query';

import * as React from 'react';

import { dashlessId } from '~/core/debates/api';
import { debateQueryNetworkOptions } from '~/core/debates/hooks';

import { spaceCallKeys } from '../query-keys';
import { type PastCall, type PastCallsResponse, listPastCalls } from '../recording/api';

export const SPACE_PAST_CALLS_PAGE = 20;

/** A space's past calls, recorded or not, a page at a time (GEO-3420). */
export function useSpacePastCalls(spaceId: string, enabled = true) {
  return useInfiniteQuery({
    ...debateQueryNetworkOptions,
    queryKey: spaceCallKeys.past(spaceId),
    queryFn: ({ pageParam, signal }) =>
      listPastCalls({ limit: SPACE_PAST_CALLS_PAGE, spaceId, cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: page => page.next_cursor,
    enabled: enabled && Boolean(spaceId),
  });
}

/** The series' most recent ended call among those loaded (newest end first); `undefined` when none is. */
export function lastSeriesCall(calls: readonly PastCall[], seriesId: string): PastCall | undefined {
  return calls.find(call => call.series && dashlessId(call.series.series_id) === dashlessId(seriesId));
}

/** Page reads one look may attempt, failed ones included. */
export const PAST_PAGES_PER_LOOK = 3;

type PastPages = {
  data?: { pages: PastCallsResponse[] };
  hasNextPage: boolean;
  isError?: boolean;
  isFetchNextPageError?: boolean;
};

const loadedCalls = (state: PastPages) => state.data?.pages.flatMap(page => page.calls) ?? [];

/**
 * Reads older past-call pages while `wants` holds for the loaded calls, one at a time, at most
 * {@link PAST_PAGES_PER_LOOK} per look. A failed read ends the look; only a new look retries it.
 */
export function usePastCallsLook(query: PastPages & { fetchNextPage: () => Promise<PastPages> }) {
  const [looking, setLooking] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const running = React.useRef(false);

  const look = async (wants: (calls: PastCall[]) => boolean) => {
    if (running.current) return;
    running.current = true;
    setLooking(true);
    setFailed(false);
    let state: PastPages = query;
    try {
      for (let read = 0; read < PAST_PAGES_PER_LOOK; read++) {
        if (!state.hasNextPage || !wants(loadedCalls(state))) return;
        try {
          state = await query.fetchNextPage();
        } catch {
          setFailed(true);
          return;
        }
        if (state.isFetchNextPageError || state.isError) {
          setFailed(true);
          return;
        }
      }
    } finally {
      running.current = false;
      setLooking(false);
    }
  };

  return { look, looking, failed };
}
