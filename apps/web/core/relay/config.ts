import 'server-only';

import { subjectHex } from '~/vendor/relay-service/assertion';

/**
 * Relay and GeoDB settings for private trips. Off while `RELAY_ISSUER` is unset; once set, a
 * missing or malformed value throws `RelayNotConfigured`. The variables are read below.
 */
export type RelayConfig = {
  readonly issuer: string;
  readonly apiOrigin: string;
  readonly communityId: string;
  readonly appId: string;
  /**
   * `RELAY_ACTIONS`, what a person's session asks for: at least TRIPS_ACTIONS. Each must also be in the
   * app's manifest and actions and allowed by a community rule.
   */
  readonly actions: readonly string[];
  readonly webOrigin: string;
  readonly siweChains: readonly number[];
  readonly sessionKey: Uint8Array;
  readonly signer: { readonly subject: string; readonly kid: string; readonly seed: Uint8Array };
  readonly geodb: { readonly url: string; readonly nodePin: string };
};

/** Reading and writing trips, and making the private "My trips" workspace on the first save. */
export const TRIPS_ACTIONS = ['knowledge.read', 'knowledge.write', 'knowledge.create'] as const;

export class RelayNotConfigured extends Error {
  constructor(what: string) {
    super(`Relay configuration is incomplete or invalid: ${what}.`);
    this.name = 'RelayNotConfigured';
  }
}

type Env = Record<string, string | undefined>;

/** The configuration, null when Relay is off; throws `RelayNotConfigured` on a partial one. */
export function relayConfig(env: Env = process.env): RelayConfig | null {
  if (!env.RELAY_ISSUER) return null;
  const issuer = secureOrigin(env.RELAY_ISSUER, 'RELAY_ISSUER');
  const apiOrigin = env.RELAY_API_ORIGIN ? secureOrigin(env.RELAY_API_ORIGIN, 'RELAY_API_ORIGIN') : issuer;
  const webOrigin = secureOrigin(env.RELAY_WEB_ORIGIN ?? '', 'RELAY_WEB_ORIGIN');
  const communityId = env.RELAY_COMMUNITY_ID ?? '';
  if (!communityId || communityId.length > 256) throw new RelayNotConfigured('RELAY_COMMUNITY_ID');
  const appId = env.RELAY_APP_ID ?? '';
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(appId)) throw new RelayNotConfigured('RELAY_APP_ID');
  const actions = jsonArray(env.RELAY_ACTIONS, 'RELAY_ACTIONS');
  if (
    !actions.length ||
    actions.length > 32 ||
    actions.some(a => typeof a !== 'string' || !/^[a-zA-Z0-9._:-]{1,128}$/.test(a)) ||
    new Set(actions).size !== actions.length ||
    TRIPS_ACTIONS.some(action => !actions.includes(action))
  ) {
    throw new RelayNotConfigured('RELAY_ACTIONS');
  }
  const siweChains = env.RELAY_SIWE_CHAINS ? jsonArray(env.RELAY_SIWE_CHAINS, 'RELAY_SIWE_CHAINS') : [1, 8453];
  if (!siweChains.length || siweChains.some(c => !Number.isSafeInteger(c) || (c as number) < 1)) {
    throw new RelayNotConfigured('RELAY_SIWE_CHAINS');
  }
  const sessionKey = hexBytes(env.RELAY_SESSION_KEY, 'RELAY_SESSION_KEY');
  let subject: string;
  try {
    subject = subjectHex(env.RELAY_SIGNER_SUBJECT ?? '');
  } catch {
    throw new RelayNotConfigured('RELAY_SIGNER_SUBJECT');
  }
  const kid = env.RELAY_SIGNER_KID ?? '';
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(kid)) throw new RelayNotConfigured('RELAY_SIGNER_KID');
  const seed = hexBytes(env.RELAY_SIGNER_SEED, 'RELAY_SIGNER_SEED');
  const geodbUrl = env.GEODB_NODE_WS_URL ?? '';
  let parsed: URL;
  try {
    parsed = new URL(geodbUrl);
  } catch {
    throw new RelayNotConfigured('GEODB_NODE_WS_URL');
  }
  if (parsed.protocol !== 'wss:' && !(parsed.protocol === 'ws:' && isLoopback(parsed.hostname))) {
    throw new RelayNotConfigured('GEODB_NODE_WS_URL');
  }
  const nodePin = env.GEODB_NODE_PIN ?? '';
  if (!/^[0-9a-f]{64}$/.test(nodePin)) throw new RelayNotConfigured('GEODB_NODE_PIN');
  return {
    issuer,
    apiOrigin,
    communityId,
    appId,
    actions: actions as string[],
    webOrigin,
    siweChains: siweChains as number[],
    sessionKey,
    signer: { subject, kid, seed },
    geodb: { url: geodbUrl, nodePin },
  };
}

function secureOrigin(value: string, name: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new RelayNotConfigured(name);
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url.hostname));
  if (!secure || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new RelayNotConfigured(name);
  }
  return url.origin;
}

function isLoopback(hostname: string): boolean {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(hostname);
}

function jsonArray(value: string | undefined, name: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(value ?? '');
    if (Array.isArray(parsed)) return parsed;
  } catch {
    /* falls through */
  }
  throw new RelayNotConfigured(name);
}

function hexBytes(value: string | undefined, name: string): Uint8Array {
  if (!value || !/^[0-9a-f]{64}$/.test(value)) throw new RelayNotConfigured(name);
  return Uint8Array.from(Buffer.from(value, 'hex'));
}
