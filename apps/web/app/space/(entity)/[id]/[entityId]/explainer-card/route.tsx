import { IdUtils } from '@geoprotocol/geo-sdk/lite';

import { isHiddenEntity } from '~/core/moderation/hidden';
import { inlineOgImage } from '~/core/og-image-inline';
import { generateExplainerCardResponse } from '~/core/pages/explainer-card-image';
import { explainerSourceOf, isExplainerEntity } from '~/core/pages/share-card';
import { NO_SHARE, readExplainerShare } from '~/core/pages/share-meta';

import { cachedFetchEntityPage } from '../cached-fetch-entity';
import { checkRankingOgIpRateLimit, getClientIp } from '~/app/api/ranking-og/rate-limit';
import { jsonResponse } from '~/app/api/ranking-og/route-utils';
import { cachedFetchSpace } from '~/app/space/[id]/cached-fetch-space';

export const runtime = 'nodejs';

const CARD_CACHE = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';
const DEGRADED_CACHE = 'public, max-age=300, s-maxage=300';
const IMAGE_SIZE = 630;
const IMAGE_TIMEOUT_MS = 2500;

/**
 * An Explainer's link preview (`og:image`, `twitter:image`), from its front matter. Public: crawlers
 * are signed out. `v` only busts caches. Images come only from Geo's IPFS gateways.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string; entityId: string }> }
): Promise<Response> {
  const rateLimit = await checkRankingOgIpRateLimit(getClientIp(req));
  if (!rateLimit.ok) return jsonResponse(429, { ok: false, error: 'rate_limited', retryAfter: rateLimit.retryAfter });

  const { id: spaceId, entityId } = await params;
  if (!IdUtils.isValid(spaceId) || !IdUtils.isValid(entityId))
    return jsonResponse(400, { ok: false, error: 'invalid_id' });

  try {
    const entity = (await cachedFetchEntityPage(entityId, spaceId))?.entity ?? null;
    if (!entity || isHiddenEntity(entity) || !isExplainerEntity(entity.types)) {
      const notFound = jsonResponse(404, { ok: false, error: 'not_found' });
      notFound.headers.set('Cache-Control', DEGRADED_CACHE);
      return notFound;
    }
    const source = explainerSourceOf(entity.values, spaceId);
    const share = source ? readExplainerShare(source) : NO_SHARE;
    const [space, image] = await Promise.all([
      share.card.eyebrow ? null : cachedFetchSpace(spaceId).catch(() => null),
      share.card.image ? inlineOgImage(share.card.image, IMAGE_SIZE, IMAGE_TIMEOUT_MS) : null,
    ]);
    const response = await generateExplainerCardResponse({
      title: share.title ?? entity.name ?? 'Explainer',
      eyebrow: share.card.eyebrow ?? space?.entity?.name ?? null,
      description: share.description,
      stat: share.card.stat ?? null,
      imageSrc: image?.src ?? null,
      theme: share.theme,
    });
    response.headers.set('Cache-Control', image?.timedOut ? DEGRADED_CACHE : CARD_CACHE);
    return response;
  } catch (error) {
    console.error('Explainer card failed', error);
    return jsonResponse(502, { ok: false, error: 'card_unavailable' });
  }
}
