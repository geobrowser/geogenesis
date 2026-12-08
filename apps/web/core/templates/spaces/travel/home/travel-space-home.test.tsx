import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TravelSpaceHomeModel } from '../models';
import { fetchCityAttractionsClient, fetchMoreTravelPlacesClient } from '../queries.client';
import { TravelSpaceHome } from './travel-space-home';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

vi.mock('~/core/templates/primitives/geo-map-canvas', () => ({
  GeoMapCanvas: ({ pins, ariaLabel }: { pins: readonly unknown[]; ariaLabel?: string }) => (
    <div data-testid="mock-geo-map" aria-label={ariaLabel}>
      {pins.length} map pins
    </div>
  ),
}));

vi.mock('../queries.client', () => ({
  fetchCityAttractionsClient: vi.fn(async () => [
    {
      id: 'paris-attr-1',
      spaceId: '61559f89ee4447c3ad1dda9799fb57e1',
      name: 'Eiffel Tower',
      description: 'Wrought-iron lattice tower on the Champ de Mars.',
      kind: 'attraction',
      imageUrl: null,
      coordinates: { lat: 48.8584, lon: 2.2945 },
      country: 'France',
      cityName: 'Paris',
      neighborhood: '7th Arrondissement',
      bestTimeToVisit: null,
      tripDurationDays: null,
      annualVisitors: null,
      isUnesco: false,
      wikipediaPageviews: null,
      nearestAirport: null,
      cuisine: null,
      priceTier: null,
      michelinStars: null,
      starRating: null,
      openingHours: null,
      admissionFee: null,
      bookingUrl: null,
    },
  ]),
  fetchCityVenuesClient: vi.fn(async () => []),
  fetchMoreTravelPlacesClient: vi.fn(async () => ({ items: [], cursor: null, reading: null })),
  searchTravelSpaceClient: vi.fn(async () => []),
}));

