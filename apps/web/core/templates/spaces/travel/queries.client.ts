import { type GeoSearchResult, fetchGeoDbRows, searchGeoDb } from '~/core/io/geodb';

import type { TravelFlagshipCityModel, TravelPlaceCardModel } from './models';
import {
  FLAGSHIP_CITY_SPACES,
  TRAVEL_SPACES,
  TRAVEL_TYPES,
  type TravelVenueKind,
  getVenueTypeIdForCity,
} from './ontology';
import {
  ATTRACTION_PROPERTIES,
  DESTINATION_PROPERTIES,
  VENUE_PROPERTIES,
  mapRowsToPlaceCards,
  rankByVisualRichness,
} from './travel-rows';

/** Client-side loader for browsing Eat & Stay venues inside any City Space. */
export async function fetchCityVenuesClient(
  cityOrSlug: string | Pick<TravelFlagshipCityModel, 'slug' | 'spaceId' | 'name' | 'country'>,
  kind: TravelVenueKind,
  signal?: AbortSignal
): Promise<TravelPlaceCardModel[]> {
  const knownSpec =
    typeof cityOrSlug === 'string'
      ? FLAGSHIP_CITY_SPACES.find(c => c.slug === cityOrSlug)
      : FLAGSHIP_CITY_SPACES.find(c => c.spaceId.toLowerCase() === cityOrSlug.spaceId.toLowerCase());
  const spaceId = typeof cityOrSlug === 'string' ? knownSpec?.spaceId : cityOrSlug.spaceId;
  const name = typeof cityOrSlug === 'string' ? knownSpec?.name : cityOrSlug.name;
  const country = typeof cityOrSlug === 'string' ? knownSpec?.country : cityOrSlug.country;
  if (!spaceId || !name) return [];

  const typeId = knownSpec
    ? getVenueTypeIdForCity(knownSpec, kind)
    : kind === 'restaurant'
      ? TRAVEL_TYPES.RESTAURANT
      : kind === 'hotel'
        ? TRAVEL_TYPES.HOTEL
        : kind === 'cafe'
          ? TRAVEL_TYPES.CAFE
          : TRAVEL_TYPES.BAR;

  const page = await fetchGeoDbRows(spaceId, {
    typeId,
    properties: VENUE_PROPERTIES,
    pageSize: 24,
    signal,
  });
  return rankByVisualRichness(mapRowsToPlaceCards(page, kind, spaceId, name, country ?? null));
}

/**
 * Client-side loader for browsing Attractions & Museums inside any City Space.
 * Queries canonical `Attraction` + `Museum` (including legacy bridged type IDs) in parallel.
 */
export async function fetchCityAttractionsClient(
  city: Pick<TravelFlagshipCityModel, 'slug' | 'spaceId' | 'name' | 'country'>,
  signal?: AbortSignal
): Promise<TravelPlaceCardModel[]> {
  const knownSpec = FLAGSHIP_CITY_SPACES.find(c => c.spaceId.toLowerCase() === city.spaceId.toLowerCase());
  const museumTypeId = knownSpec?.typeOverrides?.museum ?? TRAVEL_TYPES.MUSEUM;

  const [attractionsRes, museumsRes] = await Promise.allSettled([
    fetchGeoDbRows(city.spaceId, {
      typeId: TRAVEL_TYPES.ATTRACTION,
      properties: ATTRACTION_PROPERTIES,
      pageSize: 24,
      signal,
    }),
    fetchGeoDbRows(city.spaceId, {
      typeId: museumTypeId,
      properties: ATTRACTION_PROPERTIES,
      pageSize: 24,
      signal,
    }),
  ]);

  // One type failing still shows the other; both failing is an error, not an empty city.
  if (attractionsRes.status === 'rejected' && museumsRes.status === 'rejected') {
    throw attractionsRes.reason;
  }

  const combined: TravelPlaceCardModel[] = [];
  const seen = new Set<string>();
  const pages = [
    attractionsRes.status === 'fulfilled' ? attractionsRes.value : null,
    museumsRes.status === 'fulfilled' ? museumsRes.value : null,
  ];
  for (const page of pages) {
    for (const item of mapRowsToPlaceCards(page, 'attraction', city.spaceId, city.name, city.country)) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      combined.push(item);
    }
  }
  return rankByVisualRichness(combined);
}

/** Client-side pagination loader for Travel Destinations or Attractions. */
export async function fetchMoreTravelPlacesClient(params: {
  spaceId: string;
  kind: 'destination' | 'attraction';
  cursor: string;
  /** The reading of the page the cursor came from. */
  reading: string | null;
  signal?: AbortSignal;
}): Promise<{ items: TravelPlaceCardModel[]; cursor: string | null; reading: string | null }> {
  const isAttraction = params.kind === 'attraction';
  const page = await fetchGeoDbRows(params.spaceId, {
    subspaces: true,
    typeId: isAttraction ? TRAVEL_TYPES.ATTRACTION : TRAVEL_TYPES.DESTINATION,
    properties: isAttraction ? ATTRACTION_PROPERTIES : DESTINATION_PROPERTIES,
    pageSize: 24,
    cursor: params.cursor,
    reading: params.reading ?? undefined,
    signal: params.signal,
  });
  return {
    items: mapRowsToPlaceCards(page, params.kind, TRAVEL_SPACES.WORLD_DESTINATIONS),
    cursor: page.cursor ?? null,
    reading: page.reading ?? params.reading,
  };
}

/** Client-side live search scoped to the Travel space graph. */
export async function searchTravelSpaceClient(query: string, signal?: AbortSignal): Promise<GeoSearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const res = await searchGeoDb({
    query: trimmed,
    spaceId: TRAVEL_SPACES.WORLD_DESTINATIONS,
    mode: 'combined',
    limit: 10,
    signal,
  });
  return res.results ?? [];
}
