'use client';

import { useHydrated } from '~/core/hooks/use-hydrated';

import { geoDbSpacesDefault, readGeoDbSpacesCookie, resolveGeoDbSpacesEnabled } from './geodb-spaces-gate';

/**
 * The GeoDB space gate for client chrome. Reports the deployment default until hydration so the
 * server and first client render agree; a cookie override applies one frame later.
 */
export function useGeoDbSpacesEnabled(): boolean {
  const hydrated = useHydrated();
  return hydrated ? resolveGeoDbSpacesEnabled(readGeoDbSpacesCookie()) : geoDbSpacesDefault();
}
