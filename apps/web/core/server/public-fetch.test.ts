// @vitest-environment node
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';

import {
  BlockedAddressError,
  type RequestPage,
  assertFetchableUrl,
  fetchPublicHtml,
  guardedLookup,
  isFetchableUrl,
  isPublicAddress,
  openPublicUrl,
  readCapped,
} from './public-fetch';

describe('isPublicAddress', () => {
  it.each(['8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.0.1', '2606:4700::1111'])('%s is public', address =>
    expect(isPublicAddress(address)).toBe(true)
  );
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '127.9.9.9',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1',
    'fd12::1',
    'fe80::1',
    'fe80::1%en0',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:8.8.8.8',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '2001:db8::1',
    '2001::1',
    'example.com',
    '',
  ])('%s is not', address => expect(isPublicAddress(address)).toBe(false));
});

describe('assertFetchableUrl', () => {
  it.each(['https://example.com/a', 'http://example.com/', 'https://8.8.8.8/', 'https://[2606:4700::1111]/'])(
    'allows %s',
    url => expect(assertFetchableUrl(url).href).toBe(new URL(url).href)
  );
  it.each([
    'ftp://example.com',
    'file:///etc/passwd',
    'gopher://example.com',
    'https://u:p@example.com/',
    'http://example.com:8080/',
    'http://localhost/',
    'http://127.0.0.1/',
    'http://127.1/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://0177.0.0.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fe80::1]/',
    'nonsense',
  ])('blocks %s', url => expect(() => assertFetchableUrl(url)).toThrow(BlockedAddressError));
});

describe('isFetchableUrl', () => {
  const host = (name: string) => `http://${name.includes(':') && !name.startsWith('[') ? `[${name}]` : name}/`;
  it.each([
    ['localhost'],
    ['app.localhost'],
    ['127.0.0.1'],
    ['127.255.255.255'],
    ['0.0.0.0'],
    ['10.0.0.1'],
    ['10.255.255.255'],
    ['192.168.0.1'],
    ['192.168.255.255'],
    ['172.16.0.1'],
    ['172.31.255.255'],
    ['169.254.169.254'],
    ['::1'],
    ['[::1]'],
    ['::'],
    ['[::]'],
    ['fc00::1'],
    ['fd12::abcd'],
    ['fe80::1'],
    ['FE80::1'],
    ['0:0:0:0:0:0:0:1'],
    ['[0:0:0:0:0:0:0:1]'],
    ['0:0:0:0:0:0:0:0'],
    ['::ffff:127.0.0.1'],
    ['[::ffff:127.0.0.1]'],
    ['::ffff:10.0.0.1'],
    ['::ffff:7f00:1'],
    ['::FFFF:C0A8:0001'],
    ['2002:7f00:0001::'],
    ['2002:c0a8:0001::'],
    // inet_aton encodings. `new URL()` keeps the hostname as written and a resolver takes all of
    // these, so a check that only reads dotted-decimal sees an ordinary name. The 169.254.169.254
    // rows are the ones that matter — that is the cloud metadata address.
    ['2130706433'],
    ['0x7f000001'],
    ['0177.0.0.1'],
    ['127.1'],
    ['127.0.1'],
    ['2852039166'],
    ['0xA9FEA9FE'],
    ['0251.0376.0251.0376'],
    ['0xa9.0xfe.0xa9.0xfe'],
    ['3232235777'],
    ['0300.0250.0.1'],
  ])('blocks %s', name => expect(isFetchableUrl(host(name))).toBe(false));

  it.each([
    ['example.com'],
    ['api.fxtwitter.com'],
    ['x.com'],
    ['8.8.8.8'],
    ['172.15.0.1'],
    ['172.32.0.1'],
    ['11.0.0.1'],
    ['192.169.0.1'],
    ['2606:4700:4700::1111'],
    // The same encodings of a public address.
    ['134744072'],
    ['0x08080808'],
    ['fac.ad'],
    ['1e100.net'],
  ])('allows %s', name => expect(isFetchableUrl(host(name))).toBe(true));

  // Public addresses written inside IPv6, and names `new URL` refuses as malformed IPv4.
  it.each([['::ffff:8.8.8.8'], ['2002:0808:0808::'], ['8.8.8.8.8'], ['256.1.1.1'], ['099.1.1.1']])(
    'refuses %s too',
    name => expect(isFetchableUrl(host(name))).toBe(false)
  );
});

describe('guardedLookup', () => {
  const run = (addresses: { address: string; family: number }[], all = true) =>
    new Promise<{ error: unknown; result: unknown }>(resolve =>
      guardedLookup(async () => addresses)('host.example', { all }, (error, result) => resolve({ error, result }))
    );

  it('hands the socket exactly the addresses it checked', async () => {
    const addresses = [{ address: '8.8.8.8', family: 4 }];
    expect(await run(addresses)).toEqual({ error: null, result: addresses });
    expect(await run(addresses, false)).toEqual({ error: null, result: '8.8.8.8' });
  });

  it.each([[['127.0.0.1']], [['8.8.8.8', '10.0.0.1']], [['::1']], [[] as string[]]])(
    'refuses a host on %j',
    async list => {
      const { error } = await run(list.map(address => ({ address, family: address.includes(':') ? 6 : 4 })));
      expect(error).toBeInstanceOf(BlockedAddressError);
    }
  );
});

