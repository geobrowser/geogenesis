'use client';

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { createAtom } from '@xstate/store';
import { useSelector } from '@xstate/store/react';

import * as React from 'react';

import { Effect } from 'effect';
import equal from 'fast-deep-equal';

import type { EntitiesOrderBy } from '../gql/graphql';
import { getProperties, getProperty } from '../io/queries';
import { OmitStrict } from '../types';
import { Entity, Property, Relation, Value } from '../types';
import { Properties } from '../utils/property';
// @TODO replace with Values.merge()
import { merge } from '../utils/value/values';
import { cloneCursorPageCheckpoint, collectCursorPages, createCursorPageCheckpoint } from './collect-cursor-pages';
import { EntityQuery, WhereCondition } from './experimental_query-layer';
import { hydrateEntityBatched } from './hydrate-entity-batcher';
import { E, mergeRelations } from './orm';
import { GeoStore, reactiveRelations, reactiveValues, resolveRelationNames, stableStringify } from './store';
import { GeoEventStream } from './stream';
import { useSyncEngine } from './use-sync-engine';

type QueryEntityOptions = {
  id?: string;
  spaceId?: string;
  includeDeleted?: boolean;
  /**
   * By default we query the local store for the entity without
   * querying the remote server. This assumes that the entity
   * has already been hydrated elsewhere in the app, so there's
   * no need to do it again.
   *
   * There may be cases where the entity hasn't been pre-hydrated,
   * so we can pass a flag to ensure it's hydrated as part of the
   * hook instantiation.
   */
  shouldHydrate?: boolean;
  /**
   * @TODO how do we merge enabled and shouldHydrate?
   */
  enabled?: boolean;
};

// Signal that fires when the store changes. Derived from both atoms so
// useSelector subscribers re-evaluate when either values or relations update.
// Selectors don't read this value — they call store.getEntity() directly.
// compare: () => false ensures the atom always notifies subscribers when
// dependencies change, even though the returned value is constant.
const reactive = createAtom(
  () => {
    reactiveValues.get();
    reactiveRelations.get();
    return 0;
  },
  { compare: () => false }
);

function getUnpublishedLocalEntityIds(): string[] {
  const ids = new Set<string>();
  for (const v of reactiveValues.get()) {
    if (v.isLocal && !v.hasBeenPublished && !v.isDeleted) {
      ids.add(v.entity.id);
    }
  }
  for (const r of reactiveRelations.get()) {
    if (r.isLocal && !r.hasBeenPublished && !r.isDeleted) {
      ids.add(r.fromEntity.id);
    }
  }
  return [...ids];
}

function localEntityLatestTimestamp(entity: Entity): string {
  let latest = '';
  for (const v of entity.values ?? []) {
    if (v.timestamp && v.timestamp > latest) latest = v.timestamp;
  }
  for (const r of entity.relations ?? []) {
    if (r.timestamp && r.timestamp > latest) latest = r.timestamp;
  }
  return latest;
}

/** Store lookups can miss with either nullish spelling; never narrow only one of them. */
function isMaterializedEntity(entity: Entity | null | undefined): entity is Entity {
  return entity != null;
}

/**
 * Prepend unpublished local entities that match the query filter but are not yet in the server page
 */
function mergeUnpublishedLocalEntities(
  store: GeoStore,
  where: WhereCondition | undefined,
  serverEntities: Entity[],
  serverIds: string[]
): Entity[] {
  const serverIdSet = new Set(serverIds);
  const localIds = getUnpublishedLocalEntityIds().filter(id => !serverIdSet.has(id));
  if (localIds.length === 0) return serverEntities;

  const localEntities = localIds.map(id => store.getEntity(id)).filter(isMaterializedEntity);

  if (localEntities.length === 0) return serverEntities;

  const matching =
    where && Object.keys(where).length > 0 ? new EntityQuery(localEntities).where(where).execute() : localEntities;

  if (matching.length === 0) return serverEntities;

  const sortedLocal = [...matching].sort((a, b) =>
    localEntityLatestTimestamp(b).localeCompare(localEntityLatestTimestamp(a))
  );

  return [...sortedLocal, ...serverEntities];
}

/**
 * Triggers sync for a specific entity. This is useful when we want to
 * hydrate the sync store ahead of time from within React.
 *
 * If you want to hydrate the sync store outside of react, use the store's
 * "hydrate" method instead.
 *
 * ```ts
 * store.hydrate({ id, spaceId });
 * ```
 */
