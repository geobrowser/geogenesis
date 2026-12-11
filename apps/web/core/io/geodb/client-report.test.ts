// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchGeoDbScreen } from './client';

const reportGeoDbFailure = vi.hoisted(() => vi.fn());
vi.mock('./report', async importOriginal => ({ ...(await importOriginal<object>()), reportGeoDbFailure }));

const SPACE = '50c40aa5b7284f6ebcc3c643deaa30f2';

beforeEach(() => reportGeoDbFailure.mockReset());
afterEach(() => vi.unstubAllGlobals());

describe('server-side GeoDB failures', () => {
  it('reports an upstream 5xx with host, route template and status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 503 })));
    await expect(fetchGeoDbScreen(SPACE)).rejects.toThrow();
    expect(reportGeoDbFailure).toHaveBeenCalledWith({
      host: 'tables.geobrowser.io',
      route: expect.stringMatching(/^api\/spaces\/:id\//),
      outcome: '5xx',
      status: 503,
    });
  });

  it('reports our own timeout, and not a 404 or a caller abort', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))
      )
    );
    await expect(fetchGeoDbScreen(SPACE, { timeoutMs: 5 })).rejects.toThrow(/timed out/);
    expect(reportGeoDbFailure).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'timeout' }));

    reportGeoDbFailure.mockReset();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 404 })));
    await expect(fetchGeoDbScreen(SPACE)).rejects.toThrow();
    const controller = new AbortController();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('aborted')));
    controller.abort();
    await expect(fetchGeoDbScreen(SPACE, { signal: controller.signal })).rejects.toThrow();
    expect(reportGeoDbFailure).not.toHaveBeenCalled();
  });
});
