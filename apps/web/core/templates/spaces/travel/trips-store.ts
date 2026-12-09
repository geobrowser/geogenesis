'use client';

import type { GeoPoint } from '~/core/io/geodb';
import {
  createSpaceCollectionStore,
  type SpaceCollection,
  type SpaceCollectionItemBase,
} from '~/core/templates/space-app';

import type { TravelEntityDetailModel } from './entity-models';
import type { TravelPlaceCardModel, TravelPlaceKind } from './models';
import { trackTravelPlaceAddedToTrip, trackTravelTripCreated } from './travel-analytics';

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

const tripStore = createSpaceCollectionStore<TravelTripItem>({
  storageKey: 'geo.travel.trips.v1',
  idPrefix: 'trip',
});

export function categoryForKind(kind: TravelTripItem['kind']): TravelTripCategory {
  if (kind === 'destination' || kind === 'region') return 'destination';
  if (kind === 'attraction') return 'attraction';
  if (kind === 'hotel') return 'hotel';
  if (kind === 'restaurant' || kind === 'cafe' || kind === 'bar') return 'restaurant';
  return 'other';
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

export function createTravelTrip(input: {
  name: string;
  dates?: string;
  notes?: string;
  initialItem?: TravelTripItem;
}): TravelTrip | null {
  if (!input.name.trim()) return null;
  const trip = tripStore.create(input);
  trackTravelTripCreated(Boolean(input.initialItem));
  if (input.initialItem) trackTravelPlaceAddedToTrip(input.initialItem.kind);
  return trip;
}

export function updateTravelTrip(
  tripId: string,
  patch: { name?: string; dates?: string | null; notes?: string | null }
): void {
  tripStore.update(tripId, patch);
}

export function deleteTravelTrip(tripId: string): void {
  tripStore.remove(tripId);
}

export function toggleItemInTravelTrip(tripId: string, item: TravelTripItem): boolean {
  const added = tripStore.toggleItem(tripId, item);
  if (added) trackTravelPlaceAddedToTrip(item.kind);
  return added;
}

export function removeItemFromTravelTrip(tripId: string, itemId: string): void {
  tripStore.removeItem(tripId, itemId);
}

export function useTravelTrips(): readonly TravelTrip[] {
  return tripStore.useCollections();
}

export function resetTravelTripsForTests(): void {
  tripStore.reset();
}
