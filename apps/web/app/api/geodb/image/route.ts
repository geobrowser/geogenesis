import { NextRequest, NextResponse } from 'next/server';

import {
  ALLOWED_CONTENT_TYPES,
  MAX_IMAGE_BYTES,
  fetchAllowedImage,
  isAllowedImageUrl,
} from '~/core/io/geodb/allowed-image';
import { capStream } from '~/core/io/geodb/cap-stream';
import { type GeoDbFailureOutcome, geoDbStatusOutcome, reportGeoDbFailure } from '~/core/io/geodb/report';

import { TESTER_CACHE_CONTROL, geoDbProxyAccess, ipRetryAfter } from '../guard';
import { geoDbImageIpLimit } from '../rate-limit';

const FETCH_TIMEOUT_MS = 12_000;
const CACHE_CONTROL = 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800';

/**
 * Cached, host-allowlisted image proxy for Wikimedia Commons & IPFS knowledge graph thumbnails.
 *
 * Supplies a Wikimedia-compliant `User-Agent` and long cache headers so browsers don't hit
 * hotlink throttling or anonymous rate limits on gallery scrolls.
 */
export async function GET(request: NextRequest) {
  const access = geoDbProxyAccess(request);
  if (access === 'closed') return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });

  const rawUrl = request.nextUrl.searchParams.get('url');
  if (!rawUrl) {
    return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 });
  }

  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return NextResponse.json({ error: 'Invalid url parameter' }, { status: 400 });
  }

  if (!isAllowedImageUrl(target)) {
    return NextResponse.json({ error: 'Image host not allowed' }, { status: 403 });
  }

  const retryAfter = await ipRetryAfter(geoDbImageIpLimit, request);
  if (retryAfter !== null) {
    return new NextResponse(null, {
      status: 429,
      headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' },
    });
  }

  const report = (outcome: GeoDbFailureOutcome | null, status: number | null = null) => {
    if (outcome) reportGeoDbFailure({ host: target.hostname, route: 'proxy/image', outcome, status });
  };

  try {
    const result = await fetchAllowedImage(target, AbortSignal.timeout(FETCH_TIMEOUT_MS));
    if (!result.ok) {
      return new NextResponse(null, { status: result.status === 403 ? 403 : 502 });
    }
    const upstream = result.response;

    if (!upstream.ok || !upstream.body) {
      if (!upstream.ok) report(geoDbStatusOutcome(upstream.status), upstream.status);
      await upstream.body?.cancel().catch(() => {});
      return new NextResponse(null, { status: upstream.status === 404 ? 404 : 502 });
    }

    const contentType = (upstream.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
      await upstream.body.cancel().catch(() => {});
      return new NextResponse(null, { status: 415 });
    }

    const declaredLength = upstream.headers.get('content-length');
    if (declaredLength !== null) {
      const length = Number(declaredLength);
      if (!Number.isFinite(length) || length <= 0 || length > MAX_IMAGE_BYTES) {
        await upstream.body.cancel().catch(() => {});
        return new NextResponse(null, { status: 502 });
      }
    }

    // No Content-Length: fetch may have decoded a compressed body, so the upstream length can be wrong.
    return new NextResponse(capStream(upstream.body, MAX_IMAGE_BYTES), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': access === 'tester' ? TESTER_CACHE_CONTROL : CACHE_CONTROL,
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    report(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network');
    return new NextResponse(null, { status: 502 });
  }
}
