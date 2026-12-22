import { afterEach, describe, expect, it, vi } from 'vitest';

import { envFlagDefault } from './feature-flag-defaults';

describe('envFlagDefault', () => {
  it('reads true and false from the env, and keeps the code default otherwise', () => {
    expect(envFlagDefault('true', false)).toBe(true);
    expect(envFlagDefault('1', false)).toBe(true);
    expect(envFlagDefault('false', true)).toBe(false);
    expect(envFlagDefault('0', true)).toBe(false);
    expect(envFlagDefault(undefined, false)).toBe(false);
    expect(envFlagDefault('', true)).toBe(true);
    expect(envFlagDefault('yes', false)).toBe(false);
  });
});

describe('EXPLORE_REDESIGN_ENABLED_BY_DEFAULT', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('is off unless NEXT_PUBLIC_EXPLORE_REDESIGN_DEFAULT turns it on', async () => {
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_REDESIGN_DEFAULT', '');
    vi.resetModules();
    expect((await import('./feature-flag-defaults')).EXPLORE_REDESIGN_ENABLED_BY_DEFAULT).toBe(false);
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_REDESIGN_DEFAULT', 'true');
    vi.resetModules();
    expect((await import('./feature-flag-defaults')).EXPLORE_REDESIGN_ENABLED_BY_DEFAULT).toBe(true);
  });

  it('sets the flag definition and the head script from the same value', async () => {
    vi.stubEnv('NEXT_PUBLIC_EXPLORE_REDESIGN_DEFAULT', 'true');
    vi.resetModules();
    const { normalizeFeatureFlags } = await import('./feature-flags');
    const { EXPLORE_REDESIGN_PREPAINT_SCRIPT } = await import('~/partials/left-nav/app-frame-prepaint');
    expect(normalizeFeatureFlags({}).exploreRedesign).toBe(true);
    expect(normalizeFeatureFlags({ exploreRedesign: false }).exploreRedesign).toBe(false);
    expect(EXPLORE_REDESIGN_PREPAINT_SCRIPT).toContain('v.exploreRedesign===true:true');
  });
});
