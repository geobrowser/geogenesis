/**
 * The WASM client module's C ABI (`client/wasm.zig`, ABI 4): zero host imports, handle-indexed
 * non-blocking push connections (`geodb_conn_*`) for browsers and Node without `Worker` or
 * `SharedArrayBuffer`, plus the legacy single-slot wrappers and codecs.
 */
import { ModuleMemory, stageEdit, type EditRequest } from "./edit";
import { Opcode } from "./frame";
import {
  GENERATED_CLIENT_ABI,
  GeneratedCapabilities,
  WASM_ABI_DIGEST,
  type GeneratedGeodbExports,
} from "./wasm_abi.gen";

export { WASM_ABI_DIGEST, type GeneratedGeodbExports };

export const Status = {
  ok: 0,
  wrong_state: -1,
  refused: -2,
  transport: -3,
  exhausted: -4,
  protocol: -5,
  deadline: -6,
} as const;
export type StatusName = keyof typeof Status;

export function statusName(code: number): StatusName | null {
  for (const [name, value] of Object.entries(Status)) if (value === code) return name as StatusName;
  return null;
}

/** Legacy blocking transport imports (ABI <= 3); ABI 4 modules import nothing. */
export type HostImports = {
  geodb_host_read(ptr: number, len: number): number;
  geodb_host_write(ptr: number, len: number): number;
  geodb_host_close(): void;
};

