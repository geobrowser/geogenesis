import { type GeoDbFailureOutcome, geoDbRouteTemplate, geoDbStatusOutcome, reportGeoDbFailure } from './report';
import type {
  GeoEntityResponse,
  GeoPublicScreen,
  GeoPublicSpaceSummary,
  GeoSearchResponse,
  GeoSpatialBucketsResponse,
  GeoTablePage,
} from './types';

export const DEFAULT_GEODB_API_ORIGIN = 'https://tables.geobrowser.io';
export const DEFAULT_GEODB_STORE_ID = 'fast';

/** Resolves the configured Geo Knowledge (GeoDB) API origin for server-side requests. */
export function getGeoDbApiOrigin(): string {
  const configured =
    process.env.GEO_KNOWLEDGE_API_URL?.trim() ||
    process.env.NEXT_PUBLIC_GEO_KNOWLEDGE_API_URL?.trim() ||
    DEFAULT_GEODB_API_ORIGIN;
  return configured.replace(/\/+$/, '');
}

/**
 * Builds the request URL for a GeoDB API path.
 *
 * Server components call the upstream Geo Knowledge API directly to avoid a self-hop;
 * browser callers go through `/api/geodb/*` so requests stay same-origin with no CORS friction.
 */
function buildGeoDbUrl(path: string, params?: Record<string, string | number | boolean | undefined>): string {
  const cleanPath = path.replace(/^\/+/, '');
  const base = typeof window === 'undefined' ? `${getGeoDbApiOrigin()}/api/${cleanPath}` : `/api/geodb/${cleanPath}`;
  if (!params) return base;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `${base}?${qs}` : base;
}

/**
 * A failed GeoDB call. `code` is the proxy's code when the browser went through `/api/geodb`,
 * `timeout` for our own deadline, and `http_error` or `network_error` otherwise.
 */
export class GeoDbRequestError extends Error {
  readonly status: number | null;
  readonly code: string;

  constructor(message: string, options: { status: number | null; code: string }) {
    super(message);
    this.name = 'GeoDbRequestError';
    this.status = options.status;
    this.code = options.code;
  }
}

async function readErrorCode(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { code?: unknown };
    return typeof body.code === 'string' ? body.code : 'http_error';
  } catch {
    return 'http_error';
  }
}

/** Server-side calls only: browser calls go through `/api/geodb`, which reports for itself. */
function reportServerFailure(url: string, outcome: GeoDbFailureOutcome | null, status: number | null = null) {
  if (!outcome || typeof window !== 'undefined') return;
  try {
    const { hostname, pathname } = new URL(url);
    reportGeoDbFailure({ host: hostname, route: geoDbRouteTemplate(pathname), outcome, status });
  } catch {
    // A relative or malformed URL has nothing useful to tag.
  }
}

