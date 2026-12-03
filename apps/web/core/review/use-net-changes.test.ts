import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import { act, cleanup, renderHook } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '~/core/pages/local-only';
import { EXPLAINER_TYPE_ID, MARKDOC_SOURCE_PROPERTY_ID } from '~/core/pages/ontology';
import { GeoStore, reactiveRelations, reactiveValues, syncedEntities } from '~/core/sync/store';
import { GeoEventStream } from '~/core/sync/stream';
import type { Relation, Value } from '~/core/types';

import { flowBarCounts } from '~/partials/review/flow-bar-visibility';

import { pendingChanges, reviewableChanges } from './pending-changes';
import { useNetChanges } from './use-net-changes';

const flag = vi.hoisted(() => ({ on: false }));
vi.mock('~/core/state/feature-flags', () => ({ readStoredFeatureFlag: () => flag.on }));

// Match the store tests: avoid the provider's circular imports while exercising the real store.
vi.mock('~/core/sync/use-sync-engine', () => ({}));
vi.mock('~/core/sync/use-store', () => ({}));

const stream = new GeoEventStream();
const store = new GeoStore(stream);

afterEach(cleanup);

const value: Value = {
  id: 'personal-name',
  entity: { id: 'profile', name: null },
  property: { id: 'name', name: 'Name', dataType: 'TEXT' },
  value: 'Alice',
  spaceId: 'personal',
  isLocal: true,
  hasBeenPublished: false,
};

const relation: Relation = {
  id: 'personal-type',
  entityId: 'personal-type-entity',
  type: { id: 'types', name: 'Types' },
  fromEntity: { id: 'profile', name: null },
  toEntity: { id: 'person', name: null, value: '' },
  renderableType: 'RELATION',
  spaceId: 'personal',
  isLocal: true,
  hasBeenPublished: false,
};

function hydrateBaseline(values: Value[], relations: Relation[]) {
  store.hydrateWith([
    {
      id: 'profile',
      name: null,
      description: null,
      types: [],
      spaces: ['personal'],
      values,
      relations,
    },
  ]);
}

beforeEach(() => {
  syncedEntities.clear();
  reactiveValues.set([]);
  reactiveRelations.set([]);
});

