import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const limitMock = vi.fn<(id: string) => Promise<{ success: boolean; reset: number }>>();
vi.mock('../rate-limit', () => ({ geoDbRowsIpLimit: { limit: (id: string) => limitMock(id) } }));

const reportGeoDbFailure = vi.hoisted(() => vi.fn());
vi.mock('~/core/io/geodb/report', async importOriginal => ({
  ...(await importOriginal<object>()),
  reportGeoDbFailure,
}));

const { GET, POST } = await import('./route');

const SPACE = '50c40aa5b7284f6ebcc3c643deaa30f2';
const TYPE = 'b5250bbb4a0e4e64adec68a71b29fb32';
const PROP = 'a126ca530c8e48d5b88882c734c38935';
const ORIGIN = 'https://geobrowser.io';
const fetchMock = vi.fn();

function ctx(path: string[]) {
  return { params: Promise.resolve({ path }) };
}

function get(path: string, search: string) {
  return GET(new NextRequest(`${ORIGIN}/api/geodb/${path}?${search}`), ctx(path.split('/')));
}

function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = { origin: ORIGIN, host: 'geobrowser.io' }
) {
  return POST(
    new NextRequest(`${ORIGIN}/api/geodb/${path}?store=fast`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    ctx(path.split('/'))
  );
}

const errorOf = async (response: Response) => (await response.json()) as { error: string; code: string };

beforeEach(() => {
  limitMock.mockReset().mockResolvedValue({ success: true, reset: Date.now() + 1000 });
  fetchMock.mockReset().mockResolvedValue(new Response('{"rows":[]}', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // A preview deployment: the proxy is open by default.
  vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'preview');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('GET /api/geodb allowlist', () => {
  it('forwards a valid rows request with only the validated params', async () => {
    const res = await get(`spaces/${SPACE}/rows`, `store=fast&type=${TYPE}&properties=${PROP}&pageSize=24&subspaces=1`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('s-maxage=30');
    const url = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(url.pathname).toBe(`/api/spaces/${SPACE}/rows`);
    expect(url.searchParams.get('pageSize')).toBe('24');
  });

  it('forwards a valid search', async () => {
    const res = await get('search', `query=paris&space=${SPACE}&store=fast&mode=combined&limit=10`);
    expect(res.status).toBe(200);
  });

  it.each([
    ['entity route the browser never calls', `spaces/${SPACE}/entity`, `id=${TYPE}`],
    ['spaces listing', 'spaces', 'store=fast'],
    ['non-hex space id', 'spaces/not-a-space/rows', `type=${TYPE}`],
  ])('404s the %s', async (_label, path, search) => {
    const res = await get(path, search);
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe('not_found');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['pageSize over the cap', `type=${TYPE}&pageSize=51`],
    ['pageSize that is not a number', `type=${TYPE}&pageSize=1e3`],
    ['too many spaces', `type=${TYPE}&spaces=${Array.from({ length: 41 }, () => SPACE).join(',')}`],
    ['a non-hex id in spaces', `type=${TYPE}&spaces=${SPACE},nope`],
    ['an unknown param', `type=${TYPE}&where=anything`],
    ['a repeated param', `type=${TYPE}&type=${TYPE}`],
    ['a missing type', `pageSize=10`],
  ])('400s rows with %s', async (_label, search) => {
    const res = await get(`spaces/${SPACE}/rows`, search);
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe('bad_request');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts exactly the caps', async () => {
    const spaces = Array.from({ length: 40 }, () => SPACE).join(',');
    const res = await get(`spaces/${SPACE}/rows`, `type=${TYPE}&pageSize=50&spaces=${spaces}`);
    expect(res.status).toBe(200);
  });

  it.each([
    ['search limit over the cap', `query=paris&limit=26`],
    ['an unknown mode', `query=paris&mode=sql`],
    ['an overlong query', `query=${'a'.repeat(201)}`],
    ['no query', `limit=10`],
  ])('400s search with %s', async (_label, search) => {
    expect((await get('search', search)).status).toBe(400);
  });
});

describe('POST /api/geodb rows', () => {
  const body = { store: 'fast', type: TYPE, properties: PROP, subspaces: '1', pageSize: 24, cursor: 'abc123' };

  it('forwards a validated body with pageSize as a number and no-store', async () => {
    const res = await post(`spaces/${SPACE}/rows`, body);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const sent = JSON.parse(fetchMock.mock.calls[0]![1].body as string);
    expect(sent).toEqual({ ...body, pageSize: 24 });
    expect(limitMock).toHaveBeenCalledWith('1.2.3.4');
  });

  // Real GeoDB readings are ~600 hex chars and cursors ~750; a continuation needs both.
  it('accepts a real-length hex reading and cursor', async () => {
    const res = await post(`spaces/${SPACE}/rows`, { ...body, cursor: 'a1'.repeat(400), reading: 'b2'.repeat(310) });
    expect(res.status).toBe(200);
    const sent = JSON.parse(fetchMock.mock.calls[0]![1].body as string);
    expect(sent.reading).toHaveLength(620);
    expect(sent.cursor).toHaveLength(800);
  });

  it('429s once the caller is over the limit', async () => {
    limitMock.mockResolvedValue({ success: false, reset: Date.now() + 30_000 });
    const res = await post(`spaces/${SPACE}/rows`, body);
    expect(res.status).toBe(429);
    expect((await errorOf(res)).code).toBe('rate_limited');
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('carries on when the limiter is unavailable', async () => {
    limitMock.mockRejectedValue(new Error('redis down'));
    expect((await post(`spaces/${SPACE}/rows`, body)).status).toBe(200);
  });

  it('refuses a cross-origin POST before the limiter', async () => {
    const res = await post(`spaces/${SPACE}/rows`, body, { origin: 'https://evil.example', host: 'geobrowser.io' });
    expect(res.status).toBe(403);
    expect(limitMock).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid JSON', '{nope'],
    ['an array', [1]],
    ['pageSize over the cap', { ...body, pageSize: 500 }],
    ['an unknown key', { ...body, where: 'x' }],
    ['an object value', { ...body, cursor: { a: 1 } }],
    ['a non-hex cursor', { ...body, cursor: 'not-hex' }],
    ['an uppercase-hex reading', { ...body, reading: 'ABCDEF' }],
    ['an oversized body', { ...body, cursor: 'x'.repeat(20_000) }],
  ])('400s %s', async (_label, payload) => {
    const res = await post(`spaces/${SPACE}/rows`, payload);
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('404s POST to search', async () => {
    expect((await post('search', { query: 'x' })).status).toBe(404);
  });
});

describe('upstream failures', () => {
  const rows = `spaces/${SPACE}/rows`;
  const search = `type=${TYPE}`;

  it('maps a timeout to 504 upstream_timeout', async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    const res = await get(rows, search);
    expect(res.status).toBe(504);
    expect(await errorOf(res)).toMatchObject({ code: 'upstream_timeout' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('maps a network failure to 502 upstream_error', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    const res = await get(rows, search);
    expect(res.status).toBe(502);
    expect((await errorOf(res)).code).toBe('upstream_error');
  });

  it('reports upstream timeouts and 5xx to Sentry with host, route and outcome', async () => {
    reportGeoDbFailure.mockReset();
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    await get(rows, search);
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }));
    await get(rows, search);
    fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }));
    await get(rows, search);
    expect(reportGeoDbFailure.mock.calls.map(([failure]) => failure)).toEqual([
      { host: 'tables.geobrowser.io', route: 'proxy/spaces/:id/rows', outcome: 'timeout', status: null },
      { host: 'tables.geobrowser.io', route: 'proxy/spaces/:id/rows', outcome: '5xx', status: 503 },
    ]);
  });

  it('maps an upstream 5xx to 502 upstream_error, without caching it', async () => {
    fetchMock.mockResolvedValue(new Response('<html>boom</html>', { status: 503 }));
    const res = await get(rows, search);
    expect(res.status).toBe(502);
    expect((await errorOf(res)).code).toBe('upstream_error');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('keeps an upstream 4xx status as upstream_rejected', async () => {
    fetchMock.mockResolvedValue(new Response('bad', { status: 404 }));
    const res = await get(rows, search);
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe('upstream_rejected');
  });
});

describe('gate', () => {
  function getWith(cookie?: string) {
    return GET(
      new NextRequest(`${ORIGIN}/api/geodb/spaces/${SPACE}/rows?type=${TYPE}`, {
        headers: cookie ? { cookie } : {},
      }),
      ctx(['spaces', SPACE, 'rows'])
    );
  }

  it('404s GET and POST in production without the tester cookie', async () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'production');
    const res = await getWith();
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await getWith('geo-geodb-spaces=0')).status).toBe(404);
    expect((await post(`spaces/${SPACE}/rows`, { type: TYPE })).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(limitMock).not.toHaveBeenCalled();
  });

  // The edge cache is keyed by URL only: a tester's 200 must not be served to everyone.
  it('serves a tester in production, uncached', async () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'production');
    const res = await getWith('geo-geodb-spaces=1');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('caches publicly when the deployment default is on', async () => {
    expect((await getWith()).headers.get('cache-control')).toContain('s-maxage=30');
    expect(limitMock).not.toHaveBeenCalled();
  });

  // A tester's GETs skip the CDN, so they're limited per IP like POSTs.
  it("rate-limits a tester's uncached GETs", async () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'production');
    expect((await getWith('geo-geodb-spaces=1')).status).toBe(200);
    expect(limitMock).toHaveBeenCalledTimes(1);

    limitMock.mockResolvedValue({ success: false, reset: Date.now() + 30_000 });
    const res = await getWith('geo-geodb-spaces=1');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('30');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
