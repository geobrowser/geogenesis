import { ID } from '~/core/id';

import { TRAVEL_SPACE_ID } from './space-ids';

/**
 * Space app (GeoDB home space id) -> an existing Gaia DAO space. The link backs the app's
 * Editors/Members/Join bar and its Chat tab; an unlinked app has neither (GeoDB ids are not Gaia
 * spaces). Client-safe and dependency-free.
 *
 * PROVISIONAL until Preston/Yaniv send the final list.
 */
export const GAIA_SPACE_LINKS: Readonly<Record<string, string>> = {
  // The Gaia DAO space "Travel".
  [TRAVEL_SPACE_ID]: 'ee46a2be23c092579cbd41365b54a9e0',
};

/** The Gaia DAO space linked to the app at `appSpaceId` (dashed or compact), or null. */
export function linkedGaiaSpaceId(appSpaceId: string): string | null {
  for (const [app, gaia] of Object.entries(GAIA_SPACE_LINKS)) {
    if (ID.equals(app, appSpaceId)) return gaia;
  }
  return null;
}
