import { cache } from 'react';

import 'server-only';

import { fetchGeoDbRows, fetchGeoDbScreen, fetchGeoDbSpaces } from '~/core/io/geodb';

import type { TravelHomeShelfId, TravelPlaceCardModel, TravelSpaceHomeModel, TravelSpaceStatsModel } from './models';
import {
  FLAGSHIP_CITY_SPACES,
  type FlagshipCitySpec,
  TRAVEL_SPACES,
  TRAVEL_TYPES,
  type TravelVenueKind,
  getVenueTypeIdForCity,
} from './ontology';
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

async function fetchCityVenueSample(city: FlagshipCitySpec, kind: TravelVenueKind, pageSize = 8) {
  const typeId = getVenueTypeIdForCity(city, kind);
  const page = await fetchGeoDbRows(city.spaceId, {
    typeId,
    properties: VENUE_PROPERTIES,
    pageSize,
    revalidate: 30,
  });
  return mapRowsToPlaceCards(page, kind, city.spaceId, city.name, city.country);
}

/**
 * Loads the complete Travel Space Home payload on the server in parallel against the GeoDB API.
 *
 * Uses `Promise.allSettled` so any optional subspace or city feed degrading never blocks the
 * rest of the page from rendering, and dynamically discovers all city spaces under the Cities hub.
 */
export const loadTravelSpaceHome = cache(loadTravelSpaceHomeUncached);

async function loadTravelSpaceHomeUncached(spaceId: string = TRAVEL_SPACES.ROOT): Promise<TravelSpaceHomeModel> {
  const sampleCities = FLAGSHIP_CITY_SPACES.slice(0, 6); // Paris, Tokyo, NYC, Rome, London, Kyoto

  const [
    screenResult,
    spacesResult,
    destinationsResult,
    regionsResult,
    attractionsResult,
    airportsResult,
    airlinesResult,
    ...cityVenueResults
  ] = await Promise.allSettled([
    fetchGeoDbScreen(spaceId, { revalidate: 30 }),
    fetchGeoDbSpaces({ revalidate: 30 }),
    fetchGeoDbRows(spaceId, {
      subspaces: true,
      typeId: TRAVEL_TYPES.DESTINATION,
      properties: DESTINATION_PROPERTIES,
      pageSize: 32,
      revalidate: 30,
    }),
    fetchGeoDbRows(spaceId, {
      subspaces: true,
      typeId: TRAVEL_TYPES.TRAVEL_REGION,
      properties: DESTINATION_PROPERTIES,
      pageSize: 20,
      revalidate: 30,
    }),
    fetchGeoDbRows(spaceId, {
      subspaces: true,
      typeId: TRAVEL_TYPES.ATTRACTION,
      properties: ATTRACTION_PROPERTIES,
      pageSize: 32,
      revalidate: 30,
    }),
    fetchGeoDbRows(spaceId, {
      subspaces: true,
      typeId: TRAVEL_TYPES.AIRPORT,
      properties: CARRIER_PROPERTIES,
      pageSize: 24,
      revalidate: 30,
    }),
    fetchGeoDbRows(spaceId, {
      subspaces: true,
      typeId: TRAVEL_TYPES.AIRLINE,
      properties: CARRIER_PROPERTIES,
      pageSize: 24,
      revalidate: 30,
    }),
    ...sampleCities.map(city => fetchCityVenueSample(city, 'restaurant', 6)),
    ...sampleCities.map(city => fetchCityVenueSample(city, 'hotel', 5)),
  ]);

  const screen = screenResult.status === 'fulfilled' ? screenResult.value : null;
  const liveSpaces = spacesResult.status === 'fulfilled' ? spacesResult.value : [];
  const destinationsPage = destinationsResult.status === 'fulfilled' ? destinationsResult.value : null;
  const regionsPage = regionsResult.status === 'fulfilled' ? regionsResult.value : null;
  const attractionsPage = attractionsResult.status === 'fulfilled' ? attractionsResult.value : null;
  const airportsPage = airportsResult.status === 'fulfilled' ? airportsResult.value : null;
  const airlinesPage = airlinesResult.status === 'fulfilled' ? airlinesResult.value : null;

  const failedShelves: TravelHomeShelfId[] = [];
  const shelfResults: [TravelHomeShelfId, PromiseSettledResult<unknown>][] = [
    ['stats', screenResult],
    ['cities', spacesResult],
    ['destinations', destinationsResult],
    ['regions', regionsResult],
    ['attractions', attractionsResult],
    ['airports', airportsResult],
    ['airlines', airlinesResult],
  ];
  for (const [shelf, result] of shelfResults) {
    if (result.status === 'rejected') failedShelves.push(shelf);
  }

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
  // Dining and stays merge one call per city: failed only when every city failed.
  if (diningResults.every(res => res.status === 'rejected')) failedShelves.push('dining');
  if (stayResults.every(res => res.status === 'rejected')) failedShelves.push('stays');

  const flagshipCities = buildDynamicCityList(liveSpaces);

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
    destinationsReading: destinationsPage?.reading ?? null,
    travelRegions,
    attractions,
    attractionsCursor: attractionsPage?.cursor ?? null,
    attractionsReading: attractionsPage?.reading ?? null,
    flagshipCities,
    featuredDining,
    featuredStays,
    airports,
    airlines,
    mapPins,
    failedShelves,
  };
}
