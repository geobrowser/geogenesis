import { describe, expect, it } from 'vitest';

import type { SpaceCallsResponse } from '../api';
import { REMOVED_SERIES_MS, isSeriesRemoved, withoutRemovedSeries } from './removed-series';

const row = (call_id: string, status: 'live' | 'scheduled', series_id: string | null) => ({
  call_id,
  status,
  name: 'Call',
  starts_at: '2026-12-02T15:00:00Z',
  series: series_id ? { series_id, name: 'Weekly' } : null,
  started_by: null,
  hosts: [],
  headcount: 0,
  avatars: [],
  as_of: null,
});

const A = '7a11c2e4-9b3d-4f0a-8e5c-6d7f8a9b0c1d';
const a = A.replaceAll('-', '');
const list: SpaceCallsResponse = {
  space_id: 's',
  supported: true,
  viewer_can_start: true,
  calls: [
    row('live', 'live', a),
    row('next', 'scheduled', A),
    row('other', 'scheduled', 'b'),
    row('spot', 'live', null),
  ],
  series: [
    { series_id: a, name: 'Weekly', description: null, schedule: '', one_off: false },
    { series_id: 'b', name: 'Other', description: null, schedule: '', one_off: false },
  ],
};

describe('withoutRemovedSeries', () => {
  it('drops the series and its scheduled calls however the id is spelled, and keeps its live call', () => {
    const left = withoutRemovedSeries(list, { [a]: 100 }, 50);
    expect(left.calls.map(call => call.call_id)).toEqual(['live', 'other', 'spot']);
    expect(left.series?.map(series => series.series_id)).toEqual(['b']);
  });

  it('shows a series geo-chat still lists once the removal has lapsed', () => {
    expect(withoutRemovedSeries(list, { [a]: 100 }, 100)).toEqual(list);
    expect(REMOVED_SERIES_MS).toBe(3_600_000);
    expect(isSeriesRemoved({ [a]: 100 }, A, 99)).toBe(true);
  });

  it('leaves the list itself alone with nothing removed, and an older one without series', () => {
    expect(withoutRemovedSeries(list, {}, 0)).toBe(list);
    expect(withoutRemovedSeries({ ...list, series: undefined }, { [a]: 100 }, 0).series).toBeUndefined();
  });
});
