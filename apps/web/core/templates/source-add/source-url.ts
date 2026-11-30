import { normalizeHttpUrl } from '~/core/utils/normalize-http-url';

export const MAX_SOURCE_URL_CHARS = 2_000;

const TRACKING_PARAM = /^(utm_[a-z_]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|yclid|twclid)$/i;
const X_HOST = /^(www\.|mobile\.|m\.)?(x|twitter)\.com$/i;

function xPost(url: URL): { user: string; statusId: string } | null {
  if (!X_HOST.test(url.hostname)) return null;
  const match = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)(?:\/|$)/.exec(url.pathname);
  return match ? { user: match[1]!, statusId: match[2]! } : null;
}

export function parseXPostUrl(rawUrl: string): { user: string; statusId: string } | null {
  try {
    return xPost(new URL(rawUrl));
  } catch {
    return null;
  }
}

function youtubeVideoId(url: URL): string | null {
  const host = url.hostname.replace(/^(www|m)\./i, '').toLowerCase();
  const id =
    host === 'youtu.be'
      ? url.pathname.slice(1)
      : host === 'youtube.com' && url.pathname === '/watch'
        ? url.searchParams.get('v')
        : null;
  return id && /^[\w-]{6,20}$/.test(id) ? id : null;
}

/** A pasted link as it is published: http(s), no credentials, no tracking parameters, no page anchor. */
export function cleanSourceUrl(input: string): string | null {
  const normalized = normalizeHttpUrl(input);
  if (!normalized || normalized.length > MAX_SOURCE_URL_CHARS) return null;
  const url = new URL(normalized);
  if (url.username || url.password || !url.hostname.includes('.')) return null;

  const post = xPost(url);
  if (post) return `https://x.com/${post.user}/status/${post.statusId}`;

  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
  }
  // `#/` and `#!` are routes in a single-page app, not anchors.
  if (!/^#[/!]/.test(url.hash)) url.hash = '';
  return url.toString();
}

/** Every spelling of a link a stored Web URL may have: either scheme, with or without `www.` or a trailing slash. */
export function sourceUrlVariants(cleanUrl: string): string[] {
  const url = new URL(cleanUrl);
  const post = xPost(url);
  const video = youtubeVideoId(url);
  const out = new Set<string>([cleanUrl]);
  const bases = post
    ? ['x.com', 'twitter.com'].map(host => `${host}/${post.user}/status/${post.statusId}`)
    : [`${url.host.replace(/^www\./i, '')}${url.pathname}${url.search}${url.hash}`];
  if (video) bases.push(`youtube.com/watch?v=${video}`, `youtu.be/${video}`);

  for (const base of bases) {
    const spellings = [base];
    if (!base.includes('?') && !base.includes('#')) {
      spellings.push(base.endsWith('/') ? base.slice(0, -1) : `${base}/`);
    }
    for (const spelling of spellings) {
      for (const prefix of ['https://', 'https://www.', 'http://', 'http://www.']) out.add(prefix + spelling);
    }
  }
  return [...out];
}

/** Whether two links name the same page, however each is spelled. */
export function isSameSourceUrl(a: string, b: string): boolean {
  const left = cleanSourceUrl(a);
  const right = cleanSourceUrl(b);
  return left !== null && right !== null && sourceUrlVariants(left).includes(right);
}

/** `reuters.com` for `https://www.reuters.com/…`: the name of a source whose page could not be read. */
export function sourceHostname(url: string): string {
  return new URL(url).hostname.replace(/^www\./i, '');
}
