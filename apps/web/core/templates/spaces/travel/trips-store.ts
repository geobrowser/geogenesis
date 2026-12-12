'use client';

import {
  type QueryClient,
  type QueryKey,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import * as React from 'react';

import { subscribeWalletSessionSync, walletSessionSyncState } from '~/core/auth/wallet-session-client';
import { readPrivy, readWallets, subscribeAuth, usePrivy } from '~/core/wallet/auth-hooks';
import type { PrivyValue } from '~/core/wallet/auth-store';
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
const LIST_ROOT = [...TRIPS_QUERY_ROOT, 'list'] as const;
const relaySessionKey = (geoWallet: string | null) => [...TRIPS_QUERY_ROOT, 'relay-session', geoWallet] as const;
/** One sign-in per status read: a later status saying signed out gets a new one, never a cached success. */
const signInKey = (geoWallet: string, statusAt: number) =>
  [...TRIPS_QUERY_ROOT, 'sign-in', geoWallet, statusAt] as const;
/** Local trips belong to this browser, whoever is signed in to Geo. */
const LOCAL_LIST_KEY: QueryKey = [...LIST_ROOT, 'local'];
const workspaceListKey = (geoWallet: string): QueryKey => [...LIST_ROOT, 'relay', geoWallet];
/** How long the source waits for Privy, its wallets or the server's wallet session before failing with a retry. */
const READY_WAIT_MS = 15_000;
/** When to read the list again after a save whose outcome is unknown: Relay may still be applying it. */
const UNKNOWN_OUTCOME_REFETCH_MS = [3_000, 10_000];

type RelayContext = { readonly geoWallet: string; readonly chains: readonly number[] };

/** Where trips come from; `pending` and `error` hold none. `error` names the step a retry runs again. */
type TripsSource =
  | { readonly kind: 'local' }
  | { readonly kind: 'workspace'; readonly ctx: RelayContext }
  | { readonly kind: 'signed_out' }
  | { readonly kind: 'pending' }
  | { readonly kind: 'error'; readonly step: 'status' | 'sign_in' };

/** `select()` once non-null, re-checked on each `subscribe` signal; `unavailable` after `READY_WAIT_MS`. */
function until<T>(subscribe: (listener: () => void) => () => void, select: () => T | null): Promise<T> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const value = select();
      if (value === null) return;
      done();
      resolve(value);
    };
    const timer = setTimeout(() => {
      done();
      reject(new TripsError('unavailable'));
    }, READY_WAIT_MS);
    const unsubscribe = subscribe(check);
    function done() {
      clearTimeout(timer);
      unsubscribe();
    }
    check();
  });
}

const geoWalletOf = (privy: PrivyValue) =>
  privy.ready && privy.authenticated ? embeddedWalletAddress(privy.user) : null;

/** Whether the server's wallet session holds `geoWallet`, or syncing gave up (an older cookie may still hold it). */
function walletSessionSettled(geoWallet: string): boolean {
  const state = walletSessionSyncState();
  return state.wallet === geoWallet.toLowerCase() || state.gaveUp;
}

/**
 * Relay's status for `geoWallet`. Relay off needs nothing more; with Relay on, the routes read the Geo
 * wallet from the server's wallet session, so the status is read again once that session holds it.
 */
const statusQuery = (geoWallet: string | null) =>
  queryOptions({
    queryKey: relaySessionKey(geoWallet),
    queryFn: async () => {
      const settledBefore = geoWallet !== null && walletSessionSettled(geoWallet);
      const status = await fetchRelaySession();
      if (!status.enabled || geoWallet === null || settledBefore) return status;
      await until(subscribeWalletSessionSync, () => (walletSessionSettled(geoWallet) ? true : null));
      return fetchRelaySession();
    },
    staleTime: 5 * 60_000,
    retry: 1,
  });

/** Signs in to Relay with the embedded wallet (no prompt), once Privy's wallets are ready. */
const signInQuery = (queryClient: QueryClient, ctx: RelayContext, statusAt: number) =>
  queryOptions({
    queryKey: signInKey(ctx.geoWallet, statusAt),
    queryFn: () => signInToWorkspace(queryClient, ctx),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });

