import { AVATAR_PROPERTY_ID } from '~/core/constants';
/**
 * Read-only Geo client for Explainer pages, ported from geo-pages-lab. Uses the app's GraphQL client
 * and React Query cache, shared by renderer, hover cards and validator; lookups batch per tick.
 */
import { createBatchLoader } from '~/core/io/batch-loader';
import { queryClient } from '~/core/query-client';

import {
  explainerBacklinksQuery,
  explainerEntitiesOrderedQuery,
  explainerEntitiesQuery,
  explainerEntityCountsQuery,
  explainerEntityQuery,
  explainerFactQuery,
  explainerPropertyQuery,
  explainerSearchQuery,
  explainerSearchSpacesQuery,
  explainerSpacesQuery,
  explainerTypeSchemaQuery,
} from './documents';
import { getField, toNumber } from './fields';
import { FIXTURES_UNAVAILABLE, fixtureData } from './fixture-source';
import { SystemIds, imageUrl, normalizeId } from './ids';
import { EXPLAINER_STALE_MS, geoQuery } from './transport';
import type { EntityRef, Filter, PropertyInfo, Query, Row, Scalar } from './types';

/** Local evaluation of a Query over fixture rows (FIXTURE DATA, not Geo). */
function runFixtureQuery(q: Query): Row[] {
  const fixtures = fixtureData();
  if (!fixtures) throw new GeoError(FIXTURES_UNAVAILABLE);
  const all = fixtures[q.fixture!];
  if (!all) throw new GeoError(`unknown fixture "${q.fixture}" (known: ${Object.keys(fixtures).join(', ')})`);
  const match = (r: Row, f: Filter): boolean => {
    if ('any' in f) return f.any.some(x => match(r, x));
    if ('not' in f) return !match(r, f.not);
    if ('relation' in f) {
      const refs = (getField(r, f.relation) as EntityRef[] | null) ?? [];
      const to = f.to == null ? [] : Array.isArray(f.to) ? f.to : [f.to];
      return Array.isArray(refs) && (to.length ? refs.some(x => to.includes(x.id)) : refs.length > 0);
    }
    const v = getField(r, f.property);
    const op = f.op ?? 'eq';
    if (op === 'exists') return v != null;
    if (op === 'contains')
      return String(v ?? '')
        .toLowerCase()
        .includes(String(f.value).toLowerCase());
    if (op === 'eq') return v === f.value || String(v) === String(f.value);
    if (op === 'neq') return String(v) !== String(f.value);
    const a = toNumber(v as Scalar),
      b = toNumber(f.value as Scalar);
    if (a == null || b == null) return false;
    return op === 'gt' ? a > b : op === 'gte' ? a >= b : op === 'lt' ? a < b : a <= b;
  };
  let rows = all.filter(
    r =>
      (!q.types?.length || r.types.some(t => q.types!.includes(t.id))) &&
      (!q.ids?.length || q.ids.includes(r.id)) &&
      (q.where ?? []).every(f => match(r, f))
  );
  if (q.ids?.length && !q.sort) rows.sort((a, b) => q.ids!.indexOf(a.id) - q.ids!.indexOf(b.id));
  if (q.sort) {
    const k = q.sort.property,
      d = q.sort.direction === 'desc' ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      const x = getField(a, k),
        y = getField(b, k);
      const nx = toNumber(x as Scalar),
        ny = toNumber(y as Scalar);
      return d * (nx != null && ny != null ? nx - ny : String(x ?? '').localeCompare(String(y ?? '')));
    });
  }
  return rows.slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 50));
}

export class GeoError extends Error {}

const IMAGE_FILTER = { propertyId: { is: SystemIds.IMAGE_URL_PROPERTY } };

