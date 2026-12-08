'use client';

import { type QueryClient, type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { usePrivy, useWallets } from '~/core/wallet/auth-hooks';
import type { WalletsValue } from '~/core/wallet/auth-store';
import { embeddedWalletAddress, findEmbeddedWallet } from '~/core/wallet/embedded-wallet';

import { type ImportReport, importLocalTrips, importableTrips, remoteIdFor } from './trips/import-local-trips';
import { LOCAL_TRIPS_STORAGE_KEY, LocalTripsRepository } from './trips/local-trips-repository';
import { type RelaySessionStatus, fetchRelaySession, providerSigner, signInToRelay } from './trips/relay-sign-in';
import { RemoteTripsRepository } from './trips/remote-trips-repository';
import { type TravelTrip, type TravelTripItem, newTripId } from './trips/trip-model';
import { type ItemChange, TripsError, type TripsRepository, unwrap } from './trips/trips-repository';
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
 * Trips over React Query, from the Relay workspace when configured and signed in, else localStorage.
 * With Relay on, a save signs in and imports local trips first; un-imported ones stay listed.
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

async function applyToRepository(
  repository: TripsRepository,
  change: TripChange,
  baseRev?: number
): Promise<ItemChange | null> {
  switch (change.type) {
    case 'create': {
      const initialItem = change.trip.items[0];
      const { id, name, owner } = change.trip;
      unwrap(await repository.create({ id, name, initialItem, owner }));
      return null;
    }
    case 'rename':
      unwrap(await repository.rename(change.tripId, change.name));
      return null;
    case 'delete':
      unwrap(await repository.delete(change.tripId));
      return null;
    case 'addItem':
      return unwrap(await repository.addItem(change.tripId, change.item, baseRev));
    case 'removeItem':
      return unwrap(await repository.removeItem(change.tripId, change.itemId, baseRev));
  }
}

const localRepository = new LocalTripsRepository();
const remoteRepository = new RemoteTripsRepository();

const EMPTY: readonly TravelTrip[] = [];
const MUTATION_KEY = [...TRIPS_QUERY_ROOT, 'change'] as const;
const relaySessionKey = (geoWallet: string | null) => [...TRIPS_QUERY_ROOT, 'relay-session', geoWallet] as const;
const listKey = (kind: 'local' | 'relay', geoWallet: string | null): QueryKey =>
  [...TRIPS_QUERY_ROOT, 'list', kind, kind === 'relay' ? geoWallet : null] as const;

/** After a failed Relay sign-in, saves stay local this long before trying again. */
const SIGN_IN_RETRY_MS = 60_000;
let signInFailedAt = 0;
/** One sign-in and one import at a time, shared by every caller on the page. */
let pendingSignIn: Promise<boolean> | null = null;
let pendingImport: Promise<ImportReport> | null = null;

type RelayContext = {
  readonly geoWallet: string;
  readonly relay: RelaySessionStatus;
  readonly wallets: WalletsValue['wallets'];
  readonly queryClient: QueryClient;
};

function signedIn(ctx: RelayContext): boolean {
  return ctx.queryClient.getQueryData<RelaySessionStatus>(relaySessionKey(ctx.geoWallet))?.signedIn === true;
}

/** Signs in to Relay unless the session is known to be live; `renew` after Relay said it ended. */
function signIn(ctx: RelayContext, renew = false): Promise<boolean> {
  if (!renew && signedIn(ctx)) return Promise.resolve(true);
  pendingSignIn ??= (async () => {
    const wallet = findEmbeddedWallet(ctx.wallets);
    if (!wallet || Date.now() - signInFailedAt < SIGN_IN_RETRY_MS) return false;
    try {
      await signInToRelay(providerSigner(wallet.address, await wallet.getEthereumProvider()), ctx.relay.chains);
    } catch (error) {
      signInFailedAt = Date.now();
      console.warn('[trips] Relay sign-in failed; keeping trips on this device', error);
      return false;
    }
    ctx.queryClient.setQueryData(relaySessionKey(ctx.geoWallet), { ...ctx.relay, signedIn: true });
    return true;
  })().finally(() => {
    pendingSignIn = null;
  });
  return pendingSignIn;
}

function markSignedOut(ctx: RelayContext): void {
  ctx.queryClient.setQueryData(relaySessionKey(ctx.geoWallet), { ...ctx.relay, signedIn: false });
}

/** Moves this account's local trips into the workspace; those that did not go in stay local for the next try. */
function importLeftovers(owner: string): Promise<ImportReport> {
  pendingImport ??= importLocalTrips(localRepository, remoteRepository, { owner })
    .then(report => {
      if (report.error)
        console.warn('[trips] Import of local trips stopped; they stay on this device', report.error.code);
      return report;
    })
    .finally(() => {
      pendingImport = null;
    });
  return pendingImport;
}

/** This account's local trips: other accounts' trips on a shared browser are never listed or moved. */
async function localTripsOf(owner: string): Promise<TravelTrip[]> {
  return importableTrips(unwrap(await localRepository.list()), owner);
}

/**
 * Where a change to `tripId` goes. The workspace copy is the truth when it exists (a local copy is
 * then dropped); a local trip with no workspace copy yet is changed where it lives.
 */
async function routeChange(ctx: RelayContext, tripId: string): Promise<{ local: true } | { local: false; id: string }> {
  const id = await remoteIdFor(tripId);
  const held = (await localTripsOf(ctx.geoWallet)).some(trip => trip.id === tripId);
  if (!held) return { local: false, id };
  const remote = await withRelaySession(ctx, async () => unwrap(await remoteRepository.list()));
  if (!remote.some(trip => trip.id === id)) return { local: true };
  unwrap(await localRepository.delete(tripId));
  return { local: false, id };
}

/** `remote` plus this account's local trips that have no workspace copy. */
async function withLeftovers(remote: readonly TravelTrip[], owner: string): Promise<readonly TravelTrip[]> {
  const remoteIds = new Set(remote.map(trip => trip.id));
  const leftovers: TravelTrip[] = [];
  for (const trip of await localTripsOf(owner)) {
    if (!remoteIds.has(await remoteIdFor(trip.id))) leftovers.push(trip);
  }
  return leftovers.length ? [...remote, ...leftovers] : remote;
}

/** Queued changes not yet settled, oldest first, as the screen shows them. */
function pendingChanges(queryClient: QueryClient): TripChange[] {
  return queryClient
    .getMutationCache()
    .findAll({ mutationKey: MUTATION_KEY, status: 'pending' })
    .map(mutation => mutation.state.variables as TripChange | undefined)
    .filter((change): change is TripChange => change !== undefined);
}

/** Runs `work` against the workspace, signing in again quietly once if the Relay session ended. */
async function withRelaySession<T>(ctx: RelayContext, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof TripsError && error.code === 'sign_in_required')) throw error;
    if (!(await signIn(ctx, true))) {
      markSignedOut(ctx);
      throw error;
    }
    return work();
  }
}

