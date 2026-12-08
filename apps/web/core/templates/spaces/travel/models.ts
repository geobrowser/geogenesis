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

export interface TravelSpaceStatsModel {
  readonly destinations: number;
  readonly attractions: number;
  readonly regions: number;
  readonly airports: number;
  readonly airlines: number;
  readonly flightRoutes: number;
  readonly flagshipCities: number;
}

/** Home data that comes from its own GeoDB call, so it can fail on its own. */
export type TravelHomeShelfId =
  'stats' | 'cities' | 'destinations' | 'regions' | 'attractions' | 'airports' | 'airlines' | 'dining' | 'stays';

export interface TravelSpaceHomeModel {
  readonly spaceId: string;
  readonly spaceName: string;
  readonly reading: string | null;
  readonly stats: TravelSpaceStatsModel;
  readonly destinations: readonly TravelPlaceCardModel[];
  readonly destinationsCursor: string | null;
  /** GeoDB requires the first page's reading on every continuation. */
  readonly destinationsReading: string | null;
  readonly travelRegions: readonly TravelPlaceCardModel[];
  readonly attractions: readonly TravelPlaceCardModel[];
  readonly attractionsCursor: string | null;
  readonly attractionsReading: string | null;
  readonly flagshipCities: readonly TravelFlagshipCityModel[];
  readonly featuredDining: readonly TravelPlaceCardModel[];
  readonly featuredStays: readonly TravelPlaceCardModel[];
  readonly airports: readonly TravelCarrierRowModel[];
  readonly airlines: readonly TravelCarrierRowModel[];
  readonly mapPins: readonly TravelMapPinModel[];
  /** Shelves whose GeoDB call failed. A shelf that loaded but is empty is not listed. */
  readonly failedShelves: readonly TravelHomeShelfId[];
}
