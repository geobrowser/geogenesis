/**
 * The host: one WebSocket a store, a promise request API, stream multiplexing by stream id,
 * reconnect on close.
 *
 * By default (when `HostOptions.Worker` is omitted), each session drives the ABI 4 WASM push pool
 * (`PushConnection` / `geodb_conn_*`) directly in-thread over `WebSocket` — no `Worker`, no
 * `SharedArrayBuffer`, no `Atomics.wait`, and no `COOP`/`COEP` header requirement in browsers.
 * When `HostOptions.Worker` is explicitly provided (e.g. test doubles or dedicated worker opt-in),
 * the host falls back to the serialized worker command bridge over `Ring`.
 *
 * A silent peer is the host's timers' to end: a request's frames not back within `requestTimeoutMs`
 * reject `Timeout` and the stream is cancelled at the node; a handshake or heartbeat that never
 * finishes closes the socket.
 *
 * Writes run under a policy of their own: an edit is built in the module and sent with its value
 * frames, never retried or cancelled; a receipt not back in `writeTimeoutMs`, a connection lost
 * after the request left, or the node's own `OutcomeUnknown` rejects `OutcomeUnknown` with the
 * request's key, which `receiptFor` resolves.
 */
import {
  exhaustedOf, pagesResponse, searchResponse, type Codec, type DeleteBranchArgs, type DiffRangeArgs, type DraftPush, type ErrorInfo, type FetchNextArgs, type Forked,
  type ForkBranchArgs, type GqlFetchNextArgs, type HybridSearchArgs, type LexicalSearchArgs, type GqlArgs, type ListSpacesArgs, type ListVersionsArgs, type MergeBranchArgs, type MergeReply,
  type PreparePublishArgs, type PreparedPublish, type PublishedReply, type QueryArgs, type ReadBlobArgs, type RebaseBranchArgs,
  type Receipt, type ReceiptForArgs, type SaveBranchArgs, type ScreenBundleArgs, type ScreenBundleFetchNextArgs, type SubmitPublishArgs, type SubscribeArgs, type SubscribeDraftsArgs, type VectorSearchArgs,
} from "./codec";
import type { EditRequest } from "./edit";
import { decodeFrameHeader, FRAME_HEADER_BYTES, Opcode, type Frame } from "./frame";
import {
  CLIENT_ABI,
  DEFAULT_FRAME_ROOM,
  DEFAULT_MAX_PAYLOAD,
  instantiate,
  ModuleError,
  PushConnection,
  type ConnectOptions,
  type GeodbExports,
} from "./module";
import type { Command, Reply } from "./protocol";
import { Ring } from "./ring";

export type Endpoint = {
  readonly id: string;
  /** The node's wire carrier: `ws://` / `wss://`, or `tcp://` / `unix://` with `@geo/geodb-host/node`. */
  readonly url: string;
  /** The node's key id to pin the handshake to, 64 hex digits; absent, no pin is required. */
  readonly nodePin?: string;
  readonly maxPayload?: number;
  readonly ringBytes?: number;
  readonly reconnect?: ReconnectPolicy;
  /** A bearer token presented again after every reconnect: a session that reads, never writes. */
  readonly bearer?: Uint8Array;
  /**
   * A proved session (docs/api/10 §1.1: a write needs one), taken over `bearer`: the principal's
   * key id (64 hex digits) named at the handshake, the token, and the host's signer, which answers
   * the principal's signature envelope (its wire bytes: an ed25519 or a `p256_webauthn` assertion)
   * over the session's 32-byte digest. It is asked once a handshake, every reconnect included.
   * An empty `token` proves the grant the handshake answered for a key the node's binding lists
   * (a service's carrier for its scoped sessions, `Session.openScope`).
   */
  readonly proof?: Proof;
  /** What the connection speaks beside the session's grammars (`ConnectOptions.speaks`, DR-153). */
  readonly speaks?: number;
};

/** The proved session's principal, token and signer (`Endpoint.proof`). */
export type Proof = {
  readonly principal: string;
  readonly token: Uint8Array;
  readonly sign: (digest: Uint8Array) => Promise<Uint8Array>;
};

export type ReconnectPolicy = {
  readonly attempts: number;
  readonly minDelayMs: number;
  readonly maxDelayMs: number;
};

export const defaultReconnect: ReconnectPolicy = { attempts: 5, minDelayMs: 250, maxDelayMs: 8000 };

/** A request's payload under its opcode: the module's encoders (`Codec`) behind one interface. */
export interface PayloadEncoder<Request> {
  readonly opcode: number;
  encode(request: Request): Uint8Array | Promise<Uint8Array>;
}

/** The module's encoders as `PayloadEncoder`s, one a verb, each opcode the module's own. */
export function encoders(codec: Codec) {
  return {
    query: { opcode: codec.opcode("query"), encode: (args: QueryArgs) => codec.encodeQuery(args) } satisfies PayloadEncoder<QueryArgs>,
    gql: { opcode: codec.opcode("query"), encode: (args: GqlArgs) => codec.encodeGql(args) } satisfies PayloadEncoder<GqlArgs>,
    gqlFetchNext: { opcode: codec.opcode("fetch_next"), encode: (args: GqlFetchNextArgs) => codec.encodeFetchNextGql(args) } satisfies PayloadEncoder<GqlFetchNextArgs>,
    screenBundle: { opcode: codec.opcode("query"), encode: (args: ScreenBundleArgs) => codec.encodeScreenBundle(args) } satisfies PayloadEncoder<ScreenBundleArgs>,
    screenBundleNext: { opcode: codec.opcode("fetch_next"), encode: (args: ScreenBundleFetchNextArgs) => codec.encodeScreenBundleNext(args) } satisfies PayloadEncoder<ScreenBundleFetchNextArgs>,
    fetchNext: { opcode: codec.opcode("fetch_next"), encode: (args: FetchNextArgs) => codec.encodeFetchNext(args) } satisfies PayloadEncoder<FetchNextArgs>,
    listSpaces: { opcode: codec.opcode("list_spaces"), encode: (args: ListSpacesArgs) => codec.encodeListSpaces(args) } satisfies PayloadEncoder<ListSpacesArgs>,
    listVersions: { opcode: codec.opcode("list_versions"), encode: (args: ListVersionsArgs) => codec.encodeListVersions(args) } satisfies PayloadEncoder<ListVersionsArgs>,
    diffRange: { opcode: codec.opcode("diff_range"), encode: (args: DiffRangeArgs) => codec.encodeDiffRange(args) } satisfies PayloadEncoder<DiffRangeArgs>,
    search: { opcode: codec.opcode("search"), encode: (args: LexicalSearchArgs) => codec.encodeSearchLexical(args) } satisfies PayloadEncoder<LexicalSearchArgs>,
    searchVector: { opcode: codec.opcode("search"), encode: (args: VectorSearchArgs) => codec.encodeSearchVector(args) } satisfies PayloadEncoder<VectorSearchArgs>,
    searchHybrid: { opcode: codec.opcode("search"), encode: (args: HybridSearchArgs) => codec.encodeSearchHybrid(args) } satisfies PayloadEncoder<HybridSearchArgs>,
    receiptFor: { opcode: codec.opcode("receipt_for"), encode: (args: ReceiptForArgs) => codec.encodeReceiptFor(args) } satisfies PayloadEncoder<ReceiptForArgs>,
    readBlob: { opcode: codec.opcode("read_blob"), encode: (args: ReadBlobArgs) => codec.encodeReadBlob(args) } satisfies PayloadEncoder<ReadBlobArgs>,
  };
}

export function pagesOf(codec: Codec, frames: readonly Frame[]) {
  const pages = frames.filter(frame => frame.header.opcode === Opcode.page).map(frame => codec.flattenPage(frame.payload));
  if (!pages.length) throw new HostError("NoPage", "The stream answered no page frame.");
  return pagesResponse(pages);
}

export function searchOf(codec: Codec, frames: readonly Frame[]) {
  const page = frames.find(frame => frame.header.opcode === Opcode.lexical_search);
  if (!page) throw new HostError("NoPage", "The stream answered no search page frame.");
  return searchResponse(codec.flattenSearch(page.payload));
}

