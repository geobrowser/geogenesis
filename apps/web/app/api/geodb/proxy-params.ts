/**
 * The browser's GeoDB calls (`core/io/geodb/client.ts`): rows and search. Server components call
 * GeoDB directly. Params outside this shape are refused, not forwarded.
 */

export const HEX32 = /^[0-9a-f]{32}$/;
const STORE = /^[a-z0-9_-]{1,32}$/;

export const MAX_PAGE_SIZE = 50;
export const MAX_SPACE_IDS = 40;
export const MAX_PROPERTY_IDS = 32;
export const MAX_SEARCH_LIMIT = 25;
export const MAX_SEARCH_QUERY_CHARS = 200;
// GeoDB readings (~600) and cursors (~750) are lowercase hex; the 16 KB body cap bounds them too.
const HEX_TOKEN = /^[0-9a-f]{1,8192}$/;
export const MAX_POST_BODY_BYTES = 16 * 1024;

const SEARCH_MODES = new Set(['combined', 'bm25', 'typeahead', 'hybrid']);

/** Codes the proxy returns as `{ error, code }`; the client surfaces them on `GeoDbRequestError`. */
export type GeoDbProxyErrorCode =
  | 'bad_request'
  | 'not_found'
  | 'forbidden'
  | 'rate_limited'
  | 'upstream_rejected'
  | 'upstream_error'
  | 'upstream_timeout';

export type ProxyRoute = { kind: 'rows'; spaceId: string } | { kind: 'search' };

export type Validated = { ok: true; params: Record<string, string> } | { ok: false; error: string };

export function matchProxyRoute(segments: readonly string[], method: 'GET' | 'POST'): ProxyRoute | null {
  if (method === 'GET' && segments.length === 1 && segments[0] === 'search') return { kind: 'search' };
  if (segments.length === 3 && segments[0] === 'spaces' && HEX32.test(segments[1] ?? '') && segments[2] === 'rows') {
    return { kind: 'rows', spaceId: segments[1]! };
  }
  return null;
}

type Check = (value: string) => string | null;

function hexList(max: number, name: string): Check {
  return value => {
    const ids = value.split(',');
    if (ids.length > max) return `${name} allows at most ${max} ids`;
    return ids.every(id => HEX32.test(id)) ? null : `${name} must be 32-hex ids`;
  };
}

function intInRange(min: number, max: number, name: string): Check {
  return value => {
    if (!/^\d{1,4}$/.test(value)) return `${name} must be an integer`;
    const n = Number(value);
    return n >= min && n <= max ? null : `${name} must be between ${min} and ${max}`;
  };
}

function maxChars(max: number, name: string): Check {
  return value => (value.length > 0 && value.length <= max ? null : `${name} must be 1-${max} characters`);
}

const hexToken =
  (name: string): Check =>
  value =>
    HEX_TOKEN.test(value) ? null : `${name} must be lowercase hex`;
const hex =
  (name: string): Check =>
  value =>
    HEX32.test(value) ? null : `${name} must be a 32-hex id`;
const store: Check = value => (STORE.test(value) ? null : 'store is invalid');

const ROWS_PARAMS: Record<string, Check> = {
  store,
  type: hex('type'),
  properties: hexList(MAX_PROPERTY_IDS, 'properties'),
  subspaces: value => (value === '1' ? null : 'subspaces must be 1'),
  spaces: hexList(MAX_SPACE_IDS, 'spaces'),
  subspace: hex('subspace'),
  pageSize: intInRange(1, MAX_PAGE_SIZE, 'pageSize'),
  cursor: hexToken('cursor'),
  reading: hexToken('reading'),
};

const SEARCH_PARAMS: Record<string, Check> = {
  query: maxChars(MAX_SEARCH_QUERY_CHARS, 'query'),
  space: hex('space'),
  store,
  mode: value => (SEARCH_MODES.has(value) ? null : 'mode is invalid'),
  limit: intInRange(1, MAX_SEARCH_LIMIT, 'limit'),
};

function validate(entries: Iterable<[string, unknown]>, rules: Record<string, Check>): Validated {
  const params: Record<string, string> = {};
  for (const [key, raw] of entries) {
    const check = rules[key];
    if (!check) return { ok: false, error: `Unsupported parameter: ${key}` };
    if (key in params) return { ok: false, error: `Repeated parameter: ${key}` };
    if (typeof raw !== 'string' && typeof raw !== 'number') return { ok: false, error: `${key} is invalid` };
    const value = String(raw);
    const error = check(value);
    if (error) return { ok: false, error };
    params[key] = value;
  }
  return { ok: true, params };
}

export function validateQuery(route: ProxyRoute, search: URLSearchParams): Validated {
  const result = validate(search.entries(), route.kind === 'rows' ? ROWS_PARAMS : SEARCH_PARAMS);
  if (result.ok && route.kind === 'rows' && !result.params.type) return { ok: false, error: 'type is required' };
  if (result.ok && route.kind === 'search' && !result.params.query) return { ok: false, error: 'query is required' };
  return result;
}

/** The POST rows body: the same params as a GET, as a JSON object. `store` may also be in the query. */
export function validateRowsBody(body: unknown, search: URLSearchParams): Validated {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return { ok: false, error: 'Body must be a JSON object' };
  const fromQuery = validate(search.entries(), { store });
  if (!fromQuery.ok) return fromQuery;
  const fromBody = validate(
    Object.entries(body).filter(([, value]) => value !== null && value !== undefined),
    ROWS_PARAMS
  );
  if (!fromBody.ok) return fromBody;
  if (!fromBody.params.type) return { ok: false, error: 'type is required' };
  return { ok: true, params: { ...fromQuery.params, ...fromBody.params } };
}
