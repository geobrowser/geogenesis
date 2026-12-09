'use client';

import { type QueryClient, type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { usePrivy, useWallets } from '~/core/wallet/auth-hooks';
import type { WalletsValue } from '~/core/wallet/auth-store';
import { embeddedWalletAddress, findEmbeddedWallet } from '~/core/wallet/embedded-wallet';

import { trackTravelPlaceAddedToTrip, trackTravelTripCreated } from './travel-analytics';
import { importLocalTrips, importableTrips, remoteIdFor, resetImportSkipsForTests } from './trips/import-local-trips';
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
 * Trips over React Query: the Relay workspace when it is on and reachable, else localStorage. A
 * signed-in person is signed in to Relay on mount and their local trips are imported once.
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
      const { id, name, owner } = change.trip;
      unwrap(await repository.create({ id, name, initialItem, owner }));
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

type Source = 'local' | 'relay';

const EMPTY: readonly TravelTrip[] = [];
const MUTATION_KEY = [...TRIPS_QUERY_ROOT, 'change'] as const;
const relaySessionKey = (geoWallet: string | null) => [...TRIPS_QUERY_ROOT, 'relay-session', geoWallet] as const;
const workspaceKey = (geoWallet: string | null) => [...TRIPS_QUERY_ROOT, 'workspace', geoWallet] as const;
const listKey = (source: Source, geoWallet: string | null): QueryKey =>
  [...TRIPS_QUERY_ROOT, 'list', source, geoWallet] as const;

/** After a failed Relay sign-in, the workspace is not tried again for this long. */
const SIGN_IN_RETRY_MS = 60_000;
/** How long a workspace attempt waits for Privy's wallets before using this device. */
const WALLETS_WAIT_MS = 5_000;

type RelayContext = {
  readonly geoWallet: string;
  readonly relay: RelaySessionStatus;
  /** Privy's wallets as of the latest render. */
  readonly wallets: () => { readonly ready: boolean; readonly wallets: WalletsValue['wallets'] };
  readonly queryClient: QueryClient;
};

type Attempt = {
  readonly wallet: string;
  ready: Promise<boolean>;
  settled: boolean;
  failedAt: number | null;
  walletsLate: boolean;
};
/** The page's one attempt at the workspace, shared by the list and every change. */
let attempt: Attempt | null = null;
/** Attempts waiting for Privy's wallets to be ready. */
const walletWaiters = new Set<() => void>();

function signedIn(ctx: RelayContext): boolean {
  return ctx.queryClient.getQueryData<RelaySessionStatus>(relaySessionKey(ctx.geoWallet))?.signedIn === true;
}

/**
 * Signs in to Relay when needed (`renew` after Relay said the session ended), then imports this
 * account's local trips. True when the workspace can be used.
 */
function ensureWorkspace(ctx: RelayContext, renew = false): Promise<boolean> {
  const current = attempt?.wallet === ctx.geoWallet ? attempt : null;
  if (current && !current.settled) return current.ready;
  if (current?.failedAt != null && Date.now() - current.failedAt < SIGN_IN_RETRY_MS) return current.ready;
  // Gave up waiting for the wallets: wait again only once they are ready.
  if (current?.walletsLate && !ctx.wallets().ready) return current.ready;
  if (current && current.failedAt === null && !renew && signedIn(ctx)) return current.ready;

  const next: Attempt = {
    wallet: ctx.geoWallet,
    ready: Promise.resolve(false),
    settled: false,
    failedAt: null,
    walletsLate: false,
  };
  const run = async (): Promise<'ready' | 'failed' | 'wallets_late'> => {
    if (renew || !signedIn(ctx)) {
      const signed = await signIn(ctx);
      if (signed !== 'ok') return signed;
    }
    const report = await importLocalTrips(localRepository, remoteRepository, { owner: ctx.geoWallet });
    if (report.error)
      console.warn('[trips] Import of local trips stopped; they stay on this device', report.error.code);
    return 'ready';
  };
  next.ready = run()
    .catch(() => 'failed' as const)
    .then(outcome => {
      next.settled = true;
      // Wallets that were not ready yet are not a failure: the next mount or save tries at once.
      if (outcome === 'failed') next.failedAt = Date.now();
      next.walletsLate = outcome === 'wallets_late';
      const ready = outcome === 'ready';
      if (!ready) ctx.queryClient.setQueryData(relaySessionKey(ctx.geoWallet), { ...ctx.relay, signedIn: false });
      ctx.queryClient.setQueryData(workspaceKey(ctx.geoWallet), ready);
      return ready;
    });
  attempt = next;
  return next.ready;
}

async function signIn(ctx: RelayContext): Promise<'ok' | 'failed' | 'wallets_late'> {
  const wallets = await readyWallets(ctx);
  if (!wallets) return 'wallets_late';
  const wallet = findEmbeddedWallet(wallets);
  if (!wallet) return 'failed';
  try {
    await signInToRelay(providerSigner(wallet.address, await wallet.getEthereumProvider()), ctx.relay.chains);
  } catch (error) {
    console.warn('[trips] Relay sign-in failed; keeping trips on this device', error);
    return 'failed';
  }
  ctx.queryClient.setQueryData(relaySessionKey(ctx.geoWallet), { ...ctx.relay, signedIn: true });
  return 'ok';
}

/** Privy's wallets once ready, waiting up to WALLETS_WAIT_MS; null if they are still not ready. */
function readyWallets(ctx: RelayContext): Promise<WalletsValue['wallets'] | null> {
  if (ctx.wallets().ready) return Promise.resolve(ctx.wallets().wallets);
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      walletWaiters.delete(done);
      const latest = ctx.wallets();
      resolve(latest.ready ? latest.wallets : null);
    };
    const timer = setTimeout(done, WALLETS_WAIT_MS);
    walletWaiters.add(done);
  });
}

