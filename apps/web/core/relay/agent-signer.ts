import { hkdfSync } from 'node:crypto';
import 'server-only';

import { type RelayConfig, TRIPS_ACTIONS } from './config';
import { type Credentials, type RelayClient, RelayError } from './relay-client';
import type { ServiceSignerProvider } from './service-signer';
import { RelayRefusal } from '~/vendor/relay-service/client';
import { type ServiceKey, keyFromSeed, signDigest } from '~/vendor/relay-service/keys';
import { RelayService } from '~/vendor/relay-service/session';

/** A person's agent and its delegation, as the session cookie keeps them. */
export type AgentGrant = { readonly agent: string; readonly delegation: string; readonly expiresAt: number };

/** All zeros: the community's root, so the delegation covers the workspace before it exists. */
const ROOT_RESOURCE = '0'.repeat(32);
/** A delegation this close to its end is neither used nor reused. */
export const DELEGATION_MARGIN_MS = 15_000;
const SERVICES_MAX = 256;

/**
 * Testing-only write path (Path B): each person's own agent key, enrolled and delegated to right after
 * their sign-in, acts for them with a short delegated session. The master seed never leaves this process.
 */
export class AgentSigner {
  private readonly config: RelayConfig;
  private readonly agent: NonNullable<RelayConfig['agent']>;
  private readonly client: RelayClient;
  private readonly send: typeof fetch;
  private readonly now?: () => number;
  private readonly services = new Map<string, RelayService>();

  constructor(
    config: RelayConfig,
    agent: NonNullable<RelayConfig['agent']>,
    client: RelayClient,
    send: typeof fetch = fetch,
    now?: () => number
  ) {
    this.config = config;
    this.agent = agent;
    this.client = client;
    this.send = send;
    this.now = now;
  }

  /** The person's agent key; the kid names the key too, as Relay never re-enrols a kid. */
  keyFor(person: string): { kid: string; key: ServiceKey } {
    const seed = hkdfSync('sha256', this.agent.masterSeed, new Uint8Array(0), `geo-trips-agent:${person}`, 32);
    const key = keyFromSeed(new Uint8Array(seed));
    return { kid: `trips-${person}-${key.keyIdHex.slice(0, 8)}`, key };
  }

  /**
   * Under the sign-in just made (Relay's step-up window): the person's agent, reused or enrolled, and a
   * live delegation to it, reused or made for `delegationMinutes`.
   */
  async setUp(person: Credentials): Promise<AgentGrant> {
    const { kid, key } = this.keyFor(person.subjectId);
    const agents = await this.client.listAgents(person);
    const held = agents.find(entry => entry.kid === kid);
    if (held?.revoked) throw new RelayError(403, 'revoked', 'agent');
    const agent =
      held?.agent ??
      (await this.client.enrolAgent(person, {
        kid,
        publicKey: Buffer.from(key.publicKey).toString('hex'),
        actions: TRIPS_ACTIONS,
      }));
    const now = this.client.now();
    const live = (await this.client.givenDelegations(person))
      .filter(
        given =>
          given.grantee === agent &&
          given.expiresAt !== null &&
          given.expiresAt - now > DELEGATION_MARGIN_MS &&
          given.resources.includes(ROOT_RESOURCE) &&
          TRIPS_ACTIONS.every(action => given.actions.includes(action))
      )
      .sort((a, b) => b.expiresAt! - a.expiresAt!)[0];
    if (live) return { agent, delegation: live.delegation, expiresAt: live.expiresAt! };
    const expiresAt = now + this.agent.delegationMinutes * 60_000;
    const delegation = await this.client.delegate(person, {
      grantee: agent,
      actions: TRIPS_ACTIONS,
      resources: [ROOT_RESOURCE],
      expiresAt,
    });
    return { agent, delegation, expiresAt };
  }

  /** The agent's delegated session (the bearer) and its key (the proof). A refused assertion is a 401. */
  async access(
    person: string,
    grant: AgentGrant
  ): Promise<{ credentials: Credentials; signer: ServiceSignerProvider }> {
    const { kid, key } = this.keyFor(person);
    const service = this.serviceFor(kid, key, grant.agent);
    let session;
    try {
      session = await service.session(grant.delegation);
    } catch (error) {
      if (!(error instanceof RelayRefusal)) throw error;
      // A revoked or ended delegation: a fresh sign-in makes a new one.
      throw new RelayError(error.status < 500 ? 401 : error.status, error.code, error.field || null, error);
    }
    const credentials: Credentials = {
      accessToken: session.accessToken,
      refreshCredential: '',
      subjectId: session.subjectId,
      familyId: '',
      expiresAt: session.expiresAt,
    };
    const signer: ServiceSignerProvider = {
      keyIdHex: key.keyIdHex,
      signer: async () => ({
        accessToken: null,
        principal: key.keyIdHex,
        sign: async digest => signDigest(key, digest),
      }),
      forget: () => service.forget(grant.delegation),
    };
    return { credentials, signer };
  }

  /** Ends the delegation, as the person signs out. */
  revoke(person: Credentials, grant: AgentGrant): Promise<void> {
    return this.client.revokeDelegation(person, grant.delegation);
  }

  private serviceFor(kid: string, key: ServiceKey, agent: string): RelayService {
    const id = `${kid}:${agent}`;
    let service = this.services.get(id);
    if (!service) {
      if (this.services.size >= SERVICES_MAX) this.services.delete(this.services.keys().next().value!);
      service = new RelayService({
        issuer: this.config.issuer,
        ...(this.config.apiOrigin !== this.config.issuer ? { apiOrigin: this.config.apiOrigin } : {}),
        identity: { subject: agent, kid, key, appId: this.config.appId, actions: TRIPS_ACTIONS },
        fetch: this.send,
        now: this.now,
      });
      this.services.set(id, service);
    }
    return service;
  }
}
