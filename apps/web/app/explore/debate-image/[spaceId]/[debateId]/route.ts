import { IdUtils } from '@geoprotocol/geo-sdk/lite';

import EntityShareImage from '~/app/space/(entity)/[id]/[entityId]/opengraph-image';

/**
 * A debate page's share image at an address `/explore?entry=` can name: the file convention's own URL
 * carries a build hash. Outside `/api`, which robots.txt closes to preview crawlers.
 */
export async function GET(_: Request, { params }: { params: Promise<{ spaceId: string; debateId: string }> }) {
  const { spaceId, debateId } = await params;
  if (!IdUtils.isValid(spaceId) || !IdUtils.isValid(debateId)) return new Response(null, { status: 404 });
  const image = await EntityShareImage({ params: Promise.resolve({ id: spaceId, entityId: debateId }) });
  image.headers.set('cache-control', 'public, max-age=3600, s-maxage=86400');
  return image;
}
