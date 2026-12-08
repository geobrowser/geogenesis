/** Row-to-model mapping shared by the Travel server loaders and client fetchers. */
import {
  type GeoPublicSpaceSummary,
  type GeoTablePage,
  type GeoTableRow,
  cellBoolean,
  cellEntity,
  cellNumber,
  cellPoint,
  cellText,
  resolveKnowledgeImageUrl,
} from '~/core/io/geodb';

import type {
  TravelCarrierRowModel,
  TravelFlagshipCityModel,
  TravelMapPinModel,
  TravelPlaceCardModel,
  TravelPlaceKind,
} from './models';
import { FLAGSHIP_CITY_SPACES, type FlagshipCitySpec, TRAVEL_PROPERTIES, TRAVEL_SPACES } from './ontology';

export const DESTINATION_PROPERTIES = [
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

export const ATTRACTION_PROPERTIES = [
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

export const VENUE_PROPERTIES = [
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

export const CARRIER_PROPERTIES = [
  TRAVEL_PROPERTIES.NAME,
  TRAVEL_PROPERTIES.DESCRIPTION,
  TRAVEL_PROPERTIES.IMAGE,
  TRAVEL_PROPERTIES.COORDINATES,
  TRAVEL_PROPERTIES.COUNTRY,
  TRAVEL_PROPERTIES.AIRLINE_IATA,
  TRAVEL_PROPERTIES.AIRLINE_ICAO,
] as const;

export function mapRowToPlaceCard(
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

export function mapRowsToPlaceCards(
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

export function mapRowsToCarriers(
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

export function scoreVisualRichness(item: TravelPlaceCardModel): number {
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

export function rankByVisualRichness(items: TravelPlaceCardModel[]): TravelPlaceCardModel[] {
  return [...items].sort((a, b) => scoreVisualRichness(b) - scoreVisualRichness(a));
}

export function buildInitialMapPins(params: {
  destinations: readonly TravelPlaceCardModel[];
  attractions: readonly TravelPlaceCardModel[];
  flagshipCities: readonly TravelFlagshipCityModel[];
  airports: readonly TravelCarrierRowModel[];
}): TravelMapPinModel[] {
  const seen = new Set<string>();
  const pins: TravelMapPinModel[] = [];

  for (const city of params.flagshipCities) {
    if (city.coordinates.lat === 0 && city.coordinates.lon === 0) continue;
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

export function slugifyCityName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Merges live city spaces discovered under `TRAVEL_SPACES.CITIES_HUB` with our curated visual &
 * geographic catalog (`FLAGSHIP_CITY_SPACES`), so any newly published city spaces appear
 * automatically in rank order while preserving verified photos, countries, and coordinates.
 */
export function buildDynamicCityList(liveSpaces: readonly GeoPublicSpaceSummary[]): TravelFlagshipCityModel[] {
  const bySpaceId = new Map<string, FlagshipCitySpec>(
    FLAGSHIP_CITY_SPACES.map(city => [city.spaceId.toLowerCase(), city])
  );

  const liveCitySpaces = liveSpaces
    .filter(
      space =>
        space.parentId?.toLowerCase() === TRAVEL_SPACES.CITIES_HUB &&
        space.id.toLowerCase() !== TRAVEL_SPACES.WORLD_CITIES_GEONAMES
    )
    .sort((a, b) => {
      const ra = typeof a.hierarchyRank === 'number' && a.hierarchyRank > 0 ? a.hierarchyRank : 9999;
      const rb = typeof b.hierarchyRank === 'number' && b.hierarchyRank > 0 ? b.hierarchyRank : 9999;
      return ra - rb || a.name.localeCompare(b.name);
    });

  if (liveCitySpaces.length === 0) {
    return FLAGSHIP_CITY_SPACES.map(city => ({
      slug: city.slug,
      spaceId: city.spaceId,
      name: city.name,
      country: city.country,
      tagline: city.tagline,
      bestTimeToVisit: city.bestTimeToVisit,
      coordinates: city.coordinates,
      imageUrl: city.imageUrl,
    }));
  }

  return liveCitySpaces.map(space => {
    const spec = bySpaceId.get(space.id.toLowerCase());
    if (spec) {
      return {
        slug: spec.slug,
        spaceId: space.id,
        name: space.name || spec.name,
        country: spec.country,
        tagline: spec.tagline,
        bestTimeToVisit: spec.bestTimeToVisit,
        coordinates: spec.coordinates,
        imageUrl: spec.imageUrl,
      };
    }
    return {
      slug: slugifyCityName(space.name) || space.id.slice(0, 8),
      spaceId: space.id,
      name: space.name,
      country: 'City Guide',
      tagline: `Explore sights, landmarks, museums, dining, and stays in ${space.name}.`,
      bestTimeToVisit: 'Year-round',
      coordinates: { lat: 0, lon: 0 },
      imageUrl: '',
    };
  });
}
