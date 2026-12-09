import { fetchFxTweet } from '~/core/server/fx-twitter';
import { BlockedAddressError, fetchPublicHtml } from '~/core/server/public-fetch';
import { parsePageMetadata } from '~/core/templates/source-add/server/page-metadata';
import type { SourcePreview } from '~/core/templates/source-add/source-preview';
import { cleanSourceUrl, parseXPostUrl } from '~/core/templates/source-add/source-url';
import { createPromiseTtlCache } from '~/core/utils/promise-ttl-cache';

import { getClientIp } from '../../client-ip';
import { isSameOrigin } from '../../same-origin';
import { sourcePreviewIpLimit } from './rate-limit';

export const runtime = 'nodejs';
export const maxDuration = 15;

const X_TIMEOUT_MS = 5_000;
const pagePreviews = createPromiseTtlCache<SourcePreview>({ ttlMs: 60 * 60 * 1000, maxEntries: 128 });
const X_USER_AGENT = 'Mozilla/5.0 (compatible; GeoSourcePreview/1.0; +https://geobrowser.io)';

async function readXPost(post: { user: string; statusId: string }): Promise<SourcePreview | null> {
  const tweet = await fetchFxTweet(post, { timeoutMs: X_TIMEOUT_MS, userAgent: X_USER_AGENT });
  if (!tweet) return null;
  const text = typeof tweet.text === 'string' ? [...tweet.text.replace(/\s+/g, ' ').trim()] : [];
  const seconds = tweet.created_timestamp;
  return {
    title: text.length > 300 ? `${text.slice(0, 299).join('')}…` : text.join('') || null,
    siteName: null,
    publishedAt: typeof seconds === 'number' && seconds > 0 ? new Date(seconds * 1_000).toISOString() : null,
  };
}

/**
 * Title, publisher and date of a pasted link, for the Sources "+" (GEO-3862). No model is involved.
 * A page that can't be read is a 200 with `preview: null`: the link can still be published.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: 'Forbidden' }, { status: 403 });

  try {
    const { success, reset } = await sourcePreviewIpLimit.limit(getClientIp(request));
    if (!success) {
      const retryAfter = Math.max(1, Math.ceil((reset - Date.now()) / 1_000));
      return Response.json(
        { error: 'Rate limit exceeded.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      );
    }
  } catch (error) {
    if (process.env.NODE_ENV === 'production') {
      console.error('[source-preview] rate limiter unavailable, refusing', error);
      return Response.json({ error: 'Rate limit unavailable.' }, { status: 503 });
    }
  }

  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  const url = typeof body?.url === 'string' ? cleanSourceUrl(body.url) : null;
  if (!url) return Response.json({ error: 'invalid_url' }, { status: 400 });

  try {
    const post = parseXPostUrl(url);
    const preview = post
      ? await readXPost(post)
      : await pagePreviews.get(url, async () => parsePageMetadata(await fetchPublicHtml(url), url));
    return Response.json({ preview });
  } catch (error) {
    if (error instanceof BlockedAddressError) return Response.json({ error: 'blocked_url' }, { status: 400 });
    // The host only: a pasted link can carry private query parameters.
    console.warn('[source-preview] page not read', new URL(url).hostname, (error as Error)?.name);
    return Response.json({ preview: null });
  }
}
