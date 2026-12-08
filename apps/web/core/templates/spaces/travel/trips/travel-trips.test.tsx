import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetTravelTripsForTests, type TravelTrip, type TravelTripItem } from '../trips-store';
import { AddToTripControl } from './add-to-trip-control';
import { CreateTripDialog } from './create-trip-dialog';
import { LOCAL_TRIPS_STORAGE_KEY, createLocalTripStore } from './local-trips-repository';
import { RELAY_SESSION_HINT } from './relay-sign-in';
import { TravelTripsTab } from './travel-trips-tab';

const auth = vi.hoisted(() => ({
  privy: { ready: true, authenticated: false, user: null as unknown },
  wallets: [] as unknown[],
}));

vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => auth.privy,
  useWallets: () => ({ ready: true, wallets: auth.wallets }),
}));

vi.mock('~/core/templates/primitives/geo-map-canvas', () => ({
  GeoMapCanvas: ({ pins }: { pins: readonly unknown[] }) => <div data-testid="trip-map">{pins.length} pins</div>,
}));

const WALLET = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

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

/** The trips routes over an in-memory list, as the signed-in server would answer. */
function fakeServer(options: { refuseWrites?: boolean; hold?: Promise<void> } = {}) {
  const remote = new Map<string, TravelTrip>();
  const state = { signedIn: false, signs: 0 };
  const calls: string[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push(`${init?.method ?? 'GET'} ${url}${body.op ? ` ${body.op}` : ''}`);
    const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status });
    if (url === '/api/geodb-auth/session') return json(200, { enabled: true, signedIn: state.signedIn, chains: [1, 8453] });
    if (url === '/api/geodb-auth/siwe/start') return json(200, { message: 'geo.test wants you to sign in', expiresAt: 0 });
    if (url === '/api/geodb-auth/siwe/verify') {
      state.signedIn = true;
      return json(200, { signedIn: true });
    }
    if (url === '/api/travel/trips' && (init?.method ?? 'GET') === 'GET') {
      return state.signedIn ? json(200, { trips: [...remote.values()] }) : json(401, { error: 'sign_in_required' });
    }
    if (url === '/api/travel/trips') {
      await options.hold;
      if (options.refuseWrites) return json(422, { error: 'refused' });
      const id = String(body.tripId);
      const now = '2026-12-08T00:00:00.000Z';
      if (body.op === 'create') {
        const items = body.item ? [body.item as TravelTripItem] : [];
        const trip = remote.get(id) ?? { id, name: String(body.name), createdAt: now, updatedAt: now, items };
        remote.set(id, trip);
        return json(200, { trip });
      }
      const trip = remote.get(id);
      if (!trip) return json(404, { error: 'not_found' });
      if (body.op === 'addItem') remote.set(id, { ...trip, items: [...trip.items, body.item as TravelTripItem] });
      if (body.op === 'removeItem') remote.set(id, { ...trip, items: trip.items.filter(i => i.id !== body.itemId) });
      if (body.op === 'rename') remote.set(id, { ...trip, name: String(body.name) });
      if (body.op === 'delete') remote.delete(id);
      return json(200, { ok: true });
    }
    return json(404, { error: 'not_found' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { remote, state, calls };
}

function signInToGeo() {
  auth.privy = {
    ready: true,
    authenticated: true,
    user: { linkedAccounts: [{ type: 'wallet', walletClientType: 'privy', chainType: 'ethereum', address: WALLET }] },
  };
  const request = vi.fn(async () => '0x' + 'ab'.repeat(65));
  auth.wallets = [{ walletClientType: 'privy', address: WALLET, getEthereumProvider: async () => ({ request }) }];
  return request;
}

describe('Travel Trips workflow', () => {
  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    auth.privy = { ready: true, authenticated: false, user: null };
    auth.wallets = [];
    resetTravelTripsForTests(queryClient);
    window.localStorage.removeItem(RELAY_SESSION_HINT);
  });

  afterEach(() => {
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
    await waitFor(() => expect(createLocalTripStore().getSnapshot().map(t => t.name)).toEqual(['Summer in Italy']));
  });

  it('adds places to a trip via AddToTripControl and shows them grouped in TravelTripsTab (signed out: this device)', async () => {
    const trip = seedLocalTrip('Dream Trip', [SAMPLE_DESTINATION]);

    const { rerender } = renderWithQuery(<AddToTripControl item={SAMPLE_RESTAURANT} variant="hero" />);

    fireEvent.click(screen.getByRole('button', { name: /Add Sukiyabashi Jiro to a trip/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Dream Trip/i }));
    expect(await screen.findByText('Saved in Dream Trip')).toBeTruthy();

    rerender(
      <TravelTripsTab selectedTripId={trip.id} onSelectTripId={vi.fn()} onOpenCreateTrip={vi.fn()} onNavigateTab={vi.fn()} />
    );

    expect(await screen.findByRole('heading', { name: 'Dream Trip' })).toBeTruthy();
    expect(screen.getByText('Amalfi Coast')).toBeTruthy();
    expect(screen.getByText('Sukiyabashi Jiro')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Restaurants & Dining/i }));
    expect(screen.getByText('Sukiyabashi Jiro')).toBeTruthy();
    expect(screen.queryByText('Amalfi Coast')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Remove Sukiyabashi Jiro/i }));
    await waitFor(() => expect(screen.queryByText('Sukiyabashi Jiro')).toBeNull());
    expect(createLocalTripStore().getSnapshot()[0]?.items.map(i => i.id)).toEqual([SAMPLE_DESTINATION.id]);
  });

  it('signs in to Relay on the first save, imports the local trips, and saves to the workspace', async () => {
    seedLocalTrip('Old trip', [SAMPLE_DESTINATION]);
    const server = fakeServer();
    const sign = signInToGeo();

    renderWithQuery(<AddToTripControl item={SAMPLE_RESTAURANT} variant="hero" />);
    fireEvent.click(screen.getByRole('button', { name: /Add Sukiyabashi Jiro to a trip/i }));
    fireEvent.change(await screen.findByPlaceholderText(/new trip/i), { target: { value: 'Tokyo' } });
    await act(async () => {
      fireEvent.submit(screen.getByPlaceholderText(/new trip/i).closest('form')!);
    });

    await waitFor(() => expect([...server.remote.values()].map(t => t.name).sort()).toEqual(['Old trip', 'Tokyo']));
    expect(sign).toHaveBeenCalledWith({ method: 'personal_sign', params: [expect.stringMatching(/^0x/), WALLET] });
    expect(server.calls).toContain('POST /api/geodb-auth/siwe/start');
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls.find(c => c[0] === '/api/geodb-auth/siwe/start')![1]!.body))).toEqual({
      address: WALLET,
      chainId: 8453,
    });
    expect(createLocalTripStore().getSnapshot()).toEqual([]);
    expect(window.localStorage.getItem(LOCAL_TRIPS_STORAGE_KEY) ?? '[]').toBe('[]');
    expect(window.localStorage.getItem(RELAY_SESSION_HINT)).toBe('1');
    await waitFor(() => expect(server.calls.filter(c => c === 'GET /api/travel/trips').length).toBeGreaterThan(0));
  });

  it('rolls an optimistic change back and shows the error when the workspace refuses it', async () => {
    let release!: () => void;
    const server = fakeServer({ refuseWrites: true, hold: new Promise<void>(resolve => (release = resolve)) });
    server.state.signedIn = true;
    server.remote.set('9a8b7c6d5e4f4a3b8c2d1e0f9a8b7c6d', {
      id: '9a8b7c6d5e4f4a3b8c2d1e0f9a8b7c6d',
      name: 'Rome',
      createdAt: 'a',
      updatedAt: 'a',
      items: [SAMPLE_DESTINATION],
    });
    signInToGeo();

    renderWithQuery(
      <TravelTripsTab
        selectedTripId="9a8b7c6d5e4f4a3b8c2d1e0f9a8b7c6d"
        onSelectTripId={vi.fn()}
        onOpenCreateTrip={vi.fn()}
        onNavigateTab={vi.fn()}
      />
    );
    expect(await screen.findByText('Amalfi Coast')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Remove Amalfi Coast/i }));
    await waitFor(() => expect(screen.queryByText('Amalfi Coast')).toBeNull());
    release();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(await screen.findByText('Amalfi Coast')).toBeTruthy();
  });

  it('shows the load error with a retry when the workspace cannot be read', async () => {
    const server = fakeServer();
    server.state.signedIn = true;
    signInToGeo();
    vi.mocked(fetch).mockImplementation(async (url: string | URL | Request) =>
      String(url) === '/api/geodb-auth/session'
        ? new Response(JSON.stringify({ enabled: true, signedIn: true, chains: [8453] }))
        : new Response(JSON.stringify({ error: 'unavailable' }), { status: 503 })
    );
    renderWithQuery(<TravelTripsTab selectedTripId={null} onSelectTripId={vi.fn()} onOpenCreateTrip={vi.fn()} onNavigateTab={vi.fn()} />);
    expect(await screen.findByText(/could not be loaded/i, {}, { timeout: 4000 })).toBeTruthy();
  });
});
