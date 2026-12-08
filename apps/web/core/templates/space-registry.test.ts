import { describe, expect, it } from 'vitest';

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

  it('shows no Gaia social bar on Travel, which is GeoDB-only', () => {
    expect(resolveSpaceTemplate(TRAVEL_SPACE_ID, ON)?.social).toBe('none');
  });
});
