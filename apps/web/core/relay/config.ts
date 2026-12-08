import { subjectHex } from '~/vendor/relay-service/assertion';

/**
 * Relay and GeoDB configuration for private trips, from the environment. Everything stays off
 * while `RELAY_ISSUER` is unset; with it set, a missing or malformed value is an error rather
 * than a guess.
 *
 * - `RELAY_ISSUER`: Relay's public origin (e.g. https://relay.geobrowser.io), the sessions' audience.
 * - `RELAY_API_ORIGIN` (optional): where this server sends its Relay requests, if not the issuer.
 * - `RELAY_COMMUNITY_ID`, `RELAY_APP_ID`: this app's registration.
 * - `RELAY_ACTIONS`: JSON array of the actions the app's sessions ask for.
 * - `RELAY_WEB_ORIGIN`: the origin registered for the app (the SIWE ceremony is bound to it).
 * - `RELAY_SIWE_CHAINS` (optional): JSON array of chain ids Relay admits for SIWE; default [1, 8453].
 * - `RELAY_SESSION_KEY`: 64 hex digits, the key session cookies are sealed with.
 * - `RELAY_SIGNER_SUBJECT`, `RELAY_SIGNER_KID`, `RELAY_SIGNER_SEED` (64 hex digits): the app's
 *   registered web-signer service, which proves admitted writes and read grants.
 * - `GEODB_NODE_WS_URL`, `GEODB_NODE_PIN` (64 hex digits): the GeoDB node private reads go to.
 */
export type RelayConfig = {
  readonly issuer: string;
  readonly apiOrigin: string;
  readonly communityId: string;
  readonly appId: string;
  readonly actions: readonly string[];
  readonly webOrigin: string;
  readonly siweChains: readonly number[];
  readonly sessionKey: Uint8Array;
  readonly signer: { readonly subject: string; readonly kid: string; readonly seed: Uint8Array };
  readonly geodb: { readonly url: string; readonly nodePin: string };
};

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
    new Set(actions).size !== actions.length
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
