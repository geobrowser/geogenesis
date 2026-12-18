'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';
import {
  SPACE_GALLERY_GRID,
  SpaceAppHeader,
  type SpaceAppTab,
  SpaceGallerySkeleton,
  SpaceGridSkeleton,
  SpaceHorizontalGallery,
  SpaceLayoutToggle,
  SpaceLoadError,
  SpaceMapSkeleton,
  SpaceShareListener,
  SpaceToast,
  type SpaceViewLayout,
  TOUCH_HIT_AREA,
  TOUCH_SCROLL_ROOM,
} from '~/core/templates/space-app';

import { TRAVEL_TAB_SHELVES, normalizeTravelTab } from '../home-tabs';
import type {
  TravelCarrierRowModel,
  TravelFlagshipCityModel,
  TravelHomeShelves,
  TravelHomeTabId,
  TravelMapPinModel,
  TravelPlaceCardModel,
  TravelPlacePage,
} from '../models';
import { TRAVEL_SPACES, type TravelVenueKind } from '../ontology';
import {
  fetchCityAttractionsClient,
  fetchCityVenuesClient,
  fetchMoreTravelPlacesClient,
  searchTravelSpaceClient,
} from '../queries.client';
import { buildInitialMapPins } from '../travel-rows';
import { useTravelTrips } from '../trips-store';
import { CreateTripDialog } from '../trips/create-trip-dialog';
import { TravelTripsTab } from '../trips/travel-trips-tab';
import { FlagshipCityCard, TravelEmptyFilterState, TravelPlaceCard, TravelPlaceListRow } from './travel-cards';
import {
  rememberPlaceLinkClick,
  trackTravelHomeViewed,
  trackTravelSearchUsed,
  trackTravelShare,
} from '../travel-analytics';
import { FULL_MAP_HEIGHT, TravelMapSection } from './travel-map-section';

type SortMode = 'featured' | 'popular' | 'alpha';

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

type Resolved<T> = { [K in keyof T]: Awaited<NonNullable<T[K]>> };

/**
 * Renders `children` once every shelf has resolved, behind `fallback` while any streams in. A shelf
 * the server hasn't sent yet (its tab's navigation is in flight) also shows the fallback.
 */
function AwaitShelves<T extends Record<string, Promise<unknown> | undefined>>({
  shelves,
  fallback,
  children,
}: {
  shelves: T;
  fallback: React.ReactNode;
  children: (resolved: Resolved<T>) => React.ReactNode;
}) {
  if (Object.values(shelves).some(shelf => shelf === undefined)) return <>{fallback}</>;
  return (
    <React.Suspense fallback={fallback}>
      <ResolvedShelves shelves={shelves}>{children}</ResolvedShelves>
    </React.Suspense>
  );
}

function ResolvedShelves<T extends Record<string, Promise<unknown> | undefined>>({
  shelves,
  children,
}: {
  shelves: T;
  children: (resolved: Resolved<T>) => React.ReactNode;
}) {
  const resolved = {} as Record<string, unknown>;
  for (const key of Object.keys(shelves)) resolved[key] = React.use(shelves[key] as Promise<unknown>);
  return <>{children(resolved as Resolved<T>)}</>;
}

/** "1,234 destinations" for a known count, else just "destinations". */
function countedNoun(count: number | undefined, noun: string) {
  return count ? `${count.toLocaleString()} ${noun}` : noun;
}

/** Search for the header, reporting each settled search (count only) to analytics. */
async function searchTravelAndTrack(query: string, signal?: AbortSignal) {
  const results = await searchTravelSpaceClient(query, signal);
  if (!signal?.aborted) trackTravelSearchUsed(results.length);
  return results;
}

/** A shelf's value once it resolves, without suspending; the previous value until a newer one does. */
function useSettled<T>(promise: Promise<T> | undefined): T | undefined {
  const [value, setValue] = React.useState<T>();
  React.useEffect(() => {
    if (!promise) return;
    let live = true;
    void promise.then(next => {
      if (live) setValue(next);
    });
    return () => {
      live = false;
    };
  }, [promise]);
  return value;
}

/** Pages fetched past the server's first page. */
interface MorePlaces {
  readonly items: readonly TravelPlaceCardModel[];
  readonly cursor: string | null;
  readonly reading: string | null;
}

