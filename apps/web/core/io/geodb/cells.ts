import { getImagePath } from '~/core/utils/utils';

import type { GeoCell, GeoEntityRef, GeoEntityResponse, GeoPoint, GeoTableRow } from './types';

/**
 * Merges statement-per-row `/api/spaces/:spaceId/entity` responses into a single `GeoTableRow`
 * with deduplicated list cells so every scalar/entity/point extractor works uniformly.
 */
export function collapseEntityResponseToRow(entityId: string, response: GeoEntityResponse): GeoTableRow {
  const byProp = new Map<string, GeoCell[]>();
  const seenKeys = new Map<string, Set<string>>();

  for (const row of response.rows ?? []) {
    for (const [propId, rawCell] of Object.entries(row.cells ?? {})) {
      let bucket = byProp.get(propId);
      let seen = seenKeys.get(propId);
      if (!bucket) {
        bucket = [];
        byProp.set(propId, bucket);
      }
      if (!seen) {
        seen = new Set<string>();
        seenKeys.set(propId, seen);
      }
      for (const item of cellItems(rawCell)) {
        const key =
          item.type === 'entity'
            ? `e:${item.id ?? ''}`
            : `v:${item.valueType ?? ''}:${JSON.stringify(item.value ?? null)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        bucket.push(item);
      }
    }
  }

  const cells: Record<string, GeoCell> = {};
  for (const [propId, items] of byProp.entries()) {
    cells[propId] = { type: 'list', items };
  }
  return { entityId, cells };
}

/** Unwraps a GeoDB list or scalar cell into concrete leaf cells. */
export function cellItems(cell: GeoCell | undefined): GeoCell[] {
  if (!cell) return [];
  if (cell.type === 'list' && Array.isArray(cell.items)) {
    return cell.items.filter(item => item && item.type !== 'none');
  }
  return cell.type === 'none' ? [] : [cell];
}

/** Reads all non-empty string values from a row property. */
export function cellTexts(row: GeoTableRow, propertyId: string): string[] {
  const out: string[] = [];
  for (const item of cellItems(row.cells[propertyId])) {
    if (item.type === 'value' && typeof item.value === 'string') {
      const trimmed = item.value.trim();
      if (trimmed) out.push(trimmed);
    } else if (item.type === 'entity' && typeof item.name === 'string') {
      const trimmed = item.name.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

/** Reads the first non-empty string value from a row property. */
export function cellText(row: GeoTableRow, propertyId: string): string | null {
  return cellTexts(row, propertyId)[0] ?? null;
}

/** Reads a numeric (integer or decimal) value from a row property. */
export function cellNumber(row: GeoTableRow, propertyId: string): number | null {
  for (const item of cellItems(row.cells[propertyId])) {
    if (item.type !== 'value') continue;
    if (typeof item.value === 'number' && Number.isFinite(item.value)) {
      return item.value;
    }
    if (typeof item.value === 'string') {
      const parsed = Number(item.value.trim());
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

/** Reads a boolean value from a row property. */
export function cellBoolean(row: GeoTableRow, propertyId: string): boolean | null {
  for (const item of cellItems(row.cells[propertyId])) {
    if (item.type !== 'value') continue;
    if (typeof item.value === 'boolean') return item.value;
    if (typeof item.value === 'string') {
      const lower = item.value.trim().toLowerCase();
      if (lower === 'true' || lower === '1') return true;
      if (lower === 'false' || lower === '0') return false;
    }
  }
  return null;
}

/** Reads all referenced entities (`{ id, name }`) from a row property. */
export function cellEntities(row: GeoTableRow, propertyId: string): GeoEntityRef[] {
  const out: GeoEntityRef[] = [];
  const seen = new Set<string>();
  for (const item of cellItems(row.cells[propertyId])) {
    if (item.type === 'entity' && typeof item.id === 'string' && item.id.length > 0) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push({
        id: item.id,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : null,
      });
    }
  }
  return out;
}

/** Reads the first referenced entity from a row property. */
export function cellEntity(row: GeoTableRow, propertyId: string): GeoEntityRef | null {
  return cellEntities(row, propertyId)[0] ?? null;
}

/**
 * Parses a GeoDB `point` cell into `{ lat, lon }`.
 *
 * GeoDB encodes `Point` values in `lon, lat` order (e.g. `"44.42415, 32.522907"` for Babylon, Iraq).
 */
export function parseGeoDbPoint(raw: string): GeoPoint | null {
  const match = raw.trim().match(/^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const lon = Number(match[1]);
  const lat = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

/** Reads the first valid `Point` coordinate from a row property. */
export function cellPoint(row: GeoTableRow, propertyId: string): GeoPoint | null {
  for (const item of cellItems(row.cells[propertyId])) {
    if (item.type !== 'value') continue;
    if (typeof item.value === 'string') {
      const parsed = parseGeoDbPoint(item.value);
      if (parsed) return parsed;
    }
  }
  return null;
}

const IMAGE_FILENAME_RE = /^[^/\\]+\.(?:jpe?g|png|webp|gif|avif|tiff?)$/i;
const NON_PHOTO_IMAGE_RE =
  /(?:\.svg(?:\.png)?(?:[?#]|$)|(?:^|[/_-])(?:flag_of|coat_of_arms|locator|location_map|pat_map|_in_[a-z]+\.))/i;
const WIKIMEDIA_HOST_RE = /^https?:\/\/(?:commons|upload|thumb)\.wikimedia\.org\//i;

/**
 * Resolves an image property value from GeoDB into a directly loadable browser URL.
 *
 * Handles:
 * - Filters out SVG/locator map diagrams so photo cards stay photographic
 * - Routes Wikimedia URLs through `/api/geodb/image` for reliable User-Agent & caching
 * - Passes other `https://` URLs through and resolves `ipfs://` via Geo's gateway
 * - Converts bare Wikimedia Commons filenames (e.g. `"Eiffel Tower.jpg"`) into thumb URLs
 */
export function resolveKnowledgeImageUrl(raw: string | null | undefined, width = 640): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (NON_PHOTO_IMAGE_RE.test(trimmed)) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    if (WIKIMEDIA_HOST_RE.test(trimmed)) {
      // The image proxy is https-only; Wikimedia serves every file over https.
      const secure = trimmed.replace(/^http:/i, 'https:');
      return `/api/geodb/image?url=${encodeURIComponent(secure)}`;
    }
    return trimmed;
  }
  if (trimmed.startsWith('ipfs://')) {
    return getImagePath(trimmed);
  }
  if (IMAGE_FILENAME_RE.test(trimmed)) {
    const normalized = trimmed.replace(/\s+/g, '_');
    const commonsUrl = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(normalized)}?width=${width}`;
    return `/api/geodb/image?url=${encodeURIComponent(commonsUrl)}`;
  }
  return null;
}
