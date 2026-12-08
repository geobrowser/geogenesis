import {
  cellBoolean,
  cellEntity,
  cellNumber,
  cellPoint,
  cellText,
  fetchGeoDbRows,
  fetchGeoDbScreen,
  resolveKnowledgeImageUrl,
  searchGeoDb,
  type GeoSearchResult,
  type GeoTablePage,
  type GeoTableRow,
} from '~/core/io/geodb';

import type {
  TravelCarrierRowModel,
  TravelFlagshipCityModel,
  TravelMapPinModel,
  TravelPlaceCardModel,
  TravelPlaceKind,
  TravelSpaceHomeModel,
  TravelSpaceStatsModel,
} from './models';
import {
  FLAGSHIP_CITY_SPACES,
  TRAVEL_PROPERTIES,
  TRAVEL_SPACES,
  TRAVEL_TYPES,
  getVenueTypeIdForCity,
  type FlagshipCitySpec,
  type TravelVenueKind,
} from './ontology';

const DESTINATION_PROPERTIES = [
  TRAVEL_PROPERTIES.NAME,
  TRAVEL_PROPERTIES.DESCRIPTION,
  TRAVEL_PROPERTIES.IMAGE,
  TRAVEL_PROPERTIES.COORDINATES,
  TRAVEL_PROPERTIES.COUNTRY,
  TRAVEL_PROPERTIES.BEST_TIME_TO_VISIT,
  TRAVEL_PROPERTIES.TRIP_DURATION_DAYS,
  TRAVEL_PROPERTIES.ANNUAL_VISITORS,
  TRAVEL_PROPERTIES.IS_UNESCO_SITE,
  TRAVEL_PROPERTIES.WIKIPEDIA_PAGEVIEWS,
  TRAVEL_PROPERTIES.NEAREST_AIRPORT,
] as const;

const ATTRACTION_PROPERTIES = [
  TRAVEL_PROPERTIES.NAME,
  TRAVEL_PROPERTIES.DESCRIPTION,
  TRAVEL_PROPERTIES.IMAGE,
  TRAVEL_PROPERTIES.COORDINATES,
  TRAVEL_PROPERTIES.COUNTRY,
  TRAVEL_PROPERTIES.IS_UNESCO_SITE,
  TRAVEL_PROPERTIES.OPENING_HOURS,
  TRAVEL_PROPERTIES.ADMISSION_FEE,
  TRAVEL_PROPERTIES.BOOKING_URL,
  TRAVEL_PROPERTIES.NEIGHBORHOOD,
  TRAVEL_PROPERTIES.WIKIPEDIA_PAGEVIEWS,
  TRAVEL_PROPERTIES.NEAREST_AIRPORT,
] as const;

const VENUE_PROPERTIES = [
  TRAVEL_PROPERTIES.NAME,
  TRAVEL_PROPERTIES.DESCRIPTION,
  TRAVEL_PROPERTIES.IMAGE,
  TRAVEL_PROPERTIES.COORDINATES,
  TRAVEL_PROPERTIES.CUISINE,
  TRAVEL_PROPERTIES.PRICE_TIER,
  TRAVEL_PROPERTIES.MICHELIN_STARS,
  TRAVEL_PROPERTIES.STAR_RATING,
  TRAVEL_PROPERTIES.NEIGHBORHOOD,
  TRAVEL_PROPERTIES.OPENING_HOURS,
  TRAVEL_PROPERTIES.BOOKING_URL,
] as const;

const CARRIER_PROPERTIES = [
  TRAVEL_PROPERTIES.NAME,
  TRAVEL_PROPERTIES.DESCRIPTION,
  TRAVEL_PROPERTIES.IMAGE,
  TRAVEL_PROPERTIES.COORDINATES,
  TRAVEL_PROPERTIES.COUNTRY,
  TRAVEL_PROPERTIES.AIRLINE_IATA,
  TRAVEL_PROPERTIES.AIRLINE_ICAO,
] as const;

