'use client';

import * as React from 'react';

import { captureExperimental } from '~/core/analytics';
import type { SpaceShareMethod, SpaceSharePayload } from '~/core/templates/space-app';

import type { TravelEntityDetailModel } from './entity-models';
import type { TravelHomeTabId } from './models';

// Travel events go out as `experimental.travel_*` until they're registered in geobrowser/analytics.
// Payloads carry kinds and counts only: no names, ids, query text or trip contents.

export type TravelPlaceKindForAnalytics =
  | 'destination'
  | 'region'
  | 'attraction'
  | 'restaurant'
  | 'hotel'
  | 'cafe'
  | 'bar'
  | 'guide'
  | 'airport'
  | 'airline'
  | 'transit';

/** Where a place page was opened from: a home tab, a surface inside it, or outside Travel. */
export type TravelPlaceFrom = TravelHomeTabId | 'search' | 'map' | 'place_page' | 'link';

export type TravelMapSurface = 'map_tab' | 'discover' | 'place_page';

function track(name: string, properties: Record<string, string | number | boolean>) {
  try {
    captureExperimental(`experimental.travel_${name}`, properties);
  } catch {
    // Analytics never gets in the way.
  }
}

export function trackTravelHomeViewed(tab: TravelHomeTabId) {
  track('home_viewed', { tab });
}

export function trackTravelMapOpened(surface: TravelMapSurface) {
  track('map_opened', { surface });
}

export function trackTravelTripCreated(withPlace: boolean) {
  track('trip_created', { with_place: withPlace });
}

export function trackTravelPlaceAddedToTrip(placeKind: string) {
  track('place_added_to_trip', { place_kind: placeKind });
}

/** Trip shares are the ones pointing at the trips tab; place and space shares aren't tracked. */
export function trackTravelShare(payload: SpaceSharePayload, method: SpaceShareMethod) {
  if (payload.pathOrUrl.includes('tab=trips')) track('trip_shared', { method });
}

const SEARCH_SETTLE_MS = 1_500;
let searchTimer: ReturnType<typeof setTimeout> | null = null;

/** One event per burst of typing, with the last search's result count. */
export function trackTravelSearchUsed(resultCount: number) {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchTimer = null;
    track('search_used', { result_count: resultCount });
  }, SEARCH_SETTLE_MS);
}

const PLACE_PATH = /^\/space\/[^/?#]+\/[^/?#]+(?:[?#]|$)/;
// Long enough for a slow place page to load, short enough that a stale click can't be credited.
export const PLACE_CLICK_TTL_MS = 5_000;
let pendingClick: { from: TravelPlaceFrom; path: string; at: number } | null = null;

type PlaceLinkClick = Pick<MouseEvent, 'target' | 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>;

/**
 * Click-capture handler for a Travel surface: remembers where a place link was clicked from, for
 * the place page to report. A `data-space-surface` ancestor (search, map) overrides `from`. Clicks
 * that open another tab or window are skipped: this page won't be the one that loads.
 */
export function rememberPlaceLinkClick(event: PlaceLinkClick, from: TravelPlaceFrom, now = Date.now()) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const target = event.target instanceof Element ? event.target : null;
  const anchor = target?.closest('a[href]');
  const href = anchor?.getAttribute('href');
  if (!anchor || !href || !PLACE_PATH.test(href)) return;
  const linkTarget = anchor.getAttribute('target');
  if (linkTarget && linkTarget !== '_self') return;
  const surface = target?.closest<HTMLElement>('[data-space-surface]')?.dataset.spaceSurface;
  pendingClick = {
    from: surface === 'search' || surface === 'map' ? surface : from,
    path: new URL(href, window.location.href).pathname,
    at: now,
  };
}

/** The remembered click's surface if it led to `path` within the TTL; consumed either way. */
function takePlaceClickFrom(path: string, now: number): TravelPlaceFrom | null {
  const click = pendingClick;
  pendingClick = null;
  return click && click.path === path && now - click.at <= PLACE_CLICK_TTL_MS ? click.from : null;
}

export function travelPlaceKind(model: TravelEntityDetailModel): TravelPlaceKindForAnalytics {
  switch (model.archetype) {
    case 'venue':
      return model.venueKind ?? 'restaurant';
    case 'attraction':
      return 'attraction';
    case 'travel-guide':
      return 'guide';
    case 'transit':
      return model.transitKind === 'airport' || model.transitKind === 'airline' ? model.transitKind : 'transit';
    default:
      return model.types.some(t => t.name === 'TravelRegion') ? 'region' : 'destination';
  }
}

/** Reports one place_opened per place page view, and marks links clicked on it as from the place page. */
export function useTravelPlaceOpened(model: TravelEntityDetailModel) {
  const kind = travelPlaceKind(model);
  React.useEffect(() => {
    const from = takePlaceClickFrom(window.location.pathname, Date.now()) ?? 'link';
    track('place_opened', { place_kind: kind, from });
    const onClick = (event: MouseEvent) => rememberPlaceLinkClick(event, 'place_page');
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [model.id, kind]);
}
