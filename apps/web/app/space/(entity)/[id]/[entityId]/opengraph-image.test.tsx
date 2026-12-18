import { beforeEach, describe, expect, it, vi } from 'vitest';

import { OG_CARD_CACHE, OG_FALLBACK_CACHE } from '~/core/og-cache';

const generateOgImage = vi.hoisted(() => vi.fn(async () => new Response('jpeg')));
const getEntityOgImage = vi.hoisted(() => vi.fn());

vi.mock('~/core/opengraph', () => ({ OG_IMAGE_CONTENT_TYPE: 'image/jpeg', OG_IMAGE_SIZE: {}, generateOgImage }));
vi.mock('~/core/templates/geodb-spaces-gate', () => ({ geoDbSpacesDefault: () => true }));
vi.mock('~/core/templates/space-registry', () => ({
  resolveSpaceEntityTemplate: () => ({ loadEntityModule: async () => ({ getEntityOgImage }) }),
}));
vi.mock('./cached-fetch-entity', () => ({ cachedFetchEntityPage: vi.fn() }));
vi.mock('~/core/debates/server/debate-visibility', () => ({ fetchDebateVisibility: vi.fn() }));

const { default: Image } = await import('./opengraph-image');

const props = { params: Promise.resolve({ id: 'space', entityId: 'place' }) };

beforeEach(() => {
  generateOgImage.mockClear();
  getEntityOgImage.mockReset();
});

describe('GeoDB template share cards', () => {
  it('caches a card with the place photo for a day', async () => {
    getEntityOgImage.mockResolvedValue('data:image/jpeg;base64,/9j/');
    await Image(props);
    expect(generateOgImage).toHaveBeenCalledWith('data:image/jpeg;base64,/9j/', { cacheControl: OG_CARD_CACHE });
  });

  it('serves the default card briefly cached when the photo failed, instead of erroring', async () => {
    getEntityOgImage.mockResolvedValue(null);
    await expect(Image(props)).resolves.toBeInstanceOf(Response);
    expect(generateOgImage).toHaveBeenCalledWith(undefined, { cacheControl: OG_FALLBACK_CACHE });
  });
});
