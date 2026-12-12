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
  const refuse = (field: string): never => {
    throw new SiweMessageRefused(field);
  };
  const issuer = new URL(config.issuer);
  const { head, signer, fields, resources } = parseSiwe(message) ?? refuse('format');
  if (head !== `${issuer.host} wants you to sign in with your Ethereum account:`) refuse('domain');
  if (signer.toLowerCase() !== address.toLowerCase()) refuse('address');
  let uri: URL | null = null;
  try {
    uri = new URL(fields.get('URI') ?? '');
  } catch {
    refuse('uri');
  }
  if (uri?.origin !== issuer.origin) refuse('uri');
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

/** EIP-4361 fields after the statement, in their required order; `?` marks the optional ones. */
const FIELD_ORDER = [
  'URI',
  'Version',
  'Chain ID',
  'Nonce',
  'Issued At',
  'Expiration Time?',
  'Not Before?',
  'Request ID?',
];

/** Parses a SIWE message strictly in EIP-4361 order; null on any line out of place, repeated or unknown. */
function parseSiwe(message: string) {
  const lines = message.split('\n');
  const [head, signer, blank] = lines;
  if (head === undefined || signer === undefined || blank !== '') return null;
  let at = 3;
  // An optional statement, followed by a blank line.
  if (lines[at] !== undefined && !lines[at]!.startsWith('URI: ')) {
    if (lines[at + 1] !== '') return null;
    at += 2;
  }
  const fields = new Map<string, string>();
  for (const spec of FIELD_ORDER) {
    const name = spec.replace('?', '');
    const line = lines[at];
    if (line?.startsWith(`${name}: `)) {
      fields.set(name, line.slice(name.length + 2));
      at += 1;
    } else if (!spec.endsWith('?')) {
      return null;
    }
  }
  const resources: string[] = [];
  if (lines[at] === 'Resources:') {
    for (at += 1; at < lines.length; at += 1) {
      if (!lines[at]!.startsWith('- ')) return null;
      resources.push(lines[at]!.slice(2));
    }
  }
  return at === lines.length ? { head, signer, fields, resources } : null;
}
