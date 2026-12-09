import { toHex } from 'viem';

/** The browser half of the Relay session: its routes, the lazy SIWE sign-in and sign-out. */

export const RELAY_SESSION_ROUTE = '/api/geodb-auth/session';
/** Set while this browser may hold a Relay session, so sign-out only calls the route then. */
export const RELAY_SESSION_HINT = 'geo.travel.relay-session';

export type RelaySessionStatus = { enabled: boolean; signedIn: boolean; chains: readonly number[] };

/** Signs a message with the Geo account's embedded wallet (EIP-191 `personal_sign`). */
export type MessageSigner = { address: string; signMessage: (message: string) => Promise<string> };

export class RelaySignInError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = 'RelaySignInError';
    this.code = code;
  }
}

export async function fetchRelaySession(send: typeof fetch = fetch): Promise<RelaySessionStatus> {
  const response = await send(RELAY_SESSION_ROUTE, { credentials: 'same-origin', cache: 'no-store' });
  // A failing route is an error to retry, never Relay off: that would show this browser's trips instead.
  if (!response.ok) throw new RelaySignInError(`http_${response.status}`);
  const value = (await response.json().catch(() => null)) as Partial<RelaySessionStatus> | null;
  return {
    enabled: value?.enabled === true,
    signedIn: value?.signedIn === true,
    chains: Array.isArray(value?.chains) ? value.chains.filter(c => typeof c === 'number') : [],
  };
}

/** The chain the SIWE message names: Base when Relay admits it, else the first Relay admits. */
export function siweChainFor(chains: readonly number[]): number | null {
  if (chains.includes(8453)) return 8453;
  return chains[0] ?? null;
}

/**
 * Embedded wallet signs Relay's SIWE message (no prompt) for a session cookie. An EOA signature is
 * valid on any chain, so the Geo chain need not be one Relay admits.
 */
export async function signInToRelay(signer: MessageSigner, chains: readonly number[], send: typeof fetch = fetch) {
  const chainId = siweChainFor(chains);
  if (chainId === null) throw new RelaySignInError('no_chain');
  const start = await post(send, '/api/geodb-auth/siwe/start', { address: signer.address, chainId });
  const message = (start as { message?: unknown }).message;
  if (typeof message !== 'string') throw new RelaySignInError('invalid_response');
  const signature = await signer.signMessage(message);
  await post(send, '/api/geodb-auth/siwe/verify', { signature });
  try {
    window.localStorage.setItem(RELAY_SESSION_HINT, '1');
  } catch {
    /* private mode */
  }
}

/** Clears this browser's Relay session, if it may hold one: on Geo sign-out or account switch. */
export async function signOutOfRelay(send: typeof fetch = fetch): Promise<void> {
  let hinted = false;
  try {
    hinted = window.localStorage.getItem(RELAY_SESSION_HINT) === '1';
    window.localStorage.removeItem(RELAY_SESSION_HINT);
  } catch {
    hinted = true;
  }
  if (!hinted) return;
  await send('/api/geodb-auth/sign-out', { method: 'POST', credentials: 'same-origin', keepalive: true }).catch(
    () => {}
  );
}

/** A `MessageSigner` over an EIP-1193 provider, as Privy's embedded wallet gives one. */
export function providerSigner(
  address: string,
  provider: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> }
): MessageSigner {
  return {
    address,
    signMessage: async message => {
      const signature = await provider.request({ method: 'personal_sign', params: [toHex(message), address] });
      if (typeof signature !== 'string') throw new RelaySignInError('no_signature');
      return signature;
    },
  };
}

async function post(send: typeof fetch, url: string, body: unknown): Promise<unknown> {
  const response = await send(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = (value as { error?: unknown } | null)?.error;
    throw new RelaySignInError(typeof code === 'string' ? code : `http_${response.status}`);
  }
  return value;
}
