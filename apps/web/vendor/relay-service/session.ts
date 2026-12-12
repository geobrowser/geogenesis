import { randomBytes } from "node:crypto";
import { signAssertion } from "./assertion";
import { relayJson, RelayRefusal, type Call, type Json } from "./client";
import type { ServiceKey } from "./keys";

/** A registered service as its manifest names it: the subject, the key id, the key, the
 * application its sessions are for and the actions it asserts within its grants. */
export type ServiceIdentity = {
  readonly subject: string;
  readonly kid: string;
  readonly key: ServiceKey;
  readonly appId: string;
  readonly actions: readonly string[];
};

export type Session = {
  readonly accessToken: string;
  readonly expiresAt: number;
  readonly subjectId: string;
  readonly delegation?: string;
};
export type DelegationScope = { readonly grantor: string; readonly resource: string };
export type ScopedSession = Session & { readonly delegation: string };

/** How long before a cached session's end it is asserted again, and how long Relay's clock
 * reading serves: both well inside auth's five-minute assertion window. */
const RENEW_MARGIN_MS = 30_000;
const CLOCK_TTL_MS = 10 * 60_000;
const LIFETIME_MS = 120_000;

/** One registered service's sessions at one Relay issuer: asserted at Relay's clock, cached
 * until shortly before they end, one per delegation it acts under. Every call carries a
 * deadline and no retry; a refusal is Relay's own code. */
export class RelayService {
  /** Where requests go: the issuer, or the loopback route `apiOrigin` names. */
  readonly base: string;
  /** The issuer without its slash: the pages a browser is sent to are under it, never `base`. */
  readonly issuer: string;
  readonly audience: string;
  readonly identity: ServiceIdentity;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly sessions = new Map<string, Promise<Session>>();
  private readonly scoped = new Map<string, Promise<ScopedSession>>();
  private clock?: { offsetMs: number; readAt: number };
  private clockReading?: Promise<number>;

