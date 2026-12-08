import 'server-only';

import type { RelayConfig } from './config';

/** The longest SIWE expiry accepted: Relay issues five minutes. */
const MAX_LIFETIME_MS = 10 * 60_000;

export class SiweMessageRefused extends Error {}

/**
 * Checks Relay's SIWE message before the wallet signs it without a prompt: Relay's own domain and
 * URI, the Geo wallet, an admitted chain, a short expiry, and only this app's community and actions.
 */
export function checkSiweMessage(
  message: string,
  expected: { config: RelayConfig; address: string; chainId: number; now: number }
): void {
  const { config, address, chainId, now } = expected;
  const issuer = new URL(config.issuer);
  const lines = message.split('\n');
  const refuse = (field: string): never => {
    throw new SiweMessageRefused(field);
  };
  if (lines[0] !== `${issuer.host} wants you to sign in with your Ethereum account:`) refuse('domain');
  if (lines[1]?.toLowerCase() !== address.toLowerCase()) refuse('address');
  const fields = new Map<string, string>();
  const resources: string[] = [];
  let inResources = false;
  for (const line of lines.slice(2)) {
    if (inResources) {
      if (!line.startsWith('- ')) refuse('resources');
      resources.push(line.slice(2));
      continue;
    }
    if (line === 'Resources:') {
      inResources = true;
      continue;
    }
    const at = line.indexOf(': ');
    if (at > 0 && /^[A-Z][A-Za-z ]+$/.test(line.slice(0, at))) fields.set(line.slice(0, at), line.slice(at + 2));
  }
  const uri = fields.get('URI');
  if (!uri || new URL(uri).origin !== issuer.origin) refuse('uri');
  if (fields.get('Version') !== '1') refuse('version');
  const chain = Number(fields.get('Chain ID'));
  if (chain !== chainId || !config.siweChains.includes(chain)) refuse('chain');
  if (!/^[A-Za-z0-9]{8,}$/.test(fields.get('Nonce') ?? '')) refuse('nonce');
  const issuedAt = Date.parse(fields.get('Issued At') ?? '');
  const expiresAt = Date.parse(fields.get('Expiration Time') ?? '');
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt)) refuse('expiry');
  if (expiresAt <= now || expiresAt - now > MAX_LIFETIME_MS || expiresAt <= issuedAt) refuse('expiry');
  const allowed = new Set([
    `urn:geo:app:${config.appId}`,
    `urn:geo:community:${config.communityId}`,
    ...config.actions.map(action => `urn:geo:action:${action}`),
  ]);
  if (!resources.includes(`urn:geo:app:${config.appId}`)) refuse('resources');
  if (resources.some(resource => !allowed.has(resource))) refuse('resources');
}