// Raw shapes of the ExplainerEntityFields selection (documents.tsx). The codegen types mask the
// fragment, so results are read through these instead.
type RawValue = {
  spaceId: string;
  propertyId: string;
  property: { name: string | null; dataTypeName: string | null } | null;
  text: string | null;
  integer: string | null;
  float: number | null;
  decimal: string | null;
  boolean: boolean | null;
  date: string | null;
  datetime: string | null;
  time: string | null;
  point: string | null;
};
type RawRelation = {
  spaceId: string;
  typeId: string;
  type: { name: string | null } | null;
  toEntity: { id: string; name: string | null; valuesList: { text: string | null }[] } | null;
};
type RawEntity = {
  id: string;
  name: string | null;
  description: string | null;
  spaceIds: string[] | null;
  types: EntityRef[];
  valuesList: RawValue[];
  relationsList: RawRelation[];
};

function scalarOf(v: RawValue): Scalar {
  if (v.integer != null) return Number(v.integer);
  if (v.float != null) return v.float;
  if (v.decimal != null) return Number(v.decimal);
  if (v.boolean != null) return v.boolean;
  if (v.date != null) return v.date.replace(/Z$/, '');
  if (v.datetime != null) return v.datetime;
  if (v.time != null) return v.time;
  if (v.point != null) return v.point;
  if (v.text != null) {
    // Some numeric properties are typed Text; leave them as text. Authors can coerce in Chart/Stat.
    return v.text;
  }
  return null;
}

const SKIP_VALUE_PROPS = new Set([SystemIds.NAME_PROPERTY, SystemIds.DESCRIPTION_PROPERTY]);

/** The space holding the most data on an entity; ties keep the API's spaceIds order. Never random. */
export function richestSpace(dataBySpace: Record<string, number>, spaceIds: string[]): string | undefined {
  const order = [...new Set([...spaceIds, ...Object.keys(dataBySpace)])];
  let best: string | undefined;
  for (const s of order) if (best === undefined || (dataBySpace[s] ?? 0) > (dataBySpace[best] ?? 0)) best = s;
  return best;
}

export function toRow(e: RawEntity, preferSpace?: string): Row {
  const values: Record<string, Scalar> = {};
  const valuesById: Record<string, Scalar> = {};
  const fieldNames: Record<string, string> = {};
  // How much data each space holds on this entity (values + relations, Types excluded).
  const dataBySpace: Record<string, number> = {};
  for (const v of e.valuesList)
    if (!SKIP_VALUE_PROPS.has(v.propertyId as never)) dataBySpace[v.spaceId] = (dataBySpace[v.spaceId] ?? 0) + 1;
  for (const r of e.relationsList)
    if (r.typeId !== SystemIds.TYPES_PROPERTY) dataBySpace[r.spaceId] = (dataBySpace[r.spaceId] ?? 0) + 1;
  const primarySpace = richestSpace(dataBySpace, e.spaceIds ?? []);
  // Prefer values from preferSpace, then from the space with the most data on this entity, then anything.
  const order = (s: string) => (s === preferSpace ? 0 : s === primarySpace ? 1 : 2);
  const vals = [...e.valuesList].sort((a, b) => order(a.spaceId) - order(b.spaceId));
  for (const v of vals) {
    if (SKIP_VALUE_PROPS.has(v.propertyId as never)) continue;
    if (v.propertyId in valuesById) continue;
    const s = scalarOf(v);
    valuesById[v.propertyId] = s;
    const name = v.property?.name ?? v.propertyId;
    fieldNames[v.propertyId] = name;
    if (!(name in values)) values[name] = s;
  }
  const relations: Record<string, EntityRef[]> = {};
  const relationsById: Record<string, EntityRef[]> = {};
  let image: string | undefined;
  const seen = new Set<string>();
  for (const r of e.relationsList) {
    if (!r.toEntity) continue;
    const dedupe = r.typeId + ':' + r.toEntity.id;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const ref = { id: r.toEntity.id, name: r.toEntity.name };
    (relationsById[r.typeId] ??= []).push(ref);
    (relations[r.type?.name ?? r.typeId] ??= []).push(ref);
    fieldNames[r.typeId] = r.type?.name ?? r.typeId;
    if (!image && (r.typeId === AVATAR_PROPERTY_ID || r.typeId === SystemIds.COVER_PROPERTY)) {
      image = imageUrl(r.toEntity.valuesList[0]?.text);
    }
  }
  return {
    id: e.id,
    name: e.name,
    description: e.description,
    image,
    spaceIds: e.spaceIds ?? [],
    dataBySpace,
    primarySpace: preferSpace ?? primarySpace,
    types: e.types.filter((t, i, a) => a.findIndex(x => x.id === t.id) === i),
    values,
    valuesById,
    relations,
    relationsById,
    fieldNames,
  };
}

