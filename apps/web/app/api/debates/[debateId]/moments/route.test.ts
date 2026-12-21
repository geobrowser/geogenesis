// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET, MOMENTS_CACHE, NO_MOMENTS_CACHE } from './route';

const DEBATE = '01a15b610e7075709ac5b5acd61c36d5';

const get = (id: string) =>
  GET(new Request(`https://www.geobrowser.io/api/debates/${id}/moments`), {
    params: Promise.resolve({ debateId: id }),
  });

const fetchMock = vi.fn<typeof fetch>();

describe('GET /api/debates/<debateId>/moments', () => {
  beforeEach(() => {
    vi.stubEnv('GEO_CHAT_API_BASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_GEO_CHAT_API_BASE_URL', 'https://chat-api-testnet.geobrowser.io');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("serves geo-chat's claims payload verbatim, cached for 5 minutes when it has moments", async () => {
    const payload = {
      turns: [],
      claims: [{ text: 'A' }],
      moments: [{ moment_index: 0, clip_url: '/debates/x/moments/y/content' }],
    };
    fetchMock.mockResolvedValue(Response.json(payload));
    const res = await get(DEBATE);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(payload);
    expect(res.headers.get('cache-control')).toBe(MOMENTS_CACHE);
    expect(MOMENTS_CACHE).toContain('s-maxage=300');
    // Read unsigned, bounded by a timeout.
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `https://chat-api-testnet.geobrowser.io/debates/${DEBATE}/claims`
    );
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.headers).toBeUndefined();
  });

  it('prefers the server-side geo-chat host', async () => {
    vi.stubEnv('GEO_CHAT_API_BASE_URL', 'http://geo-chat.internal:8080/');
    fetchMock.mockResolvedValue(Response.json({ claims: [] }));
    await get(DEBATE);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`http://geo-chat.internal:8080/debates/${DEBATE}/claims`);
  });

  it.each([
    ['no moments field', { turns: [], claims: [] }],
    ['an empty moments list', { turns: [], claims: [{ text: 'A' }], moments: [] }],
  ])('caches %s for a minute only', async (_, payload) => {
    fetchMock.mockResolvedValue(Response.json(payload));
    const res = await get(DEBATE);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(payload);
    expect(res.headers.get('cache-control')).toBe(NO_MOMENTS_CACHE);
    expect(NO_MOMENTS_CACHE).toContain('s-maxage=60');
  });

  it.each([404, 403, 500, 503])('passes an upstream %i through uncached', async status => {
    fetchMock.mockResolvedValue(new Response('{"error":"x"}', { status }));
    const res = await get(DEBATE);
    expect(res.status).toBe(status);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('answers 504 uncached when geo-chat does not answer', async () => {
    fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    const res = await get(DEBATE);
    expect(res.status).toBe(504);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('answers 502 uncached for a body that is not JSON', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 200 }));
    const res = await get(DEBATE);
    expect(res.status).toBe(502);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it.each([
    ['a dashed id', '01a15b61-0e70-7570-9ac5-b5acd61c36d5'],
    ['upper case', DEBATE.toUpperCase()],
    ['a short id', '01a15b'],
    ['a path', '..%2Fadmin'],
    ['not hex', 'z'.repeat(32)],
  ])('rejects %s without reading geo-chat', async (_, id) => {
    const res = await get(id);
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 503 when geo-chat is only reachable through a relative proxy', async () => {
    vi.stubEnv('NEXT_PUBLIC_GEO_CHAT_API_BASE_URL', '/geo-chat-proxy');
    const res = await get(DEBATE);
    expect(res.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads the dev proxy's target when the base is relative in development", async () => {
    vi.stubEnv('NEXT_PUBLIC_GEO_CHAT_API_BASE_URL', '/geo-chat-proxy');
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GEO_CHAT_PROXY_TARGET', 'https://chat-api-testnet.geobrowser.io/');
    fetchMock.mockResolvedValue(Response.json({ claims: [] }));
    const res = await get(DEBATE);
    expect(res.status).toBe(200);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `https://chat-api-testnet.geobrowser.io/debates/${DEBATE}/claims`
    );
  });
});