export type GeodbExports = {
  memory: WebAssembly.Memory;
  geodb_alloc(len: number): number;
  geodb_free(ptr: number, len: number): void;
  // ABI 4 handle-indexed non-blocking push connection pool (`client/push.zig`).
  geodb_conn_new(): number;
  geodb_conn_free(handle: number): number;
  geodb_conn_handshake(handle: number, principal: number, seed: number, maxPayload: number, speaksMask: number): number;
  geodb_conn_complete_handshake(handle: number, replyPayload: number, replyLen: number, nodePin: number, requirePin: number): number;
  geodb_conn_challenge_to_sign(handle: number, token: number, len: number, out: number): number;
  geodb_conn_authenticate(handle: number, token: number, len: number, proof: number, proofLen: number): number;
  geodb_conn_mark_authenticated(handle: number): number;
  geodb_conn_feed_bytes(handle: number, ptr: number, len: number): number;
  geodb_conn_poll_event(handle: number, outFrame: number, cap: number): bigint;
  geodb_conn_take_tx(handle: number, out: number, cap: number): bigint;
  geodb_conn_send_frame(handle: number, opcode: number, flags: number, scope: number, stream: number, payload: number, len: number): number;
  geodb_conn_submit_apply_edit(handle: number, scope: number): number;
  geodb_conn_cancel(handle: number, stream: number): number;
  geodb_conn_grant(handle: number, out: number, cap: number): bigint;
  geodb_conn_max_scopes(handle: number): number;
  geodb_conn_phase(handle: number): number;
  geodb_conn_caps?(handle: number): bigint;
  // Single-slot convenience wrappers over handle 0.
  geodb_connect(principal: number, seed: number, node: number, requirePin: number, maxPayload: number): number;
  geodb_speaks?(mask: number): number;
  geodb_grant(out: number, cap: number): bigint;
  geodb_refusal(out: number): number;
  geodb_authenticate_bearer(token: number, len: number): number;
  geodb_challenge_to_sign(token: number, len: number, out: number): number;
  geodb_finish_authenticate(token: number, len: number, proof: number, proofLen: number): number;
  geodb_ping(nonce: bigint): number;
  geodb_submit(opcode: number, payload: number, len: number): number;
  geodb_next_frame(out: number, cap: number): bigint;
  geodb_close(): void;
  geodb_set_open(doc: number, len: number, live: number, rowsPerPlan: number, framesMax: number, roomBytes: number): number;
  geodb_set_apply_page(handle: number, payload: number, len: number): number;
  geodb_set_stage(handle: number, plan: number, bytes: number, len: number): number;
  geodb_set_flatten(handle: number, out: number, cap: number): bigint;
  geodb_set_row(handle: number, plan: number, row: number, out: number, cap: number): bigint;
  geodb_set_close(handle: number): void;
  // Request encoders, flatteners and builders.
  geodb_opcode?(verb: number): number;
  geodb_abi_revision?(): number;
  geodb_abi_digest?(): bigint;
  geodb_wire_fingerprint?(out: number, cap: number): bigint;
  geodb_request_trace?(on: number): number;
  geodb_encode_query?(space: number, doc: number, docLen: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, withParams: number, out: number, cap: number): bigint;
  geodb_encode_query_scoped?(spaces: number, spaceCount: number, composition: number, doc: number, docLen: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, withParams: number, out: number, cap: number): bigint;
  geodb_encode_query_gql?(space: number, text: number, textLen: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, withParams: number, out: number, cap: number): bigint;
  geodb_encode_query_gql_scoped?(spaces: number, spaceCount: number, composition: number, text: number, textLen: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, withParams: number, out: number, cap: number): bigint;
  geodb_encode_screen_bundle?(cfgPtr: number, spaces: number, spaceCount: number, metaGeoql: number, metaGeoqlLen: number, drivingGql: number, drivingGqlLen: number, summaryGql: number, summaryGqlLen: number, explicitProps: number, explicitPropsCount: number, targetProps: number, targetPropsCount: number, after: number, afterLen: number, reading: number, readingLen: number, out: number, cap: number): bigint;
  geodb_encode_fetch_next?(planIndex: number, space: number, doc: number, docLen: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, withParams: number, out: number, cap: number): bigint;
  geodb_encode_fetch_next_scoped?(planIndex: number, spaces: number, spaceCount: number, composition: number, doc: number, docLen: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, withParams: number, out: number, cap: number): bigint;
  geodb_encode_fetch_next_gql_scoped?(planIndex: number, spaces: number, spaceCount: number, composition: number, text: number, textLen: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, withParams: number, out: number, cap: number): bigint;
  geodb_params_begin?(): number;
  geodb_param_text?(name: number, nameLen: number, text: number, len: number): number;
  geodb_param_integer?(name: number, nameLen: number, n: bigint): number;
  geodb_param_decimal?(name: number, nameLen: number, text: number, len: number): number;
  geodb_param_boolean?(name: number, nameLen: number, b: number): number;
  geodb_param_id?(name: number, nameLen: number, entity: number): number;
  geodb_param_date?(name: number, nameLen: number, text: number, len: number): number;
  geodb_param_vector?(name: number, nameLen: number, space: number, metric: number, components: number, dims: number): number;
  geodb_params_end?(): number;
  geodb_encode_list_spaces?(first: number, after: number, out: number, cap: number): bigint;
  geodb_encode_list_versions?(space: number, first: number, before: number, reading: number, readingLen: number, out: number, cap: number): bigint;
  geodb_encode_diff_range_typed?(space: number, from: number, to: number, first: number, types: number, typeCount: number, count: number, after: number, afterLen: number, out: number, cap: number): bigint;
  geodb_encode_diff_range?(space: number, from: number, to: number, first: number, after: number, afterLen: number, out: number, cap: number): bigint;
  geodb_encode_search_lexical?(space: number, text: number, textLen: number, mode: number, limit: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, out: number, cap: number): bigint;
  geodb_encode_search_lexical_scoped?(spaces: number, count: number, text: number, textLen: number, mode: number, limit: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, out: number, cap: number): bigint;
  geodb_encode_search_lexical_typed?(spaces: number, count: number, types: number, typeCount: number, text: number, textLen: number, mode: number, limit: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, out: number, cap: number): bigint;
  geodb_encode_search_lexical_weighted?(spaces: number, count: number, types: number, typeCount: number, props: number, propCount: number, text: number, textLen: number, mode: number, limit: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, out: number, cap: number): bigint;
  geodb_encode_search_vector?(space: number, property: number, embeddingSpace: number, metric: number, vector: number, dims: number, exact: number, limit: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, out: number, cap: number): bigint;
  geodb_encode_search_vector_scoped?(spaces: number, count: number, property: number, embeddingSpace: number, metric: number, vector: number, dims: number, exact: number, limit: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, out: number, cap: number): bigint;
  geodb_encode_search_vector_composed?(spaces: number, count: number, composition: number, property: number, embeddingSpace: number, metric: number, vector: number, dims: number, exact: number, limit: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, out: number, cap: number): bigint;
  geodb_encode_search_hybrid_scoped?(spaces: number, spaceCount: number, composition: number, types: number, typeCount: number, lexicalText: number, lexicalLen: number, lexicalMode: number, property: number, embeddingSpace: number, metric: number, vector: number, dims: number, fusion: number, k0: number, weightLexical: number, weightVector: number, mFusion: number, minRung: number, limit: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, out: number, cap: number): bigint;
  geodb_encode_search_hybrid_weighted?(spaces: number, spaceCount: number, composition: number, types: number, typeCount: number, props: number, propCount: number, lexicalText: number, lexicalLen: number, lexicalMode: number, property: number, embeddingSpace: number, metric: number, vector: number, dims: number, fusion: number, k0: number, weightLexical: number, weightVector: number, mFusion: number, minRung: number, limit: number, first: number, after: number, afterLen: number, reading: number, readingLen: number, deadlineMs: number, out: number, cap: number): bigint;
  geodb_page_flatten?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_search_flatten?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_error_decode?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_cancel?(stream: number): number;
  geodb_edit_begin?(space: number, key: number, expectedHead: number, label: number, withReport: number, findings: number, maxRetries: number): number;
  geodb_edit_set_seal?(seal: number): number;
  geodb_edit_author?(entity: number): number;
  geodb_value_text?(text: number, len: number): number;
  geodb_value_bytes?(bytes: number, len: number): number;
  geodb_value_integer?(n: bigint): number;
  geodb_value_decimal?(text: number, len: number): number;
  geodb_value_boolean?(b: number): number;
  geodb_value_id?(entity: number): number;
  geodb_value_date?(text: number, len: number): number;
  geodb_value_instant?(seconds: bigint, nanoseconds: number): number;
  geodb_value_content?(digest: number): number;
  geodb_value_embedding?(spaceId: number, encoding: number, metric: number, dims: number, components: number, len: number): number;
  geodb_edit_create_entity?(entity: number): number;
  geodb_edit_add?(statement: number, entityKind: number, entity: number, property: number, at: number, atLen: number): number;
  geodb_edit_set?(statement: number, entityKind: number, entity: number, property: number, at: number, atLen: number): number;
  geodb_edit_put?(statement: number, entityKind: number, entity: number, property: number, at: number, atLen: number): number;
  geodb_edit_unset?(entityKind: number, entity: number, property: number): number;
  geodb_edit_set_active?(statement: number, active: number): number;
  geodb_edit_set_position?(entityKind: number, entity: number, property: number, statement: number, at: number, atLen: number, replacement: number): number;
  geodb_edit_delete_entity?(entityKind: number, entity: number): number;
  geodb_edit_check_cell?(entityKind: number, entity: number, property: number, expect: number, statement: number): number;
  geodb_edit_check_statement?(statement: number, active: number): number;
  geodb_encode_apply_edit?(out: number, cap: number): bigint;
  geodb_encode_apply_edit_values?(out: number, cap: number): bigint;
  geodb_submit_apply_edit?(): number;
  geodb_encode_receipt_for?(space: number, key: number, hasBase: number, baseSeq: number, withReport: number, findings: number, out: number, cap: number): bigint;
  geodb_encode_fork_branch?(key: number, baseSpace: number, hasVersion: number, versionSeq: number, name: number, nameLen: number, out: number, cap: number): bigint;
  geodb_encode_save_branch?(branch: number, key: number, label: number, hasTarget: number, target: number, withReport: number, findings: number, out: number, cap: number): bigint;
  geodb_encode_delete_branch?(branch: number, out: number, cap: number): bigint;
  geodb_encode_merge_branch?(source: number, target: number, key: number, policy: number, out: number, cap: number): bigint;
  geodb_encode_rebase_branch?(branch: number, key: number, policy: number, out: number, cap: number): bigint;
  geodb_encode_prepare_publish?(branch: number, key: number, out: number, cap: number): bigint;
  geodb_encode_prepare_publish_with_profile?(branch: number, key: number, profileId: number, out: number, cap: number): bigint;
  geodb_encode_prepare_publish_with_options?(branch: number, key: number, profileId: number, maxChunkBytes: number, out: number, cap: number): bigint;
  geodb_encode_submit_publish?(branch: number, key: number, policy: number, editHash: number, attribution: number, attributionLen: number, withReport: number, findings: number, out: number, cap: number): bigint;
  geodb_encode_read_blob?(space: number, digest: number, byteLen: number, codec: number, flags: number, offset: bigint, len: number, out: number, cap: number): bigint;
  geodb_receipt_flatten?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_lookup_flatten?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_forked_flatten?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_draft_flatten?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_merge_reply_flatten?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_prepared_flatten?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_prepared_chain_package?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_prepared_chain_train?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_published_flatten?(payload: number, len: number, out: number, cap: number): bigint;
  geodb_encode_subscribe?(space: number, doc: number, docLen: number, withParams: number, credits: number, snapshot: number, out: number, cap: number): bigint;
  geodb_encode_subscribe_drafts?(branch: number, hasFrom: number, versionSeq: number, batchSeq: number, credits: number, withBaseConflicts: number, out: number, cap: number): bigint;
  geodb_encode_replenish?(planIndex: number, credits: number, out: number, cap: number): bigint;
  geodb_send_on?(opcode: number, stream: number, payload: number, len: number): number;
  geodb_max_scopes?(): number;
  geodb_submit_in?(scope: number, opcode: number, payload: number, len: number): number;
  geodb_submit_apply_edit_in?(scope: number): number;
  geodb_scope_digest?(token: number, len: number, out: number): number;
  geodb_encode_open_scoped?(token: number, len: number, proof: number, proofLen: number, out: number, cap: number): bigint;
  geodb_encode_close_scoped?(scope: number, out: number): bigint;
  /** Filtered `SourceVector` scope builder (`DR-204` item 1: `has_slot_filter = 0x04`). */
  geodb_scope_begin?(composition: number): number;
  /** Appends an unfiltered Space pin: `versionTag` `0` is the head, `1` reads the 32-byte `VersionId` at `versionPtr`. */
  geodb_scope_add?(space: number, versionTag: number, versionPtr: number): number;
  /** Appends a `SourceSlotFilter`-scoped pin; each id list is strictly ascending, 16-byte ids. */
  geodb_scope_add_filtered?(
    space: number,
    versionTag: number,
    versionPtr: number,
    entityIds: number,
    entityCount: number,
    typeIds: number,
    typeCount: number,
    topicIds: number,
    topicCount: number,
  ): number;
  geodb_scope_end?(): number;
};