// ---------------------------------------------------------------------------
// Query -> API filter

function idOrThrow(id: string, what: string): string {
  const n = normalizeId(id);
  if (!n) throw new GeoError(`Invalid ${what} id: "${id}" (expected 32 hex chars)`);
  return n;
}

function numericFilter(op: string, value: number) {
  const key = {
    gt: 'greaterThan',
    gte: 'greaterThanOrEqualTo',
    lt: 'lessThan',
    lte: 'lessThanOrEqualTo',
    eq: 'equalTo',
    neq: 'notEqualTo',
  }[op]!;
  const k = key === 'equalTo' ? 'is' : key === 'notEqualTo' ? 'isNot' : key;
  return {
    or: [
      { integer: { [k]: String(Math.trunc(value)) } },
      { float: { [k]: value } },
      { decimal: { [k]: String(value) } },
    ],
  };
}

function filterToApi(f: Filter): Record<string, unknown> {
  if ('any' in f) return { or: f.any.map(filterToApi) };
  if ('not' in f) return { not: filterToApi(f.not) };
  if ('relation' in f) {
    const rel: Record<string, unknown> = { typeId: { is: idOrThrow(f.relation, 'relation') } };
    const to = f.to == null ? [] : Array.isArray(f.to) ? f.to : [f.to];
    const ids = to.map(t => idOrThrow(t, 'entity'));
    if (f.direction === 'in') {
      if (ids.length) rel.fromEntityId = { in: ids };
      return { backlinks: { some: rel } };
    }
    if (ids.length) rel.toEntityId = { in: ids };
    return { relations: { some: rel } };
  }
  const op = f.op ?? 'eq';
  const prop = f.property;
  if (prop === 'name' || prop === 'description') {
    if (op === 'exists') return { [prop]: { isNull: false } };
    const s = String(f.value ?? '');
    if (op === 'contains') return { [prop]: { includesInsensitive: s } };
    if (op === 'neq') return { [prop]: { isNot: s } };
    return { [prop]: { is: s } };
  }
  const pid = idOrThrow(prop, 'property');
  const base: Record<string, unknown> = { propertyId: { is: pid } };
  if (op === 'exists') return { values: { some: base } };
  const v = f.value;
  if (op === 'contains') return { values: { some: { ...base, text: { includesInsensitive: String(v) } } } };
  if (typeof v === 'number') return { values: { some: { ...base, ...numericFilter(op, v) } } };
  if (typeof v === 'boolean') return { values: { some: { ...base, boolean: { is: v } } } };
  // strings: date/text comparison
  const s = String(v ?? '');
  const sop = {
    eq: 'is',
    neq: 'isNot',
    gt: 'greaterThan',
    gte: 'greaterThanOrEqualTo',
    lt: 'lessThan',
    lte: 'lessThanOrEqualTo',
  }[op]!;
  // A string may be a Date, Datetime or Text value; each lives in its own column and the others are null.
  const columns = [{ date: { [sop]: s } }, { datetime: { [sop]: s } }, { text: { [sop]: s } }];
  // `isNot` is true for a null column, so "not equal" must hold in every column.
  return { values: { some: { ...base, [op === 'neq' ? 'and' : 'or']: columns } } };
}

/** Most rows fetched to sort or page in the client (the API's page cap). */
const CLIENT_SORT_CAP = 1000;

const SORT_ENUMS: Record<string, string> = {
  createdAt: 'CREATED_AT',
  updatedAt: 'UPDATED_AT',
  id: 'ID',
};

