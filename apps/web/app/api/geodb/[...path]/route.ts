import { NextRequest, NextResponse } from 'next/server';

import { getGeoDbApiOrigin } from '~/core/io/geodb/client';

const HEX32 = /^[0-9a-f]{32}$/;

const ALLOWED_SPACE_SUBROUTES = new Set([
  'screen',
  'rows',
  'schema',
  'entity',
  'related',
  'spatial-buckets',
]);

function isAllowedGetPath(segments: string[]): boolean {
  if (segments.length === 1 && (segments[0] === 'search' || segments[0] === 'spaces')) {
    return true;
  }
  if (
    segments.length === 3 &&
    segments[0] === 'spaces' &&
    HEX32.test(segments[1] ?? '') &&
    ALLOWED_SPACE_SUBROUTES.has(segments[2] ?? '')
  ) {
    return true;
  }
  return false;
}

function isAllowedPostPath(segments: string[]): boolean {
  return segments.length === 3 && segments[0] === 'spaces' && HEX32.test(segments[1] ?? '') && segments[2] === 'rows';
}

async function proxyToGeoDb(request: NextRequest, segments: string[], method: 'GET' | 'POST') {
  const upstreamOrigin = getGeoDbApiOrigin();
  const qs = request.nextUrl.searchParams.toString();
  const upstreamUrl = `${upstreamOrigin}/api/${segments.join('/')}${qs ? `?${qs}` : ''}`;

  try {
    const body = method === 'POST' ? await request.text() : undefined;
    const upstream = await fetch(upstreamUrl, {
      method,
      headers: {
        Accept: 'application/json',
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
      signal: AbortSignal.timeout(15_000),
    });

    const payload = await upstream.text();
    return new NextResponse(payload, {
      status: upstream.status,
      headers: {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
        'Cache-Control': method === 'GET' ? 'public, s-maxage=30, stale-while-revalidate=120' : 'no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'GeoDB upstream request failed' }, { status: 502 });
  }
}

export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  if (!isAllowedGetPath(path)) {
    return NextResponse.json({ error: 'Unsupported GeoDB API route' }, { status: 404 });
  }
  return proxyToGeoDb(request, path, 'GET');
}

export async function POST(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  if (!isAllowedPostPath(path)) {
    return NextResponse.json({ error: 'Unsupported GeoDB API route' }, { status: 404 });
  }
  return proxyToGeoDb(request, path, 'POST');
}