/** `error_frame.max_bytes` is not exported; a refusal frame is small, this room generous. */
export const REFUSAL_ROOM = 4096;
/**
 * The module ABI this SDK binds (`geodb_abi_revision`, geo-db `format/wire/http.zig` `client_abi`):
 * `4` since browser-native async push WASM (zero host imports, handle-indexed `geodb_conn_*` pool).
 */
export const CLIENT_ABI = GENERATED_CLIENT_ABI;
/** The frame room `geodb_conn_poll_event` is given by default: a page frame within the default payload bound. */
export const DEFAULT_FRAME_ROOM = 1 << 20;
export const DEFAULT_MAX_PAYLOAD = 1 << 20;

export class ModuleError extends Error {
  readonly status: StatusName;
  readonly operation: string;
  readonly refusal: Uint8Array | null;
  constructor(status: StatusName, operation: string, refusal: Uint8Array | null = null) {
    super(`${operation}: ${status}${refusal ? ` (refusal frame of ${refusal.length} bytes)` : ""}`);
    this.status = status;
    this.operation = operation;
    this.refusal = refusal;
  }
}

const REQUIRED_EXPORTS = [
  "memory",
  "geodb_alloc",
  "geodb_free",
  "geodb_conn_new",
  "geodb_conn_free",
  "geodb_conn_handshake",
  "geodb_conn_complete_handshake",
  "geodb_conn_challenge_to_sign",
  "geodb_conn_authenticate",
  "geodb_conn_mark_authenticated",
  "geodb_conn_feed_bytes",
  "geodb_conn_poll_event",
  "geodb_conn_take_tx",
  "geodb_conn_send_frame",
  "geodb_conn_submit_apply_edit",
  "geodb_conn_cancel",
  "geodb_conn_grant",
  "geodb_conn_max_scopes",
  "geodb_conn_phase",
] as const;

