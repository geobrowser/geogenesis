import { SystemIds } from '@geoprotocol/geo-sdk';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RENDERABLE_TYPE_PROPERTY } from '../constants';
import { DataType, Entity, Relation, Value } from '../types';
import { GeoStore, reactiveRelations, reactiveValues, syncedEntities } from './store';
import { GeoEventStream } from './stream';

// Mock external dependencies to avoid circular imports
vi.mock('./use-sync-engine.tsx', () => ({}));
vi.mock('./use-store.tsx', () => ({}));

// Mock GeoEventStream
const mockStream = {
  on: vi.fn(),
  emit: vi.fn(),
} as unknown as GeoEventStream;

// Mock console.log for development environment tests
const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

// Test data
const mockEntity1: Entity = {
  id: 'entity-1',
  name: 'Test Entity 1',
  description: 'A test entity',
  spaces: ['space-1'],
  types: [{ id: 'type-1', name: 'Test Type' }],
  relations: [],
  values: [],
};

const mockEntity2: Entity = {
  id: 'entity-2',
  name: 'Test Entity 2',
  description: 'Another test entity',
  spaces: ['space-2'],
  types: [{ id: 'type-2', name: 'Another Type' }],
  relations: [],
  values: [],
};

const mockValue1: Value = {
  id: 'value-1',
  entity: { id: 'entity-1', name: 'Test Entity 1' },
  property: {
    id: 'prop-1',
    name: 'Test Property',
    dataType: 'TEXT',
  },
  value: 'test value',
  spaceId: 'space-1',
  timestamp: '2023-01-01T00:00:00Z',
  isDeleted: false,
  isLocal: false,
  hasBeenPublished: true,
};

const mockValue2: Value = {
  id: 'value-2',
  entity: { id: 'entity-1', name: 'Test Entity 1' },
  property: {
    id: 'prop-2',
    name: 'Another Property',
    dataType: 'INTEGER',
  },
  value: '42',
  spaceId: 'space-1',
  timestamp: '2023-01-02T00:00:00Z',
  isDeleted: true,
  isLocal: true,
  hasBeenPublished: false,
};

const mockRelation1: Relation = {
  id: 'relation-1',
  entityId: 'entity-1',
  type: { id: 'relation-type-1', name: 'Test Relation Type' },
  fromEntity: { id: 'entity-1', name: 'Test Entity 1' },
  toEntity: { id: 'entity-2', name: 'Test Entity 2', value: 'entity-2' },
  renderableType: 'RELATION',
  position: '1',
  verified: true,
  spaceId: 'space-1',
  timestamp: '2023-01-01T00:00:00Z',
  isDeleted: false,
  isLocal: false,
  hasBeenPublished: true,
};

const mockRelation2: Relation = {
  id: 'relation-2',
  entityId: 'entity-1',
  type: { id: 'relation-type-2', name: 'Another Relation Type' },
  fromEntity: { id: 'entity-1', name: 'Test Entity 1' },
  toEntity: { id: 'entity-3', name: 'Test Entity 3', value: 'entity-3' },
  renderableType: 'RELATION',
  position: '2',
  verified: false,
  spaceId: 'space-2',
  timestamp: '2023-01-02T00:00:00Z',
  isDeleted: true,
  isLocal: true,
  hasBeenPublished: false,
};

const mockDataType: DataType = 'TEXT';

