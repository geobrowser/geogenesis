import 'server-only';

import { cache } from 'react';

import {
  GeoDbRequestError,
  type GeoEntityRef,
  type GeoTableRow,
  cellBoolean,
  cellEntities,
  cellEntity,
  cellItems,
  cellNumber,
  cellPoint,
  cellText,
  collapseEntityResponseToRow,
  fetchGeoDbEntity,
  fetchGeoDbRows,
  resolveKnowledgeImageUrl,
} from '~/core/io/geodb';

import type {
  TravelEntityArchetype,
  TravelEntityDetailModel,
  TravelEntityFactItem,
  TravelTransitKind,
} from './entity-models';
import type { TravelPlaceCardModel, TravelPlaceKind } from './models';
import {
  FLAGSHIP_CITY_SPACES,
  TRAVEL_PROPERTIES,
  TRAVEL_SPACES,
  TRAVEL_TYPES,
  TRAVEL_TYPE_ALIASES,
  type TravelVenueKind,
  getVenueTypeIdForCity,
} from './ontology';

/** Curated data that changes rarely; matches the home shelves. */
const REVALIDATE_S = 300;

const PRIMARY_PROPERTY_IDS = new Set<string>([
  TRAVEL_PROPERTIES.TYPES,
  TRAVEL_PROPERTIES.NAME,
  TRAVEL_PROPERTIES.DESCRIPTION,
  TRAVEL_PROPERTIES.IMAGE,
  TRAVEL_PROPERTIES.COORDINATES,
  TRAVEL_PROPERTIES.COUNTRY,
  TRAVEL_PROPERTIES.LOCATED_IN,
  TRAVEL_PROPERTIES.WIKIPEDIA_PAGEVIEWS,
  TRAVEL_PROPERTIES.WIKIPEDIA,
  TRAVEL_PROPERTIES.WIKIDATA_ID,
  TRAVEL_PROPERTIES.COLLECTION_ITEM,
  TRAVEL_PROPERTIES.NEAREST_AIRPORT,
  TRAVEL_PROPERTIES.BEST_TIME_TO_VISIT,
  TRAVEL_PROPERTIES.TRIP_DURATION_DAYS,
  TRAVEL_PROPERTIES.ANNUAL_VISITORS,
  TRAVEL_PROPERTIES.IS_UNESCO_SITE,
  TRAVEL_PROPERTIES.OPENING_HOURS,
  TRAVEL_PROPERTIES.ADMISSION_FEE,
  TRAVEL_PROPERTIES.BOOKING_URL,
  TRAVEL_PROPERTIES.CUISINE,
  TRAVEL_PROPERTIES.PRICE_TIER,
  TRAVEL_PROPERTIES.MICHELIN_STARS,
  TRAVEL_PROPERTIES.STAR_RATING,
  TRAVEL_PROPERTIES.NEIGHBORHOOD,
  TRAVEL_PROPERTIES.AIRLINE_IATA,
  TRAVEL_PROPERTIES.AIRLINE_ICAO,
  TRAVEL_PROPERTIES.HUB_AIRPORT,
  TRAVEL_PROPERTIES.VISA_REQUIREMENT,
  TRAVEL_PROPERTIES.VISA_FREE_DAYS,
]);

const RELATED_PLACE_PROPS = [
  TRAVEL_PROPERTIES.NAME,
  TRAVEL_PROPERTIES.DESCRIPTION,
  TRAVEL_PROPERTIES.IMAGE,
  TRAVEL_PROPERTIES.COORDINATES,
  TRAVEL_PROPERTIES.COUNTRY,
  TRAVEL_PROPERTIES.BEST_TIME_TO_VISIT,
  TRAVEL_PROPERTIES.TRIP_DURATION_DAYS,
  TRAVEL_PROPERTIES.IS_UNESCO_SITE,
  TRAVEL_PROPERTIES.WIKIPEDIA_PAGEVIEWS,
  TRAVEL_PROPERTIES.CUISINE,
  TRAVEL_PROPERTIES.PRICE_TIER,
  TRAVEL_PROPERTIES.MICHELIN_STARS,
  TRAVEL_PROPERTIES.STAR_RATING,
  TRAVEL_PROPERTIES.NEIGHBORHOOD,
] as const;

function hasAnyType(types: readonly GeoEntityRef[], candidates: readonly string[]): boolean {
  const normalized = new Set(candidates.map(c => c.toLowerCase()));
  return types.some(t => normalized.has(t.id.toLowerCase()));
}