export async function instantiate(module: WebAssembly.Module, imports?: Partial<HostImports>): Promise<GeodbExports> {
  const exportedNames = new Set(WebAssembly.Module.exports(module).map(e => e.name));
  for (const name of REQUIRED_EXPORTS)
    if (!exportedNames.has(name)) throw new ModuleError("protocol", "instantiate", null);
  const needsImports = WebAssembly.Module.imports(module).length > 0;
  const importObject: WebAssembly.Imports = needsImports
    ? {
        geodb: {
          geodb_host_read: imports?.geodb_host_read ?? (() => -1),
          geodb_host_write: imports?.geodb_host_write ?? (() => -1),
          geodb_host_close: imports?.geodb_host_close ?? (() => {}),
        },
      }
    : {};
  const instance = await WebAssembly.instantiate(module, importObject);
  const exports = instance.exports as unknown as GeodbExports;
  if (typeof exports.geodb_abi_digest === "function") {
    const actual = BigInt.asUintN(64, exports.geodb_abi_digest());
    if (actual !== WASM_ABI_DIGEST) {
      throw new ModuleError(
        "protocol",
        `instantiate: ABI digest mismatch (module=0x${actual.toString(16)}, expected=0x${WASM_ABI_DIGEST.toString(16)})`,
        null,
      );
    }
  }
  return exports;
}