export function queryToApi(q: Query) {
  const filters: Record<string, unknown>[] = [];
  for (const f of q.where ?? []) filters.push(filterToApi(f));
  if (q.ids?.length) filters.push({ id: { in: q.ids.map(i => idOrThrow(i, 'entity')) } });
  const types = (q.types ?? []).map(t => idOrThrow(t, 'type'));
  const spaces = [...(q.space ? [q.space] : []), ...(q.spaces ?? [])].map(s => idOrThrow(s, 'space'));
  const filter = filters.length === 0 ? undefined : filters.length === 1 ? filters[0] : { and: filters };
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 1000);
  return { types, spaces, filter, limit, offset: q.offset ?? 0 };
}

function scopedFilters(space?: string) {
  return space
    ? { valueFilter: { spaceId: { is: space } }, relationFilter: { spaceId: { is: space } } }
    : { valueFilter: {}, relationFilter: {} };
}

// ---------------------------------------------------------------------------
// Public API

const ALL_SPACES = { valueFilter: {}, relationFilter: {}, imageFilter: IMAGE_FILTER };

export function getProperty(id: string): Promise<PropertyInfo | null> {
  const pid = idOrThrow(id, 'property');
  return geoQuery(explainerPropertyQuery, { id: pid }).then(r =>
    r.property
      ? {
          id: r.property.id,
          name: r.property.name ?? null,
          dataType: r.property.dataTypeName ?? null,
          kind: r.property.dataTypeName === 'Relation' ? ('relation' as const) : ('value' as const),
        }
      : null
  );
}

export async function runQuery(q: Query): Promise<Row[]> {
  if (q.fixture) return runFixtureQuery(q);
  const { types, spaces, filter, limit, offset } = queryToApi(q);
  const space = spaces.length === 1 ? spaces[0] : undefined;
  const scoped = { ...scopedFilters(space), imageFilter: IMAGE_FILTER };
  const sort = q.sort;
  const dir = (sort?.direction ?? 'asc').toUpperCase();

  if (sort && !SORT_ENUMS[sort.property] && sort.property !== 'name') {
    // Server-side ordering by a property value.
    const pid = idOrThrow(sort.property, 'sort property');
    const prop = await getProperty(pid);
    if (!prop) throw new GeoError(`Sort property ${pid} not found`);
    const data = await geoQuery(explainerEntitiesOrderedQuery, {
      propertyId: pid,
      spaceIds: spaces.length ? spaces : null,
      typeIds: types.length ? types : null,
      dir: dir as never,
      dataType: prop.dataType ? prop.dataType.toUpperCase() : null,
      first: limit,
      offset,
      filter: (filter ?? null) as never,
      ...scoped,
    });
    return asRaw(data.entitiesOrderedByProperty).map(e => toRow(e, space));
  }

  let orderBy: string[] | null = null;
  if (sort) orderBy = sort.property === 'name' ? null : [`${SORT_ENUMS[sort.property]}_${dir}`];
  // The API cannot order by name or by a list of ids, so those fetch every match, sort, then page.
  const sortsByName = sort?.property === 'name';
  const sortsByIds = !sort && !!q.ids?.length;
  const sortsInClient = sortsByName || sortsByIds;
  const data = await geoQuery(explainerEntitiesQuery, {
    spaceId: space ?? null,
    spaceIds: spaces.length > 1 ? { in: spaces } : null,
    typeIds: types.length ? { in: types } : null,
    first: sortsByIds ? q.ids!.length : sortsByName ? CLIENT_SORT_CAP : limit,
    offset: sortsInClient ? 0 : offset,
    filter: (filter ?? null) as never,
    orderBy: orderBy as never,
    ...scoped,
  });
  const rows = asRaw(data.entities).map(e => toRow(e, space));
  if (!sortsInClient) return rows;
  if (sortsByName) {
    if (rows.length >= CLIENT_SORT_CAP)
      throw new GeoError(
        `sorting by name needs every match, and this query has ${CLIENT_SORT_CAP} or more: narrow it with types, space or where`
      );
    rows.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
    if (dir === 'DESC') rows.reverse();
  } else {
    const pos = new Map(q.ids!.map((id, i) => [normalizeId(id), i]));
    rows.sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
  }
  return rows.slice(offset, offset + limit);
}

