import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { ID } from '~/core/id';
import type { Relation, Value } from '~/core/types';

import { EXPLAINER_TYPE_ID, MARKDOC_SOURCE_PROPERTY_ID } from './ontology';

/**
 * Drops Explainers (entities with a local Types -> Explainer relation), Markdoc source values and the
 * Explainer ontology from local changes, since pages are local only in v1. Used by publish and review.
 */
export function withoutLocalOnlyPages<V extends Value, R extends Relation>(
  values: readonly V[],
  relations: readonly R[]
): { values: V[]; relations: R[] } {
  const pageIds = new Set<string>([EXPLAINER_HEX, SOURCE_HEX]);
  for (const r of relations) {
    if (hex(r.type.id) === TYPES_HEX && hex(r.toEntity.id) === EXPLAINER_HEX) pageIds.add(hex(r.fromEntity.id));
  }

  return {
    values: values.filter(v => !pageIds.has(hex(v.entity.id)) && hex(v.property.id) !== SOURCE_HEX),
    relations: relations.filter(r => !pageIds.has(hex(r.fromEntity.id))),
  };
}

const EXPLAINER_HEX = ID.uuidToHex(EXPLAINER_TYPE_ID);
const SOURCE_HEX = ID.uuidToHex(MARKDOC_SOURCE_PROPERTY_ID);
const TYPES_HEX = ID.uuidToHex(SystemIds.TYPES_PROPERTY);

// Runs over every local change on each review recompute: store ids are already dashless lowercase,
// so only normalize the ones that are not.
const NEEDS_NORMALIZING = /[-A-F]/;
function hex(id: string): string {
  return NEEDS_NORMALIZING.test(id) ? ID.uuidToHex(id) : id;
}
