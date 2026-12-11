import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchShareCardImage, isAllowedImageUrl, shareCardImage, unproxiedImageUrl } from './allowed-image';

const reportGeoDbFailure = vi.hoisted(() => vi.fn());
vi.mock('./report', async importOriginal => ({ ...(await importOriginal<object>()), reportGeoDbFailure }));

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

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
    const fetchMock = stubFetch(new Response(JPEG, { headers: { 'content-type': 'image/jpeg' } }));
    expect(await fetchShareCardImage(PROXIED)).toEqual({ ok: true, src: 'data:image/jpeg;base64,/9j/4A==' });
    expect(fetchMock.mock.calls[0]![0]).toBe(UPSTREAM);
    expect(fetchMock.mock.calls[0]![1].headers['User-Agent']).toMatch(/^GeoBrowser\//);
  });

  it('follows an allowlisted redirect and refuses one to another host', async () => {
    stubFetch(
      new Response(null, { status: 302, headers: { location: 'https://upload.wikimedia.org/b.png' } }),
      new Response(PNG, { headers: { 'content-type': 'image/png' } })
    );
    expect(await fetchShareCardImage(UPSTREAM)).toEqual({ ok: true, src: `data:image/png;base64,${base64(PNG)}` });

    stubFetch(new Response(null, { status: 302, headers: { location: 'https://evil.example/a.jpg' } }));
    expect(await fetchShareCardImage(UPSTREAM)).toMatchObject({ ok: false, outcome: 'bad_image', status: 403 });
  });

  it('refuses an explicit port, directly or on a redirect hop', async () => {
    expect(isAllowedImageUrl(new URL('https://upload.wikimedia.org:12345/a.jpg'))).toBe(false);
    expect(isAllowedImageUrl(new URL('https://upload.wikimedia.org:443/a.jpg'))).toBe(true);
    stubFetch(new Response(null, { status: 302, headers: { location: 'https://upload.wikimedia.org:8443/b.png' } }));
    expect(await fetchShareCardImage(UPSTREAM)).toMatchObject({ ok: false, outcome: 'bad_image' });
  });

  it('types the image by its bytes, refusing what Satori cannot decode whatever the header says', async () => {
    stubFetch(new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), { headers: { 'content-type': 'image/jpeg' } }));
    expect(await fetchShareCardImage(UPSTREAM)).toMatchObject({ ok: false, outcome: 'bad_image', status: 200 });
    stubFetch(new Response('<html>', { headers: { 'content-type': 'image/png' } }));
    expect(await fetchShareCardImage(UPSTREAM)).toMatchObject({ ok: false, outcome: 'bad_image' });
  });

  it('stops reading at the size cap instead of buffering the whole body', async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(1024 * 1024).fill(0xff));
      },
    });
    stubFetch(new Response(endless, { headers: { 'content-type': 'image/jpeg' } }));
    expect(await fetchShareCardImage(UPSTREAM)).toMatchObject({ ok: false, outcome: 'bad_image' });
    expect(pulled).toBeLessThan(10);

    stubFetch(
      new Response(JPEG, { headers: { 'content-type': 'image/jpeg', 'content-length': String(5 * 1024 * 1024) } })
    );
    expect(await fetchShareCardImage(UPSTREAM)).toMatchObject({ ok: false, outcome: 'bad_image' });
  });

  it('says why it failed, with the hostname', async () => {
    const fetchMock = stubFetch();
    expect(await fetchShareCardImage('https://example.com/a.jpg')).toEqual({
      ok: false,
      host: 'example.com',
      outcome: 'bad_image',
      status: null,
    });
    expect(fetchMock).not.toHaveBeenCalled();

    stubFetch(new Response(null, { status: 404 }));
    expect(await fetchShareCardImage(UPSTREAM)).toEqual({
      ok: false,
      host: 'upload.wikimedia.org',
      outcome: '4xx',
      status: 404,
    });
    stubFetch(new Response(null, { status: 503 }));
    expect(await fetchShareCardImage(UPSTREAM)).toMatchObject({ outcome: '5xx', status: 503 });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Object.assign(new Error('slow'), { name: 'TimeoutError' })));
    expect(await fetchShareCardImage(UPSTREAM)).toMatchObject({ outcome: 'timeout' });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    expect(await fetchShareCardImage(UPSTREAM)).toMatchObject({ outcome: 'network' });
  });
});

describe('shareCardImage', () => {
  beforeEach(() => reportGeoDbFailure.mockReset());

  it('returns the first usable candidate without reporting', async () => {
    stubFetch(new Response(null, { status: 404 }), new Response(JPEG));
    expect(await shareCardImage(['https://upload.wikimedia.org/960px-a.jpg', UPSTREAM], 'og/place')).toBe(
      'data:image/jpeg;base64,/9j/4A=='
    );
    expect(reportGeoDbFailure).not.toHaveBeenCalled();
  });

  it('reports a lasting failure and falls back to the default card', async () => {
    stubFetch(new Response(null, { status: 404 }));
    expect(await shareCardImage([UPSTREAM], 'og/place')).toBeNull();
    expect(reportGeoDbFailure).toHaveBeenCalledWith({
      host: 'upload.wikimedia.org',
      route: 'og/place',
      outcome: '4xx',
      status: 404,
    });
  });

  it('never throws on a transient failure: reports the first one and falls back', async () => {
    stubFetch(new Response(null, { status: 503 }), new Response(null, { status: 404 }));
    expect(await shareCardImage(['https://upload.wikimedia.org/960px-a.jpg', UPSTREAM], 'og/home')).toBeNull();
    expect(reportGeoDbFailure).toHaveBeenCalledTimes(1);
    expect(reportGeoDbFailure).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: '5xx', status: 503 }));

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Object.assign(new Error('slow'), { name: 'TimeoutError' })));
    expect(await shareCardImage([UPSTREAM], 'og/home')).toBeNull();
    expect(reportGeoDbFailure).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'timeout' }));
  });
});
