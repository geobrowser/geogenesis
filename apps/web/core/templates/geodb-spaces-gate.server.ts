import { cookies } from 'next/headers';

import { GEODB_SPACES_COOKIE, resolveGeoDbSpacesEnabled } from './geodb-spaces-gate';

/** Server-side gate for the GeoDB space templates: deployment default plus this request's cookie. */
export async function isGeoDbSpacesEnabled(): Promise<boolean> {
  const store = await cookies();
  return resolveGeoDbSpacesEnabled(store.get(GEODB_SPACES_COOKIE)?.value);
}
