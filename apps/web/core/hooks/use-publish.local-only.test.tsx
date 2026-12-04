import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '~/core/pages/local-only';
import {
  EXPLAINER_TYPE_ID,
  LEGACY_EXPLAINER_TYPE_ID,
  LEGACY_MARKDOC_SOURCE_PROPERTY_ID,
  MARKDOC_SOURCE_PROPERTY_ID,
} from '~/core/pages/ontology';
import { GeoStore, reactiveRelations, reactiveValues } from '~/core/sync/store';
import { GeoEventStream } from '~/core/sync/stream';
import type { Relation, Value } from '~/core/types';

import { useBulkPublish, usePublish } from './use-publish';

const SPACE = '41e851610e13a19441c4d980f2f2ce6b';
const PERSONAL = '84a679ce188f061ac9a92380bac2bab5';
const EXPLAINER = '11111111111111111111111111111111';
const NORMAL = '22222222222222222222222222222222';
const RELATED_TO = '44444444444444444444444444444444';

const flag = vi.hoisted(() => ({ on: false }));
vi.mock('~/core/state/feature-flags', async importOriginal => ({
  ...(await importOriginal<object>()),
  readStoredFeatureFlag: () => flag.on,
}));

const mocks = vi.hoisted(() => ({
  setAsPublished: vi.fn(),
  published: [] as { valueIds: string[]; relationIds: string[] }[],
}));

// Match the store tests: avoid the provider's circular imports while exercising the real store.
vi.mock('~/core/sync/use-sync-engine', () => ({}));
vi.mock('~/core/sync/use-store', () => ({}));
vi.mock('~/core/sync/use-mutate', () => ({ useMutate: () => ({ storage: { setAsPublished: mocks.setAsPublished } }) }));
vi.mock('~/core/hooks/use-smart-account', () => ({
  useSmartAccount: () => ({ smartAccount: { sendUserOperation: async () => '0xhash' } }),
}));
vi.mock('~/core/hooks/cached-write-identity', () => ({ awaitSigningAccount: async (account: unknown) => account }));
vi.mock('~/core/hooks/use-personal-space-id', () => ({ usePersonalSpaceId: () => ({ personalSpaceId: PERSONAL }) }));
vi.mock('~/core/state/status-bar-store', () => ({ useStatusBar: () => ({ dispatch: () => undefined }) }));
vi.mock('~/core/io/queries', () => ({
  getSpace: () =>
    Effect.succeed({
      id: SPACE,
      type: 'PERSONAL',
      address: '0x0000000000000000000000000000000000000001',
      entity: { id: NORMAL },
    }),
}));
vi.mock('~/core/access/space-access', () => ({ getSpaceAccess: () => Effect.succeed({ isEditor: true }) }));
vi.mock('~/core/sdk/geo-client', () => ({
  geo: {
    personalSpaces: { publishEdit: async () => ({ to: '0x0000000000000000000000000000000000000002', calldata: '0x' }) },
  },
}));

const stream = new GeoEventStream();
const store = new GeoStore(stream);
stream.on(GeoEventStream.CHANGES_PUBLISHED, event => mocks.published.push(event));

let n = 0;
const nextId = () => (++n).toString(16).padStart(32, 'c');

function value(entityId: string, propertyId: string, v: string): Value {
  return {
    id: nextId(),
    entity: { id: entityId, name: null },
    property: { id: propertyId, name: null, dataType: 'TEXT' },
    spaceId: SPACE,
    value: v,
    isLocal: true,
    hasBeenPublished: false,
  };
}

function relation(fromId: string, typeId: string, toId: string): Relation {
  return {
    id: nextId(),
    entityId: nextId(),
    spaceId: SPACE,
    renderableType: 'RELATION',
    position: 'a0',
    type: { id: typeId, name: null },
    fromEntity: { id: fromId, name: null },
    toEntity: { id: toId, name: null, value: toId },
    isLocal: true,
    hasBeenPublished: false,
  };
}

/** A space holding one Explainer and one ordinary edit, as the review panel would pass it all. */
function seed() {
  const explainerValues = [
    value(EXPLAINER, SystemIds.NAME_PROPERTY, 'My explainer'),
    value(EXPLAINER, MARKDOC_SOURCE_PROPERTY_ID, '# Page'),
  ];
  const explainerRelations = [relation(EXPLAINER, SystemIds.TYPES_PROPERTY, EXPLAINER_TYPE_ID)];
  const normalValues = [value(NORMAL, SystemIds.NAME_PROPERTY, 'Ordinary edit')];
  // An ordinary entity pointing at the Explainer: the target never exists on the graph.
  const normalRelations = [relation(NORMAL, RELATED_TO, EXPLAINER)];
  const keptRelations = [relation(NORMAL, SystemIds.TYPES_PROPERTY, '33333333333333333333333333333333')];
  reactiveValues.set([...explainerValues, ...normalValues]);
  reactiveRelations.set([...explainerRelations, ...normalRelations, ...keptRelations]);
  return {
    explainerIds: [...explainerValues, ...explainerRelations, ...normalRelations].map(row => row.id),
    normalValueIds: normalValues.map(v => v.id),
    keptRelationIds: keptRelations.map(r => r.id),
    all: { values: reactiveValues.get(), relations: reactiveRelations.get() },
  };
}

