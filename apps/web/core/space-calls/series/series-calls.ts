import { dashlessId } from '~/core/debates/api';

import type { SpaceCallsResponse } from '../api';
import type { PastCall } from '../recording/api';

/** Pages one "Show more" reads while it finds none of the series' calls, before it waits for another. */
export const SERIES_PAST_PAGES_PER_LOOK = 3;

const same = (a: string, b: string) => dashlessId(a) === dashlessId(b);

/** The series as the space's list has it; `undefined` when not listed (deleted, another space's, older geo-chat). */
export function listedSeries(list: Pick<SpaceCallsResponse, 'series'> | undefined, seriesId: string) {
  return list?.series?.find(series => same(series.series_id, seriesId));
}

/** The series' ended calls among the loaded pages, newest end first as geo-chat sends them. */
export function seriesPastCalls(calls: readonly PastCall[], seriesId: string): PastCall[] {
  return calls.filter(call => call.series && same(call.series.series_id, seriesId));
}

/** A "Show more" in progress: the pages and matches there were when it was pressed. */
export type PastLook = { pagesAtStart: number; matchesAtStart: number };

/**
 * What a look does next: read another page while it has found nothing new and has read fewer than
 * {@link SERIES_PAST_PAGES_PER_LOOK}, else stop. A series with few or no past calls never pages
 * through a space's whole history at once.
 */
export function nextLookStep(
  look: PastLook,
  { pages, matches, hasMore }: { pages: number; matches: number; hasMore: boolean }
): 'read' | 'stop' {
  if (!hasMore || matches > look.matchesAtStart) return 'stop';
  return pages - look.pagesAtStart < SERIES_PAST_PAGES_PER_LOOK ? 'read' : 'stop';
}
