import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import { createAtom } from '@xstate/store';

import { Array as A } from 'effect';
import { produce } from 'immer';

import { BLOCK_CONFIG_RELATION_TYPE_IDS } from '~/core/blocks/data/shown-column-relations';

import { columnPropertyIdFromRelation } from '../blocks/data/shown-column-relations';
import {
  FORMAT_PROPERTY,
  RELATION_ENTITY_RELATIONSHIP_TYPE,
  RENDERABLE_TYPE_PROPERTY,
  UNIT_PROPERTY,
} from '../constants';
import { readTypes } from '../database/read-types';
import { createValueId } from '../id/create-id';
import { getStrictRenderableType } from '../io/dto/properties';
import { DataType, Entity, Property, Relation, Value } from '../types';
import { Entities } from '../utils/entity';
import { getSpaceRank, scopeBySpacePrecedence } from '../utils/space/space-ranking';
import { WhereCondition } from './experimental_query-layer';
import { GeoEventStream } from './stream';

type ReadOptions = { includeDeleted?: boolean; spaceId?: string };

export function relationKey(r: Relation): string {
  if (r.type.id === SystemIds.PROPERTIES || r.type.id === SystemIds.SHOWN_COLUMNS) {
    return `${r.fromEntity.id}:column:${columnPropertyIdFromRelation(r)}:${r.spaceId ?? ''}`;
  }
  if (r.type.id === SystemIds.VIEW_PROPERTY) {
    return `${r.fromEntity.id}:view:${r.spaceId ?? ''}`;
  }
  return `${r.fromEntity.id}:${r.type.id}:${r.toEntity.id}:${r.spaceId ?? ''}`;
}

function preferRelation(
  existing: Relation,
  candidate: Relation,
  configRelationCount?: (relationEntityId: string) => number
): Relation {
  if (candidate.isLocal && !existing.isLocal) return candidate;
  if (!candidate.isLocal && existing.isLocal) return existing;

  const existingTs = existing.timestamp ?? '';
  const candidateTs = candidate.timestamp ?? '';
  if (candidateTs !== existingTs) {
    return candidateTs > existingTs ? candidate : existing;
  }

  // Remote relations carry no timestamp, so duplicate published relations
  // always tie. Each duplicate has its own relation entity (`entityId`) — for
  // BLOCKS relations that entity holds the block's view/shown-columns config,
  // so prefer the duplicate other config data hangs off of.
  if (configRelationCount) {
    // Compare by COUNT, not by has-any: an entity carrying only a Dropdowns
    // relation must not outrank one holding the block's saved view/columns
    // just because the id tie-break happens to favor it.
    const existingCount = configRelationCount(existing.entityId);
    const candidateCount = configRelationCount(candidate.entityId);
    if (existingCount !== candidateCount) {
      return existingCount > candidateCount ? existing : candidate;
    }
  }

  // Deterministic tie-break. Hydration and mergeWith reads append incoming
  // relations in fetch order, so "later in the array wins" flips the survivor
  // (and its relation entity) across syncs, orphaning data hung off of it.
  return candidate.id < existing.id ? candidate : existing;
}

export function dedupeRelationsByKey(relations: Relation[]): Relation[] {
  const byKey = new Map<string, Relation>();
  const deleted: Relation[] = [];

  // Lazily index which entities have data-block config relations hanging off
  // them, so same-key collisions can keep the duplicate whose relation entity
  // carries the block's saved view/columns. Built at most once per dedupe.
  let configCounts: Map<string, number> | null = null;
  const configRelationCount = (relationEntityId: string): number => {
    if (configCounts === null) {
      configCounts = new Map();
      for (const r of relations) {
        if (r.isDeleted || !BLOCK_CONFIG_RELATION_TYPE_IDS.includes(r.type.id)) continue;
        configCounts.set(r.fromEntity.id, (configCounts.get(r.fromEntity.id) ?? 0) + 1);
      }
    }
    return configCounts.get(relationEntityId) ?? 0;
  };

  for (const relation of relations) {
    // Locally-deleted relations never render and carry pending delete ops;
    // collapsing one into a same-key replacement (e.g. a moved block's
    // recreated BLOCKS relation) would drop the delete op from the publish.
    if (relation.isDeleted) {
      deleted.push(relation);
      continue;
    }
    const key = relationKey(relation);
    const existing = byKey.get(key);
    byKey.set(key, existing ? preferRelation(existing, relation, configRelationCount) : relation);
  }
  return [...byKey.values(), ...deleted];
}

