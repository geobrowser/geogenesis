import { describe, expect, it } from 'vitest';

import { isUnservedGeoDbSpacePath } from './space-ids';
import {
  SPACE_TEMPLATE_REGISTRY,
  TRAVEL_ENTITY_SPACE_IDS,
  TRAVEL_SPACE_ID,
  isCustomGeoDbEntitySpace,
  isCustomGeoDbSpace,
  resolveSpaceEntityTemplate,
  resolveSpaceTemplate,
} from './space-registry';

const ON = { enabled: true };
const OFF = { enabled: false };

describe('space-registry', () => {
  it('resolves the Travel space by compact 32-hex and dashed UUID forms', () => {
    const dashedTravelId = '50c40aa5-b728-4f6e-bcc3-c643deaa30f2';
    expect(resolveSpaceTemplate(TRAVEL_SPACE_ID, ON)?.slug).toBe('travel');
    expect(resolveSpaceTemplate(dashedTravelId, ON)?.slug).toBe('travel');
    expect(isCustomGeoDbSpace(TRAVEL_SPACE_ID, ON)).toBe(true);
    expect(isCustomGeoDbSpace(dashedTravelId, ON)).toBe(true);
  });

  it('returns null and false for unregistered legacy spaces', () => {
    const otherSpace = '11111111111111111111111111111111';
    expect(resolveSpaceTemplate(otherSpace, ON)).toBeNull();
    expect(isCustomGeoDbSpace(otherSpace, ON)).toBe(false);
  });

  it('registers lazy module loaders for every custom space', () => {
    for (const entry of SPACE_TEMPLATE_REGISTRY) {
      expect(typeof entry.loadHomeModule).toBe('function');
      if (entry.loadEntityModule) {
        expect(typeof entry.loadEntityModule).toBe('function');
      }
    }
  });

  it('resolves entity templates across Travel root, subspaces, and flagship city spaces', () => {
    for (const id of TRAVEL_ENTITY_SPACE_IDS) {
      expect(resolveSpaceEntityTemplate(id, ON)?.slug).toBe('travel');
      expect(isCustomGeoDbEntitySpace(id, ON)).toBe(true);
    }
    expect(resolveSpaceEntityTemplate('22222222222222222222222222222222', ON)).toBeNull();
    expect(isCustomGeoDbEntitySpace('22222222222222222222222222222222', ON)).toBe(false);
  });

  it('resolves nothing while the gate is off, so routes fall through to the legacy pages', () => {
    expect(resolveSpaceTemplate(TRAVEL_SPACE_ID, OFF)).toBeNull();
    expect(isCustomGeoDbSpace(TRAVEL_SPACE_ID, OFF)).toBe(false);
    for (const id of TRAVEL_ENTITY_SPACE_IDS) {
      expect(resolveSpaceEntityTemplate(id, OFF)).toBeNull();
      expect(isCustomGeoDbEntitySpace(id, OFF)).toBe(false);
    }
  });

  it('links Travel to the existing Gaia DAO space "Travel" (provisional)', () => {
    expect(resolveSpaceTemplate(TRAVEL_SPACE_ID, ON)?.gaiaSpaceId).toBe('ee46a2be23c092579cbd41365b54a9e0');
  });

  // A linked id is a Gaia space, never one of the GeoDB ids the app itself serves.
  it('links only valid Gaia ids that are not GeoDB space ids', () => {
    for (const entry of SPACE_TEMPLATE_REGISTRY) {
      if (entry.gaiaSpaceId === undefined) continue;
      expect(entry.gaiaSpaceId).toMatch(/^[0-9a-f]{32}$/);
      expect([...entry.homeSpaceIds, ...entry.entitySpaceIds]).not.toContain(entry.gaiaSpaceId);
    }
  });

  // One manifest: a city added to the ontology but not the manifest would split the layout from the page.
  it('covers every Travel ontology space with the manifest entity ids', async () => {
    const { FLAGSHIP_CITY_SPACES, TRAVEL_SPACES } = await import('./spaces/travel/ontology');
    const ids = new Set(TRAVEL_ENTITY_SPACE_IDS);
    for (const city of FLAGSHIP_CITY_SPACES) expect(ids.has(city.spaceId)).toBe(true);
    for (const id of [TRAVEL_SPACES.ROOT, TRAVEL_SPACES.WORLD_DESTINATIONS, TRAVEL_SPACES.GLOBAL_AIRLINES]) {
      expect(ids.has(id)).toBe(true);
    }
    expect(ids.size).toBe(FLAGSHIP_CITY_SPACES.length + 3);
  });

  it('serves share images under a gated space but still 404s its other sub-routes', () => {
    const entity = '44eab03585ee46f6a264995d53faeb50';
    const city = TRAVEL_ENTITY_SPACE_IDS[1]!;
    expect(isUnservedGeoDbSpacePath(`/space/${TRAVEL_SPACE_ID}/opengraph-image`, ON)).toBe(false);
    expect(isUnservedGeoDbSpacePath(`/space/${city}/${entity}/opengraph-image-7wh9xe`, ON)).toBe(false);
    expect(isUnservedGeoDbSpacePath(`/space/${city}/${entity}/twitter-image`, ON)).toBe(false);
    expect(isUnservedGeoDbSpacePath(`/space/${TRAVEL_SPACE_ID}/governance`, ON)).toBe(true);
    expect(isUnservedGeoDbSpacePath(`/space/${city}/${entity}/comments`, ON)).toBe(true);
    expect(isUnservedGeoDbSpacePath(`/space/${TRAVEL_SPACE_ID}/governance`, OFF)).toBe(false);
  });
});
