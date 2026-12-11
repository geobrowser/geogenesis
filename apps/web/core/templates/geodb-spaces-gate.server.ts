import { cookies } from 'next/headers';

import { GEODB_SPACES_COOKIE, resolveGeoDbSpacesEnabled } from './geodb-spaces-gate';
import {
  type SpaceTemplateRegistration,
  isCustomGeoDbEntitySpace,
  isCustomGeoDbSpace,
  resolveSpaceEntityTemplate,
  resolveSpaceTemplate,
} from './space-registry';

/** Server-side gate for the GeoDB space templates: deployment default plus this request's cookie. */
export async function isGeoDbSpacesEnabled(): Promise<boolean> {
  const store = await cookies();
  return resolveGeoDbSpacesEnabled(store.get(GEODB_SPACES_COOKIE)?.value);
}

// The gated lookups below match the space id first, so other spaces never read the cookie.
const ON = { enabled: true };

export async function resolveGatedSpaceTemplate(spaceId: string): Promise<SpaceTemplateRegistration | null> {
  const entry = resolveSpaceTemplate(spaceId, ON);
  return entry && (await isGeoDbSpacesEnabled()) ? entry : null;
}

export async function resolveGatedSpaceEntityTemplate(spaceId: string): Promise<SpaceTemplateRegistration | null> {
  const entry = resolveSpaceEntityTemplate(spaceId, ON);
  return entry && (await isGeoDbSpacesEnabled()) ? entry : null;
}

export async function isGatedCustomGeoDbSpace(spaceId: string): Promise<boolean> {
  return isCustomGeoDbSpace(spaceId, ON) && (await isGeoDbSpacesEnabled());
}

export async function isGatedCustomGeoDbEntitySpace(spaceId: string): Promise<boolean> {
  return isCustomGeoDbEntitySpace(spaceId, ON) && (await isGeoDbSpacesEnabled());
}