describe('GeoStore', () => {
  let store: GeoStore;

  beforeEach(() => {
    vi.clearAllMocks();

    // Clear reactive stores
    reactiveValues.set([]);
    reactiveRelations.set([]);
    syncedEntities.clear();

    // Create fresh store instance
    store = new GeoStore(mockStream);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('constructor', () => {
    it('should set up event listener for ENTITIES_SYNCED', () => {
      expect(mockStream.on).toHaveBeenCalledWith(GeoEventStream.ENTITIES_SYNCED, expect.any(Function));
    });
  });

  describe('syncEntities (via ENTITIES_SYNCED event)', () => {
    it('should hydrate store with entities when ENTITIES_SYNCED event is received', () => {
      const entities = [mockEntity1, mockEntity2];

      // Get the callback that was registered for ENTITIES_SYNCED
      const onCall = (mockStream.on as ReturnType<typeof vi.fn>).mock.calls.find(
        call => call[0] === GeoEventStream.ENTITIES_SYNCED
      );
      const syncCallback = onCall?.[1];

      // Trigger the callback to simulate the event
      syncCallback?.({ entities });

      expect(syncedEntities.get('entity-1')).toEqual(mockEntity1);
      expect(syncedEntities.get('entity-2')).toEqual(mockEntity2);
    });

    it('should log sync summary in development environment', async () => {
      vi.stubEnv('NODE_ENV', 'development');
      const entities = [mockEntity1, mockEntity2];

      // Get the callback that was registered for ENTITIES_SYNCED
      const onCall = (mockStream.on as ReturnType<typeof vi.fn>).mock.calls.find(
        call => call[0] === GeoEventStream.ENTITIES_SYNCED
      );
      const syncCallback = onCall?.[1];

      // Trigger the callback to simulate the event
      syncCallback?.({ entities });

      // Hydration is batched via queueMicrotask
      await Promise.resolve();

      expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('Finished syncing'));
    });

    it('should not log in production environment', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      const entities = [mockEntity1];

      // Get the callback that was registered for ENTITIES_SYNCED
      const onCall = (mockStream.on as ReturnType<typeof vi.fn>).mock.calls.find(
        call => call[0] === GeoEventStream.ENTITIES_SYNCED
      );
      const syncCallback = onCall?.[1];

      // Trigger the callback to simulate the event
      syncCallback?.({ entities });

      await Promise.resolve();

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    it('should preserve the pristine remote baseline when merged entity differs', () => {
      // The sync pipeline passes both `entities` (merged, with local overrides
      // baked in) and `remoteEntities` (the raw server response). `syncedEntities`
      // must track the raw remote so net-change diffing in the flowbar can
      // correctly identify when a local edit has been reverted to the remote value.
      const remoteValue: Value = {
        id: 'shared-value-id',
        entity: { id: 'entity-1', name: 'Test Entity 1' },
        property: { id: 'prop-1', name: 'Test Property', dataType: 'TEXT' },
        value: 'remote value',
        spaceId: 'space-1',
        timestamp: '2023-01-01T00:00:00Z',
        isDeleted: false,
        isLocal: false,
        hasBeenPublished: true,
      };

      const localOverrideValue: Value = {
        ...remoteValue,
        value: 'local override',
        isLocal: true,
        hasBeenPublished: false,
      };

      const remoteEntity: Entity = {
        ...mockEntity1,
        values: [remoteValue],
        relations: [],
      };

      // `E.merge` strips the remote value when a local override shares its id,
      // so the merged entity only carries the local override.
      const mergedEntity: Entity = {
        ...mockEntity1,
        values: [localOverrideValue],
        relations: [],
      };

      const onCall = (mockStream.on as ReturnType<typeof vi.fn>).mock.calls.find(
        call => call[0] === GeoEventStream.ENTITIES_SYNCED
      );
      const syncCallback = onCall?.[1];

      syncCallback?.({ entities: [mergedEntity], remoteEntities: [remoteEntity] });

      const baseline = syncedEntities.get('entity-1');
      expect(baseline).toBeDefined();
      expect(baseline!.values).toHaveLength(1);
      expect(baseline!.values[0].value).toBe('remote value');
      expect(baseline!.values[0].isLocal).toBe(false);
    });

    it('should strip local values and relations from the baseline', () => {
      // Defensive filter: even if a remote entity somehow carries an isLocal
      // flag, the baseline must represent the pristine server state.
      const remoteEntity: Entity = {
        ...mockEntity1,
        values: [
          { ...mockValue1, id: 'remote-only', isLocal: false },
          { ...mockValue1, id: 'leaked-local', isLocal: true },
        ],
        relations: [
          { ...mockRelation1, id: 'remote-relation', isLocal: false },
          { ...mockRelation1, id: 'leaked-local-relation', isLocal: true },
        ],
      };

      const onCall = (mockStream.on as ReturnType<typeof vi.fn>).mock.calls.find(
        call => call[0] === GeoEventStream.ENTITIES_SYNCED
      );
      const syncCallback = onCall?.[1];

      syncCallback?.({ entities: [remoteEntity], remoteEntities: [remoteEntity] });

      const baseline = syncedEntities.get('entity-1');
      expect(baseline!.values.map(v => v.id)).toEqual(['remote-only']);
      expect(baseline!.relations.map(r => r.id)).toEqual(['remote-relation']);
    });
  });

  describe('clear', () => {
    it('should clear all data and emit hydrate event', () => {
      // Set up some initial data
      syncedEntities.set('entity-1', mockEntity1);
      store.setDataType('prop-1', mockDataType);

      store.clear();

      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.HYDRATE,
        entities: ['entity-1'],
      });
    });
  });

  describe('hydrateWith', () => {
    it('should update synced entities, values, and relations', () => {
      const entitiesWithData = [
        {
          ...mockEntity1,
          values: [mockValue1],
          relations: [mockRelation1],
        },
      ];

      store.hydrateWith(entitiesWithData);

      expect(syncedEntities.get('entity-1')).toEqual(entitiesWithData[0]);
      expect(reactiveValues.get()).toContain(mockValue1);
      expect(reactiveRelations.get()).toContain(mockRelation1);
    });

    it('should dedupe column-property relations, preferring local over remote', () => {
      const remoteShownColumn: Relation = {
        ...mockRelation1,
        id: 'remote-shown-column',
        type: { id: SystemIds.SHOWN_COLUMNS, name: 'Shown Columns' },
        toEntity: { id: 'property-1', name: 'Property 1', value: 'property-1' },
        timestamp: '2023-01-01T00:00:00Z',
        isLocal: false,
        hasBeenPublished: true,
      };
      const localShownColumn: Relation = {
        ...remoteShownColumn,
        id: 'local-shown-column',
        timestamp: '2023-01-02T00:00:00Z',
        isLocal: true,
        hasBeenPublished: false,
      };

      reactiveRelations.set([remoteShownColumn]);

      store.hydrateWith([
        {
          ...mockEntity1,
          relations: [localShownColumn],
        },
      ]);

      const relations = reactiveRelations.get();
      expect(relations).toHaveLength(1);
      expect(relations[0].id).toBe('local-shown-column');
    });

    it('should dedupe view-property relations by from-entity, preferring local', () => {
      const remoteView: Relation = {
        ...mockRelation1,
        id: 'remote-view',
        type: { id: SystemIds.VIEW_PROPERTY, name: 'View' },
        toEntity: { id: SystemIds.TABLE_VIEW, name: 'Table', value: SystemIds.TABLE_VIEW },
        timestamp: '2023-01-01T00:00:00Z',
        isLocal: false,
        hasBeenPublished: true,
      };
      const localView: Relation = {
        ...remoteView,
        id: 'local-view',
        toEntity: { id: SystemIds.GALLERY_VIEW, name: 'Gallery', value: SystemIds.GALLERY_VIEW },
        timestamp: '2023-01-02T00:00:00Z',
        isLocal: true,
        hasBeenPublished: false,
      };

      reactiveRelations.set([remoteView]);

      store.hydrateWith([
        {
          ...mockEntity1,
          relations: [localView],
        },
      ]);

      const relations = reactiveRelations.get();
      expect(relations).toHaveLength(1);
      expect(relations[0].id).toBe('local-view');
    });

    it('should preserve locally-deleted relations alongside a same-key replacement', () => {
      const publishedBlockRelation: Relation = {
        ...mockRelation1,
        id: 'relation-old',
        type: { id: SystemIds.BLOCKS, name: 'Blocks' },
        toEntity: { id: 'block-1', name: null, value: 'block-1' },
        isLocal: false,
        hasBeenPublished: true,
      };
      // Moving a block deletes its old BLOCKS relation and creates a same-key
      // replacement. The deleted relation carries the pending delete op and must
      // survive hydration, or the publish never deletes the old relation.
      const deletedOld: Relation = {
        ...publishedBlockRelation,
        isDeleted: true,
        isLocal: true,
        hasBeenPublished: false,
      };
      const replacement: Relation = {
        ...publishedBlockRelation,
        id: 'relation-new',
        isLocal: true,
        hasBeenPublished: false,
      };

      reactiveRelations.set([deletedOld, replacement]);

      // A sync delivers the server copy of the old relation.
      store.hydrateWith([
        {
          ...mockEntity1,
          relations: [publishedBlockRelation],
        },
      ]);

      const relations = reactiveRelations.get();
      expect(relations.map(r => r.id).sort()).toEqual(['relation-new', 'relation-old']);
      expect(relations.find(r => r.id === 'relation-old')?.isDeleted).toBe(true);
    });

    it('should keep the duplicate BLOCKS relation whose relation entity carries view config, across re-hydrations in any order', () => {
      // Duplicate published page→block relations (no timestamps, like real
      // remote data). Only one junction entity holds the block's view config.
      const configured: Relation = {
        ...mockRelation1,
        id: 'blocks-configured',
        entityId: 'junction-configured',
        type: { id: SystemIds.BLOCKS, name: 'Blocks' },
        toEntity: { id: 'block-1', name: null, value: 'block-1' },
        timestamp: undefined,
      };
      const bare: Relation = {
        ...configured,
        id: 'blocks-bare',
        entityId: 'junction-bare',
      };
      const viewConfig: Relation = {
        ...mockRelation1,
        id: 'view-config',
        entityId: 'view-config-entity',
        type: { id: SystemIds.VIEW_PROPERTY, name: 'View' },
        fromEntity: { id: 'junction-configured', name: null },
        toEntity: { id: SystemIds.LIST_VIEW, name: 'List', value: SystemIds.LIST_VIEW },
        timestamp: undefined,
      };

      store.hydrateWith([{ ...mockEntity1, relations: [configured, bare, viewConfig] }]);

      const survivingBlocks = () => reactiveRelations.get().filter(r => r.type.id === SystemIds.BLOCKS && !r.isDeleted);

      expect(survivingBlocks()).toHaveLength(1);
      expect(survivingBlocks()[0].entityId).toBe('junction-configured');

      // A later sync delivers the duplicates in the opposite order — the
      // survivor must not flip, or the view config is orphaned.
      store.hydrateWith([{ ...mockEntity1, relations: [bare, configured] }]);

      expect(survivingBlocks()).toHaveLength(1);
      expect(survivingBlocks()[0].entityId).toBe('junction-configured');
    });

    it('should collapse timestamp-less duplicates to the same survivor regardless of hydration order', () => {
      const relationA: Relation = {
        ...mockRelation1,
        id: 'dup-a',
        entityId: 'junction-a',
        type: { id: SystemIds.BLOCKS, name: 'Blocks' },
        toEntity: { id: 'block-1', name: null, value: 'block-1' },
        timestamp: undefined,
      };
      const relationB: Relation = { ...relationA, id: 'dup-b', entityId: 'junction-b' };

      store.hydrateWith([{ ...mockEntity1, relations: [relationA, relationB] }]);
      const firstSurvivor = reactiveRelations.get().find(r => r.type.id === SystemIds.BLOCKS);

      reactiveRelations.set([]);
      store.hydrateWith([{ ...mockEntity1, relations: [relationB, relationA] }]);
      const secondSurvivor = reactiveRelations.get().find(r => r.type.id === SystemIds.BLOCKS);

      expect(firstSurvivor?.id).toBe(secondSurvivor?.id);
    });

    it('should replace existing values and relations with same ID', () => {
      // Set initial data
      reactiveValues.set([mockValue1]);
      reactiveRelations.set([mockRelation1]);

      const updatedValue = { ...mockValue1, value: 'updated value' };
      const updatedRelation = { ...mockRelation1, verified: false };

      const entitiesWithUpdatedData = [
        {
          ...mockEntity1,
          values: [updatedValue],
          relations: [updatedRelation],
        },
      ];

      store.hydrateWith(entitiesWithUpdatedData);

      const values = reactiveValues.get();
      const relations = reactiveRelations.get();

      expect(values).toHaveLength(1);
      expect(values[0].value).toBe('updated value');
      expect(relations).toHaveLength(1);
      expect(relations[0].verified).toBe(false);
    });
  });

  describe('seedFromServer', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('in the browser, fills only entities the store does not already hold', () => {
      store.hydrateWith([{ ...mockEntity1, values: [{ ...mockValue1, value: 'fresher' }] }]);

      store.seedFromServer([
        { ...mockEntity1, values: [{ ...mockValue1, value: 'stale server copy' }] },
        { ...mockEntity2, values: [mockValue2] },
      ]);

      const values = reactiveValues.get();
      expect(values.find(v => v.id === 'value-1')?.value).toBe('fresher');
      expect(syncedEntities.has('entity-2')).toBe(true);
      expect(values).toContain(mockValue2);
    });

    it('on the server, overwrites with the newer server data', () => {
      vi.stubGlobal('window', undefined);
      store.hydrateWith([{ ...mockEntity1, values: [mockValue1] }]);

      store.seedFromServer([{ ...mockEntity1, values: [{ ...mockValue1, value: 'newer' }] }]);

      expect(reactiveValues.get().find(v => v.id === 'value-1')?.value).toBe('newer');
    });
  });

  describe('getEntity', () => {
    beforeEach(() => {
      syncedEntities.set('entity-1', mockEntity1);
      reactiveValues.set([mockValue1, mockValue2]);
      reactiveRelations.set([mockRelation1, mockRelation2]);
    });

    it('should return entity with resolved values and relations', () => {
      const entity = store.getEntity('entity-1');

      expect(entity).toBeDefined();
      expect(entity!.id).toBe('entity-1');
      expect(entity!.values).toHaveLength(1); // Only non-deleted values by default
      expect(entity!.relations).toHaveLength(1); // Deleted relations are filtered out by default
    });

    it('should filter out deleted values and relations by default', () => {
      const entity = store.getEntity('entity-1');

      const nonDeletedValues = entity!.values.filter(v => !v.isDeleted);
      const nonDeletedRelations = entity!.relations.filter(r => !r.isDeleted);

      expect(nonDeletedValues).toHaveLength(1);
      expect(nonDeletedRelations).toHaveLength(1);
    });

    it('should include deleted items when includeDeleted is true', () => {
      const entity = store.getEntity('entity-1', { includeDeleted: true });

      expect(entity!.values).toHaveLength(2);
      expect(entity!.relations).toHaveLength(2);
    });

    it('should filter by spaceId when provided', () => {
      const entity = store.getEntity('entity-1', { spaceId: 'space-1' });

      expect(entity!.values).toHaveLength(1);
      expect(entity!.values[0].spaceId).toBe('space-1');
    });

    it('should return undefined for non-existent entity', () => {
      const entity = store.getEntity('non-existent');

      expect(entity).toBeUndefined();
    });

    /**
     * GEO-2778. `spaceId` filtered the values array but not the name and description derived from
     * it, so a view pinned to a space still showed the top-ranked space's wording.
     *
     * ROOT outranks Crypto in `SPACE_RANK`, so an unscoped read resolves to ROOT — which makes it
     * the wrong answer whenever the reader named Crypto, and the right one when Crypto is silent.
     */
    describe('name and description come from the space the reader asked for (GEO-2778)', () => {
      const ROOT = 'a19c345ab9866679b001d7d2138d88a1';
      const CRYPTO = 'c9f267dcb0d270718c2a3c45a64afd32';

      function textValue(id: string, propertyId: string, spaceId: string, value: string): Value {
        return {
          id,
          entity: { id: 'entity-1', name: null },
          property: { id: propertyId, name: null, dataType: 'TEXT' as DataType },
          value,
          spaceId,
          isDeleted: false,
        } as unknown as Value;
      }

      beforeEach(() => {
        syncedEntities.set('entity-1', { ...mockEntity1, name: null, description: null });
        reactiveRelations.set([]);
      });

      it('prefers the reader space over the higher-ranked one', () => {
        reactiveValues.set([
          textValue('n-root', SystemIds.NAME_PROPERTY, ROOT, 'Root wording'),
          textValue('n-crypto', SystemIds.NAME_PROPERTY, CRYPTO, 'Crypto wording'),
          textValue('d-root', SystemIds.DESCRIPTION_PROPERTY, ROOT, 'Root description'),
          textValue('d-crypto', SystemIds.DESCRIPTION_PROPERTY, CRYPTO, 'Crypto description'),
        ]);

        const entity = store.getEntity('entity-1', { spaceId: CRYPTO });

        expect(entity!.name).toBe('Crypto wording');
        expect(entity!.description).toBe('Crypto description');
      });

      it('still resolves across spaces when no space is named', () => {
        reactiveValues.set([
          textValue('n-crypto', SystemIds.NAME_PROPERTY, CRYPTO, 'Crypto wording'),
          textValue('n-root', SystemIds.NAME_PROPERTY, ROOT, 'Root wording'),
          textValue('d-crypto', SystemIds.DESCRIPTION_PROPERTY, CRYPTO, 'Crypto description'),
          textValue('d-root', SystemIds.DESCRIPTION_PROPERTY, ROOT, 'Root description'),
        ]);

        const entity = store.getEntity('entity-1');

        expect(entity!.name).toBe('Root wording');
        expect(entity!.description).toBe('Root description');
      });

      // Name and description part company here. A name is an identifier, so borrowing the graph's
      // beats rendering untitled. A description is editorial — borrowing another space's prose
      // would put words in this space's mouth, so silence is the honest answer.
      it('borrows a name it lacks but never a description', () => {
        reactiveValues.set([
          textValue('n-root', SystemIds.NAME_PROPERTY, ROOT, 'Root wording'),
          textValue('d-root', SystemIds.DESCRIPTION_PROPERTY, ROOT, 'Root description'),
        ]);

        const entity = store.getEntity('entity-1', { spaceId: CRYPTO });

        expect(entity!.name).toBe('Root wording');
        expect(entity!.description).toBeNull();
      });

      // `E.merge` guards its aggregate fallbacks against tombstones; the direct store path is the
      // other way a reader reaches this, and `getResolvedValues` hides the deletion by default
      // while `syncedEntities` still holds the pre-deletion value.
      it('does not resurrect a name the reader just deleted', () => {
        syncedEntities.set('entity-1', { ...mockEntity1, name: 'Server name', description: 'Server description' });
        reactiveValues.set([
          { ...textValue('n-crypto', SystemIds.NAME_PROPERTY, CRYPTO, 'Crypto wording'), isDeleted: true } as never,
        ]);

        expect(store.getEntity('entity-1', { spaceId: CRYPTO })!.name).toBeNull();
      });

      it('does not resurrect a description the reader just deleted, unscoped', () => {
        syncedEntities.set('entity-1', { ...mockEntity1, name: null, description: 'Server description' });
        reactiveValues.set([
          {
            ...textValue('d-root', SystemIds.DESCRIPTION_PROPERTY, ROOT, 'Root description'),
            isDeleted: true,
          } as never,
        ]);

        expect(store.getEntity('entity-1')!.description).toBeNull();
      });

      // An empty triple must not block the synced fallback on an unscoped read: a non-nullish `''`
      // satisfies the `??` and renders the entity description-less. Same shape as the name leak.
      it('does not let an empty description block the synced fallback when unscoped', () => {
        syncedEntities.set('entity-1', { ...mockEntity1, name: null, description: 'Server description' });
        reactiveValues.set([textValue('d-root', SystemIds.DESCRIPTION_PROPERTY, ROOT, '')]);

        expect(store.getEntity('entity-1')!.description).toBe('Server description');
      });

      // The synced entity carries the server's cross-space description, which must not sneak in
      // behind the scoping.
      it('does not fall through to the synced entity description', () => {
        syncedEntities.set('entity-1', { ...mockEntity1, name: null, description: 'Server description' });
        reactiveValues.set([textValue('d-root', SystemIds.DESCRIPTION_PROPERTY, ROOT, 'Root description')]);

        expect(store.getEntity('entity-1', { spaceId: CRYPTO })!.description).toBeNull();
        // Unscoped reads are unchanged.
        expect(store.getEntity('entity-1')!.description).toBe('Root description');
      });

      // An empty string is how a cleared field reads, and `nameValue` already treats it as absent
      // when choosing between spaces. Scoping must make the same judgement or a space that once
      // cleared its name renders untitled while the graph has a perfectly good one.
      it('treats an empty value in the reader space as nothing written', () => {
        reactiveValues.set([
          textValue('n-root', SystemIds.NAME_PROPERTY, ROOT, 'Root wording'),
          textValue('n-crypto', SystemIds.NAME_PROPERTY, CRYPTO, ''),
          textValue('d-root', SystemIds.DESCRIPTION_PROPERTY, ROOT, 'Root description'),
          textValue('d-crypto', SystemIds.DESCRIPTION_PROPERTY, CRYPTO, ''),
        ]);

        const entity = store.getEntity('entity-1', { spaceId: CRYPTO });

        expect(entity!.name).toBe('Root wording');
        expect(entity!.description).toBeNull();
      });
    });
  });

  describe('getEntities', () => {
    it('should return all entities', () => {
      syncedEntities.set('entity-1', mockEntity1);
      syncedEntities.set('entity-2', mockEntity2);

      const entities = store.getEntities();

      expect(entities).toHaveLength(2);
      expect(entities.map(e => e.id)).toEqual(['entity-1', 'entity-2']);
    });

    it('includes local-only entities that exist only in the value/relation indexes (GEO-2189)', () => {
      // A new entity created in the UI lives only in the value/relation indexes
      // (via setValue/setRelation) and never gets a syncedEntities entry until
      // it is fetched back from remote. getEntities() feeds relation and global
      // search, so these unpublished entities must still be surfaced.
      store.setValue({
        ...mockValue1,
        id: 'local-value',
        entity: { id: 'value-only-entity', name: 'Value Only Entity' },
      });
      store.setRelation({
        ...mockRelation1,
        id: 'local-relation',
        entityId: 'relation-only-entity',
        fromEntity: { id: 'relation-only-entity', name: 'Relation Only Entity' },
      });

      const ids = store.getEntities().map(e => e.id);

      expect(ids).toContain('value-only-entity');
      expect(ids).toContain('relation-only-entity');
    });
  });

  describe('getResolvedValues', () => {
    beforeEach(() => {
      reactiveValues.set([mockValue1, mockValue2]);
    });

    it('should return values for specific entity', () => {
      const values = store.getResolvedValues('entity-1');

      expect(values).toHaveLength(1);
      expect(values[0].isDeleted).toBe(false);
    });

    it('should include deleted values when includeDeleted is true', () => {
      const values = store.getResolvedValues('entity-1', true);

      expect(values).toHaveLength(2);
    });
  });

  describe('getValue', () => {
    beforeEach(() => {
      reactiveValues.set([mockValue1]);
    });

    it('should return specific value by ID', () => {
      const value = store.getValue('value-1', 'entity-1');

      expect(value).toEqual(mockValue1);
    });

    it('should return null for non-existent value', () => {
      const value = store.getValue('non-existent', 'entity-1');

      expect(value).toBeNull();
    });
  });

  describe('getRelation', () => {
    beforeEach(() => {
      reactiveRelations.set([mockRelation1]);
    });

    it('should return specific relation by ID', () => {
      const relation = store.getRelation('relation-1', 'entity-1');

      expect(relation).toEqual(mockRelation1);
    });

    it('should return null for non-existent relation', () => {
      const relation = store.getRelation('non-existent', 'entity-1');

      expect(relation).toBeNull();
    });
  });

  describe('setDataType', () => {
    it('should set data type and emit event', () => {
      store.setDataType('prop-1', mockDataType);

      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.DATA_TYPE_CREATED,
        property: { id: 'prop-1', dataType: mockDataType },
      });
    });
  });

  describe('getProperty', () => {
    beforeEach(() => {
      const propertyEntity = {
        id: 'prop-1',
        name: 'Test Property',
        description: null,
        spaces: [],
        types: [],
        relations: [
          {
            ...mockRelation1,
            id: 'relation-value-type',
            fromEntity: { id: 'prop-1', name: 'Test Property' },
            type: { id: SystemIds.RELATION_VALUE_RELATIONSHIP_TYPE, name: 'Relation Value Type' },
            toEntity: { id: 'value-type-1', name: 'Value Type 1', value: 'value-type-1' },
          },
          {
            ...mockRelation1,
            id: 'relation-renderable',
            fromEntity: { id: 'prop-1', name: 'Test Property' },
            type: { id: RENDERABLE_TYPE_PROPERTY, name: 'Renderable Type' },
            toEntity: { id: SystemIds.URL, name: 'URL', value: SystemIds.URL },
          },
        ],
        values: [],
      };
      syncedEntities.set('prop-1', propertyEntity);
      reactiveRelations.set([
        {
          ...mockRelation1,
          id: 'relation-value-type',
          entityId: 'prop-1',
          fromEntity: { id: 'prop-1', name: 'Test Property' },
          type: { id: SystemIds.RELATION_VALUE_RELATIONSHIP_TYPE, name: 'Relation Value Type' },
          toEntity: { id: 'value-type-1', name: 'Value Type 1', value: 'value-type-1' },
        },
        {
          ...mockRelation1,
          id: 'relation-renderable',
          entityId: 'prop-1',
          fromEntity: { id: 'prop-1', name: 'Test Property' },
          type: { id: RENDERABLE_TYPE_PROPERTY, name: 'Renderable Type' },
          toEntity: { id: SystemIds.URL, name: 'URL', value: SystemIds.URL },
        },
      ]);
      store.setDataType('prop-1', mockDataType);
    });

    it('should return property with data type', () => {
      const property = store.getProperty('prop-1');

      expect(property).toBeDefined();
      expect(property!.id).toBe('prop-1');
      expect(property!.dataType).toBe(mockDataType);
    });

    it('should include relation value types', () => {
      const property = store.getProperty('prop-1');

      expect(property!.relationValueTypes).toHaveLength(1);
      expect(property!.relationValueTypes![0]).toEqual({
        id: 'value-type-1',
        name: 'Value Type 1',
      });
    });

    it('should map renderable type correctly', () => {
      const property = store.getProperty('prop-1');

      expect(property!.renderableType).toBe(SystemIds.URL);
    });

    it('should return null for non-existent property', () => {
      const property = store.getProperty('non-existent');

      expect(property).toBeNull();
    });
  });

  describe('getStableDataType', () => {
    it('should return null for non-existent data type', () => {
      const dataType = store.getStableDataType('prop-1');

      expect(dataType).toBeNull();
    });
  });

  describe('getResolvedRelations', () => {
    beforeEach(() => {
      reactiveRelations.set([mockRelation1, mockRelation2]);
    });

    it('should return relations for specific entity', () => {
      const relations = store.getResolvedRelations('entity-1');

      expect(relations).toHaveLength(1); // Only non-deleted relations
    });

    it('should filter out deleted relations by default', () => {
      const relations = store.getResolvedRelations('entity-1');

      // The implementation now correctly filters out deleted relations
      expect(relations).toHaveLength(1);
    });
  });

  describe('setValue', () => {
    it('should add value with optimistic updates and emit event', () => {
      const newValue = { ...mockValue1, id: 'new-value' };

      store.setValue(newValue);

      const values = reactiveValues.get();
      const addedValue = values.find(v => v.id === 'new-value');

      expect(addedValue).toBeDefined();
      expect(addedValue!.isLocal).toBe(true);
      expect(addedValue!.hasBeenPublished).toBe(false);
      expect(addedValue!.isDeleted).toBe(false);

      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.VALUES_CREATED,
        value: expect.objectContaining({ id: 'new-value' }),
      });
    });

    it('should replace existing value with same ID', () => {
      reactiveValues.set([mockValue1]);

      const updatedValue = { ...mockValue1, value: 'updated' };
      store.setValue(updatedValue);

      const values = reactiveValues.get();
      expect(values).toHaveLength(1);
      expect(values[0].value).toBe('updated');
    });
  });

  describe('setValues', () => {
    it('should add many values with optimistic updates and emit events for each', () => {
      const newValues = [
        { ...mockValue1, id: 'bulk-value-1' },
        { ...mockValue2, id: 'bulk-value-2' },
      ];

      store.setValues(newValues);

      const values = reactiveValues.get();
      expect(values.find(v => v.id === 'bulk-value-1')).toEqual(
        expect.objectContaining({
          id: 'bulk-value-1',
          isLocal: true,
          hasBeenPublished: false,
          isDeleted: false,
        })
      );
      expect(values.find(v => v.id === 'bulk-value-2')).toEqual(
        expect.objectContaining({
          id: 'bulk-value-2',
          isLocal: true,
          hasBeenPublished: false,
          isDeleted: false,
        })
      );

      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.VALUES_CREATED,
        value: expect.objectContaining({ id: 'bulk-value-1' }),
      });
      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.VALUES_CREATED,
        value: expect.objectContaining({ id: 'bulk-value-2' }),
      });
    });

    it('should replace existing values with matching IDs in one pass', () => {
      reactiveValues.set([mockValue1, mockValue2]);

      store.setValues([
        { ...mockValue1, value: 'updated-1' },
        { ...mockValue2, value: 'updated-2' },
      ]);

      const values = reactiveValues.get();
      expect(values).toHaveLength(2);
      expect(values.find(v => v.id === mockValue1.id)?.value).toBe('updated-1');
      expect(values.find(v => v.id === mockValue2.id)?.value).toBe('updated-2');
    });
  });

  describe('deleteValue', () => {
    it('should mark value as deleted and emit event', () => {
      store.deleteValue(mockValue1);

      const values = reactiveValues.get();
      const deletedValue = values.find(v => v.id === 'value-1');

      expect(deletedValue).toBeDefined();
      expect(deletedValue!.isDeleted).toBe(true);
      expect(deletedValue!.isLocal).toBe(true);
      expect(deletedValue!.hasBeenPublished).toBe(false);

      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.VALUES_DELETED,
        value: expect.objectContaining({ isDeleted: true }),
      });
    });
  });

  describe('setRelation', () => {
    it('should add relation with optimistic updates and emit event', () => {
      const newRelation = { ...mockRelation1, id: 'new-relation' };

      store.setRelation(newRelation);

      const relations = reactiveRelations.get();
      const addedRelation = relations.find(r => r.id === 'new-relation');

      expect(addedRelation).toBeDefined();
      expect(addedRelation!.isLocal).toBe(true);
      expect(addedRelation!.hasBeenPublished).toBe(false);
      expect(addedRelation!.isDeleted).toBe(false);

      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.RELATION_CREATED,
        relation: expect.objectContaining({ id: 'new-relation' }),
      });
    });
  });

  describe('setRelations', () => {
    it('should add many relations with optimistic updates and emit events for each', () => {
      const newRelations = [
        { ...mockRelation1, id: 'bulk-relation-1' },
        { ...mockRelation2, id: 'bulk-relation-2', isDeleted: false },
      ];

      store.setRelations(newRelations);

      const relations = reactiveRelations.get();
      expect(relations.find(r => r.id === 'bulk-relation-1')).toEqual(
        expect.objectContaining({
          id: 'bulk-relation-1',
          isLocal: true,
          hasBeenPublished: false,
          isDeleted: false,
        })
      );
      expect(relations.find(r => r.id === 'bulk-relation-2')).toEqual(
        expect.objectContaining({
          id: 'bulk-relation-2',
          isLocal: true,
          hasBeenPublished: false,
          isDeleted: false,
        })
      );

      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.RELATION_CREATED,
        relation: expect.objectContaining({ id: 'bulk-relation-1' }),
      });
      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.RELATION_CREATED,
        relation: expect.objectContaining({ id: 'bulk-relation-2' }),
      });
    });

    it('should replace existing relations when IDs already exist', () => {
      store.setRelations([mockRelation1]);

      const relationsAfterFirst = reactiveRelations.get();
      expect(relationsAfterFirst.filter(r => r.id === 'relation-1')).toHaveLength(1);

      store.setRelations([mockRelation1]);

      const relationsAfterSecond = reactiveRelations.get();
      expect(relationsAfterSecond.filter(r => r.id === 'relation-1')).toHaveLength(1);
    });
  });

  describe('deleteRelation', () => {
    it('should mark relation as deleted and emit event', () => {
      store.deleteRelation(mockRelation1);

      const relations = reactiveRelations.get();
      const deletedRelation = relations.find(r => r.id === 'relation-1');

      expect(deletedRelation).toBeDefined();
      expect(deletedRelation!.isDeleted).toBe(true);
      expect(deletedRelation!.isLocal).toBe(true);
      expect(deletedRelation!.hasBeenPublished).toBe(false);

      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.RELATION_DELETED,
        relation: expect.objectContaining({ isDeleted: true }),
      });
    });
  });

  describe('clearLocalChangesByIds', () => {
    it('should only clear matching local changes and emit hydrate + cleared events', () => {
      const localValue: Value = {
        ...mockValue1,
        id: 'local-value-1',
        isLocal: true,
        hasBeenPublished: false,
      };
      const syncedValue: Value = {
        ...mockValue1,
        id: 'synced-value-1',
        isLocal: false,
        hasBeenPublished: true,
      };
      const localRelation: Relation = {
        ...mockRelation1,
        id: 'local-relation-1',
        isLocal: true,
        hasBeenPublished: false,
      };
      const syncedRelation: Relation = {
        ...mockRelation1,
        id: 'synced-relation-1',
        isLocal: false,
        hasBeenPublished: true,
      };

      reactiveValues.set([localValue, syncedValue]);
      reactiveRelations.set([localRelation, syncedRelation]);

      store.clearLocalChangesByIds({
        spaceId: 'space-1',
        valueIds: ['local-value-1', 'synced-value-1'],
        relationIds: ['local-relation-1', 'synced-relation-1'],
      });

      expect(reactiveValues.get().map(v => v.id)).toEqual(['synced-value-1']);
      expect(reactiveRelations.get().map(r => r.id)).toEqual(['synced-relation-1']);

      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.HYDRATE,
        entities: ['entity-1'],
      });
      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.LOCAL_CHANGES_CLEARED,
        spaceId: 'space-1',
        valueIds: ['local-value-1', 'synced-value-1'],
        relationIds: ['local-relation-1', 'synced-relation-1'],
      });
    });

    it('should immediately restore a locally deleted remote relation from the synced baseline', () => {
      const remoteRelation: Relation = {
        ...mockRelation1,
        type: { id: SystemIds.PROPERTIES, name: 'Properties' },
        isLocal: false,
        hasBeenPublished: true,
        isDeleted: false,
      };
      const localDeletedRelation: Relation = {
        ...remoteRelation,
        isLocal: true,
        hasBeenPublished: false,
        isDeleted: true,
      };

      syncedEntities.set('entity-1', {
        ...mockEntity1,
        relations: [remoteRelation],
      });
      reactiveRelations.set([localDeletedRelation]);

      store.clearLocalChangesByIds({
        spaceId: 'space-1',
        valueIds: [],
        relationIds: [remoteRelation.id],
      });

      expect(reactiveRelations.get()).toEqual([remoteRelation]);
    });
  });

  describe('clearLocalChangesForSpace', () => {
    it('should immediately restore locally deleted remote type properties from the synced baseline', () => {
      const remotePropertyRelation: Relation = {
        ...mockRelation1,
        id: 'type-property-relation',
        type: { id: SystemIds.PROPERTIES, name: 'Properties' },
        toEntity: { id: 'property-1', name: 'Property 1', value: 'property-1' },
        isLocal: false,
        hasBeenPublished: true,
        isDeleted: false,
      };
      const localDeletedPropertyRelation: Relation = {
        ...remotePropertyRelation,
        isLocal: true,
        hasBeenPublished: false,
        isDeleted: true,
      };

      syncedEntities.set('entity-1', {
        ...mockEntity1,
        relations: [remotePropertyRelation],
      });
      reactiveRelations.set([localDeletedPropertyRelation]);

      store.clearLocalChangesForSpace('space-1');

      expect(reactiveRelations.get()).toEqual([remotePropertyRelation]);
      expect(mockStream.emit).toHaveBeenCalledWith({
        type: GeoEventStream.HYDRATE,
        entities: ['entity-1'],
      });
    });
  });

  describe('findReferencingEntities', () => {
    beforeEach(() => {
      reactiveRelations.set([
        mockRelation1, // fromEntity: entity-1, toEntity: entity-2
        {
          ...mockRelation1,
          id: 'relation-3',
          fromEntity: { id: 'entity-3', name: 'Entity 3' },
          toEntity: { id: 'entity-2', name: 'Entity 2', value: 'entity-2' },
        },
      ]);
    });

    it('should find entities that reference the given entity', () => {
      const referencingEntities = store.findReferencingEntities('entity-2');

      expect(referencingEntities).toEqual(['entity-1', 'entity-3']);
    });

    it('should return empty array for entity with no references', () => {
      const referencingEntities = store.findReferencingEntities('entity-1');

      expect(referencingEntities).toEqual([]);
    });
  });

  describe('setAsPublished', () => {
    it('should mark specified values and relations as published', () => {
      // Set up test data with explicit unpublished state
      const testValue1: Value = {
        id: 'test-value-1',
        entity: { id: 'entity-1', name: 'Test Entity 1' },
        property: { id: 'prop-1', name: 'Test Property', dataType: 'TEXT' },
        value: 'test value',
        spaceId: 'space-1',
        timestamp: '2023-01-01T00:00:00Z',
        isDeleted: false,
        isLocal: true,
        hasBeenPublished: false,
      };

      const testValue2: Value = {
        id: 'test-value-2',
        entity: { id: 'entity-2', name: 'Test Entity 2' },
        property: { id: 'prop-2', name: 'Another Property', dataType: 'INTEGER' },
        value: '42',
        spaceId: 'space-1',
        timestamp: '2023-01-02T00:00:00Z',
        isDeleted: false,
        isLocal: true,
        hasBeenPublished: false,
      };

      const testRelation1: Relation = {
        id: 'test-relation-1',
        entityId: 'entity-1',
        type: { id: 'relation-type-1', name: 'Test Relation Type' },
        fromEntity: { id: 'entity-1', name: 'Test Entity 1' },
        toEntity: { id: 'entity-2', name: 'Test Entity 2', value: 'entity-2' },
        renderableType: 'RELATION',
        position: '1',
        verified: true,
        spaceId: 'space-1',
        timestamp: '2023-01-01T00:00:00Z',
        isDeleted: false,
        isLocal: true,
        hasBeenPublished: false,
      };

      const testRelation2: Relation = {
        id: 'test-relation-2',
        entityId: 'entity-2',
        type: { id: 'relation-type-2', name: 'Another Relation Type' },
        fromEntity: { id: 'entity-2', name: 'Test Entity 2' },
        toEntity: { id: 'entity-3', name: 'Test Entity 3', value: 'entity-3' },
        renderableType: 'RELATION',
        position: '2',
        verified: false,
        spaceId: 'space-2',
        timestamp: '2023-01-02T00:00:00Z',
        isDeleted: false,
        isLocal: true,
        hasBeenPublished: false,
      };

      // Set up reactive stores with test data
      reactiveValues.set([testValue1, testValue2]);
      reactiveRelations.set([testRelation1, testRelation2]);

      store.setAsPublished(['test-value-1'], ['test-relation-1']);

      // Get updated values and relations
      const values = reactiveValues.get();
      const relations = reactiveRelations.get();

      const publishedValue = values.find(v => v.id === 'test-value-1');
      const unpublishedValue = values.find(v => v.id === 'test-value-2');
      const publishedRelation = relations.find(r => r.id === 'test-relation-1');
      const unpublishedRelation = relations.find(r => r.id === 'test-relation-2');

      // Verify the results
      expect(publishedValue).toBeDefined();
      expect(unpublishedValue).toBeDefined();
      expect(publishedRelation).toBeDefined();
      expect(unpublishedRelation).toBeDefined();

      expect(publishedValue!.hasBeenPublished).toBe(true);
      expect(unpublishedValue!.hasBeenPublished).toBe(false);
      expect(publishedRelation!.hasBeenPublished).toBe(true);
      expect(unpublishedRelation!.hasBeenPublished).toBe(false);
    });
  });

  describe('static methods', () => {
    describe('queryKey', () => {
      it('should return query key for entity', () => {
        const key = GeoStore.queryKey('entity-1');
        expect(key).toEqual(['store', 'entity', 'entity-1']);
      });

      it('should return query key without ID', () => {
        const key = GeoStore.queryKey();
        expect(key).toEqual(['store', 'entity', undefined]);
      });
    });

    describe('queryKeys', () => {
      it('should return query keys for entities query', () => {
        const where = { id: { equals: 'entity-1' } };
        const keys = GeoStore.queryKeys(where, 10);

        // Uses stableStringify for deterministic key order
        expect(keys).toEqual(['store', 'entities', '{"id":{"equals":"entity-1"}}', 10, null, 0]);
      });

      it('should produce consistent keys regardless of object key order', () => {
        const where1 = { name: { equals: 'test' }, id: { equals: 'entity-1' } };
        const where2 = { id: { equals: 'entity-1' }, name: { equals: 'test' } };

        const keys1 = GeoStore.queryKeys(where1, 10);
        const keys2 = GeoStore.queryKeys(where2, 10);

        expect(keys1).toEqual(keys2);
      });

      it('threads cursor and offset through the key tail', () => {
        const where = { id: { equals: 'entity-1' } };
        const keys = GeoStore.queryKeys(where, 10, 'after-cursor', 5);

        expect(keys).toEqual(['store', 'entities', '{"id":{"equals":"entity-1"}}', 10, 'after-cursor', 5]);
      });

      it('distinguishes jumped-to pages from sequentially walked ones', () => {
        const where = { id: { equals: 'entity-1' } };
        const sequential = GeoStore.queryKeys(where, 10, 'cursor-page-3', 0);
        const jumped = GeoStore.queryKeys(where, 10, 'cursor-page-3', 4);

        expect(sequential).not.toEqual(jumped);
      });
    });
  });
});