/**
 * Stable JSON stringify that produces consistent output regardless of object key order.
 * This ensures query keys are deterministic for TanStack Query cache hits.
 *
 * Particularly important for WhereCondition objects where key order may vary
 * depending on how the object was constructed.
 */
export function stableStringify(value: unknown): string {
  if (value === null || value === undefined) {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return '[' + value.map(stableStringify).join(',') + ']';
  }

  if (typeof value === 'object') {
    const sortedKeys = Object.keys(value as object).sort();
    const pairs = sortedKeys.map(key => {
      const v = (value as Record<string, unknown>)[key];
      return JSON.stringify(key) + ':' + stableStringify(v);
    });
    return '{' + pairs.join(',') + '}';
  }

  return JSON.stringify(value);
}

export const reactiveValues = createAtom<Value[]>([]);
export const reactiveRelations = createAtom<Relation[]>([]);
// Missing key: unknown. Null: a requested ID was confirmed absent remotely.
export const syncedEntities = new Map<string, Entity | null>();
export const syncedEntitiesVersion = createAtom(0);

function writeSyncedBaselines(entities: Entity[], absentIds: string[] = []) {
  if (entities.length === 0 && absentIds.length === 0) return;
  for (const entity of entities) {
    syncedEntities.set(entity.id, {
      ...entity,
      values: entity.values.filter(value => !value.isLocal),
      relations: entity.relations.filter(relation => !relation.isLocal),
    });
  }
  for (const id of absentIds) {
    // Confirmation may have awaited a request while a newer hydration supplied the entity.
    if (!syncedEntities.has(id)) syncedEntities.set(id, null);
  }
  // Empty baselines carry information even when there are no operations to hydrate.
  syncedEntitiesVersion.set(version => version + 1);
}

/** See `GeoStore.seedFromServer`. */
const SERVER_SEED_LIMIT = 2000;

// Lazy indexes for O(1) entity lookups instead of O(N) array scans.
// Rebuilt automatically when the underlying array reference changes.
let _valueIndex: Map<string, Value[]> = new Map();
let _valueIndexSource: Value[] | null = null;

function getValueIndex(): Map<string, Value[]> {
  const current = reactiveValues.get();
  if (current !== _valueIndexSource) {
    _valueIndex = new Map();
    for (const v of current) {
      const key = v.entity.id;
      const arr = _valueIndex.get(key);
      if (arr) arr.push(v);
      else _valueIndex.set(key, [v]);
    }
    _valueIndexSource = current;
  }
  return _valueIndex;
}

let _relationIndex: Map<string, Relation[]> = new Map();
let _relationIndexSource: Relation[] | null = null;

function getRelationIndex(): Map<string, Relation[]> {
  const current = reactiveRelations.get();
  if (current !== _relationIndexSource) {
    _relationIndex = new Map();
    for (const r of current) {
      const key = r.fromEntity.id;
      const arr = _relationIndex.get(key);
      if (arr) arr.push(r);
      else _relationIndex.set(key, [r]);
    }
    _relationIndexSource = current;
  }
  return _relationIndex;
}

export function resolveRelationNames(r: Relation): Relation {
  const resolvedFromName = resolveEntityName(r.fromEntity.id) ?? r.fromEntity.name;
  const resolvedToName = resolveEntityName(r.toEntity.id) ?? r.toEntity.name;
  const resolvedTypeName = resolveEntityName(r.type.id) ?? r.type.name;
  const resolvedToNames = resolveEntityNamesBySpace(r.toEntity.id, r.toEntity.names);

  if (
    resolvedFromName === r.fromEntity.name &&
    resolvedToName === r.toEntity.name &&
    resolvedTypeName === r.type.name &&
    resolvedToNames === r.toEntity.names
  ) {
    return r;
  }

  return {
    ...r,
    type: { ...r.type, name: resolvedTypeName },
    fromEntity: { ...r.fromEntity, name: resolvedFromName },
    toEntity: { ...r.toEntity, name: resolvedToName, names: resolvedToNames },
  };
}

function resolveEntityNamesBySpace(
  entityId: string,
  snapshot: Relation['toEntity']['names']
): Relation['toEntity']['names'] {
  const live = (getValueIndex().get(entityId) ?? []).filter(v => v.property.id === SystemIds.NAME_PROPERTY);
  if (live.length === 0) return snapshot;

  const bySpace = new Map((snapshot ?? []).map(n => [n.spaceId, n.text]));
  for (const v of live) if (v.isDeleted || !v.value?.trim()) bySpace.delete(v.spaceId);
  for (const v of live) if (!v.isDeleted && v.value?.trim()) bySpace.set(v.spaceId, v.value.trim());

  const names = Array.from(bySpace, ([spaceId, text]) => ({ spaceId, text }));
  const unchanged =
    snapshot?.length === names.length &&
    names.every((n, i) => n.spaceId === snapshot[i]?.spaceId && n.text === snapshot[i]?.text);
  return unchanged ? snapshot : names;
}