export type ConnectOptions = {
  /** The principal's key id, or null for an anonymous session. */
  readonly principal: Uint8Array | null;
  /** Thirty-two bytes of the host's entropy. */
  readonly seed: Uint8Array;
  /** The node's key id to pin the handshake's signature to, or null for none. */
  readonly node: Uint8Array | null;
  readonly requirePin: boolean;
  readonly maxPayload: number;
  /**
   * The grammars the connection offers beside the session's (DR-153 item 1): bit 0 the writes,
   * bit 1 the search, bit 2 plans sent as bytes, bit 3 heads verified. Absent offers every grammar.
   */
  readonly speaks?: number;
};

/** Negotiated wire capability flags (`format/wire/extension.zig` `Capabilities`, generated via `zig build bindings`). */
export const Capabilities = GeneratedCapabilities;

/** The reads and the search, what a table host speaks (`ConnectOptions.speaks`). */
export const SPEAKS_READS_AND_SEARCH = 2;
/** The reads, the search and the writes (bit 0): what a host that writes workspaces speaks; a write needs a proved session. */
export const SPEAKS_READS_SEARCH_AND_WRITES = 3;

/**
 * One non-blocking push connection over an ABI 4 WASM instance (`geodb_conn_*`): owns its pool
 * handle and marshals buffers in and out of WASM linear memory without blocking or host imports.
 */
export class PushConnection {
  readonly exports: GeodbExports;
  readonly handle: number;
  private freed = false;

  constructor(exports: GeodbExports, handle: number) {
    this.exports = exports;
    this.handle = handle;
  }

  static open(exports: GeodbExports): PushConnection {
    const handle = exports.geodb_conn_new();
    if (handle < 0) throw new ModuleError(statusName(handle) ?? "protocol", "conn_new");
    return new PushConnection(exports, handle);
  }

  private bytes(): Uint8Array {
    return new Uint8Array(this.exports.memory.buffer);
  }

  private copyIn(bytes: Uint8Array): { ptr: number; free: () => void } {
    if (!bytes.length) return { ptr: 0, free: () => {} };
    const ptr = this.exports.geodb_alloc(bytes.length);
    if (!ptr) throw new ModuleError("exhausted", "alloc");
    this.bytes().set(bytes, ptr);
    return { ptr, free: () => this.exports.geodb_free(ptr, bytes.length) };
  }

  private room(len: number): { ptr: number; free: () => void } {
    const ptr = this.exports.geodb_alloc(len);
    if (!ptr) throw new ModuleError("exhausted", "alloc");
    return { ptr, free: () => this.exports.geodb_free(ptr, len) };
  }

  private check(code: number, operation: string): void {
    if (code === Status.ok) return;
    throw new ModuleError(statusName(code) ?? "protocol", operation);
  }

  beginHandshake(options: ConnectOptions): void {
    if (options.seed.length !== 32) throw new RangeError("A seed is thirty-two bytes.");
    let principal: { ptr: number; free: () => void } | null = null;
    let seed: { ptr: number; free: () => void } | null = null;
    try {
      principal = options.principal ? this.copyIn(options.principal) : null;
      seed = this.copyIn(options.seed);
      const mask = options.speaks ?? 0x0b;
      this.check(
        this.exports.geodb_conn_handshake(this.handle, principal?.ptr ?? 0, seed.ptr, options.maxPayload, mask),
        "handshake",
      );
    } finally {
      principal?.free();
      seed?.free();
    }
  }

  completeHandshake(replyPayload: Uint8Array, nodePin: Uint8Array | null, requirePin: boolean): void {
    let reply: { ptr: number; free: () => void } | null = null;
    let node: { ptr: number; free: () => void } | null = null;
    try {
      reply = this.copyIn(replyPayload);
      node = nodePin ? this.copyIn(nodePin) : null;
      this.check(
        this.exports.geodb_conn_complete_handshake(this.handle, reply.ptr, replyPayload.length, node?.ptr ?? 0, requirePin ? 1 : 0),
        "completeHandshake",
      );
    } finally {
      reply?.free();
      node?.free();
    }
  }

