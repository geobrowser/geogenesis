import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FILEBASE_GATEWAY_READ_PATH } from '~/core/constants';

const mocks = vi.hoisted(() => ({ render: vi.fn((_card: unknown) => new Response('image')) }));

vi.mock('../../ranking-og/rate-limit', () => ({
  checkRankingOgIpRateLimit: async () => ({ ok: true }),
  getClientIp: () => '203.0.113.7',
}));
vi.mock('~/core/debates/debate-og-image', () => ({ generateDebateOgImageResponse: mocks.render }));

const { GET } = await import('./route');

async function speakersFor(params: Record<string, string>) {
  const query = new URLSearchParams({ claim: 'A claim', ...params });
  await GET(new Request(`https://example.test/api/debate-og/preview?${query}`));
  return (mocks.render.mock.calls[0]![0] as { speakers: { avatarSrc: string | null; stillSrc: string | null }[] })
    .speakers;
}

describe('GET /api/debate-og/preview', () => {
  beforeEach(() => mocks.render.mockClear());

  it.each([
    'http://probe.example/s1',
    'https://probe.example/a.png',
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost:3000/a.png',
    `${new URL(FILEBASE_GATEWAY_READ_PATH).origin}.probe.example/a.png`,
    '/a.png',
  ])('never hands %s to the renderer', async src => {
    const speakers = await speakersFor({ avatar1: src, still1: src, avatar2: src, still2: src });
    expect(speakers.flatMap(s => [s.avatarSrc, s.stillSrc])).toEqual([null, null, null, null]);
  });

  it('still resolves IPFS images through our gateway', async () => {
    const [first] = await speakersFor({ still1: 'ipfs://QmAbc', avatar1: `${FILEBASE_GATEWAY_READ_PATH}QmDef` });
    expect(first!.stillSrc).toBe(`${FILEBASE_GATEWAY_READ_PATH}QmAbc`);
    expect(first!.avatarSrc).toBe(`${FILEBASE_GATEWAY_READ_PATH}QmDef`);
  });
});
