import { cache } from 'react';

import 'server-only';

import { fetchGeoDbRows, fetchGeoDbScreen, fetchGeoDbSpaces } from '~/core/io/geodb';

import { TRAVEL_TAB_SHELVES } from './home-tabs';
import type {
  TravelCarrierRowModel,
  TravelHomeShelfData,
  TravelHomeShelfId,
  TravelHomeShelves,
  TravelHomeTabId,
  TravelPlaceCardModel,
  TravelPlacePage,
  TravelShelf,
} from './models';
import { FLAGSHIP_CITY_SPACES, TRAVEL_SPACES, TRAVEL_TYPES, getVenueTypeIdForCity } from './ontology';
import {
  ATTRACTION_PROPERTIES,
  CARRIER_PROPERTIES,
  DESTINATION_PROPERTIES,
  VENUE_PROPERTIES,
  buildDynamicCityList,
  buildInitialMapPins,
  mapRowsToCarriers,
  mapRowsToPlaceCards,
  rankByVisualRichness,
} from './travel-rows';

/** Curated data that changes rarely. */
const REVALIDATE_S = 300;
/** Shelves the page reads fine without: counts, the live city list, regions, venue samples. */
const OPTIONAL_TIMEOUT_MS = 4_000;
/** Paris, Tokyo, NYC, Rome, London, Kyoto. */
const VENUE_SAMPLE_CITIES = FLAGSHIP_CITY_SPACES.slice(0, 6);

const EMPTY_PAGE: TravelPlacePage = { items: [], cursor: null, reading: null };

async function settle<T>(work: Promise<T>, fallback: T): Promise<TravelShelf<T>> {
  try {
    return { data: await work, failed: false };
  } catch {
    return { data: fallback, failed: true };
  }
}

const loadCities = cache(async () => {
  const spaces = await fetchGeoDbSpaces({ revalidate: REVALIDATE_S, timeoutMs: OPTIONAL_TIMEOUT_MS }).catch(() => []);
  return buildDynamicCityList(spaces);
});

const loadStats = cache(async (spaceId: string): Promise<TravelHomeShelfData['stats']> => {
  const [screen, cities] = await Promise.all([
    fetchGeoDbScreen(spaceId, { revalidate: REVALIDATE_S, timeoutMs: OPTIONAL_TIMEOUT_MS }).catch(() => null),
    loadCities(),
  ]);
  if (!screen) return null;
  // Missing, partial and zero counts stay undefined, so nothing shows "0" for a count we don't know.
  const count = new Map<string, number>();
  for (const t of screen.schema.types ?? []) {
    if (typeof t.members === 'number' && t.members > 0 && !t.membersPartial) count.set(t.id, t.members);
  }
  return {
    destinations: count.get(TRAVEL_TYPES.DESTINATION),
    attractions: count.get(TRAVEL_TYPES.ATTRACTION),
    regions: count.get(TRAVEL_TYPES.TRAVEL_REGION),
    airports: count.get(TRAVEL_TYPES.AIRPORT),
    airlines: count.get(TRAVEL_TYPES.AIRLINE),
    flightRoutes: count.get(TRAVEL_TYPES.FLIGHT_ROUTE),
    flagshipCities: cities.length > 0 ? cities.length : undefined,
  };
});

const loadPlacePage = cache(
  (spaceId: string, kind: 'destination' | 'attraction'): Promise<TravelShelf<TravelPlacePage>> =>
    settle(
      fetchGeoDbRows(spaceId, {
        subspaces: true,
        typeId: kind === 'destination' ? TRAVEL_TYPES.DESTINATION : TRAVEL_TYPES.ATTRACTION,
        properties: kind === 'destination' ? DESTINATION_PROPERTIES : ATTRACTION_PROPERTIES,
        pageSize: 32,
        revalidate: REVALIDATE_S,
      }).then(page => ({
        items: rankByVisualRichness(mapRowsToPlaceCards(page, kind, TRAVEL_SPACES.WORLD_DESTINATIONS)),
        cursor: page.cursor ?? null,
        reading: page.reading ?? null,
      })),
      EMPTY_PAGE
    )
);

