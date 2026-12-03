/**
 * Format-neutral query + row types. Every authoring format compiles its query syntax to `Query`.
 *
 * Mapping to the geogenesis data-block WhereCondition (apps/web/core/blocks/data/filter-state-to-where.ts):
 *   space / spaces        -> `spaces: [{ equals }]`               (API: spaceId / spaceIds args)
 *   types                 -> `types: [{ id: { equals } }]`        (API: typeIds arg, OR across types)
 *   where {property,..}   -> `values: [{ propertyId, value }]`    (API: filter.values.some)
 *   where {property:name} -> `name: { contains }`                 (API: filter.name)
 *   where {relation, to}  -> `relations: [{ typeOf, toEntity }]`  (API: filter.relations.some)
 *   where {relation, from, direction:'in'} -> `backlinks: [...]`  (API: filter.backlinks.some)
 * All `where` filters are ANDed. Use `any` for an OR group.
 */

export type Scalar = string | number | boolean | null;

export type CompareOp = 'eq' | 'neq' | 'contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'exists';

export type ValueFilter = {
  /** Property id, or the literal 'name' / 'description'. */
  property: string;
  op?: CompareOp; // default 'eq' (or 'contains' for text when value is a string and op omitted? no: 'eq')
  value?: Scalar;
};

export type RelationFilter = {
  /** Relation type (property) id, e.g. the "Authors" property id. */
  relation: string;
  /** Target entity id(s). Omit to require "has any relation of this type". Multiple ids = OR. */
  to?: string | string[];
  /** 'out' (default): this entity -> to. 'in': backlink, `to` -> this entity. */
  direction?: 'out' | 'in';
};

export type Filter = ValueFilter | RelationFilter | { any: Filter[] } | { not: Filter };

export type Sort = {
  /** Property id, or 'name' / 'createdAt' / 'updatedAt'. */
  property: string;
  direction?: 'asc' | 'desc';
};

export type Query = {
  /** FIXTURE DATA: evaluate locally over a bundled fixture dataset instead of Geo (see src/geo/fixtures.ts). */
  fixture?: string;
  /** Scope to one space (values/relations are also read from this space when set). */
  space?: string;
  spaces?: string[];
  /** Entity type ids; an entity matching any of them is included. */
  types?: string[];
  /** Explicit entity ids (fetch these entities, in this order unless sort given). */
  ids?: string[];
  /** Filters, ANDed. */
  where?: Filter[];
  sort?: Sort;
  /** Default 50, max 1000. */
  limit?: number;
  offset?: number;
};

export type EntityRef = { id: string; name: string | null };

export type Row = {
  id: string;
  name: string | null;
  description?: string | null;
  /** Resolved http(s) image url from Avatar / Cover relation, if any. */
  image?: string;
  spaceIds: string[];
  /** values + relations per space (for provenance: which space knows most about this entity). */
  dataBySpace?: Record<string, number>;
  /** Scoped query space if any, else the space with the most data on this entity. */
  primarySpace?: string;
  types: EntityRef[];
  /** Keyed by property NAME (human readable). Numbers are JS numbers. Dates stay ISO strings. */
  values: Record<string, Scalar>;
  /** Same values keyed by property id. */
  valuesById: Record<string, Scalar>;
  /** Keyed by relation type NAME, e.g. relations.Authors = [{id,name}] */
  relations: Record<string, EntityRef[]>;
  relationsById: Record<string, EntityRef[]>;
  /** property/relation id -> name, for every key in valuesById / relationsById. */
  fieldNames: Record<string, string>;
};

export type PropertyInfo = {
  id: string;
  name: string | null;
  dataType: string | null; // Text, Integer, Float, Decimal, Date, Datetime, Boolean, Point, Relation...
  /** Fraction of sampled entities that carry this property (only for observed properties). */
  fill?: number;
  /** Example value or related entity names. */
  example?: string;
  kind: 'value' | 'relation';
};
