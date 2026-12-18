import { describe, expect, it } from 'vitest';

import { GAIA_SPACE_LINKS, linkedGaiaSpaceId } from './gaia-space-links';
import { GEODB_SPACE_MANIFEST, TRAVEL_SPACE_ID } from './space-ids';

describe('gaia-space-links', () => {
  it('links Travel to the Gaia DAO space "Travel" (provisional), by compact or dashed id', () => {
    expect(linkedGaiaSpaceId(TRAVEL_SPACE_ID)).toBe('ee46a2be23c092579cbd41365b54a9e0');
    expect(linkedGaiaSpaceId('50c40aa5-b728-4f6e-bcc3-c643deaa30f2')).toBe('ee46a2be23c092579cbd41365b54a9e0');
  });

  it('links nothing else', () => {
    expect(linkedGaiaSpaceId('11111111111111111111111111111111')).toBeNull();
  });

  // Keys are app homes; values are Gaia ids, never one of the GeoDB ids an app serves.
  it('maps app home ids to valid Gaia ids that are not GeoDB ids', () => {
    const homes = GEODB_SPACE_MANIFEST.flatMap(entry => entry.homeSpaceIds);
    const served = GEODB_SPACE_MANIFEST.flatMap(entry => [...entry.homeSpaceIds, ...entry.entitySpaceIds]);
    for (const [app, gaia] of Object.entries(GAIA_SPACE_LINKS)) {
      expect(homes).toContain(app);
      expect(gaia).toMatch(/^[0-9a-f]{32}$/);
      expect(served).not.toContain(gaia);
    }
  });
});
