import type { TravelHomeShelfId, TravelHomeTabId } from './models';

export const TRAVEL_HOME_TABS: readonly TravelHomeTabId[] = [
  'discover',
  'destinations',
  'attractions',
  'eat-and-stay',
  'map',
  'transit',
  'trips',
];

export function normalizeTravelTab(raw?: string): TravelHomeTabId {
  return (TRAVEL_HOME_TABS as readonly (string | undefined)[]).includes(raw) ? (raw as TravelHomeTabId) : 'discover';
}

/** Shelves each tab renders. `stats` feeds the header badges on every tab. */
export const TRAVEL_TAB_SHELVES: Record<TravelHomeTabId, readonly TravelHomeShelfId[]> = {
  discover: ['stats', 'cities', 'destinations', 'regions', 'attractions', 'dining', 'stays', 'mapPins', 'airports'],
  destinations: ['stats', 'destinations', 'regions'],
  attractions: ['stats', 'cities', 'attractions'],
  'eat-and-stay': ['stats', 'cities', 'dining', 'stays'],
  map: ['stats', 'cities', 'mapPins', 'airports'],
  transit: ['stats', 'airports', 'airlines'],
  trips: ['stats'],
};
