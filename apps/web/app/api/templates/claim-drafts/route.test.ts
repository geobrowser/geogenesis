// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { InjectNotStartedError } from '~/core/chat/server/inject-client';

import { PATCH } from './[id]/route';
import { GET, POST } from './route';
import { GET as SWEEP } from './sweep/route';

const mocks = vi.hoisted(() => ({
  wallet: '0xa' as string | null,
  configured: true,
  walletLimit: vi.fn(),
  globalLimit: vi.fn(),
  start: vi.fn(),
  fetch: vi.fn(),
  after: vi.fn(),
}));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('~/core/auth/server/wallet-session', () => ({ readWalletSessionLowercase: async () => mocks.wallet }));
vi.mock('~/core/chat/server/inject-client', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/chat/server/inject-client')>()),
  injectConfig: () => (mocks.configured ? { base: 'b', apiKey: 'secret-key' } : null),
  startInjectJob: mocks.start,
  fetchInjectJob: mocks.fetch,
}));
vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    static slidingWindow = (tokens: number, window: string) => ({ tokens, window });
    limit: unknown;
    constructor({ prefix }: { prefix: string }) {
      this.limit = prefix === 'claim-drafts:wallet' ? mocks.walletLimit : mocks.globalLimit;
    }
  },
}));

const PAGE = '1'.repeat(32);
const body = {
  url: 'https://news.example/a?utm_source=x',
  pageId: PAGE,
  pageSpaceId: '2'.repeat(32),
  sourceId: '3'.repeat(32),
  sourceName: 'Source',
};
const headers = { origin: 'https://geo.test', host: 'geo.test' };
const post = (payload: unknown = body, extra = {}) =>
  POST(
    new Request('https://geo.test/api', {
      method: 'POST',
      headers: { ...headers, ...extra },
      body: JSON.stringify(payload),
    })
  );
const patch = (id: string, payload: unknown) =>
  PATCH(new Request('https://geo.test/api', { method: 'PATCH', headers, body: JSON.stringify(payload) }), {
    params: Promise.resolve({ id }),
  });
const list = async () =>
  (await (await GET(new Request(`https://geo.test/api?pageId=${PAGE}`))).json()) as {
    drafts: { id: string; status: string }[];
  };
const startOne = async () => ((await (await post()).json()) as { draft: { id: string } }).draft.id;

beforeEach(() => {
  delete (globalThis as { __claimDraftStore?: unknown }).__claimDraftStore;
  for (const name of ['UPSTASH_REDIS_REST_URL', 'KV_REST_API_URL']) vi.stubEnv(name, '');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.wallet = '0xa';
  mocks.configured = true;
  mocks.walletLimit.mockReset().mockResolvedValue({ success: true, reset: 0 });
  mocks.globalLimit.mockReset().mockResolvedValue({ success: true, reset: 0 });
  mocks.start.mockReset().mockResolvedValue('job');
  mocks.fetch.mockReset().mockResolvedValue({ status: 'pending' });
  mocks.after.mockReset();
  return () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  };
});

