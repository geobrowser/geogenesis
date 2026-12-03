import { Position, SystemIds } from '@geoprotocol/geo-sdk/lite';

import { ID } from '~/core/id';
import { EntityId } from '~/core/io/substream-schema';
import type { Mutator } from '~/core/sync/use-mutate';
import { getRelations } from '~/core/sync/use-store';
import type { Relation, Value } from '~/core/types';

import {
  EXPLAINER_TYPE_ID,
  EXPLAINER_TYPE_NAME,
  MARKDOC_SOURCE_PROPERTY_ID,
  MARKDOC_SOURCE_PROPERTY_NAME,
} from './ontology';
import { starterMarkdocSource } from './starter';

/** Local store writes for Explainer pages. Nothing here is published (see `local-only.ts`). */

type Storage = Pick<Mutator, 'entities' | 'properties' | 'values' | 'relations'>;

function relation(
  spaceId: string,
  fromId: string,
  typeId: string,
  typeName: string,
  toId: string,
  toName: string
): Relation {
  return {
    id: ID.createEntityId(),
    entityId: ID.createEntityId(),
    spaceId,
    position: Position.generate(),
    renderableType: 'RELATION',
    verified: false,
    type: { id: EntityId(typeId), name: typeName },
    fromEntity: { id: EntityId(fromId), name: null },
    toEntity: { id: EntityId(toId), name: toName, value: toId },
  };
}

function hasRelation(spaceId: string, fromId: string, typeId: string, toId: string): boolean {
  return (
    getRelations({
      selector: r =>
        ID.equals(r.spaceId, spaceId) &&
        ID.equals(r.fromEntity.id, fromId) &&
        ID.equals(r.type.id, typeId) &&
        ID.equals(r.toEntity.id, toId),
    }).length > 0
  );
}

/**
 * The Explainer type and its Markdoc source property, written into `spaceId` the way the app creates
 * any type or property: the property through `storage.properties.create` (Name, Data Type, Types ->
 * Property, store data type); the type as Name + Types -> Type + Properties -> Markdoc source.
 * Idempotent: does nothing for what is already there.
 */
export function ensureExplainerOntology(storage: Storage, spaceId: string) {
  if (!hasRelation(spaceId, MARKDOC_SOURCE_PROPERTY_ID, SystemIds.TYPES_PROPERTY, SystemIds.PROPERTY)) {
    storage.properties.create({
      entityId: MARKDOC_SOURCE_PROPERTY_ID,
      spaceId,
      name: MARKDOC_SOURCE_PROPERTY_NAME,
      dataType: 'TEXT',
      renderableTypeId: null,
    });
  } else {
    // A reload drops the store's data-type registry; restore it so values read as text.
    storage.properties.setDataType(MARKDOC_SOURCE_PROPERTY_ID, 'TEXT');
  }

  if (!hasRelation(spaceId, EXPLAINER_TYPE_ID, SystemIds.TYPES_PROPERTY, SystemIds.SCHEMA_TYPE)) {
    storage.entities.name.set(EXPLAINER_TYPE_ID, spaceId, EXPLAINER_TYPE_NAME);
    storage.relations.set(
      relation(spaceId, EXPLAINER_TYPE_ID, SystemIds.TYPES_PROPERTY, 'Types', SystemIds.SCHEMA_TYPE, 'Type')
    );
  }
  if (!hasRelation(spaceId, EXPLAINER_TYPE_ID, SystemIds.PROPERTIES, MARKDOC_SOURCE_PROPERTY_ID)) {
    storage.relations.set(
      relation(
        spaceId,
        EXPLAINER_TYPE_ID,
        SystemIds.PROPERTIES,
        'Properties',
        MARKDOC_SOURCE_PROPERTY_ID,
        MARKDOC_SOURCE_PROPERTY_NAME
      )
    );
  }
}

export function markdocSourceValue(entityId: string, spaceId: string, source: string): Value {
  return {
    id: ID.createValueId({ entityId, propertyId: MARKDOC_SOURCE_PROPERTY_ID, spaceId }),
    entity: { id: entityId, name: null },
    property: { id: MARKDOC_SOURCE_PROPERTY_ID, name: MARKDOC_SOURCE_PROPERTY_NAME, dataType: 'TEXT' },
    spaceId,
    value: source,
  };
}

/** Turn `entityId` into an Explainer in `spaceId`: ontology, type relation, name and starter source. */
export function createExplainer(
  storage: Storage,
  { entityId, spaceId, name }: { entityId: string; spaceId: string; name?: string }
) {
  ensureExplainerOntology(storage, spaceId);
  const title = name?.trim() || 'Untitled explainer';
  storage.entities.name.set(entityId, spaceId, title);
  if (!hasRelation(spaceId, entityId, SystemIds.TYPES_PROPERTY, EXPLAINER_TYPE_ID)) {
    storage.relations.set(
      relation(spaceId, entityId, SystemIds.TYPES_PROPERTY, 'Types', EXPLAINER_TYPE_ID, EXPLAINER_TYPE_NAME)
    );
  }
  storage.values.set(markdocSourceValue(entityId, spaceId, starterMarkdocSource({ title, spaceId })));
}
