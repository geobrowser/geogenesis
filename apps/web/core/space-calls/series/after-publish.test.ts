import { describe, expect, it } from 'vitest';

import { listedCount, parseScheduledParams, scheduledCallsTabHref, seriesSynced } from './after-publish';

const schedule = 'DTSTART;TZID=America/New_York:20261104T120000\nRRULE:FREQ=WEEKLY';

describe('scheduled params', () => {
  it('round-trips through the Calls tab href', () => {
    const href = scheduledCallsTabHref('space1', {
      seriesId: 'SERIES-1',
      outcome: 'pending',
      schedule,
      autoPublishAhead: 0,
    });
    expect(href.startsWith('/space/space1/calls?scheduled=series1&outcome=pending&schedule=')).toBe(true);
    expect(parseScheduledParams(new URL(href, 'https://x').searchParams)).toEqual({
      seriesId: 'series1',
      outcome: 'pending',
      schedule,
      autoPublishAhead: 0,
    });
  });

  it('reads an older href without the count', () => {
    expect(parseScheduledParams(new URLSearchParams('scheduled=s&outcome=executed'))?.autoPublishAhead).toBeNull();
  });

  it('ignores a missing series or an unknown outcome', () => {
    expect(parseScheduledParams(new URLSearchParams('outcome=executed'))).toBeNull();
    expect(parseScheduledParams(new URLSearchParams('scheduled=s&outcome=done'))).toBeNull();
  });
});

describe('seriesSynced', () => {
  const row = (s: string) => ({
    series_id: 'series1',
    name: 'n',
    description: null,
    schedule: s,
    one_off: false,
  });

  it('waits for the series with the schedule that was published', () => {
    const params = { seriesId: 'SERIES-1', outcome: 'executed' as const, schedule };
    expect(seriesSynced(undefined, params)).toBe(false);
    expect(seriesSynced({ series: [] }, params)).toBe(false);
    expect(seriesSynced({ series: [row('DTSTART:20261001T120000Z')] }, params)).toBe(false);
    expect(seriesSynced({ series: [row(schedule)] }, params)).toBe(true);
    expect(seriesSynced({ series: [row(`  ${schedule.replace(/\n/g, '\r\n')}\n`)] }, params)).toBe(true);
  });

  it('waits for the published count too, where geo-chat sends one', () => {
    const params = { seriesId: 'series1', outcome: 'executed' as const, schedule, autoPublishAhead: 3 };
    expect(seriesSynced({ series: [row(schedule)] }, params)).toBe(true);
    expect(seriesSynced({ series: [{ ...row(schedule), publish_ahead: null }] }, params)).toBe(false);
    expect(seriesSynced({ series: [{ ...row(schedule), publish_ahead: 3 }] }, params)).toBe(true);
    const unset = { ...params, autoPublishAhead: 0 };
    expect(seriesSynced({ series: [{ ...row(schedule), publish_ahead: null }] }, unset)).toBe(true);
  });

  it('reads a stored count as geo-chat does, 10 at most', () => {
    const params = { seriesId: 'series1', outcome: 'executed' as const, schedule, autoPublishAhead: 40_000 };
    expect(seriesSynced({ series: [{ ...row(schedule), publish_ahead: 10 }] }, params)).toBe(true);
    expect([1, 10, 11, 40_000, 0, -3, 2.5, NaN].map(listedCount)).toEqual([1, 10, 10, 10, 0, 0, 0, 0]);
  });
});
