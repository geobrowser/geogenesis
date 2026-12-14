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
    expect(rewrites).toMatchObject({ beforeFiles: [], afterFiles: [], fallback: [] });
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

  it.each(['https://debates.geobrowser.io', 'https://browser.example/spaces', 'javascript:alert(1)'])(
    'rejects a browser origin that would loop or change the route boundary: %s',
    async origin => {
      vi.stubEnv('NEXT_PUBLIC_BROWSER_ORIGIN', origin);
      await expect(debatesConfig()).rejects.toThrow();
    }
  );
});
