import { geoChatBaseUrl } from '~/core/debates/server/geo-chat-base-url';

export const runtime = 'nodejs';

/** A reel, once cut, changes only on a re-cut; a viewer's Retry reads geo-chat directly. */
export const MOMENTS_CACHE = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=3600';
/** No moments yet: extraction lands minutes after a debate ends. */
export const NO_MOMENTS_CACHE = 'public, max-age=0, s-maxage=60, stale-while-revalidate=60';
const NO_STORE = 'no-store';
const FETCH_TIMEOUT_MS = 4000;

/**
 * GET /api/debates/<debateId>/moments
 *
 * geo-chat's public `GET /debates/{id}/claims`, read unsigned and served verbatim with a shared
 * cache, so the Explore cards' moments reads reach geo-chat once per debate per window instead of
 * once per viewer. Takes the dashless lowercase id only, so each debate has one cache key.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ debateId: string }> }): Promise<Response> {
  const { debateId } = await params;
  if (!/^[0-9a-f]{32}$/.test(debateId)) return text('Not found', 404, NO_STORE);

  const base = upstreamBase();
  if (!base) return text('Moments upstream unconfigured', 503, NO_STORE);

  let upstream: Response;
  try {
    upstream = await fetch(`${base}/debates/${debateId}/claims`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    return text('Upstream timeout', 504, NO_STORE);
  }
  if (!upstream.ok) {
    await upstream.body?.cancel();
    return text('Upstream error', upstream.status, NO_STORE);
  }

  let payload: unknown;
  try {
    payload = await upstream.json();
  } catch {
    return text('Upstream error', 502, NO_STORE);
  }
  const moments = (payload as { moments?: unknown } | null)?.moments;
  const hasMoments = Array.isArray(moments) && moments.length > 0;
  return Response.json(payload, { headers: { 'Cache-Control': hasMoments ? MOMENTS_CACHE : NO_MOMENTS_CACHE } });
}

/** An absolute geo-chat host; in dev, the `/geo-chat-proxy` rewrite's target when the base is relative. */
function upstreamBase(): string | null {
  const base = geoChatBaseUrl();
  if (/^https?:\/\//.test(base)) return base;
  const proxyTarget = process.env.NODE_ENV === 'development' ? process.env.GEO_CHAT_PROXY_TARGET : undefined;
  return proxyTarget && /^https?:\/\//.test(proxyTarget) ? proxyTarget.replace(/\/+$/, '') : null;
}

function text(body: string, status: number, cacheControl: string) {
  return new Response(body, { status, headers: { 'Cache-Control': cacheControl } });
}