async function signInToWorkspace(queryClient: QueryClient, ctx: RelayContext): Promise<true> {
  const { wallets } = await until(subscribeAuth, () => {
    const value = readWallets();
    return value.ready ? value : null;
  });
  const wallet = findEmbeddedWallet(wallets);
  if (!wallet) throw new TripsError('sign_in_required');
  await signInToRelay(providerSigner(wallet.address, await wallet.getEthereumProvider()), ctx.chains);
  queryClient.setQueryData<RelaySessionStatus>(relaySessionKey(ctx.geoWallet), status =>
    status ? { ...status, signedIn: true } : status
  );
  return true;
}

type QueryView<T> = { readonly status: 'pending' | 'error' | 'success'; readonly data?: T } | undefined;

/** The source from the two queries' states: the hook renders it and `resolveTripsSource` returns it. */
function sourceOf(
  privyReady: boolean,
  geoWallet: string | null,
  status: QueryView<RelaySessionStatus>,
  signIn: QueryView<true>
): TripsSource {
  if (!privyReady || !status || (status.status === 'pending' && !status.data)) return { kind: 'pending' };
  const value = status.data;
  if (!value) return { kind: 'error', step: 'status' };
  if (!value.enabled) return { kind: 'local' };
  if (!geoWallet) return { kind: 'signed_out' };
  const ctx = { geoWallet, chains: value.chains };
  if (value.signedIn) return { kind: 'workspace', ctx };
  return signIn?.status === 'error' ? { kind: 'error', step: 'sign_in' } : { kind: 'pending' };
}

/**
 * The source once it settles, from the query cache, so a change resolves it after its component is
 * gone: waits for Privy, reads the status, signs in when signed out. Never `pending`.
 */
async function resolveTripsSource(queryClient: QueryClient): Promise<TripsSource> {
  let geoWallet: string | null = null;
  try {
    const privy = await until(subscribeAuth, () => {
      const value = readPrivy();
      return value.ready ? value : null;
    });
    geoWallet = geoWalletOf(privy);
    const status = await queryClient.fetchQuery(statusQuery(geoWallet));
    if (status.enabled && geoWallet && !status.signedIn) {
      const statusAt = queryClient.getQueryState(relaySessionKey(geoWallet))?.dataUpdatedAt ?? 0;
      await queryClient
        .fetchQuery(signInQuery(queryClient, { geoWallet, chains: status.chains }, statusAt))
        .catch(() => undefined);
    }
  } catch {
    return { kind: 'error', step: 'status' };
  }
  const status = queryClient.getQueryState<RelaySessionStatus>(relaySessionKey(geoWallet));
  const statusAt = status?.dataUpdatedAt ?? 0;
  const source = sourceOf(
    true,
    geoWallet,
    status,
    geoWallet ? queryClient.getQueryState<true>(signInKey(geoWallet, statusAt)) : undefined
  );
  return source.kind === 'pending' ? { kind: 'error', step: 'sign_in' } : source;
}

/** Runs `work` against the workspace, signing in again quietly once if Relay ended the session. */
async function withRelaySession<T>(queryClient: QueryClient, ctx: RelayContext, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof TripsError && error.code === 'sign_in_required')) throw error;
    try {
      const statusAt = queryClient.getQueryState(relaySessionKey(ctx.geoWallet))?.dataUpdatedAt ?? 0;
      await queryClient.fetchQuery({ ...signInQuery(queryClient, ctx, statusAt), staleTime: 0 });
    } catch {
      queryClient.setQueryData<RelaySessionStatus>(relaySessionKey(ctx.geoWallet), status =>
        status ? { ...status, signedIn: false } : status
      );
      throw error;
    }
    return work();
  }
}

const listKeyOf = (source: TripsSource): QueryKey | null =>
  source.kind === 'local'
    ? LOCAL_LIST_KEY
    : source.kind === 'workspace'
      ? workspaceListKey(source.ctx.geoWallet)
      : null;

