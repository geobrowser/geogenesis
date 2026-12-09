import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import * as React from 'react';

import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RelayNotConfigured } from '~/core/relay/config';
import type { CookieJar } from '~/core/relay/relay-sessions';
import type { RelayRuntime } from '~/core/relay/runtime';
import type { FakeRelay } from '~/core/relay/testing/fake-relay';
import { AGENT_MODE, fakeRelayRuntime, memoryJar } from '~/core/relay/testing/fixtures';

import {
  type TravelTrip,
  type TravelTripItem,
  resetTravelTripsForTests,
  useTravelTrips,
  useTripActions,
} from '../trips-store';
import { AddToTripControl } from './add-to-trip-control';
import { CreateTripDialog } from './create-trip-dialog';
import { remoteIdFor } from './import-local-trips';
import { LOCAL_TRIPS_STORAGE_KEY, createLocalTripStore } from './local-trips-repository';
import { RELAY_SESSION_HINT } from './relay-sign-in';
import { TravelTripsTab } from './travel-trips-tab';
import { newTripId } from './trip-model';
import { RelayTripsRepository } from './workspace/relay-trips-repository';
import { fakeCodec, fakeReader } from './workspace/testing/fake-trips';

const auth = vi.hoisted(() => ({
  privy: { ready: true, authenticated: false, user: null as unknown },
  wallets: [] as unknown[],
  walletsReady: true,
}));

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
  useWallets: () => ({ ready: auth.walletsReady, wallets: auth.wallets }),
}));
vi.mock('~/core/relay/runtime', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/relay/runtime')>()),
  relayRuntime: () => {
    if (server.relayOff) throw new RelayNotConfigured('RELAY_SESSION_KEY');
    return server.runtime;
  },
}));
vi.mock('~/core/relay/next-cookies', () => ({
  requestCookies: async () => ({ jar: server.jar, geoWallet: server.geoWallet }),
}));
vi.mock('~/core/templates/spaces/travel/trips/workspace/relay-trips-runtime', () => ({
  relayTripsFor: async (runtime: RelayRuntime, jar: CookieJar, geoWallet: string | null) =>
    workspaceRepository(runtime, jar, await runtime.sessions.session(jar, geoWallet)),
}));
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

function seedLocalTrip(name: string, items: TravelTripItem[] = [], owner?: string, id?: string): TravelTrip {
  const store = createLocalTripStore();
  const trip = store.create({ id, name, initialItem: items[0], owner })!;
  for (const item of items.slice(1)) store.addItem(trip.id, item);
  return store.getSnapshot().find(t => t.id === trip.id)!;
}

