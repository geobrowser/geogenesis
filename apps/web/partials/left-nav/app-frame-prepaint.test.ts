import { afterEach, describe, expect, it } from 'vitest';

import { defaultFeatureFlags, featureFlagsStorageKey, setFeatureFlagValue } from '~/core/state/feature-flags';

import { EXPLORE_REDESIGN_ATTRIBUTE, EXPLORE_REDESIGN_PREPAINT_SCRIPT } from './app-frame-prepaint';

function runScript() {
  new Function(EXPLORE_REDESIGN_PREPAINT_SCRIPT)();
  return document.documentElement.hasAttribute(EXPLORE_REDESIGN_ATTRIBUTE);
}

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute(EXPLORE_REDESIGN_ATTRIBUTE);
});

describe('EXPLORE_REDESIGN_PREPAINT_SCRIPT', () => {
  it('marks <html> when the flags the app stores turn exploreRedesign on', () => {
    window.localStorage.setItem(
      featureFlagsStorageKey,
      JSON.stringify(setFeatureFlagValue({}, 'exploreRedesign', true))
    );
    expect(runScript()).toBe(true);
  });

  it('leaves <html> alone when the flag is off, unset, or the stored value is unreadable', () => {
    for (const stored of [JSON.stringify({ exploreRedesign: false }), JSON.stringify({}), 'not json', null]) {
      if (stored === null) window.localStorage.removeItem(featureFlagsStorageKey);
      else window.localStorage.setItem(featureFlagsStorageKey, stored);
      expect(runScript()).toBe(false);
    }
  });

  it('assumes the flag is off by default, as the server render does', () => {
    // When the default flips on, the server draws the frame itself and this script is not needed.
    expect(defaultFeatureFlags.exploreRedesign).toBe(false);
  });
});