/** The codegen types mask the fragment; the selection is ExplainerEntityFields, typed as RawEntity. */
function asRaw(list: unknown): RawEntity[] {
  return ((list as (RawEntity | null)[] | null) ?? []).filter((e): e is RawEntity => e != null);
}

/** Unscoped entities, one request per tick for every id asked for in it (at most 100 per request). */
const loadEntity = createBatchLoader<RawEntity | null>({
  maxBatchSize: 100,
  missing: () => null,
  fetchBatch: async ids => {
    const data = await geoQuery(explainerEntitiesQuery, {
      filter: { id: { in: ids } } as never,
      first: ids.length,
      ...ALL_SPACES,
    });
    return new Map(asRaw(data.entities).map(e => [e.id, e]));
  },
});

function cachedEntity(id: string): Promise<RawEntity | null> {
  return queryClient.fetchQuery({
    queryKey: ['explainer', 'entity', id],
    queryFn: () => loadEntity(id),
    staleTime: EXPLAINER_STALE_MS,
  });
}

export async function getEntity(id: string, space?: string): Promise<Row | null> {
  const eid = idOrThrow(id, 'entity');
  if (!space) {
    const e = await cachedEntity(eid);
    return e ? toRow(e) : null;
  }
  const sid = idOrThrow(space, 'space');
  const data = await geoQuery(explainerEntityQuery, { id: eid, ...scopedFilters(sid), imageFilter: IMAGE_FILTER });
  const e = asRaw([data.entity])[0];
  return e ? toRow(e, space) : null;
}

/** Several entities, batched. Missing ids are simply absent from the result map. */
export async function getEntities(ids: string[]): Promise<Map<string, Row>> {
  const norm = [...new Set(ids.map(i => idOrThrow(i, 'entity')))];
  const out = new Map<string, Row>();
  const found = await Promise.all(norm.map(cachedEntity));
  for (const e of found) if (e) out.set(e.id, toRow(e));
  return out;
}

/** Properties declared on a type (schema), via the type entity's "Properties" relations. */
export async function getTypeSchema(typeId: string): Promise<PropertyInfo[]> {
  const tid = idOrThrow(typeId, 'type');
  const data = await geoQuery(explainerTypeSchemaQuery, {
    id: tid,
    relationFilter: { typeId: { is: SystemIds.PROPERTIES } },
  });
  const ids = [
    ...new Set((data.entity?.relationsList ?? []).map(r => r?.toEntity?.id).filter((x): x is string => !!x)),
  ];
  const props = await Promise.all(ids.map(getProperty));
  return props.filter((p): p is PropertyInfo => p != null);
}

/** Properties a type's entities actually carry, from a sample, with fill rate and an example. */
export async function listTypeProperties(
  typeId: string,
  opts: { space?: string; sample?: number } = {}
): Promise<PropertyInfo[]> {
  const [rows, schema] = await Promise.all([
    runQuery({ types: [typeId], space: opts.space, limit: opts.sample ?? 100 }),
    getTypeSchema(typeId).catch(() => [] as PropertyInfo[]),
  ]);
  const stats = new Map<string, PropertyInfo & { count: number }>();
  for (const r of rows) {
    for (const [pid, v] of Object.entries(r.valuesById)) {
      const name = r.fieldNames[pid] ?? pid;
      const s = stats.get(pid) ?? {
        id: pid,
        name,
        dataType: null,
        kind: 'value' as const,
        count: 0,
        example: String(v).slice(0, 60),
      };
      s.count++;
      stats.set(pid, s);
    }
    for (const [pid, refs] of Object.entries(r.relationsById)) {
      const name = r.fieldNames[pid] ?? pid;
      const s = stats.get(pid) ?? {
        id: pid,
        name,
        dataType: 'Relation',
        kind: 'relation' as const,
        count: 0,
        example: refs
          .map(x => x.name)
          .slice(0, 3)
          .join(', '),
      };
      s.count++;
      stats.set(pid, s);
    }
  }
  await Promise.all(
    [...stats.values()]
      .filter(s => s.kind === 'value')
      .map(async s => {
        s.dataType = (await getProperty(s.id).catch(() => null))?.dataType ?? null;
      })
  );
  const out: PropertyInfo[] = [...stats.values()]
    .map(({ count, ...s }) => ({ ...s, fill: rows.length ? Math.round((count / rows.length) * 100) / 100 : 0 }))
    .sort((a, b) => (b.fill ?? 0) - (a.fill ?? 0));
  for (const p of schema) if (!stats.has(p.id)) out.push({ ...p, fill: 0 });
  return out;
}