describe('useNetChanges', () => {
  it('updates both review surfaces when remote hydration proves personal edits unchanged', () => {
    const publicEdit = { ...value, id: 'public-name', spaceId: 'public' };
    reactiveValues.set([value, publicEdit]);
    reactiveRelations.set([relation]);
    const flowBar = renderHook(useNetChanges);
    const review = renderHook(useNetChanges);
    expect(review.result.current.values).toEqual([value, publicEdit]);

    act(() => hydrateBaseline([{ ...value, isLocal: false }], [{ ...relation, isLocal: false }]));

    expect(review.result.current).toEqual({ values: [publicEdit], relations: [], spaceIds: ['public'] });
    expect(flowBar.result.current).toBe(review.result.current);
  });

  it('retains persisted deletions before hydration and removes only confirmed canceled creations', () => {
    const deletedValue = { ...value, isDeleted: true };
    const deletedRelation = { ...relation, isDeleted: true };
    reactiveValues.set([deletedValue]);
    reactiveRelations.set([deletedRelation]);
    const { result } = renderHook(useNetChanges);
    expect(result.current).toEqual({ values: [deletedValue], relations: [deletedRelation], spaceIds: ['personal'] });

    act(() => hydrateBaseline([{ ...value, isLocal: false }], [{ ...relation, isLocal: false }]));
    expect(result.current).toEqual({ values: [deletedValue], relations: [deletedRelation], spaceIds: ['personal'] });

    act(() =>
      hydrateBaseline(
        [{ ...value, id: 'description', property: { ...value.property, id: 'description' }, isLocal: false }],
        []
      )
    );
    expect(result.current).toEqual({ values: [], relations: [], spaceIds: [] });
  });

  it('excludes remote and already published operations from review', () => {
    reactiveValues.set([
      value,
      { ...value, id: 'remote', isLocal: false },
      { ...value, id: 'published', hasBeenPublished: true },
    ]);
    reactiveRelations.set([
      relation,
      { ...relation, id: 'remote', isLocal: false },
      { ...relation, id: 'published', hasBeenPublished: true },
    ]);
    const { result } = renderHook(useNetChanges);
    expect(result.current).toEqual({ values: [value], relations: [relation], spaceIds: ['personal'] });
  });

  it.each(['values', 'relations'] as const)(
    'keeps a space reviewable when its only deletion is outside partial %s',
    kind => {
      const deletedValue = { ...value, isDeleted: true };
      const deletedRelation = { ...relation, isDeleted: true };
      if (kind === 'values') reactiveValues.set([deletedValue]);
      else reactiveRelations.set([deletedRelation]);
      const { result } = renderHook(useNetChanges);
      const baseline = {
        id: 'profile',
        name: null,
        description: null,
        types: [],
        spaces: ['personal'],
        values: [],
        relations: [],
      };

      act(() => store.hydrateWith([{ ...baseline, valuesComplete: false, relationsComplete: false }]));
      expect(result.current.spaceIds).toEqual(['personal']);
      expect(result.current[kind]).toEqual([kind === 'values' ? deletedValue : deletedRelation]);

      act(() => store.hydrateWith([{ ...baseline, valuesComplete: true, relationsComplete: true }]));
      expect(result.current.spaceIds).toEqual([]);
    }
  );

  it('removes canceled creations when sync supplies an empty remote baseline', async () => {
    const deletedValue = { ...value, isDeleted: true };
    const deletedRelation = { ...relation, isDeleted: true };
    reactiveValues.set([deletedValue]);
    reactiveRelations.set([deletedRelation]);
    const { result } = renderHook(useNetChanges);
    expect(result.current.spaceIds).toEqual(['personal']);

    const entity = {
      id: 'profile',
      name: null,
      description: null,
      types: [],
      spaces: ['personal'],
      values: [deletedValue],
      relations: [deletedRelation],
    };
    await act(async () => {
      stream.emit({
        type: GeoEventStream.ENTITIES_SYNCED,
        entities: [entity],
        remoteEntities: [{ ...entity, values: [], relations: [] }],
      });
    });
    expect(result.current).toEqual({ values: [], relations: [], spaceIds: [] });
  });

  it.each(['hydrateWith', 'sync'] as const)(
    'observes an empty baseline from %s with no incoming operations',
    async source => {
      reactiveValues.set([{ ...value, isDeleted: true }]);
      reactiveRelations.set([{ ...relation, isDeleted: true }]);
      const { result } = renderHook(useNetChanges);
      expect(result.current.spaceIds).toEqual(['personal']);
      const empty = { id: 'profile', name: null, description: null, types: [], spaces: [], values: [], relations: [] };
      await act(async () => {
        if (source === 'hydrateWith') store.hydrateWith([empty]);
        else stream.emit({ type: GeoEventStream.ENTITIES_SYNCED, entities: [empty], remoteEntities: [empty] });
      });
      expect(result.current).toEqual({ values: [], relations: [], spaceIds: [] });
    }
  );

  it('observes confirmed absence without inventing a materialized entity', async () => {
    reactiveValues.set([{ ...value, isDeleted: true }]);
    reactiveRelations.set([{ ...relation, isDeleted: true }]);
    const { result } = renderHook(useNetChanges);
    expect(result.current.spaceIds).toEqual(['personal']);
    await act(async () => {
      stream.emit({
        type: GeoEventStream.ENTITIES_SYNCED,
        entities: [],
        remoteEntities: [],
        confirmedAbsentEntityIds: ['profile'],
      });
    });
    expect(result.current).toEqual({ values: [], relations: [], spaceIds: [] });
    expect(store.getEntity('profile')).toBeUndefined();
  });
});

