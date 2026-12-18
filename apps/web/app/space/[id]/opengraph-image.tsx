import { OG_CARD_CACHE, OG_FALLBACK_CACHE } from '~/core/og-cache';
import { ogShareImageSrc } from '~/core/og-share-image';
import { OG_IMAGE_CONTENT_TYPE, OG_IMAGE_SIZE, generateOgImage } from '~/core/opengraph';
import { geoDbSpacesDefault } from '~/core/templates/geodb-spaces-gate';
import { resolveSpaceTemplate } from '~/core/templates/space-registry';

import { cachedFetchSpace } from './cached-fetch-space';

export const alt = 'Geo Genesis';
export const size = OG_IMAGE_SIZE;
export const contentType = OG_IMAGE_CONTENT_TYPE;
// Not ISR (dynamic, never prerendered); a GeoDB card sets its own Cache-Control.

type Props = { params: Promise<{ id: string }> };

export default async function Image({ params }: Props) {
  const { id } = await params;
  // Deployment default only, as in the entity card: no cookies here.
  const template = resolveSpaceTemplate(id, { enabled: geoDbSpacesDefault() });
  // A GeoDB space has no Gaia entity: never fall back to Gaia, which can fail in a graph outage.
  if (template) {
    const mod = await template.loadHomeModule();
    const src = await mod.getHomeOgImage?.();
    return src
      ? generateOgImage(src, { cacheControl: OG_CARD_CACHE })
      : generateOgImage(undefined, { cacheControl: OG_FALLBACK_CACHE });
  }
  const space = await cachedFetchSpace(id);
  const entity = space?.entity;
  return generateOgImage(ogShareImageSrc(entity?.relations));
}
