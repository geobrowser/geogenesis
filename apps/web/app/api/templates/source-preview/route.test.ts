// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BlockedAddressError } from '~/core/server/public-fetch';

import { POST } from './route';

const mocks = vi.hoisted(() => ({ limit: vi.fn(), fetchPublicHtml: vi.fn() }));
vi.mock('./rate-limit', () => ({ sourcePreviewIpLimit: { limit: mocks.limit } }));
vi.mock('~/core/server/public-fetch', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/server/public-fetch')>()),
  fetchPublicHtml: mocks.fetchPublicHtml,
}));

const post = (body: unknown, origin = 'https://geo.test') =>
  POST(
    new Request('https://geo.test/api/templates/source-preview', {
      method: 'POST',
      headers: { origin, host: 'geo.test', 'x-forwarded-for': '8.8.8.8' },
      body: JSON.stringify(body),
    })
  );

beforeEach(() => {
  mocks.limit.mockReset().mockResolvedValue({ success: true, reset: 0 });
  mocks.fetchPublicHtml.mockReset().mockResolvedValue('<title>Hi</title>');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('POST /api/templates/source-preview', () => {
  it('caches publisher covers across repeated card reads', async () => {
    mocks.fetchPublicHtml.mockResolvedValue('<meta property="og:image" content="/cover.jpg">');
    const url = 'https://example.com/with-cover';
    for (let i = 0; i < 2; i++) {
      expect(await (await post({ url })).json()).toEqual({
        preview: {
          title: null,
          siteName: null,
          publishedAt: null,
          imageUrl: 'https://example.com/cover.jpg',
        },
      });
    }
    expect(mocks.fetchPublicHtml).toHaveBeenCalledTimes(1);
  });
  it("answers the page's metadata", async () => {
    const response = await post({ url: 'https://example.com/a?utm_source=x' });
    expect(await response.json()).toEqual({ preview: { title: 'Hi', siteName: null, publishedAt: null } });
    expect(mocks.fetchPublicHtml).toHaveBeenCalledWith('https://example.com/a');
    expect(mocks.limit).toHaveBeenCalledWith('8.8.8.8');
  });

  it('an unreadable page is not an error, and its query is not logged', async () => {
    mocks.fetchPublicHtml.mockRejectedValue(new Error('timeout'));
    const response = await post({ url: 'https://example.com/a?token=secret' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ preview: null });
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('secret');
  });

  it('a blocked address is a 400', async () => {
    mocks.fetchPublicHtml.mockRejectedValue(new BlockedAddressError('x'));
    expect((await post({ url: 'https://example.com/blocked' })).status).toBe(400);
  });

  it.each([{}, { url: 5 }, { url: 'file:///etc/passwd' }, { url: 'http://localhost/' }, null])(
    'refuses %j',
    async body => {
      expect((await post(body)).status).toBe(400);
      expect(mocks.fetchPublicHtml).not.toHaveBeenCalled();
    }
  );

  it('refuses another site, and a caller over the limit', async () => {
    expect((await post({ url: 'https://example.com/a' }, 'https://evil.example')).status).toBe(403);
    mocks.limit.mockResolvedValue({ success: false, reset: Date.now() + 30_000 });
    expect((await post({ url: 'https://example.com/a' })).status).toBe(429);
    expect(mocks.fetchPublicHtml).not.toHaveBeenCalled();
  });

  it('refuses in production when the limiter is down', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    mocks.limit.mockRejectedValue(new Error('redis'));
    expect((await post({ url: 'https://example.com/a' })).status).toBe(503);
  });

  it('reads an X post from FxTwitter, as one line', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ code: 200, tweet: { text: 'Hello\n\nworld', created_timestamp: 1767225600 } })
    );
    vi.stubGlobal('fetch', fetchMock);
    const response = await post({ url: 'https://twitter.com/bob/status/12' });
    expect(await response.json()).toEqual({
      preview: { title: 'Hello world', siteName: null, publishedAt: '2026-01-01T00:00:00.000Z' },
    });
    expect(fetchMock.mock.calls[0]).toEqual(['https://api.fxtwitter.com/bob/status/12', expect.anything()]);
    expect(mocks.fetchPublicHtml).not.toHaveBeenCalled();
  });
});
