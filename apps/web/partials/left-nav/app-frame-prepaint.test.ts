import { afterEach, describe, expect, it } from 'vitest';

import { featureFlagsStorageKey, normalizeFeatureFlags, setFeatureFlagValue } from '~/core/state/feature-flags';

import {
  EXPLORE_REDESIGN_ATTRIBUTE,
  EXPLORE_REDESIGN_SWAP_ATTRIBUTE,
  explorePrepaintScript,
} from './app-frame-prepaint';

function runScript(enabledByDefault: boolean) {
  new Function(explorePrepaintScript(enabledByDefault))();
  const marked = document.documentElement.hasAttribute(EXPLORE_REDESIGN_ATTRIBUTE);
  document.documentElement.removeAttribute(EXPLORE_REDESIGN_ATTRIBUTE);
  return marked;
}

afterEach(() => window.localStorage.clear());

const STORED = [
  JSON.stringify(setFeatureFlagValue({}, 'exploreRedesign', true)),
  JSON.stringify({ exploreRedesign: true }),
  JSON.stringify({ exploreRedesign: false }),
  JSON.stringify({}),
  'not json',
  null,
];

describe('explorePrepaintScript', () => {
  it('marks <html> exactly when the app reads the flag as on, for either default', () => {
    for (const enabledByDefault of [false, true]) {
      for (const stored of STORED) {
        if (stored === null) window.localStorage.removeItem(featureFlagsStorageKey);
        else window.localStorage.setItem(featureFlagsStorageKey, stored);
        let parsed: Record<string, boolean> | null = null;
        try {
          parsed = stored === null ? null : JSON.parse(stored);
        } catch {
          parsed = null;
        }
        const expected = parsed?.exploreRedesign ?? enabledByDefault;
        expect(runScript(enabledByDefault), `${stored} with default ${enabledByDefault}`).toBe(expected);
      }
    }
  });

  it('marks a swap exactly when the stored value differs from the default', () => {
    for (const enabledByDefault of [false, true]) {
      for (const stored of STORED) {
        if (stored === null) window.localStorage.removeItem(featureFlagsStorageKey);
        else window.localStorage.setItem(featureFlagsStorageKey, stored);
        let parsed: Record<string, boolean> | null = null;
        try {
          parsed = stored === null ? null : JSON.parse(stored);
        } catch {
          parsed = null;
        }
        new Function(explorePrepaintScript(enabledByDefault))();
        const swapped = document.documentElement.hasAttribute(EXPLORE_REDESIGN_SWAP_ATTRIBUTE);
        document.documentElement.removeAttribute(EXPLORE_REDESIGN_SWAP_ATTRIBUTE);
        document.documentElement.removeAttribute(EXPLORE_REDESIGN_ATTRIBUTE);
        const expected = (parsed?.exploreRedesign ?? enabledByDefault) !== enabledByDefault;
        expect(swapped, `${stored} with default ${enabledByDefault}`).toBe(expected);
      }
    }
  });

  it('reads the key the flags persist to', () => {
    expect(featureFlagsStorageKey).toBe('geo:feature-flags');
    expect(normalizeFeatureFlags({}).exploreRedesign).toBeTypeOf('boolean');
  });
});
