/**
 * The image proxy's rules (`/api/geodb/image`): host allowlist on every redirect hop, a
 * Wikimedia-compliant User-Agent, raster types only and a size cap. Shared with share-card renders.
 */

export const ALLOWED_IMAGE_HOSTS: ReadonlySet<string> = new Set([
  'commons.wikimedia.org',
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
  'ipfs.io',
  'gateway.pinata.cloud',
]);

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 3;

// Raster only: an SVG from a public IPFS gateway could carry script and runs on our origin.
export const ALLOWED_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);

const PROXY_PREFIX = '/api/geodb/image?';

/** Default port only: an explicit one would let callers probe ports on the allowlisted hosts. */
export function isAllowedImageUrl(url: URL): boolean {
  return url.protocol === 'https:' && url.port === '' && ALLOWED_IMAGE_HOSTS.has(url.hostname);
}

type FetchResult = { ok: true; response: Response } | { ok: false; status: number };

/** Follows redirects by hand so every hop is checked against the host allowlist. */
export async function fetchAllowedImage(start: URL, signal: AbortSignal): Promise<FetchResult> {
  let target = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(target.toString(), {
      headers: {
        'User-Agent': 'GeoBrowser/1.0 (https://geobrowser.io; travel-images)',
        Accept: 'image/avif,image/webp,image/jpeg,image/png,*/*;q=0.8',
      },
      redirect: 'manual',
      signal,
    });

    if (response.status < 300 || response.status >= 400) return { ok: true, response };

    await response.body?.cancel().catch(() => {});
    const location = response.headers.get('location');
    if (!location) return { ok: false, status: 502 };
    let next: URL;
    try {
      next = new URL(location, target);
    } catch {
      return { ok: false, status: 502 };
    }
    if (!isAllowedImageUrl(next)) return { ok: false, status: 403 };
    target = next;
  }
  return { ok: false, status: 508 };
}

/** The upstream URL behind a `/api/geodb/image?url=…` src, or the src itself when it isn't proxied. */
export function unproxiedImageUrl(src: string): string {
  if (!src.startsWith(PROXY_PREFIX)) return src;
  return new URLSearchParams(src.slice(PROXY_PREFIX.length)).get('url') ?? src;
}

// What the share-card renderer (Satori) decodes.
const SHARE_CARD_TYPES = new Set(['image/jpeg', 'image/png']);
const SHARE_CARD_MAX_BYTES = 4 * 1024 * 1024;

/**
 * An allowlisted image as a data URL for a share card, or null when it can't be used. Fetched here
 * rather than through the HTTP proxy, which is closed to crawlers while the GeoDB gate is off.
 */
export async function fetchShareCardImage(src: string, timeoutMs = 6_000): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(unproxiedImageUrl(src));
  } catch {
    return null;
  }
  if (!isAllowedImageUrl(url)) return null;
  try {
    const result = await fetchAllowedImage(url, AbortSignal.timeout(timeoutMs));
    if (!result.ok) return null;
    const { response } = result;
    const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (!response.ok || !SHARE_CARD_TYPES.has(type) || declared > SHARE_CARD_MAX_BYTES) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > SHARE_CARD_MAX_BYTES) return null;
    return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
  } catch {
    return null;
  }
}