beforeEach(() => {
  flag.on = false;
  mocks.setAsPublished.mockReset();
  mocks.setAsPublished.mockImplementation((valueIds: string[], relationIds: string[]) =>
    store.setAsPublished(valueIds, relationIds)
  );
  mocks.published.length = 0;
  reactiveValues.set([]);
  reactiveRelations.set([]);
});
afterEach(cleanup);

describe('publishing a space that holds an Explainer, explainerPages flag off', () => {
  it('marks only ordinary rows published, so the Explainer stays in the local store', async () => {
    const { explainerIds, normalValueIds, keptRelationIds, all } = seed();
    const { result } = renderHook(usePublish);

    void result.current.makeProposal({ ...all, spaceId: SPACE, name: 'Edit' });
    await waitFor(() => expect(mocks.setAsPublished).toHaveBeenCalledTimes(1));

    const [valueIds, relationIds] = mocks.setAsPublished.mock.calls[0];
    expect(valueIds).toEqual(normalValueIds);
    expect(relationIds).toEqual(keptRelationIds);
    // What persistence bulk-deletes from IndexedDB on CHANGES_PUBLISHED.
    const deletedFromPersistence = mocks.published.flatMap(e => [...e.valueIds, ...e.relationIds]);
    for (const id of explainerIds) expect(deletedFromPersistence).not.toContain(id);

    const rows = [...reactiveValues.get(), ...reactiveRelations.get()];
    for (const id of explainerIds) {
      expect(rows.find(row => row.id === id)).toMatchObject({ isLocal: true, hasBeenPublished: false });
    }
  });

  it('does the same through the bulk path', async () => {
    const { explainerIds, all } = seed();
    const { result } = renderHook(useBulkPublish);

    void result.current.makeBulkProposal({ ...all, spaceId: SPACE, name: 'Edit' });
    await waitFor(() => expect(mocks.setAsPublished).toHaveBeenCalledTimes(1));

    const ids = mocks.setAsPublished.mock.calls[0].flat();
    for (const id of explainerIds) expect(ids).not.toContain(id);
  });

  it('publishes nothing when the Explainer is the only change', async () => {
    seed();
    const explainerOnly = {
      values: reactiveValues.get().filter(v => v.entity.id === EXPLAINER),
      relations: reactiveRelations.get().filter(r => r.fromEntity.id === EXPLAINER),
    };
    const onError = vi.fn();
    const { result } = renderHook(usePublish);

    await result.current.makeProposal({ ...explainerOnly, spaceId: SPACE, name: 'Edit', onError });

    expect(onError).toHaveBeenCalled();
    expect(mocks.setAsPublished).not.toHaveBeenCalled();
  });
});

describe('publishing a space that holds an Explainer, explainerPages flag on', () => {
  it('publishes the type relation, name and content with the ordinary edit', async () => {
    flag.on = true;
    const { all } = seed();
    const { result } = renderHook(usePublish);

    void result.current.makeProposal({ ...all, spaceId: SPACE, name: 'Edit' });
    await waitFor(() => expect(mocks.setAsPublished).toHaveBeenCalledTimes(1));

    const [valueIds, relationIds] = mocks.setAsPublished.mock.calls[0];
    const explainer = (id: string) => id === EXPLAINER;
    expect(valueIds).toEqual(all.values.map(v => v.id));
    expect(relationIds).toEqual(all.relations.map(r => r.id));
    expect(all.values.filter(v => explainer(v.entity.id)).map(v => v.property.id)).toEqual([
      SystemIds.NAME_PROPERTY,
      MARKDOC_SOURCE_PROPERTY_ID,
    ]);
    expect(all.relations.some(r => explainer(r.fromEntity.id) && r.toEntity.id === EXPLAINER_TYPE_ID)).toBe(true);
  });

  it('still keeps a v1 draft on the old reserved ids local', async () => {
    flag.on = true;
    const LEGACY = '55555555555555555555555555555555';
    const legacyValues = [
      value(LEGACY, SystemIds.NAME_PROPERTY, 'Old draft'),
      value(LEGACY, LEGACY_MARKDOC_SOURCE_PROPERTY_ID, '# old'),
    ];
    const legacyRelations = [relation(LEGACY, SystemIds.TYPES_PROPERTY, LEGACY_EXPLAINER_TYPE_ID)];
    const normal = [value(NORMAL, SystemIds.NAME_PROPERTY, 'Ordinary edit')];
    reactiveValues.set([...legacyValues, ...normal]);
    reactiveRelations.set(legacyRelations);
    const { result } = renderHook(usePublish);

    void result.current.makeProposal({
      values: reactiveValues.get(),
      relations: reactiveRelations.get(),
      spaceId: SPACE,
      name: 'Edit',
    });
    await waitFor(() => expect(mocks.setAsPublished).toHaveBeenCalledTimes(1));

    expect(mocks.setAsPublished.mock.calls[0]).toEqual([normal.map(v => v.id), []]);
  });
});
