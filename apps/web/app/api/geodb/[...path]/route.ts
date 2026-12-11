import { NextRequest, NextResponse } from 'next/server';

import { getGeoDbApiOrigin } from '~/core/io/geodb/client';
import {
  type GeoDbFailureOutcome,
  geoDbRouteTemplate,
  geoDbStatusOutcome,
  reportGeoDbFailure,
} from '~/core/io/geodb/report';

import { isSameOrigin } from '../../same-origin';
import { TESTER_CACHE_CONTROL, geoDbProxyAccess, ipRetryAfter } from '../guard';
import {
  type GeoDbProxyErrorCode,
  MAX_POST_BODY_BYTES,
  type ProxyRoute,
  matchProxyRoute,
  validateQuery,
  validateRowsBody,
} from '../proxy-params';
import { geoDbRowsIpLimit } from '../rate-limit';

const UPSTREAM_TIMEOUT_MS = 15_000;

function proxyError(status: number, code: GeoDbProxyErrorCode, error: string, headers?: Record<string, string>) {
  return NextResponse.json({ error, code }, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function limitIp(request: NextRequest): Promise<NextResponse | null> {
  const retryAfter = await ipRetryAfter(geoDbRowsIpLimit, request);
  if (retryAfter === null) return null;
  return proxyError(429, 'rate_limited', 'Rate limit exceeded.', { 'Retry-After': String(retryAfter) });
}

async function guardPost(request: NextRequest): Promise<NextResponse | null> {
  if (!isSameOrigin(request)) return proxyError(403, 'forbidden', 'Forbidden');
  return limitIp(request);
}

async function readJsonBody(request: NextRequest): Promise<{ ok: true; body: unknown } | { ok: false }> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_POST_BODY_BYTES) return { ok: false };
  const text = await request.text();
  if (text.length > MAX_POST_BODY_BYTES) return { ok: false };
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

async function forward(
  route: ProxyRoute,
  method: 'GET' | 'POST',
  query: Record<string, string>,
  access: 'open' | 'tester',
  body?: Record<string, string | number>
) {
  const path = route.kind === 'rows' ? `spaces/${route.spaceId}/rows` : 'search';
  const qs = new URLSearchParams(query).toString();
  const upstreamUrl = `${getGeoDbApiOrigin()}/api/${path}${qs ? `?${qs}` : ''}`;
  const report = (outcome: GeoDbFailureOutcome | null, status: number | null = null) => {
    if (outcome)
      reportGeoDbFailure({
        host: new URL(upstreamUrl).hostname,
        route: `proxy/${geoDbRouteTemplate(path)}`,
        outcome,
        status,
      });
  };

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    report(isTimeout(error) ? 'timeout' : 'network');
    if (isTimeout(error)) return proxyError(504, 'upstream_timeout', 'GeoDB did not respond in time');
    return proxyError(502, 'upstream_error', 'GeoDB upstream request failed');
  }

  if (!upstream.ok) {
    report(geoDbStatusOutcome(upstream.status), upstream.status);
    await upstream.body?.cancel().catch(() => {});
    // A 4xx is GeoDB refusing what we sent; keep the status. Anything else is GeoDB failing.
    if (upstream.status >= 400 && upstream.status < 500 && upstream.status !== 429) {
      return proxyError(upstream.status, 'upstream_rejected', `GeoDB refused the request (${upstream.status})`);
    }
    return proxyError(502, 'upstream_error', `GeoDB returned ${upstream.status}`);
  }

  let payload: string;
  try {
    payload = await upstream.text();
  } catch (error) {
    report(isTimeout(error) ? 'timeout' : 'network');
    if (isTimeout(error)) return proxyError(504, 'upstream_timeout', 'GeoDB did not respond in time');
    return proxyError(502, 'upstream_error', 'GeoDB response could not be read');
  }

  return new NextResponse(payload, {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control':
        method === 'POST'
          ? 'no-store'
          : access === 'tester'
            ? TESTER_CACHE_CONTROL
            : 'public, s-maxage=30, stale-while-revalidate=120',
    },
  });
}

export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const access = geoDbProxyAccess(request);
  if (access === 'closed') return proxyError(404, 'not_found', 'Not found');

  const { path } = await context.params;
  const route = matchProxyRoute(path, 'GET');
  if (!route) return proxyError(404, 'not_found', 'Unsupported GeoDB API route');

  const query = validateQuery(route, request.nextUrl.searchParams);
  if (!query.ok) return proxyError(400, 'bad_request', query.error);

  // Open GETs are CDN-cached; a tester's are private, so each one reaches GeoDB.
  if (access === 'tester') {
    const limited = await limitIp(request);
    if (limited) return limited;
  }

  return forward(route, 'GET', query.params, access);
}

export async function POST(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const access = geoDbProxyAccess(request);
  if (access === 'closed') return proxyError(404, 'not_found', 'Not found');

  const { path } = await context.params;
  const route = matchProxyRoute(path, 'POST');
  if (!route || route.kind !== 'rows') return proxyError(404, 'not_found', 'Unsupported GeoDB API route');

  const blocked = await guardPost(request);
  if (blocked) return blocked;

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return proxyError(400, 'bad_request', 'Body must be JSON under 16 KB');

  const validated = validateRowsBody(parsed.body, request.nextUrl.searchParams);
  if (!validated.ok) return proxyError(400, 'bad_request', validated.error);

  const { store, ...rest } = validated.params;
  const body: Record<string, string | number> = { ...rest };
  if (store) body.store = store;
  if (rest.pageSize) body.pageSize = Number(rest.pageSize);

  return forward(route, 'POST', store ? { store } : {}, access, body);
}
