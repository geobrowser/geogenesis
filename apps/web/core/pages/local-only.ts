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
  const pageIds = new Set<string>([ID.uuidToHex(EXPLAINER_TYPE_ID), ID.uuidToHex(MARKDOC_SOURCE_PROPERTY_ID)]);
  for (const r of relations) {
    if (ID.equals(r.type.id, SystemIds.TYPES_PROPERTY) && ID.equals(r.toEntity.id, EXPLAINER_TYPE_ID)) {
      pageIds.add(ID.uuidToHex(r.fromEntity.id));
    }
  }
  const isPage = (id: string) => pageIds.has(ID.uuidToHex(id));

  return {
    values: values.filter(v => !isPage(v.entity.id) && !ID.equals(v.property.id, MARKDOC_SOURCE_PROPERTY_ID)),
    relations: relations.filter(r => !isPage(r.fromEntity.id)),
  };
}
