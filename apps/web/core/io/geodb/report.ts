import { reportEvent } from '~/core/telemetry/logger';

/** How a GeoDB call (API, proxy, image or map script) failed. `bad_image`: not a usable image. */
export type GeoDbFailureOutcome = 'timeout' | '4xx' | '5xx' | 'network' | 'script_error' | 'bad_image';

/** Worth retrying soon, as opposed to an answer that will stay the same. */
export function isTransientGeoDbFailure(outcome: GeoDbFailureOutcome, status?: number | null): boolean {
  return outcome === 'timeout' || outcome === 'network' || outcome === '5xx' || status === 429;
}

export interface GeoDbFailure {
  /** Upstream host, e.g. `tables.geobrowser.io` or `tiles.geobrowser.io`. */
  host: string;
  /** Route template with ids collapsed, e.g. `api/spaces/:id/rows` or `proxy/search`. */
  route: string;
  outcome: GeoDbFailureOutcome;
  status?: number | null;
}

// One event per host, route and outcome per window per server instance (or page); the rest are
// counted into the next event, so a failing shelf on every request doesn't flood Sentry.
export const GEODB_REPORT_WINDOW_MS = 5 * 60_000;
// Keys come from a fixed set of hosts and route templates; the cap bounds memory if that ever leaks.
export const GEODB_REPORT_MAX_KEYS = 200;
const windows = new Map<string, { start: number; suppressed: number }>();

const ID_SEGMENT = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** `/api/spaces/50c4…/rows` → `api/spaces/:id/rows`. */
export function geoDbRouteTemplate(pathname: string): string {
  return pathname
    .split('/')
    .filter(Boolean)
    .map(segment => (ID_SEGMENT.test(segment) ? ':id' : segment))
    .join('/');
}

/** The outcome for an upstream HTTP status, or null when it isn't worth reporting (2xx/3xx, 404). */
export function geoDbStatusOutcome(status: number): GeoDbFailureOutcome | null {
  if (status >= 500) return '5xx';
  // 404 is a missing entity or image, mostly from stale or guessed URLs.
  if (status >= 400 && status !== 404) return '4xx';
  return null;
}

export function reportGeoDbFailure({ host, route, outcome, status }: GeoDbFailure, now = Date.now()): void {
  const key = `${host} ${route} ${outcome}`;
  const window = windows.get(key);
  if (window && now - window.start < GEODB_REPORT_WINDOW_MS) {
    window.suppressed++;
    return;
  }
  windows.delete(key);
  if (windows.size >= GEODB_REPORT_MAX_KEYS) windows.delete(windows.keys().next().value!);
  windows.set(key, { start: now, suppressed: 0 });
  reportEvent({
    name: `GeoDB ${outcome}: ${host} ${route}`,
    level: 'warning',
    tags: {
      'geodb.host': host,
      'geodb.route': route,
      'geodb.outcome': outcome,
      ...(status ? { 'geodb.status': status } : {}),
    },
    extra: { suppressedInPreviousWindow: window?.suppressed ?? 0, windowMs: GEODB_REPORT_WINDOW_MS },
  });
}

export function resetGeoDbReportsForTests(): void {
  windows.clear();
}
