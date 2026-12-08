import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { capStream } from './cap-stream';
import { GET } from './route';

const fetchMock = vi.fn();
const IMG = 'https://upload.wikimedia.org/a.jpg';

function get(url: string) {
  return GET(new NextRequest(`https://geobrowser.io/api/geodb/image?url=${encodeURIComponent(url)}`));
}

function image(bytes = 4, headers: Record<string, string> = {}) {
  return new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'image/jpeg', ...headers } });
}

function redirect(location: string) {
  return new Response(null, { status: 302, headers: { location } });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('GET /api/geodb/image', () => {
  it('streams an allowed image with the long cache headers', async () => {
    fetchMock.mockResolvedValue(image(8));
    const res = await get(IMG);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('s-maxage=86400');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await res.arrayBuffer()).byteLength).toBe(8);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ redirect: 'manual' });
  });

  it('refuses a host outside the allowlist without fetching', async () => {
    const res = await get('https://evil.example/a.jpg');
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('follows a redirect that stays on allowed hosts', async () => {
    fetchMock.mockResolvedValueOnce(redirect('https://commons.wikimedia.org/b.jpg')).mockResolvedValueOnce(image());
    const res = await get(IMG);
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[1]![0]).toBe('https://commons.wikimedia.org/b.jpg');
  });

  it('resolves a relative redirect against the current host', async () => {
    fetchMock.mockResolvedValueOnce(redirect('/c.jpg')).mockResolvedValueOnce(image());
    expect((await get(IMG)).status).toBe(200);
    expect(fetchMock.mock.calls[1]![0]).toBe('https://upload.wikimedia.org/c.jpg');
  });

  it('refuses a redirect to a host outside the allowlist, and does not fetch it', async () => {
    fetchMock.mockResolvedValueOnce(redirect('http://169.254.169.254/latest/meta-data'));
    const res = await get(IMG);
    expect(res.status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives up after the hop limit', async () => {
    fetchMock.mockImplementation(async () => redirect(IMG));
    const res = await get(IMG);
    expect(res.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('refuses a declared size over the cap before reading the body', async () => {
    fetchMock.mockResolvedValue(image(4, { 'content-length': String(11 * 1024 * 1024) }));
    expect((await get(IMG)).status).toBe(502);
  });

  it('refuses a non-image content type', async () => {
    fetchMock.mockResolvedValue(new Response('<html/>', { status: 200, headers: { 'content-type': 'text/html' } }));
    expect((await get(IMG)).status).toBe(415);
  });

  // An SVG pinned on a public IPFS gateway can carry script; served from our origin it would run.
  it.each(['image/svg+xml', 'image/svg+xml; charset=utf-8', 'image/x-icon', 'image/'])(
    'refuses %s with 415',
    async contentType => {
      fetchMock.mockResolvedValue(
        new Response('<svg><script>alert(1)</script></svg>', { status: 200, headers: { 'content-type': contentType } })
      );
      expect((await get('https://gateway.pinata.cloud/ipfs/bafyevil')).status).toBe(415);
    }
  );

  it.each(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'IMAGE/PNG; charset=binary'])(
    'serves raster type %s',
    async contentType => {
      fetchMock.mockResolvedValue(image(4, { 'content-type': contentType }));
      const res = await get(IMG);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe(contentType.split(';')[0]!.toLowerCase());
    }
  );

  it('refuses http: urls, and a redirect down to http:', async () => {
    expect((await get('http://upload.wikimedia.org/a.jpg')).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(redirect('http://upload.wikimedia.org/b.jpg'));
    expect((await get(IMG)).status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('passes a 404 through and maps other failures to 502', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect((await get(IMG)).status).toBe(404);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect((await get(IMG)).status).toBe(502);
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect((await get(IMG)).status).toBe(502);
  });
});

describe('capStream', () => {
  it('passes bodies under the cap and errors once over it', async () => {
    await expect(
      new Response(capStream(new Response(new Uint8Array(10)).body!, 10)).arrayBuffer()
    ).resolves.toHaveProperty('byteLength', 10);
    await expect(new Response(capStream(new Response(new Uint8Array(11)).body!, 10)).arrayBuffer()).rejects.toThrow();
  });
});
