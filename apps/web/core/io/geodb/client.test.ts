import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GeoDbRequestError, searchGeoDb } from './client';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('GeoDB client errors', () => {
  it('carries the proxy status and code', async () => {
    fetchMock.mockResolvedValue(Response.json({ error: 'slow', code: 'upstream_timeout' }, { status: 504 }));
    const error = await searchGeoDb({ query: 'paris' }).catch(e => e);
    expect(error).toBeInstanceOf(GeoDbRequestError);
    expect(error).toMatchObject({ status: 504, code: 'upstream_timeout' });
  });

  it('falls back to http_error for a body without a code', async () => {
    fetchMock.mockResolvedValue(new Response('oops', { status: 500 }));
    await expect(searchGeoDb({ query: 'paris' })).rejects.toMatchObject({ status: 500, code: 'http_error' });
  });

  it('reports a network failure', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(searchGeoDb({ query: 'paris' })).rejects.toMatchObject({ status: null, code: 'network_error' });
  });

  it("rethrows the caller's own abort unchanged", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(async () => {
      controller.abort();
      throw new DOMException('aborted', 'AbortError');
    });
    const error = await searchGeoDb({ query: 'paris', signal: controller.signal }).catch(e => e);
    expect(error).not.toBeInstanceOf(GeoDbRequestError);
    expect(error.name).toBe('AbortError');
  });
});