describe('relation target names per space', () => {
  const PODCASTS = 'b5a31f8182b042437ede0f84ee02f104';
  const ROOT = 'a19c345ab9866679b001d7d2138d88a1';

  function targetName(id: string, spaceId: string, value: string, isDeleted = false): Value {
    return {
      id,
      entity: { id: 'entity-2', name: null },
      property: { id: SystemIds.NAME_PROPERTY, name: null, dataType: 'TEXT' as DataType },
      value,
      spaceId,
      isDeleted,
    } as unknown as Value;
  }

  function chipNames(store: GeoStore) {
    return store.getEntity('entity-1')!.relations[0]!.toEntity.names;
  }

  beforeEach(() => {
    reactiveValues.set([]);
    syncedEntities.clear();
    reactiveRelations.set([
      {
        ...mockRelation1,
        toEntity: {
          ...mockRelation1.toEntity,
          names: [
            { spaceId: ROOT, text: 'AI for cyber defense' },
            { spaceId: PODCASTS, text: 'AI cybersecurity' },
          ],
        },
      },
    ]);
  });

  it('keeps the fetched names when the store holds none for the target', () => {
    expect(chipNames(new GeoStore(mockStream))).toEqual([
      { spaceId: ROOT, text: 'AI for cyber defense' },
      { spaceId: PODCASTS, text: 'AI cybersecurity' },
    ]);
  });

  it('follows a live rename of the target in one space', () => {
    reactiveValues.set([targetName('n-podcasts', PODCASTS, 'Cyber defense with AI')]);

    expect(chipNames(new GeoStore(mockStream))).toEqual([
      { spaceId: ROOT, text: 'AI for cyber defense' },
      { spaceId: PODCASTS, text: 'Cyber defense with AI' },
    ]);
  });

  it("drops a space's name once it is deleted, keeping a live value over a tombstone", () => {
    reactiveValues.set([targetName('n-podcasts', PODCASTS, 'AI cybersecurity', true)]);
    expect(chipNames(new GeoStore(mockStream))).toEqual([{ spaceId: ROOT, text: 'AI for cyber defense' }]);

    reactiveValues.set([
      targetName('n-podcasts-new', PODCASTS, 'Cyber defense with AI'),
      targetName('n-podcasts', PODCASTS, 'AI cybersecurity', true),
    ]);
    expect(chipNames(new GeoStore(mockStream))).toEqual([
      { spaceId: ROOT, text: 'AI for cyber defense' },
      { spaceId: PODCASTS, text: 'Cyber defense with AI' },
    ]);
  });
});
