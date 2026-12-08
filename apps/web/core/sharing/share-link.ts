import { uuidToHex } from '~/core/id/normalize';
import { toHexId } from '~/core/utils/hex-id';
import { isValidId } from '~/core/utils/space-url';

export const SHARE_METHODS = ['copy_link', 'x', 'linkedin', 'reddit', 'native_share'] as const;
export const SHARE_CONTENT_TYPES = ['debate', 'lobby', 'availability', 'graph', 'claim', 'topic'] as const;
export type ShareMethod = (typeof SHARE_METHODS)[number];
export type ShareContentType = (typeof SHARE_CONTENT_TYPES)[number];
export type ShareAttribution = {
  share_id: string;
  share_content_type: ShareContentType;
  share_content_id: string;
  method: ShareMethod;
};
export type ShareLink = { url: string; attribution: ShareAttribution | null };

/**
 * The short code a shared link carries instead of the four campaign tags (GEO-3485), like YouTube's
 * `?si=`: one letter for the method, one for the content type, then the share UUID in base64url.
 * The content ID is the link's last path segment, so it is not repeated here.
 */
export const SHORT_SHARE_PARAM = 'si';
const METHOD_CODES: Record<ShareMethod, string> = {
  copy_link: 'c',
  x: 'x',
  linkedin: 'l',
  reddit: 'r',
  native_share: 'n',
};
const CONTENT_CODES: Record<ShareContentType, string> = {
  debate: 'd',
  lobby: 'l',
  availability: 'a',
  graph: 'g',
  // Explore's claim and topic cards (GEO-3968, GEO-3969). Their links are the entity's own page, whose last
  // path segment is the entity, so they take the short form.
  claim: 'c',
  topic: 't',
};
const SHORT_CODE = /^([a-z])([a-z])([A-Za-z0-9_-]{22})$/;
const CAMPAIGN_PARAMS = ['link_id', 'campaign_id', 'gclid', 'fbclid', 'msclkid', 'ttclid', 'twclid'];

export function shareUuid(value: unknown): string | null {
  if (typeof value !== 'string' || !isValidId(value)) return null;
  return uuidToHex(value);
}

function withoutCampaign(destination: string | URL): URL {
  const url = new URL(destination);
  // A new share belongs to this sender, rather than to the campaign they arrived through.
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('utm_') || key === SHORT_SHARE_PARAM || CAMPAIGN_PARAMS.includes(key))
      url.searchParams.delete(key);
  }
  return url;
}

function lastPathSegment(url: URL): string | undefined {
  return url.pathname.split('/').filter(Boolean).at(-1);
}

function hexToBase64Url(hex: string): string {
  const binary = String.fromCharCode(...(hex.match(/../g) ?? []).map(byte => parseInt(byte, 16)));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToHex(value: string): string {
  return toHexId(Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0)));
}

/**
 * The tagged URL the warehouse reads (GEO-3267): the analytics runtime only keeps `utm_*` tags in
 * `landing_page_url`, so a short link is expanded to this form before the page loads.
 */
function taggedUrl(destination: string | URL, attribution: ShareAttribution): string {
  const url = withoutCampaign(destination);
  url.searchParams.set('utm_source', attribution.method);
  url.searchParams.set('utm_medium', 'share');
  url.searchParams.set('utm_campaign', 'geo_share');
  url.searchParams.set(
    'utm_content',
    `v1:${attribution.share_content_type}:${attribution.share_content_id}:${attribution.share_id}`
  );
  return url.toString();
}

function shareAttribution(
  kind: ShareContentType,
  contentId: string,
  method: ShareMethod,
  shareId: string
): ShareAttribution | null {
  const content = shareUuid(contentId);
  const id = shareUuid(shareId);
  if (!content || !id) return null;
  return { share_id: id, share_content_type: kind, share_content_id: content, method };
}

/** Invalid target IDs still share their original destination; measurement never blocks sharing. */
export function createShareLink(
  destination: string,
  kind: ShareContentType,
  contentId: string,
  method: ShareMethod,
  shareId = crypto.randomUUID()
): ShareLink {
  const attribution = shareAttribution(kind, contentId, method, shareId);
  if (!attribution) return { url: destination, attribution: null };
  const content = attribution.share_content_id;
  const id = attribution.share_id;
  const url = withoutCampaign(destination);
  // The short form recovers the content ID from the path; a destination that does not end in it
  // keeps the long tags rather than losing its content.
  if (shareUuid(lastPathSegment(url)) !== content) return { url: taggedUrl(url, attribution), attribution };
  url.searchParams.set(SHORT_SHARE_PARAM, `${METHOD_CODES[method]}${CONTENT_CODES[kind]}${hexToBase64Url(id)}`);
  return { url: url.toString(), attribution };
}

/**
 * A shared link to another site, which has no proxy to expand the short code (debates.geobrowser.io,
 * GEO-3695): always the long tags, which that site's analytics read from `landing_page_url`.
 */
export function createTaggedShareLink(
  destination: string,
  kind: ShareContentType,
  contentId: string,
  method: ShareMethod,
  shareId = crypto.randomUUID()
): ShareLink {
  const attribution = shareAttribution(kind, contentId, method, shareId);
  if (!attribution) return { url: destination, attribution: null };
  return { url: taggedUrl(destination, attribution), attribution };
}

function parseShortCode(url: URL): ShareAttribution | null {
  const match = SHORT_CODE.exec(url.searchParams.get(SHORT_SHARE_PARAM) ?? '');
  if (!match) return null;
  const method = SHARE_METHODS.find(m => METHOD_CODES[m] === match[1]);
  const kind = SHARE_CONTENT_TYPES.find(k => CONTENT_CODES[k] === match[2]);
  const content = shareUuid(lastPathSegment(url));
  // SHORT_CODE admits only 22 base64url characters, which always decode to the 16 bytes of a UUID.
  const id = shareUuid(base64UrlToHex(match[3]));
  if (!method || !kind || !content || !id) return null;
  return { share_id: id, share_content_type: kind, share_content_id: content, method };
}

function parseTags(params: URLSearchParams): ShareAttribution | null {
  if (params.get('utm_medium') !== 'share' || params.get('utm_campaign') !== 'geo_share') return null;
  const method = params.get('utm_source');
  const content = params.get('utm_content');
  if (!SHARE_METHODS.includes(method as ShareMethod) || !content || content.length > 100) return null;
  const [version, kind, contentId, shareId, extra] = content.split(':');
  if (version !== 'v1' || extra !== undefined || !SHARE_CONTENT_TYPES.includes(kind as ShareContentType)) return null;
  const id = shareUuid(shareId);
  const target = shareUuid(contentId);
  if (!id || !target) return null;
  return {
    share_id: id,
    share_content_type: kind as ShareContentType,
    share_content_id: target,
    method: method as ShareMethod,
  };
}

/** Reads either form of a shared link: the short code, or the long tags older links carry. */
export function parseShareLink(link: string | URL): ShareAttribution | null {
  const url = new URL(link);
  return parseShortCode(url) ?? parseTags(url.searchParams);
}

/**
 * Where a short shared link lands: the same destination with the long tags in place of the code,
 * or null when the link has no valid code (it then opens as it is).
 */
export function expandShareLink(link: string | URL): string | null {
  const url = new URL(link);
  const attribution = parseShortCode(url);
  return attribution ? taggedUrl(url, attribution) : null;
}
