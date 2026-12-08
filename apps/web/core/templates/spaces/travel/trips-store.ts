'use client';

import * as React from 'react';

import type { GeoPoint } from '~/core/io/geodb';

import type { TravelEntityDetailModel } from './entity-models';
import type { TravelPlaceCardModel, TravelPlaceKind } from './models';

export type TravelTripCategory = 'destination' | 'attraction' | 'hotel' | 'restaurant' | 'other';

export interface TravelTripItem {
  readonly id: string;
  readonly spaceId: string;
  readonly name: string;
  readonly kind: TravelPlaceKind | 'guide' | 'transit';
  readonly category: TravelTripCategory;
  readonly imageUrl: string | null;
  readonly country: string | null;
  readonly cityName: string | null;
  readonly neighborhood: string | null;
  readonly coordinates: GeoPoint | null;
  readonly priceTier: string | null;
  readonly michelinStars: number | null;
  readonly bestTimeToVisit: string | null;
  readonly addedAt: number;
}

export interface TravelTrip {
  readonly id: string;
  readonly name: string;
  readonly dates: string | null;
  readonly notes: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly items: readonly TravelTripItem[];
}

const STORAGE_KEY = 'geo.travel.trips.v1';
const EMPTY_TRIPS: readonly TravelTrip[] = [];

type Listener = () => void;
const listeners = new Set<Listener>();
let cachedRaw: string | null | undefined = undefined;
let cachedTrips: readonly TravelTrip[] = EMPTY_TRIPS;
let storageAvailable: boolean | null = null;
let storageSubscribed = false;

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

function canUseLocalStorage(): boolean {
  if (typeof window === 'undefined') return false;
  if (storageAvailable !== null) return storageAvailable;
  try {
    const probeKey = '__geo_travel_probe__';
    window.localStorage.setItem(probeKey, '1');
    const ok = window.localStorage.getItem(probeKey) === '1';
    window.localStorage.removeItem(probeKey);
    storageAvailable = ok;
    return ok;
  } catch {
    storageAvailable = false;
    return false;
  }
}

function safeReadRaw(): string | null {
  if (!canUseLocalStorage()) return null;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function readTripsSnapshot(): readonly TravelTrip[] {
  if (typeof window === 'undefined') return EMPTY_TRIPS;
  if (!canUseLocalStorage()) return cachedTrips;
  const raw = safeReadRaw();
  if (raw === cachedRaw) return cachedTrips;
  cachedRaw = raw;
  if (!raw) {
    cachedTrips = EMPTY_TRIPS;
    return cachedTrips;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedTrips = EMPTY_TRIPS;
      return cachedTrips;
    }
    cachedTrips = parsed.filter(
      (entry): entry is TravelTrip =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        typeof entry.id === 'string' &&
        typeof entry.name === 'string' &&
        Array.isArray(entry.items)
    );
    return cachedTrips;
  } catch {
    cachedTrips = EMPTY_TRIPS;
    return cachedTrips;
  }
}

function writeTrips(next: readonly TravelTrip[]) {
  cachedTrips = next;
  if (canUseLocalStorage()) {
    try {
      const serialized = JSON.stringify(next);
      cachedRaw = serialized;
      window.localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      /* fall back to in-memory state */
    }
  }
  emitChange();
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  if (typeof window !== 'undefined' && !storageSubscribed) {
    storageSubscribed = true;
    window.addEventListener('storage', event => {
      if (event.key === STORAGE_KEY) {
        cachedRaw = undefined;
        emitChange();
      }
    });
  }
  return () => {
    listeners.delete(listener);
  };
}

