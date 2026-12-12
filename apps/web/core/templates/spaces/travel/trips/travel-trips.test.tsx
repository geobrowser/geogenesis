import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import * as React from 'react';

import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CookieJar } from '~/core/relay/relay-sessions';
import type { RelayRuntime } from '~/core/relay/runtime';
import type { FakeRelay } from '~/core/relay/testing/fake-relay';
import { fakeRelayRuntime, memoryJar } from '~/core/relay/testing/fixtures';

import {
  TRIPS_QUERY_ROOT,
  type TravelTrip,
  type TravelTripItem,
  resetTravelTripsForTests,
  useTravelTrips,
  useTripActions,
} from '../trips-store';
import { AddToTripControl } from './add-to-trip-control';
import { CreateTripDialog } from './create-trip-dialog';
import { LOCAL_TRIPS_STORAGE_KEY, createLocalTripStore } from './local-trips-repository';
import { RELAY_SESSION_HINT } from './relay-sign-in';
import { TravelTripsTab } from './travel-trips-tab';
import { TRIPS_MAX, TRIP_ITEMS_MAX } from './trip-model';
import { RelayTripsRepository } from './workspace/relay-trips-repository';
import { fakeCodec, fakeReader } from './workspace/testing/fake-trips';

/** Privy's store and the wallet-session sync state, as the store reads them; `emit` signals a change. */
const auth = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    privy: { ready: true, authenticated: false, user: null as unknown },
    wallets: [] as unknown[],
    walletsReady: true,
    /** The wallet the server's wallet session holds (WalletSessionSync's answer). */
    sessionWallet: null as string | null,
    listeners,
    emit: () => listeners.forEach(listener => listener()),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
});

/** The server side: the real routes, over a fake Relay, with this browser's cookie jar. */
const server = vi.hoisted(() => ({
  runtime: null as unknown,
  relay: null as unknown,
  jar: null as unknown,
  geoWallet: null as string | null,
  relayOff: false,
}));

vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => auth.privy,
  readPrivy: () => auth.privy,
  readWallets: () => ({ ready: auth.walletsReady, wallets: auth.wallets }),
  subscribeAuth: auth.subscribe,
}));
vi.mock('~/core/auth/wallet-session-client', () => ({
  walletSessionSyncState: () => ({ wallet: auth.sessionWallet?.toLowerCase() ?? null, gaveUp: false }),
  subscribeWalletSessionSync: auth.subscribe,
}));
vi.mock('~/core/relay/runtime', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/relay/runtime')>()),
  relayRuntime: () => {
    // null: Relay is off (no RELAY_ISSUER).
    return server.relayOff ? null : server.runtime;
  },
}));
vi.mock('~/core/relay/next-cookies', () => ({
  requestCookies: async () => ({ jar: server.jar, geoWallet: server.geoWallet }),
}));
vi.mock('~/core/templates/spaces/travel/trips/workspace/relay-trips-runtime', () => ({
  relayTripsFor: async (runtime: RelayRuntime, jar: CookieJar, geoWallet: string | null) =>
    workspaceRepository(runtime, jar, await runtime.sessions.session(jar, geoWallet)),
}));
const promptSignIn = vi.hoisted(() => vi.fn());
vi.mock('~/core/hooks/use-privy-sign-in', () => ({ usePrivySignIn: () => promptSignIn }));
vi.mock('~/core/templates/primitives/geo-map-canvas', () => ({
  GeoMapCanvas: ({ pins }: { pins: readonly unknown[] }) => <div data-testid="trip-map">{pins.length} pins</div>,
}));

const routes = {
  session: (await import('~/app/api/geodb-auth/session/route')).GET,
  start: (await import('~/app/api/geodb-auth/siwe/start/route')).POST,
  verify: (await import('~/app/api/geodb-auth/siwe/verify/route')).POST,
  signOut: (await import('~/app/api/geodb-auth/sign-out/route')).POST,
  trips: await import('~/app/api/travel/trips/route'),
};

const alice = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const WALLET = alice.address;
const BOB = '0x000000000000000000000000000000000000b0b0';
const WRITE = '/v1/knowledge/write';

