// @vitest-environment node
import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RelayNotConfigured } from '~/core/relay/config';
import type { RelayRuntime } from '~/core/relay/runtime';
import { fakeRelayRuntime, memoryJar } from '~/core/relay/testing/fixtures';
import type { CookieJar } from '~/core/relay/relay-sessions';
import { RelayTripsRepository } from '~/core/templates/spaces/travel/trips/workspace/relay-trips-repository';
import { fakeCodec, fakeReader } from '~/core/templates/spaces/travel/trips/workspace/testing/fake-trips';

const state = vi.hoisted(() => ({
  runtime: null as unknown,
  throwConfig: false,
  jar: null as unknown,
  geoWallet: null as string | null,
  relay: null as unknown,
}));

vi.mock('~/core/relay/runtime', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/relay/runtime')>()),
  relayRuntime: () => {
    if (state.throwConfig) throw new RelayNotConfigured('RELAY_SESSION_KEY');
    return state.runtime;
  },
}));
vi.mock('~/core/relay/next-cookies', () => ({
  requestCookies: async () => ({ jar: state.jar, geoWallet: state.geoWallet }),
}));
vi.mock('~/core/templates/spaces/travel/trips/workspace/relay-trips-runtime', () => ({
  relayTripsFor: async (runtime: RelayRuntime, jar: CookieJar, geoWallet: string | null) => {
    const session = await runtime.sessions.session(jar, geoWallet);
    return new RelayTripsRepository({
      client: runtime.client,
      access: await runtime.access(session),
      reader: fakeReader(state.relay as never),
      codec: fakeCodec,
      session,
      rememberWorkspace: workspace => runtime.sessions.rememberWorkspace(jar, session, workspace),
      signedOut: () => runtime.sessions.endSession(jar, session.value.account, 'refused'),
    });
  },
}));

const { GET: session } = await import('../session/route');
const { POST: start } = await import('../siwe/start/route');
const { POST: verify } = await import('../siwe/verify/route');
const { POST: signOut } = await import('../sign-out/route');
const trips = await import('../../travel/trips/route');

const alice = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const TRIP = '9a8b7c6d5e4f4a3b8c2d1e0f9a8b7c6d';

