import { describe, expect, it } from 'vitest';

import type { PastCall } from '../recording/api';
import { listedSeries, seriesPastCalls } from './series-calls';

const past = (call_id: string, series_id: string | null) =>
  ({ call_id, series: series_id ? { series_id, name: 'Weekly' } : null }) as PastCall;

describe('seriesPastCalls and listedSeries', () => {
  it('match the series however its id is spelled', () => {
    const id = '7a11c2e4-9b3d-4f0a-8e5c-6d7f8a9b0c1d';
    const calls = [past('a', id.replaceAll('-', '')), past('b', 'other'), past('c', null), past('d', id)];
    expect(seriesPastCalls(calls, id).map(call => call.call_id)).toEqual(['a', 'd']);
    const series = {
      series_id: id.replaceAll('-', ''),
      name: 'Weekly',
      description: null,
      schedule: '',
      one_off: false,
    };
    expect(listedSeries({ series: [series] }, id)).toBe(series);
    expect(listedSeries({ series: [series] }, 'other')).toBeUndefined();
    expect(listedSeries(undefined, id)).toBeUndefined();
  });
});