async function workspaceRepository(
  runtime: RelayRuntime,
  jar: CookieJar,
  session: Awaited<ReturnType<RelayRuntime['sessions']['session']>>
) {
  return new RelayTripsRepository({
    client: runtime.client,
    access: await runtime.access(session),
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
  const created = await (await (await otherDevice())()).create({ id, name, items });
  expect(created.ok).toBe(true);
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

  it('creates a named trip via CreateTripDialog, with no dates or notes fields', async () => {
    const onSaved = vi.fn();
    renderWithQuery(<CreateTripDialog open onClose={vi.fn()} onSaved={onSaved} />);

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

  it('adds places to a trip via AddToTripControl and shows them grouped in TravelTripsTab (signed out: this device)', async () => {
    const trip = seedLocalTrip('Dream Trip', [SAMPLE_DESTINATION]);

    const { rerender } = renderWithQuery(<AddToTripControl item={SAMPLE_RESTAURANT} variant="hero" />);

    fireEvent.click(screen.getByRole('button', { name: /Add Sukiyabashi Jiro to a trip/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Dream Trip/i }));
    expect(await screen.findByText('Saved in Dream Trip')).toBeTruthy();

    rerender(
      <TravelTripsTab
        selectedTripId={trip.id}
        onSelectTripId={vi.fn()}
        onOpenCreateTrip={vi.fn()}
        onNavigateTab={vi.fn()}
      />
    );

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

  it('signs in on mount, imports this account’s local trips once, and saves to the workspace', async () => {
    seedLocalTrip('Old trip', [SAMPLE_DESTINATION]);
    const { calls, fetch } = browser();
    const sign = signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);

    await waitFor(() => expect(hooks.trips?.map(t => [t.name, t.source])).toEqual([['Old trip', undefined]]));
    expect(sign).toHaveBeenCalledTimes(1);
    expect(sign).toHaveBeenCalledWith({ method: 'personal_sign', params: [expect.stringMatching(/^0x/), WALLET] });
    const start = fetch.mock.calls.find(c => c[0] === '/api/geodb-auth/siwe/start')!;
    expect(JSON.parse(String(start[1]!.body))).toEqual({ address: WALLET, chainId: 8453 });
    expect(createLocalTripStore().getSnapshot()).toEqual([]);
    expect(window.localStorage.getItem(LOCAL_TRIPS_STORAGE_KEY) ?? '[]').toBe('[]');
    expect(window.localStorage.getItem(RELAY_SESSION_HINT)).toBe('1');

    act(() => void hooks.actions!.createTrip({ name: 'Tokyo' }));
    await waitFor(async () => expect((await remoteTrips()).map(t => t.name).sort()).toEqual(['Old trip', 'Tokyo']));
    expect(calls.filter(c => c === 'POST /api/geodb-auth/siwe/start')).toHaveLength(1);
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

  it('on a shared browser in local mode, lists only this account’s trips; signed out, only untagged ones', async () => {
    server.relayOff = true;
    seedLocalTrip('Mine', [], WALLET);
    seedLocalTrip('Bob trip', [], BOB);
    seedLocalTrip('Legacy');
    browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    const { rerender } = renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Mine']));

    signOutOfGeo();
    rerender(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Legacy']));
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
    await waitFor(() => expect(hooks.actions!.error?.code).toBe('account_changed'));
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

  it('shows the load error and keeps the local trips when Relay is down', async () => {
    seedLocalTrip('Kept', [SAMPLE_DESTINATION]);
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    for (let i = 0; i < 8; i++) relay().inject('/v1/knowledge/spaces', 503, { error: 'relay_unavailable' });
    browser();
    signInToGeo();
    renderWithQuery(tripsTab());
    expect(await screen.findByText(/could not be loaded/i, {}, { timeout: 5000 })).toBeTruthy();
    expect(
      createLocalTripStore()
        .getSnapshot()
        .map(t => t.name)
    ).toEqual(['Kept']);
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

  it('one sign-in serves the mount and two quick first saves', async () => {
    const { calls } = browser();
    const sign = signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    act(() => {
      hooks.actions!.createTrip({ name: 'Lisbon' });
      hooks.actions!.createTrip({ name: 'Porto' });
    });
    await waitFor(async () => expect((await remoteTrips()).map(t => t.name).sort()).toEqual(['Lisbon', 'Porto']));
    expect(calls.filter(c => c === 'POST /api/geodb-auth/siwe/start')).toHaveLength(1);
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it('changes a trip the import could not move where it lives: rename, remove and delete stay on this device', async () => {
    const id = newTripId();
    seedLocalTrip('Stuck', [SAMPLE_DESTINATION, SAMPLE_RESTAURANT], undefined, id);
    relay().inject(WRITE, 403, { error: 'forbidden_action' });
    const { calls } = browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => [t.id, t.source])).toEqual([[id, 'device']]));

    act(() => hooks.actions!.renameTrip(id, 'Still here'));
    await waitFor(() => expect(createLocalTripStore().getSnapshot()[0]?.name).toBe('Still here'));
    act(() => hooks.actions!.removeItem(id, SAMPLE_RESTAURANT.id));
    await waitFor(() => expect(createLocalTripStore().getSnapshot()[0]?.items).toHaveLength(1));
    act(() => hooks.actions!.deleteTrip(id));
    await waitFor(() => expect(createLocalTripStore().getSnapshot()).toEqual([]));
    await waitFor(() => expect(hooks.trips).toEqual([]));
    expect(hooks.actions!.error).toBeNull();
    expect(calls.filter(c => / (rename|removeItem|delete)$/.test(c))).toEqual([]);
  });

  it('shows a half-imported trip once, as its workspace copy, and changes go there', async () => {
    const local = seedLocalTrip('Partial', [SAMPLE_DESTINATION, SAMPLE_RESTAURANT], undefined, 'trip_partial1');
    const remoteId = await remoteIdFor(local.id);
    // An earlier build made the trip remotely but stopped before adding every place.
    await seedRemoteTrip(remoteId, 'Partial', [SAMPLE_DESTINATION]);
    const before = writes();
    browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.id)).toEqual([remoteId]));
    expect(hooks.trips?.[0]?.items.map(i => i.id)).toEqual([SAMPLE_DESTINATION.id]);
    expect(createLocalTripStore().getSnapshot()).toEqual([]);
    expect(writes()).toBe(before);

    // A stale local id still reaches the workspace copy.
    act(() => hooks.actions!.removeItem(local.id, SAMPLE_DESTINATION.id));
    await waitFor(async () => expect((await remoteTrips())[0]?.items).toEqual([]));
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

  it('agent write path: an ended delegation is renewed by a quiet sign-in, and the change is saved', async () => {
    const clock = { offset: 0 };
    const fixture = fakeRelayRuntime(AGENT_MODE, () => Date.now() + clock.offset);
    server.runtime = fixture.runtime;
    server.relay = fixture.relay;
    await seedRemoteTrip(WORKSPACE_TRIP, 'Rome');
    browser();
    const sign = signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Rome']));
    clock.offset = 61 * 60_000;
    act(() => hooks.actions!.renameTrip(WORKSPACE_TRIP, 'Roma'));
    await waitFor(async () => expect((await remoteTrips())[0]?.name).toBe('Roma'));
    expect(sign).toHaveBeenCalledTimes(2);
    expect(hooks.actions!.error).toBeNull();
    expect(fixture.relay.agents.size).toBe(1);
    expect(fixture.relay.delegations.size).toBe(2);
  });

  it('falls back to this device when the ended session cannot be renewed', async () => {
    seedLocalTrip('On this device');
    relay().inject(WRITE, 403, { error: 'forbidden_action' });
    browser();
    signInToGeo();
    const { rerender } = renderWithQuery(tripsTab());
    expect((await screen.findAllByText('On this device')).length).toBeGreaterThan(0);
    relay().expireSessions();
    auth.wallets = [];
    rerender(tripsTab());
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(queryClient.getQueryData(['travel-trips', 'workspace', WALLET])).toBe(false));
    expect((await screen.findAllByText('On this device')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/could not be loaded/i)).toBeNull();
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

  it('tags a trip made while signed in with the Geo wallet', async () => {
    server.relayOff = true;
    browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.trips).toEqual([]));
    act(() => void hooks.actions!.createTrip({ name: 'Mine' }));
    await waitFor(() => expect(createLocalTripStore().getSnapshot()).toHaveLength(1));
    expect(createLocalTripStore().getSnapshot()[0]?.owner).toBe(WALLET.toLowerCase());
  });

  it('on a shared browser, neither lists nor moves another account’s trips or the untagged ones', async () => {
    seedLocalTrip('Bob trip', [], BOB);
    seedLocalTrip('Legacy');
    browser();
    signInToGeo();
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(queryClient.getQueryData(['travel-trips', 'workspace', WALLET])).toBe(true));
    await waitFor(() => expect(hooks.trips).toEqual([]));
    expect(await remoteTrips()).toEqual([]);
    expect(
      createLocalTripStore()
        .getSnapshot()
        .map(t => t.name)
        .sort()
    ).toEqual(['Bob trip', 'Legacy']);
  });

  it('shows this device’s trips when the wallets are not ready in time, and signs in as soon as they are', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    seedLocalTrip('Mine', [], WALLET);
    seedLocalTrip('Bob trip', [], BOB);
    const { calls } = browser();
    signInToGeo();
    auth.walletsReady = false;
    const wallets = auth.wallets;
    auth.wallets = [];
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    const { rerender } = renderWithQuery(<Harness into={hooks} />);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() => expect(hooks.trips?.map(t => t.name)).toEqual(['Mine']));
    expect(calls).not.toContain('POST /api/geodb-auth/siwe/start');

    // A save after the wait gave up stays on this device.
    act(() => void hooks.actions!.createTrip({ name: 'Offline' }));
    await waitFor(() =>
      expect(
        createLocalTripStore()
          .getSnapshot()
          .map(t => t.name)
      ).toContain('Offline')
    );

    // Late wallets are not a failure: no 60 s wait before signing in and importing.
    auth.walletsReady = true;
    auth.wallets = wallets;
    rerender(<Harness into={hooks} />);
    await waitFor(async () => expect((await remoteTrips()).map(t => t.name).sort()).toEqual(['Mine', 'Offline']));
    await waitFor(() => expect(hooks.trips?.map(t => t.name).sort()).toEqual(['Mine', 'Offline']));
    expect(
      createLocalTripStore()
        .getSnapshot()
        .map(t => t.name)
    ).toEqual(['Bob trip']);
  });

  it('a save in the first seconds waits for the wallets and goes to the workspace', async () => {
    const { calls } = browser();
    signInToGeo();
    auth.walletsReady = false;
    const wallets = auth.wallets;
    auth.wallets = [];
    const hooks: Parameters<typeof Harness>[0]['into'] = {};
    const { rerender } = renderWithQuery(<Harness into={hooks} />);
    await waitFor(() => expect(hooks.actions).toBeDefined());
    act(() => void hooks.actions!.createTrip({ name: 'Early' }));
    await new Promise(resolve => setTimeout(resolve, 200));
    auth.walletsReady = true;
    auth.wallets = wallets;
    rerender(<Harness into={hooks} />);
    await waitFor(async () => expect((await remoteTrips()).map(t => t.name)).toEqual(['Early']));
    expect(createLocalTripStore().getSnapshot()).toEqual([]);
    expect(calls.filter(c => c === 'POST /api/geodb-auth/siwe/start')).toHaveLength(1);
    expect(hooks.actions!.error).toBeNull();
  });
});
