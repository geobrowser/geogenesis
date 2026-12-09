import type { GeoPoint } from '~/core/io/geodb';

export type TravelHomeTabId =
  'discover' | 'destinations' | 'attractions' | 'eat-and-stay' | 'map' | 'transit' | 'trips';

export type TravelPlaceKind = 'destination' | 'region' | 'attraction' | 'restaurant' | 'hotel' | 'cafe' | 'bar';

export interface TravelPlaceCardModel {
  readonly id: string;
  readonly spaceId: string;
  readonly name: string;
  readonly description: string | null;
  readonly kind: TravelPlaceKind;
  readonly imageUrl: string | null;
  readonly coordinates: GeoPoint | null;
  readonly country: string | null;
  readonly cityName: string | null;
  readonly neighborhood: string | null;
  readonly bestTimeToVisit: string | null;
  readonly tripDurationDays: number | null;
  readonly annualVisitors: number | null;
  readonly isUnesco: boolean;
  readonly wikipediaPageviews: number | null;
  readonly nearestAirport: string | null;
  readonly cuisine: string | null;
  readonly priceTier: string | null;
  readonly michelinStars: number | null;
  readonly starRating: number | null;
  readonly openingHours: string | null;
  readonly admissionFee: string | null;
  readonly bookingUrl: string | null;
}

export interface TravelCarrierRowModel {
  readonly id: string;
  readonly spaceId: string;
  readonly name: string;
  readonly kind: 'airport' | 'airline';
  readonly code: string | null;
  readonly secondaryCode: string | null;
  readonly country: string | null;
  readonly description: string | null;
  readonly coordinates: GeoPoint | null;
  readonly imageUrl: string | null;
}

export interface TravelFlagshipCityModel {
  readonly slug: string;
  readonly spaceId: string;
  readonly name: string;
  readonly country: string;
  readonly tagline: string;
  readonly bestTimeToVisit: string;
  readonly coordinates: GeoPoint;
  readonly imageUrl: string;
}

export interface TravelMapPinModel {
  readonly id: string;
  readonly spaceId: string;
  readonly name: string;
  readonly kind: TravelPlaceKind | 'city' | 'airport';
  readonly lat: number;
  readonly lon: number;
  readonly subtitle?: string;
  readonly imageUrl?: string | null;
  readonly country?: string | null;
  readonly isUnesco?: boolean;
}

/** Counts for badges and share text; a field is absent unless GeoDB gave a complete, positive count. */
export interface TravelSpaceStatsModel {
  readonly destinations?: number;
  readonly attractions?: number;
  readonly regions?: number;
  readonly airports?: number;
  readonly airlines?: number;
  readonly flightRoutes?: number;
  readonly flagshipCities?: number;
}

/** A shelf's data, `failed` when its GeoDB call failed. A shelf that loaded empty is not failed. */
export interface TravelShelf<T> {
  readonly data: T;
  readonly failed: boolean;
}

/** One page of places, with what GeoDB needs to continue it. */
export interface TravelPlacePage {
  readonly items: readonly TravelPlaceCardModel[];
  readonly cursor: string | null;
  /** GeoDB requires the first page's reading on every continuation. */
  readonly reading: string | null;
}

/** What each home shelf resolves to. None of them reject. */
export interface TravelHomeShelfData {
  /** Null when the space's counts didn't load. */
  readonly stats: TravelSpaceStatsModel | null;
  /** Falls back to the static city list, so it never fails. */
  readonly cities: readonly TravelFlagshipCityModel[];
  readonly destinations: TravelShelf<TravelPlacePage>;
  readonly regions: TravelShelf<readonly TravelPlaceCardModel[]>;
  readonly attractions: TravelShelf<TravelPlacePage>;
  readonly dining: TravelShelf<readonly TravelPlaceCardModel[]>;
  readonly stays: TravelShelf<readonly TravelPlaceCardModel[]>;
  readonly airports: TravelShelf<readonly TravelCarrierRowModel[]>;
  readonly airlines: TravelShelf<readonly TravelCarrierRowModel[]>;
  readonly mapPins: readonly TravelMapPinModel[];
}

export type TravelHomeShelfId = keyof TravelHomeShelfData;

/** Shelves started on the server, streamed to the client. Only the active tab's are present. */
export type TravelHomeShelves = {
  readonly [K in TravelHomeShelfId]?: Promise<TravelHomeShelfData[K]>;
};
