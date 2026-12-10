import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_CALL_DURATION_MINUTES,
  MIN_CALL_DURATION_MINUTES,
  SKIPPED_TIME_ERROR,
  formatSchedule,
  isSkippedLocalTime,
  localToUtcMs,
  parseSchedule,
  serializeSchedule,
  validateSchedule,
  viewerWeekdays,
} from './schedule';

// geo-chat's `parse_time`: a repeated hour takes its earlier instant, a skipped one reads an hour on.
describe('localToUtcMs, as geo-chat resolves wall clocks', () => {
  const at = (iso: string) => Date.parse(iso);
  const naive = (y: number, m: number, d: number, h: number, min: number) => Date.UTC(y, m - 1, d, h, min);

  it('reads a time the clocks skip an hour on', () => {
    expect(localToUtcMs(naive(2026, 3, 8, 2, 30), 'America/New_York')).toBe(at('2026-03-08T07:30:00Z'));
    expect(isSkippedLocalTime(naive(2026, 3, 8, 2, 30), 'America/New_York')).toBe(true);
  });

  it('takes the earlier of a repeated hour, west and east of UTC', () => {
    expect(localToUtcMs(naive(2026, 11, 1, 1, 30), 'America/New_York')).toBe(at('2026-11-01T05:30:00Z'));
    expect(localToUtcMs(naive(2026, 10, 25, 1, 30), 'Europe/London')).toBe(at('2026-10-25T00:30:00Z'));
    expect(isSkippedLocalTime(naive(2026, 11, 1, 1, 30), 'America/New_York')).toBe(false);
  });

  it('reads ordinary times on either side of a change', () => {
    expect(localToUtcMs(naive(2026, 3, 8, 9, 0), 'America/Los_Angeles')).toBe(at('2026-03-08T16:00:00Z'));
    expect(localToUtcMs(naive(2026, 3, 7, 9, 0), 'America/Los_Angeles')).toBe(at('2026-03-07T17:00:00Z'));
    expect(localToUtcMs(naive(2026, 10, 26, 17, 0), 'Africa/Lagos')).toBe(at('2026-10-26T16:00:00Z'));
    expect(localToUtcMs(naive(2026, 10, 26, 17, 0), 'Not/AZone')).toBe(at('2026-10-26T17:00:00Z'));
  });
});

