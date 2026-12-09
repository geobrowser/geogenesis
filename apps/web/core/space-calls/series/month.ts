import type { PastCall } from '../recording/api';
import type { CallListItem } from './call-list';

/** A month as the calendar shows it: its first day, in the viewer's zone. */
export type CalendarMonth = { year: number; month: number };

export function monthOf(at: Date): CalendarMonth {
  return { year: at.getFullYear(), month: at.getMonth() };
}

export function addMonths({ year, month }: CalendarMonth, delta: number): CalendarMonth {
  return monthOf(new Date(year, month + delta, 1));
}

/** The month's local midnights in whole weeks, Monday first, padded with the days around it. */
export function monthGridDays({ year, month }: CalendarMonth): Date[] {
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;
  const length = new Date(year, month + 1, 0).getDate();
  const cells = Math.ceil((lead + length) / 7) * 7;
  return Array.from({ length: cells }, (_, index) => new Date(year, month, 1 - lead + index));
}

/** "2026-12-03" for the local day. */
export function dayKey(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export type CalendarCall = {
  callId: string;
  name: string;
  startsAt: string;
  kind: 'live' | 'upcoming' | 'past';
  recorded: boolean;
};

/** A row's name on the calendar, as on its card: a recurring series' call goes by the series. */
export function calendarCallName(call: Pick<CallListItem, 'name' | 'recurring' | 'seriesName'>) {
  return call.recurring && call.seriesName ? call.seriesName : call.name;
}

/**
 * The listed and loaded past calls by local day, each day soonest first. Only what geo-chat lists:
 * a schedule is never expanded here, so a deleted call never shows.
 */
export function calendarCallsByDay(listed: CallListItem[], past: PastCall[]): Map<string, CalendarCall[]> {
  const calls: CalendarCall[] = [
    ...listed.map(call => ({
      callId: call.callId,
      name: calendarCallName(call),
      startsAt: call.startsAt,
      kind: call.status === 'live' ? ('live' as const) : ('upcoming' as const),
      recorded: false,
    })),
    ...past.map(call => ({
      callId: call.call_id,
      name: call.name,
      startsAt: call.starts_at,
      kind: 'past' as const,
      recorded: call.recording !== null,
    })),
  ];
  const byDay = new Map<string, CalendarCall[]>();
  for (const call of calls) {
    const at = Date.parse(call.startsAt);
    if (Number.isNaN(at)) continue;
    const key = dayKey(new Date(at));
    byDay.set(key, [...(byDay.get(key) ?? []), call]);
  }
  for (const day of byDay.values()) day.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  return byDay;
}