function mapRowToPlaceCard(
  row: GeoTableRow,
  kind: TravelPlaceKind,
  spaceId: string,
  cityName: string | null = null,
  fallbackCountry: string | null = null
): TravelPlaceCardModel | null {
  const name = cellText(row, TRAVEL_PROPERTIES.NAME);
  if (!name) return null;

  const countryRef = cellEntity(row, TRAVEL_PROPERTIES.COUNTRY);
  const airportRef = cellEntity(row, TRAVEL_PROPERTIES.NEAREST_AIRPORT);

  return {
    id: row.entityId,
    spaceId,
    name,
    description: cellText(row, TRAVEL_PROPERTIES.DESCRIPTION),
    kind,
    imageUrl: resolveKnowledgeImageUrl(cellText(row, TRAVEL_PROPERTIES.IMAGE), 800),
    coordinates: cellPoint(row, TRAVEL_PROPERTIES.COORDINATES),
    country: countryRef?.name ?? fallbackCountry,
    cityName,
    neighborhood: cellText(row, TRAVEL_PROPERTIES.NEIGHBORHOOD),
    bestTimeToVisit: cellText(row, TRAVEL_PROPERTIES.BEST_TIME_TO_VISIT),
    tripDurationDays: cellNumber(row, TRAVEL_PROPERTIES.TRIP_DURATION_DAYS),
    annualVisitors: cellNumber(row, TRAVEL_PROPERTIES.ANNUAL_VISITORS),
    isUnesco: cellBoolean(row, TRAVEL_PROPERTIES.IS_UNESCO_SITE) === true,
    wikipediaPageviews: cellNumber(row, TRAVEL_PROPERTIES.WIKIPEDIA_PAGEVIEWS),
    nearestAirport: airportRef?.name ?? null,
    cuisine: cellText(row, TRAVEL_PROPERTIES.CUISINE),
    priceTier: cellText(row, TRAVEL_PROPERTIES.PRICE_TIER),
    michelinStars: cellNumber(row, TRAVEL_PROPERTIES.MICHELIN_STARS),
    starRating: cellNumber(row, TRAVEL_PROPERTIES.STAR_RATING),
    openingHours: cellText(row, TRAVEL_PROPERTIES.OPENING_HOURS),
    admissionFee: cellText(row, TRAVEL_PROPERTIES.ADMISSION_FEE),
    bookingUrl: cellText(row, TRAVEL_PROPERTIES.BOOKING_URL),
  };
}

function mapRowsToPlaceCards(
  page: GeoTablePage | null,
  kind: TravelPlaceKind,
  spaceId: string,
  cityName: string | null = null,
  fallbackCountry: string | null = null
): TravelPlaceCardModel[] {
  if (!page?.rows?.length) return [];
  const seen = new Set<string>();
  const items: TravelPlaceCardModel[] = [];
  for (const row of page.rows) {
    if (seen.has(row.entityId)) continue;
    const mapped = mapRowToPlaceCard(row, kind, spaceId, cityName, fallbackCountry);
    if (!mapped) continue;
    seen.add(row.entityId);
    items.push(mapped);
  }
  return items;
}

function mapRowsToCarriers(
  page: GeoTablePage | null,
  kind: 'airport' | 'airline',
  spaceId: string
): TravelCarrierRowModel[] {
  if (!page?.rows?.length) return [];
  const seen = new Set<string>();
  const out: TravelCarrierRowModel[] = [];
  for (const row of page.rows) {
    if (seen.has(row.entityId)) continue;
    const name = cellText(row, TRAVEL_PROPERTIES.NAME);
    if (!name) continue;
    seen.add(row.entityId);
    const countryRef = cellEntity(row, TRAVEL_PROPERTIES.COUNTRY);
    out.push({
      id: row.entityId,
      spaceId,
      name,
      kind,
      code: cellText(row, TRAVEL_PROPERTIES.AIRLINE_IATA),
      secondaryCode: cellText(row, TRAVEL_PROPERTIES.AIRLINE_ICAO),
      country: countryRef?.name ?? null,
      description: cellText(row, TRAVEL_PROPERTIES.DESCRIPTION),
      coordinates: cellPoint(row, TRAVEL_PROPERTIES.COORDINATES),
      imageUrl: resolveKnowledgeImageUrl(cellText(row, TRAVEL_PROPERTIES.IMAGE), 400),
    });
  }
  return out;
}

