'use client';

import { type QueryClient, type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { useWalletSessionSync } from '~/core/auth/wallet-session-sync';
import { usePrivy, useWallets } from '~/core/wallet/auth-hooks';
import type { WalletsValue } from '~/core/wallet/auth-store';
import { embeddedWalletAddress, findEmbeddedWallet } from '~/core/wallet/embedded-wallet';

import { trackTravelPlaceAddedToTrip, trackTravelTripCreated } from './travel-analytics';
import { LOCAL_TRIPS_STORAGE_KEY, LocalTripsRepository } from './trips/local-trips-repository';
import { type RelaySessionStatus, fetchRelaySession, providerSigner, signInToRelay } from './trips/relay-sign-in';
import { RemoteTripsRepository } from './trips/remote-trips-repository';
import { type TravelTrip, type TravelTripItem, newTripId } from './trips/trip-model';
import { TripsError, type TripsRepository, unwrap } from './trips/trips-repository';

export {
  categoryForKind,
  tripItemFromEntityDetail,
  tripItemFromPlaceCard,
  type TravelTrip,
  type TravelTripCategory,
  type TravelTripItem,
} from './trips/trip-model';

/**
 * Trips over React Query, from one source: the Relay workspace when Relay is on and Geo is signed in,
 * localStorage when Relay is off; with Relay on and nobody signed in, none until they sign in.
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
      const { id, name } = change.trip;
      unwrap(await repository.create({ id, name, initialItem }));
      return;
    }
    case 'rename':
      unwrap(await repository.rename(change.tripId, change.name));
      return;
    case 'delete':
      unwrap(await repository.delete(change.tripId));
      return;
    case 'addItem':
      unwrap(await repository.addItem(change.tripId, change.item));
      return;
    case 'removeItem':
      unwrap(await repository.removeItem(change.tripId, change.itemId));
  }
}

const localRepository = new LocalTripsRepository();
const remoteRepository = new RemoteTripsRepository();

const EMPTY: readonly TravelTrip[] = [];
const MUTATION_KEY = [...TRIPS_QUERY_ROOT, 'change'] as const;
const relaySessionKey = (geoWallet: string | null) => [...TRIPS_QUERY_ROOT, 'relay-session', geoWallet] as const;
/** One sign-in per status read: a later status saying signed out gets a new one, never a cached success. */
const signInKey = (geoWallet: string, statusAt: number) =>
  [...TRIPS_QUERY_ROOT, 'sign-in', geoWallet, statusAt] as const;
const renewKey = (geoWallet: string) => [...TRIPS_QUERY_ROOT, 'renew', geoWallet] as const;
/** How long a change made while the source settles waits for it. */
const SOURCE_WAIT_MS = 15_000;
/** Local trips belong to this browser, whoever is signed in to Geo. */
const LOCAL_LIST_KEY: QueryKey = [...TRIPS_QUERY_ROOT, 'list', 'local'];
const workspaceListKey = (geoWallet: string): QueryKey => [...TRIPS_QUERY_ROOT, 'list', 'relay', geoWallet];

type RelayContext = {
  readonly geoWallet: string;
  readonly chains: readonly number[];
  /** Privy's wallets as of the latest render. */
  readonly wallets: () => WalletsValue['wallets'];
  readonly queryClient: QueryClient;
};

/** Where trips come from now; `error` and `pending` hold no trips. */
type TripsSource =
  | { readonly kind: 'local' }
  | { readonly kind: 'workspace'; readonly ctx: RelayContext }
  | { readonly kind: 'signed_out' }
  | { readonly kind: 'pending' }
  | { readonly kind: 'error'; readonly retry: () => void };

/** Signs in to Relay with the embedded wallet (no prompt). Renewals share one sign-in through the query cache. */
async function signInToWorkspace(ctx: RelayContext): Promise<true> {
  const wallet = findEmbeddedWallet(ctx.wallets());
  if (!wallet) throw new TripsError('sign_in_required');
  await signInToRelay(providerSigner(wallet.address, await wallet.getEthereumProvider()), ctx.chains);
  ctx.queryClient.setQueryData<RelaySessionStatus>(relaySessionKey(ctx.geoWallet), status =>
    status ? { ...status, signedIn: true } : status
  );
  return true;
}

/** Runs `work` against the workspace, signing in again quietly once if Relay ended the session. */
async function withRelaySession<T>(ctx: RelayContext, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof TripsError && error.code === 'sign_in_required')) throw error;
    try {
      await ctx.queryClient.fetchQuery({
        queryKey: renewKey(ctx.geoWallet),
        queryFn: () => signInToWorkspace(ctx),
        staleTime: 0,
      });
    } catch {
      ctx.queryClient.setQueryData<RelaySessionStatus>(relaySessionKey(ctx.geoWallet), status =>
        status ? { ...status, signedIn: false } : status
      );
      throw error;
    }
    return work();
  }
}

