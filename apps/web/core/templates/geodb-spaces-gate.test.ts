import { afterEach, describe, expect, it } from 'vitest';

import {
  GEODB_SPACES_COOKIE,
  geoDbSpacesDefault,
  readGeoDbSpacesCookie,
  readGeoDbSpacesEnabled,
  resolveGeoDbSpacesEnabled,
  subscribeGeoDbSpacesCookie,
  writeGeoDbSpacesCookie,
} from './geodb-spaces-gate';

afterEach(() => writeGeoDbSpacesCookie(null));

describe('geoDbSpacesDefault', () => {
  it('is on only in a Vercel preview or next dev', () => {
    expect(geoDbSpacesDefault({ vercelEnv: 'preview', nodeEnv: 'production' })).toBe(true);
    expect(geoDbSpacesDefault({ vercelEnv: undefined, nodeEnv: 'development' })).toBe(true);
    expect(geoDbSpacesDefault({ vercelEnv: 'production', nodeEnv: 'production' })).toBe(false);
  });

  // Fails closed: a deployment missing NEXT_PUBLIC_VERCEL_ENV must not turn Travel on for everyone.
  it('is off when the Vercel env is unset outside next dev', () => {
    expect(geoDbSpacesDefault({ vercelEnv: undefined, nodeEnv: 'production' })).toBe(false);
    expect(geoDbSpacesDefault({ vercelEnv: undefined, nodeEnv: undefined })).toBe(false);
    expect(geoDbSpacesDefault({ vercelEnv: '', nodeEnv: 'test' })).toBe(false);
  });

  it('follows the env override in either direction', () => {
    expect(geoDbSpacesDefault({ flag: 'true', vercelEnv: 'production' })).toBe(true);
    expect(geoDbSpacesDefault({ flag: '1', vercelEnv: 'production' })).toBe(true);
    expect(geoDbSpacesDefault({ flag: 'false', vercelEnv: 'preview' })).toBe(false);
    expect(geoDbSpacesDefault({ flag: 'nonsense', vercelEnv: 'production' })).toBe(false);
  });
});

describe('resolveGeoDbSpacesEnabled', () => {
  it('lets the cookie override the default both ways', () => {
    expect(resolveGeoDbSpacesEnabled('1', false)).toBe(true);
    expect(resolveGeoDbSpacesEnabled('0', true)).toBe(false);
  });

  it('falls back to the default for a missing or unknown cookie', () => {
    expect(resolveGeoDbSpacesEnabled(undefined, false)).toBe(false);
    expect(resolveGeoDbSpacesEnabled(null, true)).toBe(true);
    expect(resolveGeoDbSpacesEnabled('yes', false)).toBe(false);
  });
});

describe('gate cookie', () => {
  it('round-trips through document.cookie and clears', () => {
    writeGeoDbSpacesCookie(true);
    expect(readGeoDbSpacesCookie()).toBe('1');
    expect(document.cookie).toContain(`${GEODB_SPACES_COOKIE}=1`);
    writeGeoDbSpacesCookie(false);
    expect(readGeoDbSpacesCookie()).toBe('0');
    writeGeoDbSpacesCookie(null);
    expect(readGeoDbSpacesCookie()).toBeNull();
  });
});

describe('gate store', () => {
  it('notifies subscribers on every write and reads the new value', () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeGeoDbSpacesCookie(() => seen.push(readGeoDbSpacesEnabled()));
    writeGeoDbSpacesCookie(false);
    writeGeoDbSpacesCookie(true);
    unsubscribe();
    writeGeoDbSpacesCookie(false);
    expect(seen).toEqual([false, true]);
  });
});