function withMore(page: TravelPlacePage, more: MorePlaces | null): TravelPlacePage {
  if (!more) return page;
  const seen = new Set<string>();
  const items = [...page.items, ...more.items].filter(item => !seen.has(item.id) && seen.add(item.id));
  return { items, cursor: more.cursor, reading: more.reading };
}

function toMapPin(item: TravelPlaceCardModel): TravelMapPinModel | null {
  if (!item.coordinates) return null;
  return {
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
  };
}

/** The server's pins plus loaded-more places and airports with coordinates. */
function withMorePins(
  pins: readonly TravelMapPinModel[],
  more: readonly TravelPlaceCardModel[],
  airports: readonly TravelCarrierRowModel[] = []
) {
  const seen = new Set(pins.map(p => p.id));
  const extras: TravelMapPinModel[] = [];
  const candidates = [
    ...more.map(toMapPin),
    ...buildInitialMapPins({ destinations: [], attractions: [], flagshipCities: [], airports }),
  ];
  for (const pin of candidates) {
    if (!pin || seen.has(pin.id)) continue;
    seen.add(pin.id);
    extras.push(pin);
  }
  return extras.length > 0 ? [...pins, ...extras] : pins;
}

export interface TravelSpaceHomeProps {
  spaceId: string;
  shelves: TravelHomeShelves;
  initialTab?: string;
  socialHeader?: React.ReactNode;
}

