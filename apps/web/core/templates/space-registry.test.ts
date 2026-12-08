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

describe('space-registry', () => {
  it('resolves the Travel space by compact 32-hex and dashed UUID forms', () => {
    const dashedTravelId = '50c40aa5-b728-4f6e-bcc3-c643deaa30f2';
    expect(resolveSpaceTemplate(TRAVEL_SPACE_ID)?.slug).toBe('travel');
    expect(resolveSpaceTemplate(dashedTravelId)?.slug).toBe('travel');
    expect(isCustomGeoDbSpace(TRAVEL_SPACE_ID)).toBe(true);
    expect(isCustomGeoDbSpace(dashedTravelId)).toBe(true);
  });

  it('returns null and false for unregistered legacy spaces', () => {
    const otherSpace = '11111111111111111111111111111111';
    expect(resolveSpaceTemplate(otherSpace)).toBeNull();
    expect(isCustomGeoDbSpace(otherSpace)).toBe(false);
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
      expect(resolveSpaceEntityTemplate(id)?.slug).toBe('travel');
      expect(isCustomGeoDbEntitySpace(id)).toBe(true);
    }
    expect(resolveSpaceEntityTemplate('22222222222222222222222222222222')).toBeNull();
    expect(isCustomGeoDbEntitySpace('22222222222222222222222222222222')).toBe(false);
  });
});
