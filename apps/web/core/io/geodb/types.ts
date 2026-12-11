/**
 * Typed client contracts for the Geo Knowledge (GeoDB) HTTP API.
 *
 * Mirrors the JSON shapes returned by `/api/spaces/:spaceId/screen`, `/rows`, `/entity`,
 * `/spatial-buckets`, and `/api/search` without pulling server transport code into the bundle.
 */

export type GeoJson = null | string | number | boolean | GeoJson[] | { [key: string]: GeoJson };

export interface GeoCell {
  type: string;
  valueType?: string;
  kind?: string;
  id?: string;
  name?: string;
  nameResolved?: boolean;
  valuesLimited?: boolean;
  value?: GeoJson;
  items?: GeoCell[];
  [key: string]: GeoJson | GeoCell[] | undefined;
}

export interface GeoSourceVersion {
  space: string;
  version: string;
  sequence?: string;
}

export interface GeoPropertyColumn {
  id: string;
  name: string;
  selection?: 'scalar' | 'entity';
  valueType?: string;
  targetTypes?: string[];
  subPropertyOf?: string[];
  renderAs?: string;
  inverseName?: string;
}

export interface GeoPublicType {
  id: string;
  name: string;
  properties: string[];
  subtypeOf?: string[];
  members?: number;
  membersPartial?: boolean;
  sourceSpaces?: string[];
  sourceTypeIds?: Record<string, string>;
}

export interface GeoSubspaceScopeItem {
  id: string;
  name: string;
  depth: number;
}

export interface GeoPublicSpaceSummary {
  id: string;
  name: string;
  kind?: string;
  storeId?: string;
  storeName?: string;
  parentId?: string | null;
  hierarchyRank?: number | null;
  reading?: string | null;
}

export interface GeoSpaceSchema {
  storeId: string;
  space: string;
  spaceName?: string;
  mode: 'types';
  reading: string | null;
  versions: GeoSourceVersion[];
  types: GeoPublicType[];
  properties: GeoPropertyColumn[];
  membershipProperty: string;
  catalogComplete?: boolean;
  countsComplete?: boolean;
  subspaceScope?: {
    mode: 'subspaces';
    spaces: GeoSubspaceScopeItem[];
  };
}

export interface GeoTableRow {
  entityId: string;
  cells: Record<string, GeoCell>;
}

export interface GeoTablePage {
  storeId?: string;
  space?: string;
  typeId?: string;
  reading?: string;
  rows: GeoTableRow[];
  cursor?: string | null;
  hasMore?: boolean;
}

export interface GeoPublicScreen {
  schema: GeoSpaceSchema;
  initialPage: GeoTablePage | null;
  initialTypeId: string | null;
  initialProperties: string[];
}

export interface GeoSearchResult {
  id: string;
  name: string;
  storeId: string;
  space: string;
  spaceName: string;
  reading: string;
  versions: GeoSourceVersion[];
  score?: number;
  types?: { id: string; name?: string }[];
  typeName?: string;
  description?: string;
  imageUrl?: string;
}

export interface GeoSearchResponse {
  query: string;
  results: GeoSearchResult[];
  complete: boolean;
  hasMore: boolean;
}

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface GeoEntityRef {
  id: string;
  name: string | null;
}

export interface GeoSpatialBucket {
  tile: string;
  count: number;
  lon: number;
  lat: number;
}

export interface GeoSpatialBucketsResponse {
  supported: boolean;
  reading?: string;
  buckets?: GeoSpatialBucket[];
}

export interface GeoEntitySource {
  spaceId: string;
  spaceName: string;
  reading?: string;
  statementCount: number;
  isHome?: boolean;
}

export interface GeoEntityBacklink {
  entityId: string;
  name?: string;
  property: string;
  propertyName?: string;
  spaceId?: string;
}

export interface GeoEntityResponse extends GeoTablePage {
  entitySources?: GeoEntitySource[];
  propertyNames?: Record<string, string>;
  backlinks?: GeoEntityBacklink[];
  complete?: boolean;
}

