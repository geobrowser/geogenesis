import 'server-only';

import type { RelayConfig } from './config';

/**
 * Relay HTTP calls for private trips (SIWE, sessions, workspaces, grants, admitted writes); shapes
 * follow Tables' relay client.
 */

export type Credentials = {
  readonly accessToken: string;
  readonly refreshCredential: string;
  readonly subjectId: string;
  readonly familyId: string;
  readonly expiresAt: number;
};

export type SiweChallenge = { readonly ceremonyId: string; readonly expiresAt: number; readonly message: string };

/** A workspace as Relay lists it; ids are 32 lowercase hex digits. */
export type WorkspaceDescriptor = {
  readonly id: string;
  readonly branch: string;
  readonly name: string;
  readonly visibility: string;
  readonly role: string;
};

/**
 * What a write is proved with: the key id and a signature over a digest, plus the web signer's
 * session token (Path A). An agent key (Path B) has no token: the bearer is its delegated session.
 */
export type ServiceSigner = {
  readonly accessToken: string | null;
  readonly principal: string;
  readonly sign: (digest: Uint8Array) => Promise<Uint8Array>;
};

export type Delegation = {
  readonly delegation: string;
  readonly grantee: string;
  readonly actions: readonly string[];
  readonly resources: readonly string[];
  /** Null for a delegation that never expires. */
  readonly expiresAt: number | null;
};

export type ReadGrant = {
  readonly grant: string;
  readonly expiresAt: number;
  /** The person's Person entity id (UUIDv4), the author their edits carry. */
  readonly author: string | null;
  readonly spaces: readonly WorkspaceDescriptor[];
};

export type GraphOutcome = {
  readonly phase: 'missing' | 'pending' | 'applied' | 'refused';
  readonly bytes: Uint8Array;
};

