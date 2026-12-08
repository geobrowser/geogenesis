'use client';

import { useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';

import * as React from 'react';

import { usePrivy, useWallets } from '~/core/wallet/auth-hooks';
import { embeddedWalletAddress, findEmbeddedWallet } from '~/core/wallet/embedded-wallet';

import { importLocalTrips } from './trips/import-local-trips';
import { LOCAL_TRIPS_STORAGE_KEY, LocalTripsRepository } from './trips/local-trips-repository';
import {
  fetchRelaySession,
  providerSigner,
  signInToRelay,
  type RelaySessionStatus,
} from './trips/relay-sign-in';
import { RemoteTripsRepository } from './trips/remote-trips-repository';
import { newTripId, type TravelTrip, type TravelTripItem } from './trips/trip-model';
import { TripsError, unwrap, type TripsRepository } from './trips/trips-repository';
import { trackTravelPlaceAddedToTrip, trackTravelTripCreated } from './travel-analytics';

export {
  categoryForKind,
  tripItemFromEntityDetail,
  tripItemFromPlaceCard,
  type TravelTrip,
  type TravelTripCategory,
  type TravelTripItem,
} from './trips/trip-model';

/**
 * Trips over React Query. The list comes from one `TripsRepository`: the person's private GeoDB
 * workspace (through the trips route) when Relay is configured and they are signed in to it,
 * otherwise this browser's localStorage. The first save while Relay is configured signs in to
 * Relay with the Geo account's embedded wallet, imports the local trips, and saves there.
 * Every change is applied to the cached list at once and rolled back if the repository refuses.
 */

export const TRIPS_QUERY_ROOT = ['travel-trips'] as const;

export type TripChange =
  | { readonly type: 'create'; readonly trip: TravelTrip }
  | { readonly type: 'rename'; readonly tripId: string; readonly name: string }
  | { readonly type: 'delete'; readonly tripId: string }
  | { readonly type: 'addItem'; readonly tripId: string; readonly item: TravelTripItem }
  | { readonly type: 'removeItem'; readonly tripId: string; readonly itemId: string };

/** The list after `change`: what the cache shows while the repository works. */
export function applyTripChange(trips: readonly TravelTrip[], change: TripChange): readonly TravelTrip[] {
  const touch = (trip: TravelTrip, patch: Partial<TravelTrip>): TravelTrip => ({
    ...trip,
    ...patch,
    updatedAt: new Date().toISOString(),
  });
  switch (change.type) {
    case 'create':
      return [change.trip, ...trips.filter(trip => trip.id !== change.trip.id)];
    case 'rename':
      return trips.map(trip => (trip.id === change.tripId ? touch(trip, { name: change.name.trim() }) : trip));
    case 'delete':
      return trips.filter(trip => trip.id !== change.tripId);
    case 'addItem':
      return trips.map(trip =>
        trip.id === change.tripId && !trip.items.some(item => item.id === change.item.id)
          ? touch(trip, { items: [...trip.items, change.item] })
          : trip
      );
    case 'removeItem':
      return trips.map(trip =>
        trip.id === change.tripId ? touch(trip, { items: trip.items.filter(item => item.id !== change.itemId) }) : trip
      );
  }
}

async function applyToRepository(repository: TripsRepository, change: TripChange): Promise<void> {
  switch (change.type) {
    case 'create': {
      const initialItem = change.trip.items[0];
      unwrap(await repository.create({ id: change.trip.id, name: change.trip.name, initialItem }));
      return;
    }
    case 'rename':
      return unwrap(await repository.rename(change.tripId, change.name));
    case 'delete':
      return unwrap(await repository.delete(change.tripId));
    case 'addItem':
      return unwrap(await repository.addItem(change.tripId, change.item));
    case 'removeItem':
      return unwrap(await repository.removeItem(change.tripId, change.itemId));
  }
}

const localRepository = new LocalTripsRepository();
const remoteRepository = new RemoteTripsRepository();

const EMPTY: readonly TravelTrip[] = [];
const relaySessionKey = (geoWallet: string | null) => [...TRIPS_QUERY_ROOT, 'relay-session', geoWallet] as const;
const listKey = (kind: 'local' | 'relay', geoWallet: string | null): QueryKey =>
  [...TRIPS_QUERY_ROOT, 'list', kind, kind === 'relay' ? geoWallet : null] as const;

/** After a failed Relay sign-in, saves stay local this long before trying again. */
const SIGN_IN_RETRY_MS = 60_000;
let signInFailedAt = 0;

function useTripsSource() {
  const { ready, authenticated, user } = usePrivy();
  const geoWallet = ready && authenticated ? embeddedWalletAddress(user) : null;
  const relay = useQuery({
    queryKey: relaySessionKey(geoWallet),
    queryFn: () => fetchRelaySession(),
    enabled: Boolean(geoWallet),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const kind: 'local' | 'relay' = relay.data?.enabled && relay.data.signedIn ? 'relay' : 'local';
  return {
    geoWallet,
    relay: relay.data ?? null,
    // Until the session is known, a signed-in person's list waits rather than flash local trips.
    settled: !geoWallet || relay.isFetched,
    kind,
    repository: kind === 'relay' ? (remoteRepository as TripsRepository) : localRepository,
    key: listKey(kind, geoWallet),
  };
}

/** The trips list with its loading and error state. */
export function useTravelTripsQuery() {
  const source = useTripsSource();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: source.key,
    queryFn: async () => unwrap(await source.repository.list()),
    enabled: source.settled,
    staleTime: source.kind === 'local' ? Infinity : 30_000,
    retry: (count, error) => !(error instanceof TripsError && error.code !== 'unavailable') && count < 2,
  });

  // Another tab changed the local trips.
  React.useEffect(() => {
    if (source.kind !== 'local' || typeof window === 'undefined') return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === LOCAL_TRIPS_STORAGE_KEY) void queryClient.invalidateQueries({ queryKey: source.key });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [queryClient, source.kind, source.key]);

  return { ...query, kind: source.kind };
}

export function useTravelTrips(): readonly TravelTrip[] {
  return useTravelTripsQuery().data ?? EMPTY;
}

/** Trip changes, each optimistic. `error` is the last refusal, for the caller to show. */
export function useTripActions() {
  const source = useTripsSource();
  const queryClient = useQueryClient();
  const { wallets } = useWallets();

  const signIn = React.useCallback(
    async (relay: RelaySessionStatus): Promise<boolean> => {
      const wallet = findEmbeddedWallet(wallets);
      if (!wallet || Date.now() - signInFailedAt < SIGN_IN_RETRY_MS) return false;
      try {
        await signInToRelay(providerSigner(wallet.address, await wallet.getEthereumProvider()), relay.chains);
      } catch (error) {
        signInFailedAt = Date.now();
        console.warn('[trips] Relay sign-in failed; keeping trips on this device', error);
        return false;
      }
      queryClient.setQueryData(relaySessionKey(source.geoWallet), { ...relay, signedIn: true });
      return true;
    },
    [wallets, queryClient, source.geoWallet]
  );

  /** The repository this save goes to; signs in to Relay and imports local trips on the first save. */
  const target = React.useCallback(async (): Promise<TripsRepository> => {
    if (source.kind === 'relay') return remoteRepository;
    if (!source.relay?.enabled || !source.geoWallet) return localRepository;
    if (!(await signIn(source.relay))) return localRepository;
    const report = await importLocalTrips(localRepository, remoteRepository);
    if (report.error) console.warn('[trips] Import of local trips stopped; they stay on this device', report.error.code);
    return remoteRepository;
  }, [source.kind, source.relay, source.geoWallet, signIn]);

  const mutation = useMutation({
    mutationFn: async (change: TripChange) => {
      const repository = await target();
      try {
        await applyToRepository(repository, change);
      } catch (error) {
        // A Relay session that ended: sign in again quietly and retry once.
        if (!(error instanceof TripsError && error.code === 'sign_in_required' && repository.kind === 'relay')) throw error;
        if (!source.relay || !(await signIn(source.relay))) throw error;
        await applyToRepository(repository, change);
      }
    },
    onMutate: async change => {
      const key = source.key;
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<readonly TravelTrip[]>(key);
      queryClient.setQueryData<readonly TravelTrip[]>(key, applyTripChange(previous ?? EMPTY, change));
      return { key, previous };
    },
    onError: (error, _change, context) => {
      if (context) queryClient.setQueryData(context.key, context.previous);
      if (error instanceof TripsError && error.code === 'sign_in_required' && source.relay) {
        queryClient.setQueryData(relaySessionKey(source.geoWallet), { ...source.relay, signedIn: false });
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: [...TRIPS_QUERY_ROOT, 'list'] }),
  });

  const { mutate, reset, error: mutationError } = mutation;
  const error = React.useMemo(
    () => (mutationError instanceof TripsError ? mutationError : mutationError ? new TripsError('unavailable') : null),
    [mutationError]
  );

  return React.useMemo(
    () => ({
      /** Creates the trip and answers it at once; the save carries on behind it. */
      createTrip(input: { name: string; initialItem?: TravelTripItem }): TravelTrip | null {
        const name = input.name.trim();
        if (!name) return null;
        const now = new Date().toISOString();
        const trip: TravelTrip = {
          id: newTripId(),
          name,
          createdAt: now,
          updatedAt: now,
          items: input.initialItem ? [{ ...input.initialItem, addedAt: now }] : [],
        };
        mutate({ type: 'create', trip });
        trackTravelTripCreated(Boolean(input.initialItem));
        if (input.initialItem) trackTravelPlaceAddedToTrip(input.initialItem.kind);
        return trip;
      },
      renameTrip: (tripId: string, name: string) => mutate({ type: 'rename', tripId, name }),
      deleteTrip: (tripId: string) => mutate({ type: 'delete', tripId }),
      addItem: (tripId: string, item: TravelTripItem) => mutate({ type: 'addItem', tripId, item }),
      removeItem: (tripId: string, itemId: string) => mutate({ type: 'removeItem', tripId, itemId }),
      /** Adds the place, or removes it when the trip holds it already. */
      toggleItem(trip: TravelTrip, item: TravelTripItem) {
        if (trip.items.some(existing => existing.id === item.id)) mutate({ type: 'removeItem', tripId: trip.id, itemId: item.id });
        else {
          mutate({ type: 'addItem', tripId: trip.id, item });
          trackTravelPlaceAddedToTrip(item.kind);
        }
      },
      error,
      dismissError: reset,
      pending: mutation.isPending,
    }),
    [mutate, reset, error, mutation.isPending]
  );
}

/** Forgets the local trips and the page's sign-in state: tests only. */
export function resetTravelTripsForTests(queryClient?: QueryClient): void {
  localRepository.clear();
  signInFailedAt = 0;
  queryClient?.clear();
}
