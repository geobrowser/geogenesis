import 'server-only';

import { type RelayConfig, relayConfig } from './config';
import { RelayClient } from './relay-client';
import { RelaySessions } from './relay-sessions';
import { type ServiceSignerProvider, createServiceSigner } from './service-signer';

export type RelayRuntime = {
  readonly config: RelayConfig;
  readonly client: RelayClient;
  readonly sessions: RelaySessions;
  readonly signer: ServiceSignerProvider;
};

let cached: { env: string | undefined; runtime: RelayRuntime | null } | null = null;

/**
 * The process's Relay runtime, or null while `RELAY_ISSUER` is unset. Throws `RelayNotConfigured` on
 * partial config.
 */
export function relayRuntime(): RelayRuntime | null {
  if (cached && cached.env === process.env.RELAY_ISSUER) return cached.runtime;
  const config = relayConfig();
  const runtime = config ? buildRuntime(config) : null;
  cached = { env: process.env.RELAY_ISSUER, runtime };
  return runtime;
}

export function buildRuntime(config: RelayConfig, send: typeof fetch = fetch, now?: () => number): RelayRuntime {
  const client = new RelayClient(config, send, now);
  return {
    config,
    client,
    sessions: new RelaySessions(config, client),
    signer: createServiceSigner(config, send, now),
  };
}

export function resetRelayRuntimeForTests(): void {
  cached = null;
}