/** Relay's refusal: its code and field, never free text. `status` 503 for a transport failure. */
export class RelayError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field: string | null;
  constructor(status: number, code: string, field: string | null = null, cause?: unknown) {
    super(`Relay refused: ${code}${field ? ` (${field})` : ''}`, cause === undefined ? undefined : { cause });
    this.name = 'RelayError';
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

const HEX32 = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const UUID_V4 = /^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/;
const TOKEN = /^[a-z_][A-Za-z_]{0,79}$/;
const JSON_LIMIT = 262_144;
const WRITE_TIMEOUT_MS = 30_000;

export class RelayClient {
  readonly config: RelayConfig;
  readonly now: () => number;
  private readonly send: typeof fetch;

  constructor(config: RelayConfig, send: typeof fetch = fetch, now: () => number = Date.now) {
    this.config = config;
    this.send = send;
    this.now = now;
  }

  /** `POST /v1/auth/siwe/challenge` under the app's registered origin; the message is signed as Relay wrote it. */
  async siweChallenge(address: string, chainId: number): Promise<SiweChallenge> {
    const value = await this.json(
      '/v1/auth/siwe/challenge',
      { appId: this.config.appId, actions: this.config.actions, address, chainId },
      { origin: this.config.webOrigin }
    );
    return {
      ceremonyId: text(value.ceremonyId, 64, /^[A-Za-z0-9_-]+$/),
      expiresAt: expiry(value.expiresAt, this.now(), 60 * 60_000),
      message: text(value.message, 8192, /^[\x20-\x7e\n]+$/),
    };
  }

  /**
   * `POST /v1/auth/siwe/verify`. The refresh credential comes only in the `geo_refresh.<appId>`
   * cookie; read here, never forwarded.
   */
  async siweVerify(challenge: SiweChallenge, signature: string): Promise<Credentials> {
    const path = '/v1/auth/siwe/verify';
    const response = await this.call(
      path,
      { ceremonyId: challenge.ceremonyId, message: challenge.message, signature },
      { origin: this.config.webOrigin }
    );
    const value = await this.answer(response);
    const name = `geo_refresh.${this.config.appId}=`;
    const cookies = response.headers.getSetCookie().filter(cookie => cookie.startsWith(name));
    if (cookies.length !== 1) throw invalid('refresh');
    const refreshCredential = cookies[0]!.slice(name.length).split(';', 1)[0]!;
    return this.credentials({ ...value, refreshCredential });
  }

  /** `POST /v1/auth/sessions/refresh`; the family and subject must not change. */
  async refresh(held: Credentials): Promise<Credentials> {
    const next = this.credentials(
      await this.json(
        '/v1/auth/sessions/refresh',
        { refreshCredential: held.refreshCredential, appId: this.config.appId },
        { origin: this.config.webOrigin }
      )
    );
    if (next.familyId !== held.familyId || next.subjectId !== held.subjectId) throw invalid('session');
    return next;
  }

  /** `GET /v1/auth/session`: the session is this app's, in this community, for a person. */
  async verify(held: Credentials): Promise<void> {
    const claims = await this.json('/v1/auth/session', undefined, { bearer: held.accessToken });
    if (
      claims.subjectId !== held.subjectId ||
      claims.familyId !== held.familyId ||
      claims.appId !== this.config.appId ||
      claims.communityId !== this.config.communityId ||
      claims.subjectKind !== 'person'
    ) {
      throw new RelayError(401, 'invalid_relay_session');
    }
  }

  /** `POST /v1/auth/sessions/revoke`: ends this session's family. */
  async revoke(held: Credentials): Promise<void> {
    await this.json('/v1/auth/sessions/revoke', {}, { bearer: held.accessToken });
  }

  /** `GET /v1/auth/agents`: the agents the person enrolled, revoked ones included. */
  async listAgents(held: Credentials): Promise<{ agent: string; kid: string; revoked: boolean }[]> {
    const result = await this.json('/v1/auth/agents', undefined, { bearer: held.accessToken });
    if (!Array.isArray(result.agents)) throw invalid('agents');
    return result.agents.map(row => {
      const value = (row ?? {}) as Record<string, unknown>;
      if (typeof value.kid !== 'string' || typeof value.revoked !== 'boolean') throw invalid('agents');
      return { agent: subject(value.agent), kid: value.kid, revoked: value.revoked };
    });
  }

  /** `POST /v1/auth/agents` under a fresh sign-in: enrols an agent key the person owns. */
  async enrolAgent(
    held: Credentials,
    input: { kid: string; publicKey: string; actions: readonly string[] }
  ): Promise<string> {
    const result = await this.json(
      '/v1/auth/agents',
      { kid: input.kid, publicKey: input.publicKey, appId: this.config.appId, actions: input.actions },
      { bearer: held.accessToken }
    );
    return subject(result.agent);
  }

  /** `GET /v1/delegations`: the live delegations the person gave. */
  async givenDelegations(held: Credentials): Promise<Delegation[]> {
    const result = await this.json('/v1/delegations', undefined, { bearer: held.accessToken });
    if (!Array.isArray(result.given)) throw invalid('delegations');
    return result.given.map(row => {
      const value = (row ?? {}) as Record<string, unknown>;
      if (
        !Array.isArray(value.actions) ||
        !Array.isArray(value.resources) ||
        (value.expiresAt !== null && !Number.isSafeInteger(value.expiresAt))
      ) {
        throw invalid('delegations');
      }
      return {
        delegation: id(value.delegation),
        grantee: subject(value.grantee),
        actions: value.actions.filter((a): a is string => typeof a === 'string'),
        resources: value.resources.filter((r): r is string => typeof r === 'string'),
        expiresAt: value.expiresAt as number | null,
      };
    });
  }

  /** `POST /v1/delegations` under a fresh sign-in: the person delegates `actions` over `resources` until `expiresAt`. */
  async delegate(
    held: Credentials,
    input: { grantee: string; actions: readonly string[]; resources: readonly string[]; expiresAt: number }
  ): Promise<string> {
    const result = await this.json('/v1/delegations', { ...input, redelegable: false }, { bearer: held.accessToken });
    return id(result.delegation);
  }

  /** `POST /v1/delegations/revoke`. */
  async revokeDelegation(held: Credentials, delegation: string): Promise<void> {
    await this.json('/v1/delegations/revoke', { delegation }, { bearer: held.accessToken });
  }

  /** `GET /v1/knowledge/spaces`, every page: the person's active workspaces. */
  async listWorkspaces(held: Credentials): Promise<WorkspaceDescriptor[]> {
    const spaces: WorkspaceDescriptor[] = [];
    let after: string | undefined;
    for (let page = 0; page < 16; page++) {
      const result = await this.json(`/v1/knowledge/spaces${after ? `?after=${after}` : ''}`, undefined, {
        bearer: held.accessToken,
      });
      if (!Array.isArray(result.spaces)) throw invalid('spaces');
      for (const row of result.spaces) {
        if (row && typeof row === 'object' && (row as Record<string, unknown>).state === 'provisioning') continue;
        spaces.push(descriptor(row));
      }
      if (result.next === undefined) return spaces;
      if (typeof result.next !== 'string' || !HEX32.test(result.next)) throw invalid('next');
      after = result.next;
    }
    throw new RelayError(503, 'resource_exhausted');
  }

  /** `POST /v1/knowledge/spaces`: reserves a workspace, the same one again for the same key. */
  async reserveWorkspace(held: Credentials, input: { name: string; key: string }): Promise<string> {
    const reserved = await this.json(
      '/v1/knowledge/spaces',
      { name: input.name, description: '', visibility: 'private', key: input.key },
      { bearer: held.accessToken }
    );
    return id(reserved.id);
  }

  /** `POST /v1/knowledge/link`: binds the signer's key to the person's identity for this workspace. */
  async link(held: Credentials, workspace: string, signer: ServiceSigner): Promise<void> {
    await this.json('/v1/knowledge/link', { workspace, ...proofOf(signer) }, { bearer: held.accessToken });
  }

  /** Links the signer's key, then `POST /v1/knowledge/provision`. */
  async provisionWorkspace(held: Credentials, workspace: string, signer: ServiceSigner): Promise<WorkspaceDescriptor> {
    await this.link(held, workspace, signer);
    const active = descriptor(
      await this.json('/v1/knowledge/provision', { workspace, ...proofOf(signer) }, { bearer: held.accessToken })
    );
    if (active.id !== workspace) throw invalid('workspace');
    return active;
  }

  /**
   * `POST /v1/knowledge/read-grant` (Relay C17 v2): one grant over the named workspaces, proved by the
   * app's signer.
   */
  async readGrant(held: Credentials, signer: ServiceSigner, spaceIds: readonly string[]): Promise<ReadGrant> {
    const result = await this.json(
      '/v1/knowledge/read-grant',
      { ...proofOf(signer), spaceIds },
      { bearer: held.accessToken }
    );
    if (
      typeof result.grant !== 'string' ||
      !/^[A-Za-z0-9_-]{1,16384}$/.test(result.grant) ||
      !Number.isSafeInteger(result.expiresAt) ||
      (result.expiresAt as number) <= this.now() ||
      !Array.isArray(result.spaces)
    ) {
      throw invalid('grant');
    }
    const author = typeof result.author === 'string' && UUID_V4.test(result.author) ? result.author : null;
    return {
      grant: result.grant,
      expiresAt: result.expiresAt as number,
      author,
      spaces: result.spaces.map(descriptor),
    };
  }

  /** `POST /v1/knowledge/authorize` as the app's signer: names the person's author when a read grant named none. */
  async authorizeWrite(held: Credentials, signer: ServiceSigner, workspace: string): Promise<{ author: string }> {
    const result = await this.json(
      '/v1/knowledge/authorize',
      { workspace, ...proofOf(signer), access: 'write' },
      { bearer: held.accessToken }
    );
    if (result.id !== workspace || typeof result.author !== 'string' || !UUID_V4.test(result.author)) {
      throw invalid('author');
    }
    return { author: result.author };
  }

  /**
   * `POST /v1/knowledge/write` (admitted mode): person bearer plus app service token, body in Relay's
   * envelope. Sent once; recover a lost reply with `receipt` under the same key.
   */
  write(held: Credentials, signer: ServiceSigner, workspace: string, key: string, body: Uint8Array) {
    return this.graph('write', held, signer, workspace, key, body);
  }

  /** `GET /v1/knowledge/receipt`: the outcome of the write sent under `key`. */
  receipt(held: Credentials, signer: ServiceSigner, workspace: string, key: string) {
    return this.graph('receipt', held, signer, workspace, key);
  }

  private async graph(
    kind: 'write' | 'receipt',
    held: Credentials,
    signer: ServiceSigner,
    workspace: string,
    key: string,
    body?: Uint8Array
  ): Promise<GraphOutcome> {
    if (!HEX32.test(workspace) || !HEX32.test(key) || !HEX64.test(signer.principal)) throw invalid('graph');
    const path = `/v1/knowledge/${kind}?workspace=${workspace}&key=${key}&proof=${signer.principal}`;
    let response: Response;
    try {
      response = await this.send(`${this.config.apiOrigin}${path}`, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(body ? WRITE_TIMEOUT_MS : 15_000),
        headers: {
          authorization: `Bearer ${held.accessToken}`,
          ...(signer.accessToken ? { 'x-geo-service-token': signer.accessToken } : {}),
          accept: 'application/octet-stream',
          ...(body ? { 'content-type': 'application/octet-stream' } : {}),
        },
        ...(body ? { body: Buffer.from(body) } : {}),
      });
    } catch (error) {
      throw new RelayError(503, 'relay_unavailable', null, error);
    }
    if (!response.ok) await this.answer(response);
    const phase = response.headers.get('x-graph-outcome');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > 1024 * 1024) throw invalid('outcome');
    if (phase !== 'missing' && phase !== 'pending' && phase !== 'applied' && phase !== 'refused')
      throw invalid('outcome');
    return { phase, bytes };
  }

  private async json(
    path: string,
    input?: unknown,
    options: { bearer?: string; origin?: string } = {}
  ): Promise<Record<string, unknown>> {
    return this.answer(await this.call(path, input, options));
  }

  private async call(path: string, input?: unknown, options: { bearer?: string; origin?: string } = {}) {
    if (!path.startsWith('/v1/') || path.includes('..') || path.includes('#')) throw new Error('Invalid Relay route');
    try {
      return await this.send(`${this.config.apiOrigin}${path}`, {
        method: input === undefined ? 'GET' : 'POST',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
        headers: {
          accept: 'application/json',
          ...(input === undefined ? {} : { 'content-type': 'application/json' }),
          ...(options.bearer ? { authorization: `Bearer ${options.bearer}` } : {}),
          ...(options.origin ? { origin: options.origin } : {}),
        },
        body: input === undefined ? undefined : JSON.stringify(input),
      });
    } catch (error) {
      throw new RelayError(503, 'relay_unavailable', null, error);
    }
  }

  private async answer(response: Response): Promise<Record<string, unknown>> {
    const raw = await response.text();
    if (raw.length > JSON_LIMIT) throw invalid('size');
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw invalid('json');
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('json');
    const object = value as Record<string, unknown>;
    if (!response.ok) {
      const code = typeof object.error === 'string' && TOKEN.test(object.error) ? object.error : 'relay_refused';
      const field = typeof object.field === 'string' && TOKEN.test(object.field) ? object.field : null;
      throw new RelayError(response.status, code, field);
    }
    return object;
  }

  private credentials(value: Record<string, unknown>): Credentials {
    return {
      accessToken: text(value.accessToken, 16_384, /^[\x21-\x7e]+$/),
      refreshCredential: text(value.refreshCredential, 4096, /^[\x21-\x7e]+$/),
      subjectId: text(value.subjectId, 32, UUID_V4),
      familyId: text(value.familyId, 256, /^[A-Za-z0-9_-]+$/),
      expiresAt: expiry(value.expiresAt, this.now(), 24 * 60 * 60_000),
    };
  }
}