// ---------------------------------------------------------------------------
// Linking API: spaces, claims, facts, cross-space search

export type SpaceInfo = {
  id: string;
  name: string | null;
  type: string | null;
  description: string | null;
  image?: string;
  pageId: string | null;
};

type RawSpace = { id: string; type: string | null; page: RawEntity | null; topic: { name: string | null } | null };

const loadSpace = createBatchLoader<SpaceInfo | null>({
  maxBatchSize: 100,
  missing: () => null,
  fetchBatch: async ids => {
    const data = await geoQuery(explainerSpacesQuery, {
      ids,
      valueFilter: {},
      relationFilter: { typeId: { in: [AVATAR_PROPERTY_ID, SystemIds.COVER_PROPERTY] } },
      imageFilter: IMAGE_FILTER,
    });
    const out = new Map<string, SpaceInfo | null>();
    for (const s of (data.spaces ?? []) as unknown as (RawSpace | null)[]) {
      if (!s) continue;
      const page = s.page ? toRow(s.page) : null;
      out.set(s.id, {
        id: s.id,
        // a space with no page or topic (a personal space never set up) still reads as a space, not an id
        name: page?.name ?? s.topic?.name ?? (s.type === 'PERSONAL' ? 'Unnamed personal space' : 'Unnamed space'),
        type: s.type,
        description: page?.description ?? null,
        image: page?.image,
        pageId: page?.id ?? null,
      });
    }
    return out;
  },
});

/** Batch-resolve spaces (name from the space's page/topic entity). Missing ids map to null. */
export async function getSpaces(ids: string[]): Promise<Map<string, SpaceInfo | null>> {
  const norm = [...new Set(ids.map(i => normalizeId(i)).filter((x): x is string => !!x))];
  const out = new Map<string, SpaceInfo | null>();
  await Promise.all(
    norm.map(async id =>
      out.set(
        id,
        await queryClient.fetchQuery({
          queryKey: ['explainer', 'space', id],
          queryFn: () => loadSpace(id),
          staleTime: EXPLAINER_STALE_MS,
        })
      )
    )
  );
  return out;
}

export async function getSpace(id: string): Promise<SpaceInfo | null> {
  return (await getSpaces([id])).get(idOrThrow(id, 'space')) ?? null;
}

const dedupe = (a: EntityRef[]) => a.filter((x, i) => a.findIndex(y => y.id === x.id) === i);

export const CLAIM_TYPE = '96f859efa1ca4b229372c86ad58b694b';

export type ClaimInfo = {
  id: string;
  statement: string | null;
  description: string | null;
  spaceIds: string[];
  isClaim: boolean;
  topics: EntityRef[];
  sources: EntityRef[];
  /** Outgoing "Supporting …" relations plus incoming ones from claims that support this. */
  supporting: EntityRef[];
  opposing: EntityRef[];
  /** Claims this one argues for / against (outgoing Supports / Opposes). */
  supports: EntityRef[];
  opposes: EntityRef[];
  row: Row;
};

/** Supports, Opposes, Quotes that support claims, Quotes that oppose claims (dashed: the API's UUID form). */
const STANCE_BACKLINK_TYPES = [
  '81faa4ad-afad-4009-b106-1374c1219f04',
  '71d1bcd5-f1cf-487f-b9a3-c7b1d53803eb',
  'f9eeaf9d-9eb7-41b1-ac5d-257c6e82e526',
  'fce6dc60-f4dc-3c07-c54b-3e8362ff21e6',
];

