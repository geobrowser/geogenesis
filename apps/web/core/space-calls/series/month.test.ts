import { describe, expect, it } from 'vitest';

import type { PastCall } from '../recording/api';
import type { CallListItem } from './call-list';
import { addMonths, calendarCallsByDay, dayKey, monthGridDays } from './month';

const item = (over: Partial<CallListItem>): CallListItem => ({
  callId: 'c',
  name: 'Call',
  seriesId: null,
  seriesName: null,
  recurring: false,
  cadence: null,
  remindSeriesId: null,
  startsAt: '2026-12-02T17:00:00Z',
  endsAt: null,
  status: 'scheduled',
  headcount: 0,
  avatars: [],
  hosts: [],
  entityId: null,
  ...over,
});

const past = (call_id: string, starts_at: string, recorded = false): PastCall => ({
  call_id,
  space_id: 's',
  space_name: null,
  name: `Past ${call_id}`,
  starts_at,
  ended_at: starts_at,
  duration_seconds: null,
  started_by: null,
  recording: recorded ? { duration_seconds: 1, thumbnail_url: null, thumbnail_expires_at: null } : null,
});

describe('monthGridDays', () => {
  it('covers the month in whole weeks, Monday first', () => {
    const days = monthGridDays({ year: 2026, month: 11 });
    expect(days).toHaveLength(35);
    expect(days[0]!.getDay()).toBe(1);
    expect(dayKey(days[0]!)).toBe('2026-11-30');
    expect(dayKey(days[34]!)).toBe('2027-01-03');
    expect(days.filter(day => day.getMonth() === 11)).toHaveLength(31);
  });

  it('starts on the 1st when the month does, and steps across a year', () => {
    expect(dayKey(monthGridDays({ year: 2027, month: 1 })[0]!)).toBe('2027-02-01');
    expect(addMonths({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 });
    expect(addMonths({ year: 2026, month: 0 }, -1)).toEqual({ year: 2025, month: 11 });
  });
});

describe('calendarCallsByDay', () => {
  it('puts listed and past calls on their local day, soonest first, and nothing else', () => {
    const at = (iso: string) => dayKey(new Date(iso));
    const byDay = calendarCallsByDay(
      [
        item({ callId: 'late', startsAt: '2026-12-02T20:00:00Z', recurring: true, seriesName: 'Weekly', name: 'W 12' }),
        item({ callId: 'early', startsAt: '2026-12-02T15:00:00Z', status: 'live' }),
        item({ callId: 'bad', startsAt: 'soon' }),
      ],
      [past('p1', '2026-11-25T17:00:00Z', true)]
    );
    expect(byDay.get(at('2026-12-02T15:00:00Z'))?.map(call => [call.callId, call.kind, call.name])).toEqual(
      at('2026-12-02T15:00:00Z') === at('2026-12-02T20:00:00Z')
        ? [
            ['early', 'live', 'Call'],
            ['late', 'upcoming', 'Weekly'],
          ]
        : [['early', 'live', 'Call']]
    );
    expect(byDay.get(at('2026-11-25T17:00:00Z'))).toEqual([
      { callId: 'p1', name: 'Past p1', startsAt: '2026-11-25T17:00:00Z', kind: 'past', recorded: true },
    ]);
    expect([...byDay.values()].flat().map(call => call.callId)).not.toContain('bad');
  });
});