describe('validateSchedule', () => {
  it('refuses a start or end the clocks skip', () => {
    expect(validateSchedule('DTSTART;TZID=America/New_York:20260308T023000').errors).toContain(SKIPPED_TIME_ERROR);
    expect(
      validateSchedule('DTSTART;TZID=America/New_York:20260308T013000\nDTEND;TZID=America/New_York:20260308T024500')
        .errors
    ).toContain(SKIPPED_TIME_ERROR);
    expect(validateSchedule('DTSTART;TZID=America/New_York:20261101T013000').valid).toBe(true);
    expect(validateSchedule('DTSTART:20260308T023000Z').valid).toBe(true);
  });

  it('accepts a valid schedule with DTSTART only', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z');
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('accepts a valid schedule with DTSTART, DTEND, and RRULE', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nDTEND:20260305T180000Z\nRRULE:FREQ=WEEKLY;BYDAY=TH');
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('accepts a schedule without trailing Z on dates', () => {
    const result = validateSchedule('DTSTART:20260305T170000\nDTEND:20260305T180000');
    expect(result.valid).toBe(true);
  });

  it('rejects an empty string', () => {
    const result = validateSchedule('');
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Schedule cannot be empty');
  });

  it('rejects when DTSTART is missing', () => {
    const result = validateSchedule('DTEND:20260305T180000Z');
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('DTSTART is required');
  });

  it('rejects an invalid DTSTART date format', () => {
    const result = validateSchedule('DTSTART:2026-03-05');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain('Invalid DTSTART date');
  });

  it('rejects an impossible date (Feb 30)', () => {
    const result = validateSchedule('DTSTART:20260230T170000Z');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain('Invalid DTSTART date');
  });

  it('rejects DTEND before DTSTART', () => {
    const result = validateSchedule('DTSTART:20260305T180000Z\nDTEND:20260305T170000Z');
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('DTEND must be after DTSTART');
  });

  it('rejects DTEND equal to DTSTART', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nDTEND:20260305T170000Z');
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('DTEND must be after DTSTART');
  });

  it('rejects a call shorter than the minimum duration', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nDTEND:20260305T170500Z');
    expect(result.valid).toBe(false);
    expect(result.errors).toContain(`Call must be at least ${MIN_CALL_DURATION_MINUTES} minutes long`);
  });

  it('accepts a call exactly at the minimum duration', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nDTEND:20260305T171500Z');
    expect(result.valid).toBe(true);
  });

  it('rejects a call longer than the maximum duration', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nDTEND:20260305T200100Z');
    expect(result.valid).toBe(false);
    const h = Math.floor(MAX_CALL_DURATION_MINUTES / 60);
    const m = MAX_CALL_DURATION_MINUTES % 60;
    expect(result.errors).toContain(`Call can't be longer than ${h}h${m ? ` ${m}m` : ''}`);
  });

  it('accepts a call exactly at the maximum duration', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nDTEND:20260305T193000Z');
    expect(result.valid).toBe(true);
  });

  it('rejects a past DTSTART when requireFutureStart is set', () => {
    const result = validateSchedule('DTSTART:20000101T000000Z', { requireFutureStart: true });
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Start time must be in the future');
  });

  it('accepts a future DTSTART when requireFutureStart is set', () => {
    const result = validateSchedule('DTSTART:20990101T000000Z', { requireFutureStart: true });
    expect(result.valid).toBe(true);
  });

  describe('requireFutureStart with a TZID start, at 17:17 EDT', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-26T21:17:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    const future = (schedule: string) => validateSchedule(schedule, { requireFutureStart: true });

    it('accepts a New York start later today', () => {
      expect(future('DTSTART;TZID=America/New_York:20261026T174000').valid).toBe(true);
      expect(future('DTSTART;TZID=America/New_York:20261026T175700').valid).toBe(true);
    });

    it('rejects a New York start five minutes ago', () => {
      expect(future('DTSTART;TZID=America/New_York:20261026T171200').errors).toContain(
        'Start time must be in the future'
      );
    });

    it('rejects a Tokyo start an hour ago', () => {
      expect(future('DTSTART;TZID=Asia/Tokyo:20261027T051700').errors).toContain('Start time must be in the future');
    });

    it('reads a Z value as UTC', () => {
      expect(future('DTSTART:20261026T213000Z').valid).toBe(true);
      expect(future('DTSTART:20261026T210000Z').valid).toBe(false);
    });
  });

  it('accepts a past DTSTART when requireFutureStart is not set', () => {
    const result = validateSchedule('DTSTART:20000101T000000Z');
    expect(result.valid).toBe(true);
  });

  it('rejects an invalid RRULE frequency', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nRRULE:FREQ=BIWEEKLY');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain('Invalid frequency');
  });

  it('rejects an invalid RRULE day', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nRRULE:FREQ=WEEKLY;BYDAY=XX');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain('Invalid day');
  });

  it('rejects RRULE without FREQ', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nRRULE:BYDAY=MO');
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('RRULE must include a FREQ (e.g. FREQ=WEEKLY)');
  });

  it('rejects unknown properties', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nFOO:bar');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain('Unknown property "FOO"');
  });

  it('rejects duplicate properties', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nDTSTART:20260306T170000Z');
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Duplicate property "DTSTART"');
  });

  it('rejects lines without a colon', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nbadline');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain('Invalid line');
  });

  it('rejects invalid INTERVAL', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nRRULE:FREQ=WEEKLY;INTERVAL=0');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain('INTERVAL must be a positive integer');
  });

  it('accepts valid INTERVAL and COUNT', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=10');
    expect(result.valid).toBe(true);
  });

  it('accepts multiple BYDAY values', () => {
    const result = validateSchedule('DTSTART:20260305T170000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR');
    expect(result.valid).toBe(true);
  });

  it('accepts a TZID-qualified DTSTART/DTEND', () => {
    const result = validateSchedule(
      'DTSTART;TZID=America/Los_Angeles:20260305T090000\nDTEND;TZID=America/Los_Angeles:20260305T100000'
    );
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('rejects an invalid TZID', () => {
    const result = validateSchedule('DTSTART;TZID=Not/AZone:20260305T090000');
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain('Invalid timezone');
  });
});

