'use client';

import { useInfiniteQuery } from '@tanstack/react-query';

import { dashlessId } from '~/core/debates/api';
import { debateQueryNetworkOptions } from '~/core/debates/hooks';

import { spaceCallKeys } from '../query-keys';
import { type PastCall, listPastCalls } from '../recording/api';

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
