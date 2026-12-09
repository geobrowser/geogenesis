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
  if (!isGeoDbUrl(url) || !url.includes('?')) return null;
  return withoutQuery(url);
}

function isGeoDbUrl(url: string): boolean {
  try {
    const parsed = new URL(url, 'http://relative.invalid');
    return parsed.pathname.startsWith(PROXY_PATH) || parsed.host === geoDbHost();
  } catch {
    return false;
  }
}

const withoutQuery = (url: string) => url.split('?')[0]!;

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

// Span attributes that hold a URL or its query (OpenTelemetry and older http semantic names).
const SPAN_URL_KEYS = ['url.full', 'http.url', 'http.target', 'url'] as const;
const SPAN_QUERY_KEYS = ['url.query', 'http.query'] as const;
const SPAN_HOST_KEYS = ['server.address', 'net.peer.name', 'http.host'] as const;

type SpanData = Record<string, unknown>;
type ScrubbableSpan = { data?: SpanData; description?: string };
type ScrubbableTransaction = ScrubbableEvent & {
  contexts?: { trace?: ScrubbableSpan };
  spans?: ScrubbableSpan[];
};

function isGeoDbSpan(data: SpanData, description?: string): boolean {
  const host = geoDbHost();
  if (SPAN_HOST_KEYS.some(key => data[key] === host)) return true;
  if (typeof data['url.path'] === 'string' && data['url.path'].startsWith(PROXY_PATH)) return true;
  const urls = [...SPAN_URL_KEYS.map(key => data[key]), description?.split(' ')[1]];
  return urls.some(url => typeof url === 'string' && isGeoDbUrl(url));
}

/** A span to a GeoDB route or the GeoDB API without query strings in its attributes or description. */
function scrubGeoDbSpan<T extends ScrubbableSpan>(span: T): T {
  const data = span.data ?? {};
  if (!isGeoDbSpan(data, span.description)) return span;
  const scrubbed: SpanData = { ...data };
  for (const key of SPAN_QUERY_KEYS) delete scrubbed[key];
  for (const key of SPAN_URL_KEYS) {
    const value = scrubbed[key];
    if (typeof value === 'string') scrubbed[key] = withoutQuery(value);
  }
  return {
    ...span,
    ...(span.data ? { data: scrubbed } : {}),
    ...(span.description ? { description: withoutQuery(span.description) } : {}),
  };
}

/** For Sentry's `beforeSendTransaction`: sampled traces keep no GeoDB query strings either. */
export function scrubGeoDbTransaction<T extends ScrubbableTransaction>(event: T): T {
  scrubGeoDbEvent(event);
  if (event.contexts?.trace) event.contexts.trace = scrubGeoDbSpan(event.contexts.trace);
  if (event.spans) event.spans = event.spans.map(scrubGeoDbSpan);
  return event;
}
