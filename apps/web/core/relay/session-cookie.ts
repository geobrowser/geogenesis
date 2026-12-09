import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import 'server-only';

import type { AgentGrant } from './agent-signer';
import type { Credentials, SiweChallenge } from './relay-client';

/**
 * The Relay session in one HttpOnly cookie, no server store: DEFLATE'd JSON under AES-256-GCM (HKDF
 * of `RELAY_SESSION_KEY`), with origin, community, app, cookie name and expiry bound as AAD.
 */
export type RelaySessionValue = {
  readonly v: 1;
  /** The Geo account's wallet (checksummed) this session was opened for. */
  readonly geoWallet: string;
  /** A SIWE ceremony in progress; null once verified or spent. */
  readonly ceremony: { readonly challenge: SiweChallenge } | null;
  readonly account: {
    readonly credentials: Credentials;
    /** The person's "My trips" workspace, once found or made. */
    readonly workspace: { readonly id: string; readonly branch: string } | null;
    /** `agent` write path only: the person's agent and its delegation. */
    readonly agent?: AgentGrant;
  } | null;
};

export type SessionCookieContext = { webOrigin: string; communityId: string; appId: string };

export const MAX_COOKIE_BYTES = 3_700;
const MAX_PLAIN_BYTES = 64 * 1024;

export function sessionCookieName(webOrigin: string): string {
  return webOrigin.startsWith('https:') ? '__Host-geo_relay' : 'geo_relay';
}

export class SessionCookieCodec {
  readonly cookieName: string;
  private readonly key: Uint8Array;
  private readonly aadPrefix: string;

  constructor(sessionKey: Uint8Array, context: SessionCookieContext) {
    if (sessionKey.byteLength !== 32) throw new Error('Session key must contain 32 bytes');
    this.key = new Uint8Array(hkdfSync('sha256', sessionKey, new Uint8Array(0), 'geo.travel.relay-session.v1', 32));
    this.cookieName = sessionCookieName(context.webOrigin);
    this.aadPrefix = `${context.webOrigin}|${context.communityId}|${context.appId}|${this.cookieName}`;
  }

  /** Whether `value` seals within a browser cookie. */
  fits(value: RelaySessionValue, expiresAt: number): boolean {
    try {
      this.seal(value, expiresAt);
      return true;
    } catch {
      return false;
    }
  }

  /** The cookie value; throws when it would not fit a browser cookie. */
  seal(value: RelaySessionValue, expiresAt: number): string {
    const plain = Buffer.from(JSON.stringify({ e: expiresAt, v: value }), 'utf8');
    if (plain.byteLength > MAX_PLAIN_BYTES) throw new Error('SessionTooLarge');
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce, { authTagLength: 16 });
    cipher.setAAD(this.aad(expiresAt));
    const sealed = Buffer.concat([nonce, cipher.update(deflateRawSync(plain)), cipher.final(), cipher.getAuthTag()]);
    const token = `v1.${expiresAt}.${sealed.toString('base64url')}`;
    if (token.length > MAX_COOKIE_BYTES) throw new Error('SessionTooLarge');
    return token;
  }

  /** The session the cookie holds, or null when it is absent, tampered with, foreign or expired. */
  open(token: string | undefined, now: number): { value: RelaySessionValue; expiresAt: number } | null {
    if (!token || token.length > MAX_COOKIE_BYTES) return null;
    const match = /^v1\.(\d{1,15})\.([A-Za-z0-9_-]+)$/.exec(token);
    if (!match) return null;
    const expiresAt = Number(match[1]);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return null;
    const sealed = Buffer.from(match[2]!, 'base64url');
    if (sealed.byteLength < 29 || sealed.toString('base64url') !== match[2]) return null;
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, sealed.subarray(0, 12), { authTagLength: 16 });
      decipher.setAAD(this.aad(expiresAt));
      decipher.setAuthTag(sealed.subarray(-16));
      const compressed = Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]);
      const parsed = JSON.parse(inflateRawSync(compressed, { maxOutputLength: MAX_PLAIN_BYTES }).toString('utf8')) as {
        e?: unknown;
        v?: RelaySessionValue;
      };
      if (parsed.e !== expiresAt || parsed.v?.v !== 1 || typeof parsed.v.geoWallet !== 'string') return null;
      return { value: parsed.v, expiresAt };
    } catch {
      return null;
    }
  }

  private aad(expiresAt: number): Buffer {
    return Buffer.from(`${this.aadPrefix}|${expiresAt}`, 'utf8');
  }
}
