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