describe('parseSchedule', () => {
  it('parses a full schedule string', () => {
    const result = parseSchedule('DTSTART:20260305T170000Z\nDTEND:20260305T180000Z\nRRULE:FREQ=WEEKLY;BYDAY=TH');
    expect(result.startDate).toBe('2026-03-05');
    expect(result.startTime).toBe('17:00');
    expect(result.endTime).toBe('18:00');
    expect(result.freq).toBe('WEEKLY');
    expect(result.byDay).toEqual(['TH']);
    expect(result.interval).toBe(1);
  });

  it('parses DTSTART only', () => {
    const result = parseSchedule('DTSTART:20260101T090000Z');
    expect(result.startDate).toBe('2026-01-01');
    expect(result.startTime).toBe('09:00');
    expect(result.endTime).toBe('');
    expect(result.freq).toBe('');
    expect(result.byDay).toEqual([]);
  });

  it('parses schedule with interval', () => {
    const result = parseSchedule('DTSTART:20260305T170000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR');
    expect(result.interval).toBe(2);
    expect(result.byDay).toEqual(['MO', 'FR']);
  });

  it('returns defaults for empty string', () => {
    const result = parseSchedule('');
    expect(result.startDate).toBe('');
    expect(result.startTime).toBe('09:00');
    expect(result.endTime).toBe('');
    expect(result.freq).toBe('');
  });

  it('leaves timezone unset for a legacy UTC schedule', () => {
    const result = parseSchedule('DTSTART:20260305T170000Z');
    expect(result.timezone).toBeUndefined();
  });

  it('parses a TZID-qualified schedule without converting the wall clock', () => {
    const result = parseSchedule(
      'DTSTART;TZID=America/Los_Angeles:20260305T090000\nDTEND;TZID=America/Los_Angeles:20260305T100000'
    );
    expect(result.timezone).toBe('America/Los_Angeles');
    expect(result.startDate).toBe('2026-03-05');
    expect(result.startTime).toBe('09:00');
    expect(result.endTime).toBe('10:00');
  });
});

describe('serializeSchedule', () => {
  it('serializes a full schedule', () => {
    const serialized = serializeSchedule({
      startDate: '2026-03-05',
      startTime: '17:00',
      endTime: '18:00',
      freq: 'WEEKLY',
      byDay: ['TH'],
      interval: 1,
    });
    expect(serialized).toBe('DTSTART:20260305T170000Z\nDTEND:20260305T180000Z\nRRULE:FREQ=WEEKLY;BYDAY=TH');
  });

  it('serializes DTSTART only', () => {
    const serialized = serializeSchedule({
      startDate: '2026-01-01',
      startTime: '09:00',
      endTime: '',
      freq: '',
      byDay: [],
      interval: 1,
    });
    expect(serialized).toBe('DTSTART:20260101T090000Z');
  });

  it('serializes with interval', () => {
    const serialized = serializeSchedule({
      startDate: '2026-03-05',
      startTime: '17:00',
      endTime: '',
      freq: 'WEEKLY',
      byDay: ['MO', 'FR'],
      interval: 2,
    });
    expect(serialized).toBe('DTSTART:20260305T170000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR');
  });

  it('returns empty string when no start date', () => {
    const serialized = serializeSchedule({
      startDate: '',
      startTime: '09:00',
      endTime: '',
      freq: '',
      byDay: [],
      interval: 1,
    });
    expect(serialized).toBe('');
  });

  it('roundtrips through parse and serialize', () => {
    const original = 'DTSTART:20260305T170000Z\nDTEND:20260305T180000Z\nRRULE:FREQ=WEEKLY;BYDAY=TH';
    const parsed = parseSchedule(original);
    const serialized = serializeSchedule(parsed);
    expect(serialized).toBe(original);
  });

  it('serializes with a TZID instead of a trailing Z', () => {
    const serialized = serializeSchedule({
      startDate: '2026-03-05',
      startTime: '09:00',
      endTime: '10:00',
      freq: 'WEEKLY',
      byDay: ['TH'],
      interval: 1,
      timezone: 'America/Los_Angeles',
    });
    expect(serialized).toBe(
      'DTSTART;TZID=America/Los_Angeles:20260305T090000\nDTEND;TZID=America/Los_Angeles:20260305T100000\nRRULE:FREQ=WEEKLY;BYDAY=TH'
    );
  });

  it('roundtrips a TZID schedule through parse and serialize', () => {
    const original =
      'DTSTART;TZID=America/Los_Angeles:20260305T090000\nDTEND;TZID=America/Los_Angeles:20260305T100000\nRRULE:FREQ=WEEKLY;BYDAY=TH';
    const parsed = parseSchedule(original);
    expect(parsed.timezone).toBe('America/Los_Angeles');
    expect(parsed.startTime).toBe('09:00');
    expect(parsed.endTime).toBe('10:00');
    expect(serializeSchedule(parsed)).toBe(original);
  });
});