function resolveEntityName(entityId: string): string | null {
  const entityValues = getValueIndex().get(entityId) ?? [];
  const nameValues = entityValues.filter(v => v.property.id === SystemIds.NAME_PROPERTY && !v.isDeleted);

  if (nameValues.length === 0) {
    const synced = syncedEntities.get(entityId);
    return synced?.name ?? null;
  }

  if (nameValues.length === 1) return nameValues[0].value ?? null;

  // Skip empty names, then pick from the highest-ranked space
  const nonEmpty = nameValues.filter(v => v.value);
  const candidates = nonEmpty.length > 0 ? nonEmpty : nameValues;
  return candidates.reduce((a, b) => (getSpaceRank(a.spaceId) <= getSpaceRank(b.spaceId) ? a : b)).value ?? null;
}

/**
 * The GeoStore is a local cache of data representing entities in the application.
 * When users write local data it is written to the store. In the background
 * a sync engine listens for changes to entities and syncs with the remote source.
 * These synced changes get written back to the GeoStore asynchronously.
 */
export class GeoStore {
  // Properties are entities, but with a required dataType field. The property's
  // dataType is unique across the entire knowledge graph. The other fields of
  // the property are space-specific, and derived from the data of an entity.
  //
  // @NOTE that properties can't be deleted
  //
  // @TODO: Should we model relation value types, renderable types as data on
  // the property? Or should it be derived from the entity representation of
  // the property? Probably the latter to avoid having multiple sources of truth
  /**
   * How should we model writing and syncing properties? Are they basically the
   * same as writing and syncing entities?
   */
  private properties: Map<string, Property> = new Map();

  /**
   * @TODO
   * - [ ] Set/delete relation value types
   * - [ ] Set/delete renderable type
   */
  private dataTypes: Map<string, DataType> = new Map();
  private pendingDataTypes: Map<string, DataType> = new Map();

  private stream: GeoEventStream;

  private pendingSyncEntities: Entity[] = [];
  private syncScheduled = false;
  private materializedEntities = new Set<string>();

  constructor(stream: GeoEventStream) {
    this.stream = stream;

    this.stream.on(GeoEventStream.ENTITIES_SYNCED, event => {
      // Prefer the raw remote entities (pre-merge) for the baseline when the
      // event carries them. Falling back to the merged entities is only safe
      // when no remote baseline is available — the merged entity strips remote
      // values whose ids collide with local overrides, so it would otherwise
      // leak local edits into the baseline and break net-change diffing in the
      // flowbar (values and relations that were deleted locally would stop
      // matching any remote counterpart after a re-sync).
      writeSyncedBaselines(event.remoteEntities ?? event.entities, event.confirmedAbsentEntityIds);
      this.pendingSyncEntities.push(...event.entities);
      if (!this.syncScheduled) {
        this.syncScheduled = true;
        queueMicrotask(() => this.flushSync());
      }
    });
  }

  private flushSync() {
    this.syncScheduled = false;
    const entities = [...new Map(this.pendingSyncEntities.map(e => [e.id, e])).values()];
    this.pendingSyncEntities = [];
    if (entities.length === 0) return;

    // Baseline was already written to `syncedEntities` by the ENTITIES_SYNCED
    // handler using the raw (pre-merge) remote entities. Only reactive state
    // needs updating here — writing baseline again from the merged entities
    // would clobber the pristine remote values with locally-overridden ones.
    this.hydrateReactiveState(entities);

    if (process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_STORE_LOGGING !== '0') {
      console.log(`Finished syncing ${entities.length} entities to store.`);
    }
  }

  static queryKey(id?: string) {
    return ['store', 'entity', id];
  }

  static queryKeys(where: WhereCondition, first?: number, after?: string, offset?: number) {
    return ['store', 'entities', stableStringify(where), first, after ?? null, offset ?? 0];
  }

  clear() {
    const entitiesToSync = this.getEntities();

    this.properties.clear();
    this.pendingDataTypes.clear();

    this.stream.emit({ type: GeoEventStream.HYDRATE, entities: entitiesToSync.map(e => e.id) });
  }