/** The source as the queries hold it now, and a retry for the failed step. */
function useTripsSource() {
  const privy = usePrivy();
  const queryClient = useQueryClient();
  const geoWallet = geoWalletOf(privy);
  const status = useQuery({ ...statusQuery(geoWallet), enabled: privy.ready });
  const statusData = status.data;
  const ctx = React.useMemo(
    () => (geoWallet && statusData?.enabled ? { geoWallet, chains: statusData.chains } : null),
    [geoWallet, statusData?.enabled, statusData?.chains]
  );
  // Signs in on mount, so the workspace trips show on any device.
  const signIn = useQuery({
    ...signInQuery(queryClient, ctx ?? { geoWallet: '', chains: [] }, status.dataUpdatedAt),
    enabled: ctx !== null && statusData?.signedIn === false,
  });
  const source = sourceOf(privy.ready, geoWallet, status, signIn);
  const retry = () => void (source.kind === 'error' && source.step === 'sign_in' ? signIn.refetch() : status.refetch());
  return { source, geoWallet, key: listKeyOf(source), retry };
}

/** The trips list: loading while the source settles, an error with `refetch` to retry, `needsSignIn` with Relay on and nobody signed in. */
export function useTravelTripsQuery() {
  const { source, key, retry } = useTripsSource();
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: key ?? [...LIST_ROOT, 'none'],
    queryFn: async () =>
      source.kind === 'workspace'
        ? withRelaySession(queryClient, source.ctx, async () => unwrap(await remoteRepository.list()))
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

  return {
    data: key ? list.data : undefined,
    isPending: source.kind === 'pending' || (key !== null && list.isPending),
    isError: source.kind === 'error' || (key !== null && list.isError),
    needsSignIn: source.kind === 'signed_out',
    refetch: () => (source.kind === 'error' ? retry() : void list.refetch()),
  };
}

export function useTravelTrips(): readonly TravelTrip[] {
  return useTravelTripsQuery().data ?? EMPTY;
}

/** A change as queued: the list it shows on, and the Geo account that made it (null: none yet). */
type QueuedChange = { readonly change: TripChange; readonly key: QueryKey; readonly wallet: string | null };

/** Trip changes, each optimistic and run one at a time. `error` is the last refusal, for the caller to show. */
export function useTripActions() {
  const { source, key, geoWallet } = useTripsSource();
  const queryClient = useQueryClient();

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
    // The source is resolved here, from the query cache, so a change outlives the component that made it.
    mutationFn: async (queued: QueuedChange) => {
      const now = await resolveTripsSource(queryClient);
      if (now.kind === 'local') return applyToRepository(localRepository, queued.change);
      if (now.kind === 'signed_out') throw new TripsError('sign_in_required');
      if (now.kind !== 'workspace') throw new TripsError('unavailable');
      // A change made before Privy knew the wallet takes the resolved one; another account refuses it.
      if (queued.wallet !== null && queued.wallet !== now.ctx.geoWallet) throw new TripsError('account_changed');
      return withRelaySession(queryClient, now.ctx, () => applyToRepository(remoteRepository, queued.change));
    },
    // With other changes queued, the cache is left alone; the refetch once they settle corrects it. A
    // save whose outcome is unknown may have landed: later reads show which, not a rollback.
    onError: (failure, queued, context) => {
      const error = failure instanceof TripsError ? failure : new TripsError('unavailable');
      setError(error);
      if (error.code === 'outcome_unknown') {
        for (const ms of UNKNOWN_OUTCOME_REFETCH_MS)
          setTimeout(() => void queryClient.invalidateQueries({ queryKey: LIST_ROOT }), ms);
        return;
      }
      if (context?.previous && queryClient.isMutating({ mutationKey: MUTATION_KEY }) <= 1) {
        queryClient.setQueryData(queued.key, context.previous);
      }
    },
    // Refetch once the last queued change settles, so a refetch never drops a pending change.
    onSettled: () =>
      queryClient.isMutating({ mutationKey: MUTATION_KEY }) <= 1
        ? queryClient.invalidateQueries({ queryKey: LIST_ROOT })
        : undefined,
  });

  const { mutate: run } = mutation;
  // A new change clears the last error. Signed out, or with the source failed, it is refused at once;
  // while the source settles it shows on the list it most likely lands in.
  const mutate = React.useCallback(
    (change: TripChange): boolean => {
      if (source.kind === 'signed_out' || source.kind === 'error') {
        setError(new TripsError(source.kind === 'signed_out' ? 'sign_in_required' : 'unavailable'));
        return false;
      }
      setError(null);
      run({ change, key: key ?? (geoWallet ? workspaceListKey(geoWallet) : LOCAL_LIST_KEY), wallet: geoWallet });
      return true;
    },
    [run, source.kind, key, geoWallet]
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
