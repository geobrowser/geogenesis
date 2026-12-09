import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TravelEntityDetailModel } from './entity-models';
import {
  PLACE_CLICK_TTL_MS,
  type TravelPlaceFrom,
  rememberPlaceLinkClick,
  trackTravelSearchUsed,
  trackTravelShare,
  travelPlaceKind,
  useTravelPlaceOpened,
} from './travel-analytics';
import { type TravelTripItem, resetTravelTripsForTests, useTripActions } from './trips-store';

const captureExperimental = vi.hoisted(() => vi.fn());
vi.mock('~/core/analytics', () => ({ captureExperimental }));
vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => ({ ready: true, authenticated: false, user: null }),
  useWallets: () => ({ ready: true, wallets: [] }),
}));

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
  vi.unstubAllGlobals();
});

const PLAIN_CLICK = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

function clickOn(id: string, from: TravelPlaceFrom, extra: Partial<typeof PLAIN_CLICK> = {}, at?: number) {
  rememberPlaceLinkClick({ ...PLAIN_CLICK, ...extra, target: document.getElementById(id) }, from, at);
}

/** Renders the place page as if the browser were at `path`. */
function openPlace(path: string, place: TravelEntityDetailModel) {
  window.history.replaceState(null, '', path);
  return render(<PlacePage place={place} />);
}

function lastFrom() {
  return captureExperimental.mock.lastCall?.[1].from;
}

describe('travel analytics', () => {
  it('reports a place opened from the surface its link was clicked in', () => {
    document.body.innerHTML =
      '<div data-space-surface="search"><a id="hit" href="/space/aaaa/bbbb">Hit</a></div><a id="card" href="/space/cccc/dddd?tab=x">Card</a>';
    clickOn('hit', 'discover');
    const { unmount } = openPlace('/space/aaaa/bbbb', model({ archetype: 'venue', venueKind: 'hotel' }));
    expect(captureExperimental).toHaveBeenLastCalledWith('experimental.travel_place_opened', {
      place_kind: 'hotel',
      from: 'search',
    });
    unmount();

    clickOn('card', 'eat-and-stay');
    openPlace('/space/cccc/dddd', model({ id: 'p2' }));
    expect(captureExperimental).toHaveBeenLastCalledWith('experimental.travel_place_opened', {
      place_kind: 'destination',
      from: 'eat-and-stay',
    });
  });

  it('reports a direct visit as from a link, and links clicked on a place page as from it', () => {
    const { getByText } = openPlace('/space/eeee/ffff', model({ archetype: 'attraction' }));
    expect(captureExperimental).toHaveBeenLastCalledWith('experimental.travel_place_opened', {
      place_kind: 'attraction',
      from: 'link',
    });
    fireEvent.click(getByText('Related place'));
    cleanup();
    openPlace('/space/aaaa/bbbb', model({ id: 'p3' }));
    expect(lastFrom()).toBe('place_page');
  });

  it('ignores clicks that are not on a place link', () => {
    document.body.innerHTML = '<a id="tab" href="/space/aaaa?tab=map">Map</a>';
    clickOn('tab', 'discover');
    openPlace('/space/aaaa/bbbb', model({}));
    expect(lastFrom()).toBe('link');
  });

  it('ignores clicks that open another tab, so they cannot credit a later visit', () => {
    document.body.innerHTML =
      '<a id="card" href="/space/aaaa/bbbb">Card</a><a id="blank" target="_blank" href="/space/aaaa/bbbb">New tab</a>';
    for (const extra of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      clickOn('card', 'discover', extra);
      openPlace('/space/aaaa/bbbb', model({}));
      expect(lastFrom()).toBe('link');
      cleanup();
    }
    clickOn('blank', 'discover');
    openPlace('/space/aaaa/bbbb', model({}));
    expect(lastFrom()).toBe('link');
  });

  it('credits a click only to the page it led to, within a few seconds', () => {
    document.body.innerHTML = '<a id="card" href="/space/aaaa/bbbb">Card</a>';
    clickOn('card', 'discover');
    openPlace('/space/cccc/dddd', model({}));
    expect(lastFrom()).toBe('link');
    cleanup();

    clickOn('card', 'discover', {}, Date.now() - PLACE_CLICK_TTL_MS - 1);
    openPlace('/space/aaaa/bbbb', model({}));
    expect(lastFrom()).toBe('link');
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

  it('tracks trip creation and places added, not removed', async () => {
    // Signed out, with Relay off: trips stay on this device.
    vi.stubGlobal('fetch', async () => Response.json({ enabled: false, signedIn: false, chains: [] }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useTripActions(), {
      wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
    });
    await waitFor(() => expect(queryClient.getQueryData(['travel-trips', 'relay-session', null])).toBeDefined());
    let trip = null as ReturnType<typeof result.current.createTrip>;
    act(() => {
      trip = result.current.createTrip({ name: 'Tokyo', initialItem: ITEM });
    });
    expect(captureExperimental.mock.calls).toEqual([
      ['experimental.travel_trip_created', { with_place: true }],
      ['experimental.travel_place_added_to_trip', { place_kind: 'restaurant' }],
    ]);
    captureExperimental.mockClear();

    act(() => result.current.toggleItem(trip!, ITEM));
    expect(captureExperimental).not.toHaveBeenCalled();
    act(() => result.current.toggleItem({ ...trip!, items: [] }, ITEM));
    expect(captureExperimental).toHaveBeenCalledWith('experimental.travel_place_added_to_trip', {
      place_kind: 'restaurant',
    });
  });
});