const loadRegions = cache((spaceId: string): Promise<TravelShelf<readonly TravelPlaceCardModel[]>> =>
  settle(
    fetchGeoDbRows(spaceId, {
      subspaces: true,
      typeId: TRAVEL_TYPES.TRAVEL_REGION,
      properties: DESTINATION_PROPERTIES,
      pageSize: 20,
      revalidate: REVALIDATE_S,
      timeoutMs: OPTIONAL_TIMEOUT_MS,
    }).then(page => rankByVisualRichness(mapRowsToPlaceCards(page, 'region', TRAVEL_SPACES.WORLD_DESTINATIONS))),
    []
  )
);

const loadCarriers = cache(
  (spaceId: string, kind: 'airport' | 'airline'): Promise<TravelShelf<readonly TravelCarrierRowModel[]>> =>
    settle(
      fetchGeoDbRows(spaceId, {
        subspaces: true,
        typeId: kind === 'airport' ? TRAVEL_TYPES.AIRPORT : TRAVEL_TYPES.AIRLINE,
        properties: CARRIER_PROPERTIES,
        pageSize: 24,
        revalidate: REVALIDATE_S,
      }).then(page => mapRowsToCarriers(page, kind, TRAVEL_SPACES.GLOBAL_AIRLINES)),
      []
    )
);

/** One sample per city, merged: failed only when every city failed. */
const loadVenueSample = cache(
  async (kind: 'restaurant' | 'hotel'): Promise<TravelShelf<readonly TravelPlaceCardModel[]>> => {
    const results = await Promise.allSettled(
      VENUE_SAMPLE_CITIES.map(async city => {
        const page = await fetchGeoDbRows(city.spaceId, {
          typeId: getVenueTypeIdForCity(city, kind),
          properties: VENUE_PROPERTIES,
          pageSize: kind === 'restaurant' ? 6 : 5,
          revalidate: REVALIDATE_S,
          timeoutMs: OPTIONAL_TIMEOUT_MS,
        });
        return mapRowsToPlaceCards(page, kind, city.spaceId, city.name, city.country);
      })
    );
    return {
      data: rankByVisualRichness(results.flatMap(res => (res.status === 'fulfilled' ? res.value : []))),
      failed: results.every(res => res.status === 'rejected'),
    };
  }
);

/** Without airports, so the map doesn't wait on them; the client adds their pins when they arrive. */
const loadMapPins = cache(async (spaceId: string) => {
  const [destinations, attractions, flagshipCities] = await Promise.all([
    loadPlacePage(spaceId, 'destination'),
    loadPlacePage(spaceId, 'attraction'),
    loadCities(),
  ]);
  return buildInitialMapPins({
    destinations: destinations.data.items,
    attractions: attractions.data.items,
    flagshipCities,
    airports: [],
  });
});

const SHELF_LOADERS: { [K in TravelHomeShelfId]: (spaceId: string) => Promise<TravelHomeShelfData[K]> } = {
  stats: loadStats,
  cities: () => loadCities(),
  destinations: spaceId => loadPlacePage(spaceId, 'destination'),
  regions: loadRegions,
  attractions: spaceId => loadPlacePage(spaceId, 'attraction'),
  dining: () => loadVenueSample('restaurant'),
  stays: () => loadVenueSample('hotel'),
  airports: spaceId => loadCarriers(spaceId, 'airport'),
  airlines: spaceId => loadCarriers(spaceId, 'airline'),
  mapPins: loadMapPins,
};

type MutableShelves = { -readonly [K in TravelHomeShelfId]?: Promise<TravelHomeShelfData[K]> };

function startShelf<K extends TravelHomeShelfId>(shelves: MutableShelves, id: K, spaceId: string) {
  shelves[id] = SHELF_LOADERS[id](spaceId) as MutableShelves[K];
}

/**
 * Starts the shelves `tab` renders without awaiting them; each streams into its own Suspense
 * boundary. Loaders are per-request `cache()`d, so shared inputs (cities, map pin sources) load once.
 */
export function startTravelHomeShelves(spaceId: string, tab: TravelHomeTabId): TravelHomeShelves {
  const shelves: MutableShelves = {};
  for (const id of TRAVEL_TAB_SHELVES[tab]) startShelf(shelves, id, spaceId);
  return shelves;
}
