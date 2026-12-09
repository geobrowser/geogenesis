import { cleanup, fireEvent, render } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TravelEntityDetailModel } from './entity-models';
import {
  rememberPlaceLinkClick,
  trackTravelSearchUsed,
  trackTravelShare,
  travelPlaceKind,
  useTravelPlaceOpened,
} from './travel-analytics';
import { type TravelTripItem, createTravelTrip, resetTravelTripsForTests, toggleItemInTravelTrip } from './trips-store';

const captureExperimental = vi.hoisted(() => vi.fn());
vi.mock('~/core/analytics', () => ({ captureExperimental }));

const ITEM: TravelTripItem = {
  id: 'jiro-1',
  spaceId: '434068c434ab44bc95f226612e2b829d',
  name: 'Sukiyabashi Jiro',
  kind: 'restaurant',
  category: 'restaurant',
  imageUrl: null,
  country: 'Japan',
  cityName: 'Tokyo',
  neighborhood: null,
  coordinates: null,
  priceTier: null,
  michelinStars: null,
  bestTimeToVisit: null,
  addedAt: '2026-12-07T00:00:00.000Z',
};

function model(overrides: Partial<TravelEntityDetailModel>): TravelEntityDetailModel {
  return { id: 'p1', archetype: 'destination', types: [], ...overrides } as TravelEntityDetailModel;
}

function PlacePage({ place }: { place: TravelEntityDetailModel }) {
  useTravelPlaceOpened(place);
  return <a href="/space/aaaa/bbbb">Related place</a>;
}

beforeEach(() => {
  captureExperimental.mockReset();
  resetTravelTripsForTests();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('travel analytics', () => {
  it('reports a place opened from the surface its link was clicked in', () => {
    document.body.innerHTML =
      '<div data-space-surface="search"><a id="hit" href="/space/aaaa/bbbb">Hit</a></div><a id="card" href="/space/cccc/dddd">Card</a>';
    rememberPlaceLinkClick({ target: document.getElementById('hit') }, 'discover');
    const { unmount } = render(<PlacePage place={model({ archetype: 'venue', venueKind: 'hotel' })} />);
    expect(captureExperimental).toHaveBeenLastCalledWith('experimental.travel_place_opened', {
      place_kind: 'hotel',
      from: 'search',
    });
    unmount();

    rememberPlaceLinkClick({ target: document.getElementById('card') }, 'eat-and-stay');
    render(<PlacePage place={model({ id: 'p2' })} />);
    expect(captureExperimental).toHaveBeenLastCalledWith('experimental.travel_place_opened', {
      place_kind: 'destination',
      from: 'eat-and-stay',
    });
  });

  it('reports a direct visit as from a link, and links clicked on a place page as from it', () => {
    const { getByText } = render(<PlacePage place={model({ archetype: 'attraction' })} />);
    expect(captureExperimental).toHaveBeenLastCalledWith('experimental.travel_place_opened', {
      place_kind: 'attraction',
      from: 'link',
    });
    fireEvent.click(getByText('Related place'));
    cleanup();
    render(<PlacePage place={model({ id: 'p3' })} />);
    expect(captureExperimental).toHaveBeenLastCalledWith('experimental.travel_place_opened', {
      place_kind: 'destination',
      from: 'place_page',
    });
  });

  it('ignores clicks that are not on a place link', () => {
    document.body.innerHTML = '<a id="tab" href="/space/aaaa?tab=map">Map</a>';
    rememberPlaceLinkClick({ target: document.getElementById('tab') }, 'discover');
    render(<PlacePage place={model({})} />);
    expect(captureExperimental).toHaveBeenLastCalledWith('experimental.travel_place_opened', {
      place_kind: 'destination',
      from: 'link',
    });
  });

  it('maps place kinds without names or ids', () => {
    expect(travelPlaceKind(model({ archetype: 'transit', transitKind: 'airport' }))).toBe('airport');
    expect(travelPlaceKind(model({ archetype: 'transit', transitKind: 'transit-hub' }))).toBe('transit');
    expect(travelPlaceKind(model({ types: [{ id: 't', name: 'TravelRegion' }] }))).toBe('region');
    expect(travelPlaceKind(model({ archetype: 'travel-guide' }))).toBe('guide');
  });

  it('sends one search event per burst of typing, with the last result count and no query', () => {
    vi.useFakeTimers();
    trackTravelSearchUsed(12);
    vi.advanceTimersByTime(500);
    trackTravelSearchUsed(3);
    expect(captureExperimental).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_500);
    expect(captureExperimental).toHaveBeenCalledTimes(1);
    expect(captureExperimental).toHaveBeenCalledWith('experimental.travel_search_used', { result_count: 3 });
  });

  it('tracks trip shares only', () => {
    trackTravelShare({ title: 'Travel', pathOrUrl: '/space/aaaa' }, 'x');
    trackTravelShare({ title: 'Jiro', pathOrUrl: '/space/aaaa/bbbb' }, 'copy_link');
    expect(captureExperimental).not.toHaveBeenCalled();
    trackTravelShare({ title: 'Summer', pathOrUrl: '/space/aaaa?tab=trips' }, 'copy_text');
    expect(captureExperimental).toHaveBeenCalledWith('experimental.travel_trip_shared', { method: 'copy_text' });
  });

  it('tracks trip creation and places added, not removed', () => {
    const trip = createTravelTrip({ name: 'Tokyo', initialItem: ITEM })!;
    expect(captureExperimental.mock.calls).toEqual([
      ['experimental.travel_trip_created', { with_place: true }],
      ['experimental.travel_place_added_to_trip', { place_kind: 'restaurant' }],
    ]);
    captureExperimental.mockClear();

    toggleItemInTravelTrip(trip.id, ITEM);
    expect(captureExperimental).not.toHaveBeenCalled();
    toggleItemInTravelTrip(trip.id, ITEM);
    expect(captureExperimental).toHaveBeenCalledWith('experimental.travel_place_added_to_trip', {
      place_kind: 'restaurant',
    });
  });
});
