import { CAP_EXCEEDED_MESSAGE, capStream } from './cap-stream';
import { type GeoDbFailureOutcome, geoDbStatusOutcome, isTransientGeoDbFailure, reportGeoDbFailure } from './report';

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

// What the share-card renderer (Satori) decodes, by magic bytes rather than the declared type.
const SHARE_CARD_SIGNATURES: Record<string, readonly number[]> = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
};
const SHARE_CARD_MAX_BYTES = 4 * 1024 * 1024;

export type ShareCardImage =
  { ok: true; src: string } | { ok: false; host: string; outcome: GeoDbFailureOutcome; status: number | null };

function sniffShareCardType(bytes: Uint8Array): string | null {
  for (const [type, signature] of Object.entries(SHARE_CARD_SIGNATURES)) {
    if (signature.every((byte, i) => bytes[i] === byte)) return type;
  }
  return null;
}

/**
 * An allowlisted JPEG or PNG as a data URL for a share card, or why it couldn't be used. Fetched
 * here rather than through the HTTP proxy, which is closed to crawlers while the GeoDB gate is off.
 */
export async function fetchShareCardImage(src: string, timeoutMs = 6_000): Promise<ShareCardImage> {
  let url: URL;
  try {
    url = new URL(unproxiedImageUrl(src));
  } catch {
    return { ok: false, host: '', outcome: 'bad_image', status: null };
  }
  const fail = (outcome: GeoDbFailureOutcome, status: number | null = null): ShareCardImage => ({
    ok: false,
    host: url.hostname,
    outcome,
    status,
  });
  if (!isAllowedImageUrl(url)) return fail('bad_image');
  try {
    const result = await fetchAllowedImage(url, AbortSignal.timeout(timeoutMs));
    // A redirect off the allowlist, without a Location, or looping: lasting, not an outage.
    if (!result.ok) return fail('bad_image', result.status);
    const { response } = result;
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      return fail(geoDbStatusOutcome(response.status) ?? '4xx', response.status);
    }
    if (Number(response.headers.get('content-length') ?? 0) > SHARE_CARD_MAX_BYTES) {
      await response.body.cancel().catch(() => {});
      return fail('bad_image', response.status);
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await new Response(capStream(response.body, SHARE_CARD_MAX_BYTES)).arrayBuffer());
    } catch (error) {
      // The cap errors the stream; anything else here is the read timing out or dropping.
      if (error instanceof Error && error.message === CAP_EXCEEDED_MESSAGE) return fail('bad_image', response.status);
      throw error;
    }
    const type = sniffShareCardType(bytes);
    if (!type) return fail('bad_image', response.status);
    return { ok: true, src: `data:${type};base64,${Buffer.from(bytes).toString('base64')}` };
  } catch (error) {
    return fail(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network');
  }
}

/**
 * The first usable share-card image among `candidates`, or null for the default card. Failures are
 * reported; a transient one throws, so ISR keeps serving the last good card and retries soon,
 * instead of caching the default card for the route's whole revalidate period.
 */
export async function shareCardImageOrThrow(candidates: readonly string[], route: string): Promise<string | null> {
  let failure: Extract<ShareCardImage, { ok: false }> | null = null;
  for (const candidate of candidates) {
    const image = await fetchShareCardImage(candidate);
    if (image.ok) return image.src;
    failure = image;
  }
  if (!failure) return null;
  reportGeoDbFailure({ host: failure.host, route, outcome: failure.outcome, status: failure.status });
  if (isTransientGeoDbFailure(failure.outcome, failure.status)) {
    throw new Error(`Share card image unavailable (${failure.outcome})`);
  }
  return null;
}