/** The workspace trips, plus local trips an import has not yet moved. */
async function listRelayTrips(ctx: RelayContext): Promise<readonly TravelTrip[]> {
  let remote = await withRelaySession(ctx, async () => unwrap(await remoteRepository.list()));
  if ((await localTripsOf(ctx.geoWallet)).length === 0) return remote;
  const report = await importLeftovers(ctx.geoWallet);
  if (report.imported.size > 0) remote = unwrap(await remoteRepository.list());
  return withLeftovers(remote, ctx.geoWallet);
}

function useTripsSource() {
  const { ready, authenticated, user } = usePrivy();
  const { wallets } = useWallets();
  const queryClient = useQueryClient();
  const geoWallet = ready && authenticated ? embeddedWalletAddress(user) : null;
  const relay = useQuery({
    queryKey: relaySessionKey(geoWallet),
    queryFn: () => fetchRelaySession(),
    enabled: Boolean(geoWallet),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const kind: 'local' | 'relay' = relay.data?.enabled && relay.data.signedIn ? 'relay' : 'local';
  const ctx: RelayContext | null =
    geoWallet && relay.data?.enabled ? { geoWallet, relay: relay.data, wallets, queryClient } : null;
  return {
    geoWallet,
    ctx,
    // Until the session is known, a signed-in person's list waits rather than flash local trips.
    settled: !geoWallet || relay.isFetched,
    kind,
    key: listKey(kind, geoWallet),
  };
}

/** The trips list with its loading and error state. */
export function useTravelTripsQuery() {
  const source = useTripsSource();
  const queryClient = useQueryClient();
  const ctxRef = React.useRef(source.ctx);
  ctxRef.current = source.ctx;
  const query = useQuery({
    queryKey: source.key,
    queryFn: async () => {
      const ctx = ctxRef.current;
      if (source.kind === 'relay' && ctx) return listRelayTrips(ctx);
      return unwrap(await localRepository.list());
    },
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

const REV_CHANGES: ReadonlySet<TripChange['type']> = new Set(['addItem', 'removeItem']);

/** Trip changes, each optimistic and run one at a time. `error` is the last refusal, for the caller to show. */
export function useTripActions() {
  const source = useTripsSource();
  const queryClient = useQueryClient();
  const ctxRef = React.useRef(source.ctx);
  ctxRef.current = source.ctx;

  /** The workspace when signed in (after importing local trips), else this browser. */
  const target = React.useCallback(async (): Promise<'local' | 'relay'> => {
    const ctx = ctxRef.current;
    if (!ctx) return 'local';
    if (!(await signIn(ctx))) return 'local';
    if ((await localTripsOf(ctx.geoWallet)).length > 0) await importLeftovers(ctx.geoWallet);
    return 'relay';
  }, []);

  const saveToWorkspace = React.useCallback(
    async (ctx: RelayContext, change: TripChange) => {
      const key = listKey('relay', ctx.geoWallet);
      let mapped: TripChange = change;
      if (change.type !== 'create') {
        const route = await routeChange(ctx, change.tripId);
        if (route.local) return applyToRepository(localRepository, change);
        mapped = { ...change, tripId: route.id };
      }
      const revOf = (trips: readonly TravelTrip[] | undefined) =>
        mapped.type === 'create' ? undefined : trips?.find(trip => trip.id === mapped.tripId)?.rev;
      const run = (rev: number | undefined) =>
        withRelaySession(ctx, () =>
          applyToRepository(remoteRepository, mapped, REV_CHANGES.has(mapped.type) ? rev : undefined)
        );
      let result: ItemChange | null;
      try {
        result = await run(revOf(queryClient.getQueryData<readonly TravelTrip[]>(key)));
      } catch (error) {
        if (!(error instanceof TripsError && error.code === 'conflict' && REV_CHANGES.has(mapped.type))) throw error;
        // Another change got there first: re-read, keep this and the queued changes on screen, retry once.
        const fresh = unwrap(await remoteRepository.list());
        const later = pendingChanges(queryClient).filter(pending => pending !== change);
        const shown = later.reduce(applyTripChange, applyTripChange(await withLeftovers(fresh, ctx.geoWallet), mapped));
        queryClient.setQueryData<readonly TravelTrip[]>(key, shown);
        result = await run(revOf(fresh));
      }
      if (result?.rev != null && mapped.type !== 'create') {
        const rev = result.rev;
        queryClient.setQueryData<readonly TravelTrip[]>(key, trips =>
          trips?.map(trip => (trip.id === mapped.tripId ? { ...trip, rev } : trip))
        );
      }
      return result;
    },
    [queryClient]
  );

  // Kept apart from the mutation's own error, which follows only the latest call: an earlier queued
  // change can fail after a later one started.
  const [error, setError] = React.useState<TripsError | null>(null);

  const mutation = useMutation({
    mutationKey: MUTATION_KEY,
    scope: { id: MUTATION_KEY.join(':') },
    mutationFn: async (change: TripChange) => {
      const ctx = ctxRef.current;
      if ((await target()) === 'relay' && ctx) return saveToWorkspace(ctx, change);
      return applyToRepository(localRepository, change);
    },
    onMutate: async change => {
      const key = source.key;
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<readonly TravelTrip[]>(key);
      queryClient.setQueryData<readonly TravelTrip[]>(key, applyTripChange(previous ?? EMPTY, change));
      return { key, previous };
    },
    // Undo only the failed change: with others queued, rebuild from fresh data plus theirs.
    onError: async (failure, change, context) => {
      setError(failure instanceof TripsError ? failure : new TripsError('unavailable'));
      if (!context) return;
      const others = pendingChanges(queryClient).filter(pending => pending !== change);
      if (others.length === 0) return void queryClient.setQueryData(context.key, context.previous);
      const ctx = ctxRef.current;
      const base = await (
        context.key[2] === 'relay' && ctx ? listRelayTrips(ctx) : localRepository.list().then(unwrap)
      ).catch(() => context.previous ?? EMPTY);
      queryClient.setQueryData<readonly TravelTrip[]>(context.key, others.reduce(applyTripChange, base));
    },
    // Refetch once the last queued change settles, so a refetch never drops a pending change.
    onSettled: () =>
      queryClient.isMutating({ mutationKey: MUTATION_KEY }) <= 1
        ? queryClient.invalidateQueries({ queryKey: [...TRIPS_QUERY_ROOT, 'list'] })
        : undefined,
  });

  const { mutate: run } = mutation;
  // A new change clears the last error; a queued change that fails later sets it again.
  const mutate = React.useCallback(
    (change: TripChange) => {
      setError(null);
      run(change);
    },
    [run]
  );
  const { geoWallet } = source;
  const dismissError = React.useCallback(() => setError(null), []);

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
          ...(geoWallet ? { owner: geoWallet.toLowerCase() } : {}),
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
        if (trip.items.some(existing => existing.id === item.id))
          mutate({ type: 'removeItem', tripId: trip.id, itemId: item.id });
        else {
          mutate({ type: 'addItem', tripId: trip.id, item });
          trackTravelPlaceAddedToTrip(item.kind);
        }
      },
      error,
      dismissError,
      pending: mutation.isPending,
    }),
    [mutate, dismissError, error, mutation.isPending, geoWallet]
  );
}

/** Forgets the local trips and the page's sign-in state: tests only. */
export function resetTravelTripsForTests(queryClient?: QueryClient): void {
  localRepository.clear();
  signInFailedAt = 0;
  pendingSignIn = null;
  pendingImport = null;
  queryClient?.clear();
}
