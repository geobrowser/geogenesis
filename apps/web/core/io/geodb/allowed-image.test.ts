import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchShareCardImage, isAllowedImageUrl, unproxiedImageUrl } from './allowed-image';

const UPSTREAM = 'https://upload.wikimedia.org/wikipedia/commons/a/a1/Hotel.jpg';
const PROXIED = `/api/geodb/image?url=${encodeURIComponent(UPSTREAM)}`;

afterEach(() => vi.unstubAllGlobals());

function stubFetch(...responses: Response[]) {
  const fetchMock = vi.fn();
  for (const response of responses) fetchMock.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('fetchShareCardImage', () => {
  it('unwraps a proxied src', () => {
    expect(unproxiedImageUrl(PROXIED)).toBe(UPSTREAM);
    expect(unproxiedImageUrl(UPSTREAM)).toBe(UPSTREAM);
  });

  it('returns an allowlisted JPEG as a data URL, with the proxy User-Agent', async () => {
    const fetchMock = stubFetch(new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } }));
    expect(await fetchShareCardImage(PROXIED)).toBe('data:image/jpeg;base64,AQID');
    expect(fetchMock.mock.calls[0]![0]).toBe(UPSTREAM);
    expect(fetchMock.mock.calls[0]![1].headers['User-Agent']).toMatch(/^GeoBrowser\//);
  });

  it('follows an allowlisted redirect and refuses one to another host', async () => {
    stubFetch(
      new Response(null, { status: 302, headers: { location: 'https://upload.wikimedia.org/b.png' } }),
      new Response(new Uint8Array([9]), { headers: { 'content-type': 'image/png' } })
    );
    expect(await fetchShareCardImage(UPSTREAM)).toBe('data:image/png;base64,CQ==');

    stubFetch(new Response(null, { status: 302, headers: { location: 'https://evil.example/a.jpg' } }));
    expect(await fetchShareCardImage(UPSTREAM)).toBeNull();
  });

  it('refuses an explicit port, directly or on a redirect hop', async () => {
    expect(isAllowedImageUrl(new URL('https://upload.wikimedia.org:12345/a.jpg'))).toBe(false);
    expect(isAllowedImageUrl(new URL('https://upload.wikimedia.org:443/a.jpg'))).toBe(true);
    stubFetch(new Response(null, { status: 302, headers: { location: 'https://upload.wikimedia.org:8443/b.png' } }));
    expect(await fetchShareCardImage(UPSTREAM)).toBeNull();
  });

  it('returns null for other hosts, types the card cannot draw, and failures', async () => {
    const fetchMock = stubFetch();
    expect(await fetchShareCardImage('https://example.com/a.jpg')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    stubFetch(new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/webp' } }));
    expect(await fetchShareCardImage(UPSTREAM)).toBeNull();

    stubFetch(new Response(null, { status: 404 }));
    expect(await fetchShareCardImage(UPSTREAM)).toBeNull();

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('timeout')));
    expect(await fetchShareCardImage(UPSTREAM)).toBeNull();
  });
});