const SAMPLE_DESTINATION: TravelTripItem = {
  id: 'a1b2c3d4e5f64a7b8c9d0e1f2a3b4c5d',
  spaceId: '175df800eba94814a18942ac6cfa95bb',
  name: 'Amalfi Coast',
  kind: 'region',
  category: 'destination',
  imageUrl: null,
  country: 'Italy',
  cityName: null,
  neighborhood: null,
  coordinates: { lat: 40.6333, lon: 14.6029 },
  priceTier: null,
  michelinStars: null,
  bestTimeToVisit: 'May–June',
  addedAt: '2026-12-07T00:00:00.000Z',
};

const SAMPLE_RESTAURANT: TravelTripItem = {
  id: 'b5250bbb4a0e4e64adec68a71b29fb32',
  spaceId: '434068c434ab44bc95f226612e2b829d',
  name: 'Sukiyabashi Jiro',
  kind: 'restaurant',
  category: 'restaurant',
  imageUrl: null,
  country: 'Japan',
  cityName: 'Tokyo',
  neighborhood: 'Ginza',
  coordinates: { lat: 35.6762, lon: 139.6503 },
  priceTier: '$$$$',
  michelinStars: 3,
  bestTimeToVisit: null,
  addedAt: '2026-12-07T00:01:00.000Z',
};

let queryClient: QueryClient;

function renderWithQuery(ui: React.ReactElement) {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return render(ui, { wrapper });
}

function seedLocalTrip(name: string, items: TravelTripItem[] = []): TravelTrip {
  const store = createLocalTripStore();
  const trip = store.create({ name, initialItem: items[0] })!;
  for (const item of items.slice(1)) store.addItem(trip.id, item);
  return store.getSnapshot().find(t => t.id === trip.id)!;
}

function workspaceRepository(
  runtime: RelayRuntime,
  jar: CookieJar,
  session: Awaited<ReturnType<RelayRuntime['sessions']['session']>>
) {
  return new RelayTripsRepository({
    client: runtime.client,
    signer: runtime.signer,
    reader: fakeReader(server.relay as FakeRelay),
    codec: fakeCodec,
    session,
    rememberWorkspace: workspace => runtime.sessions.rememberWorkspace(jar, session, workspace),
    signedOut: () => runtime.sessions.endSession(jar, session.value.account, 'refused'),
  });
}

/** Alice's workspace as another device of hers sees it. */
async function otherDevice() {
  const runtime = server.runtime as RelayRuntime;
  const jar = memoryJar();
  const { message } = await runtime.sessions.start(jar, WALLET, WALLET, 8453);
  await runtime.sessions.verify(jar, WALLET, await alice.signMessage({ message }));
  return async () => workspaceRepository(runtime, jar, await runtime.sessions.session(jar, WALLET));
}

async function seedRemoteTrip(id: string, name: string, items: TravelTripItem[] = []) {
  const repository = await otherDevice();
  expect((await (await repository()).create({ id, name })).ok).toBe(true);
  for (const item of items) expect((await (await repository()).addItem(id, item)).ok).toBe(true);
}

async function remoteTrips(): Promise<readonly TravelTrip[]> {
  const listed = await (await (await otherDevice())()).list();
  if (!listed.ok) throw listed.error;
  return listed.value;
}

/** This browser's fetch, sent to the real routes. `gate` holds a trips change until it resolves. */
function browser(options: { gate?: (op: string) => Promise<void> | undefined } = {}) {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? String(init.body) : undefined;
    const op = body ? String((JSON.parse(body) as { op?: unknown }).op ?? '') : '';
    calls.push(`${method} ${url}${op ? ` ${op}` : ''}`);
    if (op) await options.gate?.(op);
    const headers = new Headers({ host: 'geo.test', origin: 'https://geo.test' });
    if (body) headers.set('content-type', 'application/json');
    const request = new Request(`https://geo.test${url}`, { method, headers, body });
    if (url === '/api/geodb-auth/session') return routes.session(request);
    if (url === '/api/geodb-auth/siwe/start') return routes.start(request);
    if (url === '/api/geodb-auth/siwe/verify') return routes.verify(request);
    if (url === '/api/geodb-auth/sign-out') return routes.signOut(request);
    if (url === '/api/travel/trips') return method === 'GET' ? routes.trips.GET(request) : routes.trips.POST(request);
    return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetch: fetchMock };
}