export type HostOptions = {
  /** The compiled client module's bytes (`zig build client-wasm` → `zig-out/wasm/geodb-client.wasm`). */
  readonly wasm: ArrayBuffer;
  /** Optional worker URL; unused in direct ABI 4 push mode (when `Worker` is omitted). */
  readonly workerUrl?: URL;
  readonly WebSocket?: typeof WebSocket;
  /** Optional custom Worker constructor; omit to run non-blocking ABI 4 WASM directly in-thread. */
  readonly Worker?: typeof Worker;
  readonly entropy?: (out: Uint8Array) => void;
  /** How long a pending command may wait on the peer before the host closes the socket. */
  readonly commandTimeoutMs?: number;
  /** The idle heartbeat interval in ms; default 15 s, `0` disables heartbeats. */
  readonly heartbeatMs?: number;
  /** How long a heartbeat may wait for its echo; default 5 s. */
  readonly heartbeatTimeoutMs?: number;
  /** The requests one session holds in flight at once, default 4. */
  readonly maxInFlight?: number;
  /** How long a request may wait for its frames before it rejects `Timeout` and cancels; default `commandTimeoutMs`. */
  readonly requestTimeoutMs?: number;
  readonly trace?: (event: TraceEvent) => void;
  readonly decodeError?: (payload: Uint8Array) => ErrorInfo;
  readonly codec?: Codec;
  readonly writeTimeoutMs?: number;
  /** Hard ceiling for write timeout extensions while outbound `ws.bufferedAmount` makes forward drain progress (O6). */
  readonly maxWriteTimeoutMs?: number;
  /** Total JS patch budget across active live subscriptions (`sum(credits_i) * maxPayload <= jsPatchBudgetBytes`, O6). */
  readonly jsPatchBudgetBytes?: number;
};

export const DEFAULT_WRITE_TIMEOUT_MS = 32_000;
export const DEFAULT_MAX_WRITE_TIMEOUT_MS = 120_000;
export const DEFAULT_JS_PATCH_BUDGET_BYTES = 8 * 1024 * 1024;
/** Inbound `feedDirect` chunk ceiling (`rx_cap / 2` = 1 MiB) so > 2 MiB socket bursts never overflow `PushPool`. */
export const DIRECT_FEED_CHUNK_BYTES = 1 << 20;
/** Outbound `ws.send` pacing chunk ceiling and `bufferedAmount` high-water mark (O6). */
export const OUTBOUND_CHUNK_BYTES = 256 * 1024;
export const OUTBOUND_HIGH_WATER_BYTES = 512 * 1024;

export type TraceEvent =
  | { readonly kind: "socket-open" | "socket-close"; readonly url: string }
  | { readonly kind: "worker-start" }
  | { readonly kind: "handshake"; readonly url: string; readonly reconnect: boolean }
  | { readonly kind: "socket-in" | "socket-out"; readonly bytes: number }
  | { readonly kind: "frame"; readonly opcode: number; readonly streamId: number; readonly last: boolean; readonly payloadBytes: number; readonly awaited: boolean }
  | { readonly kind: "pump-failed"; readonly status: string; readonly message: string }
  | { readonly kind: "heartbeat-missed"; readonly url: string }
  | { readonly kind: "cancel"; readonly streamId: number; readonly atNode: boolean }
  | { readonly kind: "retry"; readonly first: number; readonly retried: number; readonly requested: number; readonly limit: number; readonly fits: number | null };

export type SessionState = "connecting" | "open" | "reconnecting" | "closed";

export interface Reads {
  readonly state: SessionState;
  submit<Request>(encoder: PayloadEncoder<Request>, request: Request, options?: { until?: (frame: Frame) => boolean; signal?: AbortSignal }): Promise<Frame[]>;
  submitSized<Request extends { readonly first: number }>(encoder: PayloadEncoder<Request>, request: Request, options?: { until?: (frame: Frame) => boolean; signal?: AbortSignal }): Promise<{ frames: Frame[]; first: number }>;
  applyEdit(request: EditRequest): Promise<Receipt>;
  saveBranch(args: SaveBranchArgs): Promise<Receipt>;
  receiptFor(args: ReceiptForArgs, options?: { signal?: AbortSignal }): Promise<Receipt | null>;
  readBlob(args: ReadBlobArgs, options?: { signal?: AbortSignal }): Promise<Uint8Array>;
  subscribeView?(
    args: SubscribeArgs,
    handlers: {
      readonly onFrame: (frame: Frame) => void;
      readonly onEnd?: (cause: Error | null) => void;
    },
  ): Promise<ViewSubscription>;
  subscribeDrafts?(
    args: SubscribeDraftsArgs,
    handlers: {
      readonly onPush: (push: DraftPush) => void;
      readonly onEnd?: (cause: Error | null) => void;
    },
  ): Promise<DraftSubscription>;
  capabilities?(): Promise<bigint>;
  close(): Promise<void>;
}

export class Scope implements Reads {
  readonly session: Session;
  readonly slot: number;
  private readonly generation: number;
  private closed = false;

  constructor(session: Session, slot: number, generation: number) {
    this.session = session;
    this.slot = slot;
    this.generation = generation;
  }

  get state(): SessionState {
    return this.live() ? this.session.state : "closed";
  }

  live(): boolean {
    return !this.closed && this.session.generation === this.generation && this.session.state === "open";
  }

  private check(): number {
    if (this.closed) throw new HostError("ScopeClosed", `Scope ${this.slot} is closed.`);
    if (this.session.generation !== this.generation)
      throw new HostError("ScopeLost", `Scope ${this.slot} was lost with its connection.`);
    return this.slot;
  }

  async submit<Request>(encoder: PayloadEncoder<Request>, request: Request, options: { until?: (frame: Frame) => boolean; signal?: AbortSignal } = {}): Promise<Frame[]> {
    return this.session.submitIn(this.check(), encoder, request, options);
  }

  async submitSized<Request extends { readonly first: number }>(encoder: PayloadEncoder<Request>, request: Request, options: { until?: (frame: Frame) => boolean; signal?: AbortSignal } = {}): Promise<{ frames: Frame[]; first: number }> {
    return this.session.submitSizedIn(this.check(), encoder, request, options);
  }

  async applyEdit(request: EditRequest): Promise<Receipt> {
    return this.session.applyEditIn(this.check(), request);
  }

  async saveBranch(args: SaveBranchArgs): Promise<Receipt> {
    return this.session.saveBranchIn(this.check(), args);
  }

  async receiptFor(args: ReceiptForArgs, options: { signal?: AbortSignal } = {}): Promise<Receipt | null> {
    return this.session.receiptForIn(this.check(), args, options);
  }

  async readBlob(args: ReadBlobArgs, options: { signal?: AbortSignal } = {}): Promise<Uint8Array> {
    return this.session.readBlobIn(this.check(), args, options);
  }

  async subscribeView(
    args: SubscribeArgs,
    handlers: {
      readonly onFrame: (frame: Frame) => void;
      readonly onEnd?: (cause: Error | null) => void;
    },
  ): Promise<ViewSubscription> {
    return this.session.subscribeViewIn(this.check(), args, handlers);
  }

  async subscribeDrafts(
    args: SubscribeDraftsArgs,
    handlers: {
      readonly onPush: (push: DraftPush) => void;
      readonly onEnd?: (cause: Error | null) => void;
    },
  ): Promise<DraftSubscription> {
    return this.session.subscribeDraftsIn(this.check(), args, handlers);
  }

  async capabilities(): Promise<bigint> {
    this.check();
    return this.session.capabilities();
  }

  onClose(listener: (cause: Error | null) => void): () => void {
    return this.session.onClose(listener);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.session.generation !== this.generation || this.session.state !== "open") return;
    await this.session.closeScope(this.slot);
  }
}

export type ExhaustedFigures = {
  readonly requested: number;
  readonly limit: number;
  readonly fits: number | null;
  readonly first: number;
  readonly retried: number | null;
};

export class HostError extends Error {
  readonly code: string;
  readonly refusal: Uint8Array | null;
  readonly detail: ErrorInfo | null;
  figures: ExhaustedFigures | null = null;
  key: string | null = null;
  constructor(code: string, message: string, refusal: Uint8Array | null = null, detail: ErrorInfo | null = null) {
    super(message);
    this.code = code;
    this.refusal = refusal;
    this.detail = detail;
  }
}

type Pending = {
  readonly resolve: (reply: Reply) => void;
  readonly reject: (cause: Error) => void;
  readonly timer: ReturnType<typeof setTimeout> | null;
};

type ControlWaiter = {
  readonly expectedOpcode: number;
  readonly resolve: (frame: Frame) => void;
  readonly reject: (cause: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
};

type StreamSink = {
  readonly frames: Frame[];
  readonly resolve: (frames: Frame[]) => void;
  readonly reject: (cause: Error) => void;
  readonly until: (frame: Frame) => boolean;
  cancelled: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  live?: { readonly onReply: () => void; readonly onFrame: (frame: Frame) => void; replied: boolean };
};

export class GeodbHost {
  private readonly sessions = new Map<string, Session>();
  private serial = 0;
  private compiled: Promise<WebAssembly.Module> | null = null;
  readonly options: HostOptions;

  constructor(options: HostOptions) {
    this.options = options;
  }

  private module(): Promise<WebAssembly.Module> {
    this.compiled ??= WebAssembly.compile(this.options.wasm).catch(err => {
      this.compiled = null;
      throw err;
    });
    return this.compiled;
  }

  async open(endpoint: Endpoint): Promise<Session> {
    const shared = endpoint.bearer === undefined && endpoint.proof === undefined;
    const key = shared ? endpoint.id : `${endpoint.id}#${++this.serial}`;
    let session = shared ? this.sessions.get(key) : undefined;
    if (session && session.state !== "closed") {
      await session.ready();
      return session;
    }
    session = new Session(this.options, endpoint, () => this.sessions.delete(key), () => this.module());
    this.sessions.set(key, session);
    await session.ready();
    return session;
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.sessions.values()].map(session => session.close()));
  }
}