function scoreVisualRichness(item: TravelPlaceCardModel): number {
  let score = 0;
  if (item.imageUrl) score += 100;
  if (item.description && item.description.length > 24) score += 30;
  if (item.coordinates) score += 20;
  if (item.isUnesco) score += 15;
  if (item.michelinStars) score += item.michelinStars * 25;
  if (item.starRating) score += item.starRating * 12;
  if (item.priceTier === '$$$$') score += 50;
  else if (item.priceTier === '$$$') score += 18;
  else if (item.priceTier) score += 6;
  if (item.wikipediaPageviews) score += Math.min(25, Math.log10(Math.max(10, item.wikipediaPageviews)) * 4);
  return score;
}

function rankByVisualRichness(items: TravelPlaceCardModel[]): TravelPlaceCardModel[] {
  return [...items].sort((a, b) => scoreVisualRichness(b) - scoreVisualRichness(a));
}

function buildInitialMapPins(params: {
  destinations: readonly TravelPlaceCardModel[];
  attractions: readonly TravelPlaceCardModel[];
  flagshipCities: readonly TravelFlagshipCityModel[];
  airports: readonly TravelCarrierRowModel[];
}): TravelMapPinModel[] {
  const seen = new Set<string>();
  const pins: TravelMapPinModel[] = [];

  for (const city of params.flagshipCities) {
    seen.add(city.spaceId);
    pins.push({
      id: city.spaceId,
      spaceId: city.spaceId,
      name: city.name,
      kind: 'city',
      lat: city.coordinates.lat,
      lon: city.coordinates.lon,
      subtitle: `${city.country} · City Guide`,
      imageUrl: city.imageUrl,
      country: city.country,
    });
  }

  for (const item of params.destinations) {
    if (!item.coordinates || seen.has(item.id)) continue;
    seen.add(item.id);
    pins.push({
      id: item.id,
      spaceId: item.spaceId,
      name: item.name,
      kind: item.kind,
      lat: item.coordinates.lat,
      lon: item.coordinates.lon,
      subtitle: [item.country, item.isUnesco ? 'UNESCO' : null].filter(Boolean).join(' · ') || 'Destination',
      imageUrl: item.imageUrl,
      country: item.country,
      isUnesco: item.isUnesco,
    });
  }

  for (const item of params.attractions) {
    if (!item.coordinates || seen.has(item.id)) continue;
    seen.add(item.id);
    pins.push({
      id: item.id,
      spaceId: item.spaceId,
      name: item.name,
      kind: 'attraction',
      lat: item.coordinates.lat,
      lon: item.coordinates.lon,
      subtitle: [item.country, 'Attraction'].filter(Boolean).join(' · '),
      imageUrl: item.imageUrl,
      country: item.country,
      isUnesco: item.isUnesco,
    });
  }

  for (const airport of params.airports) {
    if (!airport.coordinates || seen.has(airport.id)) continue;
    seen.add(airport.id);
    pins.push({
      id: airport.id,
      spaceId: airport.spaceId,
      name: airport.name,
      kind: 'airport',
      lat: airport.coordinates.lat,
      lon: airport.coordinates.lon,
      subtitle: [airport.code, airport.country].filter(Boolean).join(' · ') || 'Airport',
      imageUrl: airport.imageUrl,
      country: airport.country,
    });
  }

  return pins;
}

async function fetchCityVenueSample(city: FlagshipCitySpec, kind: TravelVenueKind, pageSize = 8) {
  const typeId = getVenueTypeIdForCity(city, kind);
  const page = await fetchGeoDbRows(city.spaceId, {
    typeId,
    properties: VENUE_PROPERTIES,
    pageSize,
    revalidate: 120,
  });
  return mapRowsToPlaceCards(page, kind, city.spaceId, city.name, city.country);
}