  challengeToSign(token: Uint8Array): Uint8Array {
    let copy: { ptr: number; free: () => void } | null = null;
    let out: { ptr: number; free: () => void } | null = null;
    try {
      copy = this.copyIn(token);
      out = this.room(32);
      this.check(this.exports.geodb_conn_challenge_to_sign(this.handle, copy.ptr, token.length, out.ptr), "challengeToSign");
      return this.bytes().slice(out.ptr, out.ptr + 32);
    } finally {
      copy?.free();
      out?.free();
    }
  }

  beginAuthenticate(token: Uint8Array, proof: Uint8Array | null): void {
    let copy: { ptr: number; free: () => void } | null = null;
    let envelope: { ptr: number; free: () => void } | null = null;
    try {
      copy = this.copyIn(token);
      envelope = proof && proof.length > 0 ? this.copyIn(proof) : null;
      this.check(
        this.exports.geodb_conn_authenticate(this.handle, copy.ptr, token.length, envelope?.ptr ?? 0, proof?.length ?? 0),
        "authenticate",
      );
    } finally {
      copy?.free();
      envelope?.free();
    }
  }

  markAuthenticated(): void {
    this.check(this.exports.geodb_conn_mark_authenticated(this.handle), "markAuthenticated");
  }

  feedBytes(bytes: Uint8Array): void {
    if (!bytes.length) return;
    const copy = this.copyIn(bytes);
    try {
      this.check(this.exports.geodb_conn_feed_bytes(this.handle, copy.ptr, bytes.length), "feedBytes");
    } finally {
      copy.free();
    }
  }

  /** Next verified frame (`header || payload`), or `null` when more bytes are needed. */
  pollEvent(cap = DEFAULT_FRAME_ROOM): Uint8Array | null {
    const out = this.room(cap);
    try {
      const len = Number(this.exports.geodb_conn_poll_event(this.handle, out.ptr, cap));
      if (len === 0) return null;
      if (len < 0) this.check(len, "pollEvent");
      return this.bytes().slice(out.ptr, out.ptr + len);
    } finally {
      out.free();
    }
  }

  /** Up to `cap` queued outbound bytes for `WebSocket.send`, or `null` when empty. */
  takeTx(cap = DEFAULT_FRAME_ROOM): Uint8Array | null {
    const out = this.room(cap);
    try {
      const len = Number(this.exports.geodb_conn_take_tx(this.handle, out.ptr, cap));
      if (len === 0) return null;
      if (len < 0) this.check(len, "takeTx");
      return this.bytes().slice(out.ptr, out.ptr + len);
    } finally {
      out.free();
    }
  }

  /** All queued outbound chunks currently buffered for the socket. */
  drainTx(cap = DEFAULT_FRAME_ROOM): Uint8Array[] {
    const chunks: Uint8Array[] = [];
    for (;;) {
      const next = this.takeTx(cap);
      if (!next) return chunks;
      chunks.push(next);
    }
  }

  sendFrame(opcode: number, flags: number, scope: number, stream: number, payload: Uint8Array): number {
    const copy = this.copyIn(payload);
    try {
      const res = this.exports.geodb_conn_send_frame(this.handle, opcode, flags, scope, stream, copy.ptr, payload.length);
      if (res < 0) this.check(res, "sendFrame");
      return res;
    } finally {
      copy.free();
    }
  }

  submitIn(scope: number, opcode: number, payload: Uint8Array): number {
    return this.sendFrame(opcode, 0, scope, 0, payload);
  }

  sendOn(opcode: number, stream: number, payload: Uint8Array, scope = 0): void {
    this.sendFrame(opcode, 0, scope, stream, payload);
  }

  submitApplyEditIn(scope: number, request: EditRequest): number {
    stageEdit(new ModuleMemory(this.exports), request);
    const stream = this.exports.geodb_conn_submit_apply_edit(this.handle, scope);
    if (stream < 0) this.check(stream, "submitApplyEdit");
    return stream;
  }

  cancel(stream: number): void {
    this.check(this.exports.geodb_conn_cancel(this.handle, stream), "cancel");
  }

  ping(nonce: bigint): number {
    const body = new Uint8Array(8);
    new DataView(body.buffer).setBigUint64(0, BigInt.asUintN(64, nonce), true);
    return this.sendFrame(Opcode.ping, 0, 0, 0, body);
  }

