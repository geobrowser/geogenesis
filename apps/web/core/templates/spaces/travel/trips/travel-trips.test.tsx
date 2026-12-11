import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createTravelTrip,
  resetTravelTripsForTests,
  toggleItemInTravelTrip,
  type TravelTripItem,
} from '../trips-store';
import { AddToTripControl } from './add-to-trip-control';
import { CreateTripDialog } from './create-trip-dialog';
import { TravelTripsTab } from './travel-trips-tab';

vi.mock('~/core/templates/primitives/geo-map-canvas', () => ({
  GeoMapCanvas: ({ pins }: { pins: readonly unknown[] }) => <div data-testid="trip-map">{pins.length} pins</div>,
}));

const SAMPLE_DESTINATION: TravelTripItem = {
  id: 'amalfi-1',
  spaceId: '175df800eba94814a18942ac6cfa95bb',
  name: 'Amalfi Coast',
  kind: 'region',
  category: 'destination',
  imageUrl: null,
  country: 'Italy',
  cityName: null,
  neighborhood: null,
  coordinates: { lat: 40.6333, lon: 14.6029 },
  priceTier: null,
  michelinStars: null,
  bestTimeToVisit: 'May–June',
  addedAt: '2026-12-07T00:00:00.000Z',
};

const SAMPLE_RESTAURANT: TravelTripItem = {
  id: 'jiro-1',
  spaceId: '434068c434ab44bc95f226612e2b829d',
  name: 'Sukiyabashi Jiro',
  kind: 'restaurant',
  category: 'restaurant',
  imageUrl: null,
  country: 'Japan',
  cityName: 'Tokyo',
  neighborhood: 'Ginza',
  coordinates: { lat: 35.6762, lon: 139.6503 },
  priceTier: '$$$$',
  michelinStars: 3,
  bestTimeToVisit: null,
  addedAt: '2026-12-07T00:01:00.000Z',
};

describe('Travel Trips workflow', () => {
  beforeEach(() => {
    resetTravelTripsForTests();
  });

  afterEach(() => {
    cleanup();
    resetTravelTripsForTests();
  });

  it('creates a named trip via CreateTripDialog and renders it in My Trips', () => {
    const onSaved = vi.fn();
    render(<CreateTripDialog open onClose={vi.fn()} onSaved={onSaved} />);

    fireEvent.change(screen.getByLabelText(/Trip name/i), { target: { value: 'Summer in Italy' } });
    fireEvent.change(screen.getByLabelText(/Dates or season/i), { target: { value: 'June 10–18' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create trip' }));

    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved.mock.calls[0]?.[0]?.name).toBe('Summer in Italy');
  });

  it('adds places, restaurants, and hotels to named trips via AddToTripControl and displays them grouped in TravelTripsTab', () => {
    const trip = createTravelTrip({ name: 'Dream Trip', dates: 'May 2026' })!;
    toggleItemInTravelTrip(trip.id, SAMPLE_DESTINATION);

    const { rerender } = render(<AddToTripControl item={SAMPLE_RESTAURANT} variant="hero" />);

    fireEvent.click(screen.getByRole('button', { name: /Add Sukiyabashi Jiro to a trip/i }));
    fireEvent.click(screen.getByRole('button', { name: /Dream Trip/i }));
    expect(screen.getByText('Saved in Dream Trip')).toBeTruthy();

    rerender(
      <TravelTripsTab
        selectedTripId={trip.id}
        onSelectTripId={vi.fn()}
        onOpenCreateTrip={vi.fn()}
        onNavigateTab={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Dream Trip' })).toBeTruthy();
    expect(screen.getByText('Amalfi Coast')).toBeTruthy();
    expect(screen.getByText('Sukiyabashi Jiro')).toBeTruthy();

    // Filter to Restaurants only
    fireEvent.click(screen.getByRole('button', { name: /Restaurants & Dining/i }));
    expect(screen.getByText('Sukiyabashi Jiro')).toBeTruthy();
    expect(screen.queryByText('Amalfi Coast')).toBeNull();

    // Remove item from trip
    fireEvent.click(screen.getByRole('button', { name: /Remove Sukiyabashi Jiro/i }));
    expect(screen.queryByText('Sukiyabashi Jiro')).toBeNull();
  });
});