describe('Explainer pages in review', () => {
  const explainerValue: Value = {
    ...value,
    id: 'explainer-source',
    entity: { id: 'explainer', name: null },
    property: { id: MARKDOC_SOURCE_PROPERTY_ID, name: 'Markdoc source', dataType: 'TEXT' },
    value: '# Page',
    spaceId: 'public',
  };
  const explainerName: Value = { ...explainerValue, id: 'explainer-name', property: value.property, value: 'Page' };
  const explainerType: Relation = {
    ...relation,
    id: 'explainer-type',
    fromEntity: { id: 'explainer', name: null },
    type: { id: SystemIds.TYPES_PROPERTY, name: 'Types' },
    toEntity: { id: EXPLAINER_TYPE_ID, name: null, value: '' },
    spaceId: 'public',
  };
  const linkToExplainer: Relation = {
    ...relation,
    id: 'link-to-explainer',
    toEntity: { id: 'explainer', name: null, value: '' },
  };

  it('with the explainerPages flag off, leaves Explainers out of net changes and the flow bar counts', () => {
    reactiveValues.set([value, explainerValue, explainerName]);
    reactiveRelations.set([relation, explainerType, linkToExplainer]);
    const { result } = renderHook(useNetChanges);

    expect(result.current).toEqual({ values: [value], relations: [relation], spaceIds: ['personal'] });
    expect(flowBarCounts(result.current)).toEqual({ opsCount: 2, entitiesCount: 1, spacesCount: 1 });
  });

  it('shows no pending changes when an Explainer is all there is, so the flow bar hides', () => {
    reactiveValues.set([explainerValue, explainerName]);
    reactiveRelations.set([explainerType]);
    const { result } = renderHook(useNetChanges);

    expect(result.current).toEqual({ values: [], relations: [], spaceIds: [] });
    expect(flowBarCounts(result.current).opsCount).toBe(0);
  });

  it('with the explainerPages flag on, shows the Explainer in review and counts it in the flow bar', () => {
    flag.on = true;
    try {
      reactiveValues.set([value, explainerValue, explainerName]);
      reactiveRelations.set([relation, explainerType, linkToExplainer]);
      const { result } = renderHook(useNetChanges);

      expect(result.current.values).toEqual([value, explainerValue, explainerName]);
      expect(result.current.relations).toEqual([relation, explainerType, linkToExplainer]);
      expect(flowBarCounts(result.current)).toMatchObject({ opsCount: 6, entitiesCount: 2 });
    } finally {
      flag.on = false;
    }
  });

  it('leaves an ordinary edit set unchanged', () => {
    reactiveValues.set([value]);
    reactiveRelations.set([relation]);
    expect(pendingChanges.get()).toEqual({ values: [value], relations: [relation] });
    expect(reviewableChanges([value], [relation])).toEqual({ values: [value], relations: [relation] });
  });
});

describe('Explainer typing and deletion without the flag', () => {
  const ENTITY = 'e'.repeat(32);
  const SPACE = 'f'.repeat(32);
  const base = { spaceId: SPACE, hasBeenPublished: false };
  const name: Value = {
    ...base,
    id: 'n',
    entity: { id: ENTITY, name: null },
    property: { id: SystemIds.NAME_PROPERTY, name: 'Name', dataType: 'TEXT' },
    value: 'Explainer',
    isLocal: false,
  };
  const content: Value = {
    ...name,
    id: 'c',
    property: { id: MARKDOC_SOURCE_PROPERTY_ID, name: null, dataType: 'TEXT' },
  };
  const typed: Relation = {
    ...relation,
    ...base,
    id: 't',
    isLocal: false,
    fromEntity: { id: ENTITY, name: null },
    type: { id: SystemIds.TYPES_PROPERTY, name: 'Types' },
    toEntity: { id: EXPLAINER_TYPE_ID, name: null, value: EXPLAINER_TYPE_ID },
  };

  it('keeps a whole delete of a published Explainer local, and publishes all of it with the flag', () => {
    reactiveValues.set([name, content]);
    reactiveRelations.set([typed]);
    store.deleteValues([name, content]);
    store.deleteRelations([typed]);

    expect(pendingChanges.get()).toEqual({ values: [], relations: [] });
    flag.on = true;
    try {
      const all = reviewableChanges(reactiveValues.get(), reactiveRelations.get());
      expect(all.values.map(v => v.id).sort()).toEqual(['c', 'n']);
      expect(all.relations.map(r => r.id)).toEqual(['t']);
    } finally {
      flag.on = false;
    }
  });

  it('brings pending edits back once a local Explainer type is cleared', () => {
    const edit: Value = { ...name, id: 'edit', value: 'Renamed', isLocal: true };
    const localType: Relation = { ...typed, id: 'local-t', isLocal: true };
    reactiveValues.set([edit]);
    reactiveRelations.set([localType]);
    expect(pendingChanges.get().values).toEqual([]);

    store.clearLocalChangesByIds({ spaceId: SPACE, valueIds: [], relationIds: ['local-t'] });
    expect(pendingChanges.get().values.map(v => v.id)).toEqual(['edit']);
  });
});
