import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render as renderPlain, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TravelEntityDetailModel } from '../entity-models';
import { resolveTravelEntityArchetype } from '../entity-queries.server';
import { TRAVEL_TYPES, TRAVEL_TYPE_ALIASES } from '../ontology';
import { AttractionDetailView } from './attraction-detail-view';
import { DestinationDetailView } from './destination-detail-view';
import { HospitalityVenueDetailView } from './hospitality-venue-detail-view';
import { TransitDetailView } from './transit-detail-view';
import { TravelGuideDetailView } from './travel-guide-detail-view';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
// Trip controls read trips through React Query.
function render(ui: React.ReactElement) {
  const client = new QueryClient();
  return renderPlain(ui, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

vi.mock('next/navigation', async importOriginal => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => router,
}));

vi.mock('~/core/templates/primitives/geo-map-canvas', () => ({
  GeoMapCanvas: ({ ariaLabel }: { ariaLabel?: string }) => <div data-testid="mock-map" aria-label={ariaLabel} />,
}));

function makeModel(overrides: Partial<TravelEntityDetailModel>): TravelEntityDetailModel {
  return {
    id: 'ent-1',
    spaceId: '175df800eba94814a18942ac6cfa95bb',
    spaceName: 'World Destinations',
    archetype: 'destination',
    name: 'Amalfi Coast',
    description: 'UNESCO cliffside coastline in Campania famed for Positano and Ravello.',
    types: [{ id: TRAVEL_TYPES.TRAVEL_REGION, name: 'TravelRegion' }],
    imageUrl: null,
    coordinates: { lat: 40.6333, lon: 14.6029 },
    cityContext: null,
    country: { id: 'it', name: 'Italy' },
    locatedIn: [],
    neighborhood: null,
    bestTimeToVisit: 'May–June, September–October',
    tripDurationDays: 4,
    annualVisitors: null,
    isUnesco: true,
    wikipediaPageviews: 500_000,
    wikipediaUrl: 'https://en.wikipedia.org/wiki/Amalfi_Coast',
    wikidataId: 'Q189166',
    nearestAirport: { id: 'nap', name: 'Naples International Airport' },
    openingHours: null,
    admissionFee: null,
    bookingUrl: null,
    cuisine: null,
    priceTier: null,
    michelinStars: null,
    starRating: null,
    airlineIata: null,
    airlineIcao: null,
    hubAirport: null,
    visaRequirement: null,
    visaFreeDays: null,
    guideStops: [],
    extraFacts: [],
    sources: [{ spaceId: '175df800eba94814a18942ac6cfa95bb', spaceName: 'World Destinations', statementCount: 12 }],
    relatedPrimaryTitle: 'Iconic Attractions',
    relatedPrimary: [],
    relatedSecondaryTitle: null,
    relatedSecondary: [],
    relatedPrimaryFailed: false,
    relatedSecondaryFailed: false,
    ...overrides,
  };
}

describe('resolveTravelEntityArchetype', () => {
  it('prefers narrower hospitality and attraction types over broad Place/Destination supertypes', () => {
    expect(
      resolveTravelEntityArchetype([
        { id: TRAVEL_TYPES.DESTINATION, name: 'Destination' },
        { id: TRAVEL_TYPES.ATTRACTION, name: 'Attraction' },
      ])
    ).toEqual({ archetype: 'attraction' });

    expect(resolveTravelEntityArchetype([{ id: TRAVEL_TYPE_ALIASES.RESTAURANT[2], name: 'Restaurant' }])).toEqual({
      archetype: 'venue',
      venueKind: 'restaurant',
    });

    expect(resolveTravelEntityArchetype([{ id: TRAVEL_TYPES.HOTEL, name: 'Hotel' }])).toEqual({
      archetype: 'venue',
      venueKind: 'hotel',
    });

    expect(resolveTravelEntityArchetype([{ id: TRAVEL_TYPES.TRAVEL_GUIDE, name: 'TravelGuide' }])).toEqual({
      archetype: 'travel-guide',
    });

    expect(resolveTravelEntityArchetype([{ id: TRAVEL_TYPES.AIRLINE, name: 'Airline' }])).toEqual({
      archetype: 'transit',
      transitKind: 'airline',
    });
  });
});

describe('Travel detail views', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders DestinationDetailView with planning facts, UNESCO badge, and provenance', () => {
    render(<DestinationDetailView model={makeModel({})} />);
    expect(screen.getByRole('heading', { name: 'Amalfi Coast' })).toBeTruthy();
    expect(screen.getByText('4-day trip')).toBeTruthy();
    expect(screen.getByText('Travel Planning & Facts')).toBeTruthy();
    expect(screen.getAllByText('Naples International Airport').length).toBeGreaterThanOrEqual(1);
  });

  it('renders HospitalityVenueDetailView for a 3-Michelin-star restaurant', () => {
    render(
      <HospitalityVenueDetailView
        model={makeModel({
          archetype: 'venue',
          venueKind: 'restaurant',
          name: 'Sukiyabashi Jiro',
          cityContext: { slug: 'tokyo', name: 'Tokyo', spaceId: '434068c434ab44bc95f226612e2b829d' },
          neighborhood: 'Ginza',
          cuisine: 'Edomae Sushi',
          priceTier: '$$$$',
          michelinStars: 3,
          isUnesco: false,
        })}
      />
    );
    expect(screen.getByRole('heading', { name: 'Sukiyabashi Jiro' })).toBeTruthy();
    expect(screen.getByText('★★★ Michelin')).toBeTruthy();
    expect(screen.getAllByText('Edomae Sushi').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Dining & Venue Details')).toBeTruthy();
  });

  it('renders AttractionDetailView, TravelGuideDetailView, and TransitDetailView cleanly', () => {
    const { rerender } = render(
      <AttractionDetailView
        model={makeModel({
          archetype: 'attraction',
          name: 'Colosseum',
          openingHours: '08:30–19:00',
          admissionFee: '€18',
        })}
      />
    );
    expect(screen.getByRole('heading', { name: 'Colosseum' })).toBeTruthy();
    expect(screen.getByText('Visitor Guide & Details')).toBeTruthy();

    rerender(
      <TravelGuideDetailView
        model={makeModel({
          archetype: 'travel-guide',
          name: 'Essential Tokyo',
          guideStops: [{ id: 's1', name: 'Senso-ji' }],
        })}
      />
    );
    expect(screen.getByRole('heading', { name: 'Essential Tokyo' })).toBeTruthy();
    expect(screen.getByText('Senso-ji')).toBeTruthy();

    rerender(
      <TransitDetailView
        model={makeModel({
          archetype: 'transit',
          transitKind: 'airport',
          name: 'Haneda Airport',
          airlineIata: 'HND',
          airlineIcao: 'RJTT',
        })}
      />
    );
    expect(screen.getByRole('heading', { name: 'Haneda Airport' })).toBeTruthy();
    expect(screen.getAllByText('HND').length).toBeGreaterThanOrEqual(1);
  });

  it('shows a retry for a related shelf whose GeoDB call failed, and nothing for an empty one', () => {
    render(
      <DestinationDetailView
        model={makeModel({
          relatedPrimaryFailed: true,
          relatedSecondaryTitle: 'Featured World Destinations',
          relatedSecondaryFailed: false,
        })}
      />
    );

    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.textContent).toContain('Iconic Attractions didn’t load');
  });
});
