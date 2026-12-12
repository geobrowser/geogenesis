import { createHash, createPublicKey, randomBytes, randomUUID, verify as verifySignature } from 'node:crypto';
import { recoverMessageAddress } from 'viem';

import { readGraphEnvelope } from '../graph-envelope';
import type { EditRequest, EditValue } from '~/vendor/geodb-host/edit';

/**
 * In-memory Relay for tests. Checks SIWE signatures, Ed25519 service assertions, origins, tokens and
 * idempotent keys for real; edits are JSON (`fakeCodec`) applied to a graph `fakeReader` reads back.
 */

const hex32 = () => randomUUID().replace(/-/g, '');

/** A statement as GeoDB keeps it: retracted ones stay, inactive; `claims` are statements about it. */
export type Statement = {
  statement: string;
  value: EditValue;
  position?: string | null;
  active: boolean;
  claims: Map<string, Statement[]>;
};
type EntityState = { props: Map<string, Statement[]>; deleted: boolean };
type Graph = Map<string, EntityState>;

export type FakeRelayOptions = {
  issuer?: string;
  webOrigin?: string;
  appId?: string;
  communityId?: string;
  chains?: number[];
  actions?: string[];
  /** The registered signer service: its subject, kid and Ed25519 public key (32 bytes). */
  signer: { subject: string; kid: string; publicKey: Uint8Array };
  now?: () => number;
};

type PersonSession = { subjectId: string; familyId: string; expiresAt: number; revoked: boolean };
type Ceremony = { message: string; address: string; chainId: number; expiresAt: number; used: boolean };
type Workspace = { id: string; branch: string; key: string; owner: string; provisioned: boolean; linked: boolean };

export class FakeRelay {
  readonly issuer: string;
  readonly webOrigin: string;
  readonly appId: string;
  readonly communityId: string;
  readonly chains: number[];
  readonly actions: string[];
  readonly calls: { method: string; path: string }[] = [];
  /** Every edit applied, by branch, in order. */
  readonly edits: { branch: string; edit: EditRequest; kind: number }[] = [];
  /** Answers the next call to `path` (no query) with this status and body, once. */
  private readonly injected = new Map<string, ({ status: number; body: unknown } | null)[]>();
  /** Extra characters on each access token, to test the session cookie's size limit. */
  tokenPadding = 0;
  /** When true, every call fails as a network error. */
  down = false;
  /** When true, `ApplyAndSeal` (kind 2) is refused as an older Relay would. */
  refuseCompound = false;

  private readonly now: () => number;
  private readonly signer: FakeRelayOptions['signer'];
  private readonly ceremonies = new Map<string, Ceremony>();
  private readonly people = new Map<string, PersonSession>();
  private readonly refresh = new Map<string, string>();
  private readonly services = new Set<string>();
  private readonly subjects = new Map<string, string>();
  private readonly authors = new Map<string, string>();
  private readonly grants = new Map<string, { subjectId: string; branches: string[] }>();
  private readonly workspaces = new Map<string, Workspace>();
  private readonly receipts = new Map<string, { versionSeq: number }>();
  readonly graphs = new Map<string, Graph>();
  private versionSeq = 0;
  private readonly heads = new Map<string, string>();

  constructor(options: FakeRelayOptions) {
    this.issuer = options.issuer ?? 'https://relay.test';
    this.webOrigin = options.webOrigin ?? 'https://geo.test';
    this.appId = options.appId ?? 'geo.travel';
    this.communityId = options.communityId ?? 'geo';
    this.chains = options.chains ?? [1, 8453];
    this.actions = options.actions ?? ['knowledge.read', 'knowledge.write', 'knowledge.create'];
    this.signer = options.signer;
    this.now = options.now ?? Date.now;
  }

  /** `after`: let that many calls to `path` through first. */
  inject(path: string, status: number, body: unknown = { error: 'injected' }, after = 0): void {
    const queue = this.injected.get(path) ?? [];
    for (let i = 0; i < after; i++) queue.push(null);
    queue.push({ status, body });
    this.injected.set(path, queue);
  }

  clearInjected(): void {
    this.injected.clear();
    this.lostReplies.clear();
  }

  private readonly lostReplies = new Set<string>();
  /** The next call to `path` is handled, but its reply is lost (a 503, as a dropped connection shows). */
  loseReply(path: string): void {
    this.lostReplies.add(path);
  }

