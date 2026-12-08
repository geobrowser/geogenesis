import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import type { Value } from '../types';
import { getSpaceRank } from '../utils/space/space-ranking';

/**
 * The name `resolveRelationNames` (store.ts) gives an entity the store holds: its live Name values (a
 * lone empty one blanks the name), else the synced entity's `name`. Null when neither exists, so the
 * relation keeps the name it arrived with.
 *
 * Its own module, free of the store's import graph, so the Topic claims parity script can apply the
 * same rule to the rows it knows the page has loaded (GEO-3939).
 */
export function nameFromStoredValues(entityValues: readonly Value[], syncedName: string | null): string | null {
  const nameValues = entityValues.filter(v => v.property.id === SystemIds.NAME_PROPERTY && !v.isDeleted);

  if (nameValues.length === 0) return syncedName;

  if (nameValues.length === 1) return nameValues[0].value ?? null;

  // Skip empty names, then pick from the highest-ranked space
  const nonEmpty = nameValues.filter(v => v.value);
  const candidates = nonEmpty.length > 0 ? nonEmpty : nameValues;
  return candidates.reduce((a, b) => (getSpaceRank(a.spaceId) <= getSpaceRank(b.spaceId) ? a : b)).value ?? null;
}
