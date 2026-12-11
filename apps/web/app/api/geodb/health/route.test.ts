import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const reportGeoDbFailure = vi.hoisted(() => vi.fn());
vi.mock('~/core/io/geodb/report', async importOriginal => ({
  ...(await importOriginal<object>()),
  reportGeoDbFailure,
}));

const { GET } = await import('./route');

const request = (search = '') => new NextRequest(`https://www.geobrowser.io/api/geodb/health${search}`);

beforeEach(() => reportGeoDbFailure.mockReset());
afterEach(() => vi.unstubAllGlobals());

describe('GET /api/geodb/health', () => {
  it('is 200 and CDN-cached when GeoDB says ok', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true, spaces: 323 }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await GET(request());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: 200 });
    expect(res.headers.get('cache-control')).toBe('public, s-maxage=60');
    expect(String(fetchMock.mock.calls[0]![0])).toBe('https://tables.geobrowser.io/api/health');
    expect(reportGeoDbFailure).not.toHaveBeenCalled();
  });

  it('redirects a query string to the bare path without calling GeoDB', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await GET(request('?x=123'));
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('https://www.geobrowser.io/api/geodb/health');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is 503 and reported when GeoDB is unhealthy, erroring or slow', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ok: false })));
    expect((await GET(request())).status).toBe(503);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 502 })));
    expect((await GET(request())).status).toBe(503);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Object.assign(new Error('slow'), { name: 'TimeoutError' })));
    const slow = await GET(request());
    expect(slow.status).toBe(503);
    expect(slow.headers.get('cache-control')).toBe('public, s-maxage=15');
    expect(reportGeoDbFailure.mock.calls.map(([failure]) => failure.outcome)).toEqual(['5xx', '5xx', 'timeout']);
  });
});
