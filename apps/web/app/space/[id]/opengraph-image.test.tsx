import { beforeEach, describe, expect, it, vi } from 'vitest';

import { OG_CARD_CACHE, OG_FALLBACK_CACHE } from '~/core/og-cache';

const generateOgImage = vi.hoisted(() => vi.fn(async () => new Response('jpeg')));
const getHomeOgImage = vi.hoisted(() => vi.fn());
const cachedFetchSpace = vi.hoisted(() => vi.fn());
const template = vi.hoisted(() => ({ current: true }));

vi.mock('~/core/opengraph', () => ({ OG_IMAGE_CONTENT_TYPE: 'image/jpeg', OG_IMAGE_SIZE: {}, generateOgImage }));
vi.mock('~/core/templates/geodb-spaces-gate', () => ({ geoDbSpacesDefault: () => true }));
vi.mock('~/core/templates/space-registry', () => ({
  resolveSpaceTemplate: () => (template.current ? { loadHomeModule: async () => ({ getHomeOgImage }) } : null),
}));
vi.mock('./cached-fetch-space', () => ({ cachedFetchSpace }));

const { default: Image } = await import('./opengraph-image');

const props = { params: Promise.resolve({ id: 'space' }) };

beforeEach(() => {
  generateOgImage.mockClear();
  getHomeOgImage.mockReset();
  cachedFetchSpace.mockReset().mockResolvedValue({ entity: { relations: [] } });
  template.current = true;
});

describe('space home share card', () => {
  it('caches a GeoDB space card with its photo for a day', async () => {
    getHomeOgImage.mockResolvedValue('data:image/jpeg;base64,/9j/');
    await Image(props);
    expect(generateOgImage).toHaveBeenCalledWith('data:image/jpeg;base64,/9j/', { cacheControl: OG_CARD_CACHE });
    expect(cachedFetchSpace).not.toHaveBeenCalled();
  });

  it('gives a GeoDB space without a photo the default card, briefly cached, never reading Gaia', async () => {
    getHomeOgImage.mockResolvedValue(null);
    cachedFetchSpace.mockRejectedValue(new Error('graph down'));
    await expect(Image(props)).resolves.toBeInstanceOf(Response);
    expect(generateOgImage).toHaveBeenCalledWith(undefined, { cacheControl: OG_FALLBACK_CACHE });
    expect(cachedFetchSpace).not.toHaveBeenCalled();
  });

  it('keeps the Gaia card for other spaces', async () => {
    template.current = false;
    await Image(props);
    expect(cachedFetchSpace).toHaveBeenCalledWith('space');
  });
});