/**
 * Resolves the highest-precedence Travel detail archetype from an entity's types.
 *
 * Narrowest record types win over broad supertypes:
 *   travel-guide > venue (restaurant/hotel/cafe/bar) > attraction (museum/park/attraction) > transit > destination
 */
export function resolveTravelEntityArchetype(types: readonly GeoEntityRef[]): {
  archetype: TravelEntityArchetype;
  venueKind?: TravelVenueKind;
  transitKind?: TravelTransitKind;
} {
  if (hasAnyType(types, TRAVEL_TYPE_ALIASES.TRAVEL_GUIDE)) {
    return { archetype: 'travel-guide' };
  }
  if (hasAnyType(types, TRAVEL_TYPE_ALIASES.RESTAURANT)) {
    return { archetype: 'venue', venueKind: 'restaurant' };
  }
  if (hasAnyType(types, TRAVEL_TYPE_ALIASES.HOTEL)) {
    return { archetype: 'venue', venueKind: 'hotel' };
  }
  if (hasAnyType(types, TRAVEL_TYPE_ALIASES.CAFE)) {
    return { archetype: 'venue', venueKind: 'cafe' };
  }
  if (hasAnyType(types, TRAVEL_TYPE_ALIASES.BAR)) {
    return { archetype: 'venue', venueKind: 'bar' };
  }
  if (
    hasAnyType(types, [
      ...TRAVEL_TYPE_ALIASES.MUSEUM,
      ...TRAVEL_TYPE_ALIASES.NATIONAL_PARK,
      ...TRAVEL_TYPE_ALIASES.ATTRACTION,
    ])
  ) {
    return { archetype: 'attraction' };
  }
  if (hasAnyType(types, [TRAVEL_TYPES.AIRPORT])) {
    return { archetype: 'transit', transitKind: 'airport' };
  }
  if (hasAnyType(types, [TRAVEL_TYPES.AIRLINE])) {
    return { archetype: 'transit', transitKind: 'airline' };
  }
  if (hasAnyType(types, [TRAVEL_TYPES.TRANSIT_HUB])) {
    return { archetype: 'transit', transitKind: 'transit-hub' };
  }
  if (hasAnyType(types, [TRAVEL_TYPES.FLIGHT_ROUTE])) {
    return { archetype: 'transit', transitKind: 'flight-route' };
  }
  return { archetype: 'destination' };
}

function mapRelatedRow(
  row: GeoTableRow,
  kind: TravelPlaceKind,
  spaceId: string,
  cityName: string | null = null,
  fallbackCountry: string | null = null
): TravelPlaceCardModel | null {
  const name = cellText(row, TRAVEL_PROPERTIES.NAME);
  if (!name) return null;
  const countryRef = cellEntity(row, TRAVEL_PROPERTIES.COUNTRY);
  return {
    id: row.entityId,
    spaceId,
    name,
    description: cellText(row, TRAVEL_PROPERTIES.DESCRIPTION),
    kind,
    imageUrl: resolveKnowledgeImageUrl(cellText(row, TRAVEL_PROPERTIES.IMAGE), 640),
    coordinates: cellPoint(row, TRAVEL_PROPERTIES.COORDINATES),
    country: countryRef?.name ?? fallbackCountry,
    cityName,
    neighborhood: cellText(row, TRAVEL_PROPERTIES.NEIGHBORHOOD),
    bestTimeToVisit: cellText(row, TRAVEL_PROPERTIES.BEST_TIME_TO_VISIT),
    tripDurationDays: cellNumber(row, TRAVEL_PROPERTIES.TRIP_DURATION_DAYS),
    annualVisitors: null,
    isUnesco: cellBoolean(row, TRAVEL_PROPERTIES.IS_UNESCO_SITE) === true,
    wikipediaPageviews: cellNumber(row, TRAVEL_PROPERTIES.WIKIPEDIA_PAGEVIEWS),
    nearestAirport: null,
    cuisine: cellText(row, TRAVEL_PROPERTIES.CUISINE),
    priceTier: cellText(row, TRAVEL_PROPERTIES.PRICE_TIER),
    michelinStars: cellNumber(row, TRAVEL_PROPERTIES.MICHELIN_STARS),
    starRating: cellNumber(row, TRAVEL_PROPERTIES.STAR_RATING),
    openingHours: null,
    admissionFee: null,
    bookingUrl: null,
  };
}

