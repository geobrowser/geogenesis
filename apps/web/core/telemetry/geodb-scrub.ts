import { getGeoDbApiOrigin } from '~/core/io/geodb/origin';

// GeoDB query strings can hold what a reader typed into search, so Sentry never keeps them.
const PROXY_PATH = '/api/geodb/';

// Keys Sentry uses for a URL, a host or a query across requests, breadcrumbs and spans (Node,
// browser, OpenTelemetry). Shapes differ: some keep the query in the URL, some only beside it.
const URL_KEYS = ['url', 'url.full', 'http.url', 'http.target'] as const;
const HOST_KEYS = ['server.address', 'net.peer.name', 'http.host'] as const;
const QUERY_KEYS = ['query_string', 'http.query', 'http.fragment', 'url.query'] as const;

type DataBag = Record<string, unknown>;

function geoDbHostname(): string | null {
  try {
    return new URL(getGeoDbApiOrigin()).hostname;
  } catch {
    return null;
  }
}

function isGeoDbUrl(url: string, hostname: string | null): boolean {
  try {
    const parsed = new URL(url, 'http://relative.invalid');
    return parsed.pathname.startsWith(PROXY_PATH) || parsed.hostname === hostname;
  } catch {
    return false;
  }
}

const withoutQuery = (url: string) => url.split(/[?#]/, 1)[0]!;

function isGeoDbBag(bag: DataBag, description?: string): boolean {
  const hostname = geoDbHostname();
  if (HOST_KEYS.some(key => bag[key] === hostname)) return true;
  const path = bag['url.path'];
  if (typeof path === 'string' && path.startsWith(PROXY_PATH)) return true;
  const urls = [...URL_KEYS.map(key => bag[key]), description?.split(' ')[1]];
  return urls.some(url => typeof url === 'string' && isGeoDbUrl(url, hostname));
}

/**
 * `bag` without query data when it describes a GeoDB proxy route or the GeoDB API: query keys
 * deleted and URLs cut at `?`/`#`, however the SDK shaped it. Other bags come back as they are.
 */
export function scrubGeoDbData<T extends object>(bag: T, description?: string): T {
  if (!isGeoDbBag(bag as DataBag, description)) return bag;
  const scrubbed: DataBag = { ...(bag as DataBag) };
  for (const key of QUERY_KEYS) delete scrubbed[key];
  for (const key of URL_KEYS) {
    const value = scrubbed[key];
    if (typeof value === 'string') scrubbed[key] = withoutQuery(value);
  }
  return scrubbed as T;
}

type Breadcrumb = { data?: object };
type Span = { data?: object; description?: string };
type ScrubbableEvent = {
  request?: object;
  breadcrumbs?: Breadcrumb[];
  contexts?: { trace?: Span };
  spans?: Span[];
};

function scrubSpan<T extends Span>(span: T): T {
  if (!isGeoDbBag((span.data ?? {}) as DataBag, span.description)) return span;
  return {
    ...span,
    ...(span.data ? { data: scrubGeoDbData(span.data, span.description) } : {}),
    ...(span.description ? { description: withoutQuery(span.description) } : {}),
  };
}

/** For Sentry's `beforeBreadcrumb`. */
export function scrubGeoDbBreadcrumb<T extends Breadcrumb>(breadcrumb: T): T {
  return breadcrumb.data ? { ...breadcrumb, data: scrubGeoDbData(breadcrumb.data) } : breadcrumb;
}

/** For Sentry's `beforeSend` and `beforeSendTransaction`: request, breadcrumbs and spans. */
export function scrubGeoDbEvent<T extends ScrubbableEvent>(event: T): T {
  if (event.request) event.request = scrubGeoDbData(event.request);
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubGeoDbBreadcrumb);
  if (event.contexts?.trace) event.contexts.trace = scrubSpan(event.contexts.trace);
  if (event.spans) event.spans = event.spans.map(scrubSpan);
  return event;
}