  /**
   * Clear all local (unpublished) changes for a specific space.
   * This removes local values and relations, then re-hydrates the affected entities.
   */
  clearLocalChangesForSpace(spaceId: string) {
    const localValues = reactiveValues.get().filter(v => v.spaceId === spaceId && v.isLocal === true);
    const localRelations = reactiveRelations.get().filter(r => r.spaceId === spaceId && r.isLocal === true);

    const affectedEntityIds = new Set<string>();

    // Collect affected entity IDs before removing
    for (const value of localValues) {
      affectedEntityIds.add(value.entity.id);
    }
    for (const relation of localRelations) {
      affectedEntityIds.add(relation.fromEntity.id);
    }

    const localValueIds = new Set(localValues.map(v => v.id));
    const localRelationIds = new Set(localRelations.map(r => r.id));

    // Remove local values for this space
    reactiveValues.set(prev => prev.filter(v => !localValueIds.has(v.id)));

    // Remove local relations for this space
    reactiveRelations.set(prev => prev.filter(r => !localRelationIds.has(r.id)));

    this.restoreSyncedBaselines(affectedEntityIds);

    // Re-hydrate affected entities to refresh their server state
    if (affectedEntityIds.size > 0) {
      this.stream.emit({ type: GeoEventStream.HYDRATE, entities: [...affectedEntityIds] });
    }

    this.stream.emit({ type: GeoEventStream.LOCAL_CHANGES_CLEARED, spaceId });
  }

  /**
   * Clear specific local (unpublished) changes by ID.
   * Only local rows are removed so synced server state is preserved.
   */
  clearLocalChangesByIds(params: { spaceId: string; valueIds: string[]; relationIds: string[] }) {
    const { spaceId, valueIds, relationIds } = params;
    if (valueIds.length === 0 && relationIds.length === 0) return;

    const valueIdsSet = new Set(valueIds);
    const relationIdsSet = new Set(relationIds);
    const affectedEntityIds = new Set<string>();

    const currentValues = reactiveValues.get();
    const currentRelations = reactiveRelations.get();

    for (const value of currentValues) {
      if (valueIdsSet.has(value.id) && value.isLocal === true) {
        affectedEntityIds.add(value.entity.id);
      }
    }

    for (const relation of currentRelations) {
      if (relationIdsSet.has(relation.id) && relation.isLocal === true) {
        affectedEntityIds.add(relation.fromEntity.id);
      }
    }

    reactiveValues.set(prev => prev.filter(v => !(valueIdsSet.has(v.id) && v.isLocal === true)));
    reactiveRelations.set(prev => prev.filter(r => !(relationIdsSet.has(r.id) && r.isLocal === true)));

    this.restoreSyncedBaselines(affectedEntityIds);

    if (affectedEntityIds.size > 0) {
      this.stream.emit({ type: GeoEventStream.HYDRATE, entities: [...affectedEntityIds] });
    }

    this.stream.emit({ type: GeoEventStream.LOCAL_CHANGES_CLEARED, spaceId, valueIds, relationIds });
  }

  public hydrateWith(entities: Entity[]) {
    writeSyncedBaselines(entities);
    this.hydrateReactiveState(entities);
  }

  /**
   * Puts entities the server already fetched into the store while rendering, so the first paint can
   * draw them instead of waiting for the client to fetch them again.
   *
   * On the server this store is one module-level instance shared by every request the process
   * handles, so it is a cache of public graph data and nothing else: local edits only ever exist in
   * a browser. Each seed overwrites with the copy this request fetched, and the cache is dropped
   * once it grows past `SERVER_SEED_LIMIT` so a long-lived process does not accumulate the graph.
   *
   * In the browser it fills only what is missing. Anything already synced is at least as fresh as
   * a server render, and may carry the reader's own unpublished edits on top.
   */
  public seedFromServer(entities: Entity[]) {
    if (typeof window === 'undefined') {
      if (syncedEntities.size > SERVER_SEED_LIMIT) {
        syncedEntities.clear();
        this.materializedEntities.clear();
        syncedEntitiesVersion.set(version => version + 1);
        reactiveValues.set([]);
        reactiveRelations.set([]);
      }

      this.hydrateWith(entities);
      return;
    }

    const missing = entities.filter(
      entity => !syncedEntities.get(entity.id) || !this.materializedEntities.has(entity.id)
    );
    if (missing.length > 0) this.hydrateWith(missing);
  }

  private restoreSyncedBaselines(entityIds: Set<string>) {
    if (entityIds.size === 0) return;

    const baselines = [...entityIds]
      .map(id => syncedEntities.get(id))
      .filter((entity): entity is Entity => entity != null);
    this.hydrateReactiveState(baselines);
  }