function resolveSpaceLabel(spaceId: string, sources?: readonly { spaceId: string; spaceName: string }[]): string {
  const fromSource = sources?.find(s => s.spaceId.toLowerCase() === spaceId.toLowerCase())?.spaceName;
  if (fromSource) return fromSource;
  const city = FLAGSHIP_CITY_SPACES.find(c => c.spaceId.toLowerCase() === spaceId.toLowerCase());
  if (city) return city.name;
  if (spaceId.toLowerCase() === TRAVEL_SPACES.WORLD_DESTINATIONS) return 'World Destinations';
  if (spaceId.toLowerCase() === TRAVEL_SPACES.GLOBAL_AIRLINES) return 'Global Airlines';
  return 'Travel';
}

function formatWikipediaUrl(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://en.wikipedia.org/wiki/${encodeURIComponent(trimmed.replace(/\s+/g, '_'))}`;
}

function extractExtraFacts(
  row: GeoTableRow,
  propertyNames: Record<string, string>,
  spaceId: string
): TravelEntityFactItem[] {
  const facts: TravelEntityFactItem[] = [];
  for (const [propId, cell] of Object.entries(row.cells)) {
    if (PRIMARY_PROPERTY_IDS.has(propId)) continue;
    const label = propertyNames[propId];
    if (!label) continue;
    const items = cellItems(cell);
    if (items.length === 0) continue;

    const first = items[0]!;
    if (first.type === 'entity' && first.id && first.name) {
      facts.push({
        label,
        value: items
          .map(i => (i.type === 'entity' ? i.name : null))
          .filter(Boolean)
          .slice(0, 3)
          .join(', '),
        href: `/space/${spaceId}/${first.id}`,
      });
    } else if (first.type === 'value' && first.value != null) {
      const str = String(first.value).trim();
      if (!str || str.length > 140) continue;
      facts.push({ label, value: str });
    }
    if (facts.length >= 8) break;
  }
  return facts;
}

/**
 * Loads a Travel entity and its contextual discovery shelves directly from the GeoDB Entity API.
 *
 * For Flagship City Spaces, composes `[citySpace, OpenStreetMap]` so curated hospitality context
 * overlays seamlessly onto OpenStreetMap coordinates and base metadata.
 */
export type TravelEntityDetailResult =
  | { readonly status: 'ok'; readonly model: TravelEntityDetailModel }
  | { readonly status: 'not_found' }
  | { readonly status: 'failed' };

/**
 * Per-request memo: metadata and render both load the entity, and the client's abort signal keeps
 * Next's fetch dedupe from merging their calls.
 */
export const loadTravelEntityDetail = cache(loadTravelEntityDetailUncached);

