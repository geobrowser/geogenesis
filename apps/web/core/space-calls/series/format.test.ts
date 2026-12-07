import { describe, expect, it } from 'vitest';

import {
  callBadgeTime,
  callDateLabel,
  callLongDateLabel,
  callTimeLabel,
  callTitle,
  callWeekdayTimeLabel,
  pastCallClockLabel,
  roomOpensLabel,
  seriesCadenceLabel,
  seriesScheduleLabel,
} from './format';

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

describe('callWeekdayTimeLabel', () => {
  it('names the weekday and start in the given zone, with its abbreviation', () => {
    expect(callWeekdayTimeLabel('2026-11-05T22:00:00Z', 'America/New_York')).toBe('Thursday · 5:00 PM EST');
    // Past midnight in UTC, still Thursday in Los Angeles.
    expect(callWeekdayTimeLabel('2026-11-06T02:00:00Z', 'America/Los_Angeles')).toBe('Thursday · 6:00 PM PST');
  });

  it('is null for an unreadable start', () => {
    expect(callWeekdayTimeLabel('soon', 'UTC')).toBeNull();
  });
});

describe('pastCallClockLabel', () => {
  it('reads minutes and seconds, with hours once past one', () => {
    expect(pastCallClockLabel(3490)).toBe('58:10');
    expect(pastCallClockLabel(59)).toBe('0:59');
    expect(pastCallClockLabel(3723)).toBe('1:02:03');
  });

  it('is null when unknown', () => {
    expect(pastCallClockLabel(null)).toBeNull();
    expect(pastCallClockLabel(0)).toBeNull();
    expect(pastCallClockLabel(Number.NaN)).toBeNull();
  });
});

describe('seriesScheduleLabel', () => {
  const weekly = { schedule: 'DTSTART:20261104T170000Z\nRRULE:FREQ=WEEKLY', one_off: false };
  const next = { startsAt: '2026-12-02T17:00:00Z', endsAt: '2026-12-02T18:00:00Z' };

  it('names the weekday and time of a weekly series from its next call', () => {
    expect(seriesScheduleLabel(weekly, next, 'America/New_York')).toBe('Every Wednesday · 12:00 PM – 1:00 PM EST');
  });

  it('names the interval of a series that skips weeks', () => {
    const fortnightly = { ...weekly, schedule: 'DTSTART:20261104T170000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2' };
    expect(seriesScheduleLabel(fortnightly, next, 'America/New_York')).toBe(
      'Every 2 weeks on Wednesday · 12:00 PM – 1:00 PM EST'
    );
  });

  it('keeps the cadence for other rules, and alone without a next call', () => {
    const monthly = { ...weekly, schedule: 'DTSTART:20261104T170000Z\nRRULE:FREQ=MONTHLY' };
    expect(seriesScheduleLabel(monthly, next, 'America/New_York')).toBe('Monthly · 12:00 PM – 1:00 PM EST');
    expect(seriesScheduleLabel(weekly, null)).toBe('Weekly');
  });
});

describe('roomOpensLabel', () => {
  it('reads the lead from the call’s own open and start times', () => {
    expect(roomOpensLabel('2026-11-04T16:00:00Z', '2026-11-04T15:50:00Z', 'in 2 days')).toBe(
      'The room opens 10 min before · in 2 days'
    );
    expect(roomOpensLabel('2026-11-04T16:00:00Z', '2026-11-04T15:45:00Z', 'today')).toBe(
      'The room opens 15 min before · today'
    );
    expect(roomOpensLabel('2026-11-04T16:00:00Z', '2026-11-04T16:00:00Z', 'soon')).toBe(
      'The room opens at the start · soon'
    );
  });

  it('is null when either time is unreadable', () => {
    expect(roomOpensLabel('soon', '2026-11-04T15:50:00Z', 'today')).toBeNull();
  });
});

describe('callBadgeTime', () => {
  it('reads a 24-hour start without a leading zero, in the given zone', () => {
    expect(callBadgeTime('2026-12-12T13:00:00Z', 'America/New_York')).toBe('8:00');
    expect(callBadgeTime('2026-12-12T22:30:00Z', 'America/New_York')).toBe('17:30');
    expect(callBadgeTime('2026-12-12T05:00:00Z', 'America/New_York')).toBe('0:00');
  });
});
