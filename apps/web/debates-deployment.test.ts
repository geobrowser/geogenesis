import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/nextjs', () => ({ withSentryConfig: (config: unknown) => config }));
vi.mock('./app/api/environment', () => ({ ServerEnvironment: { sentryBuild: {} } }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function debatesConfig() {
  vi.stubEnv('NEXT_PUBLIC_APP_VARIANT', 'debates');
  vi.resetModules();
  return (await import('./next.config')).default;
}

describe('debates deployment', () => {
  it('leaves publishing jobs on Genesis until ownership is explicitly transferred', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_VARIANT', 'debates');
    vi.stubEnv('GEO_DEBATES_RUN_CRON_JOBS', 'false');
    vi.resetModules();
    expect((await import('./vercel')).config.crons).toEqual([]);

    vi.stubEnv('GEO_DEBATES_RUN_CRON_JOBS', 'true');
    vi.resetModules();
    expect((await import('./vercel')).config.crons).toHaveLength(4);

    vi.stubEnv('NEXT_PUBLIC_APP_VARIANT', '');
    vi.stubEnv('GEO_DEBATES_RUN_CRON_JOBS', 'false');
    vi.resetModules();
    expect((await import('./vercel')).config.crons).toHaveLength(4);
  });

  it('preserves Genesis defaults when the debates build is not selected', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_VARIANT', '');
    vi.resetModules();
    const app = await import('./core/environment/app-variant');
    expect(app).toMatchObject({
      IS_DEBATES_APP: false,
      APP_NAME: 'Geo Genesis',
      APP_ORIGIN: 'https://www.geobrowser.io',
      APP_METADATA_ORIGIN: 'https://geobrowser.io',
    });
    const { defaultFeatureFlags } = await import('./core/state/feature-flags');
    expect(defaultFeatureFlags).toMatchObject({
      lobbyHosting: false,
      spaceCalls: false,
      spaceChat: false,
      bountiesTab: true,
      exploreRedesign: false,
    });
  });

  it('opens Explore from the home page and keeps marketing out of the app', async () => {
    const config = await debatesConfig();
    expect(await config.redirects!()).toContainEqual({ source: '/', destination: '/explore', permanent: false });
    const rewrites = await config.rewrites!();
    expect(rewrites).toMatchObject({ afterFiles: [], fallback: [] });
    const { beforeFiles } = rewrites as { beforeFiles: { source: string }[] };
    // The terms and the site's own pages only, with the assets they load.
    expect(beforeFiles.map(rule => rule.source)).toEqual([
      '/terms',
      '/www/:path*',
      '/_marketing/:path*',
      '/hero/:path*',
    ]);
  });

  it('sends only plural /spaces paths to the browser, preserving ids and query strings', async () => {
    const config = await debatesConfig();
    const redirects = await config.redirects!();
    const rule = redirects.find(r => r.source === '/spaces/:path*');
    expect(rule).toMatchObject({ destination: 'https://browser.geobrowser.io/spaces/:path*', permanent: false });
    expect(getPathMatch(rule!.source)('/spaces/123/entity')).toEqual({ path: ['123', 'entity'] });
    for (const path of ['/space/123', '/space/123/chat', '/space/123/calls', '/space/123/entity', '/api/chat']) {
      expect(redirects.some(r => getPathMatch(r.source)(path))).toBe(false);
    }
  });

  it('supports a separate browser origin without changing the /spaces path', async () => {
    vi.stubEnv('NEXT_PUBLIC_BROWSER_ORIGIN', 'https://browser.example');
    expect(await (await debatesConfig()).redirects!()).toContainEqual({
      source: '/spaces/:path*',
      destination: 'https://browser.example/spaces/:path*',
      permanent: false,
    });
  });

  it('keeps old recorded-debate links separate from live rooms', async () => {
    const config = await debatesConfig();
    expect(await config.redirects!()).toContainEqual({
      source: '/debates/:debateId',
      destination: '/explore?entry=:debateId',
      permanent: false,
    });
    expect((await config.redirects!()).some(r => getPathMatch(r.source)('/debate/123'))).toBe(false);
  });

  it('enables lobbies, calls and space chat by default without enabling unfinished experiments', async () => {
    await debatesConfig();
    const { defaultFeatureFlags } = await import('./core/state/feature-flags');
    expect(defaultFeatureFlags).toMatchObject({
      lobbyHosting: true,
      spaceCalls: true,
      spaceChat: true,
      entityTemplatesV2: true,
      exploreRedesign: true,
      debateDebugging: false,
      bountiesTab: false,
    });
  });

  it('draws the redesign from the first paint, with the env var as the way back', async () => {
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_REDESIGN_DEFAULT', '');
    await debatesConfig();
    expect((await import('./core/state/feature-flag-defaults')).EXPLORE_REDESIGN_ENABLED_BY_DEFAULT).toBe(true);
    const { EXPLORE_REDESIGN_PREPAINT_SCRIPT } = await import('./partials/left-nav/app-frame-prepaint');
    expect(EXPLORE_REDESIGN_PREPAINT_SCRIPT).toContain('v.exploreRedesign===true:true');

    vi.stubEnv('NEXT_PUBLIC_EXPLORE_REDESIGN_DEFAULT', 'false');
    await debatesConfig();
    expect((await import('./core/state/feature-flag-defaults')).EXPLORE_REDESIGN_ENABLED_BY_DEFAULT).toBe(false);
  });

  it('optimizes images from its own origin, and Genesis keeps upstream’s image hosts', async () => {
    const hosts = async () => {
      vi.resetModules();
      const config = (await import('./next.config')).default;
      const { isOptimizableImageSrc } = await import('./core/utils/utils');
      const patterns = (config.images?.remotePatterns ?? []).map(p => (p as { hostname: string }).hostname);
      return { patterns, optimized: isOptimizableImageSrc('https://debates.geobrowser.io/og.png') };
    };
    vi.stubEnv('NEXT_PUBLIC_APP_VARIANT', '');
    expect(await hosts()).toEqual({
      patterns: expect.not.arrayContaining(['debates.geobrowser.io']),
      optimized: false,
    });
    vi.stubEnv('NEXT_PUBLIC_APP_VARIANT', 'debates');
    expect(await hosts()).toEqual({ patterns: expect.arrayContaining(['debates.geobrowser.io']), optimized: true });
  });

  it('advertises only debates-owned pages in its sitemap and robots file', async () => {
    await debatesConfig();
    const sitemap = (await import('./app/sitemap')).default();
    expect(sitemap).toEqual([{ url: 'https://debates.geobrowser.io/explore', priority: 1 }]);
    expect((await import('./app/robots')).default().sitemap).toBe('https://debates.geobrowser.io/sitemap.xml');
  });

  it('uses direct Explore links for new recording shares', async () => {
    await debatesConfig();
    const { debatesAppDebateUrl } = await import('./core/debates/debates-app-url');
    expect(debatesAppDebateUrl('01A13B2C-93B4-7023-84DA-0926A56C265A')).toBe(
      'https://debates.geobrowser.io/explore?entry=01a13b2c93b4702384da0926a56c265a'
    );
  });

  it('keeps its links with links to the browser app, whichever origin that has', async () => {
    const uuid = '01A13B2C-93B4-7023-84DA-0926A56C265A';
    const hex = uuid.replaceAll('-', '').toLowerCase();
    const space = '4582fbbee28a16589154f7e36f1ee3c5';
    for (const origin of ['https://browser.geobrowser.io', 'https://www.geobrowser.io']) {
      vi.stubEnv('NEXT_PUBLIC_BROWSER_ORIGIN', origin);
      const config = await debatesConfig();
      const redirects = await config.redirects!();
      /** The destination of the first redirect that takes `path`, as Next picks it. */
      const redirected = (path: string) => {
        const url = new URL(path, 'https://debates.geobrowser.io');
        for (const rule of redirects) {
          const params = getPathMatch(rule.source)(url.pathname);
          const has = (rule.has ?? []).map(condition =>
            condition.type !== 'query'
              ? null
              : condition.value === undefined
                ? url.searchParams.has(condition.key!)
                  ? { groups: {} }
                  : null
                : new RegExp(`^${condition.value}$`).exec(url.searchParams.get(condition.key!) ?? '')
          );
          if (!params || has.some(match => !match)) continue;
          const values: Record<string, string | string[]> = { ...(params as object) };
          for (const match of has) Object.assign(values, match!.groups);
          return rule.destination.replace(/:(\w+)\*?/g, (whole, key) => [values[key] ?? whole].flat().join('/'));
        }
        return null;
      };

      // Links from geo-chat, emails and shares: served here, so none can bounce between the two sites.
      for (const path of [
        `/debate/${hex}`,
        `/debate/${uuid}?via=lobby`,
        '/explore?modal=debates&modalTarget=people',
        '/explore?modal=debates&modalTarget=lobby',
        '/explore?modal=debates&modalTarget=requests',
        `/explore?modal=debates&modalTarget=requests:${uuid}`,
        `/explore?modal=running-late&modalTarget=${uuid}`,
        `/explore?modal=cant-make-it&modalTarget=${uuid}`,
        '/explore?modal=room-access&modalTarget=ended',
        `/explore?entry=${uuid}&utm_campaign=geo_share`,
        `/explore?debate=${uuid}`,
        `/space/${space}?modal=availability`,
        `/space/${space}?modal=availability&modalTarget=2026-12-14`,
        `/space/${space}/calls/${uuid}`,
        `/api/community-call/ics/${space}/${uuid}`,
        `/space/${space}/${uuid}?si=cdAAAAAAAAAAAAAAAAAAAAAA`,
        `/space/${space}/debates/${uuid}/recording`,
      ]) {
        expect(redirected(path), path).toBeNull();
      }
      // The old debates app's, and the footer link in every email.
      expect(redirected(`/?debate=${uuid}`)).toBe('/explore');
      expect(redirected('/?modal=email-settings')).toBe('/explore');
      expect(redirected(`/live?debate=${uuid}&time=12`)).toBe(`/debate/${uuid}?fullscreen=true`);
      expect(redirected('/live')).toBe('/explore');
      expect(redirected('/live?debate=nonsense')).toBe('/explore');
      // The old app's topic and claim shares, and its other pages.
      expect(redirected('/debate?topic=3&claim=abc')).toBe('/explore');
      expect(redirected('/debate')).toBe('/explore?modal=debates');
      expect(redirected(`/profile?space=${space}`)).toBe(`${origin}/spaces/${space}`);
      expect(redirected('/profile?space=nonsense')).toBe('/explore');
      expect(redirected(`/share?debate=${uuid}&time=12`)).toBe(`/explore?entry=${uuid}`);
      for (const page of [
        '/profile',
        '/speaker?topic=1&speaker=a',
        '/comments',
        '/full?topic=1',
        '/referral',
        '/explore2',
        '/share?topic=1',
      ]) {
        expect(redirected(page), page).toBe('/explore');
      }
      expect(redirected('/auth')).toBe('/explore?modal=signin');
      // Freebie links and campaign pages, from posts and sent emails, and the freebie share images.
      for (const page of [
        '/get/free-speech?side=agree',
        '/get/free-speech/',
        '/landing',
        '/landing/',
        '/Landing',
        '/LANDING/',
        '/challenge',
        '/Challenge/',
        '/CHALLENGE',
        '/challenge/apply',
        '/landing/subscribe',
        '/lp/landing.html',
        '/lp/assets/hero.png',
      ]) {
        expect(redirected(page), page).toBe('/explore');
      }
      expect(redirected('/og/get/free-speech?v=2')).toBe('/opengraph-image');
      // A debate's share image is a route, not a redirect.
      expect(redirected(`/og/${uuid}?v=2`)).toBeNull();

      // Only the browser app's own namespace and profiles leave, and only for its origin.
      const leaving = redirects.filter(rule => !rule.destination.startsWith('/'));
      expect(leaving.map(rule => [rule.source, rule.destination])).toEqual([
        ['/spaces/:path*', `${origin}/spaces/:path*`],
        ['/profile', `${origin}/spaces/:space`],
      ]);

      const { BROWSER_LINKS, FEATURED_SPACES, panelSpaceHref } =
        await import('./partials/debates-panel/browser-links');
      const hrefs = [...Object.values(BROWSER_LINKS), ...FEATURED_SPACES.map(item => item.href)];
      // A featured space opens its browser app page; any other space stays on this app's space page.
      expect(panelSpaceHref(FEATURED_SPACES[0].id)).toBe(FEATURED_SPACES[0].href);
      expect(panelSpaceHref(space)).toBe(`/space/${space}`);
      expect(redirected(`/space/${space}`)).toBeNull();
      for (const href of hrefs) {
        expect(new URL(href).origin).toBe(origin);
        // Nothing the panel opens there is on the forwarding list.
        expect(new URL(href).pathname).not.toMatch(/^\/(debate|space|api)\//);
        expect(new URL(href).search).toBe('');
      }
    }
  });

  it.each(['https://debates.geobrowser.io', 'https://browser.example/spaces', 'javascript:alert(1)'])(
    'rejects a browser origin that would loop or change the route boundary: %s',
    async origin => {
      vi.stubEnv('NEXT_PUBLIC_BROWSER_ORIGIN', origin);
      await expect(debatesConfig()).rejects.toThrow();
    }
  );
});
