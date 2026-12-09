import { type NextRequest, NextResponse } from 'next/server';

import { getGeoDbApiOrigin } from '~/core/io/geodb/client';
import { geoDbStatusOutcome, reportGeoDbFailure } from '~/core/io/geodb/report';

export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 5_000;
// CDN-shared, so a monitor and anyone else cost at most one upstream check a minute per region.
const HEALTHY_CACHE = 'public, s-maxage=60';
const UNHEALTHY_CACHE = 'public, s-maxage=15';

/**
 * Whether this deployment can reach the GeoDB API: GeoDB's own `/api/health`, from here, with our
 * configured origin. 200 when healthy, 503 otherwise; built for an uptime monitor to poll.
 * A query string is redirected away first, so it can't bypass the CDN cache and reach GeoDB.
 */
export async function GET(request: NextRequest) {
  if (request.nextUrl.search) {
    return NextResponse.redirect(new URL(request.nextUrl.pathname, request.nextUrl.origin), {
      status: 308,
      headers: { 'Cache-Control': 'public, s-maxage=86400' },
    });
  }
  const url = new URL('/api/health', getGeoDbApiOrigin());
  const started = Date.now();
  let ok = false;
  let status: number | null = null;
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
    status = response.status;
    const body = (await response.json().catch(() => null)) as { ok?: unknown } | null;
    ok = response.ok && body?.ok === true;
    if (!ok)
      reportGeoDbFailure({
        host: url.hostname,
        route: 'api/health',
        outcome: geoDbStatusOutcome(status) ?? '5xx',
        status,
      });
  } catch (error) {
    const outcome = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network';
    reportGeoDbFailure({ host: url.hostname, route: 'api/health', outcome });
  }
  return NextResponse.json(
    { ok, status, latencyMs: Date.now() - started },
    { status: ok ? 200 : 503, headers: { 'Cache-Control': ok ? HEALTHY_CACHE : UNHEALTHY_CACHE } }
  );
}