async function requestGeoDbJson<T>(
  url: string,
  init?: RequestInit & { timeoutMs?: number; revalidate?: number }
): Promise<T> {
  const { timeoutMs = 12_000, revalidate, ...fetchInit } = init ?? {};
  const controller = new AbortController();
  const externalSignal = fetchInit.signal;

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('GeoDB API request timed out'));
  }, timeoutMs);
  try {
    const nextOptions =
      typeof window === 'undefined' && revalidate !== undefined ? { next: { revalidate } } : undefined;
    let response: Response;
    try {
      response = await fetch(url, {
        ...fetchInit,
        ...nextOptions,
        headers: {
          Accept: 'application/json',
          ...fetchInit.headers,
        },
        signal: controller.signal,
      });
    } catch (error) {
      // A caller's own abort stays an abort, so callers can keep ignoring it.
      if (!timedOut && externalSignal?.aborted) throw error;
      reportServerFailure(url, timedOut ? 'timeout' : 'network');
      throw new GeoDbRequestError(timedOut ? `GeoDB API timed out for ${url}` : `GeoDB API unreachable for ${url}`, {
        status: null,
        code: timedOut ? 'timeout' : 'network_error',
      });
    }
    if (!response.ok) {
      reportServerFailure(url, geoDbStatusOutcome(response.status), response.status);
      throw new GeoDbRequestError(`GeoDB API error ${response.status} for ${url}`, {
        status: response.status,
        code: await readErrorCode(response),
      });
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export interface FetchGeoDbSpacesOptions {
  storeId?: string;
  signal?: AbortSignal;
  revalidate?: number;
  /** Abort after this many ms (default 12 s). */
  timeoutMs?: number;
}

/** Lists all public spaces registered in the GeoDB Knowledge API (including parentId & hierarchyRank). */
export async function fetchGeoDbSpaces(options: FetchGeoDbSpacesOptions = {}): Promise<GeoPublicSpaceSummary[]> {
  const url = buildGeoDbUrl('spaces', {
    store: options.storeId ?? DEFAULT_GEODB_STORE_ID,
  });
  const payload = await requestGeoDbJson<GeoPublicSpaceSummary[] | { spaces?: GeoPublicSpaceSummary[] }>(url, {
    signal: options.signal,
    revalidate: options.revalidate,
    timeoutMs: options.timeoutMs,
  });
  if (Array.isArray(payload)) return payload;
  return payload.spaces ?? [];
}

export interface FetchGeoDbScreenOptions {
  storeId?: string;
  typeId?: string;
  reading?: string;
  spaces?: readonly string[];
  signal?: AbortSignal;
  revalidate?: number;
  /** Abort after this many ms (default 12 s). */
  timeoutMs?: number;
}

/** Fetches a public space's schema, subspace hierarchy, and initial rows in one round trip. */
export function fetchGeoDbScreen(spaceId: string, options: FetchGeoDbScreenOptions = {}): Promise<GeoPublicScreen> {
  const url = buildGeoDbUrl(`spaces/${spaceId}/screen`, {
    store: options.storeId ?? DEFAULT_GEODB_STORE_ID,
    type: options.typeId,
    reading: options.reading,
    spaces: options.spaces?.length ? options.spaces.join(',') : undefined,
  });
  return requestGeoDbJson<GeoPublicScreen>(url, {
    signal: options.signal,
    revalidate: options.revalidate,
    timeoutMs: options.timeoutMs,
  });
}

export interface FetchGeoDbRowsOptions {
  storeId?: string;
  typeId: string;
  properties: readonly string[];
  subspaces?: boolean;
  spaces?: readonly string[];
  subspace?: string;
  pageSize?: number;
  cursor?: string;
  reading?: string;
  where?: string;
  order?: string;
  bbox?: string;
  signal?: AbortSignal;
  revalidate?: number;
  /** Abort after this many ms (default 12 s). */
  timeoutMs?: number;
}

/** Fetches typed entity rows for a space (optionally composing descendant subspaces or explicit spaces). */
export function fetchGeoDbRows(spaceId: string, options: FetchGeoDbRowsOptions): Promise<GeoTablePage> {
  const store = options.storeId ?? DEFAULT_GEODB_STORE_ID;
  const queryParams: Record<string, string | number | undefined> = {
    store,
    type: options.typeId,
    properties: options.properties.join(','),
    subspaces: options.subspaces ? '1' : undefined,
    spaces: options.spaces?.length ? options.spaces.join(',') : undefined,
    subspace: options.subspace,
    pageSize: options.pageSize,
    cursor: options.cursor,
    reading: options.reading,
    where: options.where,
    order: options.order,
    bbox: options.bbox,
  };

  // Use POST when multi-space or cursor payloads could grow large; otherwise GET allows Next caching.
  if (options.cursor || (options.spaces && options.spaces.length > 3)) {
    const url = buildGeoDbUrl(`spaces/${spaceId}/rows`, { store });
    return requestGeoDbJson<GeoTablePage>(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(queryParams),
      signal: options.signal,
      timeoutMs: options.timeoutMs,
    });
  }

  const url = buildGeoDbUrl(`spaces/${spaceId}/rows`, queryParams);
  return requestGeoDbJson<GeoTablePage>(url, {
    signal: options.signal,
    revalidate: options.revalidate,
    timeoutMs: options.timeoutMs,
  });
}

export interface FetchGeoDbEntityOptions {
  storeId?: string;
  detail?: boolean;
  subspaces?: boolean;
  spaces?: readonly string[];
  reading?: string;
  signal?: AbortSignal;
  revalidate?: number;
  /** Abort after this many ms (default 12 s). */
  timeoutMs?: number;
}

/** Fetches all statements (plus optional backlinks, property labels & source spaces) for one entity. */
export function fetchGeoDbEntity(
  spaceId: string,
  entityId: string,
  options: FetchGeoDbEntityOptions = {}
): Promise<GeoEntityResponse> {
  const url = buildGeoDbUrl(`spaces/${spaceId}/entity`, {
    store: options.storeId ?? DEFAULT_GEODB_STORE_ID,
    id: entityId,
    detail: options.detail ? '1' : undefined,
    subspaces: options.subspaces ? '1' : undefined,
    spaces: options.spaces?.length ? options.spaces.join(',') : undefined,
    reading: options.reading,
  });
  return requestGeoDbJson<GeoEntityResponse>(url, {
    signal: options.signal,
    revalidate: options.revalidate,
    timeoutMs: options.timeoutMs,
  });
}

export interface SearchGeoDbOptions {
  query: string;
  spaceId?: string;
  storeId?: string;
  mode?: 'combined' | 'bm25' | 'typeahead' | 'hybrid';
  limit?: number;
  signal?: AbortSignal;
}

/** Executes full-text / typeahead search against the Geo Knowledge API. */
export function searchGeoDb(options: SearchGeoDbOptions): Promise<GeoSearchResponse> {
  const url = buildGeoDbUrl('search', {
    query: options.query,
    space: options.spaceId,
    store: options.storeId ?? DEFAULT_GEODB_STORE_ID,
    mode: options.mode ?? 'combined',
    limit: options.limit ?? 12,
  });
  return requestGeoDbJson<GeoSearchResponse>(url, {
    signal: options.signal,
  });
}

export interface FetchGeoDbSpatialBucketsOptions {
  storeId?: string;
  typeId?: string;
  propId: string;
  zoom: number;
  lonMin: number;
  latMin: number;
  lonMax: number;
  latMax: number;
  limit?: number;
  signal?: AbortSignal;
}

/** Fetches server-side spatial density buckets for a geographic property. */
export function fetchGeoDbSpatialBuckets(
  spaceId: string,
  options: FetchGeoDbSpatialBucketsOptions
): Promise<GeoSpatialBucketsResponse> {
  const url = buildGeoDbUrl(`spaces/${spaceId}/spatial-buckets`, {
    store: options.storeId ?? DEFAULT_GEODB_STORE_ID,
    type: options.typeId,
    prop: options.propId,
    zoom: options.zoom,
    lonMin: options.lonMin,
    latMin: options.latMin,
    lonMax: options.lonMax,
    latMax: options.latMax,
    limit: options.limit,
  });
  return requestGeoDbJson<GeoSpatialBucketsResponse>(url, {
    signal: options.signal,
  });
}
