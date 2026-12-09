import 'server-only';

import { AgentSigner } from './agent-signer';
import { type RelayConfig, relayConfig } from './config';
import { type Credentials, RelayClient } from './relay-client';
import { RelayAuthError, RelaySessions, type SignedInSession } from './relay-sessions';
import { type ServiceSignerProvider, createServiceSigner } from './service-signer';

/** Who knowledge calls act as: the bearer, the person whose workspace it is, and what proves the calls. */
export type KnowledgeAccess = {
  readonly credentials: Credentials;
  /** The person's subject, in both write paths: under `agent` the bearer is the agent's. */
  readonly personId: string;
  readonly signer: ServiceSignerProvider;
};

export type RelayRuntime = {
  readonly config: RelayConfig;
  readonly client: RelayClient;
  readonly sessions: RelaySessions;
  /** The signed-in person's knowledge access in the configured write path. */
  access(session: SignedInSession): Promise<KnowledgeAccess>;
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
  const agents = config.agent ? new AgentSigner(config, config.agent, client, send, now) : null;
  const signer = config.signer ? createServiceSigner(config, config.signer, send, now) : null;
  return {
    config,
    client,
    sessions: new RelaySessions(config, client, agents),
    async access(session) {
      const person = session.credentials;
      if (signer) return { credentials: person, personId: person.subjectId, signer };
      const grant = session.value.account?.agent;
      if (!agents || !grant) throw new RelayAuthError('sign_in_required');
      return { ...(await agents.access(person.subjectId, grant)), personId: person.subjectId };
    },
  };
}

export function resetRelayRuntimeForTests(): void {
  cached = null;
}
