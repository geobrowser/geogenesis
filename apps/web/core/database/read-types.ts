import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { dedupeWith } from 'effect/Array';

import type { Relation } from '../types';

/** An entity's types from its Types relations. A leaf module: the sync store imports it, so it must not import the store. */
export function readTypes(relations: Relation[]): { id: string; name: string | null }[] {
  const typeIdsViaRelations = relations
    .filter(r => r.type.id === SystemIds.TYPES_PROPERTY)
    .map(r => ({
      id: r.toEntity.id,
      name: r.toEntity.name,
    }));

  return dedupeWith(typeIdsViaRelations, (a, b) => a.id === b.id);
}