export function useHydrateEntity({ id, enabled = true }: OmitStrict<QueryEntityOptions, 'shouldHydrate' | 'spaceId'>) {
  const cache = useQueryClient();
  const { store, stream } = useSyncEngine();

  // `error` as well as `isFetched`. A caller that gates on a hydration failure cannot see one
  // otherwise — and a failed hydration leaves whatever the store already held, so "no error" and
  // "answered from cache" look identical from outside.
  const { isFetched, error } = useQuery({
    enabled: Boolean(id) && enabled,
    queryKey: GeoStore.queryKey(id),
    queryFn: async () => {
      // If the entity is in the store then it's already been synced and we can
      // skip this work
      if (!id) {
        return null;
      }

      /**
       * Batched rather than one request per entity. This hook is reached from ~48 call sites via
       * `useQueryEntity`, so a page rendering 42 rows used to issue 42 singular `Entity` requests
       * for data one `EntitiesBatch` returns — see `hydrate-entity-batcher.ts`.
       *
       * The query key stays per entity, so caching, retries and error state remain per row; only
       * the request underneath is shared. Space id is still not queried here — the sync engine
       * filters by space as it receives events.
       */
      return hydrateEntityBatched({ id, store, cache, stream });
    },
  });

  return { isFetched, error };
}

type HydrateEntitiesOptions = {
  ids: string[];
  enabled?: boolean;
  spaceId?: string;
};

export function useHydrateEntities({ ids, enabled = true, spaceId }: HydrateEntitiesOptions) {
  const cache = useQueryClient();
  const { store, stream } = useSyncEngine();
  const normalizedIds = React.useMemo(() => [...new Set(ids)].filter(Boolean).sort(), [ids]);
  const stableKey = normalizedIds.join('|');

  const { isFetched } = useQuery({
    enabled: enabled && normalizedIds.length > 0,
    queryKey: ['store', 'entities', stableKey, spaceId ?? ''],
    queryFn: async () => {
      if (normalizedIds.length === 0) return [];

      const { merged, remote, confirmedAbsentEntityIds } = await E.syncMany({
        store,
        cache,
        where: { id: { in: normalizedIds } },
        first: normalizedIds.length,
        spaceId,
      });

      if (merged.length > 0 || confirmedAbsentEntityIds?.length) {
        stream.emit({
          type: GeoEventStream.ENTITIES_SYNCED,
          entities: merged,
          remoteEntities: remote,
          ...(confirmedAbsentEntityIds?.length ? { confirmedAbsentEntityIds } : {}),
        });
      }

      return merged;
    },
  });

  return { isFetched };
}

/**
 * @TODO: We're basically inventing @tanstack/db. Right now it's
 * not stable (as of July 2025). Once it's stable we should just
 * migrate to @tanstack/db and use that instead.
 */
export function useQueryEntity({ id, spaceId, includeDeleted = false, enabled = true }: QueryEntityOptions) {
  const { store } = useSyncEngine();
  const { isFetched, error } = useHydrateEntity({ id, enabled });

  const entity = useSelector(
    reactive,
    () => {
      if (!id || !enabled) {
        return null;
      }

      return store.getEntity(id, { includeDeleted, spaceId }) ?? null;
    },
    equal
  );

  return {
    entity,
    isLoading: !isFetched && Boolean(id) && enabled,
    // Surfaced so a caller can tell a hydration failure from an entity that simply is not there:
    // `entity` still answers from the store either way, so the failure is not inferable from an
    // absence. The rematch picker's discovery gate was reading an `error` this hook never returned.
    error,
  };
}

export function useQueryRelation({ id, spaceId, enabled = true }: QueryEntityOptions) {
  const cache = useQueryClient();
  // const { store, stream } = useSyncEngine();

  const { isFetched, data: entity } = useQuery({
    enabled: Boolean(id) && enabled,
    queryKey: GeoStore.queryKey(id),
    queryFn: async () => {
      // If the entity is in the store then it's already been synced and we can
      // skip this work
      if (!id) {
        return null;
      }

      /**
       * We explicitly don't query by space id here and let the sync
       * engine handle filtering it as the hook receives events
       */
      const merged = await E.findOneRelation({ id, spaceId, cache });

      return merged;
    },
  });

  return {
    entity,
    isLoading: !isFetched && Boolean(id) && enabled,
  };
}