/** The proof fields of a knowledge call: the key id, and the service token on Path A only. */
function proofOf(signer: ServiceSigner) {
  return { proof: signer.principal, ...(signer.accessToken ? { serviceToken: signer.accessToken } : {}) };
}

function invalid(field: string): RelayError {
  return new RelayError(502, 'invalid_relay_response', field);
}

function text(value: unknown, max: number, shape: RegExp): string {
  if (typeof value !== 'string' || !value.length || value.length > max || !shape.test(value)) throw invalid('text');
  return value;
}

function expiry(value: unknown, now: number, maxAheadMs: number): number {
  if (!Number.isSafeInteger(value) || (value as number) <= now || (value as number) > now + maxAheadMs) {
    throw invalid('expiresAt');
  }
  return value as number;
}

function id(value: unknown): string {
  if (typeof value !== 'string' || !HEX32.test(value)) throw invalid('id');
  return value;
}

/** A subject id, as Relay writes it (dashed) or not, as 32 lowercase hex digits. */
function subject(value: unknown): string {
  return id(typeof value === 'string' ? value.replaceAll('-', '') : value);
}

function descriptor(value: unknown): WorkspaceDescriptor {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('space');
  const row = value as Record<string, unknown>;
  if (row.state !== undefined && row.state !== 'active') throw new RelayError(503, 'provider_unavailable', 'workspace');
  if (typeof row.name !== 'string' || typeof row.visibility !== 'string' || typeof row.role !== 'string') {
    throw invalid('space');
  }
  return { id: id(row.id), branch: id(row.branch), name: row.name, visibility: row.visibility, role: row.role };
}
