import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { describe, expect, it } from 'vitest';

import { createLocalOnlyRules, withoutLocalOnly as withoutLocalOnlyPages } from '~/core/review/local-only';
import type { Relation, Value } from '~/core/types';

import './local-only';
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

describe('withoutLocalOnlyPages relations and context', () => {
  const RELATED = '44444444444444444444444444444444';

  it('drops a relation from an ordinary entity to an Explainer', () => {
    const toPage = relation(OTHER, RELATED, PAGE);
    const { relations } = withoutLocalOnlyPages(
      [],
      [toPage, relation(PAGE, SystemIds.TYPES_PROPERTY, EXPLAINER_TYPE_ID)]
    );
    expect(relations).toEqual([]);
  });

  it('finds Explainers in the context when the rows are a subset (another space)', () => {
    const toPage = relation(OTHER, RELATED, PAGE);
    const typed = { ...relation(PAGE, SystemIds.TYPES_PROPERTY, EXPLAINER_TYPE_ID), spaceId: 'elsewhere' };
    expect(withoutLocalOnlyPages([], [toPage]).relations).toEqual([toPage]);
    expect(withoutLocalOnlyPages([], [toPage], [toPage, typed]).relations).toEqual([]);
  });

  it('ignores a synced (non-local) Types -> Explainer relation', () => {
    const synced = { ...relation(PAGE, SystemIds.TYPES_PROPERTY, EXPLAINER_TYPE_ID), isLocal: false };
    const name = value(PAGE, SystemIds.NAME_PROPERTY, 'x');
    expect(withoutLocalOnlyPages([name], [], [synced]).values).toEqual([name]);
  });

  it('still finds an Explainer whose type relation was deleted', () => {
    const typed = { ...relation(PAGE, SystemIds.TYPES_PROPERTY, EXPLAINER_TYPE_ID), isDeleted: true };
    const { values } = withoutLocalOnlyPages(
      [{ ...value(PAGE, SystemIds.NAME_PROPERTY, 'x'), isDeleted: true }],
      [typed]
    );
    expect(values).toEqual([]);
  });
});

describe('the two Explainer rules', () => {
  it('publishes instances once only the ontology rule is left, and still never the ontology rows', () => {
    const ontologyOnly = createLocalOnlyRules();
    ontologyOnly.register({
      entities: [EXPLAINER_TYPE_ID, MARKDOC_SOURCE_PROPERTY_ID],
      properties: [MARKDOC_SOURCE_PROPERTY_ID],
    });
    const { values, relations } = ontologyOnly.filter(changes().values, changes().relations);
    expect(values.map(v => v.value)).toEqual(['My explainer', 'A normal edit']);
    // The instance's Types -> Explainer still points at a non-canonical type, so it stays local.
    expect(relations.map(r => r.fromEntity.id)).toEqual([OTHER]);
  });

  it('applies a rule registered after the filter has run', () => {
    const late = createLocalOnlyRules();
    const { values, relations } = changes();
    expect(late.filter(values, relations)).toEqual({ values, relations });
    late.register({ instancesOfTypes: [EXPLAINER_TYPE_ID] });
    expect(late.filter(values, relations).values.some(v => v.entity.id === PAGE)).toBe(false);
  });

  it('filters nothing with no rules registered', () => {
    const none = createLocalOnlyRules();
    const { values, relations } = changes();
    expect(none.filter(values, relations)).toEqual({ values, relations });
  });
});
