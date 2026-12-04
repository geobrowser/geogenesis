import { Position, SystemIds } from '@geoprotocol/geo-sdk/lite';

import { ID } from '~/core/id';
import { EntityId } from '~/core/io/substream-schema';
import type { Mutator } from '~/core/sync/use-mutate';
import { getRelations, getValues } from '~/core/sync/use-store';
import type { Relation, Value } from '~/core/types';

import { frontMatterTitle, withFrontMatterTitle } from './front-matter';
import {
  EXPLAINER_TYPE_ID,
  EXPLAINER_TYPE_NAME,
  MARKDOC_SOURCE_PROPERTY_ID,
  MARKDOC_SOURCE_PROPERTY_NAME,
} from './ontology';
import { starterMarkdocSource } from './starter';

/** Local store writes for Explainer pages. They publish like any other edit. */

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

export function markdocSourceValue(entityId: string, spaceId: string, source: string): Value {
  return {
    id: ID.createValueId({ entityId, propertyId: MARKDOC_SOURCE_PROPERTY_ID, spaceId }),
    entity: { id: entityId, name: null },
    property: { id: MARKDOC_SOURCE_PROPERTY_ID, name: MARKDOC_SOURCE_PROPERTY_NAME, dataType: 'TEXT' },
    spaceId,
    value: source,
  };
}

export function storedSource(entityId: string, spaceId: string): string | null {
  return (
    getValues({
      selector: v =>
        ID.equals(v.entity.id, entityId) &&
        ID.equals(v.spaceId, spaceId) &&
        ID.equals(v.property.id, MARKDOC_SOURCE_PROPERTY_ID),
    })[0]?.value ?? null
  );
}

/**
 * Store a page's source. The front matter title owns the entity's name: an edited title is written
 * to the name, but an unchanged title leaves a name that was changed elsewhere alone.
 */
export function writeSource(storage: Storage, entityId: string, spaceId: string, source: string) {
  const before = storedSource(entityId, spaceId);
  storage.values.set(markdocSourceValue(entityId, spaceId, source));
  const title = frontMatterTitle(source);
  if (title && (before === null || title !== frontMatterTitle(before))) {
    storage.entities.name.set(entityId, spaceId, title);
  }
}

/** Set the name and keep the front matter title in step. False when the title can't be rewritten. */
export function writeName(storage: Storage, entityId: string, spaceId: string, name: string): boolean {
  storage.entities.name.set(entityId, spaceId, name);
  const source = storedSource(entityId, spaceId);
  if (source === null) return true;
  const next = withFrontMatterTitle(source, name);
  if (next === null) return false;
  if (next !== source) storage.values.set(markdocSourceValue(entityId, spaceId, next));
  return true;
}

/**
 * Turn `entityId` into an Explainer in `spaceId`: type relation, name and starter source. The type
 * and property are already on the graph, so nothing is written for them.
 */
export function createExplainer(
  storage: Storage,
  { entityId, spaceId, name }: { entityId: string; spaceId: string; name?: string }
) {
  const title = name?.trim() || 'Untitled explainer';
  storage.entities.name.set(entityId, spaceId, title);
  if (!hasRelation(spaceId, entityId, SystemIds.TYPES_PROPERTY, EXPLAINER_TYPE_ID)) {
    storage.relations.set(
      relation(spaceId, entityId, SystemIds.TYPES_PROPERTY, 'Types', EXPLAINER_TYPE_ID, EXPLAINER_TYPE_NAME)
    );
  }
  storage.values.set(markdocSourceValue(entityId, spaceId, starterMarkdocSource({ title, spaceId })));
}
