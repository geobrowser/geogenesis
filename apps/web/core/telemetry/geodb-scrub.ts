import { getGeoDbApiOrigin } from '~/core/io/geodb/origin';

// GeoDB query strings can hold what a reader typed into search, so Sentry never keeps them.
const PROXY_PATH = '/api/geodb/';

function geoDbHost(): string | null {
  try {
    return new URL(getGeoDbApiOrigin()).host;
  } catch {
    return null;
  }
}

/** `url` without its query string when it's a GeoDB proxy route or the GeoDB API, else null. */
function strippedGeoDbUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url, 'http://relative.invalid');
  } catch {
    return null;
  }
  const isGeoDb = parsed.pathname.startsWith(PROXY_PATH) || parsed.host === geoDbHost();
  if (!isGeoDb || !parsed.search) return null;
  const questionMark = url.indexOf('?');
  return questionMark === -1 ? url : url.slice(0, questionMark);
}

type ScrubbableEvent = {
  request?: { url?: string; query_string?: unknown };
  breadcrumbs?: ScrubbableBreadcrumb[];
};
type ScrubbableBreadcrumb = { data?: Record<string, unknown> };

/** For Sentry's `beforeBreadcrumb`: a fetch or http breadcrumb to GeoDB keeps no query string. */
export function scrubGeoDbBreadcrumb<T extends ScrubbableBreadcrumb>(breadcrumb: T): T {
  const url = breadcrumb.data?.url;
  const stripped = typeof url === 'string' ? strippedGeoDbUrl(url) : null;
  if (stripped === null) return breadcrumb;
  const { 'http.query': _query, ...data } = breadcrumb.data!;
  return { ...breadcrumb, data: { ...data, url: stripped } };
}

/** For Sentry's `beforeSend`: an event raised while serving a GeoDB route keeps no query string. */
export function scrubGeoDbEvent<T extends ScrubbableEvent>(event: T): T {
  const url = event.request?.url;
  const stripped = typeof url === 'string' ? strippedGeoDbUrl(url) : null;
  if (stripped !== null) {
    const { query_string: _query, ...request } = event.request!;
    event.request = { ...request, url: stripped };
  }
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubGeoDbBreadcrumb);
  return event;
}
