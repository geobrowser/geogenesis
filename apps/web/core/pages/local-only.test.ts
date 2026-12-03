import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import type { Relation, Value } from '~/core/types';
import { prepareLocalDataForPublishing } from '~/core/utils/publish/publish';

import { withoutLocalOnlyPages } from './local-only';
import { EXPLAINER_TYPE_ID, MARKDOC_SOURCE_PROPERTY_ID } from './ontology';

const SPACE = '41e851610e13a19441c4d980f2f2ce6b';
const PAGE = '11111111111111111111111111111111';
const OTHER = '22222222222222222222222222222222';

let n = 0;
const nextId = () => (++n).toString(16).padStart(32, 'a');

function value(entityId: string, propertyId: string, v: string): Value {
  return {
    id: nextId(),
    entity: { id: entityId, name: null },
    property: { id: propertyId, name: null, dataType: 'TEXT' },
    spaceId: SPACE,
    value: v,
    isLocal: true,
    hasBeenPublished: false,
  } as Value;
}

function relation(fromId: string, typeId: string, toId: string): Relation {
  return {
    id: nextId(),
    entityId: nextId(),
    spaceId: SPACE,
    renderableType: 'RELATION',
    type: { id: typeId, name: null },
    fromEntity: { id: fromId, name: null },
    toEntity: { id: toId, name: null, value: toId },
    isLocal: true,
    hasBeenPublished: false,
  } as Relation;
}

function changes() {
  const values = [
    value(PAGE, SystemIds.NAME_PROPERTY, 'My explainer'),
    value(PAGE, MARKDOC_SOURCE_PROPERTY_ID, '# hi'),
    value(MARKDOC_SOURCE_PROPERTY_ID, SystemIds.NAME_PROPERTY, 'Markdoc source'),
    value(EXPLAINER_TYPE_ID, SystemIds.NAME_PROPERTY, 'Explainer'),
    value(OTHER, SystemIds.NAME_PROPERTY, 'A normal edit'),
    // a source value on some other entity is still never published
    value(OTHER, MARKDOC_SOURCE_PROPERTY_ID, 'stray'),
  ];
  const relations = [
    relation(PAGE, SystemIds.TYPES_PROPERTY, EXPLAINER_TYPE_ID),
    relation(MARKDOC_SOURCE_PROPERTY_ID, SystemIds.TYPES_PROPERTY, SystemIds.PROPERTY),
    relation(EXPLAINER_TYPE_ID, SystemIds.TYPES_PROPERTY, SystemIds.SCHEMA_TYPE),
    relation(EXPLAINER_TYPE_ID, SystemIds.PROPERTIES, MARKDOC_SOURCE_PROPERTY_ID),
    relation(OTHER, SystemIds.TYPES_PROPERTY, '33333333333333333333333333333333'),
  ];
  return { values, relations };
}

describe('withoutLocalOnlyPages', () => {
  it('keeps only changes that are not Explainer pages or their ontology', () => {
    const { values, relations } = withoutLocalOnlyPages(changes().values, changes().relations);
    expect(values.map(v => v.value)).toEqual(['A normal edit']);
    expect(relations).toHaveLength(1);
    expect(relations[0].fromEntity.id).toBe(OTHER);
  });

  it('matches dashed ids too', () => {
    const dashed = `${PAGE.slice(0, 8)}-${PAGE.slice(8, 12)}-${PAGE.slice(12, 16)}-${PAGE.slice(16, 20)}-${PAGE.slice(20)}`;
    const { values } = withoutLocalOnlyPages(
      [value(dashed, SystemIds.NAME_PROPERTY, 'x')],
      [relation(PAGE, SystemIds.TYPES_PROPERTY, EXPLAINER_TYPE_ID)]
    );
    expect(values).toEqual([]);
  });

  it('matches uppercase ids too', () => {
    const { values, relations } = withoutLocalOnlyPages(
      [value(PAGE, SystemIds.NAME_PROPERTY, 'x'), value(OTHER, MARKDOC_SOURCE_PROPERTY_ID.toUpperCase(), 'y')],
      [relation(PAGE, SystemIds.TYPES_PROPERTY.toUpperCase(), EXPLAINER_TYPE_ID.toUpperCase())]
    );
    expect(values).toEqual([]);
    expect(relations).toEqual([]);
  });

  it('leaves a change set without Explainers untouched', () => {
    const values = [value(OTHER, SystemIds.NAME_PROPERTY, 'a')];
    const relations = [relation(OTHER, SystemIds.TYPES_PROPERTY, '33333333333333333333333333333333')];
    expect(withoutLocalOnlyPages(values, relations)).toEqual({ values, relations });
  });
});

describe('prepareLocalDataForPublishing', () => {
  it('publishes no op that touches an Explainer page or its ontology', async () => {
    const { values, relations } = changes();
    const ops = await Effect.runPromise(
      prepareLocalDataForPublishing(values, relations, SPACE, { getOrphanDeleteOps: () => Effect.succeed([]) })
    );
    const hex = (_k: string, v: unknown) =>
      v instanceof Uint8Array ? Array.from(v, b => b.toString(16).padStart(2, '0')).join('') : v;
    const text = JSON.stringify(ops, hex).toLowerCase();
    expect(ops.length).toBeGreaterThan(0);
    for (const id of [PAGE, EXPLAINER_TYPE_ID, MARKDOC_SOURCE_PROPERTY_ID]) expect(text).not.toContain(id);
    expect(text).toContain('a normal edit');
    // ids are serialized as text, so the absence checks above are meaningful
    expect(text).toContain(OTHER);
  });
});
