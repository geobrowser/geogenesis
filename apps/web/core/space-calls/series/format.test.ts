import { describe, expect, it } from 'vitest';

import { callDateLabel, callLongDateLabel, callTimeLabel, callTitle, seriesCadenceLabel } from './format';

describe('callDateLabel and callTimeLabel', () => {
  it('render the instant in the given zone, across a DST change', () => {
    expect(callTimeLabel('2026-10-26T16:00:00Z', '2026-10-26T17:00:00Z', 'America/Los_Angeles')).toBe(
      '9:00 AM – 10:00 AM PDT'
    );
    expect(callTimeLabel('2026-11-02T17:00:00Z', '2026-11-02T18:00:00Z', 'America/Los_Angeles')).toBe(
      '9:00 AM – 10:00 AM PST'
    );
  });

  it('cross midnight by the zone, not UTC', () => {
    expect(callDateLabel('2026-11-03T02:00:00Z', 'America/New_York')).toBe('Mon, Nov 2');
    expect(callTimeLabel('2026-11-03T02:00:00Z', null, 'America/New_York')).toBe('9:00 PM EST');
  });

  it('are null for an unreadable start', () => {
    expect(callDateLabel('soon', 'UTC')).toBeNull();
    expect(callTimeLabel('soon', null, 'UTC')).toBeNull();
  });
});

describe('callTitle', () => {
  const at = '2026-12-02T17:00:00Z';

  it('titles a recurring series’ call by its date, under the series’ name', () => {
    expect(callLongDateLabel(at, 'America/New_York')).toBe('Wednesday, Dec 2');
    expect(callTitle('Weekly', at, { name: 'Weekly', recurring: true })).toEqual({
      title: callLongDateLabel(at),
      series: 'Weekly',
    });
  });

  it('keeps the name of a one-off, a call of no series, and one with an unreadable start', () => {
    expect(callTitle('AMA', at, { name: 'AMA', recurring: false })).toEqual({ title: 'AMA', series: null });
    expect(callTitle('AMA', at, { name: 'Town hall', recurring: false })).toEqual({
      title: 'AMA',
      series: 'Town hall',
    });
    expect(callTitle('Spot', at, null)).toEqual({ title: 'Spot', series: null });
    expect(callTitle('Weekly', 'soon', { name: 'Weekly', recurring: true })).toEqual({ title: 'Weekly', series: null });
  });
});

describe('seriesCadenceLabel', () => {
  const series = (schedule: string, one_off = false) => ({ schedule, one_off });

  it('names the rule, with its interval', () => {
    expect(seriesCadenceLabel(series('DTSTART:20261104T170000Z\nRRULE:FREQ=WEEKLY;BYDAY=WE'))).toBe('Weekly');
    expect(seriesCadenceLabel(series('DTSTART:20261104T170000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2'))).toBe('Every 2 weeks');
    expect(seriesCadenceLabel(series('DTSTART:20261104T170000Z\nRRULE:FREQ=MONTHLY'))).toBe('Monthly');
  });

  it('says One-off for a one-off whatever its schedule, and nothing for a schedule with no rule', () => {
    expect(seriesCadenceLabel(series('DTSTART:20261104T170000Z\nRRULE:FREQ=WEEKLY', true))).toBe('One-off');
    expect(seriesCadenceLabel(series('DTSTART:20261104T170000Z'))).toBeNull();
    expect(seriesCadenceLabel(series(''))).toBeNull();
  });
});
