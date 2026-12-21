import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ card: vi.fn() }));
vi.mock('~/core/debates/server/debate-link-metadata', () => ({ linkedDebateCard: mocks.card }));

const HEX = '01a13b2c93b4702384da0926a56c265a';
const UUID = '01A13B2C-93B4-7023-84DA-0926A56C265A';
const IMAGE = `/explore/debate-image/4582fbbee28a16589154f7e36f1ee3c5/${HEX}`;

async function get(id: string, variant = 'debates') {
  vi.stubEnv('NEXT_PUBLIC_APP_VARIANT', variant);
  vi.resetModules();
  const { GET } = await import('./route');
  return GET(new Request(`https://debates.geobrowser.io/og/${id}?v=3`), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  mocks.card.mockResolvedValue({ entity: {}, imagePath: IMAGE });
});
afterEach(() => {
  vi.unstubAllEnvs();
  mocks.card.mockReset();
});

describe('the old debates app’s share image, /og/<id>', () => {
  it('sends a debate’s, dashed or compact, to its image here', async () => {
    for (const id of [HEX, UUID]) {
      const response = await get(id);
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(`https://debates.geobrowser.io${IMAGE}`);
      expect(mocks.card).toHaveBeenLastCalledWith(HEX);
    }
  });

  it('falls back to the app’s own image, briefly cached, for a miss or an id that is not one', async () => {
    mocks.card.mockResolvedValue(null);
    for (const id of [HEX, 'nonsense']) {
      const response = await get(id);
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe('https://debates.geobrowser.io/opengraph-image');
      expect(response.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=300');
    }
    expect(mocks.card).toHaveBeenCalledTimes(1);
  });

  it('does not exist in Genesis', async () => {
    expect((await get(HEX, '')).status).toBe(404);
    expect(mocks.card).not.toHaveBeenCalled();
  });
});