type RawBacklink = { type: { name: string | null } | null; fromEntity: { id: string; name: string | null } | null };

/** A claim (any entity works; isClaim says whether it has the Claim type). */
export async function getClaim(id: string): Promise<ClaimInfo | null> {
  const cid = idOrThrow(id, 'claim');
  const [row, back] = await Promise.all([
    getEntity(cid),
    // Only the stance relations: unfiltered, a busy claim's other backlinks (related claims, votes)
    // filled the page and cut its supporting and opposing lists short.
    geoQuery(explainerBacklinksQuery, { id: cid, filter: { typeId: { in: STANCE_BACKLINK_TYPES } } }).catch(() => ({
      entity: null,
    })),
  ]);
  if (!row) return null;
  const pick = (re: RegExp) =>
    Object.entries(row.relations)
      .filter(([k]) => re.test(k))
      .flatMap(([, v]) => v);
  const backs = ((back.entity?.backlinksList ?? []) as (RawBacklink | null)[]).filter((b): b is RawBacklink => !!b);
  const backPick = (re: RegExp) =>
    backs
      .filter(b => b.fromEntity && re.test(b.type?.name ?? ''))
      .map(b => ({ id: b.fromEntity!.id, name: b.fromEntity!.name }));
  return {
    id: row.id,
    statement: row.name,
    description: row.description ?? null,
    spaceIds: row.spaceIds,
    isClaim: row.types.some(t => t.id === CLAIM_TYPE),
    topics: pick(/^topics?$/i),
    sources: pick(/^sources?$/i),
    // outgoing "Supporting/Opposing arguments" + incoming "Supports"/"Opposes" and quote evidence
    supporting: dedupe([...pick(/^supporting/i), ...backPick(/^supports$|that support/i)]),
    opposing: dedupe([...pick(/^opposing/i), ...backPick(/^opposes$|that oppose/i)]),
    supports: pick(/^supports$/i),
    opposes: pick(/^opposes$/i),
    row,
  };
}

export type FactInfo = {
  entity: EntityRef;
  property: { id: string; name: string | null; dataType: string | null };
  /** Space the value was read from (requested space if it has one, else the first space that does). */
  spaceId: string | null;
  kind: 'value' | 'relation';
  value: Scalar | EntityRef[];
  unit?: string | null;
  /** The same property in every space that has it (provenance / disagreement). */
  bySpace: { spaceId: string; value: Scalar | EntityRef[] }[];
};

type RawFactEntity = Omit<RawEntity, 'types' | 'valuesList'> & { valuesList: (RawValue & { unit?: string | null })[] };

/** One property value or relation of one entity, optionally from a given space. Null if the entity is missing. */
export async function getFact(entityId: string, propertyId: string, spaceId?: string): Promise<FactInfo | null> {
  const eid = idOrThrow(entityId, 'entity');
  const pid = idOrThrow(propertyId, 'property');
  const sid = spaceId ? idOrThrow(spaceId, 'space') : undefined;
  const [data, prop] = await Promise.all([
    geoQuery(explainerFactQuery, {
      id: eid,
      valueFilter: { propertyId: { is: pid } },
      relationFilter: { typeId: { is: pid } },
      imageFilter: IMAGE_FILTER,
    }),
    getProperty(pid).catch(() => null),
  ]);
  const e = data.entity as unknown as RawFactEntity | null;
  if (!e) return null;
  const vals = (e.valuesList ?? []).filter(Boolean);
  const rels = (e.relationsList ?? []).filter(Boolean);
  const bySpace: FactInfo['bySpace'] = [];
  let kind: 'value' | 'relation' = 'value';
  if (vals.length) {
    for (const v of vals) bySpace.push({ spaceId: v.spaceId, value: scalarOf(v) });
  } else if (rels.length) {
    kind = 'relation';
    const m = new Map<string, EntityRef[]>();
    for (const r of rels) {
      if (!r.toEntity) continue;
      const list = m.get(r.spaceId) ?? m.set(r.spaceId, []).get(r.spaceId)!;
      // relation lists can hold duplicates
      if (!list.some(x => x.id === r.toEntity!.id)) list.push({ id: r.toEntity.id, name: r.toEntity.name });
    }
    for (const [s, v] of m) bySpace.push({ spaceId: s, value: v });
  }
  const chosen =
    (sid && bySpace.find(b => b.spaceId === sid)) || bySpace.find(b => b.spaceId === e.spaceIds?.[0]) || bySpace[0];
  const unit = kind === 'value' ? (vals.find(v => v.spaceId === chosen?.spaceId)?.unit ?? null) : null;
  return {
    entity: { id: e.id, name: e.name },
    property: {
      id: pid,
      name: prop?.name ?? vals[0]?.property?.name ?? rels[0]?.type?.name ?? null,
      dataType: prop?.dataType ?? null,
    },
    spaceId: chosen?.spaceId ?? null,
    kind: prop?.dataType === 'Relation' ? 'relation' : kind,
    value: chosen?.value ?? null,
    unit,
    bySpace,
  };
}