async function loadTravelEntityDetailUncached(spaceId: string, entityId: string): Promise<TravelEntityDetailResult> {
  const citySpec = FLAGSHIP_CITY_SPACES.find(c => c.spaceId.toLowerCase() === spaceId.toLowerCase()) ?? null;
  const isTravelRoot = spaceId.toLowerCase() === TRAVEL_SPACES.ROOT;

  let entityResponse;
  try {
    entityResponse = await fetchGeoDbEntity(spaceId, entityId, {
      detail: true,
      subspaces: isTravelRoot,
      spaces: citySpec ? [citySpec.spaceId, TRAVEL_SPACES.OPENSTREETMAP] : undefined,
      revalidate: REVALIDATE_S,
    });
  } catch (error) {
    // A GeoDB outage is not a missing place: only a 404 from GeoDB means not found.
    if (error instanceof GeoDbRequestError && error.status === 404) return { status: 'not_found' };
    return { status: 'failed' };
  }

  if (!entityResponse?.rows?.length) {
    return { status: 'not_found' };
  }

  const row = collapseEntityResponseToRow(entityId, entityResponse);
  const name = cellText(row, TRAVEL_PROPERTIES.NAME);
  if (!name) return { status: 'not_found' };

  const types = cellEntities(row, TRAVEL_PROPERTIES.TYPES);
  const { archetype, venueKind, transitKind } = resolveTravelEntityArchetype(types);

  const country = cellEntity(row, TRAVEL_PROPERTIES.COUNTRY);
  const locatedIn = cellEntities(row, TRAVEL_PROPERTIES.LOCATED_IN);
  const guideStops = cellEntities(row, TRAVEL_PROPERTIES.COLLECTION_ITEM);
  const coordinates = cellPoint(row, TRAVEL_PROPERTIES.COORDINATES) ?? citySpec?.coordinates ?? null;
  const spaceName = resolveSpaceLabel(spaceId, entityResponse.entitySources);

  // Fetch contextual shelves in parallel so every detail page leads into rich next discoveries
  let relatedPrimaryTitle = 'Explore More in Travel';
  let relatedSecondaryTitle: string | null = null;
  let relatedPrimary: TravelPlaceCardModel[] = [];
  let relatedSecondary: TravelPlaceCardModel[] = [];
  let relatedPrimaryFailed = false;
  let relatedSecondaryFailed = false;

  if (archetype === 'venue' && citySpec) {
    const primaryKind: TravelVenueKind = venueKind ?? 'restaurant';
    const secondaryKind: TravelVenueKind = primaryKind === 'hotel' ? 'restaurant' : 'hotel';
    relatedPrimaryTitle =
      primaryKind === 'hotel'
        ? `More Hotels in ${citySpec.name}`
        : primaryKind === 'cafe'
          ? `More Cafes in ${citySpec.name}`
          : primaryKind === 'bar'
            ? `More Bars in ${citySpec.name}`
            : `More Restaurants in ${citySpec.name}`;
    relatedSecondaryTitle =
      secondaryKind === 'hotel' ? `Where to Stay in ${citySpec.name}` : `Where to Eat in ${citySpec.name}`;

    const [pRes, sRes] = await Promise.allSettled([
      fetchGeoDbRows(citySpec.spaceId, {
        typeId: getVenueTypeIdForCity(citySpec, primaryKind),
        properties: RELATED_PLACE_PROPS,
        pageSize: 10,
        revalidate: REVALIDATE_S,
      }),
      fetchGeoDbRows(citySpec.spaceId, {
        typeId: getVenueTypeIdForCity(citySpec, secondaryKind),
        properties: RELATED_PLACE_PROPS,
        pageSize: 8,
        revalidate: REVALIDATE_S,
      }),
    ]);

    relatedPrimaryFailed = pRes.status === 'rejected';
    relatedSecondaryFailed = sRes.status === 'rejected';
    if (pRes.status === 'fulfilled') {
      relatedPrimary = (pRes.value.rows ?? [])
        .filter(r => r.entityId !== entityId)
        .map(r => mapRelatedRow(r, primaryKind, citySpec.spaceId, citySpec.name, citySpec.country))
        .filter((x): x is TravelPlaceCardModel => x !== null)
        .slice(0, 8);
    }
    if (sRes.status === 'fulfilled') {
      relatedSecondary = (sRes.value.rows ?? [])
        .filter(r => r.entityId !== entityId)
        .map(r => mapRelatedRow(r, secondaryKind, citySpec.spaceId, citySpec.name, citySpec.country))
        .filter((x): x is TravelPlaceCardModel => x !== null)
        .slice(0, 8);
    }
  } else if (archetype === 'travel-guide' && citySpec) {
    relatedPrimaryTitle = `Top Restaurants in ${citySpec.name}`;
    relatedSecondaryTitle = `Top Hotels in ${citySpec.name}`;
    const [pRes, sRes] = await Promise.allSettled([
      fetchGeoDbRows(citySpec.spaceId, {
        typeId: getVenueTypeIdForCity(citySpec, 'restaurant'),
        properties: RELATED_PLACE_PROPS,
        pageSize: 8,
        revalidate: REVALIDATE_S,
      }),
      fetchGeoDbRows(citySpec.spaceId, {
        typeId: getVenueTypeIdForCity(citySpec, 'hotel'),
        properties: RELATED_PLACE_PROPS,
        pageSize: 8,
        revalidate: REVALIDATE_S,
      }),
    ]);
    relatedPrimaryFailed = pRes.status === 'rejected';
    relatedSecondaryFailed = sRes.status === 'rejected';
    if (pRes.status === 'fulfilled') {
      relatedPrimary = (pRes.value.rows ?? [])
        .map(r => mapRelatedRow(r, 'restaurant', citySpec.spaceId, citySpec.name, citySpec.country))
        .filter((x): x is TravelPlaceCardModel => x !== null)
        .slice(0, 8);
    }
    if (sRes.status === 'fulfilled') {
      relatedSecondary = (sRes.value.rows ?? [])
        .map(r => mapRelatedRow(r, 'hotel', citySpec.spaceId, citySpec.name, citySpec.country))
        .filter((x): x is TravelPlaceCardModel => x !== null)
        .slice(0, 8);
    }
  } else {
    relatedPrimaryTitle = archetype === 'attraction' ? 'More Iconic Attractions' : 'Iconic Attractions & Wonders';
    relatedSecondaryTitle = 'Featured World Destinations';

    const [attrRes, destRes] = await Promise.allSettled([
      fetchGeoDbRows(TRAVEL_SPACES.ROOT, {
        subspaces: true,
        typeId: TRAVEL_TYPES.ATTRACTION,
        properties: RELATED_PLACE_PROPS,
        pageSize: 10,
        revalidate: REVALIDATE_S,
      }),
      fetchGeoDbRows(TRAVEL_SPACES.ROOT, {
        subspaces: true,
        typeId: TRAVEL_TYPES.DESTINATION,
        properties: RELATED_PLACE_PROPS,
        pageSize: 10,
        revalidate: REVALIDATE_S,
      }),
    ]);
    relatedPrimaryFailed = attrRes.status === 'rejected';
    relatedSecondaryFailed = destRes.status === 'rejected';
    if (attrRes.status === 'fulfilled') {
      relatedPrimary = (attrRes.value.rows ?? [])
        .filter(r => r.entityId !== entityId)
        .map(r => mapRelatedRow(r, 'attraction', TRAVEL_SPACES.WORLD_DESTINATIONS))
        .filter((x): x is TravelPlaceCardModel => x !== null)
        .slice(0, 8);
    }
    if (destRes.status === 'fulfilled') {
      relatedSecondary = (destRes.value.rows ?? [])
        .filter(r => r.entityId !== entityId)
        .map(r => mapRelatedRow(r, 'destination', TRAVEL_SPACES.WORLD_DESTINATIONS))
        .filter((x): x is TravelPlaceCardModel => x !== null)
        .slice(0, 8);
    }
  }

  const model: TravelEntityDetailModel = {
    id: entityId,
    spaceId,
    spaceName,
    archetype,
    venueKind,
    transitKind,
    name,
    description: cellText(row, TRAVEL_PROPERTIES.DESCRIPTION),
    types,
    imageUrl: resolveKnowledgeImageUrl(cellText(row, TRAVEL_PROPERTIES.IMAGE), 1200),
    coordinates,
    cityContext: citySpec ? { slug: citySpec.slug, name: citySpec.name, spaceId: citySpec.spaceId } : null,
    country,
    locatedIn,
    neighborhood: cellText(row, TRAVEL_PROPERTIES.NEIGHBORHOOD),
    bestTimeToVisit: cellText(row, TRAVEL_PROPERTIES.BEST_TIME_TO_VISIT),
    tripDurationDays: cellNumber(row, TRAVEL_PROPERTIES.TRIP_DURATION_DAYS),
    annualVisitors: cellNumber(row, TRAVEL_PROPERTIES.ANNUAL_VISITORS),
    isUnesco: cellBoolean(row, TRAVEL_PROPERTIES.IS_UNESCO_SITE) === true,
    wikipediaPageviews: cellNumber(row, TRAVEL_PROPERTIES.WIKIPEDIA_PAGEVIEWS),
    wikipediaUrl: formatWikipediaUrl(cellText(row, TRAVEL_PROPERTIES.WIKIPEDIA)),
    wikidataId: cellText(row, TRAVEL_PROPERTIES.WIKIDATA_ID),
    nearestAirport: cellEntity(row, TRAVEL_PROPERTIES.NEAREST_AIRPORT),
    openingHours: cellText(row, TRAVEL_PROPERTIES.OPENING_HOURS),
    admissionFee: cellText(row, TRAVEL_PROPERTIES.ADMISSION_FEE),
    bookingUrl: cellText(row, TRAVEL_PROPERTIES.BOOKING_URL),
    cuisine: cellText(row, TRAVEL_PROPERTIES.CUISINE),
    priceTier: cellText(row, TRAVEL_PROPERTIES.PRICE_TIER),
    michelinStars: cellNumber(row, TRAVEL_PROPERTIES.MICHELIN_STARS),
    starRating: cellNumber(row, TRAVEL_PROPERTIES.STAR_RATING),
    airlineIata: cellText(row, TRAVEL_PROPERTIES.AIRLINE_IATA),
    airlineIcao: cellText(row, TRAVEL_PROPERTIES.AIRLINE_ICAO),
    hubAirport: cellEntity(row, TRAVEL_PROPERTIES.HUB_AIRPORT),
    visaRequirement: cellText(row, TRAVEL_PROPERTIES.VISA_REQUIREMENT),
    visaFreeDays: cellNumber(row, TRAVEL_PROPERTIES.VISA_FREE_DAYS),
    guideStops,
    extraFacts: extractExtraFacts(row, entityResponse.propertyNames ?? {}, spaceId),
    sources: (entityResponse.entitySources ?? []).map(s => ({
      spaceId: s.spaceId,
      spaceName: s.spaceName,
      statementCount: s.statementCount,
    })),
    relatedPrimaryTitle,
    relatedPrimary,
    relatedSecondaryTitle,
    relatedSecondary,
    relatedPrimaryFailed,
    relatedSecondaryFailed,
  };
  return { status: 'ok', model };
}
