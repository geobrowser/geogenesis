import { parseSchedule } from '~/core/utils/schedule';

const CADENCE: Record<string, [string, string]> = {
  DAILY: ['Daily', 'days'],
  WEEKLY: ['Weekly', 'weeks'],
  MONTHLY: ['Monthly', 'months'],
  YEARLY: ['Yearly', 'years'],
};

/** "Weekly", "Every 2 weeks" or "One-off" for a series' tag; `null` when its schedule names no rule. */
export function seriesCadenceLabel(series: { schedule: string; one_off: boolean }): string | null {
  if (series.one_off) return 'One-off';
  const { freq, interval } = parseSchedule(series.schedule);
  const cadence = CADENCE[freq];
  if (!cadence) return null;
  return interval > 1 ? `Every ${interval} ${cadence[1]}` : cadence[0];
}

/** "1h 31m", "45m"; `null` when unknown. */
export function pastCallDurationLabel(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

/** "Mon, Nov 2", in `timeZone` (the viewer's when omitted). */
export function callDateLabel(iso: string, timeZone?: string): string | null {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  return new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone });
}

/** "Wednesday, Dec 2", in `timeZone` (the viewer's when omitted). */
export function callLongDateLabel(iso: string, timeZone?: string): string | null {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  return new Date(at).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone });
}

/**
 * A call's title and the series line above or beside it. A recurring series' call is titled by its
 * date under the series' name; a one-off, or a call whose series is not known to recur, keeps its name.
 */
export function callTitle(
  name: string,
  startsAt: string,
  series: { name: string; recurring: boolean } | null
): { title: string; series: string | null } {
  const date = series?.recurring ? callLongDateLabel(startsAt) : null;
  if (date) return { title: date, series: series!.name };
  return { title: name, series: series && series.name !== name ? series.name : null };
}

/** "9:00 AM – 10:00 AM PST", or "9:00 AM PST" with no end, in `timeZone` (the viewer's when omitted). */
export function callTimeLabel(startsAt: string, endsAt: string | null, timeZone?: string): string | null {
  const start = Date.parse(startsAt);
  if (Number.isNaN(start)) return null;
  const end = endsAt ? Date.parse(endsAt) : Number.NaN;
  const time = (ms: number, zone: boolean) =>
    new Date(ms).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
      ...(zone ? { timeZoneName: 'short' } : {}),
    });
  return Number.isNaN(end) ? time(start, true) : `${time(start, false)} – ${time(end, true)}`;
}

/** "58:10" or "1:02:03", for a video's length badge; `null` when unknown. */
export function pastCallClockLabel(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.max(1, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** "Thursday · 5:00 PM EST", in `timeZone` (the viewer's when omitted). */
export function callWeekdayTimeLabel(startsAt: string, timeZone?: string): string | null {
  const at = Date.parse(startsAt);
  if (Number.isNaN(at)) return null;
  const day = new Date(at).toLocaleDateString('en-US', { weekday: 'long', timeZone });
  return `${day} · ${callTimeLabel(startsAt, null, timeZone)}`;
}

/**
 * A series' subline from its rule and its next call, in `timeZone` (the viewer's when omitted):
 * "Every Wednesday · 12:00 PM – 1:00 PM EST". Without a next call, its cadence alone.
 */
export function seriesScheduleLabel(
  series: { schedule: string; one_off: boolean },
  next: { startsAt: string; endsAt: string | null } | null,
  timeZone?: string
): string | null {
  const cadence = seriesCadenceLabel(series);
  const at = next ? Date.parse(next.startsAt) : Number.NaN;
  if (!next || Number.isNaN(at)) return cadence;
  const time = callTimeLabel(next.startsAt, next.endsAt, timeZone);
  const parsed = parseSchedule(series.schedule);
  const { freq, interval } = parsed;
  const days = viewerWeekdays(parsed, at, timeZone).join(' and ');
  const when =
    series.one_off || freq !== 'WEEKLY'
      ? cadence
      : interval > 1
        ? `Every ${interval} weeks on ${days}`
        : `Every ${days}`;
  return [when, time].filter(Boolean).join(' · ');
}

const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function weekdayIndex(at: number, timeZone?: string) {
  return WEEKDAY_NAMES.indexOf(new Date(at).toLocaleDateString('en-US', { weekday: 'long', timeZone }));
}

/**
 * A weekly rule's BYDAY days in `timeZone`, Sunday first: each moves by the day the next call lands
 * on there versus in the rule's own zone (UTC without a TZID). The next call's day alone without BYDAY.
 */
function viewerWeekdays(rule: { byDay: string[]; timezone?: string }, nextAt: number, timeZone?: string): string[] {
  const viewerDay = weekdayIndex(nextAt, timeZone);
  const ruleDays = rule.byDay.map(code => WEEKDAY_CODES.indexOf(code.slice(-2))).filter(day => day >= 0);
  if (ruleDays.length === 0) return [WEEKDAY_NAMES[viewerDay]!];
  const shift = viewerDay - weekdayIndex(nextAt, rule.timezone ?? 'UTC');
  return [...new Set(ruleDays.map(day => (((day + shift) % 7) + 7) % 7))]
    .sort((a, b) => a - b)
    .map(day => WEEKDAY_NAMES[day]!);
}

/**
 * "The room opens 10 min before · in 2 days", from the call's own open and start times; `null`
 * when either is unreadable.
 */
export function roomOpensLabel(startsAt: string, opensAt: string, until: string): string | null {
  const start = Date.parse(startsAt);
  const open = Date.parse(opensAt);
  if (Number.isNaN(start) || Number.isNaN(open)) return null;
  const minutes = Math.round((start - open) / 60_000);
  const when = minutes > 0 ? `The room opens ${minutes} min before` : 'The room opens at the start';
  return `${when} · ${until}`;
}

/** "8:00", "17:30": a start on a 24-hour clock for a small badge, in `timeZone` (the viewer's when omitted). */
export function callBadgeTime(iso: string, timeZone?: string): string | null {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const parts = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone })
    .formatToParts(at)
    .reduce<Record<string, string>>((acc, part) => ({ ...acc, [part.type]: part.value }), {});
  return `${Number(parts.hour)}:${parts.minute}`;
}
