import { getAddress, isAddress } from 'viem';

import { hasPersistedPrivySession } from './privy-session';

/**
 * Who was last signed in on this browser, as the navbar showed them, so a later load can show them
 * again before Privy has started. Privy takes 4–5s to start for many readers in India and Nigeria
 * (`account_readiness_timing`, Nov–Dec 2026), and until it does the navbar could only show a
 * skeleton.
 *
 * It is a picture of the navbar and nothing more: no write and no permission reads it, and it is
 * replaced by whatever Privy says the moment Privy is ready. It is read only while a Privy session
 * is stored, so a browser that has signed out never shows it.
 */
export type RememberedIdentity = {
  address: `0x${string}`;
  name: string | null;
  avatarUrl: string | null;
};

export const REMEMBERED_IDENTITY_KEY = 'geo:remembered-identity';

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function readRememberedIdentity(): RememberedIdentity | null {
  if (typeof window === 'undefined' || !hasPersistedPrivySession()) return null;
  try {
    const raw = window.localStorage.getItem(REMEMBERED_IDENTITY_KEY);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { address, name, avatarUrl } = value as Record<string, unknown>;
    if (typeof address !== 'string' || !isAddress(address, { strict: false })) return null;
    return { address: getAddress(address), name: optionalString(name), avatarUrl: optionalString(avatarUrl) };
  } catch {
    return null;
  }
}

export function rememberIdentity(identity: RememberedIdentity) {
  try {
    window.localStorage.setItem(REMEMBERED_IDENTITY_KEY, JSON.stringify(identity));
  } catch {}
}

export function forgetRememberedIdentity() {
  try {
    window.localStorage.removeItem(REMEMBERED_IDENTITY_KEY);
  } catch {}
}