  constructor(options: { issuer: string; apiOrigin?: string; identity: ServiceIdentity; fetch?: typeof fetch; now?: () => number }) {
    const url = secureUrl(options.issuer, "IssuerMalformed");
    // The audience is the issuer in canonical form, its base the same without its slash; requests
    // go to `apiOrigin` where one is named (a loopback route to the same Relay), else to the issuer.
    this.audience = url.href.endsWith("/") ? url.href : `${url.href}/`;
    this.issuer = this.audience.slice(0, -1);
    this.base = options.apiOrigin === undefined ? this.issuer : originOf(options.apiOrigin);
    this.identity = options.identity;
    this.fetcher = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  /** Relay's clock, read once in a while, so an assertion is issued at a time Relay admits. */
  async relayNow(): Promise<number> {
    if (this.clock && this.now() - this.clock.readAt <= CLOCK_TTL_MS) return this.now() + this.clock.offsetMs;
    this.clockReading ??= (async () => {
      const reply = await relayJson(this.fetcher, `${this.base}/v1/time`, { limit: 1024 });
      if (!Number.isSafeInteger(reply.now)) throw new RelayRefusal(502, "invalid_relay_response", "now");
      this.clock = { offsetMs: Number(reply.now) - this.now(), readAt: this.now() };
      return this.now() + this.clock.offsetMs;
    })().finally(() => { this.clockReading = undefined; });
    return this.clockReading;
  }

  /** Evicts a cached service session (or all of them when `delegation` is omitted), so the next
   * call asserts a fresh session instead of reusing one Relay refused or restarted past. */
  forget(delegation?: string): void {
    if (delegation === undefined) {
      this.sessions.clear();
      this.scoped.clear();
    } else {
      this.sessions.delete(delegation);
      this.scoped.clear();
    }
  }

  /** Evicts a cached scope-resolved session (or all of them when omitted). */
  forgetScope(scope?: DelegationScope, actions?: readonly string[]): void {
    if (!scope) {
      this.scoped.clear();
      return;
    }
    const prefix = `${scope.grantor}:${scope.resource}:`;
    if (actions) this.scoped.delete(`${prefix}${actions.join(",")}`);
    else for (const key of this.scoped.keys()) if (key.startsWith(prefix)) this.scoped.delete(key);
  }

  /** Asserts under a delegation resolved on Relay's writer for `(grantor, resource)` in one RTT
   * (Relay C17), returning the delegated session and the resolved delegation ID. */
  sessionForScope(scope: DelegationScope, actions?: readonly string[]): Promise<ScopedSession> {
    if (!/^[0-9a-f]{32}$/.test(scope.grantor) || !/^[0-9a-f]{32}$/.test(scope.resource)) {
      throw new Error("ScopeMalformed");
    }
    const asked = actions ?? this.identity.actions;
    const key = `${scope.grantor}:${scope.resource}:${asked.join(",")}`;
    const held = this.scoped.get(key);
    if (held)
      return held.then(session => {
        if (session.expiresAt - this.currentRelayTime() > RENEW_MARGIN_MS) return session;
        if (this.scoped.get(key) === held) this.scoped.delete(key);
        return this.sessionForScope(scope, asked);
      });
    const promise = this.assertScoped(scope, asked, key).catch(error => {
      if (this.scoped.get(key) === promise) this.scoped.delete(key);
      throw error;
    });
    this.scoped.set(key, promise);
    return promise;
  }

  /** The service's own session, or its session under `delegation` (32 hex digits), acting for
   * that delegation's grantor. Concurrent callers share one assertion. */
  session(delegation?: string): Promise<Session> {
    if (delegation !== undefined && !/^[0-9a-f]{32}$/.test(delegation)) throw new Error("DelegationMalformed");
    const key = delegation ?? "";
    const held = this.sessions.get(key);
    if (held) return held.then(session => {
      // Timers may pause during sleep. Expiry is checked at use time, against Relay's clock,
      // so waking callers never send an old token and mistake its refusal for lost approval.
      if (session.expiresAt - this.currentRelayTime() > RENEW_MARGIN_MS) return session;
      if (this.sessions.get(key) === held) this.sessions.delete(key);
      return this.session(delegation);
    });
    const promise = this.assert(delegation).catch(error => {
      if (this.sessions.get(key) === promise) this.sessions.delete(key);
      throw error;
    });
    this.sessions.set(key, promise);
    return promise;
  }

  private currentRelayTime(): number {
    return this.now() + (this.clock?.offsetMs ?? 0);
  }

  private async assert(delegation?: string): Promise<Session> {
    const key = delegation ?? "";
    const issuedAtMs = await this.relayNow();
    const assertion = signAssertion(this.identity.kid, {
      subject: this.identity.subject, audience: this.audience, appId: this.identity.appId,
      actions: this.identity.actions, jti: randomBytes(16), issuedAtMs, lifetimeMs: LIFETIME_MS,
    }, this.identity.key.privateKey);
    const reply = await relayJson(this.fetcher, `${this.base}/v1/auth/services/assert`, {
      body: { assertion, ...(delegation ? { delegation } : {}) },
      retryOnReset: true,
    });
    const session = sessionOf(reply, this.currentRelayTime());
    // Forget the session before its end, so the next caller asserts a fresh one.
    const resolved = Promise.resolve(session);
    const timer = setTimeout(() => { if (this.sessions.get(key) === resolved) this.sessions.delete(key); },
      Math.max(0, session.expiresAt - this.currentRelayTime() - RENEW_MARGIN_MS));
    timer.unref();
    if (this.sessions.has(key)) this.sessions.set(key, resolved);
    return session;
  }

  private async assertScoped(scope: DelegationScope, actions: readonly string[], key: string): Promise<ScopedSession> {
    const issuedAtMs = await this.relayNow();
    const assertion = signAssertion(this.identity.kid, {
      subject: this.identity.subject, audience: this.audience, appId: this.identity.appId,
      actions, jti: randomBytes(16), issuedAtMs, lifetimeMs: LIFETIME_MS,
    }, this.identity.key.privateKey);
    const reply = await relayJson(this.fetcher, `${this.base}/v1/auth/services/assert`, {
      body: { assertion, scope: { grantor: scope.grantor, resource: scope.resource } },
      retryOnReset: true,
    });
    const base = sessionOf(reply, this.currentRelayTime());
    if (!base.delegation) throw new RelayRefusal(502, "invalid_relay_response", "delegation");
    const session: ScopedSession = { ...base, delegation: base.delegation };
    const resolved = Promise.resolve(session);
    const ttl = Math.max(0, session.expiresAt - this.currentRelayTime() - RENEW_MARGIN_MS);
    const timer = setTimeout(() => {
      if (this.scoped.get(key) === resolved) this.scoped.delete(key);
      if (this.sessions.get(session.delegation) === resolved) this.sessions.delete(session.delegation);
    }, ttl);
    timer.unref();
    if (this.scoped.has(key)) this.scoped.set(key, resolved);
    this.sessions.set(session.delegation, resolved);
    return session;
  }

  /** A JSON call as the service, under `delegation` when given. A safe GET whose cached session
   * Relay refuses with 401 re-asserts once and retries so restarts or key rotations heal cleanly. */
  async call(path: string, call: Call & { delegation?: string } = {}): Promise<Json> {
    if (!path.startsWith("/v1/") || path.includes("..") || path.includes("#")) throw new Error("PathMalformed");
    const method = call.method ?? (call.body === undefined ? "GET" : "POST");
    const session = await this.session(call.delegation);
    try {
      return await relayJson(this.fetcher, `${this.base}${path}`, { ...call, bearer: session.accessToken });
    } catch (error) {
      if (method === "GET" && error instanceof RelayRefusal && error.status === 401) {
        this.sessions.delete(call.delegation ?? "");
        const refreshed = await this.session(call.delegation);
        return relayJson(this.fetcher, `${this.base}${path}`, { ...call, bearer: refreshed.accessToken });
      }
      throw error;
    }
  }
}

/** An HTTPS URL, or a loopback HTTP one, with no search, hash or credentials; else `fault`. */
function secureUrl(value: string, fault: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(fault); }
  if (url.search || url.hash || url.username || url.password) throw new Error(fault);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw new Error(fault);
  return url;
}

/** A route's origin alone: no path under it. */
function originOf(value: string): string {
  const url = secureUrl(value, "ApiOriginMalformed");
  if (url.pathname !== "/") throw new Error("ApiOriginMalformed");
  return url.origin;
}

function sessionOf(reply: Json, now: number): Session {
  if (typeof reply.accessToken !== "string" || !reply.accessToken.length || reply.accessToken.length > 16_384 ||
      !/^[\x21-\x7e]+$/.test(reply.accessToken) || !Number.isSafeInteger(reply.expiresAt) || Number(reply.expiresAt) <= now ||
      typeof reply.subjectId !== "string" || !/^[0-9a-f]{32}$/.test(reply.subjectId)) throw new RelayRefusal(502, "invalid_relay_response", "session");
  if (reply.delegation !== undefined && (typeof reply.delegation !== "string" || !/^[0-9a-f]{32}$/.test(reply.delegation)))
    throw new RelayRefusal(502, "invalid_relay_response", "delegation");
  return {
    accessToken: reply.accessToken,
    expiresAt: Number(reply.expiresAt),
    subjectId: reply.subjectId,
    ...(typeof reply.delegation === "string" ? { delegation: reply.delegation } : {}),
  };
}