type QueryEntitiesOptions = {
  where: WhereCondition;
  first?: number;
  /**
   * Cursor-based pagination. Pass the `endCursor` from the previous page's
   * result to fetch the next page; omit (or pass undefined) to start at the
   * beginning.
   */
  after?: string;
  /**
   * Bounded forward offset relative to `after`. Used by the hybrid jump-to-page
   * pager: the data block UI keeps a small set of cursor anchors and uses
   * `offset` to bridge to a target page from the closest anchor (capped to
   * keep the offset out of the SQL slow zone).
   */
  offset?: number;
  placeholderData?: typeof keepPreviousData;
  /**
   * When true, returns an empty array until the initial fetch completes.
   * This prevents the selector from returning partial/stale results from
   * the reactive store while the remote query is still in flight.
   */
  deferUntilFetched?: boolean;
  /**
   * Warm the next cursor page once this one resolves. On by default, which is right for anything
   * with a "Next" control behind it.
   *
   * Off for a caller that is deliberately bounded — one that asks for a fixed number of rows and
   * exposes no way to page — where the prefetch doubles the payload for a page nothing ever reads.
   */
  prefetchNextPage?: boolean;

  /**
   * When true, prepends unpublished local entities that match `where` to the
   * first page of server-paginated results. Use for open-ended paginated queries
   * (e.g. data blocks, power tools) so newly created entities appear before sync.
   */
  includeUnpublishedLocal?: boolean;

  /**
   * By default we query the local store for the entity without
   * querying the remote server. This assumes that the entity
   * has already been hydrated elsewhere in the app, so there's
   * no need to do it again.
   *
   * There may be cases where the entity hasn't been pre-hydrated,
   * so we can pass a flag to ensure it's hydrated as part of the
   * hook instantiation.
   */
  shouldHydrate?: boolean;
  /**
   * @TODO how do we merge enabled and shouldHydrate?
   */
  enabled?: boolean;
};