type Answer = {
  status?: number;
  location?: string;
  type?: string;
  encoding?: string;
  body?: string | Buffer | Readable;
};

function serve(answers: Record<string, Answer>) {
  const discard = vi.fn();
  const request = vi.fn<RequestPage>(async url => {
    const answer = answers[url.href];
    if (!answer) throw new Error(`unexpected request ${url.href}`);
    return {
      status: answer.status ?? 200,
      headers: {
        'content-type': answer.type ?? 'text/html; charset=utf-8',
        ...(answer.location ? { location: answer.location } : {}),
        ...(answer.encoding ? { 'content-encoding': answer.encoding } : {}),
      },
      body: answer.body instanceof Readable ? answer.body : Readable.from([Buffer.from(answer.body ?? '')]),
      discard,
    };
  });
  return { request, discard };
}

describe('fetchPublicHtml', () => {
  it('follows redirects to the page, relative ones included', async () => {
    const { request, discard } = serve({
      'https://example.com/a': { status: 301, location: '/b' },
      'https://example.com/b': { status: 302, location: 'https://www.example.com/c' },
      'https://www.example.com/c': { body: '<title>Hi</title>' },
    });
    expect(await fetchPublicHtml('https://example.com/a', { request })).toBe('<title>Hi</title>');
    expect(discard).toHaveBeenCalledTimes(3);
  });

  it.each([
    'http://127.0.0.1/',
    'http://169.254.169.254/',
    'file:///etc/passwd',
    'http://[::1]/',
    'http://example.com:22/',
  ])('stops at a redirect to %s without asking it', async location => {
    const { request } = serve({ 'https://example.com/a': { status: 302, location } });
    await expect(fetchPublicHtml('https://example.com/a', { request })).rejects.toBeInstanceOf(BlockedAddressError);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('gives up on a redirect loop', async () => {
    const { request } = serve({ 'https://example.com/a': { status: 302, location: '/a' } });
    await expect(fetchPublicHtml('https://example.com/a', { request, maxRedirects: 2 })).rejects.toThrow('redirects');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it.each([{ status: 404 }, { status: 500 }, { type: 'application/pdf' }, { type: '' }])('refuses %j', async answer => {
    const { request } = serve({ 'https://example.com/a': answer });
    await expect(fetchPublicHtml('https://example.com/a', { request })).rejects.toThrow();
  });

  it('cuts a body at the cap, counted after decompression', async () => {
    const bomb = zlib.gzipSync(Buffer.alloc(20_000_000, 'a'));
    const { request } = serve({ 'https://example.com/a': { encoding: 'gzip', body: bomb } });
    expect(await fetchPublicHtml('https://example.com/a', { request, maxBytes: 1_000 })).toHaveLength(1_000);
  });

  it('reads to the end of a 2 MB page by default', async () => {
    const body = `${'a'.repeat(2_000_000)}<title>End</title>`;
    const { request } = serve({ 'https://example.com/a': { body } });
    expect((await fetchPublicHtml('https://example.com/a', { request })).endsWith('<title>End</title>')).toBe(true);
  });

  it('decodes the declared charset', async () => {
    const { request } = serve({
      'https://example.com/a': { type: 'text/html; charset=iso-8859-1', body: Buffer.from([0x63, 0xe9]) },
    });
    expect(await fetchPublicHtml('https://example.com/a', { request })).toBe('cé');
  });

  it('the real transport refuses a name that resolves to loopback', async () => {
    // localtest.me-style names aside, `lookup` is exercised for real here without leaving the machine.
    await expect(fetchPublicHtml('http://localhost./')).rejects.toBeInstanceOf(BlockedAddressError);
  });

  it('ends at the deadline', async () => {
    const request: RequestPage = (_url, { signal }) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    await expect(fetchPublicHtml('https://example.com/a', { request, timeoutMs: 20 })).rejects.toThrow(/timeout/i);
  });
});

describe('openPublicUrl and readCapped', () => {
  const open = (answer: Answer) =>
    openPublicUrl('https://example.com/a.png', {
      signal: AbortSignal.timeout(1_000),
      headers: { Accept: 'image/*' },
      request: serve({ 'https://example.com/a.png': answer }).request,
    });

  it('hands back an error status, and a redirect with nowhere to go, for the caller to judge', async () => {
    expect((await open({ status: 404 })).status).toBe(404);
    expect((await open({ status: 304 })).status).toBe(304);
  });

  it.each([
    ['under', 9, false],
    ['at', 10, false],
    ['over', 11, true],
  ])('a body %s the cap', async (_name, size, truncated) => {
    const read = await readCapped(await open({ body: Buffer.alloc(size, 1) }), 10);
    expect(read).toMatchObject({ truncated });
    expect(read.bytes).toHaveLength(Math.min(size, 10));
  });
});
