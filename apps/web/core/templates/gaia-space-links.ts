import { ID } from '~/core/id';

import { TRAVEL_SPACE_ID } from './space-ids';

/**
 * Space app (GeoDB home id) -> existing Gaia DAO space, backing its social bar and Chat tab; an
 * unlinked app has neither. PROVISIONAL until Preston/Yaniv send the final list.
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
