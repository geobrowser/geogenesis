// @vitest-environment node
import { EditBuilder, encodeEdit, randomId } from '@geoprotocol/grc-20';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from './[jobId]/route';
import { POST } from './route';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('~/core/auth/server/wallet-session', () => ({ readWalletSessionLowercase: async () => '0xa' }));
vi.mock('../rate-limit', () => ({
  loggedInLimit: { limit: async () => ({ success: true, reset: 0 }) },
  ipCeilingLimit: { limit: async () => ({ success: true, reset: 0 }) },
}));

const headers = { 'sec-fetch-site': 'same-origin' };
const poll = async () => {
  const response = await GET(new Request('https://geo.test/api', { headers }), {
    params: Promise.resolve({ jobId: 'job-1' }),
  });
  return [response.status, await response.json()];
};
const submit = async (type: string) => {
  const body = JSON.stringify({ url: 'https://news.example/a', type });
  const response = await POST(new Request('https://geo.test/api', { method: 'POST', headers, body }));
  return [response.status, await response.json()];
};
const reply = (body: unknown, status = 200) => Response.json(body, { status });
const edit = new EditBuilder(randomId()).setName('Edit').build();
const data = Buffer.from(encodeEdit(edit)).toString('base64');
const aborted = () => new DOMException('aborted', 'AbortError');

beforeEach(() => {
  vi.stubEnv('INJECT_BASE', 'https://inject.example/');
  vi.stubEnv('INJECT_API_KEY', 'k');
  vi.stubGlobal('fetch', mocks.fetch.mockReset());
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  return () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  };
});

describe('the poll route', () => {
  it.each([
    ['running', { status: 'working' }, { status: 'pending' }],
    ['no status', {}, { status: 'pending' }],
    ['failed', { status: 'failed', errors: ['why', 'else'] }, { status: 'failed', error: 'why' }],
    ['failed without a reason', { status: 'failed' }, { status: 'failed' }],
    ['completed', { status: 'completed', story: { edit: { data } } }, { status: 'completed', name: 'Edit', ops: [] }],
    ['a post', { status: 'completed', posts: [{ edit: { data } }] }, { status: 'completed', name: 'Edit', ops: [] }],
    ['no edit', { status: 'completed' }, { status: 'failed', error: 'No edit data in completed job.' }],
    [
      'another encoding',
      { status: 'completed', story: { edit: { data, encoding: 'x' } } },
      { status: 'failed', error: 'Unsupported edit encoding: x' },
    ],
    [
      'an unreadable edit',
      { status: 'completed', story: { edit: { data: 'AAAA' } } },
      { status: 'failed', error: 'Failed to decode edit.' },
    ],
  ])('%s', async (_, body, expected) => {
    mocks.fetch.mockResolvedValue(reply(body));
    expect(await poll()).toEqual([200, expected]);
  });

  it('falls back to the admin path, then is a 404', async () => {
    mocks.fetch.mockImplementation(async () => reply({}, 404));
    expect(await poll()).toEqual([404, { error: 'Job not found' }]);
    expect(mocks.fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://inject.example/inject/job-1',
      'https://inject.example/admin/inject/job-1',
    ]);
    mocks.fetch.mockReset().mockResolvedValueOnce(reply({}, 404)).mockResolvedValueOnce(reply({}));
    expect(await poll()).toEqual([200, { status: 'pending' }]);
  });

  it.each([
    ['a non-OK answer', async () => reply({}, 500), 502, 'Inject service returned 500.'],
    ['non-JSON', async () => new Response('<html>'), 502, 'Inject service returned non-JSON.'],
    ['a timeout', async () => Promise.reject(aborted()), 504, 'Inject service timed out.'],
    ['no connection', async () => Promise.reject(new TypeError('x')), 502, 'Inject service unreachable.'],
  ])('%s', async (_, answer, status, error) => {
    mocks.fetch.mockImplementation(answer);
    expect(await poll()).toEqual([status, { error }]);
  });

  it('without configuration is a 503', async () => {
    vi.stubEnv('INJECT_API_KEY', '');
    expect(await poll()).toEqual([503, { error: 'Inject service not configured.' }]);
  });
});

describe('the submit route', () => {
  it.each([
    ['post', { extract_claims: false }],
    ['tweet', { extract_claims: false }],
    ['news-story-single', {}],
  ])('sends a %s with its own body', async (type, extra) => {
    mocks.fetch.mockResolvedValue(reply({ jobId: 7 }));
    expect(await submit(type)).toEqual([202, { jobId: '7' }]);
    const [url, init] = mocks.fetch.mock.calls[0]!;
    expect(url).toBe('https://inject.example/inject');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer k', 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ space: 'world-affairs', url: 'https://news.example/a', type, ...extra });
  });

  it.each([
    ['a non-OK answer', async () => reply({}, 503), 502, 'Inject service returned 503.'],
    ['no job id', async () => reply({}), 502, 'Inject service response missing jobId.'],
    ['a timeout', async () => Promise.reject(aborted()), 504, 'Inject service timed out.'],
    ['no connection', async () => Promise.reject(new TypeError('x')), 502, 'Inject service unreachable.'],
  ])('%s', async (_, answer, status, error) => {
    mocks.fetch.mockImplementation(answer);
    expect(await submit('post')).toEqual([status, { error }]);
  });
});
