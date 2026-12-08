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
  it('is off on a production deployment and on everywhere else', () => {
    expect(geoDbSpacesDefault({ vercelEnv: 'production' })).toBe(false);
    expect(geoDbSpacesDefault({ vercelEnv: 'preview' })).toBe(true);
    expect(geoDbSpacesDefault({ vercelEnv: undefined })).toBe(true);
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
