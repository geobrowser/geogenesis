// @vitest-environment node
import { privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';

import { TRIPS_ACTIONS, relayConfig } from '~/core/relay/config';
import { RelayAuthError } from '~/core/relay/relay-sessions';
import { type RelayRuntime, buildRuntime } from '~/core/relay/runtime';
import { AGENT_MODE, fakeRelayRuntime, memoryJar, testConfig } from '~/core/relay/testing/fixtures';

import type { TravelTripItem } from '../trip-model';
import { RelayTripsRepository } from './relay-trips-repository';
import { fakeCodec, fakeReader } from './testing/fake-trips';

const alice = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const bob = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
const TRIP = '9a8b7c6d5e4f4a3b8c2d1e0f9a8b7c6d';
const OTHER = '1a2b3c4d5e6f4a7b8c9d0e1f2a3b4c5d';
const ROOT = '0'.repeat(32);
const HOUR = 60 * 60_000;

const KYOTO: TravelTripItem = {
  id: 'b5250bbb4a0e4e64adec68a71b29fb32',
  spaceId: '175df800eba94814a18942ac6cfa95bb',
  name: 'Kyoto',
  kind: 'destination',
  category: 'destination',
  imageUrl: null,
  country: 'Japan',
  cityName: 'Kyoto',
  neighborhood: null,
  coordinates: null,
  priceTier: null,
  michelinStars: null,
  bestTimeToVisit: null,
  addedAt: '2026-12-09T00:00:00.000Z',
};

/** A fake Relay and clock, with an `agent`-mode runtime and, on the same Relay, a `signer`-mode one. */
function stack() {
  const clock = { offset: 0 };
  const now = () => Date.now() + clock.offset;
  const { relay, runtime } = fakeRelayRuntime(AGENT_MODE, now);
  const signerRuntime = buildRuntime(testConfig(), relay.fetch, now);
  const reader = fakeReader(relay);
  /** A browser of Alice's, signed in through `rt`; `request()` is one route request's repository. */
  async function device(rt: RelayRuntime = runtime) {
    const jar = memoryJar();
    await signIn(rt, jar);
    const request = async () => {
      const session = await rt.sessions.session(jar, alice.address);
      return new RelayTripsRepository({
        client: rt.client,
        access: await rt.access(session),
        reader,
        codec: fakeCodec,
        session,
        rememberWorkspace: workspace => rt.sessions.rememberWorkspace(jar, session, workspace),
        signedOut: () => rt.sessions.endSession(jar, session.value.account, 'refused'),
      });
    };
    return { jar, request, signIn: () => signIn(rt, jar) };
  }
  return { relay, runtime, signerRuntime, clock, device };
}

async function signIn(rt: RelayRuntime, jar: ReturnType<typeof memoryJar>) {
  const { message } = await rt.sessions.start(jar, alice.address, alice.address, 8453);
  await rt.sessions.verify(jar, alice.address, await alice.signMessage({ message }));
}

const names = async (request: () => Promise<RelayTripsRepository>) => {
  const listed = await (await request()).list();
  if (!listed.ok) throw listed.error;
  return listed.value.map(trip => trip.name).sort();
};

describe('agent write path (testing only)', () => {
  it('the first sign-in enrols the person’s agent and delegates to it for an hour over the community root', async () => {
    const { relay, runtime, device } = stack();
    const { jar } = await device();
    const [[agentId, agent]] = [...relay.agents.entries()];
    const session = await runtime.sessions.session(jar, alice.address);
    const person = session.credentials.subjectId;
    expect(agent!.owner).toBe(person);
    expect(agent!.kid).toMatch(new RegExp(`^trips-${person}-[0-9a-f]{8}$`));
    const [[delegationId, delegation]] = [...relay.delegations.entries()];
    expect(delegation).toMatchObject({ grantor: person, grantee: agentId, resources: [ROOT], revoked: false });
    expect(delegation!.actions).toEqual([...TRIPS_ACTIONS]);
    expect(delegation!.expiresAt! - Date.now()).toBeGreaterThan(HOUR - 60_000);
    expect(delegation!.expiresAt! - Date.now()).toBeLessThanOrEqual(HOUR);
    expect(session.value.account?.agent).toEqual({
      agent: agentId,
      delegation: delegationId,
      expiresAt: delegation!.expiresAt,
    });
  });

  it('writes as the agent, with no service token, and a second device reuses the agent and its delegation', async () => {
    const { relay, device } = stack();
    const first = await device();
    expect((await (await first.request()).create({ id: TRIP, name: 'Kyoto', items: [KYOTO] })).ok).toBe(true);
    const second = await device();
    expect(await names(second.request)).toEqual(['Kyoto']);
    expect((await (await second.request()).create({ id: OTHER, name: 'Osaka' })).ok).toBe(true);
    expect(await names(first.request)).toEqual(['Kyoto', 'Osaka']);
    expect(relay.agents.size).toBe(1);
    expect(relay.delegations.size).toBe(1);
    expect(relay.workspaceCount()).toBe(1);
    // The fake refuses an agent's write that carries a service token or another key's proof.
    expect(relay.calls.some(c => c.path === '/v1/auth/services/assert')).toBe(true);
  });

  it('keys the workspace by the person, so both write paths find the same "My trips"', async () => {
    const { relay, signerRuntime, device } = stack();
    const viaSigner = await device(signerRuntime);
    expect((await (await viaSigner.request()).create({ id: TRIP, name: 'Kyoto' })).ok).toBe(true);
    const viaAgent = await device();
    expect((await (await viaAgent.request()).create({ id: OTHER, name: 'Osaka' })).ok).toBe(true);
    expect(relay.workspaceCount()).toBe(1);
    expect(await names(viaSigner.request)).toEqual(['Kyoto', 'Osaka']);
  });

  it('links the agent key before its first write to a workspace it did not provision, once', async () => {
    const { relay, signerRuntime, device } = stack();
    const viaSigner = await device(signerRuntime);
    expect((await (await viaSigner.request()).create({ id: TRIP, name: 'Kyoto' })).ok).toBe(true);
    const viaAgent = await device();
    const before = relay.calls.length;
    expect((await (await viaAgent.request()).rename(TRIP, 'Kyōto')).ok).toBe(true);
    expect((await (await viaAgent.request()).rename(TRIP, 'Kyoto')).ok).toBe(true);
    const knowledge = relay.calls
      .slice(before)
      .map(c => c.path)
      .filter(path => path === '/v1/knowledge/write' || path === '/v1/knowledge/link');
    // The first write is refused (identity_link), the key is linked, the write runs again; the next goes straight through.
    expect(knowledge).toEqual([
      '/v1/knowledge/write',
      '/v1/knowledge/link',
      '/v1/knowledge/write',
      '/v1/knowledge/write',
    ]);
  });

  it('an ended delegation asks for a fresh sign-in, which makes a new one', async () => {
    const { relay, runtime, clock, device } = stack();
    const phone = await device();
    expect((await (await phone.request()).create({ id: TRIP, name: 'Kyoto' })).ok).toBe(true);
    clock.offset = HOUR;
    expect(await runtime.sessions.status(phone.jar, alice.address)).toEqual({ signedIn: false });
    await expect(phone.request()).rejects.toMatchObject({ code: 'sign_in_required' });
    await phone.signIn();
    expect(await names(phone.request)).toEqual(['Kyoto']);
    expect(relay.agents.size).toBe(1);
    expect(relay.delegations.size).toBe(2);
  });

  it('sign-out revokes the delegation; another device then needs a fresh sign-in', async () => {
    const { relay, runtime, device } = stack();
    const laptop = await device();
    const phone = await device();
    expect((await (await phone.request()).create({ id: TRIP, name: 'Kyoto' })).ok).toBe(true);
    expect(await runtime.sessions.signOut(laptop.jar)).toEqual({ revoked: true });
    expect([...relay.delegations.values()].map(d => d.revoked)).toEqual([true]);
    const refused = await (await phone.request()).list();
    expect(refused.ok ? null : refused.error.code).toBe('sign_in_required');
    await phone.signIn();
    expect(await names(phone.request)).toEqual(['Kyoto']);
    expect(relay.delegations.size).toBe(2);
  });

  it('a delegated session cannot enrol or delegate', async () => {
    const { runtime, device } = stack();
    const phone = await device();
    const { credentials } = await runtime.access(await runtime.sessions.session(phone.jar, alice.address));
    await expect(runtime.client.listAgents(credentials)).rejects.toMatchObject({ field: 'delegationChain' });
  });

  it('a first sign-in Relay holds stale cannot set the agent up, and leaves no session', async () => {
    const { relay, runtime } = stack();
    relay.stepUpMs = -1;
    const jar = memoryJar();
    const { message } = await runtime.sessions.start(jar, alice.address, alice.address, 8453);
    await expect(
      runtime.sessions.verify(jar, alice.address, await alice.signMessage({ message }))
    ).rejects.toMatchObject({ code: 'reauthentication_required' });
    expect(relay.agents.size).toBe(0);
    expect(relay.delegations.size).toBe(0);
    expect(await runtime.sessions.status(jar, alice.address)).toEqual({ signedIn: false });
  });

  it('without an agent in the session (one made in signer mode), asks for a fresh sign-in', async () => {
    const { runtime, signerRuntime } = stack();
    const jar = memoryJar();
    await signIn(signerRuntime, jar);
    await expect(runtime.sessions.session(jar, alice.address)).rejects.toBeInstanceOf(RelayAuthError);
  });
});

describe('ending an agent-mode session revokes its delegation', () => {
  const liveDelegations = (relay: ReturnType<typeof stack>['relay']) =>
    [...relay.delegations.values()].filter(d => !d.revoked).length;

  it('an idle sign-out refreshes the expired person token, then revokes the delegation and the session', async () => {
    const { relay, runtime, clock, device } = stack();
    const laptop = await device();
    const { credentials } = await runtime.sessions.session(laptop.jar, alice.address);
    clock.offset = 30 * 60_000; // the person's access token (15 minutes) has ended; the delegation has not
    expect(await runtime.sessions.signOut(laptop.jar)).toEqual({ revoked: true });
    expect(liveDelegations(relay)).toBe(0);
    expect(relay.calls.map(c => c.path)).toContain('/v1/auth/sessions/refresh');
    await expect(runtime.client.verify(credentials)).rejects.toMatchObject({ status: 401 });
  });

  it('an account switch on this browser ends the old account’s delegation', async () => {
    const { relay, runtime, device } = stack();
    const laptop = await device();
    expect(liveDelegations(relay)).toBe(1);
    await expect(runtime.sessions.session(laptop.jar, bob.address)).rejects.toMatchObject({ code: 'account_changed' });
    expect(liveDelegations(relay)).toBe(0);
    expect(laptop.jar.values.size).toBe(0);
  });

  it('a sign-in started over a live cookie revokes the delegation and the session it held', async () => {
    const { relay, runtime, device } = stack();
    const laptop = await device();
    const { credentials } = await runtime.sessions.session(laptop.jar, alice.address);
    await runtime.sessions.start(laptop.jar, alice.address, alice.address, 8453);
    expect(liveDelegations(relay)).toBe(0);
    await expect(runtime.client.verify(credentials)).rejects.toMatchObject({ status: 401 });
  });

  it('a 401 from Relay during a trips request ends the session and its delegation', async () => {
    const { relay, device } = stack();
    const laptop = await device();
    expect((await (await laptop.request()).create({ id: TRIP, name: 'Kyoto' })).ok).toBe(true);
    relay.inject('/v1/knowledge/read-grant', 401, { error: 'invalid_credential' });
    const listed = await (await laptop.request()).list();
    expect(listed.ok ? null : listed.error.code).toBe('sign_in_required');
    expect(liveDelegations(relay)).toBe(0);
    expect(laptop.jar.values.size).toBe(0);
  });
});

describe('RELAY_WRITE_PATH', () => {
  const base = {
    RELAY_ISSUER: 'https://relay.geobrowser.io',
    RELAY_WEB_ORIGIN: 'https://www.geobrowser.io',
    RELAY_COMMUNITY_ID: 'geo',
    RELAY_APP_ID: 'geo.browser',
    RELAY_ACTIONS: JSON.stringify(TRIPS_ACTIONS),
    RELAY_SESSION_KEY: 'ab'.repeat(32),
    GEODB_NODE_WS_URL: 'wss://geodb.geobrowser.io/',
    GEODB_NODE_PIN: 'cd'.repeat(32),
  };

  it('agent mode needs only the master seed, and defaults delegations to an hour', () => {
    const config = relayConfig({ ...base, RELAY_WRITE_PATH: 'agent', RELAY_AGENT_MASTER_SEED: 'ef'.repeat(32) })!;
    expect(config.writePath).toBe('agent');
    expect(config.signer).toBeNull();
    expect(config.agent?.delegationMinutes).toBe(60);
  });

  it.each([
    [{ RELAY_WRITE_PATH: 'agent' }, 'RELAY_AGENT_MASTER_SEED'],
    [{ RELAY_WRITE_PATH: 'agent', RELAY_AGENT_MASTER_SEED: 'short' }, 'RELAY_AGENT_MASTER_SEED'],
    [
      { RELAY_WRITE_PATH: 'agent', RELAY_AGENT_MASTER_SEED: 'ef'.repeat(32), RELAY_AGENT_DELEGATION_MINUTES: '0' },
      'MINUTES',
    ],
    [
      { RELAY_WRITE_PATH: 'agent', RELAY_AGENT_MASTER_SEED: 'ef'.repeat(32), RELAY_AGENT_DELEGATION_MINUTES: '1441' },
      'MINUTES',
    ],
    [
      { RELAY_WRITE_PATH: 'agent', RELAY_AGENT_MASTER_SEED: 'ef'.repeat(32), RELAY_AGENT_DELEGATION_MINUTES: '1h' },
      'MINUTES',
    ],
    [{ RELAY_WRITE_PATH: 'other' }, 'RELAY_WRITE_PATH'],
    [{}, 'RELAY_SIGNER_SUBJECT'],
  ])('refuses %j', (extra, named) => {
    expect(() => relayConfig({ ...base, ...extra })).toThrow(named);
  });

  it('refuses agent mode in Vercel production, with no override; signer mode and previews are unaffected', () => {
    const agent = { ...base, RELAY_WRITE_PATH: 'agent', RELAY_AGENT_MASTER_SEED: 'ef'.repeat(32) };
    expect(() => relayConfig({ ...agent, VERCEL_ENV: 'production' })).toThrow('RELAY_WRITE_PATH');
    expect(relayConfig({ ...agent, VERCEL_ENV: 'preview' })?.writePath).toBe('agent');
    const signer = {
      ...base,
      VERCEL_ENV: 'production',
      RELAY_SIGNER_SUBJECT: '0f3c1b2a9d8e4c7ba6f5e4d3c2b1a090',
      RELAY_SIGNER_KID: 'web-signer',
      RELAY_SIGNER_SEED: '12'.repeat(32),
    };
    expect(relayConfig(signer)?.writePath).toBe('signer');
  });

  it('takes a delegation length from 1 minute to a day', () => {
    for (const minutes of ['1', '1440']) {
      const config = relayConfig({
        ...base,
        RELAY_WRITE_PATH: 'agent',
        RELAY_AGENT_MASTER_SEED: 'ef'.repeat(32),
        RELAY_AGENT_DELEGATION_MINUTES: minutes,
      })!;
      expect(config.agent?.delegationMinutes).toBe(Number(minutes));
    }
  });
});
