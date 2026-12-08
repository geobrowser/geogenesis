import { afterEach, describe, expect, it, vi } from 'vitest';

import { LOCAL_TRIPS_STORAGE_KEY, LocalTripsRepository, createLocalTripStore } from './local-trips-repository';
import { RELAY_SESSION_HINT, fetchRelaySession, signOutOfRelay, siweChainFor } from './relay-sign-in';
import { RemoteTripsRepository } from './remote-trips-repository';
import type { TravelTripItem } from './trip-model';

const PLACE = {
  spaceId: '175df800eba94814a18942ac6cfa95bb',
  name: 'Place',
  kind: 'attraction',
  category: 'attraction',
  imageUrl: null,
  country: null,
  cityName: null,
  neighborhood: null,
  coordinates: null,
  priceTier: null,
  michelinStars: null,
  bestTimeToVisit: null,
  addedAt: '2026-12-08T00:00:00.000Z',
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

afterEach(() => window.localStorage.removeItem(RELAY_SESSION_HINT));

describe('relay sign-in helpers', () => {
  it('signs SIWE on Base when Relay admits it, else the first admitted chain', () => {
    expect(siweChainFor([1, 8453])).toBe(8453);
    expect(siweChainFor([1])).toBe(1);
    expect(siweChainFor([])).toBeNull();
  });

  it('reads Relay off from a failed session route', async () => {
    expect(await fetchRelaySession(async () => json(500, {}))).toEqual({ enabled: false, signedIn: false, chains: [] });
  });

  it('calls sign-out only when this browser may hold a Relay session', async () => {
    const send = vi.fn(async () => json(200, { signedOut: true }));
    await signOutOfRelay(send);
    expect(send).not.toHaveBeenCalled();
    window.localStorage.setItem(RELAY_SESSION_HINT, '1');
    await signOutOfRelay(send);
    expect(send).toHaveBeenCalledWith(
      '/api/geodb-auth/sign-out',
      expect.objectContaining({ method: 'POST', keepalive: true })
    );
    expect(window.localStorage.getItem(RELAY_SESSION_HINT)).toBeNull();
  });
});

describe('LocalTripsRepository', () => {
  it('creates a trip with a whole place list', async () => {
    const store = createLocalTripStore();
    store.reset();
    const repo = new LocalTripsRepository(store);
    const place = (id: string) => ({ ...PLACE, id }) as TravelTripItem;
    const ids = ['a'.repeat(32), 'b'.repeat(32)];
    const created = await repo.create({ id: 'trip_list0001', name: 'List', items: ids.map(place) });
    expect(created.ok && created.value.items.map(i => i.id)).toEqual(ids);
    store.reset();
  });

  it('keeps fields it does not use, such as prototype dates and notes, through later writes', async () => {
    const store = createLocalTripStore();
    store.reset();
    const stored = {
      id: 'trip_dated001',
      name: 'Dated',
      createdAt: 'a',
      updatedAt: 'a',
      items: [],
      dates: 'May',
      notes: 'Bring a hat',
    };
    window.localStorage.setItem(LOCAL_TRIPS_STORAGE_KEY, JSON.stringify([stored]));
    const repo = new LocalTripsRepository(store);
    expect((await repo.rename('trip_dated001', 'Renamed')).ok).toBe(true);
    expect((await repo.addItem('trip_dated001', { ...PLACE, id: 'a'.repeat(32) } as TravelTripItem)).ok).toBe(true);
    const [kept] = JSON.parse(window.localStorage.getItem(LOCAL_TRIPS_STORAGE_KEY)!);
    expect(kept).toMatchObject({ name: 'Renamed', dates: 'May', notes: 'Bring a hat' });
    store.reset();
  });
});

describe('RemoteTripsRepository', () => {
  it.each([
    [json(401, { error: 'sign_in_required' }), 'sign_in_required'],
    [json(401, { error: 'geo_sign_in_required' }), 'sign_in_required'],
    [json(409, { error: 'account_changed' }), 'account_changed'],
    [json(404, { error: 'not_enabled' }), 'unavailable'],
    [json(422, { error: 'refused' }), 'refused'],
    [new Response('<html>', { status: 502 }), 'unavailable'],
  ])('maps the route’s answer to a typed error', async (response, code) => {
    const repo = new RemoteTripsRepository(async () => response);
    expect(await repo.rename('9a8b7c6d5e4f4a3b8c2d1e0f9a8b7c6d', 'x')).toMatchObject({ ok: false, error: { code } });
  });

  it('retries once when a concurrent request rotated the session, then asks for sign-in', async () => {
    const stale = () => json(409, { error: 'session_stale' });
    const once = vi
      .fn()
      .mockImplementationOnce(async () => stale())
      .mockImplementation(async () => json(200, { trips: [] }));
    expect(await new RemoteTripsRepository(once).list()).toEqual({ ok: true, value: [] });
    expect(once).toHaveBeenCalledTimes(2);
    const always = vi.fn(async () => stale());
    expect(await new RemoteTripsRepository(always).list()).toMatchObject({
      ok: false,
      error: { code: 'sign_in_required' },
    });
    expect(always).toHaveBeenCalledTimes(2);
  });

  it('answers unavailable when the network fails', async () => {
    const repo = new RemoteTripsRepository(async () => {
      throw new TypeError('offline');
    });
    expect(await repo.list()).toMatchObject({ ok: false, error: { code: 'unavailable' } });
  });
});