  private hydrateReactiveState(entities: Entity[]) {
    // Baseline knowledge can arrive without materialized entities (e.g. a filtered read).
    for (const entity of entities) this.materializedEntities.add(entity.id);
    const newValues = entities.flatMap(e => e.values);
    const newRelations = entities.flatMap(e => e.relations);

    if (newValues.length === 0 && newRelations.length === 0) return;

    const valueIdsToWrite = new Set(newValues.map(t => t.id));

    if (newValues.length > 0) {
      reactiveValues.set(prev => {
        const prevById = new Map(prev.map(v => [v.id, v]));
        const mergedIncoming = newValues.map(v => {
          const local = prevById.get(v.id);
          return local && local.isLocal && (!local.hasBeenPublished || local.isDeleted) ? local : v;
        });
        const unchangedValues = prev.filter(t => !valueIdsToWrite.has(t.id));
        return [...unchangedValues, ...mergedIncoming];
      });
    }

    if (newRelations.length > 0) {
      reactiveRelations.set(prev => {
        const prevById = new Map(prev.map(r => [r.id, r]));
        const deletedRelationKeys = new Set(prev.filter(r => r.isDeleted && r.isLocal).map(r => relationKey(r)));
        const mergedIncoming = newRelations
          .filter(r => !deletedRelationKeys.has(relationKey(r)))
          .map(r => {
            const local = prevById.get(r.id);
            return local && local.isLocal && (!local.hasBeenPublished || local.isDeleted) ? local : r;
          });
        const relationIdsToWrite = new Set(mergedIncoming.map(t => t.id));
        const unchangedRelations = prev.filter(t => !relationIdsToWrite.has(t.id));
        return dedupeRelationsByKey([...unchangedRelations, ...mergedIncoming]);
      });
    }
  }

  /**
   * Get an entity by ID with full resolution of its relations
   */
  public getEntity(id: string, options: ReadOptions = {}): Entity | undefined {
    const { includeDeleted = false } = options;

    // Get the base entity
    const entity = syncedEntities.get(id);

    // Get triples including any pending optimistic updates. Read with tombstones and narrow below,
    // so the deletion guards further down can still see them — `values` has dropped the evidence by
    // definition.
    const allValues = this.getResolvedValues(id, true);
    const values = options.includeDeleted ? allValues : allValues.filter(v => Boolean(v.isDeleted) === false);

    // Get relations including any pending optimistic updates
    const relations = this.getResolvedRelations(id, options.includeDeleted);

    if (!entity && values.length === 0 && relations.length === 0) {
      return undefined;
    }

    // `options.spaceId` used to filter the values array below without touching the name and
    // description derived from it, so a view pinned to a space still showed the top-ranked space's
    // wording (GEO-2778). `nameInSpace` owns the rule and its fallback for every caller.
    const spaceValues = options.spaceId ? values.filter(v => v.spaceId === options.spaceId) : values;
    // Both aggregate fallbacks are gated on a tombstone, the same guard `E.merge` applies: the
    // synced entity retains the server's pre-deletion value, so falling back onto a name or
    // description the reader has just deleted puts it straight back on their screen.
    const name =
      Entities.nameInSpace(values, options.spaceId) ??
      (Entities.hasDeletedValue(allValues, SystemIds.NAME_PROPERTY) ? null : (entity?.name ?? null));
    // No fall-through to the synced entity's description when a space was named: that value is the
    // server's cross-space resolution, and letting it through would put another space's prose in
    // this one's mouth — exactly what `descriptionInSpace` declines to do.
    // Resolved through the helper on both branches so an empty triple normalises to null rather than
    // blocking the synced fallback with `''`, and the synced value applies only to an unscoped read.
    const description =
      Entities.descriptionInSpace(values, options.spaceId) ??
      (options.spaceId || Entities.hasDeletedValue(allValues, SystemIds.DESCRIPTION_PROPERTY)
        ? null
        : (entity?.description ?? null));
    const types = readTypes(relations);
    const spaces = Entities.spaces(values, relations);

    // Return fully resolved entity
    const resolvedEntity: Entity = {
      ...(entity
        ? {
            ...entity,
            types,
            spaces,
            nameTripleSpaces: spaces,
            name,
            description,
          }
        : {
            id: id,
            name,
            description,
            types,
            spaces,
            nameTripleSpaces: spaces,
          }),
      values: spaceValues,
      relations: relations.filter(
        r => (includeDeleted || !r.isDeleted) && (options.spaceId ? r.spaceId === options.spaceId : true)
      ),
    };

    resolvedEntity.relations = resolvedEntity.relations.map(resolveRelationNames);

    return resolvedEntity;
  }