  /** Ends every person session, as a revoke or Relay restart would. */
  expireSessions(): void {
    for (const session of this.people.values()) session.revoked = true;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? 'GET').toUpperCase();
    this.calls.push({ method, path: url.pathname });
    if (this.down) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    if (url.origin !== this.issuer) return json(404, { error: 'not_found' });
    const queued = this.injected.get(url.pathname)?.shift();
    if (queued) return json(queued.status, queued.body);
    const headers = new Headers(init?.headers);
    const raw = init?.body;
    try {
      const response = await this.route(method, url, headers, raw);
      if (this.lostReplies.delete(url.pathname)) return json(503, { error: 'unavailable' });
      return response;
    } catch (error) {
      if (error instanceof Refusal)
        return json(error.status, { error: error.code, ...(error.field ? { field: error.field } : {}) });
      throw error;
    }
  };

  private async route(method: string, url: URL, headers: Headers, raw: unknown): Promise<Response> {
    const body = () => JSON.parse(typeof raw === 'string' ? raw : '{}') as Record<string, unknown>;
    switch (`${method} ${url.pathname}`) {
      case 'GET /v1/time':
        return json(200, { now: this.now() });
      case 'POST /v1/auth/services/assert':
        return json(200, this.assertService(body()));
      case 'POST /v1/auth/siwe/challenge':
        return json(200, this.challenge(headers, body()));
      case 'POST /v1/auth/siwe/verify':
        return this.siweVerify(headers, body());
      case 'GET /v1/auth/session': {
        const session = this.person(headers);
        return json(200, {
          subjectId: session.subjectId,
          familyId: session.familyId,
          appId: this.appId,
          communityId: this.communityId,
          subjectKind: 'person',
          expiresAt: session.expiresAt,
        });
      }
      case 'POST /v1/auth/sessions/refresh':
        return json(200, this.refreshSession(headers, body()));
      case 'POST /v1/auth/sessions/revoke':
        this.person(headers).revoked = true;
        return json(200, { revoked: true });
      case 'POST /v1/knowledge/spaces':
        return json(200, this.reserve(headers, body()));
      case 'GET /v1/knowledge/spaces': {
        const session = this.person(headers);
        const spaces = [...this.workspaces.values()]
          .filter(ws => ws.owner === session.subjectId && ws.provisioned)
          .map(ws => this.descriptor(ws));
        return json(200, { spaces });
      }
      case 'POST /v1/knowledge/link':
      case 'POST /v1/knowledge/provision':
        return json(200, this.provision(url.pathname.endsWith('link'), headers, body()));
      case 'POST /v1/knowledge/read-grant':
        return json(200, this.readGrant(headers, body()));
      case 'POST /v1/knowledge/authorize': {
        const session = this.person(headers);
        const input = body();
        this.service(input.serviceToken, input.proof);
        const ws = this.ownWorkspace(session, input.workspace);
        return json(200, {
          ...this.descriptor(ws),
          grant: 'w',
          expiresAt: this.now() + 5_000,
          author: this.authorOf(session.subjectId),
        });
      }
      case 'POST /v1/knowledge/write':
        return this.write(url, headers, raw as Uint8Array);
      case 'GET /v1/knowledge/receipt':
        return this.receipt(url, headers);
      default:
        return json(404, { error: 'not_found' });
    }
  }

  private assertService(input: Record<string, unknown>) {
    const token = String(input.assertion ?? '');
    const [header, payload, signature] = token.split('.');
    if (!header || !payload || !signature) throw new Refusal(400, 'malformed', 'assertion');
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(this.signer.publicKey)]);
    const ok = verifySignature(
      null,
      Buffer.from(`${header}.${payload}`, 'ascii'),
      createPublicKey({ key: spki, format: 'der', type: 'spki' }),
      Buffer.from(signature, 'base64url')
    );
    const head = JSON.parse(Buffer.from(header, 'base64url').toString()) as { kid?: string };
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>;
    if (!ok || head.kid !== this.signer.kid || claims.iss !== this.signer.subject || claims.app_id !== this.appId) {
      throw new Refusal(401, 'invalid_credential');
    }
    if (claims.aud !== `${this.issuer}/`) throw new Refusal(401, 'invalid_credential', 'audience');
    const accessToken = `svc_${hex32()}`;
    this.services.add(accessToken);
    return { accessToken, expiresAt: this.now() + 120_000, subjectId: this.signer.subject };
  }

  private challenge(headers: Headers, input: Record<string, unknown>) {
    if (headers.get('origin') !== this.webOrigin) throw new Refusal(403, 'forbidden_origin');
    if (input.appId !== this.appId) throw new Refusal(400, 'malformed', 'appId');
    if (typeof input.chainId !== 'number' || !this.chains.includes(input.chainId))
      throw new Refusal(400, 'malformed', 'chainId');
    const ceremonyId = hex32();
    const address = String(input.address);
    const issued = new Date(this.now());
    const expires = new Date(this.now() + 5 * 60_000);
    const iso = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');
    // Relay's format: its own host and URI, a five-minute expiry, the app's resources.
    const message = [
      `${new URL(this.issuer).host} wants you to sign in with your Ethereum account:`,
      address.toLowerCase(),
      '',
      `Authenticate to ${this.appId} for ${this.communityId}.`,
      '',
      `URI: ${this.issuer}/`,
      'Version: 1',
      `Chain ID: ${input.chainId}`,
      `Nonce: ${ceremonyId}`,
      `Issued At: ${iso(issued)}`,
      `Expiration Time: ${iso(expires)}`,
      'Resources:',
      `- urn:geo:app:${this.appId}`,
      `- urn:geo:community:${this.communityId}`,
      ...this.actions.map(action => `- urn:geo:action:${action}`),
    ].join('\n');
    const expiresAt = expires.getTime();
    this.ceremonies.set(ceremonyId, { message, address, chainId: input.chainId, expiresAt, used: false });
    return { ceremonyId, expiresAt, message };
  }

  private async siweVerify(headers: Headers, input: Record<string, unknown>): Promise<Response> {
    if (headers.get('origin') !== this.webOrigin) throw new Refusal(403, 'forbidden_origin');
    const ceremony = this.ceremonies.get(String(input.ceremonyId));
    if (!ceremony || ceremony.used || ceremony.expiresAt <= this.now() || ceremony.message !== input.message) {
      throw new Refusal(401, 'invalid_credential');
    }
    ceremony.used = true;
    const recovered = await recoverMessageAddress({
      message: ceremony.message,
      signature: input.signature as `0x${string}`,
    });
    if (recovered.toLowerCase() !== ceremony.address.toLowerCase()) throw new Refusal(401, 'invalid_credential');
    const subjectId = this.subjectOf(ceremony.address);
    const issued = this.issue(subjectId, hex32());
    return json(200, issued.body, {
      'set-cookie': `geo_refresh.${this.appId}=${issued.refresh}; Path=/v1/auth; HttpOnly; Secure`,
    });
  }

  private refreshSession(headers: Headers, input: Record<string, unknown>) {
    if (headers.get('origin') !== this.webOrigin) throw new Refusal(403, 'forbidden_origin');
    const family = this.refresh.get(String(input.refreshCredential));
    if (!family) throw new Refusal(401, 'invalid_credential');
    this.refresh.delete(String(input.refreshCredential));
    const [subjectId, familyId] = family.split(':') as [string, string];
    const issued = this.issue(subjectId, familyId);
    return { ...issued.body, refreshCredential: issued.refresh };
  }

  private issue(subjectId: string, familyId: string) {
    const accessToken = `acc_${hex32()}${randomBytes(Math.ceil(this.tokenPadding / 2)).toString('hex')}`;
    const refresh = `ref_${hex32()}`;
    const expiresAt = this.now() + 15 * 60_000;
    this.people.set(accessToken, { subjectId, familyId, expiresAt, revoked: false });
    this.refresh.set(refresh, `${subjectId}:${familyId}`);
    return { body: { accessToken, subjectId, familyId, expiresAt }, refresh };
  }

  private reserve(headers: Headers, input: Record<string, unknown>) {
    const session = this.person(headers);
    const key = String(input.key);
    const held = [...this.workspaces.values()].find(ws => ws.key === key && ws.owner === session.subjectId);
    if (held) return { id: held.id };
    const ws: Workspace = {
      id: hex32(),
      branch: hex32(),
      key,
      owner: session.subjectId,
      provisioned: false,
      linked: false,
    };
    this.workspaces.set(ws.id, ws);
    return { id: ws.id };
  }

  private provision(link: boolean, headers: Headers, input: Record<string, unknown>) {
    const session = this.person(headers);
    this.service(input.serviceToken, input.proof);
    const ws = this.workspaces.get(String(input.workspace));
    if (!ws || ws.owner !== session.subjectId) throw new Refusal(403, 'forbidden_resource');
    if (link) {
      ws.linked = true;
      return { linked: true };
    }
    if (!ws.linked) throw new Refusal(409, 'stale_epoch');
    ws.provisioned = true;
    return this.descriptor(ws);
  }

  private readGrant(headers: Headers, input: Record<string, unknown>) {
    const session = this.person(headers);
    this.service(input.serviceToken, input.proof);
    const wanted = Array.isArray(input.spaceIds) ? (input.spaceIds as string[]) : null;
    const spaces = [...this.workspaces.values()].filter(
      ws => ws.owner === session.subjectId && ws.provisioned && (!wanted || wanted.includes(ws.id))
    );
    const grant = Buffer.from(hex32(), 'hex').toString('base64url');
    this.grants.set(grant, { subjectId: session.subjectId, branches: spaces.map(ws => ws.branch) });
    return {
      grant,
      expiresAt: this.now() + 600_000,
      truncated: false,
      author: this.authorOf(session.subjectId),
      spaces: spaces.map(ws => this.descriptor(ws)),
    };
  }

  private write(url: URL, headers: Headers, raw: Uint8Array): Response {
    const session = this.person(headers);
    this.service(headers.get('x-geo-service-token'), url.searchParams.get('proof'));
    const ws = this.ownWorkspace(session, url.searchParams.get('workspace'));
    const key = String(url.searchParams.get('key'));
    const held = this.receipts.get(`${ws.id}:${key}`);
    if (held) return receipt(held.versionSeq);
    const envelope = readGraphEnvelope(new Uint8Array(raw));
    if (envelope.kind === 2 && this.refuseCompound) throw new Refusal(400, 'malformed_request');
    if (envelope.kind === 1) {
      this.receipts.set(`${ws.id}:${key}`, { versionSeq: this.versionSeq });
      return receipt(this.versionSeq);
    }
    const edit = JSON.parse(Buffer.from(envelope.request).toString('utf8')) as EditRequest;
    if (edit.space !== ws.branch || edit.key !== key) throw new Refusal(403, 'forbidden_action', 'graph_operation');
    // As Relay: an edit names the head it was made at; GeoDB refuses it once the head moved.
    if (!edit.expectedHead) throw new Refusal(400, 'invalid_envelope', 'graph_request');
    if (edit.expectedHead !== this.headOf(ws.branch)) {
      return new Response(Buffer.from('PredecessorVersionMismatch'), {
        status: 200,
        headers: { 'x-graph-outcome': 'refused' },
      });
    }
    if (!edit.authors?.length || edit.authors[0] !== this.authorOf(session.subjectId)) {
      return new Response(Buffer.from('author'), { status: 200, headers: { 'x-graph-outcome': 'refused' } });
    }
    if (!this.checksHold(ws.branch, edit)) {
      return new Response(Buffer.from('StatementCheckFailed'), {
        status: 200,
        headers: { 'x-graph-outcome': 'refused' },
      });
    }
    this.apply(ws.branch, edit);
    this.edits.push({ branch: ws.branch, edit, kind: envelope.kind });
    this.versionSeq += 1;
    this.heads.set(ws.branch, headHex(`${ws.branch}:${this.versionSeq}`));
    this.receipts.set(`${ws.id}:${key}`, { versionSeq: this.versionSeq });
    if (envelope.sealKey) this.receipts.set(`${ws.id}:${envelope.sealKey}`, { versionSeq: this.versionSeq });
    return receipt(this.versionSeq);
  }

  /** The branch's sealed head: a provisioned workspace starts at its template's version. */
  headOf(branch: string): string {
    return this.heads.get(branch) ?? headHex(`${branch}:template`);
  }

  private receipt(url: URL, headers: Headers): Response {
    const session = this.person(headers);
    const ws = this.ownWorkspace(session, url.searchParams.get('workspace'));
    const held = this.receipts.get(`${ws.id}:${url.searchParams.get('key')}`);
    if (!held) return new Response(new Uint8Array(), { status: 200, headers: { 'x-graph-outcome': 'missing' } });
    return receipt(held.versionSeq);
  }

  private checksHold(branch: string, edit: EditRequest): boolean {
    const held = new Map<string, boolean>();
    for (const state of this.graphs.get(branch)?.values() ?? [])
      for (const list of state.props.values()) for (const s of list) held.set(s.statement, s.active);
    return (edit.statementChecks ?? []).every(check => held.get(check.statement) === check.active);
  }

  private apply(branch: string, edit: EditRequest): void {
    const graph = this.graphs.get(branch) ?? new Map<string, EntityState>();
    this.graphs.set(branch, graph);
    const entity = (id: string) => {
      let state = graph.get(id);
      if (!state) {
        state = { props: new Map(), deleted: false };
        graph.set(id, state);
      }
      return state;
    };
    const statements = new Map<string, Statement>();
    for (const state of graph.values())
      for (const list of state.props.values()) for (const held of list) statements.set(held.statement, held);
    // A statement's claims, or an entity's properties.
    const propsOf = (target: string | { statement: string }) => {
      if (typeof target === 'string') return entity(target).props;
      const held = statements.get(target.statement);
      if (!held) throw new Error(`no statement ${target.statement}`);
      return held.claims;
    };
    for (const intent of edit.intents) {
      if (intent.op === 'createEntity') entity(intent.entity).deleted = false;
      else if (intent.op === 'deleteEntity' && typeof intent.entity === 'string') entity(intent.entity).deleted = true;
      else if (intent.op === 'unset') propsOf(intent.entity).delete(intent.property);
      else if (intent.op === 'setActive') {
        const held = statements.get(intent.statement);
        if (!held) throw new Error(`no statement ${intent.statement}`);
        held.active = intent.active;
      } else if (intent.op === 'add' || intent.op === 'set' || intent.op === 'put') {
        const props = propsOf(intent.entity);
        const next: Statement = {
          statement: intent.statement,
          value: intent.value,
          position: intent.position ?? null,
          active: true,
          claims: new Map(),
        };
        statements.set(next.statement, next);
        if (intent.op === 'set') props.set(intent.property, [next]);
        else props.set(intent.property, [...(props.get(intent.property) ?? []), next]);
      }
    }
  }

  /** One entity as the reader would see it; null when deleted or never made. */
  entityOf(branch: string, id: string) {
    const state = this.graphs.get(branch)?.get(id);
    return state && !state.deleted ? { id, props: state.props } : null;
  }

  /** The branch's entities typed `type`, as the reader would see them. */
  entitiesOfType(branch: string, type: string, typesProperty: string) {
    const graph = this.graphs.get(branch) ?? new Map<string, EntityState>();
    return [...graph.entries()]
      .filter(([, state]) => !state.deleted)
      .filter(([, state]) =>
        (state.props.get(typesProperty) ?? []).some(
          s => s.active && s.value.kind === 'reference' && s.value.ref === type
        )
      )
      .map(([id, state]) => ({ id, props: state.props }));
  }

  /** The branches a read grant covers; throws for a grant this Relay did not issue. */
  grantBranches(token: Uint8Array): string[] {
    const held = this.grants.get(Buffer.from(token).toString('base64url'));
    if (!held) throw new Error('unknown grant');
    return held.branches;
  }

  workspaceCount(): number {
    return this.workspaces.size;
  }

  private person(headers: Headers): PersonSession {
    const bearer = headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
    const session = this.people.get(bearer);
    if (!session || session.revoked || session.expiresAt <= this.now()) throw new Refusal(401, 'invalid_credential');
    return session;
  }

  private service(token: unknown, proof: unknown): void {
    if (typeof token !== 'string' || !this.services.has(token))
      throw new Refusal(403, 'forbidden_action', 'serviceToken');
    if (typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof)) throw new Refusal(400, 'malformed', 'proof');
  }

  private ownWorkspace(session: PersonSession, id: unknown): Workspace {
    const ws = this.workspaces.get(String(id));
    if (!ws || ws.owner !== session.subjectId || !ws.provisioned) throw new Refusal(403, 'forbidden_resource');
    return ws;
  }

  private descriptor(ws: Workspace) {
    return {
      id: ws.id,
      branch: ws.branch,
      name: 'My trips',
      description: '',
      visibility: 'private',
      role: 'owner',
      revision: 1,
      state: 'active',
    };
  }

  private subjectOf(address: string): string {
    const key = address.toLowerCase();
    let subject = this.subjects.get(key);
    if (!subject) {
      subject = randomUUID().replace(/-/g, '');
      this.subjects.set(key, subject);
    }
    return subject;
  }

  private authorOf(subjectId: string): string {
    let author = this.authors.get(subjectId);
    if (!author) {
      author = randomUUID().replace(/-/g, '');
      this.authors.set(subjectId, author);
    }
    return author;
  }
}

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly field?: string
  ) {
    super(code);
  }
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function headHex(label: string): string {
  return createHash('sha256').update(label).digest('hex');
}

function receipt(versionSeq: number): Response {
  return new Response(Buffer.from(JSON.stringify({ durable: true, versionSeq })), {
    status: 200,
    headers: { 'x-graph-outcome': 'applied', 'content-type': 'application/octet-stream' },
  });
}
