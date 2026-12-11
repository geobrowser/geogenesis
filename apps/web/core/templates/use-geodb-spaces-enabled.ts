'use client';

import { useSyncExternalStore } from 'react';

import { geoDbSpacesDefault, readGeoDbSpacesEnabled, subscribeGeoDbSpacesCookie } from './geodb-spaces-gate';

/**
 * The GeoDB space gate for client chrome. An external store, not a render-time cookie read, so the
 * React Compiler cannot cache it; hydration uses the deployment default, matching the server.
 */
export function useGeoDbSpacesEnabled(): boolean {
  return useSyncExternalStore(subscribeGeoDbSpacesCookie, readGeoDbSpacesEnabled, geoDbSpacesDefault);
}
