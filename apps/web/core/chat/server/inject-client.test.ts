// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { InjectNotStartedError, startInjectJob } from './inject-client';

const submit = () =>
  startInjectJob('https://news.example/a', 'news-story-single').then(
    () => 'started',
    error => (error instanceof InjectNotStartedError ? 'not started' : 'unknown')
  );
const network = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } });

beforeEach(() => {
  vi.stubEnv('INJECT_BASE', 'https://inject.example');
  vi.stubEnv('INJECT_API_KEY', 'k');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  [200, 'started'],
  [400, 'not started'],
  [401, 'not started'],
  [422, 'not started'],
  [408, 'unknown'],
  [429, 'unknown'],
  [500, 'unknown'],
  [502, 'unknown'],
  [503, 'unknown'],
  [504, 'unknown'],
])('a %i answer is %s', async (status, expected) => {
  vi.stubGlobal('fetch', async () => Response.json({ jobId: 'j' }, { status }));
  expect(await submit()).toBe(expected);
});

it.each([
  ['ECONNREFUSED', 'not started'],
  ['UND_ERR_CONNECT_TIMEOUT', 'not started'],
  ['ECONNRESET', 'unknown'],
  ['UND_ERR_HEADERS_TIMEOUT', 'unknown'],
])('%s is %s', async (code, expected) => {
  vi.stubGlobal('fetch', async () => Promise.reject(network(code)));
  expect(await submit()).toBe(expected);
});

it('a timeout is unknown', async () => {
  vi.stubGlobal('fetch', async () => Promise.reject(new DOMException('aborted', 'AbortError')));
  expect(await submit()).toBe('unknown');
});