const MOCK_MODEL: TravelSpaceHomeModel = {
  spaceId: '50c40aa5b7284f6ebcc3c643deaa30f2',
  spaceName: 'Travel',
  reading: 'r1',
  stats: {
    destinations: 6363,
    attractions: 1514,
    regions: 20,
    airports: 1472,
    airlines: 1253,
    flightRoutes: 2500,
    flagshipCities: 2,
  },
  destinations: [
    {
      id: 'dest-1',
      spaceId: '175df800eba94814a18942ac6cfa95bb',
      name: 'Santorini',
      description: 'Volcanic Cycladic island with cliffside whitewashed towns.',
      kind: 'destination',
      imageUrl: null,
      coordinates: { lat: 36.3932, lon: 25.4615 },
      country: 'Greece',
      cityName: null,
      neighborhood: null,
      bestTimeToVisit: 'May–Sep',
      tripDurationDays: 4,
      annualVisitors: null,
      isUnesco: false,
      wikipediaPageviews: 950000,
      nearestAirport: 'Santorini Airport',
      cuisine: null,
      priceTier: null,
      michelinStars: null,
      starRating: null,
      openingHours: null,
      admissionFee: null,
      bookingUrl: null,
    },
  ],
  destinationsCursor: null,
  destinationsReading: null,
  travelRegions: [
    {
      id: 'reg-1',
      spaceId: '175df800eba94814a18942ac6cfa95bb',
      name: 'Amalfi Coast',
      description: 'UNESCO cliffside coastline in Campania.',
      kind: 'region',
      imageUrl: null,
      coordinates: { lat: 40.6333, lon: 14.6029 },
      country: 'Italy',
      cityName: null,
      neighborhood: null,
      bestTimeToVisit: 'May–Jun',
      tripDurationDays: 4,
      annualVisitors: null,
      isUnesco: true,
      wikipediaPageviews: 500000,
      nearestAirport: null,
      cuisine: null,
      priceTier: null,
      michelinStars: null,
      starRating: null,
      openingHours: null,
      admissionFee: null,
      bookingUrl: null,
    },
  ],
  attractions: [
    {
      id: 'attr-1',
      spaceId: '175df800eba94814a18942ac6cfa95bb',
      name: 'Colosseum',
      description: 'Flavian Amphitheatre in the center of Rome.',
      kind: 'attraction',
      imageUrl: null,
      coordinates: { lat: 41.8902, lon: 12.4922 },
      country: 'Italy',
      cityName: null,
      neighborhood: null,
      bestTimeToVisit: null,
      tripDurationDays: null,
      annualVisitors: null,
      isUnesco: true,
      wikipediaPageviews: 2500000,
      nearestAirport: null,
      cuisine: null,
      priceTier: null,
      michelinStars: null,
      starRating: null,
      openingHours: null,
      admissionFee: null,
      bookingUrl: null,
    },
  ],
  attractionsCursor: null,
  attractionsReading: null,
  flagshipCities: [
    {
      slug: 'paris',
      spaceId: '61559f89ee4447c3ad1dda9799fb57e1',
      name: 'Paris',
      country: 'France',
      tagline: 'Landmarks, bistros, and cafes.',
      bestTimeToVisit: 'Apr–Jun',
      coordinates: { lat: 48.8566, lon: 2.3522 },
      imageUrl: 'https://example.com/paris.jpg',
    },
    {
      slug: 'tokyo',
      spaceId: '434068c434ab44bc95f226612e2b829d',
      name: 'Tokyo',
      country: 'Japan',
      tagline: 'Temples and omakase.',
      bestTimeToVisit: 'Mar–May',
      coordinates: { lat: 35.6762, lon: 139.6503 },
      imageUrl: 'https://example.com/tokyo.jpg',
    },
  ],
  featuredDining: [
    {
      id: 'rest-1',
      spaceId: '434068c434ab44bc95f226612e2b829d',
      name: 'Sukiyabashi Jiro',
      description: 'Iconic Ginza omakase counter.',
      kind: 'restaurant',
      imageUrl: null,
      coordinates: null,
      country: 'Japan',
      cityName: 'Tokyo',
      neighborhood: 'Ginza',
      bestTimeToVisit: null,
      tripDurationDays: null,
      annualVisitors: null,
      isUnesco: false,
      wikipediaPageviews: null,
      nearestAirport: null,
      cuisine: 'Edomae Sushi',
      priceTier: '$$$$',
      michelinStars: 3,
      starRating: null,
      openingHours: null,
      admissionFee: null,
      bookingUrl: null,
    },
    {
      id: 'rest-2',
      spaceId: '61559f89ee4447c3ad1dda9799fb57e1',
      name: 'Bistro Paul Bert',
      description: 'Classic Parisian bistro.',
      kind: 'restaurant',
      imageUrl: null,
      coordinates: null,
      country: 'France',
      cityName: 'Paris',
      neighborhood: '11th',
      bestTimeToVisit: null,
      tripDurationDays: null,
      annualVisitors: null,
      isUnesco: false,
      wikipediaPageviews: null,
      nearestAirport: null,
      cuisine: 'French',
      priceTier: '$$',
      michelinStars: null,
      starRating: null,
      openingHours: null,
      admissionFee: null,
      bookingUrl: null,
    },
  ],
  featuredStays: [
    {
      id: 'hotel-1',
      spaceId: '434068c434ab44bc95f226612e2b829d',
      name: 'Park Hyatt Tokyo',
      description: 'Shinjuku skyline hotel.',
      kind: 'hotel',
      imageUrl: null,
      coordinates: null,
      country: 'Japan',
      cityName: 'Tokyo',
      neighborhood: 'Shinjuku',
      bestTimeToVisit: null,
      tripDurationDays: null,
      annualVisitors: null,
      isUnesco: false,
      wikipediaPageviews: null,
      nearestAirport: null,
      cuisine: null,
      priceTier: '$$$$',
      michelinStars: null,
      starRating: 5,
      openingHours: null,
      admissionFee: null,
      bookingUrl: null,
    },
  ],
  airports: [
    {
      id: 'apt-1',
      spaceId: 'b7f60ca9e8eb4bf6b1f3dd1b7057eac3',
      name: 'Haneda Airport',
      kind: 'airport',
      code: 'HND',
      secondaryCode: 'RJTT',
      country: 'Japan',
      description: 'Primary international airport serving Tokyo.',
      coordinates: { lat: 35.5494, lon: 139.7798 },
      imageUrl: null,
    },
  ],
  airlines: [
    {
      id: 'air-1',
      spaceId: 'b7f60ca9e8eb4bf6b1f3dd1b7057eac3',
      name: 'All Nippon Airways',
      kind: 'airline',
      code: 'NH',
      secondaryCode: 'ANA',
      country: 'Japan',
      description: 'Major Japanese airline.',
      coordinates: null,
      imageUrl: null,
    },
  ],
  mapPins: [
    {
      id: 'dest-1',
      spaceId: '175df800eba94814a18942ac6cfa95bb',
      name: 'Santorini',
      kind: 'destination',
      lat: 36.3932,
      lon: 25.4615,
      subtitle: 'Greece',
    },
  ],
  failedShelves: [],
};

