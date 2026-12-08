import { NextRequest, NextResponse } from 'next/server';

const ALLOWED_IMAGE_HOSTS = new Set([
  'commons.wikimedia.org',
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
  'ipfs.io',
  'gateway.pinata.cloud',
]);

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/**
 * Cached, host-allowlisted image proxy for Wikimedia Commons & IPFS knowledge graph thumbnails.
 *
 * Supplies a Wikimedia-compliant `User-Agent` and long cache headers so browsers don't hit
 * hotlink throttling or anonymous rate limits on gallery scrolls.
 */
export async function GET(request: NextRequest) {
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

  if ((target.protocol !== 'https:' && target.protocol !== 'http:') || !ALLOWED_IMAGE_HOSTS.has(target.hostname)) {
    return NextResponse.json({ error: 'Image host not allowed' }, { status: 403 });
  }

  try {
    const upstream = await fetch(target.toString(), {
      headers: {
        'User-Agent': 'GeoBrowser/1.0 (https://geobrowser.io; travel-images)',
        Accept: 'image/avif,image/webp,image/jpeg,image/png,*/*;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(12_000),
    });

    if (!upstream.ok) {
      return new NextResponse(null, { status: upstream.status === 404 ? 404 : 502 });
    }

    const contentType = upstream.headers.get('content-type') ?? 'image/jpeg';
    if (!contentType.startsWith('image/')) {
      return new NextResponse(null, { status: 415 });
    }

    const buffer = await upstream.arrayBuffer();
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
      return new NextResponse(null, { status: 502 });
    }

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
      },
    });
  } catch {
    return new NextResponse(null, { status: 502 });
  }
}