function useTripsSource(): { source: TripsSource; geoWallet: string | null; key: QueryKey | null } {
  const { ready, authenticated, user } = usePrivy();
  const { ready: walletsReady, wallets } = useWallets();
  const queryClient = useQueryClient();
  const geoWallet = ready && authenticated ? embeddedWalletAddress(user) : null;
  // The routes read the Geo wallet from the server's wallet session: ask once it holds this one, or
  // syncing gave up (an earlier session may still hold it; if not, the sign-in fails with a retry).
  const walletSession = useWalletSessionSync(geoWallet);
  const serverReady = ready && (!geoWallet || walletSession.settled);
  const relay = useQuery({
    queryKey: relaySessionKey(geoWallet),
    queryFn: () => fetchRelaySession(),
    enabled: serverReady,
    staleTime: 5 * 60_000,
    retry: 1,
  });
  const walletsRef = React.useRef(wallets);
  walletsRef.current = wallets;
  const status = relay.data;
  const ctx = React.useMemo<RelayContext | null>(
    () =>
      geoWallet && status?.enabled
        ? { geoWallet, chains: status.chains, wallets: () => walletsRef.current, queryClient }
        : null,
    [geoWallet, status?.enabled, status?.chains, queryClient]
  );
  // Signs in on mount once Privy's wallets are ready, so the workspace trips show on any device.
  const signIn = useQuery({
    queryKey: signInKey(geoWallet ?? '', relay.dataUpdatedAt),
    queryFn: () => signInToWorkspace(ctx!),
    enabled: serverReady && Boolean(ctx) && status?.signedIn === false && walletsReady,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });

  let source: TripsSource;
  if (!serverReady || relay.isPending) source = { kind: 'pending' };
  else if (!status) source = { kind: 'error', retry: () => void relay.refetch() };
  else if (!status.enabled) source = { kind: 'local' };
  else if (!ctx) source = { kind: 'signed_out' };
  else if (status.signedIn) source = { kind: 'workspace', ctx };
  else if (signIn.isError) source = { kind: 'error', retry: () => void signIn.refetch() };
  else source = { kind: 'pending' };
  const key =
    source.kind === 'local'
      ? LOCAL_LIST_KEY
      : source.kind === 'workspace'
        ? workspaceListKey(source.ctx.geoWallet)
        : null;
  return { source, geoWallet, key };
}

/** The trips list: loading while the source settles, an error with `refetch` to retry, `needsSignIn` with Relay on and nobody signed in. */
export function useTravelTripsQuery() {
  const { source, key } = useTripsSource();
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: key ?? [...TRIPS_QUERY_ROOT, 'list', 'none'],
    queryFn: async () =>
      source.kind === 'workspace'
        ? withRelaySession(source.ctx, async () => unwrap(await remoteRepository.list()))
        : unwrap(await localRepository.list()),
    enabled: key !== null,
    staleTime: source.kind === 'local' ? Infinity : 30_000,
    retry: (count, error) => !(error instanceof TripsError && error.code !== 'unavailable') && count < 2,
  });

  // Another tab changed the local trips.
  React.useEffect(() => {
    if (typeof window === 'undefined' || source.kind !== 'local') return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === LOCAL_TRIPS_STORAGE_KEY) void queryClient.invalidateQueries({ queryKey: LOCAL_LIST_KEY });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [queryClient, source.kind]);

  const sourceError = source.kind === 'error' ? source : null;
  return {
    data: key ? list.data : undefined,
    isPending: source.kind === 'pending' || (key !== null && list.isPending),
    isError: sourceError !== null || (key !== null && list.isError),
    needsSignIn: source.kind === 'signed_out',
    refetch: () => (sourceError ? sourceError.retry() : void list.refetch()),
  };
}

export function useTravelTrips(): readonly TravelTrip[] {
  return useTravelTripsQuery().data ?? EMPTY;
}

/** A change as queued: where it goes, the list it shows on, and the Geo account that made it. */
type QueuedChange = {
  readonly change: TripChange;
  /** `pending`: made while the source settled; it is saved wherever the source settles. */
  readonly to: 'local' | 'workspace' | 'pending';
  readonly key: QueryKey;
  readonly wallet: string | null;
};