describe('POST', () => {
  it('starts a job for the cleaned link and drives it after the response', async () => {
    const response = await post();
    expect(response.status).toBe(202);
    const text = await response.text();
    expect(JSON.parse(text).draft).toMatchObject({ status: 'working', url: 'https://news.example/a' });
    expect(text).not.toMatch(/secret-key|"job"|0xa/);
    expect(mocks.start).toHaveBeenCalledWith('https://news.example/a', 'news-story-single');
    expect(mocks.after).toHaveBeenCalledTimes(1);
  });

  it("keeps the source's space through a retry, and none that isn't an id", async () => {
    mocks.start.mockRejectedValueOnce(new Error('down'));
    const sourceSpaceId = '4'.repeat(32);
    const { draft } = (await (await post({ ...body, sourceSpaceId })).json()) as { draft: { id: string } };
    expect(draft).toMatchObject({ sourceSpaceId });
    await patch(draft.id, { action: 'retry' });
    expect((await list()).drafts).toMatchObject([{ status: 'working', sourceSpaceId }]);

    const response = await post({ ...body, url: 'https://news.example/b', sourceSpaceId: 'x' });
    expect((await response.json()).draft).not.toHaveProperty('sourceSpaceId');
  });

  it.each([400, 500, 503])('a %i from the service is refunded only when it refused the job', async status => {
    const real = await vi.importActual<typeof import('~/core/chat/server/inject-client')>(
      '~/core/chat/server/inject-client'
    );
    vi.stubEnv('INJECT_BASE', 'https://inject.example');
    vi.stubEnv('INJECT_API_KEY', 'k');
    vi.stubGlobal('fetch', async () => Response.json({}, { status }));
    mocks.start.mockImplementation(real.startInjectJob);
    await post();
    vi.unstubAllGlobals();
    const refunds = mocks.walletLimit.mock.calls.filter(([, options]) => options?.rate === -1);
    expect(refunds).toHaveLength(status === 400 ? 1 : 0);
  });

  it('limits per wallet, then everyone together', async () => {
    await post();
    expect(mocks.walletLimit).toHaveBeenCalledWith('0xa');
    expect(mocks.globalLimit).toHaveBeenCalledWith('all');
  });

  it('a wallet past its limit is a 429 and spends none of the global one', async () => {
    mocks.walletLimit.mockResolvedValue({ success: false, reset: Date.now() + 60_000 });
    const response = await post();
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(50);
    expect(mocks.globalLimit).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('the global cap is a 429', async () => {
    mocks.globalLimit.mockResolvedValue({ success: false, reset: Date.now() + 60_000 });
    expect((await post()).status).toBe(429);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('refused by the global cap, the wallet gets its own back', async () => {
    mocks.globalLimit.mockResolvedValue({ success: false, reset: 0 });
    await post();
    expect(mocks.walletLimit.mock.calls).toEqual([['0xa'], ['0xa', { rate: -1 }]]);
    expect(mocks.globalLimit).toHaveBeenCalledTimes(1);
    expect((await list()).drafts).toEqual([]);
  });

  it('a submit that started no job gives both back; one that may have keeps both', async () => {
    mocks.start.mockRejectedValueOnce(new InjectNotStartedError('503'));
    await post();
    expect(mocks.walletLimit).toHaveBeenLastCalledWith('0xa', { rate: -1 });
    expect(mocks.globalLimit).toHaveBeenLastCalledWith('all', { rate: -1 });
    mocks.start.mockRejectedValueOnce(new Error('timed out'));
    await post({ ...body, url: 'https://news.example/b' });
    expect(mocks.walletLimit).toHaveBeenLastCalledWith('0xa');
  });

  it('a limiter that timed out is no answer in production', async () => {
    mocks.walletLimit.mockResolvedValue({ success: true, reset: 0, reason: 'timeout' });
    vi.stubEnv('NODE_ENV', 'production');
    expect((await post()).status).toBe(503);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('without a limiter answer it goes ahead in dev only', async () => {
    mocks.walletLimit.mockRejectedValue(new Error('down'));
    expect((await post()).status).toBe(202);
    vi.stubEnv('NODE_ENV', 'production');
    expect((await post({ ...body, url: 'https://news.example/b' })).status).toBe(503);
    expect(mocks.start).toHaveBeenCalledTimes(1);
  });

  it('a production deploy without Redis refuses', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect((await post()).status).toBe(503);
  });

  it.each([
    [401, () => (mocks.wallet = null), {}],
    [503, () => (mocks.configured = false), {}],
    [403, () => {}, { origin: 'https://evil.test' }],
  ])('%i', async (status, arrange, extra) => {
    arrange();
    expect((await post(body, extra)).status).toBe(status);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it.each([{ url: 'http://127.0.0.1/a' }, { url: 'https://h.example:8443/' }, { pageId: 'x' }, { sourceId: null }])(
    'refuses %j',
    async bad => expect((await post({ ...body, ...bad })).status).toBe(400)
  );
});

describe('drafts', () => {
  it("a wallet never sees or changes another's", async () => {
    const id = await startOne();
    mocks.wallet = '0xb';
    expect((await list()).drafts).toEqual([]);
    expect((await patch(id, { action: 'dismiss' })).status).toBe(404);
  });

  it('a working draft can be neither dismissed nor published', async () => {
    const id = await startOne();
    for (const payload of [{ action: 'dismiss' }, { action: 'published', count: 1 }, { action: 'retry' }]) {
      expect((await patch(id, payload)).status).toBeGreaterThanOrEqual(400);
    }
    expect((await list()).drafts).toMatchObject([{ id, status: 'working' }]);
  });

  it('a retry counts against the limits; a settled outcome is reported once', async () => {
    mocks.start.mockRejectedValueOnce(new Error('down'));
    const id = await startOne();
    expect(await (await patch(id, { action: 'seen' })).json()).toEqual({ first: true });
    expect(await (await patch(id, { action: 'seen' })).json()).toEqual({ first: false });
    expect((await patch(id, { action: 'retry' })).status).toBe(202);
    expect(mocks.walletLimit).toHaveBeenCalledTimes(2);
  });

  it('the sweep finishes a draft nobody is looking at, and needs the cron secret', async () => {
    vi.stubEnv('CRON_SECRET', 'cron');
    await startOne();
    mocks.fetch.mockResolvedValue({ status: 'completed', name: '', ops: [] });
    // Past the gap between polls.
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 10_000);
    const sweep = (auth: string) => SWEEP(new Request('https://geo.test/', { headers: { authorization: auth } }));
    expect((await sweep('Bearer nope')).status).toBe(401);
    expect((await sweep('Bearer cron')).status).toBe(200);
    expect((await list()).drafts).toMatchObject([{ status: 'ready' }]);
  });
});