  /**
   * Get multiple entities by ID with full resolution
   */
  public getEntities(options: ReadOptions = {}): Entity[] {
    // Include entity IDs that only exist locally — new/unpublished entities live in
    // the value/relation indexes until a sync merges them into syncedEntities.
    const ids = new Set([...syncedEntities.keys(), ...getValueIndex().keys(), ...getRelationIndex().keys()]);
    return [...ids].map(id => this.getEntity(id, options)).filter(entity => entity !== undefined);
  }

  /**
   * Get all triples for an entity including optimistic updates
   */
  public getResolvedValues(entityId: string, includeDeleted = false): Value[] {
    const values = getValueIndex().get(entityId) ?? [];

    if (!includeDeleted) {
      return values.filter(v => Boolean(v.isDeleted) === false);
    }

    return values;
  }

  getValue(id: string, entityId: string): Value | null {
    return this.getResolvedValues(entityId).find(v => v.id === id) ?? null;
  }

  getRelation(id: string, entityId: string): Relation | null {
    return this.getResolvedRelations(entityId).find(r => r.id === id) ?? null;
  }

  public setDataType(id: string, dataType: DataType) {
    this.pendingDataTypes.set(id, dataType);

    this.stream.emit({ type: GeoEventStream.DATA_TYPE_CREATED, property: { id, dataType } });
  }

  public getProperty(id: string, options: { spaceId?: string } = {}): Property | null {
    const entity = this.getEntity(id);

    const stableDataType = this.getStableDataType(id);
    const pendingDataType = this.pendingDataTypes.get(id);

    const dataType = pendingDataType ?? stableDataType ?? null;

    if (!dataType) {
      return null;
    }

    const relationValueTypes =
      entity &&
      scopeBySpacePrecedence(
        entity.relations.filter(t => t.type.id === SystemIds.RELATION_VALUE_RELATIONSHIP_TYPE),
        options.spaceId
      ).map(r => ({
        id: r.toEntity.id,
        name: r.toEntity.name,
        spaceId: r.toSpaceId,
      }));

    const relationEntityTypes =
      entity &&
      scopeBySpacePrecedence(
        entity.relations.filter(t => t.type.id === RELATION_ENTITY_RELATIONSHIP_TYPE),
        options.spaceId
      ).map(r => ({
        id: r.toEntity.id,
        name: r.toEntity.name,
        spaceId: r.toSpaceId,
      }));

    const renderableType = entity?.relations.find(t => t.type.id === RENDERABLE_TYPE_PROPERTY);

    const renderableTypeId = renderableType ? renderableType.toEntity.id : null;

    const formatValue = entity?.values.find(v => v.property.id === FORMAT_PROPERTY);
    const unitRelation = entity?.relations.find(t => t.type.id === UNIT_PROPERTY);

    return {
      id,
      name: entity?.name ?? null,
      dataType: dataType,
      relationValueTypes,
      relationEntityTypes,
      renderableType: renderableTypeId,
      renderableTypeStrict: getStrictRenderableType(renderableTypeId),
      format: formatValue?.value ?? null,
      unit: unitRelation?.toEntity.id ?? null,
    };
  }

  getStableDataType(id: string): DataType | null {
    return this.dataTypes.get(id) ?? null;
  }

  /**
   * Get all relations for an entity including optimistic updates
   */
  public getResolvedRelations(entityId: string, includeDeleted = false): Relation[] {
    const relations = getRelationIndex().get(entityId) ?? [];

    if (!includeDeleted) {
      return relations.filter(r => Boolean(r.isDeleted) === false);
    }

    return relations;
  }

  /**
   * Get all locally-tracked active values that use `propertyId`. Internal —
   * used by the assistant's changePropertyDataType safety check (refuse-if-values).
   * Linear scan; only fires on a destructive op so the cost is acceptable.
   */
  public getValuesByProperty(propertyId: string, includeDeleted = false): Value[] {
    return reactiveValues.get().filter(v => {
      if (v.property.id !== propertyId) return false;
      if (!includeDeleted && v.isDeleted) return false;
      return true;
    });
  }

  /**
   * Get all relations whose toEntity points at `entityId` (i.e. backlinks).
   * Optionally scope to a single space. Internal — used by deleteEntity's
   * cascade so we can tombstone incoming references without exposing a
   * backlinks read tool to the model. Linear scan over reactiveRelations;
   * intentional, the cost is bounded by total local relation count and only
   * fires during destructive ops.
   */
  public getRelationsToEntity(entityId: string, spaceId?: string, includeDeleted = false): Relation[] {
    return reactiveRelations.get().filter(r => {
      if (r.toEntity.id !== entityId) return false;
      if (spaceId !== undefined && r.spaceId !== spaceId) return false;
      if (!includeDeleted && r.isDeleted) return false;
      return true;
    });
  }

