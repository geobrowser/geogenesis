import { NextRequest } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import { fetchEntityFromGraph, publishedDebatePath } from '~/core/debates/server/published-debate-path';
import { createShareLink } from '~/core/sharing/share-link';

import proxy, { config } from './proxy';

vi.mock('~/core/debates/server/published-debate-path', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/debates/server/published-debate-path')>()),
  publishedDebatePath: vi.fn(),
  fetchEntityFromGraph: vi.fn(),
}));

/**
 * `proxy.ts` had no tests, which is part of why the cost of its 404 went
 * unnoticed for months: the status line was right, so nothing looked wrong.
 *
 * What these pin is the split — a person still gets the styled page, and
 * everything else gets a response that never reaches the renderer.
 */

const VALID_SPACE = 'c9f267dcb0d270718c2a3c45a64afd32';
const VALID_ENTITY = '3970e24854164ed5a4792d3e418088ef';

function request(
  path: string,
  { method = 'GET', headers = {} }: { method?: string; headers?: Record<string, string> } = {}
) {
  return new NextRequest(new URL(path, 'https://www.geobrowser.io'), { method, headers });
}

/** What a browser sends on a top-level navigation. */
const NAVIGATION = { 'sec-fetch-mode': 'navigate' };

/** A crawler that looks browser-shaped everywhere except the one header that matters. */
const CRAWLER = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };

describe('real space URLs are left alone', () => {
  it.each([
    `/space/${VALID_SPACE}`,
    `/space/${VALID_SPACE}/governance`,
    `/space/${VALID_SPACE}/${VALID_ENTITY}`,
    `/space/${VALID_SPACE}/opengraph-image`,
    '/space/pending/some-topic-id',
  ])('passes %s through', async path => {
    const response = await proxy(request(path, { headers: NAVIGATION }));

    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  });

  // A crawler asking for a real page must still get the real page.
  it('passes a valid URL through for a crawler too', async () => {
    const response = await proxy(request(`/space/${VALID_SPACE}`, { headers: CRAWLER }));

    expect(response.status).toBe(200);
  });
});

describe('impossible space URLs', () => {
  const IMPOSSIBLE = `/space/BDuZwkjCg3nPWMDshoYtpS/YQZA6HrZQTnUPxjCV8V6M9`;

  // The case the styled page exists for.
  it('rewrites to the styled 404 for a browser navigation', async () => {
    const response = await proxy(request(IMPOSSIBLE, { headers: NAVIGATION }));

    expect(response.status).toBe(404);
    expect(response.headers.get('x-middleware-rewrite')).toContain('/_not-found');
  });

  // The 90-plus percent. `x-middleware-rewrite` absent is the assertion that
  // matters: no rewrite means no page render, which is the entire saving.
  it.each([
    ['a crawler sending a browser-shaped Accept', { method: 'GET', headers: CRAWLER }],
    ['a request with no hint headers at all', { method: 'GET', headers: {} }],
    ['a HEAD link check', { method: 'HEAD', headers: {} }],
    ['a HEAD link check that claims to navigate', { method: 'HEAD', headers: NAVIGATION }],
  ])('answers %s without rendering a page', async (_label, init) => {
    const response = await proxy(request(IMPOSSIBLE, init));

    expect(response.status).toBe(404);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  });

  it('gives HEAD no body, and GET a short one', async () => {
    const head = await proxy(request(IMPOSSIBLE, { method: 'HEAD' }));
    const get = await proxy(request(IMPOSSIBLE, { method: 'GET' }));

    expect(head.body).toBeNull();
    // The styled document this replaces is ~49KB.
    await expect(get.text()).resolves.toBe('Not Found');
  });

  it('lets the edge cache the rejection, since a retired id cannot come back', async () => {
    const response = await proxy(request(IMPOSSIBLE, { method: 'GET' }));

    expect(response.headers.get('cache-control')).toContain('s-maxage=86400');
  });

  // The formats actually seen in the logs, each a distinct URL and so a distinct
  // render under the old behaviour.
  it.each([
    '/space/0xaa96bf170a91b63b394bc34d4c77796e53dd53e2/95165a4e-a2e1-437f-a81c-c7084ccb4252',
    '/space/SgjATMbm41LX6naizMqBVd/ExL8wDYWcYbTVb3zrGiJ3E',
    '/space/totally-made-up-nonsense-id/also-fake',
    `/space/${VALID_SPACE}/not-a-tab-or-an-id`,
  ])('rejects %s cheaply', async path => {
    const response = await proxy(request(path, { headers: CRAWLER }));

    expect(response.status).toBe(404);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  });
});

