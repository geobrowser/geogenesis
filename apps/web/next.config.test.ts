import { describe, expect, it, vi } from 'vitest';
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';

vi.mock('@sentry/nextjs', () => ({ withSentryConfig: (config: unknown) => config }));
vi.mock('./app/api/environment', () => ({ ServerEnvironment: { sentryBuild: {} } }));

import config from './next.config';

async function marketingRoutes() {
  const rewrites = await config.rewrites!();
  if (Array.isArray(rewrites)) throw new Error('Expected phased rewrites');
  return rewrites.beforeFiles!.filter(route =>
    route.destination.startsWith('https://geo-website-livid.vercel.app')
  );
}

function matches(source: string, path: string) {
  return Boolean(getPathMatch(source)(path));
}

describe('marketing routing', () => {
  it.each(['/', '/terms', '/www/help', '/www/docs', '/www/faq', '/www/downloads', '/www/api/help', '/www/future-page', '/api/subscribe', '/_marketing/_next/static/chunk.js',
    '/_marketing/image', '/hero/logo.svg', '/hero/debates/debate-1.webm',
    '/curators/card-grey-1.webp', '/opengraph-image.jpg', '/twitter-image.jpg',
    '/64ad7342c3007104/script.js', '/64ad7342c3007104/view', '/64ad7342c3007104/event'])
  ('forwards %s to the marketing deployment without changing its path', async path => {
    const routes = await marketingRoutes();
    const route = routes.find(route => matches(route.source, path));
    expect(route).toBeDefined();
    expect(route!.destination).toBe(`https://geo-website-livid.vercel.app${route!.source}`);
  });

  it.each(['/root', '/explore', '/space/123', '/space/123/debates/456',
    '/help', '/docs', '/faq', '/downloads', '/api/help', '/api/downloads/desktop',
    '/api/chat', '/api/debates/publish-sweep', '/_next/image', '/_next/static/chunk.js',
    '/early-access', '/curator-program', '/ending-homelessness', '/blog', '/unsubscribe', '/settings/notifications',
    '/vendor/geo-maps/maps-web-1ac2eb9d4fe7.js'])
  ('does not capture existing Genesis or legacy route %s', async path => {
    expect((await marketingRoutes()).some(route => matches(route.source, path))).toBe(false);
  });

  // GEO-3392. Every email's footer links to `/?modal=email-settings`; without this the marketing
  // rewrite above takes it, and the app never opens the dialog.
  it("sends the email footers' settings link from the marketing root into the app", async () => {
    const redirects = await config.redirects!();
    const toSettings = redirects.filter(route => route.source === '/' && route.destination === '/explore');

    expect(toSettings).toEqual([
      {
        source: '/',
        has: [{ type: 'query', key: 'modal', value: 'email-settings' }],
        destination: '/explore',
        permanent: false,
      },
    ]);
    // Only that link: a bare `/` still reaches the marketing site.
    expect(redirects.some(route => route.source === '/' && !route.has)).toBe(false);
  });
});

describe('security headers', () => {
  async function headersFor(path: string) {
    const rules = await config.headers!();
    const rule = rules.find(r => matches(r.source, path));
    expect(rule, `no header rule matched ${path}`).toBeDefined();
    return Object.fromEntries(rule!.headers.map(h => [h.key, h.value]));
  }

  it.each(['/root', '/explore', '/space/123/debates/456', '/api/chat', '/'])(
    'sends the security headers on %s',
    async path => {
      const headers = await headersFor(path);
      expect(headers['X-Content-Type-Options']).toBe('nosniff');
      expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
      expect(headers['X-Frame-Options']).toBe('DENY');
      expect(headers['Content-Security-Policy']).toBe("frame-ancestors 'none'");
    }
  );

  // Getting this wrong does not fail a build, it breaks debates in the browser. Camera and
  // microphone are LiveKit's; display-capture is community-call screen share.
  it.each(['camera', 'microphone', 'display-capture', 'fullscreen'])('keeps %s available to the app', async feature => {
    const headers = await headersFor('/space/123/debates/456');
    expect(headers['Permissions-Policy']).toContain(`${feature}=(self)`);
  });

  it.each(['geolocation', 'payment', 'usb', 'serial', 'bluetooth', 'midi'])(
    'denies %s, which nothing here uses',
    async feature => {
      const headers = await headersFor('/root');
      expect(headers['Permissions-Policy']).toContain(`${feature}=()`);
    }
  );

  // A deny here would break Privy's embedded wallet, and the failure would look like a bug in
  // their SDK rather than a line in next.config.ts.
  it('says nothing about WebAuthn, leaving it at its default', async () => {
    const headers = await headersFor('/root');
    expect(headers['Permissions-Policy']).not.toContain('publickey-credentials');
  });

  it('is a CSP carrying only frame-ancestors, so it cannot break script or style loading', async () => {
    const headers = await headersFor('/root');
    expect(headers['Content-Security-Policy']).not.toMatch(/script-src|style-src|default-src/);
  });

  it('stops advertising the framework', () => {
    expect(config.poweredByHeader).toBe(false);
  });
});

describe('vendored geo maps', () => {
  it('caches the content-hashed module and wasm for a year', async () => {
    const rules = (await config.headers!()).filter(rule => rule.source.startsWith('/vendor/'));
    expect(rules.find(rule => matches(rule.source, '/vendor/geo-maps/maps_core-2795bc8f8b2a.wasm'))?.headers).toEqual([
      { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
    ]);
  });
});

describe('fallback rewrite', () => {
  async function fallbackRoutes() {
    const rewrites = await config.rewrites!();
    if (Array.isArray(rewrites)) throw new Error('Expected phased rewrites');
    return rewrites.fallback!;
  }

  it('sends unknown paths to the old site, keeping the path', async () => {
    const [route] = await fallbackRoutes();
    const match = getPathMatch(route!.source)('/some/old-asset.png');
    expect(match).toEqual({ path: 'some/old-asset.png' });
    expect(route!.destination).toBe('https://geobrowser-v2.vercel.app/:path');
  });

  it('never proxies a missing vendored file to another host', async () => {
    const routes = await fallbackRoutes();
    expect(routes.some(route => matches(route.source, '/vendor/geo-maps/maps-web-000000000000.js'))).toBe(false);
  });
});
