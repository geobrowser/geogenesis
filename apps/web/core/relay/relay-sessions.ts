import 'server-only';
import { getAddress, isAddress } from 'viem';

import { type AgentGrant, type AgentSigner, DELEGATION_MARGIN_MS } from './agent-signer';
import type { RelayConfig } from './config';
import { type Credentials, type RelayClient, RelayError } from './relay-client';
import { type RelaySessionValue, SessionCookieCodec } from './session-cookie';
import { SiweMessageRefused, checkSiweMessage } from './siwe-message';

/** How long a signed-in Relay session is kept here: Tables' account lifetime. */
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60_000;
/** Refresh the access token when it has less than this left. */
const REFRESH_MARGIN_MS = 30_000;

export type RelayAuthCode =
  | 'geo_sign_in_required' // no Geo account
  | 'sign_in_required' // no Relay session
  | 'account_changed' // the session was another account's; cleared
  | 'wallet_mismatch' // not the Geo wallet
  | 'invalid' // malformed request
  | 'session_stale' // a refresh lost to a concurrent one; cookie kept, retry once
  | 'message_refused' // Relay's SIWE message failed our check
  | 'session_too_large'; // the session does not fit the cookie

export class RelayAuthError extends Error {
  readonly code: RelayAuthCode;
  constructor(code: RelayAuthCode, options?: { cause?: unknown }) {
    super(code, options);
    this.name = 'RelayAuthError';
    this.code = code;
  }
}

/** The cookies of one request and its response; route handlers pass Next's `cookies()`. */
export interface CookieJar {
  get(name: string): { value: string } | undefined;
  set(name: string, value: string, options: CookieOptions): void;
}

export type CookieOptions = {
  httpOnly: true;
  secure: boolean;
  sameSite: 'lax';
  path: '/';
  maxAge: number;
};

export type SignedInSession = {
  readonly value: RelaySessionValue;
  readonly credentials: Credentials;
  readonly expiresAt: number;
};

/**
 * One browser's Relay session, in the sealed cookie. Every use checks it belongs to the Geo account
 * signed in now (`geoWallet`); otherwise it is cleared and refused.
 */
export class RelaySessions {
  readonly client: RelayClient;
  readonly codec: SessionCookieCodec;
  private readonly config: RelayConfig;
  private readonly agents: AgentSigner | null;

  constructor(config: RelayConfig, client: RelayClient, agents: AgentSigner | null = null) {
    this.config = config;
    this.client = client;
    this.agents = agents;
    this.codec = new SessionCookieCodec(config.sessionKey, config);
  }

  /** Whether this browser holds a Relay session for `geoWallet`; ends one held for another account. */
  async status(jar: CookieJar, geoWallet: string | null): Promise<{ signedIn: boolean }> {
    const held = this.open(jar);
    if (!held) return { signedIn: false };
    if (!geoWallet || !sameWallet(held.value.geoWallet, geoWallet)) {
      await this.endSession(jar, held.value.account, 'account_changed');
      return { signedIn: false };
    }
    return { signedIn: held.value.account !== null && this.usable(held.value.account) };
  }

  /** Starts SIWE for the Geo account's own wallet; answers Relay's message for the wallet to sign. */
  async start(
    jar: CookieJar,
    geoWallet: string | null,
    address: unknown,
    chainId: unknown
  ): Promise<{ message: string; expiresAt: number }> {
    if (!geoWallet) throw new RelayAuthError('geo_sign_in_required');
    if (typeof address !== 'string' || !isAddress(address, { strict: false })) throw new RelayAuthError('invalid');
    if (typeof chainId !== 'number' || !this.config.siweChains.includes(chainId)) throw new RelayAuthError('invalid');
    if (!sameWallet(address, geoWallet)) throw new RelayAuthError('wallet_mismatch');
    const challenge = await this.client.siweChallenge(getAddress(address), chainId);
    try {
      checkSiweMessage(challenge.message, { config: this.config, address, chainId, now: this.client.now() });
    } catch (error) {
      if (error instanceof SiweMessageRefused) throw new RelayAuthError('message_refused', { cause: error });
      throw error;
    }
    // A live session here is replaced: end it at Relay first, best effort.
    await this.endSession(jar, this.open(jar)?.value.account ?? null, 'replaced');
    const value: RelaySessionValue = { v: 1, geoWallet: getAddress(geoWallet), ceremony: { challenge }, account: null };
    this.write(jar, value, challenge.expiresAt);
    return { message: challenge.message, expiresAt: challenge.expiresAt };
  }

