import { generateDebateOgImageResponse } from '~/core/debates/debate-og-image';
import { GeoChatRequestError, loadDebateOgPreview } from '~/core/debates/server/debate-source';
import { OG_GATEWAY_HOSTS, toSatoriImageSrc } from '~/core/og-share-image';

import { checkRankingOgIpRateLimit, getClientIp } from '../../ranking-og/rate-limit';
import { jsonResponse } from '../../ranking-og/route-utils';

export const runtime = 'nodejs';

/**
 * Renders the debate share card from query parameters, without a debate (GEO-2755).
 *
 * The published card is generated once at publish time from a real debate's stills and speakers,
 * which means it cannot be exercised at all until a debate has finished processing. This route
 * exists so the design can be reviewed and the claim-size ladder checked against real strings
 * before any of that is wired up.
 *
 * Shares the ranking card's IP limiter: this is public, unauthenticated image generation, and the
 * cost per request is the same shape.
 *
 * `?debate=<uuid>` renders one real processed debate — its claim, both speakers, their avatars and
 * their stills — and is the form worth sharing. The stills are presigned and expire in about
 * fifteen minutes, so they are resolved per request here rather than baked into a URL that would
 * quietly fall back to the placeholder field once they lapsed.
 *
 * Without it, every piece is a query parameter, which is what allows the design to be checked
 * against claim strings no debate has produced yet.
 *
 * `avatar1`/`avatar2` and `still1`/`still2` accept an `ipfs://` URI, a URL on one of our IPFS
 * gateways, or an image `data:` URL. Any other URL is dropped and the card draws its fallback:
 * this route is public and the renderer fetches whatever it is handed, so accepting a caller's
 * URL would let anyone make our server request a host of their choosing.
 */
export async function GET(req: Request): Promise<Response> {
  const rateLimit = await checkRankingOgIpRateLimit(getClientIp(req));
  if (!rateLimit.ok) {
    return jsonResponse(429, { ok: false, error: 'rate_limited', retryAfter: rateLimit.retryAfter });
  }

  const url = new URL(req.url);

  const debateId = url.searchParams.get('debate')?.trim();
  if (debateId) {
    try {
      const card = await loadDebateOgPreview(debateId);
      if (!card) {
        return jsonResponse(404, {
          ok: false,
          error: 'no_stills',
          hint: 'that debate has no speaker stills; it was rendered before geo-chat produced them',
        });
      }
      return generateDebateOgImageResponse(card);
    } catch (error) {
      const status = error instanceof GeoChatRequestError ? error.status : 502;
      return jsonResponse(status >= 400 && status < 500 ? 404 : 502, {
        ok: false,
        error: 'debate_unavailable',
        hint: `could not load debate ${debateId}`,
      });
    }
  }

  const claim = url.searchParams.get('claim')?.trim();
  if (!claim) {
    return jsonResponse(400, { ok: false, error: 'missing_claim', hint: 'pass ?debate=<uuid>, or ?claim=…' });
  }

  return generateDebateOgImageResponse({
    claim,
    speakers: [
      {
        name: url.searchParams.get('name1') ?? 'Alex Rivera',
        stance: url.searchParams.get('stance1') ?? 'Agrees',
        avatarSrc: resolveImage(url.searchParams.get('avatar1')),
        stillSrc: resolveImage(url.searchParams.get('still1')),
      },
      {
        name: url.searchParams.get('name2') ?? 'Sam Okafor',
        stance: url.searchParams.get('stance2') ?? 'Disagrees',
        avatarSrc: resolveImage(url.searchParams.get('avatar2')),
        stillSrc: resolveImage(url.searchParams.get('still2')),
      },
    ],
  });
}

/** Absent or refused is null, so the card falls back rather than rendering a broken image. */
function resolveImage(value: string | null): string | null {
  return toSatoriImageSrc(value, OG_GATEWAY_HOSTS);
}
