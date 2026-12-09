import { type RelayConfig, TRIPS_ACTIONS } from '../config';
import type { CookieJar, CookieOptions } from '../relay-sessions';
import { buildRuntime } from '../runtime';
import { FakeRelay } from './fake-relay';
import { keyFromSeed } from '~/vendor/relay-service/keys';

export const SIGNER_SEED = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
export const SIGNER_SUBJECT = '0f3c1b2a9d8e4c7ba6f5e4d3c2b1a090';
export const SIGNER_KID = 'geo-travel-signer-1';
export const AGENT_MASTER_SEED = Uint8Array.from({ length: 32 }, (_, i) => 100 + i);

/** The testing-only `agent` write path: no web signer, per-person agent keys under one-hour delegations. */
export const AGENT_MODE: Partial<RelayConfig> = {
  writePath: 'agent',
  signer: null,
  agent: { masterSeed: AGENT_MASTER_SEED, delegationMinutes: 60 },
};

export function testConfig(overrides: Partial<RelayConfig> = {}): RelayConfig {
  return {
    issuer: 'https://relay.test',
    apiOrigin: 'https://relay.test',
    communityId: 'geo',
    appId: 'geo.travel',
    actions: [...TRIPS_ACTIONS],
    webOrigin: 'https://geo.test',
    siweChains: [1, 8453],
    sessionKey: Uint8Array.from({ length: 32 }, (_, i) => 255 - i),
    writePath: 'signer',
    signer: { subject: SIGNER_SUBJECT, kid: SIGNER_KID, seed: SIGNER_SEED },
    agent: null,
    geodb: { url: 'wss://geodb.test/geodb/', nodePin: 'a'.repeat(64) },
    ...overrides,
  };
}

/**
 * A config, a fake Relay registered with the test signer, and a runtime wired to it. `now` is the
 * clock both read.
 */
export function fakeRelayRuntime(overrides: Partial<RelayConfig> = {}, now?: () => number) {
  const config = testConfig(overrides);
  const relay = new FakeRelay({
    issuer: config.issuer,
    webOrigin: config.webOrigin,
    appId: config.appId,
    communityId: config.communityId,
    chains: [...config.siweChains],
    actions: [...config.actions],
    signer: {
      subject: SIGNER_SUBJECT,
      kid: SIGNER_KID,
      publicKey: keyFromSeed(SIGNER_SEED).publicKey,
    },
    now,
  });
  return { config, relay, runtime: buildRuntime(config, relay.fetch, now) };
}

/** A cookie jar over a map, recording the options of each Set-Cookie; maxAge 0 removes. */
export function memoryJar(): CookieJar & { values: Map<string, string>; options: Map<string, CookieOptions> } {
  const values = new Map<string, string>();
  const options = new Map<string, CookieOptions>();
  return {
    values,
    options,
    get: name => (values.has(name) ? { value: values.get(name)! } : undefined),
    set: (name, value, opts) => {
      options.set(name, opts);
      if (opts.maxAge === 0) values.delete(name);
      else values.set(name, value);
    },
  };
}
