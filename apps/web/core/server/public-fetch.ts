import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { Readable } from 'node:stream';
import zlib from 'node:zlib';

/** Thrown for a URL or address the server must not reach. */
export class BlockedAddressError extends Error {
  constructor(target: string) {
    super(`refusing to fetch ${target}`);
    this.name = 'BlockedAddressError';
  }
}

const V4_BLOCKED: readonly [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
// Inside 2000::/3, the ranges that are not ordinary public hosts or that embed an IPv4 address.
const V6_BLOCKED: readonly [string, number][] = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
];

const blockedV4 = new net.BlockList();
for (const [address, prefix] of V4_BLOCKED) blockedV4.addSubnet(address, prefix, 'ipv4');
const blockedV6 = new net.BlockList();
for (const [address, prefix] of V6_BLOCKED) blockedV6.addSubnet(address, prefix, 'ipv6');
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

/** Whether an IP address is an ordinary public host. IPv6 is an allowlist: only global unicast. */
export function isPublicAddress(address: string): boolean {
  switch (net.isIP(address)) {
    case 4:
      return !blockedV4.check(address, 'ipv4');
    case 6:
      return (
        !address.includes('%') &&
        !/^(0*:)*:?ffff:/i.test(address) &&
        globalV6.check(address, 'ipv6') &&
        !blockedV6.check(address, 'ipv6')
      );
    default:
      return false;
  }
}

/**
 * Whether a URL names a public host, as far as that shows before DNS. `new URL` has already turned the
 * hex, octal and integer IPv4 spellings into dotted form.
 */
export function hasPublicHost(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return isPublicAddress(host);
  return host.includes('.') && !/\.localhost\.?$/.test(host);
}

/** The URL, if the server may ask for it at all: http(s) on its default port, no credentials, no private literal. */
export function assertFetchableUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new BlockedAddressError('an invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedAddressError(url.protocol);
  if (url.username || url.password) throw new BlockedAddressError('a URL with credentials');
  if (url.port) throw new BlockedAddressError(`port ${url.port}`);
  // An IP literal never goes through `lookup`, so it is checked here.
  if (!hasPublicHost(url)) throw new BlockedAddressError(url.hostname);
  return url;
}

/** Whether the server may ask for a URL, before any DNS. */
export function isFetchableUrl(rawUrl: string): boolean {
  try {
    assertFetchableUrl(rawUrl);
    return true;
  } catch {
    return false;
  }
}

type LookupAll = (hostname: string) => Promise<readonly dns.LookupAddress[]>;

const systemLookup: LookupAll = hostname => dns.promises.lookup(hostname, { all: true });

/**
 * A socket `lookup` that refuses a host with any non-public address. The socket connects to the very
 * addresses checked here, so a DNS answer that changes in between (rebinding) can't slip past.
 */
export function guardedLookup(lookup: LookupAll = systemLookup): net.LookupFunction {
  return (hostname, options, callback) => {
    lookup(hostname).then(
      addresses => {
        const first = addresses[0];
        if (!first || addresses.some(({ address }) => !isPublicAddress(address))) {
          return callback(new BlockedAddressError(hostname), '', 0);
        }
        if (options.all) callback(null, [...addresses]);
        else callback(null, first.address, first.family);
      },
      error => callback(error as NodeJS.ErrnoException, '', 0)
    );
  };
}

export type PageResponse = { status: number; headers: http.IncomingHttpHeaders; body: Readable; discard: () => void };
export type RequestPage = (
  url: URL,
  init: { signal: AbortSignal; headers: Record<string, string> }
) => Promise<PageResponse>;

const requestPage: RequestPage = (url, { signal, headers }) =>
  new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        // A fresh socket each time: a pooled one would skip the address check.
        agent: false,
        lookup: guardedLookup(),
        signal,
        headers: { ...headers, 'Accept-Encoding': 'gzip, deflate, br' },
      },
      response =>
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: response,
          discard: () => request.destroy(),
        })
    );
    request.on('error', reject);
    request.end();
  });

function decompressed(response: PageResponse): Readable {
  const encoding = response.headers['content-encoding']?.trim().toLowerCase();
  const decoder =
    encoding === 'gzip' || encoding === 'x-gzip'
      ? zlib.createGunzip()
      : encoding === 'br'
        ? zlib.createBrotliDecompress()
        : encoding === 'deflate'
          ? zlib.createInflate()
          : null;
  if (!decoder) return response.body;
  response.body.on('error', error => decoder.destroy(error));
  return response.body.pipe(decoder);
}

/** The first `maxBytes` of the decompressed body, and whether there was more. */
export async function readCapped(
  response: PageResponse,
  maxBytes: number
): Promise<{ bytes: Buffer; truncated: boolean }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of decompressed(response)) {
    const buffer = Buffer.from(chunk as Buffer);
    chunks.push(buffer.subarray(0, Math.max(0, maxBytes - size)));
    size += buffer.length;
    if (size > maxBytes) break;
  }
  return { bytes: Buffer.concat(chunks), truncated: size > maxBytes };
}

function decodeHtml(bytes: Buffer, contentType: string): string {
  const declared =
    /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]+)/i.exec(bytes.subarray(0, 2_048).toString('latin1'))?.[1];
  try {
    return new TextDecoder(declared ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/**
 * A public URL's response, every redirect checked as the first address was. The caller reads the body
 * (`readCapped`) and must `discard` it.
 */
export async function openPublicUrl(
  rawUrl: string,
  {
    signal,
    headers,
    maxRedirects = 5,
    request = requestPage,
  }: { signal: AbortSignal; headers: Record<string, string>; maxRedirects?: number; request?: RequestPage }
): Promise<PageResponse> {
  let current = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const url = assertFetchableUrl(current);
    const response = await request(url, { signal, headers });
    const { location } = response.headers;
    if (response.status < 300 || response.status >= 400 || !location) return response;
    response.discard();
    try {
      current = new URL(location, url).toString();
    } catch {
      throw new Error('invalid redirect');
    }
  }
  throw new Error('too many redirects');
}

// Some pages put their metadata last, after well over 1 MB (a long Wikipedia article).
const DEFAULTS = { timeoutMs: 6_000, maxBytes: 3_000_000, maxRedirects: 4 };

const HTML_HEADERS = {
  Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
  'Accept-Language': 'en',
  'User-Agent': 'Mozilla/5.0 (compatible; GeoSourcePreview/1.0; +https://geobrowser.io)',
};

/** A public page's HTML. Throws when it can't be had: blocked, too slow, an error status, or not HTML. */
export async function fetchPublicHtml(
  rawUrl: string,
  {
    request = requestPage,
    timeoutMs = DEFAULTS.timeoutMs,
    maxBytes = DEFAULTS.maxBytes,
    maxRedirects = DEFAULTS.maxRedirects,
  }: { request?: RequestPage; timeoutMs?: number; maxBytes?: number; maxRedirects?: number } = {}
): Promise<string> {
  // One deadline for DNS, every redirect and the body together.
  const signal = AbortSignal.timeout(timeoutMs);
  const response = await openPublicUrl(rawUrl, { signal, headers: HTML_HEADERS, maxRedirects, request });
  try {
    if (response.status < 200 || response.status >= 300) throw new Error(`page answered ${response.status}`);
    const contentType = response.headers['content-type'] ?? '';
    if (!/^(text\/html|application\/xhtml\+xml)/i.test(contentType.trim())) throw new Error('not an HTML page');
    // Metadata sits at the top, so a long page is cut, not refused.
    return decodeHtml((await readCapped(response, maxBytes)).bytes, contentType);
  } finally {
    response.discard();
  }
}
