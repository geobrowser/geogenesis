import { dashlessId } from '~/core/debates/api';

import type { SpaceCallsResponse } from '../api';
import type { PastCall } from '../recording/api';

const same = (a: string, b: string) => dashlessId(a) === dashlessId(b);

/** The series as the space's list has it; `undefined` when not listed (deleted, another space's, older geo-chat). */
export function listedSeries(list: Pick<SpaceCallsResponse, 'series'> | undefined, seriesId: string) {
  return list?.series?.find(series => same(series.series_id, seriesId));
}

/** The series' ended calls among the loaded pages, newest end first as geo-chat sends them. */
export function seriesPastCalls(calls: readonly PastCall[], seriesId: string): PastCall[] {
  return calls.filter(call => call.series && same(call.series.series_id, seriesId));
}
