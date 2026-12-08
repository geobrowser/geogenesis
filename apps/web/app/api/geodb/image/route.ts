import { NextRequest, NextResponse } from 'next/server';

import { TESTER_CACHE_CONTROL, geoDbProxyAccess, ipRetryAfter } from '../guard';
import { geoDbImageIpLimit } from '../rate-limit';
import { capStream } from './cap-stream';

const ALLOWED_IMAGE_HOSTS = new Set([
  'commons.wikimedia.org',
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
  'ipfs.io',
  'gateway.pinata.cloud',
]);

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 12_000;
const CACHE_CONTROL = 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800';

// Raster only: an SVG from a public IPFS gateway could carry script and runs on our origin.
const ALLOWED_CONTENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);

function isAllowedImageUrl(url: URL): boolean {
  return url.protocol === 'https:' && ALLOWED_IMAGE_HOSTS.has(url.hostname);
}

type FetchResult = { ok: true; response: Response } | { ok: false; status: number };

/** Follows redirects by hand so every hop is checked against the host allowlist. */
async function fetchAllowedImage(start: URL, signal: AbortSignal): Promise<FetchResult> {
  let target = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(target.toString(), {
      headers: {
        'User-Agent': 'GeoBrowser/1.0 (https://geobrowser.io; travel-images)',
        Accept: 'image/avif,image/webp,image/jpeg,image/png,*/*;q=0.8',
      },
      redirect: 'manual',
      signal,
    });

    if (response.status < 300 || response.status >= 400) return { ok: true, response };

    await response.body?.cancel().catch(() => {});
    const location = response.headers.get('location');
    if (!location) return { ok: false, status: 502 };
    let next: URL;
    try {
      next = new URL(location, target);
    } catch {
      return { ok: false, status: 502 };
    }
    if (!isAllowedImageUrl(next)) return { ok: false, status: 403 };
    target = next;
  }
  return { ok: false, status: 508 };
}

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

  try {
    const result = await fetchAllowedImage(target, AbortSignal.timeout(FETCH_TIMEOUT_MS));
    if (!result.ok) {
      return new NextResponse(null, { status: result.status === 403 ? 403 : 502 });
    }
    const upstream = result.response;

    if (!upstream.ok || !upstream.body) {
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
  } catch {
    return new NextResponse(null, { status: 502 });
  }
}
