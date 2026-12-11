import type { GeoEntityRef, GeoPoint } from '~/core/io/geodb';

import type { TravelPlaceCardModel } from './models';
import type { TravelVenueKind } from './ontology';

export type TravelEntityArchetype = 'destination' | 'attraction' | 'venue' | 'travel-guide' | 'transit';

export type TravelTransitKind = 'airport' | 'airline' | 'transit-hub' | 'flight-route';

export interface TravelEntityFactItem {
  readonly label: string;
  readonly value: string;
  readonly href?: string;
}

export interface TravelEntitySourceBadge {
  readonly spaceId: string;
  readonly spaceName: string;
  readonly statementCount: number;
}

export interface TravelEntityDetailModel {
  readonly id: string;
  readonly spaceId: string;
  readonly spaceName: string;
  readonly archetype: TravelEntityArchetype;
  readonly venueKind?: TravelVenueKind;
  readonly transitKind?: TravelTransitKind;
  readonly name: string;
  readonly description: string | null;
  readonly types: readonly GeoEntityRef[];
  readonly imageUrl: string | null;
  readonly coordinates: GeoPoint | null;
  readonly cityContext: { readonly slug: string; readonly name: string; readonly spaceId: string } | null;
  readonly country: GeoEntityRef | null;
  readonly locatedIn: readonly GeoEntityRef[];
  readonly neighborhood: string | null;
  readonly bestTimeToVisit: string | null;
  readonly tripDurationDays: number | null;
  readonly annualVisitors: number | null;
  readonly isUnesco: boolean;
  readonly wikipediaPageviews: number | null;
  readonly wikipediaUrl: string | null;
  readonly wikidataId: string | null;
  readonly nearestAirport: GeoEntityRef | null;
  readonly openingHours: string | null;
  readonly admissionFee: string | null;
  readonly bookingUrl: string | null;
  readonly cuisine: string | null;
  readonly priceTier: string | null;
  readonly michelinStars: number | null;
  readonly starRating: number | null;
  readonly airlineIata: string | null;
  readonly airlineIcao: string | null;
  readonly hubAirport: GeoEntityRef | null;
  readonly visaRequirement: string | null;
  readonly visaFreeDays: number | null;
  /** Ordered referenced items for `TravelGuide` collections. */
  readonly guideStops: readonly GeoEntityRef[];
  /** Additional graph properties not already surfaced in the archetype's primary strip. */
  readonly extraFacts: readonly TravelEntityFactItem[];
  /** Transparent Geo space provenance badges. */
  readonly sources: readonly TravelEntitySourceBadge[];
  /** Contextual related cards for the bottom discovery shelves. */
  readonly relatedPrimaryTitle: string;
  readonly relatedPrimary: readonly TravelPlaceCardModel[];
  readonly relatedSecondaryTitle: string | null;
  readonly relatedSecondary: readonly TravelPlaceCardModel[];
  /** True when the shelf's GeoDB call failed, as opposed to returning no places. */
  readonly relatedPrimaryFailed: boolean;
  readonly relatedSecondaryFailed: boolean;
}