  /**
   * Add or update a value with optimistic updates
   */
  public setValue(value: Value): void {
    const newValue = produce(value, draft => {
      draft.hasBeenPublished = false;
      draft.isDeleted = false;
      draft.isLocal = true;
      draft.timestamp = new Date().toISOString();
    });

    reactiveValues.set(prev => {
      const unchangedValues = prev.filter(t => {
        return t.id !== newValue.id;
      });

      return [...unchangedValues, newValue];
    });

    // Emit update event
    this.stream.emit({ type: GeoEventStream.VALUES_CREATED, value: newValue });
  }

  /**
   * Add or update many values in one pass to avoid quadratic array rewrites.
   */
  public setValues(values: Value[]): void {
    if (values.length === 0) return;

    const timestamp = new Date().toISOString();
    const newValues = values.map(value =>
      produce(value, draft => {
        draft.hasBeenPublished = false;
        draft.isDeleted = false;
        draft.isLocal = true;
        draft.timestamp = timestamp;
      })
    );
    // Deduplicate by id, keeping the last occurrence for each id
    const valueById = new Map<string, Value>();
    for (const value of newValues) {
      valueById.set(value.id, value);
    }
    const dedupedValues = Array.from(valueById.values());
    const valueIds = new Set(valueById.keys());

    reactiveValues.set(prev => {
      const unchangedValues = prev.filter(value => !valueIds.has(value.id));
      return [...unchangedValues, ...dedupedValues];
    });

    dedupedValues.forEach(value => {
      this.stream.emit({ type: GeoEventStream.VALUES_CREATED, value });
    });
  }

  /**
   * Delete a value with optimistic updates
   */
  public deleteValue(value: Value): void {
    const newValue = produce(value, draft => {
      draft.hasBeenPublished = false;
      draft.isDeleted = true;
      draft.isLocal = true;
      draft.timestamp = new Date().toISOString();
    });

    // Remove from reactive values
    reactiveValues.set(prev => {
      const unchangedValues = prev.filter(t => {
        return t.id !== newValue.id;
      });

      return [...unchangedValues, newValue];
    });

    // Emit update event
    this.stream.emit({ type: GeoEventStream.VALUES_DELETED, value: newValue });
  }

  /**
   * Add or update a relation with optimistic updates
   */
  public setRelation(relation: Relation): void {
    const newRelation = produce(relation, draft => {
      draft.hasBeenPublished = false;
      draft.isDeleted = false;
      draft.isLocal = true;
      draft.timestamp = new Date().toISOString();
    });

    reactiveRelations.set(prev => {
      const unchangedRelations = prev.filter(t => {
        return t.id !== relation.id;
      });

      return [...unchangedRelations, newRelation];
    });

    // Emit update event
    this.stream.emit({ type: GeoEventStream.RELATION_CREATED, relation: newRelation });
  }

  /**
   * Add or update many relations in one pass to avoid quadratic array rewrites.
   */
  public setRelations(relations: Relation[]): void {
    if (relations.length === 0) return;

    const timestamp = new Date().toISOString();
    const newRelations = relations.map(relation =>
      produce(relation, draft => {
        draft.hasBeenPublished = false;
        draft.isDeleted = false;
        draft.isLocal = true;
        draft.timestamp = timestamp;
      })
    );
    // Deduplicate by id, keeping the last occurrence for each id
    const relationById = new Map<string, Relation>();
    for (const relation of newRelations) {
      relationById.set(relation.id, relation);
    }
    const dedupedRelations = Array.from(relationById.values());
    const relationIds = new Set(relationById.keys());

    reactiveRelations.set(prev => {
      const unchangedRelations = prev.filter(relation => !relationIds.has(relation.id));
      return [...unchangedRelations, ...dedupedRelations];
    });

    dedupedRelations.forEach(relation => {
      this.stream.emit({ type: GeoEventStream.RELATION_CREATED, relation });
    });
  }

  /**
   * Delete a relation with optimistic updates
   */
  public deleteRelation(relation: Relation): void {
    const newRelation = produce(relation, draft => {
      draft.hasBeenPublished = false;
      draft.isDeleted = true;
      draft.isLocal = true;
      draft.timestamp = new Date().toISOString();
    });

    reactiveRelations.set(prev => {
      const unchangedRelations = prev.filter(t => t.id !== newRelation.id);
      return [...unchangedRelations, newRelation];
    });

    this.stream.emit({ type: GeoEventStream.RELATION_DELETED, relation: newRelation });
  }