export function useQueryEntities({
  where,
  first = 9,
  after,
  offset,
  enabled = true,
  placeholderData = undefined,
  deferUntilFetched = false,
  prefetchNextPage = true,
  includeUnpublishedLocal = false,
  sort,
  orderBy,
}: QueryEntitiesOptions & {
  sort?: { propertyId: string; direction: 'asc' | 'desc'; dataType?: string; includeWithoutValue?: boolean };
  /** Entity-level ordering (e.g. created-at) applied server-side when no property `sort` is set. */
  orderBy?: EntitiesOrderBy[];
}) {
  const cache = useQueryClient();
  const { store, stream } = useSyncEngine();

  /**
   * This query runs behind the scenes to sync any remote entities that match
   * the filter condition and merge into the local store. It only runs once,
   * or if the filter changes.
   *
   * In the future we can decide that we want to sync more often, so we can
   * use RQ's refetch function or add a polling/refetch interval.
   *
   * The placeholderData parameter allows controlling what happens during a refetch:
   * - When set to keepPreviousData: previous data will be shown while new data is being
   *   fetched, preventing flickering and UI jumps
   * - When set to undefined (default): standard loading behavior applies
   *
   * To prevent flicker when adding new items to collections, callers should explicitly
   * pass keepPreviousData when they want to maintain the previous data during refetches.
   */
  const { isFetched, isFetching, isLoading, isPlaceholderData, data, error, refetch } = useQuery({
    enabled,
    placeholderData,
    queryKey: [...GeoStore.queryKeys(where, first, after, offset), sort ?? null, orderBy ?? null],
    queryFn: async () => {
      const { merged, remote, endCursor, hasNextPage, confirmedAbsentEntityIds } = await E.syncMany({
        store,
        cache,
        where,
        first,
        after,
        offset,
        sort,
        orderBy,
      });
      stream.emit({
        type: GeoEventStream.ENTITIES_SYNCED,
        entities: merged,
        remoteEntities: remote,
        ...(confirmedAbsentEntityIds?.length ? { confirmedAbsentEntityIds } : {}),
      });
      return { ids: merged.map(e => e.id), endCursor, hasNextPage };
    },
  });

  // Prefetch the next page once the current one resolves so a click on
  // "Next" hits a warm React Query cache. Keyed by the same shape the actual
  // fetch uses (after = current endCursor, offset = 0), so the subsequent
  // useQuery call inside the data block will deduplicate against this entry.
  // Skip while showing placeholder data — the endCursor is from the prior
  // page in that window and would seed the wrong anchor.
  const prefetchEndCursor = prefetchNextPage && !isPlaceholderData && data?.hasNextPage ? data.endCursor : null;
  // Stringify ref-unstable inputs (callers like useCollection rebuild `where`
  // inline each render) so the effect only re-runs when the semantic key
  // changes, not on every render.
  const prefetchKeyTail = React.useMemo(
    () => stableStringify({ where, first, sort: sort ?? null, orderBy: orderBy ?? null }),
    [where, first, sort, orderBy]
  );
  React.useEffect(() => {
    if (!enabled) return;
    if (!prefetchEndCursor) return;
    const nextAfter = prefetchEndCursor;
    cache.prefetchQuery({
      queryKey: [...GeoStore.queryKeys(where, first, nextAfter, 0), sort ?? null, orderBy ?? null],
      queryFn: async () => {
        const result = await E.syncMany({ store, cache, where, first, after: nextAfter, offset: 0, sort, orderBy });
        stream.emit({
          type: GeoEventStream.ENTITIES_SYNCED,
          entities: result.merged,
          remoteEntities: result.remote,
          ...(result.confirmedAbsentEntityIds?.length
            ? { confirmedAbsentEntityIds: result.confirmedAbsentEntityIds }
            : {}),
        });
        return { ids: result.merged.map(e => e.id), endCursor: result.endCursor, hasNextPage: result.hasNextPage };
      },
    });
    // `prefetchKeyTail` is a memoised signature of `where`/`first`/`sort`/`orderBy`, so it stands
    // in for all four — depending on them directly would re-prefetch whenever a caller passed an
    // equal-but-new filter object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, prefetchEndCursor, prefetchKeyTail, cache, store, stream]);

  const results = useSelector(
    reactive,
    () => {
      if (!enabled) {
        return [];
      }

      // Defer only on the initial load. During a keepPreviousData refetch (e.g. a sort,
      // which is in the query key) the new key is !isFetched but `data` still holds the
      // previous page — without this guard we'd flash the loading placeholder every sort.
      if (deferUntilFetched && !isFetched && !isPlaceholderData) {
        return [];
      }

      // Pure id.in queries: bounded by the caller's id list, so we read from
      // the store in caller order to preserve ranked lists (search relevance,
      // Position) and surface newly-created entities immediately. The
      // single-key gate is load-bearing — with extra clauses (e.g. a name
      // filter) `store.getEntity` would return every id regardless, so we
      // must fall through to the server-filtered `data.ids`. A server `sort`
      // or `orderBy` falls through for the same reason: the page order is the
      // server's, not the caller's.
      if (where?.id?.in && !sort && !orderBy && Object.keys(where).length === 1) {
        const ids = where.id.in;
        const entities = ids.map(id => store.getEntity(id)).filter(isMaterializedEntity);
        return first !== undefined ? entities.slice(0, first) : entities;
      }

      // Server-paginated queries, plus filtered id.in: materialize the page
      // from the server-returned ids; store.getEntity still picks up local
      // edits. Falls through to a local EntityQuery only before first fetch.
      if (data?.ids) {
        const serverEntities = data.ids.map(id => store.getEntity(id)).filter(isMaterializedEntity);

        // Cursor-anchored fetches of later pages arrive as (after, offset:
        // undefined), so a missing offset alone does not mean page one.
        const isFirstPage = after === undefined && (offset === undefined || offset === 0);
        if (!isFirstPage || !includeUnpublishedLocal) {
          return serverEntities;
        }

        return mergeUnpublishedLocalEntities(store, where, serverEntities, data.ids);
      }

      const query = new EntityQuery(store.getEntities())
        .where(where)
        .limit(first)
        .sortBy({ field: 'updatedAt', direction: 'desc' });

      return query.execute();
    },
    equal
  );

  return {
    entities: results,
    isLoading: !isFetched && enabled && isLoading,
    // Serving keepPreviousData means we have rows to show, so report fetched —
    // otherwise consumers render the loading placeholder over valid data.
    isFetched: (isFetched || isPlaceholderData) && enabled,
    /**
     * True while React Query is serving the previous page's data because
     * `placeholderData: keepPreviousData` is in effect and the current key
     * hasn't resolved yet. Consumers driving cursor history off `endCursor`
     * must skip recording while this is true — the cursor in `data` is from
     * the prior page.
     */
    isPlaceholderData,
    /**
     * The sync error, if the remote fetch failed. Callers rendering an empty
     * state need it to tell "nothing matched" from "the query never came back";
     * a KG timeout otherwise reads as no results.
     */
    error,
    /** Retry after `error` — a failed fetch otherwise reads as "fetched, zero results" forever. */
    refetch,
    /** A read (first, retry or refresh) is in flight. */
    isFetching,
    /**
     * The server answered this key (or `keepPreviousData` is serving the last one). False after a
     * failed first read, when `entities` falls back to whatever the local store happens to hold.
     */
    hasData: data !== undefined,
    endCursor: data?.endCursor ?? null,
    hasNextPage: data?.hasNextPage ?? false,
  };
}

type QueryAllEntitiesOptions = {
  where: WhereCondition;
  pageSize?: number;
  enabled?: boolean;
  orderBy?: EntitiesOrderBy[];
  /** Skip the query layer's default non-empty-name filter when unnamed entities are meaningful. */
  includeEmptyNames?: boolean;
};

/**
 * Fetches a complete cursor connection before exposing its entities.
 *
 * Use this only when the caller explicitly needs the whole connection and can activate it lazily.
 * Summary/list screens should use a server count plus a bounded page, or `useQueryEntities` with
 * pagination; exhausting a broad relation filter during initial render scales with the graph.
 */
export function useQueryAllEntities({
  where,
  pageSize = 100,
  enabled = true,
  orderBy,
  includeEmptyNames = false,
}: QueryAllEntitiesOptions) {
  const cache = useQueryClient();
  const { store, stream } = useSyncEngine();
  const querySignature = `${stableStringify(where)}:${pageSize}:${stableStringify(orderBy ?? null)}:${includeEmptyNames}`;
  const progressRef = React.useRef({ signature: querySignature, checkpoint: createCursorPageCheckpoint<string>() });
  const resetProgress = React.useCallback(() => {
    progressRef.current = { signature: querySignature, checkpoint: createCursorPageCheckpoint<string>() };
  }, [querySignature]);

  const { data, isFetched, isLoading, isFetching, error, refetch: refetchQuery } = useQuery({
    enabled,
    queryKey: ['store', 'all-entities', stableStringify(where), pageSize, orderBy ?? null, includeEmptyNames],
    queryFn: async ({ signal }) => {
      if (progressRef.current.signature !== querySignature) {
        resetProgress();
      }

      const checkpoint = cloneCursorPageCheckpoint(progressRef.current.checkpoint);
      let ids: string[];
      try {
        ids = await collectCursorPages(async after => {
          const page = await E.syncMany({
            store,
            cache,
            where,
            first: pageSize,
            after,
            orderBy,
            includeEmptyNames,
            signal,
          });
          stream.emit({
            type: GeoEventStream.ENTITIES_SYNCED,
            entities: page.merged,
            remoteEntities: page.remote,
            ...(page.confirmedAbsentEntityIds?.length
              ? { confirmedAbsentEntityIds: page.confirmedAbsentEntityIds }
              : {}),
          });

          return {
            items: page.merged.map(entity => entity.id),
            endCursor: page.endCursor,
            hasNextPage: page.hasNextPage,
          };
        }, checkpoint);
      } catch (cause) {
        // Automatic retries resume this attempt. An execution cancelled by a newer refetch cannot
        // overwrite that newer execution's progress with its stale checkpoint.
        if (!signal.aborted) progressRef.current = { signature: querySignature, checkpoint };
        throw cause;
      }

      if (!signal.aborted) resetProgress();

      return { ids: [...new Set(ids)] };
    },
  });

  // A user retry or a later background refetch is a new snapshot, not another automatic attempt.
  React.useEffect(() => {
    if (error) resetProgress();
  }, [error, resetProgress]);
  const refetch = React.useCallback(() => {
    resetProgress();
    return refetchQuery();
  }, [refetchQuery, resetProgress]);

  const entities = useSelector(
    reactive,
    () => {
      if (!enabled || !data) return [];
      return data.ids.map(id => store.getEntity(id)).filter(isMaterializedEntity);
    },
    equal
  );

  return {
    entities,
    /** Cached results remain usable when a later background refresh fails. */
    dataAvailable: !enabled || data !== undefined,
    isLoading: !isFetched && enabled && isLoading,
    isFetching: enabled && isFetching,
    isFetched: isFetched && enabled,
    error,
    refetch,
  };
}

export function useQueryProperty({ id, spaceId, enabled = true }: QueryEntityOptions) {
  const { store } = useSyncEngine();

  const { data: remoteProperty, isFetched } = useQuery({
    enabled: enabled && Boolean(id),
    queryKey: ['store', 'property', JSON.stringify({ id, spaceId, enabled })],
    queryFn: async (): Promise<Property | null> => {
      if (!id) {
        return null;
      }

      return await Effect.runPromise(getProperty(id));
    },
  });

  // Hydrate the property entity so the store has its relations.
  // The property API doesn't return relationValueTypes.
  useHydrateEntity({ id, enabled: enabled && Boolean(id) });

  // Try store.getProperty first (for local properties with dataType registered)
  // Fall back to manual reconstruction (for existing properties added to entities)
  const property = useSelector(
    reactive,
    () => {
      if (!id || !enabled) {
        return null;
      }

      // First try the store's getProperty method (works for registered local properties)
      const storeProperty = store.getProperty(id, { spaceId });
      if (storeProperty) {
        return storeProperty;
      }

      // Fall back to manual reconstruction for existing properties
      return Properties.reconstructFromStore(id, getValues, getRelations, spaceId);
    },
    equal
  );

  // Local property data takes precedence over remote
  const finalProperty = React.useMemo(() => {
    if (!remoteProperty) return property;
    if (!property) return remoteProperty;

    return { ...remoteProperty, ...property, name: property.name || remoteProperty.name };
  }, [remoteProperty, property]);

  return {
    property: finalProperty,
    isLoading: !isFetched && Boolean(id) && enabled,
  };
}

type QueryPropertiesOptions = {
  ids: string[];
  spaceId?: string;
  enabled?: boolean;
};

export function useQueryProperties({ ids, spaceId, enabled = true }: QueryPropertiesOptions) {
  const { store } = useSyncEngine();

  const { data: remoteProperties, isFetched } = useQuery({
    enabled: enabled,
    placeholderData: keepPreviousData,
    queryKey: ['store', 'properties', JSON.stringify({ ids, enabled })],
    queryFn: async (): Promise<Property[]> => {
      return await Effect.runPromise(getProperties(ids));
    },
  });

  // Try store.getProperty first, fall back to manual reconstruction
  const localProperties = useSelector(
    reactive,
    () => {
      if (!enabled || !ids.length) {
        return [];
      }

      const props: Property[] = [];

      for (const id of ids) {
        // First try the store's getProperty method
        const storeProperty = store.getProperty(id, { spaceId });
        if (storeProperty) {
          props.push(storeProperty);
          continue;
        }

        // Fall back to manual reconstruction for existing properties
        const reconstructedProperty = Properties.reconstructFromStore(id, getValues, getRelations, spaceId);
        if (reconstructedProperty) {
          props.push(reconstructedProperty);
        }
      }

      return props;
    },
    equal
  );

  // Merge remote and local properties, preferring remote when both exist
  const allProperties = React.useMemo(() => {
    const remotePropsMap = new Map((remoteProperties || []).map(p => [p.id, p]));
    const localPropsMap = new Map(localProperties.map(p => [p.id, p]));

    const merged: Property[] = [];

    for (const id of ids) {
      const remoteProp = remotePropsMap.get(id);
      const localProp = localPropsMap.get(id);

      if (remoteProp) {
        const localRelationValueTypes = localProp?.relationValueTypes;
        const localRelationEntityTypes = localProp?.relationEntityTypes;
        const overrides: Partial<Property> = {};
        if (localRelationValueTypes && localRelationValueTypes.length > 0) {
          overrides.relationValueTypes = localRelationValueTypes;
        }
        if (localRelationEntityTypes && localRelationEntityTypes.length > 0) {
          overrides.relationEntityTypes = localRelationEntityTypes;
        }
        if (Object.keys(overrides).length > 0) {
          merged.push({ ...remoteProp, ...overrides });
        } else {
          merged.push(remoteProp);
        }
      } else if (localProp) {
        merged.push(localProp);
      }
    }

    return merged;
  }, [remoteProperties, localProperties, ids]);

  return {
    properties: allProperties,
    isLoading: !isFetched && enabled,
  };
}

interface FindManyParameters {
  first?: number;
  after?: string;
  offset?: number;
  where: WhereCondition;
  /**
   * When true, prepends unpublished local entities that match `where` to the
   * result. Use for fetch-all flows (e.g. power tools "apply to all") so they
   * cover the same unpublished entities the paginated views display.
   */
  includeUnpublishedLocal?: boolean;
}

export function useQueryEntitiesAsync() {
  const cache = useQueryClient();
  const { store } = useSyncEngine();

  return async ({ where, first = 9, after, offset, includeUnpublishedLocal = false }: FindManyParameters) => {
    const entities = await E.findMany({ store, cache, where, first, after, offset });
    // Match useQueryEntities: only merge unpublished locals on the first page,
    // otherwise paginating callers would re-prepend them on every page.
    const isFirstPage = after === undefined && (offset === undefined || offset === 0);
    if (!includeUnpublishedLocal || !isFirstPage) return entities;
    return mergeUnpublishedLocalEntities(
      store,
      where,
      entities,
      entities.map(e => e.id)
    );
  };
}

export function useQueryEntityAsync() {
  const cache = useQueryClient();
  const { store } = useSyncEngine();

  return (id: string) => E.findOne({ store, cache, id });
}

type UseValuesParams = {
  selector?: (v: Value) => boolean;
  includeDeleted?: boolean;
};

export function useValues(options: UseValuesParams & { mergeWith?: Value[] } = {}) {
  const { selector, includeDeleted = false } = options;

  const values = useSelector(
    reactiveValues,
    state => {
      return selector
        ? state.filter(v => selector(v) && (includeDeleted ? true : Boolean(v.isDeleted) === false))
        : state;
    },
    equal
  );

  return values;
}

export function getValues(options: UseValuesParams & { mergeWith?: Value[] } = {}) {
  const { selector, includeDeleted = false, mergeWith = [] } = options;

  if (mergeWith.length === 0) {
    return reactiveValues
      .get()
      .filter(v => (selector ? selector(v) && (includeDeleted ? true : Boolean(v.isDeleted) === false) : true));
  }

  return merge(reactiveValues.get(), mergeWith).filter(v =>
    selector ? selector(v) && (includeDeleted ? true : Boolean(v.isDeleted) === false) : true
  );
}

type UseValueParams = {
  id?: string;
  selector?: (v: Value) => boolean;
  includeDeleted?: boolean;
};

export function useValue(options: UseValueParams) {
  const { id, selector, includeDeleted = false } = options;

  const value = useSelector(
    reactiveValues,
    state => {
      if (id) {
        return state.find(v => v.id === id && (includeDeleted ? true : Boolean(v.isDeleted) === false)) ?? null;
      }

      if (selector) {
        return state.find(v => selector(v) && (includeDeleted ? true : Boolean(v.isDeleted) === false)) ?? null;
      }

      return null;
    },
    equal
  );

  return value;
}

/**
 * Space-aware value lookup for data block cells. Returns a single Value
 * preferring the current space, falling back to any space.
 *
 * Use this instead of useValue when rendering data that may originate from
 * a different space than the one being edited. Entity pages should use
 * useValue with a strict spaceId filter instead — they want null when
 * the value doesn't exist in the current space.
 */
export function useSpaceAwareValue(options: { entityId: string; propertyId: string; spaceId: string }) {
  const { entityId, propertyId, spaceId } = options;

  const value = useSelector(
    reactiveValues,
    state => {
      let fallback: Value | null = null;

      for (const v of state) {
        if (v.entity.id !== entityId || v.property.id !== propertyId || v.isDeleted) continue;
        if (v.spaceId === spaceId) return v;
        fallback ??= v;
      }

      return fallback;
    },
    equal
  );

  return value;
}

export function getValue(options: UseValueParams & { mergeWith?: Value[] }) {
  const { id, selector, includeDeleted = false, mergeWith = [] } = options;

  const values = mergeWith.length === 0 ? reactiveValues.get() : merge(reactiveValues.get(), mergeWith);

  if (id) {
    return values.find(v => v.id === id && (includeDeleted ? true : Boolean(v.isDeleted) === false)) ?? null;
  }

  if (selector) {
    return values.find(v => selector(v) && (includeDeleted ? true : Boolean(v.isDeleted) === false)) ?? null;
  }

  return null;
}

type UseRelationsParams = {
  selector?: (r: Relation) => boolean;
  includeDeleted?: boolean;
  mergeWith?: Relation[];
};

export function useRelations(options: UseRelationsParams = {}) {
  const { selector, includeDeleted = false, mergeWith = [] } = options;

  const values = useSelector(
    reactive,
    () => {
      const relations = reactiveRelations.get();
      const filtered =
        mergeWith.length === 0
          ? relations.filter(r =>
              selector ? selector(r) && (includeDeleted ? true : Boolean(r.isDeleted) === false) : true
            )
          : mergeRelations(relations, mergeWith).filter(r =>
              selector ? selector(r) && (includeDeleted ? true : Boolean(r.isDeleted) === false) : true
            );

      return filtered.map(resolveRelationNames);
    },
    equal
  );

  return values;
}

export function getRelations(options: UseRelationsParams = {}) {
  const { selector, includeDeleted = false, mergeWith = [] } = options;

  if (mergeWith.length === 0) {
    return reactiveRelations
      .get()
      .filter(r => (selector ? selector(r) && (includeDeleted ? true : Boolean(r.isDeleted) === false) : true))
      .map(resolveRelationNames);
  }

  return mergeRelations(reactiveRelations.get(), mergeWith)
    .filter(r => (selector ? selector(r) && (includeDeleted ? true : Boolean(r.isDeleted) === false) : true))
    .map(resolveRelationNames);
}

type UseRelationParams = {
  id?: string;
  selector?: (r: Relation) => boolean;
  includeDeleted?: boolean;
  mergeWith?: Relation[];
};

export function useRelation(options: UseRelationParams) {
  const { id, selector, includeDeleted = false, mergeWith = [] } = options;

  const relation = useSelector(
    reactive,
    () => {
      const relations = reactiveRelations.get();
      const searchableRelations = mergeWith.length === 0 ? relations : mergeRelations(relations, mergeWith);

      let found: Relation | null = null;

      if (id) {
        found =
          searchableRelations.find(r => r.id === id && (includeDeleted ? true : Boolean(r.isDeleted) === false)) ??
          null;
      } else if (selector) {
        found =
          searchableRelations.find(r => selector(r) && (includeDeleted ? true : Boolean(r.isDeleted) === false)) ??
          null;
      }

      return found ? resolveRelationNames(found) : null;
    },
    equal
  );

  return relation;
}

export function getRelation(options: UseRelationParams) {
  const { id, selector, includeDeleted = false, mergeWith = [] } = options;

  const relations =
    mergeWith.length === 0 ? reactiveRelations.get() : mergeRelations(reactiveRelations.get(), mergeWith);

  let found: Relation | null = null;

  if (id) {
    found = relations.find(r => r.id === id && (includeDeleted ? true : Boolean(r.isDeleted) === false)) ?? null;
  } else if (selector) {
    found = relations.find(r => selector(r) && (includeDeleted ? true : Boolean(r.isDeleted) === false)) ?? null;
  }

  return found ? resolveRelationNames(found) : null;
}

/**
 * Space-aware relation lookup for data block cells. Returns a single Relation
 * preferring the current space, falling back to any space.
 *
 * Use this instead of useRelation when rendering data that may originate from
 * a different space than the one being viewed — the store accumulates relations
 * from every visited space, so an unscoped selector can match another space's
 * relation. Entity pages should use useRelation with a strict spaceId filter
 * instead — they want null when the relation doesn't exist in the current space.
 */
export function useSpaceAwareRelation(options: { selector: (r: Relation) => boolean; spaceId: string }) {
  const { selector, spaceId } = options;

  const relation = useSelector(
    reactive,
    () => {
      let fallback: Relation | null = null;

      for (const r of reactiveRelations.get()) {
        if (r.isDeleted || !selector(r)) continue;
        if (r.spaceId === spaceId) return resolveRelationNames(r);
        fallback ??= r;
      }

      return fallback ? resolveRelationNames(fallback) : null;
    },
    equal
  );

  return relation;
}