// GEO-3435: a recording link opens the debate's own page once the debate is on the graph. It has to
// be a real redirect here: the recording route streams (it has a loading.tsx), so a redirect from
// the page arrives inside a 200 after "Loading the recording…" has painted.
describe('debate recording links', () => {
  const RECORDING = `/space/${VALID_SPACE}/debates/${VALID_ENTITY}/recording`;
  const lookup = vi.mocked(publishedDebatePath);
  afterEach(() => lookup.mockReset());

  it('redirects to the debate page with a 307 once the debate is published', async () => {
    lookup.mockResolvedValue(`/space/${VALID_SPACE}/${VALID_ENTITY}?t=42`);

    const response = await proxy(
      request(`${RECORDING}?t=42`, { headers: { ...NAVIGATION, 'sec-fetch-site': 'same-origin' } })
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      `https://www.geobrowser.io/space/${VALID_SPACE}/${VALID_ENTITY}?t=42`
    );
    expect(lookup).toHaveBeenCalledWith(VALID_SPACE, VALID_ENTITY, new URLSearchParams('t=42'));
  });

  // Review of #2951: the lookup is loaded on demand, and its module can throw on load (app config
  // checks env vars). That must fall back to the recording page, not fail the request.
  it('lets the recording page render when the lookup itself fails', async () => {
    lookup.mockRejectedValue(new Error('NEXT_PUBLIC_PRIVY_APP_ID is not set'));

    const response = await proxy(request(RECORDING, { headers: NAVIGATION }));

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('lets the recording page render while the debate is not published', async () => {
    lookup.mockResolvedValue(null);

    const response = await proxy(request(RECORDING, { headers: NAVIGATION }));

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  // A crawler-shaped URL with a junk debate id must stay as cheap as the other impossible URLs above,
  // not cost a graph round-trip.
  it('rejects a recording link whose debate id cannot exist, without asking the graph', async () => {
    const browser = await proxy(request(`/space/${VALID_SPACE}/debates/not-an-id/recording`, { headers: NAVIGATION }));
    const crawler = await proxy(request(`/space/${VALID_SPACE}/debates/not-an-id/recording`, { headers: CRAWLER }));

    expect(browser.status).toBe(404);
    expect(browser.headers.get('x-middleware-rewrite')).toContain('/_not-found');
    expect(crawler.status).toBe(404);
    expect(lookup).not.toHaveBeenCalled();
  });

  // The proxy runs on every /space request; the graph client (SDK, viem, app config that throws on a
  // missing env var) must load only when a recording link needs it. See `core/utils/space-url.ts`.
  it('loads the graph lookup only on demand', () => {
    const source = fs.readFileSync(path.join(__dirname, 'proxy.ts'), 'utf8');
    expect(source).not.toMatch(/^import[^;]*published-debate-path/m);
    expect(source).not.toMatch(/^import[^;]*@geoprotocol\/geo-sdk/m);
  });

  it('asks the graph only for recording links', () => {
    for (const path of [`/space/${VALID_SPACE}/${VALID_ENTITY}`, `/space/${VALID_SPACE}/debates/${VALID_ENTITY}`]) {
      proxy(request(path, { headers: NAVIGATION }));
    }
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe('short share links (GEO-3485)', () => {
  const SHARE_ID = '22222222222242228222222222222222';
  /** The path and query of the link a share control copies. */
  const shared = (...args: Parameters<typeof createShareLink>) => {
    const url = new URL(createShareLink(...args).url);
    return url.pathname + url.search;
  };

  it('redirects a short debate link to the tagged landing the warehouse reads', async () => {
    const response = await proxy(
      request(
        shared(`https://www.geobrowser.io/space/${VALID_SPACE}/${VALID_ENTITY}`, 'debate', VALID_ENTITY, 'x', SHARE_ID),
        { headers: NAVIGATION }
      )
    );

    expect(response.status).toBe(307);
    const landing = new URL(response.headers.get('location')!);
    expect(landing.pathname).toBe(`/space/${VALID_SPACE}/${VALID_ENTITY}`);
    expect(landing.searchParams.has('si')).toBe(false);
    expect(landing.searchParams.get('utm_source')).toBe('x');
    expect(landing.searchParams.get('utm_content')).toBe(`v1:debate:${VALID_ENTITY}:${SHARE_ID}`);
  });

  it('redirects a short lobby link, keeping its other parameters', async () => {
    const response = await proxy(
      request(
        shared(
          `https://www.geobrowser.io/debate/${VALID_ENTITY}?via=lobby`,
          'lobby',
          VALID_ENTITY,
          'copy_link',
          SHARE_ID
        )
      )
    );

    expect(response.status).toBe(307);
    const landing = new URL(response.headers.get('location')!);
    expect(landing.pathname).toBe(`/debate/${VALID_ENTITY}`);
    expect(landing.searchParams.get('via')).toBe('lobby');
    expect(landing.searchParams.get('utm_source')).toBe('copy_link');
  });

  it('opens a room as it is when its code does not parse', async () => {
    const response = await proxy(request(`/debate/${VALID_ENTITY}?si=nonsense`));

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('only routes /debate through the proxy when it carries a short code', () => {
    expect(config.matcher).toContainEqual({ source: '/debate/:path*', has: [{ type: 'query', key: 'si' }] });
  });

  it('redirects a short graph link to its tagged landing, keeping topic and space', async () => {
    const response = await proxy(
      request(
        shared(
          `https://www.geobrowser.io/explore/graph/${VALID_ENTITY}?topic=${VALID_SPACE}&space=${VALID_SPACE}`,
          'graph',
          VALID_ENTITY,
          'copy_link',
          SHARE_ID
        ),
        { headers: NAVIGATION }
      )
    );

    expect(response.status).toBe(307);
    const landing = new URL(response.headers.get('location')!);
    expect(landing.pathname).toBe(`/explore/graph/${VALID_ENTITY}`);
    expect(landing.searchParams.get('topic')).toBe(VALID_SPACE);
    expect(landing.searchParams.has('si')).toBe(false);
    expect(landing.searchParams.get('utm_content')).toBe(`v1:graph:${VALID_ENTITY}:${SHARE_ID}`);
  });

  it('opens a graph link as it is when its code does not parse', async () => {
    const response = await proxy(request(`/explore/graph/${VALID_ENTITY}?si=nonsense`, { headers: NAVIGATION }));

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('only routes /explore/graph through the proxy when it carries a short code', () => {
    expect(config.matcher).toContainEqual({ source: '/explore/graph/:path*', has: [{ type: 'query', key: 'si' }] });
  });
});

// GEO-3938: debate links stay on geobrowser.io. GEO-3695 sent a person arriving from outside (a shared
// link, a bookmark, a typed URL) on to debates.geobrowser.io; only Share and Copy link still point
// there.
describe('debate links opened from outside stay on geobrowser.io (GEO-3938)', () => {
  // A geo-chat debate id is a version-7 UUID, the only kind the old redirect looked up, and the
  // graph answers that it is a visible Debate: everything the redirect needed to send it away.
  const DEBATE = '019ae3c4b2a17c3e8f4d5a6b7c8d9e0f';
  const PAGE = `/space/${VALID_SPACE}/${DEBATE}`;
  const lookup = vi.mocked(publishedDebatePath);
  const fetchEntity = vi.mocked(fetchEntityFromGraph);
  afterEach(() => {
    lookup.mockReset();
    fetchEntity.mockReset();
  });

  it.each([
    ['a link from another site', 'cross-site'],
    ['a typed URL or bookmark', 'none'],
  ])('renders the debate page for %s, without asking the graph', async (_, site) => {
    fetchEntity.mockResolvedValue({ types: [{ id: DEBATE_TYPE_ID }], values: [] } as never);

    const response = await proxy(
      request(`${PAGE}?utm_source=x`, { headers: { ...NAVIGATION, 'sec-fetch-site': site } })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(fetchEntity).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('sends a published recording link from outside to the geobrowser.io debate page', async () => {
    lookup.mockResolvedValue(`/space/${VALID_SPACE}/${VALID_ENTITY}?utm_source=x`);

    const response = await proxy(
      request(`/space/${VALID_SPACE}/debates/${VALID_ENTITY}/recording?utm_source=x`, {
        headers: { ...NAVIGATION, 'sec-fetch-site': 'cross-site' },
      })
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      `https://www.geobrowser.io/space/${VALID_SPACE}/${VALID_ENTITY}?utm_source=x`
    );
  });
});

describe('gated GeoDB space sub-routes', () => {
  const TRAVEL = '50c40aa5b7284f6ebcc3c643deaa30f2';
  const PARIS = '61559f89ee4447c3ad1dda9799fb57e1';
  const ON = { cookie: 'geo-geodb-spaces=1' };
  const OFF = { cookie: 'geo-geodb-spaces=0' };

  it.each([
    `/space/${TRAVEL}/activity`,
    `/space/${TRAVEL}/governance`,
    `/space/${TRAVEL}/chat`,
    `/space/${TRAVEL}/debates/x`,
    `/space/${TRAVEL}/${VALID_ENTITY}/comments`,
    `/space/${PARIS}/${VALID_ENTITY}/sources`,
  ])('404s %s, uncached, while the gate is on', async path => {
    const response = await proxy(request(path, { headers: ON }));
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('private, no-store');

    const navigation = await proxy(request(path, { headers: { ...ON, ...NAVIGATION } }));
    expect(navigation.status).toBe(404);
    expect(navigation.headers.get('x-middleware-rewrite')).toContain('/_not-found');
  });

  it.each([`/space/${TRAVEL}`, `/space/${TRAVEL}/${VALID_ENTITY}`, `/space/${PARIS}/${VALID_ENTITY}`])(
    'serves the Travel page %s',
    async path => {
      expect((await proxy(request(path, { headers: ON }))).status).toBe(200);
    }
  );

  it('leaves the legacy sub-routes alone while the gate is off', async () => {
    expect((await proxy(request(`/space/${TRAVEL}/activity`, { headers: OFF }))).status).toBe(200);
    expect((await proxy(request(`/space/${PARIS}/${VALID_ENTITY}/comments`, { headers: OFF }))).status).toBe(200);
  });

  it('leaves other spaces alone', async () => {
    expect((await proxy(request(`/space/${VALID_SPACE}/activity`, { headers: ON }))).status).toBe(200);
    expect((await proxy(request(`/space/${VALID_SPACE}/${VALID_ENTITY}/comments`, { headers: ON }))).status).toBe(200);
  });
});