/**
 * Loads the complete Travel Space Home payload on the server in parallel against the GeoDB API.
 *
 * Uses `Promise.allSettled` so any optional subspace or city feed degrading never blocks the
 * rest of the page from rendering.
 */
export async function loadTravelSpaceHome(spaceId: string = TRAVEL_SPACES.ROOT): Promise<TravelSpaceHomeModel> {
  const sampleCities = FLAGSHIP_CITY_SPACES.slice(0, 6); // Paris, Tokyo, NYC, Rome, London, Kyoto

  const [
    screenResult,
    destinationsResult,
    regionsResult,
    attractionsResult,
    airportsResult,
    airlinesResult,
    ...cityVenueResults
  ] = await Promise.allSettled([
    fetchGeoDbScreen(spaceId, { revalidate: 120 }),
    fetchGeoDbRows(spaceId, {
      subspaces: true,
      typeId: TRAVEL_TYPES.DESTINATION,
      properties: DESTINATION_PROPERTIES,
      pageSize: 32,
      revalidate: 120,
    }),
    fetchGeoDbRows(spaceId, {
      subspaces: true,
      typeId: TRAVEL_TYPES.TRAVEL_REGION,
      properties: DESTINATION_PROPERTIES,
      pageSize: 20,
      revalidate: 120,
    }),
    fetchGeoDbRows(spaceId, {
      subspaces: true,
      typeId: TRAVEL_TYPES.ATTRACTION,
      properties: ATTRACTION_PROPERTIES,
      pageSize: 32,
      revalidate: 120,
    }),
    fetchGeoDbRows(spaceId, {
      subspaces: true,
      typeId: TRAVEL_TYPES.AIRPORT,
      properties: CARRIER_PROPERTIES,
      pageSize: 24,
      revalidate: 120,
    }),
    fetchGeoDbRows(spaceId, {
      subspaces: true,
      typeId: TRAVEL_TYPES.AIRLINE,
      properties: CARRIER_PROPERTIES,
      pageSize: 24,
      revalidate: 120,
    }),
    ...sampleCities.map(city => fetchCityVenueSample(city, 'restaurant', 6)),
    ...sampleCities.map(city => fetchCityVenueSample(city, 'hotel', 5)),
  ]);

  const screen = screenResult.status === 'fulfilled' ? screenResult.value : null;
  const destinationsPage = destinationsResult.status === 'fulfilled' ? destinationsResult.value : null;
  const regionsPage = regionsResult.status === 'fulfilled' ? regionsResult.value : null;
  const attractionsPage = attractionsResult.status === 'fulfilled' ? attractionsResult.value : null;
  const airportsPage = airportsResult.status === 'fulfilled' ? airportsResult.value : null;
  const airlinesPage = airlinesResult.status === 'fulfilled' ? airlinesResult.value : null;

  const memberCountByType = new Map<string, number>();
  for (const t of screen?.schema.types ?? []) {
    if (typeof t.members === 'number') {
      memberCountByType.set(t.id, t.members);
    }
  }

  const destinations = rankByVisualRichness(
    mapRowsToPlaceCards(destinationsPage, 'destination', TRAVEL_SPACES.WORLD_DESTINATIONS)
  );
  const travelRegions = rankByVisualRichness(
    mapRowsToPlaceCards(regionsPage, 'region', TRAVEL_SPACES.WORLD_DESTINATIONS)
  );
  const attractions = rankByVisualRichness(
    mapRowsToPlaceCards(attractionsPage, 'attraction', TRAVEL_SPACES.WORLD_DESTINATIONS)
  );
  const airports = mapRowsToCarriers(airportsPage, 'airport', TRAVEL_SPACES.GLOBAL_AIRLINES);
  const airlines = mapRowsToCarriers(airlinesPage, 'airline', TRAVEL_SPACES.GLOBAL_AIRLINES);

  const diningResults = cityVenueResults.slice(0, sampleCities.length);
  const stayResults = cityVenueResults.slice(sampleCities.length);

  const featuredDining = rankByVisualRichness(
    diningResults.flatMap(res => (res.status === 'fulfilled' ? (res.value as TravelPlaceCardModel[]) : []))
  );
  const featuredStays = rankByVisualRichness(
    stayResults.flatMap(res => (res.status === 'fulfilled' ? (res.value as TravelPlaceCardModel[]) : []))
  );

  const flagshipCities: TravelFlagshipCityModel[] = FLAGSHIP_CITY_SPACES.map(city => ({
    slug: city.slug,
    spaceId: city.spaceId,
    name: city.name,
    country: city.country,
    tagline: city.tagline,
    bestTimeToVisit: city.bestTimeToVisit,
    coordinates: city.coordinates,
    imageUrl: city.imageUrl,
  }));

  const stats: TravelSpaceStatsModel = {
    destinations: memberCountByType.get(TRAVEL_TYPES.DESTINATION) ?? destinations.length,
    attractions: memberCountByType.get(TRAVEL_TYPES.ATTRACTION) ?? attractions.length,
    regions: memberCountByType.get(TRAVEL_TYPES.TRAVEL_REGION) ?? travelRegions.length,
    airports: memberCountByType.get(TRAVEL_TYPES.AIRPORT) ?? airports.length,
    airlines: memberCountByType.get(TRAVEL_TYPES.AIRLINE) ?? airlines.length,
    flightRoutes: memberCountByType.get(TRAVEL_TYPES.FLIGHT_ROUTE) ?? 0,
    flagshipCities: flagshipCities.length,
  };

  const mapPins = buildInitialMapPins({
    destinations,
    attractions,
    flagshipCities,
    airports,
  });

  return {
    spaceId,
    spaceName: screen?.schema.spaceName ?? 'Travel',
    reading: screen?.schema.reading ?? null,
    stats,
    destinations,
    destinationsCursor: destinationsPage?.cursor ?? null,
    travelRegions,
    attractions,
    attractionsCursor: attractionsPage?.cursor ?? null,
    flagshipCities,
    featuredDining,
    featuredStays,
    airports,
    airlines,
    mapPins,
  };
}