describe('TravelSpaceHome', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders the Discover tab with cities, regions, destinations, attractions, and dining', () => {
    render(<TravelSpaceHome model={MOCK_MODEL} />);

    expect(screen.getByRole('heading', { name: 'Travel' })).toBeTruthy();
    expect(screen.getByText('6,363')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Cities' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Vacation Destinations' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Luxury Hotels' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Best Restaurants' })).toBeTruthy();
    expect(screen.getByText('Amalfi Coast')).toBeTruthy();
    expect(screen.getAllByText('Santorini').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Colosseum').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Sukiyabashi Jiro')).toBeTruthy();
    expect(screen.getByText('Park Hyatt Tokyo')).toBeTruthy();
  });

  it('switches to Eat & Stay and filters restaurants by Michelin star', () => {
    render(<TravelSpaceHome model={MOCK_MODEL} />);

    fireEvent.click(screen.getByRole('tab', { name: /Eat & Stay/i }));
    expect(screen.getByText('Sukiyabashi Jiro')).toBeTruthy();
    expect(screen.getByText('Bistro Paul Bert')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /★ Michelin/i }));
    expect(screen.getByText('Sukiyabashi Jiro')).toBeTruthy();
    expect(screen.queryByText('Bistro Paul Bert')).toBeNull();
  });

  it('switches to Destinations and toggles UNESCO filter and List layout', () => {
    render(<TravelSpaceHome model={MOCK_MODEL} />);

    fireEvent.click(screen.getByRole('tab', { name: /Destinations/i }));
    expect(screen.getByText('Santorini')).toBeTruthy();
    expect(screen.getByText('Amalfi Coast')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'UNESCO Heritage' }));
    expect(screen.getByText('Amalfi Coast')).toBeTruthy();
    expect(screen.queryByText('Santorini')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(screen.getByText('Amalfi Coast')).toBeTruthy();
  });

  it('switches to Airports & Airlines and toggles between Airports and Airlines', () => {
    render(<TravelSpaceHome model={MOCK_MODEL} />);

    fireEvent.click(screen.getByRole('tab', { name: /Airports & Airlines/i }));
    expect(screen.getByText('Haneda Airport')).toBeTruthy();
    expect(screen.queryByText('All Nippon Airways')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Airlines/i }));
    expect(screen.getByText('All Nippon Airways')).toBeTruthy();
  });

  it('navigates to Attractions with the clicked city selected when clicking a city card', async () => {
    render(<TravelSpaceHome model={MOCK_MODEL} />);

    fireEvent.click(screen.getByRole('button', { name: /France\s*Paris/i }));
    expect(screen.getByRole('tab', { name: /Attractions/i }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Paris Attractions & Sights' })).toBeTruthy();
    expect(await screen.findByText('Eiffel Tower')).toBeTruthy();
  });

  it('shows an error with retry, not an empty state, for a shelf whose GeoDB call failed', () => {
    render(<TravelSpaceHome model={{ ...MOCK_MODEL, airports: [], failedShelves: ['airports'] }} />);

    fireEvent.click(screen.getByRole('tab', { name: /Airports & Airlines/i }));
    expect(screen.getByRole('alert').textContent).toContain('Airports didn’t load');
    expect(screen.queryByText(/No matching airports/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the empty state for a shelf that loaded with nothing in it', () => {
    render(<TravelSpaceHome model={{ ...MOCK_MODEL, airports: [], failedShelves: [] }} />);

    fireEvent.click(screen.getByRole('tab', { name: /Airports & Airlines/i }));
    expect(screen.getByText(/No matching airports/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a retry for a city whose attractions failed, and refetches on retry', async () => {
    const fetchCity = vi.mocked(fetchCityAttractionsClient);
    fetchCity.mockRejectedValueOnce(new Error('GeoDB down'));
    render(<TravelSpaceHome model={MOCK_MODEL} />);

    fireEvent.click(screen.getByRole('button', { name: /France\s*Paris/i }));
    expect((await screen.findByRole('alert')).textContent).toContain('Attractions in Paris didn’t load');

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Eiffel Tower')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('sends each page’s reading with its cursor when loading more destinations', async () => {
    const loadMore = vi.mocked(fetchMoreTravelPlacesClient);
    loadMore.mockReset();
    loadMore
      .mockResolvedValueOnce({ items: [], cursor: 'c2', reading: 'r2' })
      .mockResolvedValueOnce({ items: [], cursor: null, reading: 'r2' });
    render(<TravelSpaceHome model={{ ...MOCK_MODEL, destinationsCursor: 'c1', destinationsReading: 'r1' }} />);

    fireEvent.click(screen.getByRole('tab', { name: /Destinations/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Load more destinations' }));
    await waitFor(() => expect(loadMore).toHaveBeenCalledTimes(1));
    expect(loadMore.mock.calls[0]![0]).toMatchObject({ kind: 'destination', cursor: 'c1', reading: 'r1' });

    fireEvent.click(await screen.findByRole('button', { name: 'Load more destinations' }));
    await waitFor(() => expect(loadMore).toHaveBeenCalledTimes(2));
    expect(loadMore.mock.calls[1]![0]).toMatchObject({ cursor: 'c2', reading: 'r2' });
  });
});