function call(url: string, body?: unknown, origin: string | null = 'https://geo.test') {
  const headers = new Headers({ host: 'geo.test' });
  if (origin) headers.set('origin', origin);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return new Request(`https://geo.test${url}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function signIn() {
  const startReply = await start(call('/api/geodb-auth/siwe/start', { address: alice.address, chainId: 8453 }));
  const { message } = (await startReply.json()) as { message: string };
  return verify(call('/api/geodb-auth/siwe/verify', { signature: await alice.signMessage({ message }) }));
}

beforeEach(() => {
  const fixture = fakeRelayRuntime();
  state.runtime = fixture.runtime;
  state.relay = fixture.relay;
  state.throwConfig = false;
  state.jar = memoryJar();
  state.geoWallet = alice.address;
});
afterEach(() => vi.unstubAllEnvs());

describe('Relay routes', () => {
  it('stay inert while Relay is off: the session route says so, the others are 404', async () => {
    state.runtime = null;
    expect(await (await session(call('/api/geodb-auth/session'))).json()).toEqual({ enabled: false, signedIn: false, chains: [] });
    expect((await start(call('/api/geodb-auth/siwe/start', { address: alice.address, chainId: 1 }))).status).toBe(404);
    expect((await trips.GET(call('/api/travel/trips'))).status).toBe(404);
    expect((await trips.POST(call('/api/travel/trips', { op: 'delete', tripId: TRIP }))).status).toBe(404);
  });

  it('answer 503 on a partial configuration', async () => {
    state.throwConfig = true;
    const reply = await session(call('/api/geodb-auth/session'));
    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ error: 'not_configured' });
  });

  it('refuse every cross-site POST before reading it', async () => {
    for (const handler of [start, verify, signOut, trips.POST]) {
      const reply = await handler(call('/api/x', { op: 'delete' }, 'https://evil.test'));
      expect(reply.status).toBe(403);
      expect(await reply.json()).toEqual({ error: 'forbidden_origin' });
    }
    vi.stubEnv('NODE_ENV', 'production');
    expect((await signOut(call('/api/geodb-auth/sign-out', {}, null))).status).toBe(403);
  });

  it('refuse bodies with unknown keys, bad JSON or too many bytes', async () => {
    expect((await start(call('/api/geodb-auth/siwe/start', { address: alice.address, chainId: 1, extra: 1 }))).status).toBe(400);
    expect((await start(call('/api/geodb-auth/siwe/start', '{nope'))).status).toBe(400);
    expect((await verify(call('/api/geodb-auth/siwe/verify', { signature: 'x'.repeat(30_000) }))).status).toBe(400);
  });

  it('sign in, report the session, and sign out', async () => {
    expect(await (await session(call('/api/geodb-auth/session'))).json()).toEqual({ enabled: true, signedIn: false, chains: [1, 8453] });
    const verified = await signIn();
    expect(verified.status).toBe(200);
    expect(verified.headers.get('cache-control')).toBe('private, no-store');
    expect(await (await session(call('/api/geodb-auth/session'))).json()).toMatchObject({ signedIn: true });
    expect(await (await signOut(call('/api/geodb-auth/sign-out', {}))).json()).toEqual({ signedOut: true, revoked: true });
    expect(await (await session(call('/api/geodb-auth/session'))).json()).toMatchObject({ signedIn: false });
  });

  it('refuse a SIWE start without a Geo account, for another wallet, or on another chain', async () => {
    state.geoWallet = null;
    expect((await start(call('/api/geodb-auth/siwe/start', { address: alice.address, chainId: 1 }))).status).toBe(401);
    state.geoWallet = alice.address;
    const other = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
    expect((await start(call('/api/geodb-auth/siwe/start', { address: other.address, chainId: 1 }))).status).toBe(403);
    expect((await start(call('/api/geodb-auth/siwe/start', { address: alice.address, chainId: 55516 }))).status).toBe(400);
  });
});

describe('trips route', () => {
  it('is 401 before Relay sign-in', async () => {
    const reply = await trips.GET(call('/api/travel/trips'));
    expect(reply.status).toBe(401);
    expect(await reply.json()).toEqual({ error: 'sign_in_required' });
  });

  it('creates, lists, adds, removes, renames and deletes', async () => {
    await signIn();
    const item = {
      id: 'b5250bbb4a0e4e64adec68a71b29fb32',
      spaceId: '175df800eba94814a18942ac6cfa95bb',
      name: 'Colosseum',
      kind: 'attraction',
      category: 'attraction',
      imageUrl: null,
      country: 'Italy',
      cityName: 'Rome',
      neighborhood: null,
      coordinates: null,
      priceTier: null,
      michelinStars: null,
      bestTimeToVisit: null,
      addedAt: '2026-12-08T00:00:00.000Z',
    };
    const created = await trips.POST(call('/api/travel/trips', { op: 'create', tripId: TRIP, name: 'Rome', item }));
    expect(created.status).toBe(200);
    expect(await created.json()).toMatchObject({ trip: { id: TRIP, name: 'Rome', items: [{ name: 'Colosseum' }] } });
    expect((await trips.POST(call('/api/travel/trips', { op: 'rename', tripId: TRIP, name: 'Roma' }))).status).toBe(200);
    expect((await trips.POST(call('/api/travel/trips', { op: 'removeItem', tripId: TRIP, itemId: item.id }))).status).toBe(200);
    expect(await (await trips.GET(call('/api/travel/trips'))).json()).toEqual({
      trips: [expect.objectContaining({ id: TRIP, name: 'Roma', items: [] })],
    });
    expect((await trips.POST(call('/api/travel/trips', { op: 'delete', tripId: TRIP }))).status).toBe(200);
    expect(await (await trips.GET(call('/api/travel/trips'))).json()).toEqual({ trips: [] });
  });

  it('answers typed errors', async () => {
    await signIn();
    expect(await (await trips.POST(call('/api/travel/trips', { op: 'fly', tripId: TRIP }))).json()).toEqual({ error: 'invalid' });
    expect(await (await trips.POST(call('/api/travel/trips', { op: 'addItem', tripId: TRIP, item: { id: 1 } }))).json()).toEqual({
      error: 'invalid',
    });
    const missing = await trips.POST(call('/api/travel/trips', { op: 'rename', tripId: TRIP, name: 'x' }));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'not_found' });
  });

  it('answers account_changed and drops the session when the Geo account switched', async () => {
    await signIn();
    state.geoWallet = '0x000000000000000000000000000000000000dEaD';
    const reply = await trips.GET(call('/api/travel/trips'));
    expect(reply.status).toBe(409);
    expect(await reply.json()).toEqual({ error: 'account_changed' });
    state.geoWallet = alice.address;
    expect((await trips.GET(call('/api/travel/trips'))).status).toBe(401);
  });
});