  grant(): Uint8Array | null {
    const out = this.room(REFUSAL_ROOM);
    try {
      const len = Number(this.exports.geodb_conn_grant(this.handle, out.ptr, REFUSAL_ROOM));
      if (len < 0) this.check(len, "grant");
      if (len === 0) return null;
      return this.bytes().slice(out.ptr, out.ptr + len);
    } finally {
      out.free();
    }
  }

  maxScopes(): number {
    const n = this.exports.geodb_conn_max_scopes(this.handle);
    return n > 0 ? n : 0;
  }

  phase(): number {
    return this.exports.geodb_conn_phase(this.handle);
  }

  /** Negotiated 64-bit wire `Capabilities` bitmask (`DR-200`: bit 10 `chainPublish`, bit 11 `screenBundle`). */
  capabilities(): bigint {
    return this.exports.geodb_conn_caps ? BigInt.asUintN(64, this.exports.geodb_conn_caps(this.handle)) : 0n;
  }

  free(): void {
    if (this.freed) return;
    this.freed = true;
    this.exports.geodb_conn_free(this.handle);
  }
}

/** Single-slot convenience wrapper over an ABI 4 WASM instance. */
export class Client {
  readonly exports: GeodbExports;
  constructor(exports: GeodbExports) {
    this.exports = exports;
  }

  private bytes(): Uint8Array {
    return new Uint8Array(this.exports.memory.buffer);
  }

  private copyIn(bytes: Uint8Array): { ptr: number; free: () => void } {
    if (!bytes.length) return { ptr: 0, free: () => {} };
    const ptr = this.exports.geodb_alloc(bytes.length);
    if (!ptr) throw new ModuleError("exhausted", "alloc");
    this.bytes().set(bytes, ptr);
    return { ptr, free: () => this.exports.geodb_free(ptr, bytes.length) };
  }

  private room(len: number): { ptr: number; free: () => void } {
    const ptr = this.exports.geodb_alloc(len);
    if (!ptr) throw new ModuleError("exhausted", "alloc");
    return { ptr, free: () => this.exports.geodb_free(ptr, len) };
  }

  private check(code: number, operation: string): void {
    if (code === Status.ok) return;
    const status = statusName(code) ?? "protocol";
    throw new ModuleError(status, operation, status === "refused" ? this.refusal() : null);
  }

  connect(options: ConnectOptions): void {
    if (options.seed.length !== 32) throw new RangeError("A seed is thirty-two bytes.");
    let principal: { ptr: number; free: () => void } | null = null;
    let seed: { ptr: number; free: () => void } | null = null;
    let node: { ptr: number; free: () => void } | null = null;
    try {
      principal = options.principal ? this.copyIn(options.principal) : null;
      seed = this.copyIn(options.seed);
      node = options.node ? this.copyIn(options.node) : null;
      if (this.exports.geodb_speaks)
        this.check(this.exports.geodb_speaks(options.speaks ?? 0x0b), "speaks");
      this.check(
        this.exports.geodb_connect(principal?.ptr ?? 0, seed.ptr, node?.ptr ?? 0, options.requirePin ? 1 : 0, options.maxPayload),
        "connect",
      );
    } finally {
      principal?.free();
      seed?.free();
      node?.free();
    }
  }

  refusal(): Uint8Array | null {
    const out = this.room(REFUSAL_ROOM);
    try {
      const len = this.exports.geodb_refusal(out.ptr);
      if (len <= 0) return null;
      return this.bytes().slice(out.ptr, out.ptr + len);
    } finally {
      out.free();
    }
  }

  grant(): Uint8Array | null {
    const out = this.room(REFUSAL_ROOM);
    try {
      const len = Number(this.exports.geodb_grant(out.ptr, REFUSAL_ROOM));
      if (len < 0) this.check(len, "grant");
      if (len === 0) return null;
      return this.bytes().slice(out.ptr, out.ptr + len);
    } finally {
      out.free();
    }
  }

  authenticateBearer(token: Uint8Array): void {
    const copy = this.copyIn(token);
    try {
      this.check(this.exports.geodb_authenticate_bearer(copy.ptr, token.length), "authenticateBearer");
    } finally {
      copy.free();
    }
  }