describe('formatSchedule', () => {
  it('formats a weekly recurring schedule with time range', () => {
    const formatted = formatSchedule('DTSTART:20260305T170000Z\nDTEND:20260305T180000Z\nRRULE:FREQ=WEEKLY;BYDAY=TH');
    expect(formatted).toContain('Weekly on Thursday');
    expect(formatted).toContain('5:00 PM');
    expect(formatted).toContain('6:00 PM');
    expect(formatted).toContain('UTC');
    expect(formatted).toContain('Starting');
  });

  it('formats a daily schedule', () => {
    const formatted = formatSchedule('DTSTART:20260101T090000Z\nRRULE:FREQ=DAILY');
    expect(formatted).toContain('Daily');
    expect(formatted).toContain('9:00 AM');
  });

  it('formats a monthly schedule', () => {
    const formatted = formatSchedule('DTSTART:20260115T140000Z\nRRULE:FREQ=MONTHLY');
    expect(formatted).toContain('Monthly');
  });

  it('formats a schedule with interval', () => {
    const formatted = formatSchedule('DTSTART:20260305T170000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO');
    expect(formatted).toContain('Every 2 weeks on Monday');
  });

  it('names an ordinal monthly weekday', () => {
    expect(formatSchedule('DTSTART:20260518T130000Z\nRRULE:FREQ=MONTHLY;BYDAY=3MO')).toContain(
      'Monthly on the third Monday'
    );
    expect(formatSchedule('DTSTART:20261030T170000Z\nRRULE:FREQ=MONTHLY;BYDAY=-1FR')).toContain(
      'Monthly on the last Friday'
    );
    expect(formatSchedule('DTSTART:20261030T170000Z\nRRULE:FREQ=MONTHLY;INTERVAL=2;BYDAY=1TU')).toContain(
      'Every 2 months on the first Tuesday'
    );
  });

  it('formats multiple days', () => {
    const formatted = formatSchedule('DTSTART:20260305T170000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR');
    expect(formatted).toContain('Monday');
    expect(formatted).toContain('Wednesday');
    expect(formatted).toContain('Friday');
  });

  it('formats DTSTART only (no RRULE)', () => {
    const formatted = formatSchedule('DTSTART:20260305T170000Z');
    expect(formatted).toContain('5:00 PM UTC');
    expect(formatted).toContain('Starting');
    expect(formatted).not.toContain('Weekly');
  });

  it('formats noon correctly as 12 PM', () => {
    const formatted = formatSchedule('DTSTART:20260305T120000Z');
    expect(formatted).toContain('12:00 PM');
  });

  it('formats midnight correctly as 12 AM', () => {
    const formatted = formatSchedule('DTSTART:20260305T000000Z');
    expect(formatted).toContain('12:00 AM');
  });

  it('returns the raw string for unparseable input', () => {
    const raw = 'totally invalid';
    expect(formatSchedule(raw)).toBe(raw);
  });

  it('formats a TZID schedule with the zone abbreviation instead of UTC', () => {
    const formatted = formatSchedule(
      'DTSTART;TZID=America/Los_Angeles:20260305T090000\nDTEND;TZID=America/Los_Angeles:20260305T100000'
    );
    expect(formatted).toContain('9:00 AM');
    expect(formatted).toContain('10:00 AM');
    expect(formatted).not.toContain('UTC');
    expect(formatted).toMatch(/P[SD]T/);
  });
});

describe('viewerWeekdays', () => {
  // Monday 2026-11-02 01:00 UTC is Sunday evening in New York.
  const next = Date.parse('2026-11-02T01:00:00Z');

  it('shifts each BYDAY day by the next call’s day in the viewer’s zone', () => {
    expect(viewerWeekdays({ byDay: ['MO', 'WE'] }, next, 'UTC')).toEqual(['Monday', 'Wednesday']);
    expect(viewerWeekdays({ byDay: ['MO', 'WE'] }, next, 'America/New_York')).toEqual(['Sunday', 'Tuesday']);
    // Wraps past Sunday, listed Sunday first.
    expect(viewerWeekdays({ byDay: ['SU', 'MO'] }, next, 'America/New_York')).toEqual(['Sunday', 'Saturday']);
  });

  it('reads the rule’s own TZID, and the next call’s day without BYDAY', () => {
    expect(viewerWeekdays({ byDay: ['SU'], timezone: 'America/New_York' }, next, 'America/New_York')).toEqual([
      'Sunday',
    ]);
    expect(viewerWeekdays({ byDay: [] }, next, 'America/New_York')).toEqual(['Sunday']);
  });

  it('reads an invalid rule TZID as UTC and an invalid viewer zone as the default', () => {
    const rule = { byDay: ['MO', 'WE'], timezone: 'Pacific Standard Time' };
    expect(viewerWeekdays(rule, next, 'America/New_York')).toEqual(['Sunday', 'Tuesday']);
    expect(() => viewerWeekdays(rule, next, 'Not/AZone')).not.toThrow();
    expect(viewerWeekdays({ byDay: [] }, next, 'Not/AZone')).toHaveLength(1);
  });
});
