import { DEBATE_FEED_PARAM } from '~/core/debates/browse/debate-feed-url';
import { DEBATE_TIME_PARAM } from '~/core/debates/debate-timecode';
import { NavUtils } from '~/core/utils/utils';

import { RETURN_NONCE_PARAM } from './claim-page-return';

/**
 * The claim page's URL (GEO-3974): the claim's own route, with the debate it should lead with.
 *
 * `startSec` and `nonce` are the one-shot arrival params the page reads and strips — where the
 * Explore card that was playing had got to, and the return marker's nonce. The href a link renders
 * carries neither, so a copied or cmd-clicked link opens the page plainly.
 */
export function claimPageHref({
  spaceId,
  claimId,
  debateId = null,
  startSec = null,
  nonce = null,
}: {
  spaceId: string;
  claimId: string;
  debateId?: string | null;
  startSec?: number | null;
  nonce?: string | null;
}): string {
  const params = new URLSearchParams();
  if (debateId) params.set(DEBATE_FEED_PARAM, debateId);
  if (startSec !== null && Number.isFinite(startSec) && startSec >= 0) {
    params.set(DEBATE_TIME_PARAM, String(Math.floor(startSec)));
  }
  if (nonce) params.set(RETURN_NONCE_PARAM, nonce);
  const query = params.toString();
  const base = NavUtils.toEntity(spaceId, claimId);
  return query ? `${base}${base.includes('?') ? '&' : '?'}${query}` : base;
}