const relay = () => server.relay as FakeRelay;
const writes = () => relay().calls.filter(c => c.path === WRITE).length;

/** Exposes the trip hooks to a test, and every list it rendered. */
function Harness({
  into,
}: {
  into: { actions?: ReturnType<typeof useTripActions>; trips?: readonly TravelTrip[]; seen?: string[][] };
}) {
  into.actions = useTripActions();
  into.trips = useTravelTrips();
  into.seen?.push(into.trips.map(trip => trip.name));
  return null;
}

const WORKSPACE_TRIP = '9a8b7c6d5e4f4a3b8c2d1e0f9a8b7c6d';

/** Signs in to Geo with Alice's embedded wallet, which signs with no prompt. */
function signInToGeo() {
  auth.privy = {
    ready: true,
    authenticated: true,
    user: { linkedAccounts: [{ type: 'wallet', walletClientType: 'privy', chainType: 'ethereum', address: WALLET }] },
  };
  server.geoWallet = WALLET;
  auth.sessionWallet = WALLET;
  auth.emit();
  const request = vi.fn(async ({ params }: { method: string; params?: unknown[] }) =>
    alice.signMessage({ message: { raw: params![0] as `0x${string}` } })
  );
  auth.wallets = [{ walletClientType: 'privy', address: WALLET, getEthereumProvider: async () => ({ request }) }];
  return request;
}

function signOutOfGeo() {
  auth.privy = { ready: true, authenticated: false, user: null };
  auth.wallets = [];
  server.geoWallet = null;
  auth.sessionWallet = null;
  auth.emit();
}

const tripsTab = (selectedTripId: string | null = null) => (
  <TravelTripsTab
    selectedTripId={selectedTripId}
    onSelectTripId={vi.fn()}
    onOpenCreateTrip={vi.fn()}
    onNavigateTab={vi.fn()}
  />
);