/** Trip changes, each optimistic and run one at a time. `error` is the last refusal, for the caller to show. */
export function useTripActions() {
  const { source, key, geoWallet } = useTripsSource();
  const queryClient = useQueryClient();
  const live = React.useRef({ source, key, geoWallet });
  live.current = { source, key, geoWallet };
  // Changes waiting for the source to settle (the mount sign-in, wallets, the wallet session).
  const settling = React.useRef(new Set<() => void>());
  React.useEffect(() => {
    if (source.kind === 'pending') return;
    for (const wake of [...settling.current]) wake();
  }, [source.kind]);
  const settledSource = React.useCallback(async (): Promise<TripsSource> => {
    if (live.current.source.kind !== 'pending') return live.current.source;
    await new Promise<void>(resolve => {
      const wake = () => {
        clearTimeout(timer);
        settling.current.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, SOURCE_WAIT_MS);
      settling.current.add(wake);
    });
    return live.current.source;
  }, []);

  // Kept apart from the mutation's own error, which follows only the latest call: an earlier queued
  // change can fail after a later one started.
  const [error, setError] = React.useState<TripsError | null>(null);

  const mutation = useMutation({
    mutationKey: MUTATION_KEY,
    scope: { id: MUTATION_KEY.join(':') },
    onMutate: async (queued: QueuedChange) => {
      await queryClient.cancelQueries({ queryKey: queued.key });
      const previous = queryClient.getQueryData<readonly TravelTrip[]>(queued.key);
      if (previous) queryClient.setQueryData(queued.key, applyTripChange(previous, queued.change));
      return { previous };
    },
    mutationFn: async (queued: QueuedChange) => {
      let to = queued.to;
      if (to === 'pending') {
        const settled = await settledSource();
        if (settled.kind === 'signed_out') throw new TripsError('sign_in_required');
        if (settled.kind !== 'local' && settled.kind !== 'workspace') throw new TripsError('unavailable');
        to = settled.kind;
      }
      if (to === 'local') return applyToRepository(localRepository, queued.change);
      const now = live.current.source;
      if (now.kind !== 'workspace' || now.ctx.geoWallet !== queued.wallet) throw new TripsError('account_changed');
      return withRelaySession(now.ctx, () => applyToRepository(remoteRepository, queued.change));
    },
    // With other changes queued, the cache is left alone; the refetch once they settle corrects it. A
    // save whose outcome is unknown may have landed: the refetch shows which, not a rollback.
    onError: (failure, queued, context) => {
      const error = failure instanceof TripsError ? failure : new TripsError('unavailable');
      setError(error);
      if (error.code === 'outcome_unknown') return;
      if (context?.previous && queryClient.isMutating({ mutationKey: MUTATION_KEY }) <= 1) {
        queryClient.setQueryData(queued.key, context.previous);
      }
    },
    // Refetch once the last queued change settles, so a refetch never drops a pending change.
    onSettled: () =>
      queryClient.isMutating({ mutationKey: MUTATION_KEY }) <= 1
        ? queryClient.invalidateQueries({ queryKey: [...TRIPS_QUERY_ROOT, 'list'] })
        : undefined,
  });

  const { mutate: run } = mutation;
  // A new change clears the last error. Signed out, or with the source failed, it is refused at once.
  const mutate = React.useCallback(
    (change: TripChange): boolean => {
      const { source: now, key: shown, geoWallet: wallet } = live.current;
      if (now.kind === 'signed_out' || now.kind === 'error') {
        setError(new TripsError(now.kind === 'signed_out' ? 'sign_in_required' : 'unavailable'));
        return false;
      }
      setError(null);
      if (now.kind === 'pending') {
        run({ change, to: 'pending', key: wallet ? workspaceListKey(wallet) : LOCAL_LIST_KEY, wallet });
      } else {
        run({ change, to: now.kind, key: shown!, wallet });
      }
      return true;
    },
    [run]
  );
  const dismissError = React.useCallback(() => setError(null), []);

  return React.useMemo(
    () => ({
      /** Creates the trip and answers it at once; the save carries on behind it. Null when it cannot be saved. */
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
        if (!mutate({ type: 'create', trip })) return null;
        trackTravelTripCreated(Boolean(input.initialItem));
        if (input.initialItem) trackTravelPlaceAddedToTrip(input.initialItem.kind);
        return trip;
      },
      renameTrip: (tripId: string, name: string) => void mutate({ type: 'rename', tripId, name }),
      deleteTrip: (tripId: string) => void mutate({ type: 'delete', tripId }),
      addItem: (tripId: string, item: TravelTripItem) => void mutate({ type: 'addItem', tripId, item }),
      removeItem: (tripId: string, itemId: string) => void mutate({ type: 'removeItem', tripId, itemId }),
      /** Adds the place, or removes it when the trip holds it already. */
      toggleItem(trip: TravelTrip, item: TravelTripItem) {
        if (trip.items.some(existing => existing.id === item.id))
          mutate({ type: 'removeItem', tripId: trip.id, itemId: item.id });
        else if (mutate({ type: 'addItem', tripId: trip.id, item })) trackTravelPlaceAddedToTrip(item.kind);
      },
      error,
      dismissError,
      pending: mutation.isPending,
    }),
    [mutate, dismissError, error, mutation.isPending]
  );
}

/** Forgets the local trips and the cached trips state: tests only. */
export function resetTravelTripsForTests(queryClient?: QueryClient): void {
  localRepository.clear();
  queryClient?.clear();
}