/** Runs `work` against the workspace, signing in again quietly once if the Relay session ended. */
async function withRelaySession<T>(ctx: RelayContext, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof TripsError && error.code === 'sign_in_required')) throw error;
    if (!(await ensureWorkspace(ctx, true))) throw error;
    return work();
  }
}

/** This browser's trips the person may see: their own (see importableTrips), or untagged when signed out. */
function localTripsOf(owner: string | null): TravelTrip[] {
  const all = localRepository.store.getSnapshot();
  return owner ? importableTrips(all, owner) : all.filter(trip => trip.owner === undefined);
}

/** The workspace trips, plus this account's local trips with no workspace copy, marked `device`. */
async function listRelayTrips(ctx: RelayContext): Promise<readonly TravelTrip[]> {
  const remote = await withRelaySession(ctx, async () => unwrap(await remoteRepository.list()));
  const remoteIds = new Set(remote.map(trip => trip.id));
  const leftovers: TravelTrip[] = [];
  for (const trip of localTripsOf(ctx.geoWallet)) {
    if (!remoteIds.has(await remoteIdFor(trip.id))) leftovers.push({ ...trip, source: 'device' });
  }
  return leftovers.length ? [...remote, ...leftovers] : remote;
}

function useTripsSource() {
  const { ready, authenticated, user } = usePrivy();
  const { ready: walletsReady, wallets } = useWallets();
  const queryClient = useQueryClient();
  const geoWallet = ready && authenticated ? embeddedWalletAddress(user) : null;
  const relay = useQuery({
    queryKey: relaySessionKey(geoWallet),
    queryFn: () => fetchRelaySession(),
    enabled: Boolean(geoWallet),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const walletsRef = React.useRef({ ready: walletsReady, wallets });
  walletsRef.current = { ready: walletsReady, wallets };
  const ctx: RelayContext | null =
    geoWallet && relay.data?.enabled
      ? { geoWallet, relay: relay.data, wallets: () => walletsRef.current, queryClient }
      : null;
  const ctxRef = React.useRef(ctx);
  ctxRef.current = ctx;
  // Signs in on mount (no prompt with the embedded wallet), so the workspace trips show on any device.
  // A failure is tried again on the next mount or save, under the throttle.
  const workspace = useQuery({
    queryKey: workspaceKey(geoWallet),
    queryFn: () => (ctxRef.current ? ensureWorkspace(ctxRef.current) : false),
    enabled: Boolean(ctx),
    staleTime: query => (query.state.data === true ? Infinity : 0),
    refetchOnWindowFocus: false,
    retry: false,
  });
  const { refetch } = workspace;
  const usedDevice = workspace.data === false;
  React.useEffect(() => {
    if (!walletsReady) return;
    for (const waiter of [...walletWaiters]) waiter();
    // Wallets that came after the attempt gave up: try again now (a real failure stays throttled).
    if (usedDevice) void refetch();
  }, [walletsReady, usedDevice, refetch]);
  const source: Source = ctx && workspace.data === true ? 'relay' : 'local';
  return {
    geoWallet,
    ctxRef,
    source,
    // A signed-in person's list waits for the workspace attempt rather than flash this device's trips.
    settled: !geoWallet || (relay.isFetched && (!relay.data?.enabled || workspace.isFetched)),
    key: listKey(source, geoWallet),
  };
}

/** The trips list with its loading and error state. */
export function useTravelTripsQuery() {
  const { ctxRef, source, settled, key, geoWallet } = useTripsSource();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: key,
    queryFn: async () =>
      source === 'relay' && ctxRef.current ? listRelayTrips(ctxRef.current) : localTripsOf(geoWallet),
    enabled: settled,
    staleTime: source === 'local' ? Infinity : 30_000,
    retry: (count, error) => !(error instanceof TripsError && error.code !== 'unavailable') && count < 2,
  });

  // Another tab changed the local trips.
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === LOCAL_TRIPS_STORAGE_KEY) void queryClient.invalidateQueries({ queryKey: key });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [queryClient, key]);

  return query;
}

