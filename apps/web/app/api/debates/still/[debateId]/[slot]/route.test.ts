// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GET } from './route';

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), fetch: vi.fn() }));
vi.mock('~/core/debates/server/geo-chat-base-url', () => ({ geoChatBaseUrl: () => 'https://chat.example' }));
vi.mock('~/core/explore/resolve-still-redirect', () => ({ resolveStillUrl: mocks.resolve }));

const debateId = '5f0c3bb27f0e4d0a9d4c1b2a3c4d5e6f';
const get = (query = '', slot = '1') =>
  GET(new Request(`https://geo.test/api/debates/still/${debateId}/${slot}${query}`), {
    params: Promise.resolve({ debateId, slot }),
  });

beforeEach(() => {
  mocks.resolve.mockReset().mockResolvedValue('https://media.example/cached.jpg');
  mocks.fetch.mockReset();
  vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(() => vi.unstubAllGlobals());

it('serves the cached signed URL on the initial request', async () => {
  const response = await get();
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe('https://media.example/cached.jpg');
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('bypasses a failed cached URL and does not cache the recovery redirect', async () => {
  mocks.fetch.mockResolvedValue(
    new Response(null, { status: 302, headers: { location: 'https://media.example/fresh.jpg' } })
  );
  const response = await get('?refresh=1');
  expect(mocks.resolve).not.toHaveBeenCalled();
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe('https://media.example/fresh.jpg');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(mocks.fetch).toHaveBeenCalledWith(
    expect.stringContaining('speaker_still_slot_1/content'),
    expect.objectContaining({ redirect: 'manual', cache: 'no-store' })
  );
});

it('does not cache a transient failure', async () => {
  mocks.fetch.mockRejectedValue(new Error('timeout'));
  const response = await get('?refresh=1');
  expect(response.status).toBe(504);
  expect(response.headers.get('cache-control')).toBe('no-store');
});

it('rejects an invalid slot before querying upstream', async () => {
  expect((await get('', '3')).status).toBe(404);
  expect(mocks.resolve).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled();
});