function generateTripId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `trip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function categoryForKind(kind: TravelTripItem['kind']): TravelTripCategory {
  if (kind === 'destination' || kind === 'region') return 'destination';
  if (kind === 'attraction') return 'attraction';
  if (kind === 'hotel') return 'hotel';
  if (kind === 'restaurant' || kind === 'cafe' || kind === 'bar') return 'restaurant';
  return 'other';
}

export function tripItemFromPlaceCard(item: TravelPlaceCardModel): TravelTripItem {
  return {
    id: item.id,
    spaceId: item.spaceId,
    name: item.name,
    kind: item.kind,
    category: categoryForKind(item.kind),
    imageUrl: item.imageUrl,
    country: item.country,
    cityName: item.cityName,
    neighborhood: item.neighborhood,
    coordinates: item.coordinates,
    priceTier: item.priceTier,
    michelinStars: item.michelinStars,
    bestTimeToVisit: item.bestTimeToVisit,
    addedAt: Date.now(),
  };
}

export function tripItemFromEntityDetail(model: TravelEntityDetailModel): TravelTripItem {
  const kind: TravelTripItem['kind'] =
    model.archetype === 'venue'
      ? (model.venueKind ?? 'restaurant')
      : model.archetype === 'attraction'
        ? 'attraction'
        : model.archetype === 'travel-guide'
          ? 'guide'
          : model.archetype === 'transit'
            ? 'transit'
            : model.types.some(t => t.name === 'TravelRegion')
              ? 'region'
              : 'destination';

  return {
    id: model.id,
    spaceId: model.spaceId,
    name: model.name,
    kind,
    category: categoryForKind(kind),
    imageUrl: model.imageUrl,
    country: model.country?.name ?? null,
    cityName: model.cityContext?.name ?? null,
    neighborhood: model.neighborhood,
    coordinates: model.coordinates,
    priceTier: model.priceTier,
    michelinStars: model.michelinStars,
    bestTimeToVisit: model.bestTimeToVisit,
    addedAt: Date.now(),
  };
}

export function createTravelTrip(input: {
  name: string;
  dates?: string;
  notes?: string;
  initialItem?: TravelTripItem;
}): TravelTrip | null {
  const trimmedName = input.name.trim();
  if (!trimmedName) return null;
  const now = Date.now();
  const trip: TravelTrip = {
    id: generateTripId(),
    name: trimmedName,
    dates: input.dates?.trim() || null,
    notes: input.notes?.trim() || null,
    createdAt: now,
    updatedAt: now,
    items: input.initialItem ? [{ ...input.initialItem, addedAt: now }] : [],
  };
  const current = readTripsSnapshot();
  writeTrips([trip, ...current]);
  return trip;
}

export function updateTravelTrip(
  tripId: string,
  patch: { name?: string; dates?: string | null; notes?: string | null }
): void {
  const current = readTripsSnapshot();
  const next = current.map(trip => {
    if (trip.id !== tripId) return trip;
    const nextName = patch.name !== undefined ? patch.name.trim() : trip.name;
    if (!nextName) return trip;
    return {
      ...trip,
      name: nextName,
      dates: patch.dates !== undefined ? patch.dates?.trim() || null : trip.dates,
      notes: patch.notes !== undefined ? patch.notes?.trim() || null : trip.notes,
      updatedAt: Date.now(),
    };
  });
  writeTrips(next);
}

export function deleteTravelTrip(tripId: string): void {
  const current = readTripsSnapshot();
  writeTrips(current.filter(t => t.id !== tripId));
}

export function toggleItemInTravelTrip(tripId: string, item: TravelTripItem): boolean {
  const current = readTripsSnapshot();
  let added = false;
  const next = current.map(trip => {
    if (trip.id !== tripId) return trip;
    const exists = trip.items.some(existing => existing.id === item.id);
    if (exists) {
      added = false;
      return {
        ...trip,
        updatedAt: Date.now(),
        items: trip.items.filter(existing => existing.id !== item.id),
      };
    }
    added = true;
    return {
      ...trip,
      updatedAt: Date.now(),
      items: [...trip.items, { ...item, addedAt: Date.now() }],
    };
  });
  writeTrips(next);
  return added;
}

export function removeItemFromTravelTrip(tripId: string, itemId: string): void {
  const current = readTripsSnapshot();
  const next = current.map(trip => {
    if (trip.id !== tripId) return trip;
    return {
      ...trip,
      updatedAt: Date.now(),
      items: trip.items.filter(item => item.id !== itemId),
    };
  });
  writeTrips(next);
}

/** Reactive React hook subscribing to all saved Travel trips (SSR-safe). */
export function useTravelTrips(): readonly TravelTrip[] {
  return React.useSyncExternalStore(subscribe, readTripsSnapshot, () => EMPTY_TRIPS);
}

/** Clears cached memory state for deterministic unit tests. */
export function resetTravelTripsForTests(): void {
  cachedRaw = undefined;
  cachedTrips = EMPTY_TRIPS;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
  emitChange();
}
