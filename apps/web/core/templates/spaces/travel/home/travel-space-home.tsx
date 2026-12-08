'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';
import {
  SpaceAppHeader,
  type SpaceAppTab,
  SpaceGridSkeleton,
  SpaceHorizontalGallery,
  SpaceLayoutToggle,
  SpaceLoadError,
  SpaceToast,
  type SpaceViewLayout,
} from '~/core/templates/space-app';

import type {
  TravelCarrierRowModel,
  TravelFlagshipCityModel,
  TravelHomeTabId,
  TravelMapPinModel,
  TravelPlaceCardModel,
  TravelSpaceHomeModel,
} from '../models';
import { TRAVEL_SPACES, type TravelVenueKind } from '../ontology';
import {
  fetchCityAttractionsClient,
  fetchCityVenuesClient,
  fetchMoreTravelPlacesClient,
  searchTravelSpaceClient,
} from '../queries.client';
import { useTravelTrips } from '../trips-store';
import { CreateTripDialog } from '../trips/create-trip-dialog';
import { TravelTripsTab } from '../trips/travel-trips-tab';
import { FlagshipCityCard, TravelEmptyFilterState, TravelPlaceCard, TravelPlaceListRow } from './travel-cards';
import { TravelMapSection } from './travel-map-section';

type SortMode = 'featured' | 'popular' | 'alpha';

const VALID_TABS: readonly TravelHomeTabId[] = [
  'discover',
  'destinations',
  'attractions',
  'eat-and-stay',
  'map',
  'transit',
  'trips',
];

function normalizeTab(raw?: string): TravelHomeTabId {
  if (!raw) return 'discover';
  return (VALID_TABS as readonly string[]).includes(raw) ? (raw as TravelHomeTabId) : 'discover';
}

function sortPlaces(items: readonly TravelPlaceCardModel[], sort: SortMode): TravelPlaceCardModel[] {
  if (sort === 'featured') return [...items];
  if (sort === 'alpha') {
    return [...items].sort((a, b) => a.name.localeCompare(b.name));
  }
  return [...items].sort((a, b) => (b.wikipediaPageviews ?? 0) - (a.wikipediaPageviews ?? 0));
}