  challengeToSign(token: Uint8Array): Uint8Array {
    let copy: { ptr: number; free: () => void } | null = null;
    let out: { ptr: number; free: () => void } | null = null;
    try {
      copy = this.copyIn(token);
      out = this.room(32);
      this.check(this.exports.geodb_challenge_to_sign(copy.ptr, token.length, out.ptr), "challengeToSign");
      return this.bytes().slice(out.ptr, out.ptr + 32);
    } finally {
      copy?.free();
      out?.free();
    }
  }

  finishAuthenticate(token: Uint8Array, proof: Uint8Array): void {
    let copy: { ptr: number; free: () => void } | null = null;
    let envelope: { ptr: number; free: () => void } | null = null;
    try {
      copy = this.copyIn(token);
      envelope = this.copyIn(proof);
      this.check(this.exports.geodb_finish_authenticate(copy.ptr, token.length, envelope.ptr, proof.length), "finishAuthenticate");
    } finally {
      copy?.free();
      envelope?.free();
    }
  }

  submitApplyEdit(request: EditRequest): number {
    if (!this.exports.geodb_submit_apply_edit) throw new ModuleError("wrong_state", "submitApplyEdit: missing export");
    stageEdit(new ModuleMemory(this.exports), request);
    const stream = this.exports.geodb_submit_apply_edit();
    if (stream < 0) this.check(stream, "submitApplyEdit");
    return stream;
  }

  sendOn(opcode: number, stream: number, payload: Uint8Array): void {
    if (!this.exports.geodb_send_on) throw new ModuleError("wrong_state", "sendOn: missing export");
    const copy = this.copyIn(payload);
    try {
      this.check(this.exports.geodb_send_on(opcode, stream, copy.ptr, payload.length), "sendOn");
    } finally {
      copy.free();
    }
  }

  maxScopes(): number {
    return this.exports.geodb_max_scopes?.() ?? 0;
  }

  scopeDigest(token: Uint8Array): Uint8Array {
    if (!this.exports.geodb_scope_digest) throw new ModuleError("wrong_state", "scopeDigest: missing export");
    let copy: { ptr: number; free: () => void } | null = null;
    let out: { ptr: number; free: () => void } | null = null;
    try {
      copy = this.copyIn(token);
      out = this.room(32);
      this.check(this.exports.geodb_scope_digest(copy.ptr, token.length, out.ptr), "scopeDigest");
      return this.bytes().slice(out.ptr, out.ptr + 32);
    } finally {
      copy?.free();
      out?.free();
    }
  }

  submitIn(scope: number, opcode: number, payload: Uint8Array): number {
    if (scope === 0) return this.submit(opcode, payload);
    if (!this.exports.geodb_submit_in) throw new ModuleError("wrong_state", "submitIn: missing export");
    const copy = this.copyIn(payload);
    try {
      const stream = this.exports.geodb_submit_in(scope, opcode, copy.ptr, payload.length);
      if (stream < 0) this.check(stream, "submitIn");
      return stream;
    } finally {
      copy.free();
    }
  }

  submitApplyEditIn(scope: number, request: EditRequest): number {
    if (scope === 0) return this.submitApplyEdit(request);
    if (!this.exports.geodb_submit_apply_edit_in) throw new ModuleError("wrong_state", "submitApplyEditIn: missing export");
    stageEdit(new ModuleMemory(this.exports), request);
    const stream = this.exports.geodb_submit_apply_edit_in(scope);
    if (stream < 0) this.check(stream, "submitApplyEditIn");
    return stream;
  }

  ping(nonce: bigint): void {
    this.check(this.exports.geodb_ping(BigInt.asUintN(64, nonce)), "ping");
  }

  submit(opcode: number, payload: Uint8Array): number {
    const copy = this.copyIn(payload);
    try {
      const stream = this.exports.geodb_submit(opcode, copy.ptr, payload.length);
      if (stream < 0) this.check(stream, "submit");
      return stream;
    } finally {
      copy.free();
    }
  }

  cancel(stream: number): void {
    if (!this.exports.geodb_cancel) throw new ModuleError("wrong_state", "cancel: missing export");
    this.check(this.exports.geodb_cancel(stream), "cancel");
  }

  nextFrame(cap = DEFAULT_FRAME_ROOM): Uint8Array {
    const out = this.room(cap);
    try {
      const len = Number(this.exports.geodb_next_frame(out.ptr, cap));
      if (len < 0) this.check(len, "nextFrame");
      return this.bytes().slice(out.ptr, out.ptr + len);
    } finally {
      out.free();
    }
  }

  close(): void {
    this.exports.geodb_close();
  }
}