export type SearchResult = {
  id: string;
  name: string | null;
  description: string | null;
  types: EntityRef[];
  spaceIds: string[];
  /** Spaces this entity lives in, with names — pick one for provenance. */
  spaces: { id: string; name: string | null }[];
};

type RawSearchHit = Omit<SearchResult, 'spaces' | 'spaceIds'> & { spaceIds: string[] | null };

/** Cross-space search. Each hit says which spaces it lives in. */
export async function searchEntities(
  text: string,
  opts: { typeId?: string; spaceId?: string; limit?: number } = {}
): Promise<SearchResult[]> {
  const filter = opts.typeId ? { typeIds: { anyEqualTo: idOrThrow(opts.typeId, 'type') } } : null;
  const data = await geoQuery(explainerSearchQuery, {
    q: text,
    spaceId: opts.spaceId ? idOrThrow(opts.spaceId, 'space') : null,
    first: opts.limit ?? 10,
    filter: filter as never,
  });
  const hits = ((data.search ?? []) as unknown as (RawSearchHit | null)[]).filter((h): h is RawSearchHit => !!h);
  const spaces = await getSpaces(hits.flatMap(h => h.spaceIds ?? [])).catch(() => new Map<string, SpaceInfo | null>());
  return hits.map(h => {
    const types = (h.types ?? []).filter((t, i, a) => a.findIndex(x => x.id === t.id) === i);
    return {
      ...h,
      types,
      spaceIds: h.spaceIds ?? [],
      spaces: (h.spaceIds ?? []).map(id => ({ id, name: spaces.get(id)?.name ?? null })),
    };
  });
}

/** Search spaces by name (spaces are found via their page/topic entity). */
export async function searchSpaces(text: string, limit = 10): Promise<SpaceInfo[]> {
  const data = await geoQuery(explainerSearchSpacesQuery, { q: text, first: limit });
  const m = await getSpaces((data.spaces ?? []).map(s => s?.id).filter((x): x is string => !!x));
  return [...m.values()].filter((s): s is SpaceInfo => s != null);
}

/** Relation, backlink and value counts per entity (for "which namesake is richer"). */
export async function getEntityCounts(
  ids: string[]
): Promise<Map<string, { relations: number; backlinks: number; values: number }>> {
  const out = new Map<string, { relations: number; backlinks: number; values: number }>();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const data = await geoQuery(explainerEntityCountsQuery, { ids: chunk, first: chunk.length });
    for (const e of data.entities ?? []) {
      if (!e) continue;
      out.set(e.id, {
        relations: e.relations?.totalCount ?? 0,
        backlinks: e.backlinks?.totalCount ?? 0,
        values: e.values?.totalCount ?? 0,
      });
    }
  }
  for (const id of ids) if (!out.has(id)) out.set(id, { relations: 0, backlinks: 0, values: 0 });
  return out;
}