export class Session implements Reads {
  state: SessionState = "connecting";
  private readonly direct: boolean;
  private pushExports: GeodbExports | null = null;
  private push: PushConnection | null = null;
  private control: ControlWaiter | null = null;
  private worker: Worker | null = null;
  private socket: WebSocket | null = null;
  private ring: Ring | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly queue: { command: Command; pending: Pending }[] = [];
  private inFlight = false;
  private readonly streams = new Map<number, StreamSink>();
  private pumping = false;
  private feeding: Promise<void> = Promise.resolve();
  private attempts = 0;
  private closedByUser = false;
  private established = false;
  private starting: Promise<void> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private inFlightCount = 0;
  private readonly slotWaiters: (() => void)[] = [];
  private readonly closeListeners = new Set<(cause: Error | null) => void>();
  private readonly txQueue: Uint8Array[] = [];
  private txDrainTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly streamCredits = new Map<number, number>();
  private outstandingLiveCredits = 0;
  generation = 0;
  private readonly options: HostOptions;
  readonly endpoint: Endpoint;
  private readonly onGone: () => void;
  private readonly compileModule: () => Promise<WebAssembly.Module>;

  constructor(
    options: HostOptions,
    endpoint: Endpoint,
    onGone: () => void,
    compileModule: () => Promise<WebAssembly.Module> = () => WebAssembly.compile(options.wasm),
  ) {
    this.options = options;
    this.endpoint = endpoint;
    this.onGone = onGone;
    this.compileModule = compileModule;
    this.direct = options.Worker === undefined;
  }

  onClose(listener: (cause: Error | null) => void): () => void {
    this.closeListeners.add(listener);
    return () => { this.closeListeners.delete(listener); };
  }

  ready(): Promise<void> {
    this.starting ??= this.start();
    return this.starting;
  }