describe('Travel Trips workflow', () => {
  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const fixture = fakeRelayRuntime();
    server.runtime = fixture.runtime;
    server.relay = fixture.relay;
    server.jar = memoryJar();
    server.relayOff = false;
    auth.walletsReady = true;
    signOutOfGeo();
    resetTravelTripsForTests(queryClient);
    window.localStorage.removeItem(RELAY_SESSION_HINT);
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    resetTravelTripsForTests(queryClient);
    vi.unstubAllGlobals();
  });

  it('creates a named trip via CreateTripDialog, with no dates or notes fields (Relay off: this browser)', async () => {
    server.relayOff = true;
    browser();
    const onSaved = vi.fn();
    renderWithQuery(<CreateTripDialog open onClose={vi.fn()} onSaved={onSaved} />);
    await waitFor(() => expect(queryClient.getQueryData(['travel-trips', 'relay-session', null])).toBeDefined());

    expect(screen.queryByLabelText(/Dates or season/i)).toBeNull();
    expect(screen.queryByLabelText(/Notes/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Trip name/i), { target: { value: 'Summer in Italy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create trip' }));

    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved.mock.calls[0]?.[0]?.name).toBe('Summer in Italy');
    await waitFor(() =>
      expect(
        createLocalTripStore()
          .getSnapshot()
          .map(t => t.name)
      ).toEqual(['Summer in Italy'])
    );
  });

  it('adds places to a trip via AddToTripControl and shows them grouped in TravelTripsTab (Relay off)', async () => {
    server.relayOff = true;
    browser();
    const trip = seedLocalTrip('Dream Trip', [SAMPLE_DESTINATION]);

    const { rerender } = renderWithQuery(<AddToTripControl item={SAMPLE_RESTAURANT} variant="hero" />);

    fireEvent.click(screen.getByRole('button', { name: /Add Sukiyabashi Jiro to a trip/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Dream Trip/i }));
    expect(await screen.findByText('Saved in Dream Trip')).toBeTruthy();

    rerender(tripsTab(trip.id));

    expect(await screen.findByRole('heading', { name: 'Dream Trip' })).toBeTruthy();
    expect(screen.getByText('Amalfi Coast')).toBeTruthy();
    expect(screen.getByText('Sukiyabashi Jiro')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Restaurants & Dining/i }));
    expect(screen.getByText('Sukiyabashi Jiro')).toBeTruthy();
    expect(screen.queryByText('Amalfi Coast')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Remove Sukiyabashi Jiro/i }));
    await waitFor(() => expect(screen.queryByText('Sukiyabashi Jiro')).toBeNull());
    expect(
      createLocalTripStore()
        .getSnapshot()[0]
        ?.items.map(i => i.id)
    ).toEqual([SAMPLE_DESTINATION.id]);
  });

  it('with Relay off, local trips belong to the browser: listed signed in or out, unknown fields kept', async () => {
    server.relayOff = true;
    window.localStorage.setItem(
      LOCAL_TRIPS_STORAGE_KEY,
      JSON.stringify([
        { id: 'trip_a', name: 'Older', createdAt: 'x', updatedAt: 'x', items: [], dates: 'June', notes: 'Pack light' },
      ])
    );
    seedLocalTrip('Newer');
    browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    const { rerender } = renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Newer', 'Older']));

    signOutOfGeo();
    rerender(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Newer', 'Older']));
    act(() => hooks.actions!.renameTrip('trip_a', 'Oldest'));
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toContain('Oldest'));
    expect(JSON.parse(window.localStorage.getItem(LOCAL_TRIPS_STORAGE_KEY)!)[1]).toMatchObject({
      name: 'Oldest',
      dates: 'June',
      notes: 'Pack light',
    });
  });

  it('with Relay on and nobody signed in, asks to sign in and saves nothing', async () => {
    seedLocalTrip('On this browser');
    browser();
    renderWithQuery(
      <>
        {tripsTab()}
        <AddToTripControl item={SAMPLE_RESTAURANT} variant="hero" />
      </>
    );
    expect(await screen.findByRole('heading', { name: 'Sign in to save trips' })).toBeTruthy();
    expect(screen.queryByText('On this browser')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(promptSignIn).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Add Sukiyabashi Jiro to a trip/i }));
    fireEvent.change(await screen.findByLabelText('New trip name'), { target: { value: 'Tokyo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Sign in to save your trips.')).toBeTruthy();
    expect(
      createLocalTripStore()
        .getSnapshot()
        .map(t => t.name)
    ).toEqual(['On this browser']);
    expect(writes()).toBe(0);
  });

  it('signs in on mount once, lists only the workspace, and saves there; local trips are never moved', async () => {
    seedLocalTrip('On this browser', [SAMPLE_DESTINATION]);
    const { calls, fetch } = browser();
    const sign = signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);

    await waitFor(() => expect(queryClient.getQueryData(['travel-trips', 'list', 'relay', WALLET])).toEqual([]));
    expect(hooks.trips).toEqual([]);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(sign).toHaveBeenCalledWith({ method: 'personal_sign', params: [expect.stringMatching(/^0x/), WALLET] });
    const start = fetch.mock.calls.find(c => c[0] === '/api/geodb-auth/siwe/start')!;
    expect(JSON.parse(String(start[1]!.body))).toEqual({ address: WALLET, chainId: 8453 });
    expect(window.localStorage.getItem(RELAY_SESSION_HINT)).toBe('1');

    act(() => void hooks.actions!.createTrip({ name: 'Tokyo' }));
    await waitFor(async () => expect((await remoteTrips()).map(t => t.name)).toEqual(['Tokyo']));
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Tokyo']));
    expect(calls.filter(c => c === 'POST /api/geodb-auth/siwe/start')).toHaveLength(1);
    expect(
      createLocalTripStore()
        .getSnapshot()
        .map(t => t.name)
    ).toEqual(['On this browser']);
  });

  it('on a second device, lists the workspace trips before any save', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome', [SAMPLE_DESTINATION]);
    browser();
    const sign = signInToGeo();
    renderWithQuery(tripsTab());
    expect((await screen.findAllByText('Rome')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/No trips yet/i)).toBeNull();
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it('after a Geo sign-out and back in, shows the workspace trips again', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    browser();
    const sign = signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    const { rerender } = renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));

    // What the Geo logout does: end the Relay session and clear the cache.
    await act(async () => {
      await fetch('/api/geodb-auth/sign-out', { method: 'POST' });
      signOutOfGeo();
      queryClient.clear();
    });
    rerender(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips).toEqual([]));

    signInToGeo();
    rerender(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it('a change still queued when Geo signs out is not saved anywhere', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    let release!: () => void;
    const held = new Promise<void>(resolve => (release = resolve));
    browser({ gate: op => (op === 'addItem' ? held : undefined) });
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    const { rerender } = renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));
    act(() => {
      hooks.actions!.addItem(WORKSPACE_TRIP, SAMPLE_DESTINATION);
      hooks.actions!.renameTrip(WORKSPACE_TRIP, 'Roma');
    });
    await waitFor(() => expect(hooks.trips?.[0]?.name).toBe('Roma'));

    signOutOfGeo();
    rerender(<Harness into={hooks} />);
    await act(async () => release());
    await waitFor(() => expect(hooks.actions!.error?.code).toBe('sign_in_required'));
    expect((await remoteTrips()).map(t => [t.name, t.items.length])).toEqual([['Rome', 0]]);
    expect(createLocalTripStore().getSnapshot()).toEqual([]);
  });

  it('shows account_changed and undoes the change when the Relay session is another account’s', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));
    // Geo now names another account than the one this Relay session was made for.
    server.geoWallet = BOB;
    act(() => hooks.actions!.renameTrip(WORKSPACE_TRIP, 'Roma'));
    await waitFor(() => expect(hooks.actions!.error?.code).toBe('account_changed'));
    await waitFor(() => expect(hooks.trips?.some(t => t.name === 'Roma')).toBe(false));
    expect((await remoteTrips()).map(t => t.name)).toEqual(['Rome']);
  });

  it('shows the load error with a retry when Relay is down, never this browser’s trips', async () => {
    seedLocalTrip('On this browser', [SAMPLE_DESTINATION]);
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    for (let i = 0; i < 8; i++) relay().inject('/v1/knowledge/spaces', 503, { error: 'relay_unavailable' });
    browser();
    signInToGeo();
    renderWithQuery(tripsTab());
    expect(await screen.findByText(/could not be loaded/i, {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText('On this browser')).toBeNull();
    relay().clearInjected();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect((await screen.findAllByText('Rome')).length).toBeGreaterThan(0);
  });

  it('shows the error with a retry when the session route fails, never Relay off', async () => {
    seedLocalTrip('On this browser');
    const { fetch } = browser();
    const real = fetch.getMockImplementation()!;
    let down = true;
    fetch.mockImplementation(async (url: string, init?: RequestInit) =>
      down && url === '/api/geodb-auth/session' ? new Response('{}', { status: 500 }) : real(url, init)
    );
    signInToGeo();
    renderWithQuery(tripsTab());
    expect(await screen.findByText(/could not be loaded/i, {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText('On this browser')).toBeNull();
    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Plan your first trip/i)).toBeTruthy();
  });

  it('a first save shows before it is saved and never flickers away', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = { seen: [] };
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));
    act(() => void hooks.actions!.createTrip({ name: 'Lisbon' }));
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Lisbon', 'Rome']));
    hooks.seen!.length = 0;
    await waitFor(async () => expect((await remoteTrips()).map(t => t.name).sort()).toEqual(['Lisbon', 'Rome']));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(hooks.seen!.every(names => names.includes('Lisbon') && names.includes('Rome'))).toBe(true);
  });

  it('rolls an optimistic change back and shows the error when the workspace refuses it', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome', [SAMPLE_DESTINATION]);
    let release!: () => void;
    const held = new Promise<void>(resolve => (release = resolve));
    browser({ gate: () => held });
    signInToGeo();
    renderWithQuery(tripsTab(WORKSPACE_TRIP));
    expect(await screen.findByText('Amalfi Coast')).toBeTruthy();
    relay().inject(WRITE, 403, { error: 'forbidden_action' });
    fireEvent.click(screen.getByRole('button', { name: /Remove Amalfi Coast/i }));
    await waitFor(() => expect(screen.queryByText('Amalfi Coast')).toBeNull());
    release();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(await screen.findByText('Amalfi Coast')).toBeTruthy();
  });

  it('undoes only the failed change; the one queued behind it is saved', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    let release!: () => void;
    const held = new Promise<void>(resolve => (release = resolve));
    browser({ gate: op => (op === 'addItem' ? held : undefined) });
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));
    relay().inject(WRITE, 403, { error: 'forbidden_action' });
    act(() => {
      hooks.actions!.renameTrip(WORKSPACE_TRIP, 'Roma');
      hooks.actions!.addItem(WORKSPACE_TRIP, SAMPLE_DESTINATION);
    });
    await waitFor(() => expect(hooks.actions!.error).not.toBeNull());
    // The queued place stays on screen while its save runs.
    expect(hooks.trips?.[0]?.items.map(i => i.id)).toEqual([SAMPLE_DESTINATION.id]);
    await act(async () => release());
    await waitFor(() =>
      expect(hooks.trips?.[0]).toMatchObject({ name: 'Rome', items: [{ id: SAMPLE_DESTINATION.id }] })
    );
  });

  it('while the wallets are not ready: loading and no sign-in; a save made meanwhile waits, then one sign-in', async () => {
    seedLocalTrip('On this browser');
    const { calls } = browser();
    const sign = signInToGeo();
    auth.walletsReady = false;
    const wallets = auth.wallets;
    auth.wallets = [];
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    const { rerender } = renderWithQuery(
      <>
        <Harness into={hooks} />
        {tripsTab()}
      </>
    );
    expect(await screen.findByText(/Loading your trips/i)).toBeTruthy();
    expect(hooks.trips).toEqual([]);
    let made: TravelTrip | null = null;
    act(() => void (made = hooks.actions!.createTrip({ name: 'Early' })));
    expect(made).not.toBeNull();
    expect(hooks.actions!.error).toBeNull();
    expect(calls).not.toContain('POST /api/geodb-auth/siwe/start');

    auth.walletsReady = true;
    auth.wallets = wallets;
    auth.emit();
    rerender(
      <>
        <Harness into={hooks} />
        {tripsTab()}
      </>
    );
    await waitFor(async () => expect((await remoteTrips()).map(t => t.name)).toEqual(['Early']));
    act(() => {
      hooks.actions!.createTrip({ name: 'Lisbon' });
      hooks.actions!.createTrip({ name: 'Porto' });
    });
    await waitFor(async () =>
      expect((await remoteTrips()).map(t => t.name).sort()).toEqual(['Early', 'Lisbon', 'Porto'])
    );
    await waitFor(() => expect(hooks.trips?.map(t => t.name).sort()).toEqual(['Early', 'Lisbon', 'Porto']));
    expect(calls.filter(c => c === 'POST /api/geodb-auth/siwe/start')).toHaveLength(1);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(
      createLocalTripStore()
        .getSnapshot()
        .map(t => t.name)
    ).toEqual(['On this browser']);
  });

  it("signs in only once the server's wallet session holds the Geo wallet, then once", async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    const { calls } = browser();
    const sign = signInToGeo();
    auth.sessionWallet = null;
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    const { rerender } = renderWithQuery(
      <>
        <Harness into={hooks} />
        {tripsTab()}
      </>
    );
    expect(await screen.findByText(/Loading your trips/i)).toBeTruthy();
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    // Relay's status, to learn Relay is on; nothing keyed on the wallet yet.
    expect(calls).toEqual(['GET /api/geodb-auth/session']);

    auth.sessionWallet = WALLET;
    act(() => auth.emit());
    rerender(
      <>
        <Harness into={hooks} />
        {tripsTab()}
      </>
    );
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));
    expect(calls.filter(c => c === 'POST /api/geodb-auth/siwe/start')).toHaveLength(1);
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it('signs in again when a later status says signed out, rather than loading forever', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    browser();
    const sign = signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));

    // The Relay cookie is gone (it expired, or another tab signed out and back in).
    server.jar = memoryJar();
    await act(() => queryClient.invalidateQueries({ queryKey: [...TRIPS_QUERY_ROOT, 'relay-session'] }));
    await waitFor(() => expect(sign).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));
  });

  it('shows the full-trip and too-many-trips messages from the server, by code', async () => {
    const places = Array.from({ length: TRIP_ITEMS_MAX }, (_, i) => ({
      ...SAMPLE_DESTINATION,
      id: `${i.toString(16).padStart(2, '0')}${SAMPLE_DESTINATION.id.slice(2)}`,
    }));
    await seedRemoteTrip(WORKSPACE_TRIP, 'Full', places);
    browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.[0]?.items).toHaveLength(TRIP_ITEMS_MAX));
    act(() => hooks.actions!.addItem(WORKSPACE_TRIP, SAMPLE_RESTAURANT));
    await waitFor(() => expect(hooks.actions!.error?.code).toBe('trip_full'));
    expect(hooks.actions!.error?.message).toBe(`A trip holds at most ${TRIP_ITEMS_MAX} places.`);
    await waitFor(() => expect(hooks.trips?.[0]?.items).toHaveLength(TRIP_ITEMS_MAX));

    const repository = await otherDevice();
    for (let i = 1; i < TRIPS_MAX; i++) {
      expect(
        (
          await (
            await repository()
          ).create({ id: `${String(i).padStart(4, '0')}${WORKSPACE_TRIP.slice(4)}`, name: `T${i}` })
        ).ok
      ).toBe(true);
    }
    act(() => void hooks.actions!.createTrip({ name: 'One more' }));
    await waitFor(() => expect(hooks.actions!.error?.code).toBe('trips_full'));
    expect(hooks.actions!.error?.message).toBe(`You can keep up to ${TRIPS_MAX} trips.`);
  });

  it('keeps a change whose save may have landed, then shows what was saved', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));
    // Every value the trips list takes, renders batched or not.
    const listed: string[][] = [];
    const unsubscribe = queryClient.getQueryCache().subscribe(event => {
      const data = event.query.state.data;
      if (event.type === 'updated' && event.query.queryKey[1] === 'list' && Array.isArray(data))
        listed.push((data as TravelTrip[]).map(trip => trip.name));
    });
    // The write lands, but its reply and the receipt lookup are both lost.
    relay().loseReply(WRITE);
    relay().inject('/v1/knowledge/receipt', 503, { error: 'unavailable' });
    act(() => hooks.actions!.renameTrip(WORKSPACE_TRIP, 'Roma'));
    await waitFor(() => expect(hooks.actions!.error?.code).toBe('outcome_unknown'));
    expect(hooks.actions!.error?.message).toMatch(/may still be saving/);
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    unsubscribe();
    expect(hooks.trips?.map(t => t.name)).toEqual(['Roma']);
    // Never rolled back to the old name on the way.
    expect(listed.flat()).not.toContain('Rome');
    expect((await remoteTrips()).map(t => t.name)).toEqual(['Roma']);
  });

  it('a place added while the source settles is saved even after its component unmounts', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    browser();
    signInToGeo();
    auth.walletsReady = false;
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    const { unmount } = renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(queryClient.getQueryData([...TRIPS_QUERY_ROOT, 'relay-session', WALLET])).toBeTruthy());
    act(() => hooks.actions!.addItem(WORKSPACE_TRIP, SAMPLE_DESTINATION));
    unmount();
    // The sign-in was waiting for the wallets; nothing mounted is left to wake the change.
    auth.walletsReady = true;
    auth.emit();
    await waitFor(async () => expect((await remoteTrips())[0]?.items.map(i => i.id)).toEqual([SAMPLE_DESTINATION.id]));
  });

  it('a change made before Privy knows the wallet is saved to the account it resolves to', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    browser();
    const sign = signInToGeo();
    const privy = auth.privy;
    auth.privy = { ready: false, authenticated: false, user: null };
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    act(() => hooks.actions!.renameTrip(WORKSPACE_TRIP, 'Roma'));
    expect(hooks.actions!.error).toBeNull();
    auth.privy = privy;
    act(() => auth.emit());
    await waitFor(async () => expect((await remoteTrips()).map(t => t.name)).toEqual(['Roma']));
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it('with Relay off, local trips show without waiting for the wallet session', async () => {
    server.relayOff = true;
    seedLocalTrip('On this browser');
    browser();
    signInToGeo();
    auth.sessionWallet = null;
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['On this browser']));
  });

  it('with Relay on and a wallet session that never settles, shows the error with a retry', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    browser();
    signInToGeo();
    auth.sessionWallet = null;
    renderWithQuery(tripsTab());
    expect(await screen.findByText(/Loading your trips/i)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    // `retry: 1` on the status: one more wait.
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(await screen.findByText(/could not be loaded/i)).toBeTruthy();
    auth.sessionWallet = WALLET;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Plan your first trip/i)).toBeTruthy();
  });

  it('reads the list again 3 s and 10 s after a save whose outcome is unknown', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    const { calls } = browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    relay().loseReply(WRITE);
    relay().inject('/v1/knowledge/receipt', 503, { error: 'unavailable' });
    act(() => hooks.actions!.renameTrip(WORKSPACE_TRIP, 'Roma'));
    await waitFor(() => expect(hooks.actions!.error?.code).toBe('outcome_unknown'));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    const lists = () => calls.filter(c => c === 'GET /api/travel/trips').length;
    const before = lists();
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    await waitFor(() => expect(lists()).toBe(before + 1));
    await act(() => vi.advanceTimersByTimeAsync(7_000));
    await waitFor(() => expect(lists()).toBe(before + 2));
  });

  it('says the list may be out of date when a refresh fails with trips showing', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    browser();
    signInToGeo();
    renderWithQuery(tripsTab());
    expect((await screen.findAllByText('Rome')).length).toBeGreaterThan(0);
    relay().inject('/v1/knowledge/read-grant', 503, { error: 'unavailable' });
    relay().inject('/v1/knowledge/read-grant', 503, { error: 'unavailable' });
    relay().inject('/v1/knowledge/read-grant', 503, { error: 'unavailable' });
    await act(() => queryClient.invalidateQueries({ queryKey: [...TRIPS_QUERY_ROOT, 'list'] }));
    expect(await screen.findByText(/could not be refreshed/i)).toBeTruthy();
    expect(screen.getAllByText('Rome').length).toBeGreaterThan(0);
  });

  it('signs in again quietly when Relay ended the session', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    browser();
    const sign = signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));
    relay().expireSessions();
    act(() => hooks.actions!.renameTrip(WORKSPACE_TRIP, 'Roma'));
    await waitFor(async () => expect((await remoteTrips())[0]?.name).toBe('Roma'));
    expect(sign).toHaveBeenCalledTimes(2);
    expect(hooks.actions!.error).toBeNull();
  });

  it('shows an error with a retry when the ended session cannot be renewed, never this browser’s trips', async () => {
    seedLocalTrip('On this browser');
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    browser();
    signInToGeo();
    const { rerender } = renderWithQuery(tripsTab());
    expect((await screen.findAllByText('Rome')).length).toBeGreaterThan(0);
    relay().expireSessions();
    const wallets = auth.wallets;
    auth.wallets = [];
    rerender(tripsTab());
    await act(() => queryClient.invalidateQueries({ queryKey: ['travel-trips', 'list'] }));
    expect(await screen.findByText(/could not be loaded/i)).toBeTruthy();
    expect(screen.queryByText('On this browser')).toBeNull();

    auth.wallets = wallets;
    rerender(tripsTab());
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect((await screen.findAllByText('Rome')).length).toBeGreaterThan(0);
  });

  it('runs place changes one at a time so neither is lost', async () => {
    await seedRemoteTrip(WORKSPACE_TRIP, 'Mix');
    browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.id)).toEqual([WORKSPACE_TRIP]));
    act(() => {
      hooks.actions!.addItem(WORKSPACE_TRIP, SAMPLE_DESTINATION);
      hooks.actions!.addItem(WORKSPACE_TRIP, SAMPLE_RESTAURANT);
    });
    await waitFor(async () => expect((await remoteTrips())[0]?.items).toHaveLength(2));
  });
});