  /** Relay verifies the signature over the held message; the session replaces the ceremony. */
  async verify(jar: CookieJar, geoWallet: string | null, signature: unknown): Promise<void> {
    if (!geoWallet) throw new RelayAuthError('geo_sign_in_required');
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{2,8192}$/.test(signature))
      throw new RelayAuthError('invalid');
    const held = this.open(jar);
    const challenge = held?.value.ceremony?.challenge;
    if (!held || !challenge) throw new RelayAuthError('sign_in_required');
    // The ceremony is spent whatever Relay answers; it holds no account (start ended any).
    const changed = !sameWallet(held.value.geoWallet, geoWallet);
    await this.endSession(jar, held.value.account, changed ? 'account_changed' : 'refused');
    if (changed) throw new RelayAuthError('account_changed');
    let credentials: Credentials;
    try {
      credentials = await this.client.siweVerify(challenge, signature);
      await this.client.verify(credentials);
    } catch (error) {
      if (error instanceof RelayError && error.status < 500)
        throw new RelayAuthError('sign_in_required', { cause: error });
      throw error;
    }
    let agent: AgentGrant | null = null;
    if (this.agents) {
      // Relay enrols and delegates only under a fresh sign-in: this one.
      try {
        agent = await this.agents.setUp(credentials);
      } catch (error) {
        await this.endSession(jar, { credentials, workspace: null }, 'refused');
        throw error;
      }
    }
    const value: RelaySessionValue = {
      v: 1,
      geoWallet: held.value.geoWallet,
      ceremony: null,
      account: { credentials, workspace: null, ...(agent ? { agent } : {}) },
    };
    const expiresAt = this.client.now() + SESSION_LIFETIME_MS;
    // The cookie must also fit the workspace remembered later; else end the session rather than 500.
    const withWorkspace = {
      ...value,
      account: { ...value.account!, workspace: { id: 'f'.repeat(32), branch: 'f'.repeat(32) } },
    };
    if (!this.codec.fits(withWorkspace, expiresAt)) {
      await this.endSession(jar, value.account, 'refused');
      throw new RelayAuthError('session_too_large');
    }
    this.write(jar, value, expiresAt);
  }

  /** The live session for `geoWallet`, its access token refreshed when near its end. */
  async session(jar: CookieJar, geoWallet: string | null): Promise<SignedInSession> {
    if (!geoWallet) throw new RelayAuthError('geo_sign_in_required');
    const held = this.open(jar);
    if (!held?.value.account) throw new RelayAuthError('sign_in_required');
    if (!sameWallet(held.value.geoWallet, geoWallet)) {
      await this.endSession(jar, held.value.account, 'account_changed');
      throw new RelayAuthError('account_changed');
    }
    // An ended delegation needs a fresh sign-in, which makes a new one.
    if (!this.usable(held.value.account)) throw new RelayAuthError('sign_in_required');
    let { credentials } = held.value.account;
    if (credentials.expiresAt - this.client.now() < REFRESH_MARGIN_MS) {
      try {
        credentials = await this.client.refresh(credentials);
      } catch (error) {
        // A 401 can be a concurrent request's rotation winning: keep the cookie, the browser may
        // already hold the rotated one. Other refusals end the session.
        if (error instanceof RelayError && error.status === 401)
          throw new RelayAuthError('session_stale', { cause: error });
        if (error instanceof RelayError && error.status < 500) {
          await this.endSession(jar, held.value.account, 'unusable');
          throw new RelayAuthError('sign_in_required', { cause: error });
        }
        throw error;
      }
      const value: RelaySessionValue = { ...held.value, account: { ...held.value.account, credentials } };
      this.write(jar, value, held.expiresAt);
      return { value, credentials, expiresAt: held.expiresAt };
    }
    return { value: held.value, credentials, expiresAt: held.expiresAt };
  }

  /** Keeps the workspace found for this session, so later requests skip the lookup; null forgets it. */
  rememberWorkspace(jar: CookieJar, session: SignedInSession, workspace: { id: string; branch: string } | null): void {
    if (!session.value.account) return;
    const value: RelaySessionValue = {
      ...session.value,
      account: { ...session.value.account, credentials: session.credentials, workspace },
    };
    this.write(jar, value, session.expiresAt);
  }

  /** Signs out: ends the session and its delegation. `revoked` is false when Relay could not confirm both. */
  signOut(jar: CookieJar): Promise<{ revoked: boolean }> {
    return this.endSession(jar, this.open(jar)?.value.account ?? null, 'sign_out');
  }

  /**
   * The one way a held session ends: clears the cookie (unless `replaced`), then, best effort, revokes
   * the delegation (agent mode) and the person's session, refreshing their credentials if near expiry.
   * With no usable person credentials (`unusable`, or a refused refresh) the delegation ends at its expiry.
   */
  async endSession(
    jar: CookieJar,
    account: RelaySessionValue['account'],
    reason: 'sign_out' | 'account_changed' | 'replaced' | 'refused' | 'unusable'
  ): Promise<{ revoked: boolean }> {
    if (reason !== 'replaced') this.clear(jar);
    if (!account) return { revoked: true };
    if (reason === 'unusable') return { revoked: false };
    let { credentials } = account;
    if (credentials.expiresAt - this.client.now() < REFRESH_MARGIN_MS) {
      try {
        credentials = await this.client.refresh(credentials);
      } catch {
        return { revoked: false };
      }
    }
    const delegation =
      this.agents && account.agent
        ? await this.agents.revoke(credentials, account.agent).then(
            () => true,
            () => false
          )
        : true;
    const session = await this.client.revoke(credentials).then(
      () => true,
      () => false
    );
    return { revoked: delegation && session };
  }

  /** Under the `agent` write path, a session is usable only while its delegation lasts. */
  private usable(account: NonNullable<RelaySessionValue['account']>): boolean {
    if (this.config.writePath !== 'agent') return true;
    return account.agent !== undefined && account.agent.expiresAt - this.client.now() > DELEGATION_MARGIN_MS;
  }

  /** Clears the session cookie with the attributes it was set with: browsers ignore a `__Host-` delete without `Secure`. */
  clear(jar: CookieJar): void {
    jar.set(this.codec.cookieName, '', this.cookieOptions(0));
  }

  private open(jar: CookieJar) {
    return this.codec.open(jar.get(this.codec.cookieName)?.value, this.client.now());
  }

  private write(jar: CookieJar, value: RelaySessionValue, expiresAt: number): void {
    const maxAge = Math.max(0, Math.floor((expiresAt - this.client.now()) / 1000));
    jar.set(this.codec.cookieName, this.codec.seal(value, expiresAt), this.cookieOptions(maxAge));
  }

  private cookieOptions(maxAge: number): CookieOptions {
    return { httpOnly: true, secure: this.config.webOrigin.startsWith('https:'), sameSite: 'lax', path: '/', maxAge };
  }
}

function sameWallet(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
