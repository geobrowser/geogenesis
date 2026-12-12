// @vitest-environment node
import { privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';

import { RelayNotConfigured, relayConfig } from './config';
import { RelayAuthError } from './relay-sessions';
import { SessionCookieCodec } from './session-cookie';
import { fakeRelayRuntime, memoryJar, testConfig } from './testing/fixtures';

const alice = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const bob = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');

async function signIn(setup = fakeRelayRuntime(), account = alice, jar = memoryJar()) {
  const { runtime } = setup;
  const { message } = await runtime.sessions.start(jar, account.address, account.address, 8453);
  const signature = await account.signMessage({ message });
  await runtime.sessions.verify(jar, account.address, signature);
  return { ...setup, jar };
}

describe('relayConfig', () => {
  const env = {
    RELAY_ISSUER: 'https://relay.geobrowser.io',
    RELAY_COMMUNITY_ID: 'geo',
    RELAY_APP_ID: 'geo.genesis',
    RELAY_ACTIONS: '["knowledge.read","knowledge.write","knowledge.create"]',
    RELAY_WEB_ORIGIN: 'https://www.geobrowser.io',
    RELAY_SESSION_KEY: 'ab'.repeat(32),
    RELAY_SIGNER_SUBJECT: '0f3c1b2a-9d8e-4c7b-a6f5-e4d3c2b1a090',
    RELAY_SIGNER_KID: 'geo-genesis-signer',
    RELAY_SIGNER_SEED: 'cd'.repeat(32),
    GEODB_NODE_WS_URL: 'wss://tables.geobrowser.io/geodb/',
    GEODB_NODE_PIN: 'ef'.repeat(32),
  };

  it('is off without RELAY_ISSUER, whatever else is set', () => {
    expect(relayConfig({ ...env, RELAY_ISSUER: undefined })).toBeNull();
  });

  it('reads a full configuration, defaulting the SIWE chains to 1 and 8453', () => {
    const config = relayConfig(env)!;
    expect(config.siweChains).toEqual([1, 8453]);
    expect(config.signer.subject).toBe('0f3c1b2a9d8e4c7ba6f5e4d3c2b1a090');
    expect(config.apiOrigin).toBe('https://relay.geobrowser.io');
  });

  it.each([
    ['RELAY_SESSION_KEY', 'short'],
    ['RELAY_SIGNER_SEED', undefined],
    ['RELAY_WEB_ORIGIN', 'http://www.geobrowser.io'],
    ['RELAY_ACTIONS', '[]'],
    ['RELAY_ACTIONS', '["knowledge.read","knowledge.write"]'],
    ['GEODB_NODE_WS_URL', 'https://tables.geobrowser.io/geodb/'],
    ['GEODB_NODE_PIN', 'nope'],
    ['RELAY_SIWE_CHAINS', '["base"]'],
  ])('refuses a partial configuration (%s)', (name, value) => {
    expect(() => relayConfig({ ...env, [name]: value })).toThrow(RelayNotConfigured);
  });
});

describe('session cookie', () => {
  const config = testConfig();
  const codec = new SessionCookieCodec(config.sessionKey, config);
  const value = { v: 1 as const, geoWallet: alice.address, ceremony: null, account: null };

  it('opens what it sealed, before its expiry only', () => {
    const token = codec.seal(value, 2_000);
    expect(codec.open(token, 1_000)?.value).toEqual(value);
    expect(codec.open(token, 2_000)).toBeNull();
  });

  it('refuses a tampered cookie, a changed expiry and another deployment’s cookie', () => {
    const token = codec.seal(value, 2_000);
    const flipped = token.slice(0, -2) + (token.endsWith('A') ? 'BA' : 'AA');
    expect(codec.open(flipped, 1_000)).toBeNull();
    expect(codec.open(token.replace('v1.2000.', 'v1.9000.'), 1_000)).toBeNull();
    const other = new SessionCookieCodec(config.sessionKey, { ...config, appId: 'geo.other' });
    expect(other.open(token, 1_000)).toBeNull();
    expect(codec.cookieName).toBe('__Host-geo_relay');
  });
});

describe('RelaySessions', () => {
  it('signs in with the Geo account’s wallet through SIWE and sets an HttpOnly cookie', async () => {
    const { runtime, jar, relay } = await signIn();
    expect(await runtime.sessions.status(jar, alice.address)).toEqual({ signedIn: true });
    const [name] = [...jar.values.keys()];
    expect(name).toBe('__Host-geo_relay');
    expect(jar.options.get(name!)).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
    expect(relay.calls.map(c => c.path)).toEqual([
      '/v1/auth/siwe/challenge',
      '/v1/auth/siwe/verify',
      '/v1/auth/session',
    ]);
    const session = await runtime.sessions.session(jar, alice.address);
    expect(session.credentials.subjectId).toMatch(/^[0-9a-f]{32}$/);
  });

  it('refuses a SIWE message that is not for this app before the wallet signs it', async () => {
    const { runtime, relay } = fakeRelayRuntime();
    relay.inject('/v1/auth/siwe/challenge', 200, {
      ceremonyId: 'c1',
      expiresAt: Date.now() + 60_000,
      message: 'evil.test wants you to sign in with your Ethereum account:\n' + alice.address,
    });
    await expect(runtime.sessions.start(memoryJar(), alice.address, alice.address, 8453)).rejects.toMatchObject({
      code: 'message_refused',
    });
  });

  it('revokes a live session at Relay before starting another', async () => {
    const { runtime, jar, relay } = await signIn();
    const old = (await runtime.sessions.session(jar, alice.address)).credentials;
    await runtime.sessions.start(jar, alice.address, alice.address, 8453);
    expect(relay.calls.some(c => c.path === '/v1/auth/sessions/revoke')).toBe(true);
    await expect(runtime.client.verify(old)).rejects.toMatchObject({ status: 401 });
  });

  it('ends a session too large for the cookie with a clear refusal, not a crash', async () => {
    const setup = fakeRelayRuntime();
    setup.relay.tokenPadding = 6_000;
    await expect(signIn(setup)).rejects.toMatchObject({ code: 'session_too_large' });
    expect(setup.relay.calls.at(-1)?.path).toBe('/v1/auth/sessions/revoke');
  });

  it('refuses to sign in as another wallet than the Geo account’s, or on a chain Relay does not admit', async () => {
    const { runtime } = fakeRelayRuntime();
    const jar = memoryJar();
    await expect(runtime.sessions.start(jar, alice.address, bob.address, 8453)).rejects.toMatchObject({
      code: 'wallet_mismatch',
    });
    await expect(runtime.sessions.start(jar, alice.address, alice.address, 55516)).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(runtime.sessions.start(jar, null, alice.address, 8453)).rejects.toMatchObject({
      code: 'geo_sign_in_required',
    });
  });

  it('refuses a signature from another key, and spends the ceremony', async () => {
    const { runtime } = fakeRelayRuntime();
    const jar = memoryJar();
    const { message } = await runtime.sessions.start(jar, alice.address, alice.address, 1);
    await expect(
      runtime.sessions.verify(jar, alice.address, await bob.signMessage({ message }))
    ).rejects.toBeInstanceOf(RelayAuthError);
    await expect(
      runtime.sessions.verify(jar, alice.address, await alice.signMessage({ message }))
    ).rejects.toMatchObject({
      code: 'sign_in_required',
    });
  });

  it('clears the session when another Geo account is signed in', async () => {
    const { runtime, jar } = await signIn();
    await expect(runtime.sessions.session(jar, bob.address)).rejects.toMatchObject({ code: 'account_changed' });
    expect(jar.values.size).toBe(0);
    expect(await runtime.sessions.status(jar, alice.address)).toEqual({ signedIn: false });
  });

  it('treats a signed-out Geo account as no session', async () => {
    const { runtime, jar } = await signIn();
    expect(await runtime.sessions.status(jar, null)).toEqual({ signedIn: false });
    expect(jar.values.size).toBe(0);
  });

  it('refreshes an access token near its end; a lost rotation keeps the cookie, a refusal signs out', async () => {
    let now = Date.now();
    const setup = fakeRelayRuntime();
    const { buildRuntime } = await import('./runtime');
    const runtime = buildRuntime(setup.config, setup.relay.fetch, () => now);
    const { jar } = await signIn({ ...setup, runtime });
    const before = (await runtime.sessions.session(jar, alice.address)).credentials;
    now = before.expiresAt - 10_000;
    const after = (await runtime.sessions.session(jar, alice.address)).credentials;
    expect(after.accessToken).not.toBe(before.accessToken);
    expect(after.familyId).toBe(before.familyId);
    now = after.expiresAt - 10_000;
    // A 401 may be a concurrent request's rotation winning: keep the cookie and ask for a retry.
    setup.relay.inject('/v1/auth/sessions/refresh', 401, { error: 'invalid_credential' });
    await expect(runtime.sessions.session(jar, alice.address)).rejects.toMatchObject({ code: 'session_stale' });
    expect(jar.values.size).toBe(1);
    // Other refusals end it.
    setup.relay.inject('/v1/auth/sessions/refresh', 403, { error: 'forbidden_action' });
    await expect(runtime.sessions.session(jar, alice.address)).rejects.toMatchObject({ code: 'sign_in_required' });
    expect(jar.values.size).toBe(0);
  });

  it('signs out: cookie first, then Relay’s revoke, reporting when Relay could not confirm', async () => {
    const { runtime, jar, relay } = await signIn();
    const credentials = (await runtime.sessions.session(jar, alice.address)).credentials;
    expect(await runtime.sessions.signOut(jar)).toEqual({ revoked: true });
    expect(jar.values.size).toBe(0);
    // A `__Host-` cookie only clears with the attributes it was set with.
    expect(jar.options.get('__Host-geo_relay')).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
    await expect(runtime.client.verify(credentials)).rejects.toMatchObject({ status: 401 });

    const again = await signIn(fakeRelayRuntime());
    again.relay.down = true;
    expect(await again.runtime.sessions.signOut(again.jar)).toEqual({ revoked: false });
    expect(again.jar.values.size).toBe(0);
    expect(relay.calls.at(-1)?.path).toBe('/v1/auth/session');
  });

  it('an idle sign-out refreshes the ended access token, then revokes the session', async () => {
    let offset = 0;
    const setup = fakeRelayRuntime({}, () => Date.now() + offset);
    const { runtime, jar, relay } = await signIn(setup);
    const { credentials } = await runtime.sessions.session(jar, alice.address);
    offset = 30 * 60_000; // past the 15-minute access token
    expect(await runtime.sessions.signOut(jar)).toEqual({ revoked: true });
    expect(relay.calls.map(c => c.path)).toContain('/v1/auth/sessions/refresh');
    expect(relay.calls.at(-1)?.path).toBe('/v1/auth/sessions/revoke');
    await expect(runtime.client.verify(credentials)).rejects.toMatchObject({ status: 401 });
  });

  it('an account switch on this browser revokes the old account’s session', async () => {
    const { runtime, jar } = await signIn();
    const { credentials } = await runtime.sessions.session(jar, alice.address);
    await expect(runtime.sessions.session(jar, bob.address)).rejects.toMatchObject({ code: 'account_changed' });
    expect(jar.values.size).toBe(0);
    await expect(runtime.client.verify(credentials)).rejects.toMatchObject({ status: 401 });
  });
});