  async start(): Promise<void> {
    if (this.direct) {
      try {
        const mod = await this.compileModule();
        const exports = await instantiate(mod);
        const abi = exports.geodb_abi_revision?.() ?? 1;
        if (abi !== CLIENT_ABI)
          throw new HostError("protocol", `The module's ABI is ${abi}, this SDK binds ${CLIENT_ABI}.`);
        this.pushExports = exports;
        this.push = PushConnection.open(exports);
        await this.connect();
      } catch (cause) {
        this.socket?.close();
        this.terminate(cause instanceof Error ? cause : new HostError("Start", String(cause)));
        throw cause;
      }
      return;
    }

    const WorkerCtor = this.options.Worker!;
    // Vendored without worker.ts: a bundler resolves `new URL("./worker.js", import.meta.url)` at
    // build time and fails, so a caller opting into a worker names its URL.
    const url = this.options.workerUrl;
    if (!url) throw new HostError("Start", "A worker needs options.workerUrl.");
    this.worker = new WorkerCtor(url, { type: "module" });
    this.options.trace?.({ kind: "worker-start" });
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new HostError("WorkerTimeout", "The worker did not start.")), this.timeout());
      this.worker!.onmessage = (event: MessageEvent<Reply>) => {
        if (event.data.type === "ready") { clearTimeout(timer); resolve(); }
      };
      this.worker!.onerror = (event: ErrorEvent) => { clearTimeout(timer); reject(new HostError("WorkerFailed", event.message)); };
    });
    await ready;
    this.worker.onmessage = (event: MessageEvent<Reply>) => this.receive(event.data);
    this.worker.onerror = (event: ErrorEvent) => this.failAll(new HostError("WorkerFailed", event.message));
    this.ring = new Ring(Ring.create(this.endpoint.ringBytes ?? 1 << 20));
    try {
      await this.command({ type: "init", id: 0, wasm: this.options.wasm, ring: this.ring.buffer });
      await this.connect();
    } catch (cause) {
      this.socket?.close();
      this.terminate(cause instanceof Error ? cause : new HostError("Start", String(cause)));
      throw cause;
    }
  }

  private timeout(): number {
    return this.options.commandTimeoutMs ?? 20_000;
  }

  private async connect(): Promise<void> {
    this.state = this.attempts ? "reconnecting" : "connecting";
    await this.openSocket();
    const seed = new Uint8Array(32);
    (this.options.entropy ?? (out => crypto.getRandomValues(out)))(seed);
    const node = this.endpoint.nodePin ? hexBytes(this.endpoint.nodePin) : null;
    const proof = this.endpoint.proof ?? null;
    const options: ConnectOptions = {
      principal: proof ? hexBytes(proof.principal) : null, seed, node, requirePin: node !== null, maxPayload: this.endpoint.maxPayload ?? DEFAULT_MAX_PAYLOAD,
      ...(this.endpoint.speaks !== undefined ? { speaks: this.endpoint.speaks } : {}),
    };

    if (this.direct) {
      const conn = this.push!;
      this.runPush(() => { conn.beginHandshake(options); this.flushTx(); });
      const reply = await this.awaitControl(Opcode.handshake, "connect");
      this.runPush(() => conn.completeHandshake(reply.payload, node, node !== null));
      this.generation += 1;
      if (proof) await this.proveDirect(proof);
      else if (this.endpoint.bearer) {
        this.runPush(() => { conn.beginAuthenticate(this.endpoint.bearer!, null); this.flushTx(); });
        await this.awaitControl(Opcode.authenticate, "authenticateBearer");
        this.runPush(() => conn.markAuthenticated());
      }
      this.state = "open";
      this.options.trace?.({ kind: "handshake", url: this.endpoint.url, reconnect: this.established });
      this.established = true;
      this.attempts = 0;
      this.startHeartbeat();
      this.pollDirect();
      return;
    }

    await this.command({ type: "connect", id: 0, options });
    this.generation += 1;
    if (proof) await this.prove(proof);
    else if (this.endpoint.bearer) await this.command({ type: "authenticateBearer", id: 0, token: this.endpoint.bearer });
    this.state = "open";
    this.options.trace?.({ kind: "handshake", url: this.endpoint.url, reconnect: this.established });
    this.established = true;
    this.attempts = 0;
    this.startHeartbeat();
  }

  private async proveDirect(given: Proof): Promise<void> {
    const conn = this.push!;
    let proof = given;
    if (!proof.token.length) {
      const grant = this.runPush(() => conn.grant());
      if (!grant) throw new HostError("NoGrant", "The node answered no grant for the carrier's key.");
      proof = { ...given, token: grant };
    }
    const digest = this.runPush(() => conn.challengeToSign(proof.token));
    const envelope = await proof.sign(digest);
    this.runPush(() => { conn.beginAuthenticate(proof.token, envelope); this.flushTx(); });
    await this.awaitControl(Opcode.authenticate, "finishAuthenticate");
    this.runPush(() => conn.markAuthenticated());
  }

  private async prove(given: Proof): Promise<void> {
    let proof = given;
    if (!proof.token.length) {
      const grant = await this.command({ type: "grant", id: 0 });
      if (grant.type !== "done" || !(grant.value instanceof Uint8Array))
        throw new HostError("NoGrant", "The node answered no grant for the carrier's key.");
      proof = { ...given, token: grant.value };
    }
    const reply = await this.command({ type: "challengeToSign", id: 0, token: proof.token });
    if (reply.type !== "done" || !(reply.value instanceof Uint8Array)) throw new HostError("Proof", "The module answered no digest to sign.");
    const envelope = await proof.sign(reply.value);
    await this.command({ type: "finishAuthenticate", id: 0, token: proof.token, proof: envelope });
  }

  private awaitControl(expectedOpcode: number, operation: string): Promise<Frame> {
    return new Promise<Frame>((resolve, reject) => {
      const ms = this.timeout();
      const timer = setTimeout(() => {
        if (this.control?.timer !== timer) return;
        this.control = null;
        this.socket?.close();
        reject(new HostError("Timeout", `${operation} did not finish in ${ms} ms.`));
      }, ms);
      this.control = { expectedOpcode, resolve, reject, timer };
      this.pollDirect();
    });
  }

  private runPush<T>(fn: () => T): T {
    try {
      return fn();
    } catch (cause) {
      if (cause instanceof ModuleError) throw new HostError(cause.status, cause.message, cause.refusal);
      throw cause;
    }
  }

  private flushTx(): void {
    const conn = this.push;
    if (!conn) return;
    for (const chunk of conn.drainTx()) {
      for (let off = 0; off < chunk.length; off += OUTBOUND_CHUNK_BYTES) {
        this.txQueue.push(chunk.subarray(off, Math.min(chunk.length, off + OUTBOUND_CHUNK_BYTES)));
      }
    }
    this.drainTxQueue();
  }

  private drainTxQueue(): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== 1) return;
    while (this.txQueue.length > 0) {
      const buffered = typeof socket.bufferedAmount === "number" ? socket.bufferedAmount : 0;
      if (buffered >= OUTBOUND_HIGH_WATER_BYTES) {
        if (!this.txDrainTimer) {
          this.txDrainTimer = setTimeout(() => {
            this.txDrainTimer = null;
            this.drainTxQueue();
          }, 16);
          (this.txDrainTimer as { unref?: () => void }).unref?.();
        }
        return;
      }
      const next = this.txQueue.shift()!;
      this.options.trace?.({ kind: "socket-out", bytes: next.length });
      socket.send(next as Uint8Array<ArrayBuffer>);
    }
  }

  private clearTxQueue(): void {
    this.txQueue.length = 0;
    if (this.txDrainTimer) { clearTimeout(this.txDrainTimer); this.txDrainTimer = null; }
  }

  private capReplenishCredits(stream: number, requested: number): number {
    if (requested <= 0) return 0;
    const budget = this.options.jsPatchBudgetBytes ?? DEFAULT_JS_PATCH_BUDGET_BYTES;
    const maxPayload = Math.max(1, this.endpoint.maxPayload ?? DEFAULT_MAX_PAYLOAD);
    const maxTotalCredits = Math.max(1, Math.floor(budget / maxPayload));
    const available = Math.max(0, maxTotalCredits - this.outstandingLiveCredits);
    const grant = Math.min(requested, available);
    if (grant > 0) {
      this.outstandingLiveCredits += grant;
      this.streamCredits.set(stream, (this.streamCredits.get(stream) ?? 0) + grant);
    }
    return grant;
  }

  private consumeLiveCredit(stream: number): void {
    const cur = this.streamCredits.get(stream) ?? 0;
    if (cur > 0) {
      this.streamCredits.set(stream, cur - 1);
      this.outstandingLiveCredits = Math.max(0, this.outstandingLiveCredits - 1);
    }
  }

  private releaseStreamCredits(stream: number): void {
    const cur = this.streamCredits.get(stream);
    if (cur !== undefined) {
      this.outstandingLiveCredits = Math.max(0, this.outstandingLiveCredits - cur);
      this.streamCredits.delete(stream);
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    const every = this.options.heartbeatMs ?? 15_000;
    if (every <= 0) return;
    const timer = setInterval(() => { void this.beat(); }, every);
    (timer as { unref?: () => void }).unref?.();
    this.heartbeat = timer;
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  private async beat(): Promise<void> {
    if (this.state !== "open" || this.inFlight || this.queue.length || this.pending.size || this.inFlightCount || this.streams.size) return;
    const ms = this.options.heartbeatTimeoutMs ?? 5_000;
    try {
      if (this.direct) await this.pingDirect(BigInt(Date.now()), ms);
      else await this.command({ type: "ping", id: 0, nonce: BigInt(Date.now()) }, ms);
    } catch (cause) {
      if (this.state !== "open" || this.closedByUser) return;
      this.options.trace?.({ kind: "heartbeat-missed", url: this.endpoint.url });
      this.socket?.close();
      this.socketClosed(cause instanceof Error ? cause : undefined);
    }
  }

  private pingDirect(nonce: bigint, timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const stream = this.runPush(() => {
        const s = this.push!.ping(nonce);
        this.flushTx();
        return s;
      });
      this.streams.set(stream, {
        frames: [],
        resolve: () => resolve(),
        reject,
        until: () => true,
        cancelled: false,
        timer: setTimeout(() => {
          const sink = this.streams.get(stream);
          if (!sink) return;
          this.streams.delete(stream);
          reject(new HostError("Timeout", `ping did not finish in ${timeoutMs} ms.`));
        }, timeoutMs),
      });
    });
  }

  private openSocket(): Promise<void> {
    const WebSocketCtor = this.options.WebSocket ?? globalThis.WebSocket;
    const socket = new WebSocketCtor(this.endpoint.url);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { socket.close(); reject(new HostError("SocketTimeout", `No connection to ${this.endpoint.url}.`)); }, this.timeout());
      socket.onopen = () => { clearTimeout(timer); this.options.trace?.({ kind: "socket-open", url: this.endpoint.url }); resolve(); };
      socket.onerror = () => { clearTimeout(timer); reject(new HostError("SocketFailed", `The socket to ${this.endpoint.url} failed.`)); };
      socket.onmessage = (event: MessageEvent) => {
        if (this.socket !== socket) return;
        if (this.direct) this.feedDirect(event.data);
        else this.feed(event.data);
      };
      socket.onclose = () => {
        this.options.trace?.({ kind: "socket-close", url: this.endpoint.url });
        if (this.socket === socket) this.socketClosed();
      };
    });
  }

  private feedDirect(data: unknown): void {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data instanceof Uint8Array ? data : null;
    if (!bytes || !this.push) return;
    this.options.trace?.({ kind: "socket-in", bytes: bytes.length });
    for (let off = 0; off < bytes.length; off += DIRECT_FEED_CHUNK_BYTES) {
      if (!this.push) return;
      const chunk = bytes.subarray(off, Math.min(bytes.length, off + DIRECT_FEED_CHUNK_BYTES));
      try {
        this.push.feedBytes(chunk);
      } catch (cause) {
        this.failDirect(cause);
        return;
      }
      this.pollDirect();
    }
  }

  private pollDirect(): void {
    while (this.push) {
      let raw: Uint8Array | null;
      try {
        raw = this.push.pollEvent(DEFAULT_FRAME_ROOM);
      } catch (cause) {
        this.failDirect(cause);
        return;
      }
      if (!raw) return;
      const header = decodeFrameHeader(raw);
      if (header.streamId === 0 && this.control) {
        const waiter = this.control;
        this.control = null;
        clearTimeout(waiter.timer);
        const frame: Frame = { header, payload: raw.subarray(FRAME_HEADER_BYTES), bytes: raw };
        if (header.opcode === Opcode.error_frame) waiter.reject(this.refusal(0, frame.payload.slice()));
        else if (header.opcode !== waiter.expectedOpcode)
          waiter.reject(new HostError("protocol", `Unexpected control opcode ${header.opcode}.`));
        else waiter.resolve(frame);
        // Pause until the control transition (`completeHandshake` / `markAuthenticated`) installs its key.
        return;
      }
      this.route(raw);
    }
  }

  private failDirect(cause: unknown): void {
    const error = cause instanceof ModuleError
      ? new HostError(cause.status, cause.message, cause.refusal)
      : cause instanceof Error ? cause : new HostError("Pump", String(cause));
    this.options.trace?.({ kind: "pump-failed", status: error instanceof HostError ? error.code : "error", message: error.message });
    if (this.control) {
      const waiter = this.control;
      this.control = null;
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    for (const sink of this.streams.values()) { if (sink.timer) clearTimeout(sink.timer); sink.reject(error); }
    this.streams.clear();
    this.socket?.close();
  }

  private feed(data: unknown): void {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data instanceof Uint8Array ? data : null;
    if (!bytes) return;
    this.options.trace?.({ kind: "socket-in", bytes: bytes.length });
    const ring = this.ring;
    if (!ring) return;
    this.feeding = this.feeding.then(async () => {
      let at = 0;
      while (at < bytes.length) {
        at += ring.push(bytes.subarray(at));
        this.drain();
        if (at < bytes.length) await ring.waitForRoom();
        if (ring.state() !== 0) return;
      }
    });
  }

  private socketClosed(reason?: Error): void {
    this.ring?.close();
    this.stopHeartbeat();
    if (this.closedByUser || this.state === "closed") return;
    const cause = reason ?? new HostError("ConnectionClosed", `The connection to ${this.endpoint.url} closed.`);
    if (this.control) {
      const waiter = this.control;
      this.control = null;
      clearTimeout(waiter.timer);
      waiter.reject(cause);
    }
    if (!this.established || this.state === "reconnecting") return;
    this.failAll(cause);
    void this.reconnect(cause);
  }

  private async reconnect(cause: Error): Promise<void> {
    const policy = this.endpoint.reconnect ?? defaultReconnect;
    while (!this.closedByUser && this.attempts < policy.attempts) {
      this.attempts += 1;
      const delay = Math.min(policy.maxDelayMs, policy.minDelayMs * 2 ** (this.attempts - 1)) * (0.5 + Math.random() / 2);
      this.state = "reconnecting";
      await new Promise(resolve => setTimeout(resolve, delay));
      if (this.closedByUser) return;
      try {
        if (this.direct) {
          this.push?.free();
          this.push = PushConnection.open(this.pushExports!);
          await this.connect();
          return;
        }
        await this.command({ type: "close", id: 0 });
        this.ring = new Ring(Ring.create(this.endpoint.ringBytes ?? 1 << 20));
        await this.command({ type: "ring", id: 0, ring: this.ring.buffer });
        await this.connect();
        return;
      } catch (failure) {
        cause = failure instanceof Error ? failure : new HostError("ReconnectFailed", String(failure));
      }
    }
    this.terminate(cause);
  }

  private terminate(cause: Error | null): void {
    this.stopHeartbeat();
    this.clearTxQueue();
    this.streamCredits.clear();
    this.outstandingLiveCredits = 0;
    this.state = "closed";
    this.failAll(cause ?? new HostError("Closed", "The session closed."));
    this.push?.free();
    this.push = null;
    this.worker?.terminate();
    this.worker = null;
    this.onGone();
    for (const listener of [...this.closeListeners]) listener(cause);
  }

  private failAll(cause: Error): void {
    if (this.control) {
      const waiter = this.control;
      this.control = null;
      clearTimeout(waiter.timer);
      waiter.reject(cause);
    }
    for (const [, pending] of this.pending) { if (pending.timer) clearTimeout(pending.timer); pending.reject(cause); }
    this.pending.clear();
    for (const { pending } of this.queue.splice(0)) pending.reject(cause);
    this.inFlight = false;
    for (const sink of this.streams.values()) { if (sink.timer) clearTimeout(sink.timer); sink.reject(cause); }
    this.streams.clear();
  }

  private command(command: Command, timeoutMs: number = this.timeout()): Promise<Reply> {
    const id = this.nextId++;
    const sent = { ...command, id } as Command;
    return new Promise<Reply>((resolve, reject) => {
      const pending: Pending = {
        resolve, reject,
        timer: setTimeout(() => {
          if (!this.pending.has(id)) return;
          this.socket?.close();
          this.ring?.close();
          this.failAll(new HostError("Timeout", `${command.type} did not finish in ${timeoutMs} ms.`));
        }, timeoutMs),
      };
      this.queue.push({ command: sent, pending });
      this.drain();
    });
  }

  private drain(): void {
    if (this.inFlight || !this.worker) return;
    const next = this.queue.shift();
    if (!next) { this.pump(); return; }
    this.inFlight = true;
    this.pending.set(next.command.id, next.pending);
    this.worker.postMessage(next.command);
  }

  private receive(reply: Reply): void {
    switch (reply.type) {
      case "send":
        this.options.trace?.({ kind: "socket-out", bytes: reply.bytes.length });
        if (this.socket && this.socket.readyState === 1) this.socket.send(reply.bytes as Uint8Array<ArrayBuffer>);
        return;
      case "closed":
        this.socket?.close();
        return;
      case "ready":
        return;
      case "done":
      case "frame":
      case "failed": {
        const pending = this.pending.get(reply.id);
        this.pending.delete(reply.id);
        this.inFlight = false;
        if (pending) {
          if (pending.timer) clearTimeout(pending.timer);
          if (reply.type === "failed") pending.reject(reply.status === "refused" && reply.refusal
            ? this.refusal(0, reply.refusal)
            : new HostError(reply.status, reply.message, reply.refusal));
          else pending.resolve(reply);
        }
        queueMicrotask(() => this.drain());
      }
    }
  }

  private pump(): void {
    if (this.direct || this.pumping || this.state !== "open" || !this.ring || this.ring.used() === 0) return;
    this.pumping = true;
    this.command({ type: "pump", id: 0, cap: DEFAULT_FRAME_ROOM }).then(reply => {
      this.pumping = false;
      if (reply.type !== "frame") return;
      this.route(reply.bytes);
      if (reply.extra) {
        for (const extra of reply.extra) this.route(extra);
      }
      this.drain();
    }, cause => {
      this.pumping = false;
      const error = cause instanceof Error ? cause : new HostError("Pump", String(cause));
      this.options.trace?.({ kind: "pump-failed", status: error instanceof HostError ? error.code : "error", message: error.message });
      for (const sink of this.streams.values()) { if (sink.timer) clearTimeout(sink.timer); sink.reject(error); }
      this.streams.clear();
    });
  }

  private release(streamId: number): void {
    const sink = this.streams.get(streamId);
    if (sink?.timer) clearTimeout(sink.timer);
    this.streams.delete(streamId);
    this.releaseStreamCredits(streamId);
  }

  private route(bytes: Uint8Array): void {
    const header = decodeFrameHeader(bytes);
    const frame: Frame = { header, payload: bytes.subarray(FRAME_HEADER_BYTES), bytes };
    const sink = this.streams.get(header.streamId);
    this.options.trace?.({ kind: "frame", opcode: header.opcode, streamId: header.streamId, last: header.last, payloadBytes: frame.payload.length, awaited: !!sink && !sink.cancelled });
    if (!sink) return;
    if (sink.cancelled) {
      if (header.opcode === Opcode.error_frame || header.last || sink.until(frame)) this.release(header.streamId);
      return;
    }
    if (sink.live) { this.routeLive(sink, frame); return; }
    if (header.opcode === Opcode.error_frame) {
      this.release(header.streamId);
      sink.reject(this.refusal(header.streamId, frame.payload.slice()));
      return;
    }
    sink.frames.push(frame);
    if (header.last || sink.until(frame)) {
      this.release(header.streamId);
      sink.resolve(sink.frames);
    }
  }

  private refusal(streamId: number, payload: Uint8Array): HostError {
    let detail: ErrorInfo | null = null;
    if (this.options.decodeError) {
      try { detail = this.options.decodeError(payload); } catch { detail = null; }
    }
    const exhausted = exhaustedOf(payload);
    if (exhausted) {
      detail = detail
        ? { ...detail, diagnostics: exhausted }
        : { category: payload[0]!, categoryName: payload[0] === 5 ? "ResourceExhausted" : null, code: payload[1]! | (payload[2]! << 8), name: "", diagnostics: exhausted };
    }
    const named = detail ? `${detail.name || `code ${detail.code}`} (${detail.categoryName ?? `category ${detail.category}`})` : `an error frame of ${payload.length} bytes`;
    return new HostError("Refused", `The node refused stream ${streamId}: ${named}.`, payload, detail);
  }

  async ping(nonce: bigint = BigInt(Date.now())): Promise<void> {
    this.ensureOpen();
    if (this.direct) { await this.pingDirect(nonce, this.timeout()); return; }
    await this.command({ type: "ping", id: 0, nonce });
  }

  async grant(): Promise<Uint8Array | null> {
    this.ensureOpen();
    if (this.direct) return this.runPush(() => this.push!.grant());
    const reply = await this.command({ type: "grant", id: 0 });
    return reply.type === "done" && reply.value instanceof Uint8Array ? reply.value : null;
  }

  async submit<Request>(
    encoder: PayloadEncoder<Request>,
    request: Request,
    options: { until?: (frame: Frame) => boolean; signal?: AbortSignal } = {},
  ): Promise<Frame[]> {
    return this.submitIn(0, encoder, request, options);
  }

  async submitIn<Request>(
    scope: number,
    encoder: PayloadEncoder<Request>,
    request: Request,
    options: { until?: (frame: Frame) => boolean; signal?: AbortSignal } = {},
  ): Promise<Frame[]> {
    this.ensureOpen();
    const signal = options.signal;
    if (signal?.aborted) throw new HostError("Cancelled", "The request was cancelled before it was sent.");
    const payload = await encoder.encode(request);
    if (signal?.aborted) throw new HostError("Cancelled", "The request was cancelled before it was sent.");
    await this.takeSlot();
    try {
      if (signal?.aborted) throw new HostError("Cancelled", "The request was cancelled while waiting for a slot.");
      return await this.submitPayload(encoder.opcode, payload, signal, options.until, scope);
    } finally {
      this.giveSlot();
    }
  }

  async submitSized<Request extends { readonly first: number }>(
    encoder: PayloadEncoder<Request>,
    request: Request,
    options: { until?: (frame: Frame) => boolean; signal?: AbortSignal } = {},
  ): Promise<{ frames: Frame[]; first: number }> {
    return this.submitSizedIn(0, encoder, request, options);
  }

  async submitSizedIn<Request extends { readonly first: number }>(
    scope: number,
    encoder: PayloadEncoder<Request>,
    request: Request,
    options: { until?: (frame: Frame) => boolean; signal?: AbortSignal } = {},
  ): Promise<{ frames: Frame[]; first: number }> {
    try {
      return { frames: await this.submitIn(scope, encoder, request, options), first: request.first };
    } catch (cause) {
      const refused = cause instanceof HostError ? cause : null;
      const exhausted = refused?.detail?.diagnostics.kind === "exhausted" ? refused.detail.diagnostics : null;
      if (!refused || !exhausted) throw cause;
      const requested = Number(exhausted.requested), limit = Number(exhausted.limit), fits = exhausted.fits === null ? null : Number(exhausted.fits);
      const shrunk = fits !== null ? Math.min(fits, request.first) : requested > 0 && limit > 0 ? Math.max(1, Math.floor(request.first * limit / requested)) : 0;
      const figures = (retried: number | null): ExhaustedFigures => ({ requested, limit, fits, first: request.first, retried });
      if (shrunk < 1 || shrunk >= request.first) { refused.figures = figures(null); throw refused; }
      this.options.trace?.({ kind: "retry", first: request.first, retried: shrunk, requested, limit, fits });
      try {
        return { frames: await this.submitIn(scope, encoder, { ...request, first: shrunk }, options), first: shrunk };
      } catch (again) {
        if (again instanceof HostError) again.figures = figures(shrunk);
        throw again;
      }
    }
  }

  private takeSlot(): Promise<void> {
    const cap = this.options.maxInFlight ?? 4;
    if (this.inFlightCount < cap) { this.inFlightCount += 1; return Promise.resolve(); }
    return new Promise<void>(resolve => this.slotWaiters.push(() => { this.inFlightCount += 1; resolve(); }));
  }

  private giveSlot(): void {
    this.inFlightCount -= 1;
    const next = this.slotWaiters.shift();
    if (next) next();
  }

  private submitPayload(
    opcode: number,
    payload: Uint8Array,
    signal: AbortSignal | undefined,
    until: ((frame: Frame) => boolean) | undefined,
    scope = 0,
  ): Promise<Frame[]> {
    return new Promise<Frame[]>((resolve, reject) => {
      let stream: number | null = null;
      const cancel = () => {
        signal?.removeEventListener("abort", cancel);
        if (stream !== null) this.cancelAtNode(stream);
        reject(new HostError("Cancelled", stream === null
          ? "The request was cancelled while its submit was pending; its stream is cancelled on arrival."
          : "The request was cancelled; its stream is cancelled at the node."));
      };
      signal?.addEventListener("abort", cancel, { once: true });

      const register = (id: number) => {
        stream = id;
        this.streams.set(id, {
          frames: [],
          resolve: frames => { signal?.removeEventListener("abort", cancel); resolve(frames); },
          reject: cause => { signal?.removeEventListener("abort", cancel); reject(cause); },
          until: until ?? (() => false),
          cancelled: false,
          timer: setTimeout(() => {
            const sink = this.streams.get(id);
            if (!sink || sink.cancelled) return;
            sink.timer = null;
            const limit = this.options.requestTimeoutMs ?? this.timeout();
            sink.reject(new HostError("Timeout", `Stream ${id} answered nothing in ${limit} ms.`));
            this.cancelAtNode(id);
          }, this.options.requestTimeoutMs ?? this.timeout()),
        });
        if (signal?.aborted) { this.cancelAtNode(id); return; }
        this.pump();
      };

      if (this.direct) {
        try {
          const id = this.runPush(() => {
            const s = this.push!.submitIn(scope, opcode, payload);
            this.flushTx();
            return s;
          });
          register(id);
        } catch (cause) {
          signal?.removeEventListener("abort", cancel);
          reject(cause);
        }
        return;
      }

      this.command({ type: "submit", id: 0, opcode, payload, scope }).then(reply => {
        if (reply.type !== "done" || typeof reply.value !== "number") {
          signal?.removeEventListener("abort", cancel);
          reject(new HostError("Submit", "The module answered no stream id."));
          return;
        }
        register(reply.value);
      }, cause => { signal?.removeEventListener("abort", cancel); reject(cause); });
    });
  }

  private cancelAtNode(stream: number): void {
    const sink = this.streams.get(stream);
    if (!sink || sink.cancelled) return;
    sink.cancelled = true;
    if (sink.timer) { clearTimeout(sink.timer); sink.timer = null; }
    if (this.state !== "open") { this.streams.delete(stream); return; }
    if (this.direct) {
      try {
        this.push!.cancel(stream);
        this.flushTx();
        this.options.trace?.({ kind: "cancel", streamId: stream, atNode: true });
      } catch {
        this.options.trace?.({ kind: "cancel", streamId: stream, atNode: false });
        this.streams.delete(stream);
      }
      return;
    }
    this.command({ type: "cancel", id: 0, stream }).then(
      () => { this.options.trace?.({ kind: "cancel", streamId: stream, atNode: true }); this.pump(); },
      () => { this.options.trace?.({ kind: "cancel", streamId: stream, atNode: false }); this.streams.delete(stream); },
    );
  }

  // --- The writes and the draft subscription -----------------------------------------------------

  private codecOf(operation: string): Codec {
    const codec = this.options.codec;
    if (!codec) throw new HostError("NoCodec", `${operation} needs HostOptions.codec to encode and decode through.`);
    return codec;
  }

  async applyEdit(request: EditRequest): Promise<Receipt> {
    return this.applyEditIn(0, request);
  }

  async applyEditIn(scope: number, request: EditRequest): Promise<Receipt> {
    const codec = this.codecOf("applyEdit");
    const frame = this.direct
      ? await this.writeDirect(conn => conn.submitApplyEditIn(scope, request), request.key)
      : await this.write({ type: "applyEdit", id: 0, request, scope }, request.key);
    return codec.flattenReceipt(frame.payload);
  }

  async forkBranch(args: ForkBranchArgs): Promise<Forked> {
    const codec = this.codecOf("forkBranch");
    const payload = codec.encodeForkBranch(args);
    const opcode = codec.opcode("fork_branch");
    const frame = this.direct
      ? await this.writeDirect(conn => conn.submitIn(0, opcode, payload), args.key)
      : await this.write({ type: "submit", id: 0, opcode, payload }, args.key);
    return codec.flattenForked(frame.payload);
  }

  async saveBranch(args: SaveBranchArgs): Promise<Receipt> {
    return this.saveBranchIn(0, args);
  }

  async saveBranchIn(scope: number, args: SaveBranchArgs): Promise<Receipt> {
    const codec = this.codecOf("saveBranch");
    const payload = codec.encodeSaveBranch(args);
    const opcode = codec.opcode("save_branch");
    const frame = this.direct
      ? await this.writeDirect(conn => conn.submitIn(scope, opcode, payload), args.key)
      : await this.write({ type: "submit", id: 0, opcode, payload, scope }, args.key);
    return codec.flattenReceipt(frame.payload);
  }

  async discardDrafts(args: SaveBranchArgs): Promise<Receipt | null> {
    return this.discardDraftsIn(0, args);
  }

  async discardDraftsIn(scope: number, args: SaveBranchArgs): Promise<Receipt | null> {
    const codec = this.codecOf("discardDrafts");
    const payload = codec.encodeSaveBranch(args);
    const opcode = codec.opcode("discard_drafts");
    const frame = this.direct
      ? await this.writeDirect(conn => conn.submitIn(scope, opcode, payload), args.key)
      : await this.write({ type: "submit", id: 0, opcode, payload, scope }, args.key);
    return codec.flattenLookup(frame.payload);
  }

  async deleteBranch(args: DeleteBranchArgs): Promise<void> {
    return this.deleteBranchIn(0, args);
  }

  async deleteBranchIn(scope: number, args: DeleteBranchArgs): Promise<void> {
    const codec = this.codecOf("deleteBranch");
    const payload = codec.encodeDeleteBranch(args);
    const opcode = codec.opcode("delete_branch");
    if (this.direct) {
      await this.writeDirect(conn => conn.submitIn(scope, opcode, payload), args.branch);
    } else {
      await this.write({ type: "submit", id: 0, opcode, payload, scope }, args.branch);
    }
  }

  async mergeBranch(args: MergeBranchArgs): Promise<MergeReply> {
    return this.mergeBranchIn(0, args);
  }

  async mergeBranchIn(scope: number, args: MergeBranchArgs): Promise<MergeReply> {
    const codec = this.codecOf("mergeBranch");
    const payload = codec.encodeMergeBranch(args);
    const opcode = codec.opcode("merge_branch");
    const frame = this.direct
      ? await this.writeDirect(conn => conn.submitIn(scope, opcode, payload), args.key)
      : await this.write({ type: "submit", id: 0, opcode, payload, scope }, args.key);
    return codec.flattenMergeReply(frame.payload);
  }

  async rebaseBranch(args: RebaseBranchArgs): Promise<MergeReply> {
    return this.rebaseBranchIn(0, args);
  }

  async rebaseBranchIn(scope: number, args: RebaseBranchArgs): Promise<MergeReply> {
    const codec = this.codecOf("rebaseBranch");
    const payload = codec.encodeRebaseBranch(args);
    const opcode = codec.opcode("rebase_branch");
    const frame = this.direct
      ? await this.writeDirect(conn => conn.submitIn(scope, opcode, payload), args.key)
      : await this.write({ type: "submit", id: 0, opcode, payload, scope }, args.key);
    return codec.flattenMergeReply(frame.payload);
  }

  async preparePublish(args: PreparePublishArgs): Promise<PreparedPublish> {
    return this.preparePublishIn(0, args);
  }

  async preparePublishWithOptions(
    branch: string,
    key: string,
    options: { readonly profileId?: string | null; readonly maxChunkBytes?: number | null } = {},
  ): Promise<PreparedPublish> {
    return this.preparePublishIn(0, { branch, key, ...options });
  }

  async preparePublishWithOptionsIn(
    scope: number,
    branch: string,
    key: string,
    options: { readonly profileId?: string | null; readonly maxChunkBytes?: number | null } = {},
  ): Promise<PreparedPublish> {
    return this.preparePublishIn(scope, { branch, key, ...options });
  }

  async preparePublishIn(scope: number, args: PreparePublishArgs): Promise<PreparedPublish> {
    const codec = this.codecOf("preparePublish");
    const payload = codec.encodePreparePublish(args);
    const opcode = codec.opcode("prepare_publish");
    const frame = this.direct
      ? await this.writeDirect(conn => conn.submitIn(scope, opcode, payload), args.key)
      : await this.write({ type: "submit", id: 0, opcode, payload, scope }, args.key);
    return codec.flattenPrepared(frame.payload);
  }

  async submitPublish(args: SubmitPublishArgs): Promise<PublishedReply> {
    return this.submitPublishIn(0, args);
  }

  async submitPublishIn(scope: number, args: SubmitPublishArgs): Promise<PublishedReply> {
    const codec = this.codecOf("submitPublish");
    const payload = codec.encodeSubmitPublish(args);
    const opcode = codec.opcode("submit_publish");
    const frame = this.direct
      ? await this.writeDirect(conn => conn.submitIn(scope, opcode, payload), args.key)
      : await this.write({ type: "submit", id: 0, opcode, payload, scope }, args.key);
    return codec.flattenPublished(frame.payload);
  }

  async receiptFor(args: ReceiptForArgs, options: { signal?: AbortSignal } = {}): Promise<Receipt | null> {
    return this.receiptForIn(0, args, options);
  }

  async receiptForIn(scope: number, args: ReceiptForArgs, options: { signal?: AbortSignal } = {}): Promise<Receipt | null> {
    const codec = this.codecOf("receiptFor");
    const encoder = { opcode: codec.opcode("receipt_for"), encode: (a: ReceiptForArgs) => codec.encodeReceiptFor(a) };
    const frames = await this.submitIn(scope, encoder, args, { ...options, until: () => true });
    return codec.flattenLookup(frames[0]!.payload);
  }

  async readBlob(args: ReadBlobArgs, options: { signal?: AbortSignal } = {}): Promise<Uint8Array> {
    return this.readBlobIn(0, args, options);
  }

  async readBlobIn(scope: number, args: ReadBlobArgs, options: { signal?: AbortSignal } = {}): Promise<Uint8Array> {
    const codec = this.codecOf("readBlob");
    const encoder = { opcode: codec.opcode("read_blob"), encode: (a: ReadBlobArgs) => codec.encodeReadBlob(a) };
    const frames = await this.submitIn(scope, encoder, args, options);
    const out = new Uint8Array(frames.reduce((n, frame) => n + frame.payload.length, 0));
    let at = 0;
    for (const frame of frames) { out.set(frame.payload, at); at += frame.payload.length; }
    return out;
  }

  async subscribeView(
    args: SubscribeArgs,
    handlers: {
      readonly onFrame: (frame: Frame) => void;
      readonly onEnd?: (cause: Error | null) => void;
    },
  ): Promise<ViewSubscription> {
    return this.subscribeViewIn(0, args, handlers);
  }

  async subscribeViewIn(
    scope: number,
    args: SubscribeArgs,
    handlers: {
      readonly onFrame: (frame: Frame) => void;
      readonly onEnd?: (cause: Error | null) => void;
    },
  ): Promise<ViewSubscription> {
    this.ensureOpen();
    const codec = this.codecOf("subscribeView");
    const payload = codec.encodeSubscribe(args);
    const stream = this.direct
      ? this.runPush(() => {
          const s = this.push!.submitIn(scope, codec.opcode("subscribe"), payload);
          this.flushTx();
          return s;
        })
      : await (async () => {
          const reply = await this.command({ type: "submit", id: 0, opcode: codec.opcode("subscribe"), payload, scope });
          if (reply.type !== "done" || typeof reply.value !== "number") throw new HostError("Submit", "The module answered no stream id.");
          return reply.value;
        })();

    let acknowledged: (() => void) | null = null;
    const ended = (cause: Error | null) => { handlers.onEnd?.(cause); acknowledged?.(); };
    await new Promise<void>((resolve, reject) => {
      const live: NonNullable<StreamSink["live"]> = {
        replied: false,
        onReply: () => {
          const sink = this.streams.get(stream);
          if (sink?.timer) { clearTimeout(sink.timer); sink.timer = null; }
          resolve();
        },
        onFrame: frame => {
          if (frame.header.opcode === Opcode.unsubscribe_view) { this.release(stream); ended(null); return; }
          if (frame.header.opcode === Opcode.view_patch_push || frame.header.opcode === Opcode.scope_changed) {
            handlers.onFrame(frame);
          }
        },
      };
      this.streams.set(stream, {
        frames: [], until: () => false, cancelled: false, live,
        resolve: () => {},
        reject: cause => { if (live.replied) ended(cause); else reject(cause); },
        timer: setTimeout(() => {
          const sink = this.streams.get(stream);
          if (!sink || live.replied) return;
          sink.timer = null;
          reject(new HostError("Timeout", `The view subscription on stream ${stream} answered nothing.`));
          this.cancelAtNode(stream);
        }, this.options.requestTimeoutMs ?? this.timeout()),
      });
      this.pump();
    });
    return {
      stream,
      replenish: async (planIndex: number, credits: number) => {
        const bounded = this.capReplenishCredits(stream, credits);
        if (bounded <= 0) return;
        const credit = codec.encodeReplenish({ planIndex, credits: bounded });
        if (this.direct) {
          this.runPush(() => { this.push!.sendOn(codec.opcode("replenish"), stream, credit, scope); this.flushTx(); });
          return;
        }
        await this.command({ type: "sendOn", id: 0, opcode: codec.opcode("replenish"), stream, payload: credit, scope });
      },
      unsubscribe: async () => {
        if (!this.streams.has(stream)) return;
        const end = new Promise<void>(resolve => { acknowledged = resolve; });
        if (this.direct) {
          this.runPush(() => { this.push!.sendOn(codec.opcode("unsubscribe"), stream, new Uint8Array(0), scope); this.flushTx(); });
        } else {
          await this.command({ type: "sendOn", id: 0, opcode: codec.opcode("unsubscribe"), stream, payload: new Uint8Array(0), scope });
          this.pump();
        }
        await end;
      },
    };
  }

  async subscribeDrafts(
    args: SubscribeDraftsArgs,
    handlers: { readonly onPush: (push: DraftPush) => void; readonly onEnd?: (cause: Error | null) => void },
  ): Promise<DraftSubscription> {
    return this.subscribeDraftsIn(0, args, handlers);
  }

  async subscribeDraftsIn(
    scope: number,
    args: SubscribeDraftsArgs,
    handlers: { readonly onPush: (push: DraftPush) => void; readonly onEnd?: (cause: Error | null) => void },
  ): Promise<DraftSubscription> {
    this.ensureOpen();
    const codec = this.codecOf("subscribeDrafts");
    const payload = codec.encodeSubscribeDrafts(args);
    const stream = this.direct
      ? this.runPush(() => {
          const s = this.push!.submitIn(scope, codec.opcode("subscribe_drafts"), payload);
          this.flushTx();
          return s;
        })
      : await (async () => {
          const reply = await this.command({ type: "submit", id: 0, opcode: codec.opcode("subscribe_drafts"), payload, scope });
          if (reply.type !== "done" || typeof reply.value !== "number") throw new HostError("Submit", "The module answered no stream id.");
          return reply.value;
        })();

    let acknowledged: (() => void) | null = null;
    const ended = (cause: Error | null) => { handlers.onEnd?.(cause); acknowledged?.(); };
    await new Promise<void>((resolve, reject) => {
      const live: NonNullable<StreamSink["live"]> = {
        replied: false,
        onReply: () => {
          const sink = this.streams.get(stream);
          if (sink?.timer) { clearTimeout(sink.timer); sink.timer = null; }
          resolve();
        },
        onFrame: frame => {
          if (frame.header.opcode === Opcode.unsubscribe_view) { this.release(stream); ended(null); return; }
          if (frame.header.opcode === Opcode.draft_delta_push) handlers.onPush(codec.flattenDraft(frame.payload));
        },
      };
      this.streams.set(stream, {
        frames: [], until: () => false, cancelled: false, live,
        resolve: () => {},
        reject: cause => { if (live.replied) ended(cause); else reject(cause); },
        timer: setTimeout(() => {
          const sink = this.streams.get(stream);
          if (!sink || live.replied) return;
          sink.timer = null;
          reject(new HostError("Timeout", `The draft subscription on stream ${stream} answered nothing.`));
          this.cancelAtNode(stream);
        }, this.options.requestTimeoutMs ?? this.timeout()),
      });
      this.pump();
    });
    return {
      stream,
      replenish: async (credits: number) => {
        const bounded = this.capReplenishCredits(stream, credits);
        if (bounded <= 0) return;
        const credit = codec.encodeReplenish({ planIndex: 0, credits: bounded });
        if (this.direct) {
          this.runPush(() => { this.push!.sendOn(codec.opcode("replenish"), stream, credit, scope); this.flushTx(); });
          return;
        }
        await this.command({ type: "sendOn", id: 0, opcode: codec.opcode("replenish"), stream, payload: credit, scope });
      },
      unsubscribe: async () => {
        if (!this.streams.has(stream)) return;
        const end = new Promise<void>(resolve => { acknowledged = resolve; });
        if (this.direct) {
          this.runPush(() => { this.push!.sendOn(codec.opcode("unsubscribe"), stream, new Uint8Array(0), scope); this.flushTx(); });
        } else {
          await this.command({ type: "sendOn", id: 0, opcode: codec.opcode("unsubscribe"), stream, payload: new Uint8Array(0), scope });
          this.pump();
        }
        await end;
      },
    };
  }

  private routeLive(sink: StreamSink, frame: Frame): void {
    const live = sink.live!;
    const stream = frame.header.streamId;
    if (frame.header.opcode === Opcode.error_frame) {
      this.release(stream);
      sink.reject(this.refusal(stream, frame.payload.slice()));
      return;
    }
    if (!live.replied) {
      live.replied = true;
      live.onReply();
      return;
    }
    this.consumeLiveCredit(stream);
    live.onFrame(frame);
  }

  private async writeDirect(send: (conn: PushConnection) => number, key: string): Promise<Frame> {
    this.ensureOpen();
    await this.takeSlot();
    try {
      return await new Promise<Frame>((resolve, reject) => {
        const fail = (cause: unknown) => reject(this.outcomeOf(cause, key));
        let stream: number;
        try {
          stream = send(this.push!);
          this.flushTx();
        } catch (cause) {
          const err = cause instanceof ModuleError ? new HostError(cause.status, cause.message, cause.refusal) : cause;
          const early = err instanceof HostError && (err.code === "wrong_state" || err.code === "exhausted");
          if (early) { err.key = key; reject(err); } else fail(err);
          return;
        }
        const baseLimit = this.options.writeTimeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS;
        const maxLimit = Math.max(baseLimit, this.options.maxWriteTimeoutMs ?? DEFAULT_MAX_WRITE_TIMEOUT_MS);
        const startedAt = Date.now();
        let lastBuffered = typeof this.socket?.bufferedAmount === "number" ? this.socket.bufferedAmount : 0;
        const arm = (delayMs: number): ReturnType<typeof setTimeout> =>
          setTimeout(() => {
            const sink = this.streams.get(stream);
            if (!sink || sink.cancelled) return;
            const elapsed = Date.now() - startedAt;
            const curBuffered = typeof this.socket?.bufferedAmount === "number" ? this.socket.bufferedAmount : 0;
            const draining = curBuffered > 0 && curBuffered < lastBuffered;
            lastBuffered = curBuffered;
            if (draining && elapsed < maxLimit) {
              sink.timer = arm(Math.min(baseLimit, maxLimit - elapsed));
              return;
            }
            sink.cancelled = true;
            sink.timer = null;
            fail(new HostError("OutcomeUnknown", `No receipt on stream ${stream} within ${elapsed} ms.`));
          }, delayMs);
        this.streams.set(stream, {
          frames: [], until: () => true, cancelled: false,
          resolve: frames => resolve(frames[0]!),
          reject: fail,
          timer: arm(baseLimit),
        });
      });
    } finally {
      this.giveSlot();
    }
  }

  private async write(send: Command, key: string): Promise<Frame> {
    this.ensureOpen();
    await this.takeSlot();
    try {
      return await new Promise<Frame>((resolve, reject) => {
        const fail = (cause: unknown) => reject(this.outcomeOf(cause, key));
        this.command(send).then(reply => {
          if (reply.type !== "done" || typeof reply.value !== "number") { fail(new HostError("Submit", "The module answered no stream id.")); return; }
          const stream = reply.value;
          const limit = this.options.writeTimeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS;
          this.streams.set(stream, {
            frames: [], until: () => true, cancelled: false,
            resolve: frames => resolve(frames[0]!),
            reject: fail,
            timer: setTimeout(() => {
              const sink = this.streams.get(stream);
              if (!sink || sink.cancelled) return;
              sink.cancelled = true;
              sink.timer = null;
              fail(new HostError("OutcomeUnknown", `No receipt on stream ${stream} within ${limit} ms.`));
            }, limit),
          });
          this.pump();
        }, cause => {
          const early = cause instanceof HostError && (cause.code === "wrong_state" || cause.code === "exhausted");
          if (early) { cause.key = key; reject(cause); } else fail(cause);
        });
      });
    } finally {
      this.giveSlot();
    }
  }

  private outcomeOf(cause: unknown, key: string): HostError {
    const error = cause instanceof HostError ? cause : new HostError("OutcomeUnknown", cause instanceof Error ? cause.message : String(cause));
    const unknown = error.code === "ConnectionClosed" || error.code === "Timeout" || error.code === "Pump"
      || error.code === "transport" || error.code === "deadline" || error.code === "protocol"
      || (error.code === "Refused" && error.refusal?.[0] === 6);
    const out = unknown
      ? new HostError("OutcomeUnknown", `${error.message} The write's outcome is unknown: resolve it by receiptFor under its key.`, error.refusal, error.detail)
      : error;
    out.key = key;
    return out;
  }

  async close(): Promise<void> {
    if (this.state === "closed") return;
    this.closedByUser = true;
    try { if (this.worker) await this.command({ type: "close", id: 0 }); } catch { /* closing anyway */ }
    this.socket?.close();
    this.ring?.close();
    this.terminate(null);
  }

  // --- The scoped sessions -----------------------------------------------------------------------

  async maxScopes(): Promise<number> {
    this.ensureOpen();
    if (this.direct) return this.push!.maxScopes();
    const reply = await this.command({ type: "maxScopes", id: 0 });
    return reply.type === "done" && typeof reply.value === "number" ? reply.value : 0;
  }

  /** Negotiated 64-bit wire `Capabilities` bitmask (`DR-200`). */
  async capabilities(): Promise<bigint> {
    this.ensureOpen();
    if (this.direct) return this.push!.capabilities();
    const reply = await this.command({ type: "capabilities", id: 0 });
    return reply.type === "done" && typeof reply.value === "bigint" ? reply.value : 0n;
  }

  async openScope(proof: Proof): Promise<Scope> {
    this.ensureOpen();
    const codec = this.codecOf("openScope");
    const generation = this.generation;
    const digestBytes = this.direct
      ? this.runPush(() => this.push!.challengeToSign(proof.token))
      : await (async () => {
          const digest = await this.command({ type: "scopeDigest", id: 0, token: proof.token });
          if (digest.type !== "done" || !(digest.value instanceof Uint8Array)) throw new HostError("Proof", "The module answered no digest to sign.");
          return digest.value;
        })();
    const envelope = await proof.sign(digestBytes);
    const payload = codec.encodeOpenScoped(proof.token, envelope);
    const frames = await this.submitPayload(codec.opcode("open_scoped"), payload, undefined, () => true);
    const reply = frames[0]!.payload;
    if (reply.length !== 2) throw new HostError("protocol", "The node answered no scope slot.");
    const slot = reply[0]! | (reply[1]! << 8);
    if (generation !== this.generation) throw new HostError("ScopeLost", "The connection was replaced while the scope opened.");
    return new Scope(this, slot, generation);
  }

  async closeScope(slot: number): Promise<void> {
    this.ensureOpen();
    const codec = this.codecOf("closeScope");
    await this.submitPayload(codec.opcode("close_scoped"), codec.encodeCloseScoped(slot), undefined, () => true);
  }

  private ensureOpen(): void {
    if (this.state !== "open") throw new HostError("NotOpen", `The session is ${this.state}.`);
  }
}

export function hexBytes(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) throw new RangeError("Hex digits, an even count.");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export type DraftSubscription = {
  readonly stream: number;
  replenish(credits: number): Promise<void>;
  unsubscribe(): Promise<void>;
};

export type ViewSubscription = {
  readonly stream: number;
  replenish(planIndex: number, credits: number): Promise<void>;
  unsubscribe(): Promise<void>;
};
