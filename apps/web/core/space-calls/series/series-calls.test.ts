import { describe, expect, it } from 'vitest';

import type { PastCall } from '../recording/api';
import { SERIES_PAST_PAGES_PER_LOOK, listedSeries, nextLookStep, seriesPastCalls } from './series-calls';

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

describe('nextLookStep', () => {
  const look = { pagesAtStart: 2, matchesAtStart: 1 };

  it('reads on while nothing new is found, up to the cap', () => {
    expect(SERIES_PAST_PAGES_PER_LOOK).toBe(3);
    expect(nextLookStep(look, { pages: 2, matches: 1, hasMore: true })).toBe('read');
    expect(nextLookStep(look, { pages: 4, matches: 1, hasMore: true })).toBe('read');
    expect(nextLookStep(look, { pages: 5, matches: 1, hasMore: true })).toBe('stop');
  });

  it('stops at a new match or the end of the list', () => {
    expect(nextLookStep(look, { pages: 3, matches: 2, hasMore: true })).toBe('stop');
    expect(nextLookStep(look, { pages: 3, matches: 1, hasMore: false })).toBe('stop');
  });
});