export function useTravelTrips(): readonly TravelTrip[] {
  return useTravelTripsQuery().data ?? EMPTY;
}

/** A change as queued: who made it, and whether the trip it touches lives on this device. */
type QueuedChange = { readonly change: TripChange; readonly wallet: string | null; readonly device: boolean };

async function saveToWorkspace(ctx: RelayContext, { change, device }: QueuedChange): Promise<void> {
  let mapped = change;
  if (change.type !== 'create') {
    const { tripId } = change;
    const held = localRepository.store.getSnapshot().some(trip => trip.id === tripId);
    if (device && held) return applyToRepository(localRepository, change);
    // A stale local id names its imported copy.
    mapped = { ...change, tripId: await remoteIdFor(tripId) };
  }
  // A save that loses a race with another device is re-read and redone once on the server.
  return withRelaySession(ctx, () => applyToRepository(remoteRepository, mapped));
}

/** Trip changes, each optimistic and run one at a time. `error` is the last refusal, for the caller to show. */
export function useTripActions() {
  const { ctxRef, source, key, geoWallet } = useTripsSource();
  const queryClient = useQueryClient();
  const live = React.useRef({ geoWallet, source, key });
  live.current = { geoWallet, source, key };

  // Kept apart from the mutation's own error, which follows only the latest call: an earlier queued
  // change can fail after a later one started.
  const [error, setError] = React.useState<TripsError | null>(null);

  const mutation = useMutation({
    mutationKey: MUTATION_KEY,
    scope: { id: MUTATION_KEY.join(':') },
    // The source is settled here, before the change shows, so it never lands on one list and saves to another.
    onMutate: async (queued: QueuedChange) => {
      const ctx = ctxRef.current;
      const toRelay = ctx ? await ensureWorkspace(ctx) : false;
      const target = listKey(toRelay ? 'relay' : 'local', queued.wallet);
      await queryClient.cancelQueries({ queryKey: target });
      const previous = queryClient.getQueryData<readonly TravelTrip[]>(target);
      if (previous) queryClient.setQueryData(target, applyTripChange(previous, queued.change));
      return { key: target, previous };
    },
    mutationFn: async (queued: QueuedChange) => {
      if (live.current.geoWallet !== queued.wallet) throw new TripsError('account_changed');
      const ctx = ctxRef.current;
      if (ctx && (await ensureWorkspace(ctx))) return saveToWorkspace(ctx, queued);
      return applyToRepository(localRepository, queued.change);
    },
    // With other changes queued, the cache is left alone; the refetch once they settle corrects it.
    onError: (failure, _queued, context) => {
      setError(failure instanceof TripsError ? failure : new TripsError('unavailable'));
      if (context?.previous && queryClient.isMutating({ mutationKey: MUTATION_KEY }) <= 1) {
        queryClient.setQueryData(context.key, context.previous);
      }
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
      const { geoWallet: wallet, source: shownFrom, key: shown } = live.current;
      const tripId = change.type === 'create' ? null : change.tripId;
      const trip = queryClient.getQueryData<readonly TravelTrip[]>(shown)?.find(t => t.id === tripId);
      run({ change, wallet, device: shownFrom === 'local' || trip?.source === 'device' });
    },
    [run, queryClient]
  );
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

/** Forgets the local trips and the page's workspace state: tests only. */
export function resetTravelTripsForTests(queryClient?: QueryClient): void {
  localRepository.clear();
  attempt = null;
  walletWaiters.clear();
  resetImportSkipsForTests();
  queryClient?.clear();
}
