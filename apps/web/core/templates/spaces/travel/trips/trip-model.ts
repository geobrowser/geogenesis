import type { GeoPoint } from '~/core/io/geodb';
import type { SpaceCollection, SpaceCollectionItemBase } from '~/core/templates/space-app/space-collections-store';

import type { TravelEntityDetailModel } from '../entity-models';
import type { TravelPlaceCardModel, TravelPlaceKind } from '../models';

/** Trip types and pure helpers, shared by the browser store and the server repository. */

export type TravelTripCategory = 'destination' | 'attraction' | 'hotel' | 'restaurant' | 'other';

export interface TravelTripItem extends SpaceCollectionItemBase {
  readonly kind: TravelPlaceKind | 'guide' | 'transit';
  readonly category: TravelTripCategory;
  readonly imageUrl: string | null;
  readonly country: string | null;
  readonly cityName: string | null;
  readonly neighborhood: string | null;
  readonly coordinates: GeoPoint | null;
  readonly priceTier: string | null;
  readonly michelinStars: number | null;
  readonly bestTimeToVisit: string | null;
}

export type TravelTrip = SpaceCollection<TravelTripItem>;

export const TRIP_NAME_MAX = 80;
export const TRIP_ITEMS_MAX = 128;
/** Trips per person; the workspace read returns at most 128 (4 pages of 32). */
export const TRIPS_MAX = 100;

const ITEM_KINDS: ReadonlySet<string> = new Set([
  'destination',
  'region',
  'attraction',
  'restaurant',
  'hotel',
  'cafe',
  'bar',
  'guide',
  'transit',
]);
const HEX32 = /^[0-9a-f]{32}$/;

export function categoryForKind(kind: TravelTripItem['kind']): TravelTripCategory {
  if (kind === 'destination' || kind === 'region') return 'destination';
  if (kind === 'attraction') return 'attraction';
  if (kind === 'hotel') return 'hotel';
  if (kind === 'restaurant' || kind === 'cafe' || kind === 'bar') return 'restaurant';
  return 'other';
}

/** A fresh trip id: a UUIDv4 as 32 lowercase hex digits, the form a GeoDB entity id takes. */
export function newTripId(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

/** Whether `id` can name a trip entity in a workspace (local trips may carry older `trip_…` ids). */
export function isWorkspaceTripId(id: string): boolean {
  return HEX32.test(id) && id[12] === '4' && '89ab'.includes(id[16]!);
}

export function normalizeTripName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > TRIP_NAME_MAX || /\p{Cc}/u.test(trimmed)) return null;
  return trimmed;
}

/** A display text within `max` characters, control characters shown as spaces; else null. */
const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length <= max ? value.replace(/\p{Cc}/gu, ' ') : null;

/** A stored or received trip item, or null when it lacks the shape. Display fields are a save-time snapshot. */
export function parseTripItem(value: unknown): TravelTripItem | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  // Identity fields are refused when malformed; display fields are cleaned.
  const id = typeof v.id === 'string' && /^[\x21-\x7e]{1,64}$/.test(v.id) ? v.id : null;
  const spaceId = typeof v.spaceId === 'string' && /^[0-9a-f]{32}$/.test(v.spaceId) ? v.spaceId : null;
  const name = text(v.name, 300);
  const kind = typeof v.kind === 'string' ? v.kind : null;
  if (!id || !spaceId || !name || !kind || !ITEM_KINDS.has(kind)) return null;
  const itemKind = kind as TravelTripItem['kind'];
  const coords = v.coordinates as Record<string, unknown> | null | undefined;
  const coordinates =
    coords && typeof coords.lat === 'number' && typeof coords.lon === 'number'
      ? { lat: coords.lat, lon: coords.lon }
      : null;
  return {
    id,
    spaceId,
    name,
    kind: itemKind,
    category: categoryForKind(itemKind),
    imageUrl: text(v.imageUrl, 2048),
    country: text(v.country, 200),
    cityName: text(v.cityName, 200),
    neighborhood: text(v.neighborhood, 200),
    coordinates,
    priceTier: text(v.priceTier, 16),
    michelinStars: typeof v.michelinStars === 'number' && Number.isFinite(v.michelinStars) ? v.michelinStars : null,
    bestTimeToVisit: text(v.bestTimeToVisit, 200),
    addedAt: text(v.addedAt, 40) ?? new Date(0).toISOString(),
  };
}

export function tripItemFromPlaceCard(item: TravelPlaceCardModel): TravelTripItem {
  return {
    id: item.id,
    spaceId: item.spaceId,
    name: item.name,
    kind: item.kind,
    category: categoryForKind(item.kind),
    imageUrl: item.imageUrl,
    country: item.country,
    cityName: item.cityName,
    neighborhood: item.neighborhood,
    coordinates: item.coordinates,
    priceTier: item.priceTier,
    michelinStars: item.michelinStars,
    bestTimeToVisit: item.bestTimeToVisit,
    addedAt: new Date().toISOString(),
  };
}

export function tripItemFromEntityDetail(model: TravelEntityDetailModel): TravelTripItem {
  const kind: TravelTripItem['kind'] =
    model.archetype === 'venue'
      ? (model.venueKind ?? 'restaurant')
      : model.archetype === 'attraction'
        ? 'attraction'
        : model.archetype === 'travel-guide'
          ? 'guide'
          : model.archetype === 'transit'
            ? 'transit'
            : model.types.some(t => t.name === 'TravelRegion')
              ? 'region'
              : 'destination';

  return {
    id: model.id,
    spaceId: model.spaceId,
    name: model.name,
    kind,
    category: categoryForKind(kind),
    imageUrl: model.imageUrl,
    country: model.country?.name ?? null,
    cityName: model.cityContext?.name ?? null,
    neighborhood: model.neighborhood,
    coordinates: model.coordinates,
    priceTier: model.priceTier,
    michelinStars: model.michelinStars,
    bestTimeToVisit: model.bestTimeToVisit,
    addedAt: new Date().toISOString(),
  };
}