  /**
   * Delete multiple values in one update to avoid multiple re-renders (e.g. entity delete).
   */
  public deleteValues(values: Value[]): void {
    if (values.length === 0) return;
    const deletedIds = new Set(values.map(v => v.id));
    const newValues = values.map(v =>
      produce(v, draft => {
        draft.hasBeenPublished = false;
        draft.isDeleted = true;
        draft.isLocal = true;
        draft.timestamp = new Date().toISOString();
      })
    );
    reactiveValues.set(prev => {
      const unchanged = prev.filter(t => !deletedIds.has(t.id));
      return [...unchanged, ...newValues];
    });
    newValues.forEach(v => this.stream.emit({ type: GeoEventStream.VALUES_DELETED, value: v }));
  }

  /**
   * Delete multiple relations in one update to avoid multiple re-renders (e.g. entity delete).
   */
  public deleteRelations(relations: Relation[]): void {
    if (relations.length === 0) return;
    const deletedIds = new Set(relations.map(r => r.id));
    const newRelations = relations.map(r =>
      produce(r, draft => {
        draft.hasBeenPublished = false;
        draft.isDeleted = true;
        draft.isLocal = true;
        draft.timestamp = new Date().toISOString();
      })
    );
    reactiveRelations.set(prev => {
      const unchanged = prev.filter(t => !deletedIds.has(t.id));
      return [...unchanged, ...newRelations];
    });
    newRelations.forEach(r => this.stream.emit({ type: GeoEventStream.RELATION_DELETED, relation: r }));
  }

  /**
   * Find all entities that reference the given entity in their relations
   */
  public findReferencingEntities(id: string): string[] {
    const referencingEntities: string[] = [];

    const relations = reactiveRelations.get();

    // Check base relations
    relations.forEach(relation => {
      if (relation.toEntity.id === id) {
        referencingEntities.push(relation.fromEntity.id);
      }
    });

    return referencingEntities;
  }

  public setAsPublished(valueIds: string[], relationIds: string[]) {
    const valueIdsSet = new Set(valueIds);
    const relationIdsSet = new Set(relationIds);

    reactiveValues.set(prev => {
      const [unpublished, published] = A.partition(prev, v => valueIdsSet.has(v.id));

      return [
        ...unpublished,
        ...published.map(p => {
          return produce(p, draft => {
            draft.hasBeenPublished = true;
          });
        }),
      ];
    });

    reactiveRelations.set(prev => {
      const [unpublished, published] = A.partition(prev, r => relationIdsSet.has(r.id));

      return [
        ...unpublished,
        ...published.map(p => {
          return produce(p, draft => {
            draft.hasBeenPublished = true;
          });
        }),
      ];
    });

    this.stream.emit({ type: GeoEventStream.CHANGES_PUBLISHED, valueIds, relationIds });
  }

  /**
   * Rewrite every local value/relation written under `fromSpaceId` to
   * `toSpaceId`. Used when an optimistic personal space (`pending:<topicId>`)
   * resolves to its real on-chain spaceId. Value ids embed the spaceId
   * (`${spaceId}:${entityId}:${propertyId}`) so they're recomputed; relation
   * ids are uuids so only their `spaceId`/`toSpaceId` change. The existing
   * publish filter (`v.spaceId === realSpaceId`) then picks the edits up
   * naturally. Mirrors the map-over-atom pattern of `setAsPublished`.
   */
  public remapSpaceId(fromSpaceId: string, toSpaceId: string) {
    const oldValueIds: string[] = [];
    const remappedValues: Value[] = [];

    reactiveValues.set(prev =>
      prev.map(v => {
        if (v.spaceId !== fromSpaceId) return v;
        const next = produce(v, draft => {
          draft.spaceId = toSpaceId;
          draft.id = createValueId({ entityId: draft.entity.id, propertyId: draft.property.id, spaceId: toSpaceId });
        });
        oldValueIds.push(v.id);
        remappedValues.push(next);
        return next;
      })
    );

    const remappedRelations: Relation[] = [];

    reactiveRelations.set(prev =>
      prev.map(r => {
        if (r.spaceId !== fromSpaceId && r.toSpaceId !== fromSpaceId) return r;
        const next = produce(r, draft => {
          if (draft.spaceId === fromSpaceId) draft.spaceId = toSpaceId;
          if (draft.toSpaceId === fromSpaceId) draft.toSpaceId = toSpaceId;
        });
        remappedRelations.push(next);
        return next;
      })
    );

    if (remappedValues.length === 0 && remappedRelations.length === 0) return;

    this.stream.emit({
      type: GeoEventStream.SPACE_REMAPPED,
      oldValueIds,
      values: remappedValues,
      relations: remappedRelations,
    });
  }
}
