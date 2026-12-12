'use client';

import * as React from 'react';

import cx from 'classnames';
import dynamic from 'next/dynamic';
import Link from 'next/link';

import { usePrivySignIn } from '~/core/hooks/use-privy-sign-in';
import { TEMPLATE_CARD_SURFACE, TEMPLATE_INTERACTIVE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';
import { SpaceShareButton } from '~/core/templates/space-app';

import type { TravelHomeTabId } from '../models';
import { TRAVEL_SPACES } from '../ontology';
import {
  type TravelTrip,
  type TravelTripCategory,
  type TravelTripItem,
  useTravelTripsQuery,
  useTripActions,
} from '../trips-store';
import { CreateTripDialog } from './create-trip-dialog';

const GeoMapCanvas = dynamic(() => import('~/core/templates/primitives/geo-map-canvas').then(mod => mod.GeoMapCanvas), {
  ssr: false,
  loading: () => (
    <div className="flex h-[320px] w-full items-center justify-center rounded-xl border border-black/[0.06] bg-[#eef3fb] text-[13px] text-grey-04">
      Loading trip map…
    </div>
  ),
});

const CATEGORY_LABELS: Record<'all' | TravelTripCategory, string> = {
  all: 'All Stops',
  destination: 'Destinations',
  attraction: 'Attractions',
  hotel: 'Hotels',
  restaurant: 'Restaurants & Dining',
  other: 'Other',
};

const KIND_BADGE: Record<TravelTripItem['kind'], string> = {
  destination: 'Destination',
  region: 'Region',
  attraction: 'Attraction',
  hotel: 'Hotel',
  restaurant: 'Restaurant',
  cafe: 'Cafe',
  bar: 'Bar',
  guide: 'Guide',
  transit: 'Transit',
};

const NO_TRIPS: readonly TravelTrip[] = [];

function formatTripItineraryText(trip: TravelTrip): string {
  const lines = [trip.name];
  if (trip.items.length > 0) {
    lines.push('');
    for (const [idx, item] of trip.items.entries()) {
      const loc = [item.neighborhood, item.cityName, item.country].filter(Boolean).join(', ');
      lines.push(`${idx + 1}. ${item.name} [${KIND_BADGE[item.kind]}]${loc ? ` — ${loc}` : ''}`);
    }
  }
  return lines.join('\n');
}

export interface TravelTripsTabProps {
  selectedTripId: string | null;
  onSelectTripId: (id: string | null) => void;
  onOpenCreateTrip: () => void;
  onNavigateTab: (tab: TravelHomeTabId) => void;
}

export function TravelTripsTab({
  selectedTripId,
  onSelectTripId,
  onOpenCreateTrip,
  onNavigateTab,
}: TravelTripsTabProps) {
  const tripsQuery = useTravelTripsQuery();
  const trips = tripsQuery.data ?? NO_TRIPS;
  const { deleteTrip, removeItem, error, dismissError } = useTripActions();
  const [categoryFilter, setCategoryFilter] = React.useState<'all' | TravelTripCategory>('all');
  const [showMap, setShowMap] = React.useState(true);
  const [editingTrip, setEditingTrip] = React.useState<TravelTrip | null>(null);

  const activeTrip = React.useMemo(() => {
    if (trips.length === 0) return null;
    if (selectedTripId) {
      const found = trips.find(t => t.id === selectedTripId);
      if (found) return found;
    }
    return trips[0] ?? null;
  }, [trips, selectedTripId]);

  const countsByCategory = React.useMemo(() => {
    const counts: Record<TravelTripCategory, number> = {
      destination: 0,
      attraction: 0,
      hotel: 0,
      restaurant: 0,
      other: 0,
    };
    if (!activeTrip) return counts;
    for (const item of activeTrip.items) {
      counts[item.category] = (counts[item.category] ?? 0) + 1;
    }
    return counts;
  }, [activeTrip]);

  const visibleItems = React.useMemo(() => {
    if (!activeTrip) return [];
    if (categoryFilter === 'all') return activeTrip.items;
    return activeTrip.items.filter(item => item.category === categoryFilter);
  }, [activeTrip, categoryFilter]);

  const mappedPins = React.useMemo(() => {
    if (!activeTrip) return [];
    return activeTrip.items
      .filter(item => item.coordinates != null)
      .map(item => ({
        id: item.id,
        name: item.name,
        lat: item.coordinates!.lat,
        lon: item.coordinates!.lon,
        subtitle: [KIND_BADGE[item.kind], item.cityName ?? item.country].filter(Boolean).join(' · '),
        category: item.category,
      }));
  }, [activeTrip]);

  if (tripsQuery.needsSignIn) return <SignInToSaveTrips />;

  if (trips.length === 0 && tripsQuery.isPending) {
    return (
      <section
        className={cx(TEMPLATE_CARD_SURFACE, 'px-6 py-16 text-center text-[14px] text-grey-04')}
        aria-busy="true"
      >
        Loading your trips…
      </section>
    );
  }

  if (trips.length === 0 && tripsQuery.isError) {
    return (
      <section role="alert" className={cx(TEMPLATE_CARD_SURFACE, 'px-6 py-16 text-center')}>
        <p className="m-0 text-[15px] font-semibold text-text">Your trips could not be loaded.</p>
        <button
          type="button"
          onClick={() => void tripsQuery.refetch()}
          className="mt-4 inline-flex h-9 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-4 text-[13px] font-medium text-text hover:border-text"
        >
          Try again
        </button>
      </section>
    );
  }

  if (trips.length === 0) {
    return (
      <section
        className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col items-center justify-center px-6 py-16 text-center')}
      >
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-ctaTertiary text-[20px] text-ctaPrimary">
          ✈
        </div>
        <h2 className="m-0 mt-4 text-[22px] font-semibold text-text">Plan your first trip</h2>
        <p className="m-0 mt-2 max-w-[440px] text-[14.5px] leading-relaxed text-grey-04">
          Name a trip, then save destinations, attractions, luxury hotels, and Michelin restaurants from anywhere in
          Travel to build your personal itinerary and 3D map.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={onOpenCreateTrip}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-text px-5 text-[14px] font-medium text-white transition-colors hover:bg-ctaPrimary"
          >
            <span aria-hidden>+</span>
            <span>Create trip</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('discover')}
            className="inline-flex h-10 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-5 text-[14px] font-medium text-text transition-colors hover:border-text"
          >
            Browse Travel
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="grid grid-cols-12 gap-6 lg:grid-cols-1">
      {tripsQuery.isError && (
        <div
          role="alert"
          className="col-span-12 flex items-center justify-between gap-3 rounded-xl border border-grey-02 bg-white px-4 py-2.5 text-[13px] text-text lg:col-span-1"
        >
          <span>Your trips could not be refreshed, so this list may be out of date.</span>
          <button type="button" onClick={() => void tripsQuery.refetch()} className="cursor-pointer font-medium">
            Try again
          </button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="col-span-12 flex items-center justify-between gap-3 rounded-xl border border-red-01/30 bg-red-02 px-4 py-2.5 text-[13px] text-red-01 lg:col-span-1"
        >
          <span>{error.message}</span>
          <button type="button" onClick={dismissError} className="cursor-pointer font-medium">
            Dismiss
          </button>
        </div>
      )}

      {/* Left rail: Named trips list */}
      <aside className="col-span-4 space-y-3 lg:col-span-1">
        <div className="flex items-center justify-between gap-2">
          <h2 className="m-0 text-[16px] font-semibold text-text">Your Trips ({trips.length})</h2>
          <button
            type="button"
            onClick={onOpenCreateTrip}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-text px-3.5 text-[12.5px] font-medium text-white transition-colors hover:bg-ctaPrimary"
          >
            <span aria-hidden>+</span>
            <span>New trip</span>
          </button>
        </div>

        <div className="flex flex-col gap-2.5">
          {trips.map(trip => {
            const isSelected = activeTrip?.id === trip.id;
            const cover = trip.items.find(i => i.imageUrl)?.imageUrl ?? null;
            return (
              <button
                key={trip.id}
                type="button"
                onClick={() => {
                  onSelectTripId(trip.id);
                  setCategoryFilter('all');
                }}
                className={cx(
                  'group flex w-full cursor-pointer items-center gap-3 rounded-xl border p-3 text-left transition-all',
                  isSelected
                    ? 'border-ctaPrimary bg-white shadow-[0_8px_24px_-6px_rgba(57,99,254,0.18)]'
                    : 'border-black/[0.05] bg-white hover:border-grey-02'
                )}
              >
                <div className="h-[54px] w-[70px] shrink-0 overflow-hidden rounded-lg bg-gradient-to-br from-[#e7effd] to-[#eef2ff]">
                  {cover ? (
                    <img
                      src={cover}
                      alt={trip.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[16px] font-semibold text-ctaPrimary/50">
                      {trip.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="m-0 truncate text-[14.5px] font-semibold text-text">{trip.name}</p>
                  <p className="m-0 mt-0.5 truncate text-[12px] text-grey-04">
                    {`${trip.items.length} ${trip.items.length === 1 ? 'place' : 'places'}`}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right workspace: Active trip itinerary */}
      {activeTrip && (
        <section className="col-span-8 space-y-5 lg:col-span-1">
          <div className={cx(TEMPLATE_CARD_SURFACE, 'p-5')}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="m-0 text-[24px] leading-tight font-semibold text-text">{activeTrip.name}</h2>
                </div>
                <p className="m-0 mt-2 text-[12.5px] font-medium text-grey-04">
                  {[
                    countsByCategory.destination > 0
                      ? `${countsByCategory.destination} ${countsByCategory.destination === 1 ? 'destination' : 'destinations'}`
                      : null,
                    countsByCategory.attraction > 0
                      ? `${countsByCategory.attraction} ${countsByCategory.attraction === 1 ? 'attraction' : 'attractions'}`
                      : null,
                    countsByCategory.hotel > 0
                      ? `${countsByCategory.hotel} ${countsByCategory.hotel === 1 ? 'hotel' : 'hotels'}`
                      : null,
                    countsByCategory.restaurant > 0
                      ? `${countsByCategory.restaurant} ${countsByCategory.restaurant === 1 ? 'restaurant' : 'restaurants'}`
                      : null,
                    countsByCategory.other > 0 ? `${countsByCategory.other} other` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'No places added yet'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <SpaceShareButton
                  variant="pill"
                  payload={{
                    title: activeTrip.name,
                    text: activeTrip.items.length > 0 ? `${activeTrip.items.length} saved places` : 'Travel itinerary',
                    pathOrUrl: `/space/${TRAVEL_SPACES.ROOT}?tab=trips`,
                    copyText: formatTripItineraryText(activeTrip),
                    copyTextLabel: 'Copy itinerary',
                  }}
                />
                {mappedPins.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowMap(prev => !prev)}
                    className={cx(
                      'inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-[12.5px] font-medium transition-colors',
                      showMap
                        ? 'border-ctaPrimary/30 bg-ctaTertiary text-ctaPrimary'
                        : 'border-grey-02 bg-white text-text hover:border-text'
                    )}
                  >
                    {showMap ? 'Hide map' : 'Show map'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditingTrip(activeTrip)}
                  className="inline-flex h-8 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-3 text-[12.5px] font-medium text-text transition-colors hover:border-text"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    deleteTrip(activeTrip.id);
                    onSelectTripId(null);
                  }}
                  className="inline-flex h-8 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-3 text-[12.5px] font-medium text-red-01 transition-colors hover:border-red-01 hover:bg-red-02"
                >
                  Delete
                </button>
              </div>
            </div>

            {activeTrip.items.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-divider pt-3.5">
                {(['all', 'destination', 'attraction', 'hotel', 'restaurant', 'other'] as const).map(cat => {
                  const count = cat === 'all' ? activeTrip.items.length : countsByCategory[cat];
                  if (cat !== 'all' && count === 0) return null;
                  const active = categoryFilter === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setCategoryFilter(cat)}
                      className={cx(
                        'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-colors',
                        active
                          ? 'border-text bg-text text-white'
                          : 'border-grey-02 bg-white text-text hover:border-text'
                      )}
                    >
                      <span>{CATEGORY_LABELS[cat]}</span>
                      <span className="text-[11px] opacity-75">{count}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {showMap && mappedPins.length > 0 && (
            <div className={cx(TEMPLATE_CARD_SURFACE, 'p-3.5')}>
              <GeoMapCanvas
                pins={mappedPins}
                initialViewMode="3d"
                heightClassName="h-[310px]"
                ariaLabel={`Map of saved places in ${activeTrip.name}`}
              />
            </div>
          )}

          {activeTrip.items.length === 0 ? (
            <div
              className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col items-center justify-center px-6 py-12 text-center')}
            >
              <p className="m-0 text-[16px] font-semibold text-text">
                Start adding places to &ldquo;{activeTrip.name}&rdquo;
              </p>
              <p className="m-0 mt-1.5 max-w-[420px] text-[13.5px] text-grey-04">
                Click <span className="font-semibold text-text">+ Trip</span> on any destination, attraction, hotel, or
                restaurant card to build your itinerary.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateTab('destinations')}
                  className="inline-flex h-9 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-4 text-[13px] font-medium text-text hover:border-text"
                >
                  Browse Destinations
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('eat-and-stay')}
                  className="inline-flex h-9 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-4 text-[13px] font-medium text-text hover:border-text"
                >
                  Browse Hotels &amp; Restaurants
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('attractions')}
                  className="inline-flex h-9 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-4 text-[13px] font-medium text-text hover:border-text"
                >
                  Browse Attractions
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {visibleItems.map(item => {
                const href = `/space/${item.spaceId}/${item.id}`;
                const locationLine = [item.neighborhood, item.cityName, item.country].filter(Boolean).join(' · ');
                return (
                  <article
                    key={item.id}
                    className={cx(
                      TEMPLATE_INTERACTIVE_CARD_SURFACE,
                      'group flex items-center gap-3.5 p-3 mobile:flex-wrap mobile:justify-end'
                    )}
                  >
                    <Link
                      href={href}
                      className="h-[64px] w-[88px] shrink-0 overflow-hidden rounded-lg bg-gradient-to-br from-[#e7effd] to-[#eef2ff]"
                    >
                      {item.imageUrl ? (
                        <img
                          src={item.imageUrl}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[14px] font-semibold text-ctaPrimary/45">
                          {item.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                    </Link>

                    <div className="min-w-0 flex-1 mobile:basis-[calc(100%-102px)]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={href}
                          className="truncate text-[15px] font-semibold text-text group-hover:text-ctaPrimary"
                        >
                          {item.name}
                        </Link>
                        <span className="rounded-full bg-ctaTertiary px-2 py-0.5 text-[10.5px] font-medium text-ctaPrimary">
                          {KIND_BADGE[item.kind]}
                        </span>
                        {item.michelinStars != null && item.michelinStars > 0 && (
                          <span className="rounded-full bg-purple-tint px-1.5 py-0.5 text-[10.5px] font-semibold text-purple">
                            {'★'.repeat(Math.min(3, item.michelinStars))}
                          </span>
                        )}
                        {item.priceTier && (
                          <span className="rounded bg-grey-01 px-1.5 py-0.5 text-[10.5px] font-semibold text-grey-05">
                            {item.priceTier}
                          </span>
                        )}
                      </div>
                      {locationLine && <p className="m-0 mt-0.5 truncate text-[12.5px] text-grey-04">{locationLine}</p>}
                      {item.bestTimeToVisit && (
                        <p className="m-0 mt-0.5 text-[11.5px] text-grey-04">Best time: {item.bestTimeToVisit}</p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Link
                        href={href}
                        className="inline-flex h-7 items-center rounded-full bg-grey-01 px-2.5 text-[12px] font-medium text-text hover:bg-text hover:text-white"
                      >
                        View
                      </Link>
                      <button
                        type="button"
                        onClick={() => removeItem(activeTrip.id, item.id)}
                        aria-label={`Remove ${item.name} from ${activeTrip.name}`}
                        className="inline-flex h-7 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-2.5 text-[12px] font-medium text-grey-04 transition-colors hover:border-red-01 hover:text-red-01"
                      >
                        Remove
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      <CreateTripDialog
        open={Boolean(editingTrip)}
        editingTrip={editingTrip}
        onClose={() => setEditingTrip(null)}
        onSaved={updated => onSelectTripId(updated.id)}
      />
    </div>
  );
}

/** Relay is on and nobody is signed in to Geo: trips live in the account, so there are none to show. */
function SignInToSaveTrips() {
  const signIn = usePrivySignIn();
  return (
    <section className={cx(TEMPLATE_CARD_SURFACE, 'px-6 py-16 text-center')}>
      <h2 className="m-0 text-[22px] font-semibold text-text">Sign in to save trips</h2>
      <p className="m-0 mx-auto mt-2 max-w-[440px] text-[14.5px] leading-relaxed text-grey-04">
        Your trips are kept in your Geo account, so they follow you to any device.
      </p>
      <button
        type="button"
        onClick={() => signIn()}
        className="mt-6 inline-flex h-10 cursor-pointer items-center rounded-full bg-text px-5 text-[14px] font-medium text-white transition-colors hover:bg-ctaPrimary"
      >
        Sign in
      </button>
    </section>
  );
}