/** Client-side loader for browsing Eat & Stay venues inside any of the 8 Flagship City Spaces. */
export async function fetchCityVenuesClient(
  citySlug: string,
  kind: TravelVenueKind,
  signal?: AbortSignal
): Promise<TravelPlaceCardModel[]> {
  const city = FLAGSHIP_CITY_SPACES.find(c => c.slug === citySlug);
  if (!city) return [];
  const page = await fetchGeoDbRows(city.spaceId, {
    typeId: getVenueTypeIdForCity(city, kind),
    properties: VENUE_PROPERTIES,
    pageSize: 24,
    signal,
  });
  return rankByVisualRichness(mapRowsToPlaceCards(page, kind, city.spaceId, city.name, city.country));
}

/** Client-side pagination loader for Travel Destinations or Attractions. */
export async function fetchMoreTravelPlacesClient(params: {
  spaceId: string;
  kind: 'destination' | 'attraction';
  cursor: string;
  signal?: AbortSignal;
}): Promise<{ items: TravelPlaceCardModel[]; cursor: string | null }> {
  const isAttraction = params.kind === 'attraction';
  const page = await fetchGeoDbRows(params.spaceId, {
    subspaces: true,
    typeId: isAttraction ? TRAVEL_TYPES.ATTRACTION : TRAVEL_TYPES.DESTINATION,
    properties: isAttraction ? ATTRACTION_PROPERTIES : DESTINATION_PROPERTIES,
    pageSize: 24,
    cursor: params.cursor,
    signal: params.signal,
  });
  return {
    items: mapRowsToPlaceCards(page, params.kind, TRAVEL_SPACES.WORLD_DESTINATIONS),
    cursor: page.cursor ?? null,
  };
}

/** Client-side live search scoped to the Travel space graph. */
export async function searchTravelSpaceClient(
  query: string,
  signal?: AbortSignal
): Promise<GeoSearchResult[]> {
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