export function TravelSpaceHome({ spaceId, shelves, initialTab, socialHeader }: TravelSpaceHomeProps) {
  const router = useRouter();
  const [, startNavigation] = React.useTransition();
  const [activeTab, setActiveTab] = React.useState<TravelHomeTabId>(() => normalizeTravelTab(initialTab));
  React.useEffect(() => trackTravelHomeViewed(activeTab), [activeTab]);
  const [focusedPin, setFocusedPin] = React.useState<TravelMapPinModel | null>(null);
  const trips = useTravelTrips();
  const [createTripOpen, setCreateTripOpen] = React.useState(false);
  const [selectedTripId, setSelectedTripId] = React.useState<string | null>(null);
  const [recentCreatedTrip, setRecentCreatedTrip] = React.useState<{ id: string; name: string } | null>(null);

  // Each tab navigation brings that tab's shelves. Keep earlier tabs' and take the newest of each,
  // so a refresh retries.
  const [loaded, setLoaded] = React.useState(shelves);
  const [prevShelves, setPrevShelves] = React.useState(shelves);
  if (shelves !== prevShelves) {
    setPrevShelves(shelves);
    setLoaded(prev => ({ ...prev, ...shelves }));
  }
  const stats = useSettled(loaded.stats);
  // Airport pins join the maps when their shelf arrives, rather than holding the maps back.
  const airportPins = useSettled(loaded.airports)?.data;

  React.useEffect(() => {
    if (!recentCreatedTrip) return;
    const timer = setTimeout(() => setRecentCreatedTrip(null), 5000);
    return () => clearTimeout(timer);
  }, [recentCreatedTrip]);

  // Pages loaded past the server's first page
  const [moreDestinations, setMoreDestinations] = React.useState<MorePlaces | null>(null);
  const [loadingMoreDest, setLoadingMoreDest] = React.useState(false);
  const [moreAttractions, setMoreAttractions] = React.useState<MorePlaces | null>(null);
  const [loadingMoreAttr, setLoadingMoreAttr] = React.useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = React.useState<'destination' | 'attraction' | null>(null);

  // Destinations filters
  const [destScope, setDestScope] = React.useState<'all' | 'regions' | 'unesco' | 'mapped'>('all');
  const [destCountry, setDestCountry] = React.useState<string>('all');
  const [destSearch, setDestSearch] = React.useState('');
  const [destSort, setDestSort] = React.useState<SortMode>('featured');
  const [destLayout, setDestLayout] = React.useState<SpaceViewLayout>('gallery');

  // Attractions filters + live per-city attraction cache (null city = all cities)
  const [attractionCity, setAttractionCity] = React.useState<TravelFlagshipCityModel | null>(null);
  const [attrScope, setAttrScope] = React.useState<'all' | 'unesco' | 'mapped'>('all');
  const [attrCountry, setAttrCountry] = React.useState<string>('all');
  const [attrSearch, setAttrSearch] = React.useState('');
  const [attrSort, setAttrSort] = React.useState<SortMode>('featured');
  const [attrLayout, setAttrLayout] = React.useState<SpaceViewLayout>('gallery');
  const [cityAttractionCache, setCityAttractionCache] = React.useState<Record<string, TravelPlaceCardModel[]>>({});
  const [loadingCityAttractions, setLoadingCityAttractions] = React.useState(false);
  const [cityAttractionsFailed, setCityAttractionsFailed] = React.useState<string | null>(null);
  const [cityAttractionsAttempt, setCityAttractionsAttempt] = React.useState(0);

  // Eat & Stay filters + live city venue cache (null city = featured cities)
  const [venueCity, setVenueCity] = React.useState<TravelFlagshipCityModel | null>(null);
  const [venueKind, setVenueKind] = React.useState<TravelVenueKind>('restaurant');
  const [priceTierFilter, setPriceTierFilter] = React.useState<string>('all');
  const [michelinOnly, setMichelinOnly] = React.useState(false);
  const [venueLayout, setVenueLayout] = React.useState<SpaceViewLayout>('gallery');
  const [cityVenueCache, setCityVenueCache] = React.useState<Record<string, TravelPlaceCardModel[]>>({});
  const [loadingVenues, setLoadingVenues] = React.useState(false);
  const [venuesFailed, setVenuesFailed] = React.useState<string | null>(null);
  const [venuesAttempt, setVenuesAttempt] = React.useState(0);
  // Cafes and bars have no featured sample, so "Featured Cities" shows Paris's.
  const venueCacheKey = `${venueCity?.slug ?? 'paris'}:${venueKind}`;

  // Transit (Airports & Airlines) filters
  const [transitKind, setTransitKind] = React.useState<'airport' | 'airline'>('airport');
  const [transitQuery, setTransitQuery] = React.useState('');

  const handleSelectTab = React.useCallback(
    (next: TravelHomeTabId) => {
      setActiveTab(next);
      if (next === 'trips') setRecentCreatedTrip(null);
      const url = new URL(window.location.href);
      if (next === 'discover') {
        url.searchParams.delete('tab');
      } else {
        url.searchParams.set('tab', next);
      }
      // A tab whose shelves aren't loaded asks the server for them; otherwise only the URL changes.
      if (TRAVEL_TAB_SHELVES[next].every(id => loaded[id])) {
        window.history.replaceState(null, '', url.toString());
      } else {
        startNavigation(() => router.replace(`${url.pathname}${url.search}`, { scroll: false }));
      }
    },
    [loaded, router]
  );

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
      setAttractionCity(city);
      setAttrScope('all');
      setAttrCountry('all');
      setAttrSearch('');
      handleSelectTab('attractions');
    },
    [handleSelectTab]
  );

  const handleOpenCityDining = React.useCallback(
    (city: TravelFlagshipCityModel) => {
      setVenueCity(city);
      setVenueKind('restaurant');
      setPriceTierFilter('all');
      setMichelinOnly(false);
      handleSelectTab('eat-and-stay');
    },
    [handleSelectTab]
  );

  // Fetch attractions & museums live when a specific city is selected on Attractions
  React.useEffect(() => {
    if (activeTab !== 'attractions' || !attractionCity) return;
    if (cityAttractionCache[attractionCity.slug]) return;

    const city = attractionCity;
    const controller = new AbortController();
    setLoadingCityAttractions(true);
    setCityAttractionsFailed(null);
    fetchCityAttractionsClient(city, controller.signal)
      .then(items => {
        if (!controller.signal.aborted) {
          setCityAttractionCache(prev => ({ ...prev, [city.slug]: items }));
          setLoadingCityAttractions(false);
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setCityAttractionsFailed(city.slug);
        setLoadingCityAttractions(false);
      });

    return () => controller.abort();
  }, [activeTab, attractionCity, cityAttractionCache, cityAttractionsAttempt]);

  // Fetch venues live when user picks a specific city or cafe/bar category on Eat & Stay
  React.useEffect(() => {
    if (activeTab !== 'eat-and-stay') return;
    if (!venueCity && (venueKind === 'restaurant' || venueKind === 'hotel')) return;
    if (cityVenueCache[venueCacheKey]) return;

    const cacheKey = venueCacheKey;
    const controller = new AbortController();
    setLoadingVenues(true);
    setVenuesFailed(null);
    fetchCityVenuesClient(venueCity ?? 'paris', venueKind, controller.signal)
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
  }, [activeTab, venueCity, venueKind, venueCacheKey, cityVenueCache, venuesAttempt]);

  const handleLoadMore = React.useCallback(
    async (kind: 'destination' | 'attraction', cursor: string, reading: string | null) => {
      const setLoading = kind === 'destination' ? setLoadingMoreDest : setLoadingMoreAttr;
      const setMore = kind === 'destination' ? setMoreDestinations : setMoreAttractions;
      setLoading(true);
      setLoadMoreFailed(null);
      try {
        const next = await fetchMoreTravelPlacesClient({ spaceId, kind, cursor, reading });
        setMore(prev => ({
          items: [...(prev?.items ?? []), ...next.items],
          cursor: next.cursor,
          reading: next.reading,
        }));
      } catch {
        setLoadMoreFailed(kind);
      } finally {
        setLoading(false);
      }
    },
    [spaceId]
  );

  const morePlaces = React.useMemo(
    () => [...(moreDestinations?.items ?? []), ...(moreAttractions?.items ?? [])],
    [moreDestinations, moreAttractions]
  );

  const headerTabs = React.useMemo<readonly SpaceAppTab<TravelHomeTabId>[]>(
    () => [
      { id: 'discover', label: 'Discover' },
      { id: 'destinations', label: 'Destinations', badge: stats?.destinations?.toLocaleString() },
      { id: 'attractions', label: 'Attractions', badge: stats?.attractions?.toLocaleString() },
      {
        id: 'eat-and-stay',
        label: 'Eat & Stay',
        badge: stats?.flagshipCities ? `${stats.flagshipCities} cities` : undefined,
      },
      { id: 'map', label: 'Interactive Map' },
      { id: 'transit', label: 'Airports & Airlines' },
      { id: 'trips', label: 'My Trips', badge: trips.length > 0 ? String(trips.length) : undefined },
    ],
    [stats, trips.length]
  );

  const seeAll = (count: number | undefined) => (count ? `See all ${count.toLocaleString()}` : 'See all');
  const placeGrid = (items: readonly TravelPlaceCardModel[], layout: SpaceViewLayout) =>
    layout === 'gallery' ? (
      <div className={SPACE_GALLERY_GRID}>
        {items.map(item => (
          <TravelPlaceCard key={item.id} item={item} onFocusOnMap={handleFocusPlaceOnMap} />
        ))}
      </div>
    ) : (
      <div className="flex flex-col gap-2.5">
        {items.map(item => (
          <TravelPlaceListRow key={item.id} item={item} onFocusOnMap={handleFocusPlaceOnMap} />
        ))}
      </div>
    );

  return (
    <SpaceShareListener value={trackTravelShare}>
    <div className="min-h-screen bg-bg pb-20" onClickCapture={event => rememberPlaceLinkClick(event, activeTab)}>
      <SpaceAppHeader
        title="Travel"
        socialHeader={socialHeader}
        onSearch={searchTravelAndTrack}
        searchPlaceholder="Search destinations, cities, attractions…"
        searchAriaLabel="Search Travel space"
        searchingLabel="Searching Travel…"
        emptySearchLabel={q => `No places found for “${q}”`}
        sharePayload={{
          title: 'Travel',
          text: `Explore ${countedNoun(stats?.destinations, 'destinations')}, ${countedNoun(stats?.attractions, 'attractions')}, and curated city hotels & restaurants.`,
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
            <AwaitShelves shelves={{ cities: loaded.cities }} fallback={<SpaceGallerySkeleton title="Cities" />}>
              {({ cities }) => (
                <SpaceHorizontalGallery
                  title="Cities"
                  subtitle="Jump into curated city guides for iconic sights, museums, neighborhoods, and more."
                  actionLabel="All attractions"
                  onAction={() => {
                    setAttractionCity(null);
                    handleSelectTab('attractions');
                  }}
                  rows={2}
                  columnWidthClassName="auto-cols-[268px] mobile:auto-cols-[204px]"
                >
                  {cities.map((city, idx) => (
                    <FlagshipCityCard
                      key={city.slug}
                      city={city}
                      eager={idx < 8}
                      className="snap-start"
                      onExploreCity={handleExploreCity}
                    />
                  ))}
                </SpaceHorizontalGallery>
              )}
            </AwaitShelves>

            {/* 2. Vacation Destinations — 2-row horizontally scrollable gallery */}
            <AwaitShelves
              shelves={{ regions: loaded.regions, destinations: loaded.destinations }}
              fallback={<SpaceGallerySkeleton title="Vacation Destinations" />}
            >
              {({ regions, destinations: destinationsShelf }) => {
                const destinations = withMore(destinationsShelf.data, moreDestinations).items;
                const seen = new Set<string>();
                const vacationItems: TravelPlaceCardModel[] = [];
                for (const item of [...regions.data.slice(0, 6), ...destinations]) {
                  if (seen.has(item.id)) continue;
                  seen.add(item.id);
                  vacationItems.push(item);
                  if (vacationItems.length >= 16) break;
                }
                if (vacationItems.length === 0 && destinationsShelf.failed) {
                  return <SpaceLoadError title="Destinations didn’t load" compact />;
                }
                return (
                  <SpaceHorizontalGallery
                    title="Vacation Destinations"
                    subtitle="Scenic regions, coastal escapes, islands, and iconic natural wonders."
                    actionLabel={seeAll(stats?.destinations)}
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
              }}
            </AwaitShelves>

            {/* 3. Luxury Hotels — 2-row horizontally scrollable gallery */}
            <AwaitShelves shelves={{ stays: loaded.stays }} fallback={<SpaceGallerySkeleton title="Luxury Hotels" />}>
              {({ stays }) => (
                <>
                  {stays.failed && <SpaceLoadError title="Hotels didn’t load" compact />}
                  {stays.data.length > 0 && (
                    <SpaceHorizontalGallery
                      title="Luxury Hotels"
                      subtitle="Grand hotels, historic stays, and boutique sanctuaries across flagship cities."
                      actionLabel="All hotels"
                      onAction={() => {
                        setVenueCity(null);
                        setVenueKind('hotel');
                        handleSelectTab('eat-and-stay');
                      }}
                      rows={2}
                      columnWidthClassName="auto-cols-[264px]"
                    >
                      {stays.data.slice(0, 16).map(item => (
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
                </>
              )}
            </AwaitShelves>

            {/* 4. Best Restaurants — 2-row horizontally scrollable gallery */}
            <AwaitShelves
              shelves={{ dining: loaded.dining }}
              fallback={<SpaceGallerySkeleton title="Best Restaurants" />}
            >
              {({ dining }) => (
                <>
                  {dining.failed && <SpaceLoadError title="Restaurants didn’t load" compact />}
                  {dining.data.length > 0 && (
                    <SpaceHorizontalGallery
                      title="Best Restaurants"
                      subtitle="Michelin-starred dining rooms, celebrated bistros, and omakase counters."
                      actionLabel="All restaurants"
                      onAction={() => {
                        setVenueCity(null);
                        setVenueKind('restaurant');
                        handleSelectTab('eat-and-stay');
                      }}
                      rows={2}
                      columnWidthClassName="auto-cols-[264px]"
                    >
                      {dining.data.slice(0, 16).map(item => (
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
                </>
              )}
            </AwaitShelves>

            {/* 5. Explore on the 3D Map */}
            <AwaitShelves
              shelves={{ mapPins: loaded.mapPins, cities: loaded.cities }}
              fallback={<SpaceMapSkeleton heightClassName="h-[420px] mobile:h-[300px]" />}
            >
              {({ mapPins, cities }) => (
                <TravelMapSection
                  mode="embedded"
                  pins={withMorePins(mapPins, morePlaces, airportPins)}
                  flagshipCities={cities}
                  focusedPin={focusedPin}
                  onOpenFullMap={() => handleSelectTab('map')}
                  onSelectCityGuide={handleExploreCity}
                />
              )}
            </AwaitShelves>

            {/* 6. Iconic Attractions — 2-row horizontally scrollable gallery (deduped against Destinations) */}
            <AwaitShelves
              shelves={{ attractions: loaded.attractions, destinations: loaded.destinations }}
              fallback={<SpaceGallerySkeleton title="Iconic Attractions & Landmarks" />}
            >
              {({ attractions: attractionsShelf, destinations: destinationsShelf }) => {
                const attractions = withMore(attractionsShelf.data, moreAttractions).items;
                const destinations = withMore(destinationsShelf.data, moreDestinations).items;
                return attractions.length === 0 && attractionsShelf.failed ? (
                  <SpaceLoadError title="Attractions didn’t load" compact />
                ) : (
                  <SpaceHorizontalGallery
                    title="Iconic Attractions & Landmarks"
                    subtitle="World monuments, historic sites, and must-see sights with map coordinates."
                    actionLabel={seeAll(stats?.attractions)}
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
                );
              }}
            </AwaitShelves>
          </div>
        )}

        {/* ======================================================== DESTINATIONS */}
        {activeTab === 'destinations' && (
          <AwaitShelves
            shelves={{ regions: loaded.regions, destinations: loaded.destinations }}
            fallback={<SpaceGridSkeleton />}
          >
            {({ regions, destinations: destinationsShelf }) => {
              const travelRegions = regions.data;
              const destinationsPage = withMore(destinationsShelf.data, moreDestinations);
              const destCountryOptions = topCountries([...travelRegions, ...destinationsPage.items], 8);
              const q = destSearch.trim().toLowerCase();
              const filteredDestinations = sortPlaces(
                (destScope === 'regions' ? travelRegions : [...travelRegions, ...destinationsPage.items]).filter(
                  item => {
                    if (destScope === 'unesco' && !item.isUnesco) return false;
                    if (destScope === 'mapped' && !item.coordinates) return false;
                    if (destCountry !== 'all' && item.country !== destCountry) return false;
                    if (
                      q &&
                      !`${item.name} ${item.country ?? ''} ${item.description ?? ''}`.toLowerCase().includes(q)
                    ) {
                      return false;
                    }
                    return true;
                  }
                ),
                destSort
              );
              const destinationsCursor = destinationsPage.cursor;
              return (
                <div className="space-y-5">
                  <div className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col gap-3.5 p-4')}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            ['all', 'All Destinations'],
                            ['regions', `Travel Regions (${travelRegions.length})`],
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
                              'relative inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-[13px] font-medium transition-colors',
                              TOUCH_HIT_AREA,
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
                  (destScope === 'regions' ? regions.failed : destinationsShelf.failed && regions.failed) ? (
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
                  ) : (
                    placeGrid(filteredDestinations, destLayout)
                  )}

                  {destinationsCursor && destScope !== 'regions' && (
                    <div className="flex justify-center pt-2">
                      <button
                        type="button"
                        disabled={loadingMoreDest}
                        onClick={() => handleLoadMore('destination', destinationsCursor, destinationsPage.reading)}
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
              );
            }}
          </AwaitShelves>
        )}

        {/* ========================================================= ATTRACTIONS */}
        {activeTab === 'attractions' && (
          <AwaitShelves
            shelves={{ cities: loaded.cities, attractions: loaded.attractions }}
            fallback={<SpaceGridSkeleton />}
          >
            {({ cities, attractions: attractionsShelf }) => {
              const attractionsPage = withMore(attractionsShelf.data, moreAttractions);
              const attractions = attractionsPage.items;
              const attrCountryOptions = topCountries(attractions, 8);
              const q = attrSearch.trim().toLowerCase();
              const filteredAttractions = sortPlaces(
                (attractionCity ? (cityAttractionCache[attractionCity.slug] ?? []) : attractions).filter(item => {
                  if (attrScope === 'unesco' && !item.isUnesco) return false;
                  if (attrScope === 'mapped' && !item.coordinates) return false;
                  if (!attractionCity && attrCountry !== 'all' && item.country !== attrCountry) return false;
                  const hay = `${item.name} ${item.country ?? ''} ${item.neighborhood ?? ''} ${item.description ?? ''}`;
                  return !q || hay.toLowerCase().includes(q);
                }),
                attrSort
              );
              const attractionsCursor = attractionsPage.cursor;
              return (
                <div className="space-y-5">
                  <div className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col gap-3.5 p-4')}>
                    {/* Horizontally scrollable City selector */}
                    <div
                      aria-label="Filter attractions by city"
                      className={cx(
                        'flex [scrollbar-width:none] items-center gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden',
                        TOUCH_SCROLL_ROOM
                      )}
                    >
                      <button
                        type="button"
                        aria-pressed={!attractionCity}
                        onClick={() => setAttractionCity(null)}
                        className={cx(
                          'relative inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors',
                          TOUCH_HIT_AREA,
                          !attractionCity
                            ? 'border-text bg-text text-white'
                            : 'border-grey-02 bg-white text-text hover:border-text'
                        )}
                      >
                        All Cities
                      </button>
                      {cities.map(city => (
                        <button
                          key={city.slug}
                          type="button"
                          aria-pressed={attractionCity?.slug === city.slug}
                          onClick={() => setAttractionCity(city)}
                          className={cx(
                            'relative inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors',
                          TOUCH_HIT_AREA,
                            attractionCity?.slug === city.slug
                              ? 'border-text bg-text text-white'
                              : 'border-grey-02 bg-white text-text hover:border-text'
                          )}
                        >
                          {city.name}
                        </button>
                      ))}
                    </div>

                    {attractionCity && (
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-3">
                        <div className="min-w-0">
                          <p className="m-0 text-[12px] font-medium text-grey-04">{attractionCity.country}</p>
                          <h2 className="m-0 text-[18px] font-semibold text-text">
                            {attractionCity.name} Attractions &amp; Sights
                          </h2>
                          <p className="m-0 mt-0.5 text-[13px] text-grey-04">{attractionCity.tagline}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleOpenCityDining(attractionCity)}
                          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-grey-02 bg-white px-3.5 text-[12.5px] font-medium text-text transition-colors hover:border-text"
                        >
                          <span>{attractionCity.name} Dining &amp; Stays</span>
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
                              'relative inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-[13px] font-medium transition-colors',
                              TOUCH_HIT_AREA,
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

                    {!attractionCity && attrCountryOptions.length > 0 && (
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

                  {loadingCityAttractions && attractionCity ? (
                    <SpaceGridSkeleton />
                  ) : attractionCity && cityAttractionsFailed === attractionCity.slug ? (
                    <SpaceLoadError
                      title={`Attractions in ${attractionCity.name} didn’t load`}
                      onRetry={() => setCityAttractionsAttempt(n => n + 1)}
                    />
                  ) : !attractionCity && attractions.length === 0 && attractionsShelf.failed ? (
                    <SpaceLoadError title="Attractions didn’t load" />
                  ) : filteredAttractions.length === 0 ? (
                    <TravelEmptyFilterState
                      title={
                        attractionCity
                          ? `No attractions loaded for ${attractionCity.name} yet`
                          : 'No matching attractions'
                      }
                      message={
                        attractionCity
                          ? `Clear filters or switch back to All Cities to explore landmarks around the world.`
                          : 'Reset your attraction filters to browse all iconic sights and landmarks.'
                      }
                      onReset={() => {
                        setAttractionCity(null);
                        setAttrScope('all');
                        setAttrCountry('all');
                        setAttrSearch('');
                      }}
                    />
                  ) : (
                    placeGrid(filteredAttractions, attrLayout)
                  )}

                  {!attractionCity && attractionsCursor && (
                    <div className="flex justify-center pt-2">
                      <button
                        type="button"
                        disabled={loadingMoreAttr}
                        onClick={() => handleLoadMore('attraction', attractionsCursor, attractionsPage.reading)}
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
              );
            }}
          </AwaitShelves>
        )}

        {/* ========================================================== EAT & STAY */}
        {activeTab === 'eat-and-stay' && (
          <AwaitShelves
            shelves={{ cities: loaded.cities, dining: loaded.dining, stays: loaded.stays }}
            fallback={<SpaceGridSkeleton />}
          >
            {({ cities, dining, stays }) => {
              const featured = venueKind === 'restaurant' ? dining : venueKind === 'hotel' ? stays : null;
              const activeVenues = (
                !venueCity && featured ? featured.data : (cityVenueCache[venueCacheKey] ?? [])
              ).filter(item => {
                if (priceTierFilter !== 'all' && item.priceTier !== priceTierFilter) return false;
                if (michelinOnly && !(item.michelinStars && item.michelinStars > 0)) return false;
                return true;
              });
              return (
                <div className="space-y-5">
                  <div className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col gap-3.5 p-4')}>
                    {/* Horizontally scrollable City picker */}
                    <div
                      className={cx(
                        'flex [scrollbar-width:none] items-center gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden',
                        TOUCH_SCROLL_ROOM
                      )}
                    >
                      <button
                        type="button"
                        aria-pressed={!venueCity}
                        onClick={() => setVenueCity(null)}
                        className={cx(
                          'relative inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors',
                          TOUCH_HIT_AREA,
                          !venueCity
                            ? 'border-text bg-text text-white'
                            : 'border-grey-02 bg-white text-text hover:border-text'
                        )}
                      >
                        Featured Cities
                      </button>
                      {cities.map(city => (
                        <button
                          key={city.slug}
                          type="button"
                          aria-pressed={venueCity?.slug === city.slug}
                          onClick={() => setVenueCity(city)}
                          className={cx(
                            'relative inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors',
                          TOUCH_HIT_AREA,
                            venueCity?.slug === city.slug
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
                  ) : venuesFailed === venueCacheKey ? (
                    <SpaceLoadError
                      title="Places to eat and stay didn’t load"
                      onRetry={() => setVenuesAttempt(n => n + 1)}
                    />
                  ) : !venueCity && featured?.failed ? (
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
                  ) : (
                    placeGrid(activeVenues, venueLayout)
                  )}
                </div>
              );
            }}
          </AwaitShelves>
        )}

        {/* ================================================================ MAP */}
        {activeTab === 'map' && (
          <AwaitShelves
            shelves={{ mapPins: loaded.mapPins, cities: loaded.cities }}
            fallback={<SpaceMapSkeleton heightClassName={FULL_MAP_HEIGHT} />}
          >
            {({ mapPins, cities }) => (
              <TravelMapSection
                mode="full"
                pins={withMorePins(mapPins, morePlaces, airportPins)}
                flagshipCities={cities}
                focusedPin={focusedPin}
                onSelectCityGuide={handleExploreCity}
              />
            )}
          </AwaitShelves>
        )}

        {/* ============================================================ TRANSIT */}
        {activeTab === 'transit' && (
          <AwaitShelves
            shelves={{ airports: loaded.airports, airlines: loaded.airlines }}
            fallback={<SpaceGridSkeleton />}
          >
            {({ airports, airlines }) => {
              const carriers = transitKind === 'airport' ? airports : airlines;
              const tq = transitQuery.trim().toLowerCase();
              const filteredCarriers = tq
                ? carriers.data.filter(item =>
                    `${item.name} ${item.code ?? ''} ${item.secondaryCode ?? ''} ${item.country ?? ''}`
                      .toLowerCase()
                      .includes(tq)
                  )
                : carriers.data;
              return (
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
                        <span className="text-[11px] opacity-75">
                          {(stats?.airports ?? airports.data.length).toLocaleString()}
                        </span>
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
                        <span className="text-[11px] opacity-75">
                          {(stats?.airlines ?? airlines.data.length).toLocaleString()}
                        </span>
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

                  {carriers.data.length === 0 && carriers.failed ? (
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
                          className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-grey-01/60 mobile:gap-2"
                        >
                          <div className="flex min-w-0 items-center gap-3.5">
                            <span className="inline-flex h-8 w-12 shrink-0 items-center justify-center rounded-lg bg-ctaTertiary font-mono text-[12.5px] font-semibold text-ctaPrimary">
                              {carrier.code || carrier.secondaryCode || (transitKind === 'airport' ? 'APT' : 'AIR')}
                            </span>
                            <div className="min-w-0">
                              <Link
                                href={`/space/${carrier.spaceId}/${carrier.id}`}
                                className="line-clamp-2 text-[14.5px] font-semibold text-text hover:text-ctaPrimary"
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
                                className={cx(
                                  'relative inline-flex h-7 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-2.5 text-[12px] font-medium text-text hover:border-text',
                                  TOUCH_HIT_AREA
                                )}
                              >
                                Map
                              </button>
                            )}
                            <Link
                              href={`/space/${carrier.spaceId}/${carrier.id}`}
                              className={cx(
                                'relative inline-flex h-7 items-center rounded-full bg-grey-01 px-2.5 text-[12px] font-medium text-text hover:bg-text hover:text-white',
                                TOUCH_HIT_AREA
                              )}
                            >
                              Details
                            </Link>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            }}
          </AwaitShelves>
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
    </SpaceShareListener>
  );
}