function topCountries(items: readonly TravelPlaceCardModel[], limit = 7): string[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (!item.country) continue;
    counts.set(item.country, (counts.get(item.country) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([country]) => country);
}

export interface TravelSpaceHomeProps {
  model: TravelSpaceHomeModel;
  initialTab?: string;
  socialHeader?: React.ReactNode;
}

export function TravelSpaceHome({ model, initialTab, socialHeader }: TravelSpaceHomeProps) {
  const [activeTab, setActiveTab] = React.useState<TravelHomeTabId>(() => normalizeTab(initialTab));
  const [focusedPin, setFocusedPin] = React.useState<TravelMapPinModel | null>(null);
  const trips = useTravelTrips();
  const [createTripOpen, setCreateTripOpen] = React.useState(false);
  const [selectedTripId, setSelectedTripId] = React.useState<string | null>(null);
  const [recentCreatedTrip, setRecentCreatedTrip] = React.useState<{ id: string; name: string } | null>(null);

  React.useEffect(() => {
    if (!recentCreatedTrip) return;
    const timer = setTimeout(() => setRecentCreatedTrip(null), 5000);
    return () => clearTimeout(timer);
  }, [recentCreatedTrip]);

  // Paginated Destinations & Attractions state
  const [destinations, setDestinations] = React.useState<TravelPlaceCardModel[]>(() => [...model.destinations]);
  const [destinationsCursor, setDestinationsCursor] = React.useState<string | null>(model.destinationsCursor);
  const [destinationsReading, setDestinationsReading] = React.useState<string | null>(model.destinationsReading);
  const [loadingMoreDest, setLoadingMoreDest] = React.useState(false);

  const [attractions, setAttractions] = React.useState<TravelPlaceCardModel[]>(() => [...model.attractions]);
  const [attractionsCursor, setAttractionsCursor] = React.useState<string | null>(model.attractionsCursor);
  const [attractionsReading, setAttractionsReading] = React.useState<string | null>(model.attractionsReading);
  const [loadingMoreAttr, setLoadingMoreAttr] = React.useState(false);

  // Destinations filters
  const [destScope, setDestScope] = React.useState<'all' | 'regions' | 'unesco' | 'mapped'>('all');
  const [destCountry, setDestCountry] = React.useState<string>('all');
  const [destSearch, setDestSearch] = React.useState('');
  const [destSort, setDestSort] = React.useState<SortMode>('featured');
  const [destLayout, setDestLayout] = React.useState<SpaceViewLayout>('gallery');

  // Attractions filters + live per-city attraction cache
  const [selectedAttractionCitySlug, setSelectedAttractionCitySlug] = React.useState<string>('all');
  const [attrScope, setAttrScope] = React.useState<'all' | 'unesco' | 'mapped'>('all');
  const [attrCountry, setAttrCountry] = React.useState<string>('all');
  const [attrSearch, setAttrSearch] = React.useState('');
  const [attrSort, setAttrSort] = React.useState<SortMode>('featured');
  const [attrLayout, setAttrLayout] = React.useState<SpaceViewLayout>('gallery');
  const [cityAttractionCache, setCityAttractionCache] = React.useState<Record<string, TravelPlaceCardModel[]>>({});
  const [loadingCityAttractions, setLoadingCityAttractions] = React.useState(false);
  const [cityAttractionsFailed, setCityAttractionsFailed] = React.useState<string | null>(null);
  const [cityAttractionsAttempt, setCityAttractionsAttempt] = React.useState(0);

  // Eat & Stay filters + live city venue cache
  const [selectedCitySlug, setSelectedCitySlug] = React.useState<string>('all');
  const [venueKind, setVenueKind] = React.useState<TravelVenueKind>('restaurant');
  const [priceTierFilter, setPriceTierFilter] = React.useState<string>('all');
  const [michelinOnly, setMichelinOnly] = React.useState(false);
  const [venueLayout, setVenueLayout] = React.useState<SpaceViewLayout>('gallery');
  const [cityVenueCache, setCityVenueCache] = React.useState<Record<string, TravelPlaceCardModel[]>>({});
  const [loadingVenues, setLoadingVenues] = React.useState(false);
  const [venuesFailed, setVenuesFailed] = React.useState<string | null>(null);
  const [venuesAttempt, setVenuesAttempt] = React.useState(0);
  const [loadMoreFailed, setLoadMoreFailed] = React.useState<'destination' | 'attraction' | null>(null);
  const failedShelves = React.useMemo(() => new Set(model.failedShelves), [model.failedShelves]);

  // Transit (Airports & Airlines) filters
  const [transitKind, setTransitKind] = React.useState<'airport' | 'airline'>('airport');
  const [transitQuery, setTransitQuery] = React.useState('');

  const handleSelectTab = React.useCallback((next: TravelHomeTabId) => {
    setActiveTab(next);
    if (next === 'trips') setRecentCreatedTrip(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next === 'discover') {
        url.searchParams.delete('tab');
      } else {
        url.searchParams.set('tab', next);
      }
      window.history.replaceState(null, '', url.toString());
    }
  }, []);

  const handleFocusPlaceOnMap = React.useCallback(
    (item: TravelPlaceCardModel) => {
      if (!item.coordinates) return;
      setFocusedPin({
        id: item.id,
        spaceId: item.spaceId,
        name: item.name,
        kind: item.kind,
        lat: item.coordinates.lat,
        lon: item.coordinates.lon,
        subtitle: [item.cityName, item.country].filter(Boolean).join(' · ') || undefined,
        imageUrl: item.imageUrl,
        country: item.country,
        isUnesco: item.isUnesco,
      });
      handleSelectTab('map');
    },
    [handleSelectTab]
  );

  const handleExploreCity = React.useCallback(
    (city: TravelFlagshipCityModel) => {
      setSelectedAttractionCitySlug(city.slug);
      setAttrScope('all');
      setAttrCountry('all');
      setAttrSearch('');
      handleSelectTab('attractions');
    },
    [handleSelectTab]
  );

  const handleOpenCityDining = React.useCallback(
    (city: TravelFlagshipCityModel) => {
      setSelectedCitySlug(city.slug);
      setVenueKind('restaurant');
      setPriceTierFilter('all');
      setMichelinOnly(false);
      handleSelectTab('eat-and-stay');
    },
    [handleSelectTab]
  );

  // Fetch attractions & museums live when a specific city is selected on Attractions
  React.useEffect(() => {
    if (activeTab !== 'attractions') return;
    if (selectedAttractionCitySlug === 'all') return;
    if (cityAttractionCache[selectedAttractionCitySlug]) return;

    const city = model.flagshipCities.find(c => c.slug === selectedAttractionCitySlug);
    if (!city) return;

    const controller = new AbortController();
    setLoadingCityAttractions(true);
    setCityAttractionsFailed(null);
    fetchCityAttractionsClient(city, controller.signal)
      .then(items => {
        if (!controller.signal.aborted) {
          setCityAttractionCache(prev => ({ ...prev, [selectedAttractionCitySlug]: items }));
          setLoadingCityAttractions(false);
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setCityAttractionsFailed(selectedAttractionCitySlug);
        setLoadingCityAttractions(false);
      });

    return () => controller.abort();
  }, [activeTab, selectedAttractionCitySlug, cityAttractionCache, model.flagshipCities, cityAttractionsAttempt]);

  // Fetch venues live when user picks a specific city or cafe/bar category on Eat & Stay
  React.useEffect(() => {
    if (activeTab !== 'eat-and-stay') return;
    if (selectedCitySlug === 'all' && (venueKind === 'restaurant' || venueKind === 'hotel')) return;

    const targetSlug = selectedCitySlug === 'all' ? 'paris' : selectedCitySlug;
    const cacheKey = `${targetSlug}:${venueKind}`;
    if (cityVenueCache[cacheKey]) return;

    const city = model.flagshipCities.find(c => c.slug === targetSlug);
    const controller = new AbortController();
    setLoadingVenues(true);
    setVenuesFailed(null);
    fetchCityVenuesClient(city ?? targetSlug, venueKind, controller.signal)
      .then(items => {
        if (!controller.signal.aborted) {
          setCityVenueCache(prev => ({ ...prev, [cacheKey]: items }));
          setLoadingVenues(false);
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setVenuesFailed(cacheKey);
        setLoadingVenues(false);
      });

    return () => controller.abort();
  }, [activeTab, selectedCitySlug, venueKind, cityVenueCache, model.flagshipCities, venuesAttempt]);

  const handleLoadMoreDestinations = React.useCallback(async () => {
    if (!destinationsCursor || loadingMoreDest) return;
    setLoadingMoreDest(true);
    setLoadMoreFailed(null);
    try {
      const next = await fetchMoreTravelPlacesClient({
        spaceId: model.spaceId,
        kind: 'destination',
        cursor: destinationsCursor,
        reading: destinationsReading,
      });
      setDestinations(prev => {
        const seen = new Set(prev.map(i => i.id));
        const unique = next.items.filter(i => !seen.has(i.id));
        return [...prev, ...unique];
      });
      setDestinationsCursor(next.cursor);
      setDestinationsReading(next.reading);
    } catch {
      setLoadMoreFailed('destination');
    } finally {
      setLoadingMoreDest(false);
    }
  }, [destinationsCursor, destinationsReading, loadingMoreDest, model.spaceId]);

  const handleLoadMoreAttractions = React.useCallback(async () => {
    if (!attractionsCursor || loadingMoreAttr) return;
    setLoadingMoreAttr(true);
    setLoadMoreFailed(null);
    try {
      const next = await fetchMoreTravelPlacesClient({
        spaceId: model.spaceId,
        kind: 'attraction',
        cursor: attractionsCursor,
        reading: attractionsReading,
      });
      setAttractions(prev => {
        const seen = new Set(prev.map(i => i.id));
        const unique = next.items.filter(i => !seen.has(i.id));
        return [...prev, ...unique];
      });
      setAttractionsCursor(next.cursor);
      setAttractionsReading(next.reading);
    } catch {
      setLoadMoreFailed('attraction');
    } finally {
      setLoadingMoreAttr(false);
    }
  }, [attractionsCursor, attractionsReading, loadingMoreAttr, model.spaceId]);

  const destCountryOptions = React.useMemo(
    () => topCountries([...model.travelRegions, ...destinations], 8),
    [model.travelRegions, destinations]
  );
  const attrCountryOptions = React.useMemo(() => topCountries(attractions, 8), [attractions]);

  const filteredDestinations = React.useMemo(() => {
    const base = destScope === 'regions' ? [...model.travelRegions] : [...model.travelRegions, ...destinations];
    const q = destSearch.trim().toLowerCase();
    const filtered = base.filter(item => {
      if (destScope === 'unesco' && !item.isUnesco) return false;
      if (destScope === 'mapped' && !item.coordinates) return false;
      if (destCountry !== 'all' && item.country !== destCountry) return false;
      if (q) {
        const hay = `${item.name} ${item.country ?? ''} ${item.description ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortPlaces(filtered, destSort);
  }, [model.travelRegions, destinations, destScope, destCountry, destSearch, destSort]);

  const selectedAttractionCity = React.useMemo(
    () =>
      selectedAttractionCitySlug === 'all'
        ? null
        : (model.flagshipCities.find(c => c.slug === selectedAttractionCitySlug) ?? null),
    [selectedAttractionCitySlug, model.flagshipCities]
  );

  const filteredAttractions = React.useMemo(() => {
    const base =
      selectedAttractionCitySlug === 'all' ? attractions : (cityAttractionCache[selectedAttractionCitySlug] ?? []);
    const q = attrSearch.trim().toLowerCase();
    const filtered = base.filter(item => {
      if (attrScope === 'unesco' && !item.isUnesco) return false;
      if (attrScope === 'mapped' && !item.coordinates) return false;
      if (selectedAttractionCitySlug === 'all' && attrCountry !== 'all' && item.country !== attrCountry) return false;
      if (q) {
        const hay =
          `${item.name} ${item.country ?? ''} ${item.neighborhood ?? ''} ${item.description ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortPlaces(filtered, attrSort);
  }, [selectedAttractionCitySlug, attractions, cityAttractionCache, attrScope, attrCountry, attrSearch, attrSort]);

  const activeVenues = React.useMemo(() => {
    let source: readonly TravelPlaceCardModel[];
    if (selectedCitySlug === 'all') {
      if (venueKind === 'restaurant') source = model.featuredDining;
      else if (venueKind === 'hotel') source = model.featuredStays;
      else source = cityVenueCache[`paris:${venueKind}`] ?? [];
    } else {
      source = cityVenueCache[`${selectedCitySlug}:${venueKind}`] ?? [];
    }

    return source.filter(item => {
      if (priceTierFilter !== 'all' && item.priceTier !== priceTierFilter) return false;
      if (michelinOnly && !(item.michelinStars && item.michelinStars > 0)) return false;
      return true;
    });
  }, [
    selectedCitySlug,
    venueKind,
    model.featuredDining,
    model.featuredStays,
    cityVenueCache,
    priceTierFilter,
    michelinOnly,
  ]);

  const filteredCarriers = React.useMemo(() => {
    const list: readonly TravelCarrierRowModel[] = transitKind === 'airport' ? model.airports : model.airlines;
    const q = transitQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(item =>
      `${item.name} ${item.code ?? ''} ${item.secondaryCode ?? ''} ${item.country ?? ''}`.toLowerCase().includes(q)
    );
  }, [model.airports, model.airlines, transitKind, transitQuery]);

  // Combine initial pins with any newly paginated items that have coordinates
  const allMapPins = React.useMemo(() => {
    const seen = new Set(model.mapPins.map(p => p.id));
    const extras: TravelMapPinModel[] = [];
    for (const item of [...destinations, ...attractions]) {
      if (!item.coordinates || seen.has(item.id)) continue;
      seen.add(item.id);
      extras.push({
        id: item.id,
        spaceId: item.spaceId,
        name: item.name,
        kind: item.kind,
        lat: item.coordinates.lat,
        lon: item.coordinates.lon,
        subtitle: [item.country, item.isUnesco ? 'UNESCO' : null].filter(Boolean).join(' · ') || undefined,
        imageUrl: item.imageUrl,
        country: item.country,
        isUnesco: item.isUnesco,
      });
    }
    return extras.length > 0 ? [...model.mapPins, ...extras] : model.mapPins;
  }, [model.mapPins, destinations, attractions]);

  const headerTabs = React.useMemo<readonly SpaceAppTab<TravelHomeTabId>[]>(
    () => [
      { id: 'discover', label: 'Discover' },
      { id: 'destinations', label: 'Destinations', badge: model.stats.destinations.toLocaleString() },
      { id: 'attractions', label: 'Attractions', badge: model.stats.attractions.toLocaleString() },
      { id: 'eat-and-stay', label: 'Eat & Stay', badge: `${model.stats.flagshipCities} cities` },
      { id: 'map', label: 'Interactive Map' },
      { id: 'transit', label: 'Airports & Airlines' },
      { id: 'trips', label: 'My Trips', badge: trips.length > 0 ? String(trips.length) : undefined },
    ],
    [model.stats.destinations, model.stats.attractions, model.stats.flagshipCities, trips.length]
  );

  return (
    <div className="min-h-screen bg-bg pb-20">
      <SpaceAppHeader
        title={model.spaceName}
        socialHeader={socialHeader}
        onSearch={searchTravelSpaceClient}
        searchPlaceholder="Search destinations, cities, attractions…"
        searchAriaLabel="Search Travel space"
        searchingLabel="Searching Travel…"
        emptySearchLabel={q => `No places found for “${q}”`}
        sharePayload={{
          title: model.spaceName,
          text: `Explore ${model.stats.destinations.toLocaleString()} destinations, ${model.stats.attractions.toLocaleString()} attractions, and curated city hotels & restaurants.`,
          pathOrUrl: `/space/${TRAVEL_SPACES.ROOT}`,
        }}
        primaryAction={
          <button
            type="button"
            onClick={() => setCreateTripOpen(true)}
            className="shadow-sm inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-text px-4 text-[13.5px] font-medium text-white transition-colors hover:bg-ctaPrimary mobile:flex-1"
          >
            <span aria-hidden>+</span>
            <span>Create trip</span>
          </button>
        }
        tabs={headerTabs}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        navAriaLabel="Travel sections"
      />

      <main className="mx-auto max-w-[1200px] px-6 pt-7 mobile:px-4">
        {/* ============================================================ DISCOVER */}
        {activeTab === 'discover' && (
          <div className="space-y-9">
            {/* 1. Cities — 2-row horizontally scrollable compact full-bleed photo tiles */}
            <SpaceHorizontalGallery
              title="Cities"
              subtitle="Jump into curated city guides for iconic sights, museums, neighborhoods, and more."
              actionLabel="All attractions"
              onAction={() => {
                setSelectedAttractionCitySlug('all');
                handleSelectTab('attractions');
              }}
              rows={2}
              columnWidthClassName="auto-cols-[268px] mobile:auto-cols-[204px]"
            >
              {model.flagshipCities.map((city, idx) => (
                <FlagshipCityCard
                  key={city.slug}
                  city={city}
                  eager={idx < 8}
                  className="snap-start"
                  onExploreCity={handleExploreCity}
                />
              ))}
            </SpaceHorizontalGallery>

            {/* 2. Vacation Destinations — 2-row horizontally scrollable gallery */}
            {(() => {
              const seen = new Set<string>();
              const vacationItems: TravelPlaceCardModel[] = [];
              for (const item of [...model.travelRegions.slice(0, 6), ...destinations]) {
                if (seen.has(item.id)) continue;
                seen.add(item.id);
                vacationItems.push(item);
                if (vacationItems.length >= 16) break;
              }
              if (vacationItems.length === 0 && failedShelves.has('destinations')) {
                return <SpaceLoadError title="Destinations didn’t load" compact />;
              }
              return (
                <SpaceHorizontalGallery
                  title="Vacation Destinations"
                  subtitle="Scenic regions, coastal escapes, islands, and iconic natural wonders."
                  actionLabel={`See all ${model.stats.destinations.toLocaleString()}`}
                  onAction={() => {
                    setDestScope('all');
                    handleSelectTab('destinations');
                  }}
                  rows={2}
                  columnWidthClassName="auto-cols-[264px]"
                >
                  {vacationItems.map(item => (
                    <TravelPlaceCard
                      key={item.id}
                      item={item}
                      compact
                      onFocusOnMap={handleFocusPlaceOnMap}
                      className="snap-start"
                    />
                  ))}
                </SpaceHorizontalGallery>
              );
            })()}

            {failedShelves.has('stays') && <SpaceLoadError title="Hotels didn’t load" compact />}
            {/* 3. Luxury Hotels — 2-row horizontally scrollable gallery */}
            {model.featuredStays.length > 0 && (
              <SpaceHorizontalGallery
                title="Luxury Hotels"
                subtitle="Grand hotels, historic stays, and boutique sanctuaries across flagship cities."
                actionLabel="All hotels"
                onAction={() => {
                  setSelectedCitySlug('all');
                  setVenueKind('hotel');
                  handleSelectTab('eat-and-stay');
                }}
                rows={2}
                columnWidthClassName="auto-cols-[264px]"
              >
                {model.featuredStays.slice(0, 16).map(item => (
                  <TravelPlaceCard
                    key={item.id}
                    item={item}
                    compact
                    onFocusOnMap={handleFocusPlaceOnMap}
                    className="snap-start"
                  />
                ))}
              </SpaceHorizontalGallery>
            )}

            {failedShelves.has('dining') && <SpaceLoadError title="Restaurants didn’t load" compact />}
            {/* 4. Best Restaurants — 2-row horizontally scrollable gallery */}
            {model.featuredDining.length > 0 && (
              <SpaceHorizontalGallery
                title="Best Restaurants"
                subtitle="Michelin-starred dining rooms, celebrated bistros, and omakase counters."
                actionLabel="All restaurants"
                onAction={() => {
                  setSelectedCitySlug('all');
                  setVenueKind('restaurant');
                  handleSelectTab('eat-and-stay');
                }}
                rows={2}
                columnWidthClassName="auto-cols-[264px]"
              >
                {model.featuredDining.slice(0, 16).map(item => (
                  <TravelPlaceCard
                    key={item.id}
                    item={item}
                    compact
                    onFocusOnMap={handleFocusPlaceOnMap}
                    className="snap-start"
                  />
                ))}
              </SpaceHorizontalGallery>
            )}

            {/* 5. Explore on the 3D Map */}
            <TravelMapSection
              mode="embedded"
              pins={allMapPins}
              flagshipCities={model.flagshipCities}
              focusedPin={focusedPin}
              onOpenFullMap={() => handleSelectTab('map')}
              onSelectCityGuide={handleExploreCity}
            />

            {/* 6. Iconic Attractions — 2-row horizontally scrollable gallery (deduped against Destinations) */}
            {attractions.length === 0 && failedShelves.has('attractions') ? (
              <SpaceLoadError title="Attractions didn’t load" compact />
            ) : (
              <SpaceHorizontalGallery
                title="Iconic Attractions & Landmarks"
                subtitle="World monuments, historic sites, and must-see sights with map coordinates."
                actionLabel={`See all ${model.stats.attractions.toLocaleString()}`}
                onAction={() => handleSelectTab('attractions')}
                rows={2}
                columnWidthClassName="auto-cols-[264px]"
              >
                {(() => {
                  const shownDestIds = new Set(destinations.slice(0, 12).map(d => d.id));
                  const distinctAttractions = attractions.filter(a => !shownDestIds.has(a.id));
                  const galleryAttractions = distinctAttractions.length >= 6 ? distinctAttractions : attractions;
                  return galleryAttractions
                    .slice(0, 16)
                    .map(item => (
                      <TravelPlaceCard
                        key={item.id}
                        item={item}
                        compact
                        onFocusOnMap={handleFocusPlaceOnMap}
                        className="snap-start"
                      />
                    ));
                })()}
              </SpaceHorizontalGallery>
            )}
          </div>
        )}

        {/* ======================================================== DESTINATIONS */}
        {activeTab === 'destinations' && (
          <div className="space-y-5">
            <div className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col gap-3.5 p-4')}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', 'All Destinations'],
                      ['regions', `Travel Regions (${model.travelRegions.length})`],
                      ['unesco', 'UNESCO Heritage'],
                      ['mapped', 'On the Map'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={destScope === id}
                      onClick={() => setDestScope(id)}
                      className={cx(
                        'inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-[13px] font-medium transition-colors',
                        destScope === id
                          ? 'border-text bg-text text-white'
                          : 'border-grey-02 bg-white text-text hover:border-text'
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={destSearch}
                    onChange={e => setDestSearch(e.target.value)}
                    placeholder="Filter loaded destinations…"
                    className="h-8 w-48 rounded-full border border-grey-02 bg-white px-3 text-[13px] text-text outline-none focus:border-ctaPrimary"
                  />
                  <select
                    aria-label="Sort destinations"
                    value={destSort}
                    onChange={e => setDestSort(e.target.value as SortMode)}
                    className="h-8 cursor-pointer rounded-full border border-grey-02 bg-white px-3 text-[12px] font-medium text-text outline-none"
                  >
                    <option value="featured">Sort: Featured</option>
                    <option value="popular">Sort: Popularity</option>
                    <option value="alpha">Sort: A–Z</option>
                  </select>
                  <SpaceLayoutToggle value={destLayout} onChange={setDestLayout} />
                </div>
              </div>

              {destCountryOptions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-divider pt-3">
                  <span className="mr-1 text-[12px] font-medium text-grey-04">Country</span>
                  <button
                    type="button"
                    onClick={() => setDestCountry('all')}
                    className={cx(
                      'inline-flex h-7 cursor-pointer items-center rounded-full px-2.5 text-[12px] font-medium transition-colors',
                      destCountry === 'all'
                        ? 'bg-ctaTertiary text-ctaPrimary'
                        : 'bg-grey-01 text-grey-04 hover:text-text'
                    )}
                  >
                    All
                  </button>
                  {destCountryOptions.map(country => (
                    <button
                      key={country}
                      type="button"
                      onClick={() => setDestCountry(country)}
                      className={cx(
                        'inline-flex h-7 cursor-pointer items-center rounded-full px-2.5 text-[12px] font-medium transition-colors',
                        destCountry === country
                          ? 'bg-ctaTertiary text-ctaPrimary'
                          : 'bg-grey-01 text-grey-04 hover:text-text'
                      )}
                    >
                      {country}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {filteredDestinations.length === 0 &&
            (destScope === 'regions'
              ? failedShelves.has('regions')
              : failedShelves.has('destinations') && failedShelves.has('regions')) ? (
              <SpaceLoadError title="Destinations didn’t load" />
            ) : filteredDestinations.length === 0 ? (
              <TravelEmptyFilterState
                title="No matching destinations"
                message="Try widening your country or filter selection to see more destinations from the Travel space."
                onReset={() => {
                  setDestScope('all');
                  setDestCountry('all');
                  setDestSearch('');
                }}
              />
            ) : destLayout === 'gallery' ? (
              <div className="grid grid-cols-4 gap-4 mobile:grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
                {filteredDestinations.map(item => (
                  <TravelPlaceCard key={item.id} item={item} onFocusOnMap={handleFocusPlaceOnMap} />
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {filteredDestinations.map(item => (
                  <TravelPlaceListRow key={item.id} item={item} onFocusOnMap={handleFocusPlaceOnMap} />
                ))}
              </div>
            )}

            {destinationsCursor && destScope !== 'regions' && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  disabled={loadingMoreDest}
                  onClick={handleLoadMoreDestinations}
                  className="shadow-sm inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-grey-02 bg-white px-5 text-[13.5px] font-medium text-text transition-colors hover:border-text disabled:opacity-50"
                >
                  {loadingMoreDest
                    ? 'Loading more destinations…'
                    : loadMoreFailed === 'destination'
                      ? 'Couldn’t load more. Try again'
                      : 'Load more destinations'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* ========================================================= ATTRACTIONS */}
        {activeTab === 'attractions' && (
          <div className="space-y-5">
            <div className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col gap-3.5 p-4')}>
              {/* Horizontally scrollable City selector */}
              <div
                aria-label="Filter attractions by city"
                className="flex [scrollbar-width:none] items-center gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
              >
                <button
                  type="button"
                  aria-pressed={selectedAttractionCitySlug === 'all'}
                  onClick={() => setSelectedAttractionCitySlug('all')}
                  className={cx(
                    'inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors',
                    selectedAttractionCitySlug === 'all'
                      ? 'border-text bg-text text-white'
                      : 'border-grey-02 bg-white text-text hover:border-text'
                  )}
                >
                  All Cities
                </button>
                {model.flagshipCities.map(city => (
                  <button
                    key={city.slug}
                    type="button"
                    aria-pressed={selectedAttractionCitySlug === city.slug}
                    onClick={() => setSelectedAttractionCitySlug(city.slug)}
                    className={cx(
                      'inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors',
                      selectedAttractionCitySlug === city.slug
                        ? 'border-text bg-text text-white'
                        : 'border-grey-02 bg-white text-text hover:border-text'
                    )}
                  >
                    {city.name}
                  </button>
                ))}
              </div>

              {selectedAttractionCity && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-3">
                  <div className="min-w-0">
                    <p className="m-0 text-[12px] font-medium text-grey-04">{selectedAttractionCity.country}</p>
                    <h2 className="m-0 text-[18px] font-semibold text-text">
                      {selectedAttractionCity.name} Attractions &amp; Sights
                    </h2>
                    <p className="m-0 mt-0.5 text-[13px] text-grey-04">{selectedAttractionCity.tagline}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenCityDining(selectedAttractionCity)}
                    className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-grey-02 bg-white px-3.5 text-[12.5px] font-medium text-text transition-colors hover:border-text"
                  >
                    <span>{selectedAttractionCity.name} Dining &amp; Stays</span>
                    <span aria-hidden>→</span>
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', 'All Attractions'],
                      ['unesco', 'UNESCO Heritage'],
                      ['mapped', 'On the Map'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={attrScope === id}
                      onClick={() => setAttrScope(id)}
                      className={cx(
                        'inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-[13px] font-medium transition-colors',
                        attrScope === id
                          ? 'border-text bg-text text-white'
                          : 'border-grey-02 bg-white text-text hover:border-text'
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={attrSearch}
                    onChange={e => setAttrSearch(e.target.value)}
                    placeholder="Filter loaded attractions…"
                    className="h-8 w-48 rounded-full border border-grey-02 bg-white px-3 text-[13px] text-text outline-none focus:border-ctaPrimary"
                  />
                  <select
                    aria-label="Sort attractions"
                    value={attrSort}
                    onChange={e => setAttrSort(e.target.value as SortMode)}
                    className="h-8 cursor-pointer rounded-full border border-grey-02 bg-white px-3 text-[12px] font-medium text-text outline-none"
                  >
                    <option value="featured">Sort: Featured</option>
                    <option value="popular">Sort: Popularity</option>
                    <option value="alpha">Sort: A–Z</option>
                  </select>
                  <SpaceLayoutToggle value={attrLayout} onChange={setAttrLayout} />
                </div>
              </div>

              {selectedAttractionCitySlug === 'all' && attrCountryOptions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-divider pt-3">
                  <span className="mr-1 text-[12px] font-medium text-grey-04">Country</span>
                  <button
                    type="button"
                    onClick={() => setAttrCountry('all')}
                    className={cx(
                      'inline-flex h-7 cursor-pointer items-center rounded-full px-2.5 text-[12px] font-medium transition-colors',
                      attrCountry === 'all'
                        ? 'bg-ctaTertiary text-ctaPrimary'
                        : 'bg-grey-01 text-grey-04 hover:text-text'
                    )}
                  >
                    All
                  </button>
                  {attrCountryOptions.map(country => (
                    <button
                      key={country}
                      type="button"
                      onClick={() => setAttrCountry(country)}
                      className={cx(
                        'inline-flex h-7 cursor-pointer items-center rounded-full px-2.5 text-[12px] font-medium transition-colors',
                        attrCountry === country
                          ? 'bg-ctaTertiary text-ctaPrimary'
                          : 'bg-grey-01 text-grey-04 hover:text-text'
                      )}
                    >
                      {country}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {loadingCityAttractions && selectedAttractionCitySlug !== 'all' ? (
              <SpaceGridSkeleton />
            ) : selectedAttractionCitySlug !== 'all' && cityAttractionsFailed === selectedAttractionCitySlug ? (
              <SpaceLoadError
                title={`Attractions in ${selectedAttractionCity?.name ?? 'this city'} didn’t load`}
                onRetry={() => setCityAttractionsAttempt(n => n + 1)}
              />
            ) : selectedAttractionCitySlug === 'all' && attractions.length === 0 && failedShelves.has('attractions') ? (
              <SpaceLoadError title="Attractions didn’t load" />
            ) : filteredAttractions.length === 0 ? (
              <TravelEmptyFilterState
                title={
                  selectedAttractionCity
                    ? `No attractions loaded for ${selectedAttractionCity.name} yet`
                    : 'No matching attractions'
                }
                message={
                  selectedAttractionCity
                    ? `Clear filters or switch back to All Cities to explore landmarks around the world.`
                    : 'Reset your attraction filters to browse all iconic sights and landmarks.'
                }
                onReset={() => {
                  setSelectedAttractionCitySlug('all');
                  setAttrScope('all');
                  setAttrCountry('all');
                  setAttrSearch('');
                }}
              />
            ) : attrLayout === 'gallery' ? (
              <div className="grid grid-cols-4 gap-4 mobile:grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
                {filteredAttractions.map(item => (
                  <TravelPlaceCard key={item.id} item={item} onFocusOnMap={handleFocusPlaceOnMap} />
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {filteredAttractions.map(item => (
                  <TravelPlaceListRow key={item.id} item={item} onFocusOnMap={handleFocusPlaceOnMap} />
                ))}
              </div>
            )}

            {selectedAttractionCitySlug === 'all' && attractionsCursor && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  disabled={loadingMoreAttr}
                  onClick={handleLoadMoreAttractions}
                  className="shadow-sm inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-grey-02 bg-white px-5 text-[13.5px] font-medium text-text transition-colors hover:border-text disabled:opacity-50"
                >
                  {loadingMoreAttr
                    ? 'Loading more attractions…'
                    : loadMoreFailed === 'attraction'
                      ? 'Couldn’t load more. Try again'
                      : 'Load more attractions'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* ========================================================== EAT & STAY */}
        {activeTab === 'eat-and-stay' && (
          <div className="space-y-5">
            <div className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col gap-3.5 p-4')}>
              {/* Horizontally scrollable City picker */}
              <div className="flex [scrollbar-width:none] items-center gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                <button
                  type="button"
                  aria-pressed={selectedCitySlug === 'all'}
                  onClick={() => setSelectedCitySlug('all')}
                  className={cx(
                    'inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors',
                    selectedCitySlug === 'all'
                      ? 'border-text bg-text text-white'
                      : 'border-grey-02 bg-white text-text hover:border-text'
                  )}
                >
                  Featured Cities
                </button>
                {model.flagshipCities.map(city => (
                  <button
                    key={city.slug}
                    type="button"
                    aria-pressed={selectedCitySlug === city.slug}
                    onClick={() => setSelectedCitySlug(city.slug)}
                    className={cx(
                      'inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors',
                      selectedCitySlug === city.slug
                        ? 'border-text bg-text text-white'
                        : 'border-grey-02 bg-white text-text hover:border-text'
                    )}
                  >
                    {city.name}
                  </button>
                ))}
              </div>

              {/* Venue kind + price + Michelin + layout */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['restaurant', 'Restaurants'],
                      ['hotel', 'Hotels'],
                      ['cafe', 'Cafes'],
                      ['bar', 'Bars'],
                    ] as const
                  ).map(([kind, label]) => (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={venueKind === kind}
                      onClick={() => setVenueKind(kind)}
                      className={cx(
                        'inline-flex h-8 cursor-pointer items-center rounded-full px-3 text-[13px] font-medium transition-colors',
                        venueKind === kind
                          ? 'bg-ctaTertiary text-ctaPrimary'
                          : 'bg-grey-01 text-grey-04 hover:text-text'
                      )}
                    >
                      {label}
                    </button>
                  ))}

                  <div className="mx-1 h-4 w-px bg-divider" />

                  {(['all', '$', '$$', '$$$', '$$$$'] as const).map(tier => (
                    <button
                      key={tier}
                      type="button"
                      aria-pressed={priceTierFilter === tier}
                      onClick={() => setPriceTierFilter(tier)}
                      className={cx(
                        'inline-flex h-7 cursor-pointer items-center rounded-full border px-2.5 text-[12px] font-medium transition-colors',
                        priceTierFilter === tier
                          ? 'border-text bg-text text-white'
                          : 'border-grey-02 bg-white text-grey-04 hover:text-text'
                      )}
                    >
                      {tier === 'all' ? 'Any $' : tier}
                    </button>
                  ))}

                  {venueKind === 'restaurant' && (
                    <button
                      type="button"
                      aria-pressed={michelinOnly}
                      onClick={() => setMichelinOnly(prev => !prev)}
                      className={cx(
                        'inline-flex h-7 cursor-pointer items-center rounded-full border px-3 text-[12px] font-medium transition-colors',
                        michelinOnly
                          ? 'border-purple bg-purple text-white'
                          : 'border-grey-02 bg-white text-text hover:border-purple'
                      )}
                    >
                      ★ Michelin
                    </button>
                  )}
                </div>

                <SpaceLayoutToggle value={venueLayout} onChange={setVenueLayout} />
              </div>
            </div>

            {loadingVenues ? (
              <SpaceGridSkeleton />
            ) : venuesFailed !== null &&
              venuesFailed === `${selectedCitySlug === 'all' ? 'paris' : selectedCitySlug}:${venueKind}` ? (
              <SpaceLoadError title="Places to eat and stay didn’t load" onRetry={() => setVenuesAttempt(n => n + 1)} />
            ) : selectedCitySlug === 'all' &&
              ((venueKind === 'restaurant' && failedShelves.has('dining')) ||
                (venueKind === 'hotel' && failedShelves.has('stays'))) ? (
              <SpaceLoadError title="Places to eat and stay didn’t load" />
            ) : activeVenues.length === 0 ? (
              <TravelEmptyFilterState
                title="No venues match these filters"
                message="Try clearing the price tier or Michelin filter, or switch to another flagship city."
                onReset={() => {
                  setPriceTierFilter('all');
                  setMichelinOnly(false);
                }}
              />
            ) : venueLayout === 'gallery' ? (
              <div className="grid grid-cols-4 gap-4 mobile:grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
                {activeVenues.map(item => (
                  <TravelPlaceCard key={item.id} item={item} onFocusOnMap={handleFocusPlaceOnMap} />
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {activeVenues.map(item => (
                  <TravelPlaceListRow key={item.id} item={item} onFocusOnMap={handleFocusPlaceOnMap} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ MAP */}
        {activeTab === 'map' && (
          <TravelMapSection
            mode="full"
            pins={allMapPins}
            flagshipCities={model.flagshipCities}
            focusedPin={focusedPin}
            onSelectCityGuide={handleExploreCity}
          />
        )}

        {/* ============================================================ TRANSIT */}
        {activeTab === 'transit' && (
          <div className="space-y-5">
            <div className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-wrap items-center justify-between gap-3 p-4')}>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={transitKind === 'airport'}
                  onClick={() => setTransitKind('airport')}
                  className={cx(
                    'inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-[13px] font-medium transition-colors',
                    transitKind === 'airport'
                      ? 'border-text bg-text text-white'
                      : 'border-grey-02 bg-white text-text hover:border-text'
                  )}
                >
                  <span>Airports</span>
                  <span className="text-[11px] opacity-75">{model.stats.airports.toLocaleString()}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={transitKind === 'airline'}
                  onClick={() => setTransitKind('airline')}
                  className={cx(
                    'inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-[13px] font-medium transition-colors',
                    transitKind === 'airline'
                      ? 'border-text bg-text text-white'
                      : 'border-grey-02 bg-white text-text hover:border-text'
                  )}
                >
                  <span>Airlines</span>
                  <span className="text-[11px] opacity-75">{model.stats.airlines.toLocaleString()}</span>
                </button>
              </div>

              <input
                type="search"
                value={transitQuery}
                onChange={e => setTransitQuery(e.target.value)}
                placeholder={`Filter ${transitKind === 'airport' ? 'airports' : 'airlines'} by name, IATA, or country…`}
                className="h-8 w-72 rounded-full border border-grey-02 bg-white px-3.5 text-[13px] text-text outline-none focus:border-ctaPrimary mobile:w-full"
              />
            </div>

            {(transitKind === 'airport' ? model.airports : model.airlines).length === 0 &&
            failedShelves.has(transitKind === 'airport' ? 'airports' : 'airlines') ? (
              <SpaceLoadError title={`${transitKind === 'airport' ? 'Airports' : 'Airlines'} didn’t load`} />
            ) : filteredCarriers.length === 0 ? (
              <TravelEmptyFilterState
                title={`No matching ${transitKind === 'airport' ? 'airports' : 'airlines'}`}
                message="Try a different name, IATA/ICAO code, or country."
                onReset={() => setTransitQuery('')}
              />
            ) : (
              <div className={cx(TEMPLATE_CARD_SURFACE, 'divide-y divide-divider overflow-hidden')}>
                {filteredCarriers.map(carrier => (
                  <div
                    key={carrier.id}
                    className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-grey-01/60"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span className="inline-flex h-8 w-12 shrink-0 items-center justify-center rounded-lg bg-ctaTertiary font-mono text-[12.5px] font-semibold text-ctaPrimary">
                        {carrier.code || carrier.secondaryCode || (transitKind === 'airport' ? 'APT' : 'AIR')}
                      </span>
                      <div className="min-w-0">
                        <Link
                          href={`/space/${carrier.spaceId}/${carrier.id}`}
                          className="block truncate text-[14.5px] font-semibold text-text hover:text-ctaPrimary"
                        >
                          {carrier.name}
                        </Link>
                        <p className="m-0 truncate text-[12px] text-grey-04">
                          {[
                            carrier.country,
                            carrier.secondaryCode ? `ICAO ${carrier.secondaryCode}` : null,
                            carrier.description,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {carrier.coordinates && (
                        <button
                          type="button"
                          onClick={() => {
                            setFocusedPin({
                              id: carrier.id,
                              spaceId: carrier.spaceId,
                              name: carrier.name,
                              kind: 'airport',
                              lat: carrier.coordinates!.lat,
                              lon: carrier.coordinates!.lon,
                              subtitle: [carrier.code, carrier.country].filter(Boolean).join(' · ') || undefined,
                            });
                            handleSelectTab('map');
                          }}
                          className="inline-flex h-7 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-2.5 text-[12px] font-medium text-text hover:border-text"
                        >
                          Map
                        </button>
                      )}
                      <Link
                        href={`/space/${carrier.spaceId}/${carrier.id}`}
                        className="inline-flex h-7 items-center rounded-full bg-grey-01 px-2.5 text-[12px] font-medium text-text hover:bg-text hover:text-white"
                      >
                        Details
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* =========================================================== MY TRIPS */}
        {activeTab === 'trips' && (
          <TravelTripsTab
            selectedTripId={selectedTripId}
            onSelectTripId={setSelectedTripId}
            onOpenCreateTrip={() => setCreateTripOpen(true)}
            onNavigateTab={handleSelectTab}
          />
        )}
      </main>

      <CreateTripDialog
        open={createTripOpen}
        onClose={() => setCreateTripOpen(false)}
        onSaved={trip => {
          setSelectedTripId(trip.id);
          if (activeTab !== 'trips') {
            setRecentCreatedTrip({ id: trip.id, name: trip.name });
          }
        }}
      />

      {recentCreatedTrip && (
        <SpaceToast
          message={`Created “${recentCreatedTrip.name}” — click + on any card to add places`}
          actionLabel="View"
          onAction={() => {
            setSelectedTripId(recentCreatedTrip.id);
            setRecentCreatedTrip(null);
            handleSelectTab('trips');
          }}
          onDismiss={() => setRecentCreatedTrip(null)}
        />
      )}
    </div>
  );
}
