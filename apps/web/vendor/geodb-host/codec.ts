/**
 * The module's request encoders and page flattener (`client/wasm.zig`, plan 10.04 U15) bound
 * over a module instance of their own: encoding and flattening touch no connection, so the host
 * runs them on its own thread, synchronously, and the worker holds the connection alone. No
 * grammar lives here: every byte of a payload comes out of the module, and the flat record buffer
 * the module writes (`FlatKind` byte then fixed or counted bytes) is read back into the JSON cell
 * shape the bridge prints, so one reader serves both transports.
 */
import { Opcode } from "./frame";
import { CLIENT_ABI, Client, instantiate, ModuleError, Status, type GeodbExports } from "./module";
import { hexBytes, ModuleMemory, stageEdit, type EditRequest } from "./edit";

/** The verbs a host encodes (`client.wasm.Verb`). */
export const Verb = {
  query: 0, fetch_next: 1, list_spaces: 2, list_versions: 3, diff_range: 4, search: 5, cancel: 6,
  // The writes and the subscriptions (plan 10.16, ABI 3), appended.
  apply_edit: 7, receipt_for: 8, fork_branch: 9, save_branch: 10, read_blob: 11,
  subscribe: 12, subscribe_drafts: 13, replenish: 14, unsubscribe: 15,
  // The scoped sessions (geo-db plan 10.26 U5), appended within ABI 3.
  open_scoped: 16, close_scoped: 17,
  // Branch lifecycle & publishing verbs (geo-db DR-194), appended within ABI 4.
  discard_drafts: 18, delete_branch: 19, merge_branch: 20, rebase_branch: 21,
  prepare_publish: 22, submit_publish: 23,
} as const;
export type VerbName = keyof typeof Verb;

/**
 * A request parameter's value (DR-159 item 8), one of the forms the module's builder takes; the
 * module writes it in the log's carried-value codec and sorts the list by name, so the order the
 * node binds slots in is the store's rule, never the host's. An `id` is an entity's 32 hex digits,
 * a `date` `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, a `decimal` its canonical text (`1.5`, `-0.25`), a
 * `vector` the embedding Space's 64 hex digits, its metric and its components.
 */
export type ParamValue =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "integer"; readonly value: bigint | number }
  | { readonly kind: "decimal"; readonly text: string }
  | { readonly kind: "boolean"; readonly value: boolean }
  | { readonly kind: "id"; readonly hex: string }
  | { readonly kind: "date"; readonly text: string }
  | { readonly kind: "vector"; readonly embeddingSpace: string; readonly metric: "cosine" | "l2" | "inner_product"; readonly components: Float32Array };
/** One parameter: the name a document's variable or a GQL request's `$name` carries, and its value. */
export type QueryParam = { readonly name: string; readonly value: ParamValue };

/** Wire `SourceBinding` flag bit indicating an attached `SourceSlotFilter` (`DR-204` item 1). */
export const SOURCE_BINDING_HAS_SLOT_FILTER = 0x04;

/** Lane-2 scoped source filter restricting a `SourceVector` slot (`DEC-131` §4.2, `DR-204` item 1). */
export type SourceSlotFilter = {
  readonly typeIds?: readonly string[];
  readonly topicIds?: readonly string[];
  readonly entityIds?: readonly string[];
};

/** One `SourceVector` binding with optional pinned version and `SourceSlotFilter`. */
export type FilteredScopeSlot = {
  readonly space: string;
  readonly versionId?: string | null;
  readonly filter?: SourceSlotFilter | null;
};

function sortDistinctIds(ids: readonly string[] | undefined): string[] {
  if (!ids || ids.length === 0) return [];
  return [...new Set(ids.map(id => id.toLowerCase()))].sort();
}

/** Canonical wire encoding of a `SourceSlotFilter`: sorted distinct `typeIds`, `topicIds`, `entityIds` (`u16` LE count + `16 B` each). */
export function encodeSourceSlotFilter(filter: SourceSlotFilter): Uint8Array {
  const types = sortDistinctIds(filter.typeIds);
  const topics = sortDistinctIds(filter.topicIds);
  const entities = sortDistinctIds(filter.entityIds);
  const totalBytes = 6 + 16 * (types.length + topics.length + entities.length);
  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  let at = 0;
  view.setUint16(at, types.length, true);
  at += 2;
  for (const id of types) {
    out.set(hexBytes(id, 16), at);
    at += 16;
  }
  view.setUint16(at, topics.length, true);
  at += 2;
  for (const id of topics) {
    out.set(hexBytes(id, 16), at);
    at += 16;
  }
  view.setUint16(at, entities.length, true);
  at += 2;
  for (const id of entities) {
    out.set(hexBytes(id, 16), at);
    at += 16;
  }
  return out;
}

/** Decodes a canonical `SourceSlotFilter` wire slice back into sorted lowercase 32-hex UUID arrays. */
export function decodeSourceSlotFilter(bytes: Uint8Array): SourceSlotFilter {
  if (bytes.length < 6) throw new ModuleError("protocol", "decodeSourceSlotFilter: truncated");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const readList = (): string[] => {
    if (at + 2 > bytes.length) throw new ModuleError("protocol", "decodeSourceSlotFilter: truncated count");
    const count = view.getUint16(at, true);
    at += 2;
    if (at + count * 16 > bytes.length) throw new ModuleError("protocol", "decodeSourceSlotFilter: truncated ids");
    const list: string[] = [];
    for (let i = 0; i < count; i++) {
      list.push(hex(bytes.subarray(at, at + 16)));
      at += 16;
    }
    return list;
  };
  const typeIds = readList();
  const topicIds = readList();
  const entityIds = readList();
  if (at !== bytes.length) throw new ModuleError("protocol", "decodeSourceSlotFilter: trailing bytes");
  return { typeIds, topicIds, entityIds };
}

export type QueryArgs = {
  readonly space: string;
  /** Multiple Spaces queried together as one `SourceVector` (needs `geodb_encode_query_scoped` / `features().scopedQuery`). */
  readonly spaces?: readonly string[];
  /** Filtered `SourceVector` bindings (`SourceSlotFilter`, `DR-204` item 1). */
  readonly filteredSources?: readonly FilteredScopeSlot[];
  /** Multi-Space composition mode when `spaces.length > 1`; defaults to `"union"`. */
  readonly composition?: "union" | "override";
  readonly document: string;
  readonly first: number;
  readonly after?: string | null;
  readonly reading?: string | null;
  readonly deadlineMs?: number;
  /** The request's parameters, each name once; the module orders them. A later page sends the same list. */
  readonly params?: readonly QueryParam[];
};
export type FetchNextArgs = QueryArgs & { readonly planIndex: number; readonly after: string };
/** An ISO GQL request (docs/api/11): the text where a document would stand, the same page arguments. */
export type GqlArgs = Omit<QueryArgs, "document"> & { readonly text: string };
/** Cursor continuation (`FetchNextPage`) for an ISO GQL request over one or more Spaces. */
export type GqlFetchNextArgs = GqlArgs & { readonly planIndex: number; readonly after: string };
export type ListSpacesArgs = { readonly first: number; readonly after?: string | null };
export type ListVersionsArgs = { readonly space: string; readonly first: number; readonly before?: number | null; readonly reading?: string | null };
/** `after`: the previous page's cursor (DR-147: a diff pages by cursor, the page's `next_cursor` the flattened page's cursor). */
export type DiffRangeArgs = { readonly space: string; readonly from: number; readonly to: number; readonly first: number; readonly after?: string | null; readonly count?: boolean };
/** One lexical search property weight (`wire_search.PropertyWeight`, `TBL-036`): `property_id[16] || weight: f32 LE` (`0 <= weight < 256`). */
export type PropertyWeight = { readonly property: string; readonly weight: number };

/** Maximum weighted properties allowed by `wire_search.max_props`. */
export const MAX_SEARCH_PROPERTIES = 32;
/** Exclusive upper bound on a property weight (`wire_search.weight_bound`, `q8.8`). */
export const MAX_SEARCH_WEIGHT = 256;

/** Validates, deduplicates, and sorts `properties` in ascending `PropertyId` order for `wire_search`. */
export function normalizePropertyWeights(properties: readonly PropertyWeight[] | undefined): PropertyWeight[] {
  if (!properties || properties.length === 0) return [];
  const byId = new Map<string, number>();
  for (const entry of properties) {
    if (!entry || typeof entry.property !== "string")
      throw new ModuleError("wrong_state", "PropertyWeight: property must be a 32-hex UUID");
    // Validate 16-byte UUID via hexBytes.
    hexBytes(entry.property, 16);
    if (typeof entry.weight !== "number" || !Number.isFinite(entry.weight) || entry.weight < 0 || entry.weight >= MAX_SEARCH_WEIGHT)
      throw new ModuleError("wrong_state", `PropertyWeight: weight must be finite in [0, ${MAX_SEARCH_WEIGHT})`);
    const key = entry.property.toLowerCase();
    const existing = byId.get(key);
    byId.set(key, existing === undefined ? entry.weight : Math.max(existing, entry.weight));
  }
  if (byId.size > MAX_SEARCH_PROPERTIES)
    throw new ModuleError("wrong_state", `PropertyWeight: at most ${MAX_SEARCH_PROPERTIES} properties allowed`);
  return [...byId.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([property, weight]) => ({ property, weight }));
}

function encodePropertyWeightsBuffer(sorted: readonly PropertyWeight[]): Uint8Array {
  const buf = new Uint8Array(sorted.length * 20);
  const view = new DataView(buf.buffer);
  for (let i = 0; i < sorted.length; i++) {
    const off = i * 20;
    buf.set(hexBytes(sorted[i]!.property, 16), off);
    view.setFloat32(off + 16, sorted[i]!.weight, true);
  }
  return buf;
}

function skipVersionSpec(bytes: Uint8Array, at: number): number {
  const tag = bytes[at++];
  if (tag === 0 || tag === 4) return at;
  if (tag === 1) return at + 32;
  if (tag === 2) return at + 4;
  if (tag === 3) return at + 8;
  throw new ModuleError("protocol", `spliceLexicalPropertyWeights: unsupported version tag ${tag}`);
}

/** Splices canonical `wire_search` rev-4 `PropertyWeight` entries into a base `LexicalSearch` or
 * `HybridSearch` wire payload whose lexical leg was encoded with `props_count = 0`. */
export function spliceLexicalPropertyWeights(
  basePayload: Uint8Array,
  kind: "lexical" | "hybrid",
  properties: readonly PropertyWeight[],
): Uint8Array {
  const sorted = normalizePropertyWeights(properties);
  if (sorted.length === 0) return basePayload;
  const view = new DataView(basePayload.buffer, basePayload.byteOffset, basePayload.byteLength);
  const expectedKind = kind === "lexical" ? 0x00 : 0x02;
  if (basePayload.length < 2 || basePayload[0] !== expectedKind)
    throw new ModuleError("protocol", "spliceLexicalPropertyWeights: unexpected search request kind");
  // Walk SourceScope (wire/scope.zig): kind 1/3 single/branch pin, kind 2 source_vector, kind 5 every_space.
  let at = 1;
  const scopeKind = basePayload[at++]!;
  if (scopeKind === 1 || scopeKind === 3) {
    at = skipVersionSpec(basePayload, at + 16);
  } else if (scopeKind === 2) {
    const compByte = basePayload[at++]!;
    const filtered = (compByte & SOURCE_BINDING_HAS_SLOT_FILTER) !== 0;
    const count = view.getUint16(at, true);
    at += 2;
    for (let i = 0; i < count; i++) {
      at = skipVersionSpec(basePayload, at + 16);
      if (filtered) {
        const hasFilter = basePayload[at++]!;
        if (hasFilter) {
          for (let list = 0; list < 3; list++) {
            const listLen = view.getUint16(at, true);
            at += 2 + listLen * 16;
          }
        }
      }
    }
  } else if (scopeKind === 5) {
    at = skipVersionSpec(basePayload, at) + 1;
  } else {
    throw new ModuleError("protocol", `spliceLexicalPropertyWeights: unsupported scope kind ${scopeKind}`);
  }
  if (kind === "hybrid") {
    const hasLexical = basePayload[at++]!;
    if (hasLexical !== 1) return basePayload;
  }
  // Walk writeLexical prefix up to props_count: query_len(u16) || query || mode(1) || phrase(1) || slop(1) || lang_len(1) || lang.
  const queryLen = view.getUint16(at, true);
  at += 2 + queryLen + 3;
  const langLen = basePayload[at++]!;
  at += langLen;
  if (at + 2 > basePayload.length)
    throw new ModuleError("protocol", "spliceLexicalPropertyWeights: truncated lexical header");
  const existingProps = view.getUint16(at, true);
  if (existingProps !== 0)
    throw new ModuleError("protocol", "spliceLexicalPropertyWeights: payload already carries property weights");
  const propBytes = encodePropertyWeightsBuffer(sorted);
  const out = new Uint8Array(basePayload.length + propBytes.length);
  out.set(basePayload.subarray(0, at), 0);
  const outView = new DataView(out.buffer);
  outView.setUint16(at, sorted.length, true);
  out.set(propBytes, at + 2);
  out.set(basePayload.subarray(at + 2), at + 2 + propBytes.length);
  return out;
}

export type LexicalSearchArgs = {
  readonly space: string;
  /** Several Spaces searched and ranked together in one request (the wire's multi-Space scope); `space` alone when absent or of one. Needs a module exporting `geodb_encode_search_lexical_scoped` (`features().scopedSearch`). */
  readonly spaces?: readonly string[];
  /** Restrict hits to entities that are members of at least one of these types (up to 32); needs `geodb_encode_search_lexical_typed` (`features().typedSearch`). */
  readonly types?: readonly string[];
  /** Restrict and weight searched properties (up to 32, `weight` in `[0, 256)`, `TBL-036`). */
  readonly properties?: readonly PropertyWeight[];
  readonly text: string;
  readonly mode: "bm25" | "typeahead";
  readonly limit: number;
  readonly first: number;
  readonly after?: string | null;
  readonly reading?: string | null;
  readonly deadlineMs?: number;
};
export type VectorSearchArgs = {
  readonly space: string;
  /** Multiple Spaces searched together (`geodb_encode_search_vector_scoped` / `geodb_encode_search_vector_composed`). */
  readonly spaces?: readonly string[];
  /** Multi-Space composition mode when `spaces.length > 1`; defaults to `"union"`. */
  readonly composition?: "union" | "override" | "intersect";
  readonly property: string;
  readonly embeddingSpace: string;
  readonly metric: "cosine" | "l2" | "inner_product";
  readonly vector: Float32Array;
  readonly exact: boolean;
  readonly limit: number;
  readonly first: number;
  readonly after?: string | null;
  readonly reading?: string | null;
  readonly deadlineMs?: number;
};

/** `HybridSearch` (`0x39`, `Plan 09.04 U5b`, `DR-200` item 3): scoped + typed lexical/vector RRF search. */
export type HybridSearchArgs = {
  readonly space: string;
  readonly spaces?: readonly string[];
  readonly composition?: "union" | "override" | "intersect";
  readonly types?: readonly string[];
  /** Optional lexical property weights (`<= 32`, `weight` in `[0, 256)`, `TBL-036`). */
  readonly properties?: readonly PropertyWeight[];
  readonly lexical?: {
    readonly text: string;
    readonly mode: "bm25" | "typeahead";
    readonly properties?: readonly PropertyWeight[];
  };
  readonly vector?: {
    readonly property: string;
    readonly embeddingSpace: string;
    readonly metric: "cosine" | "l2" | "inner_product";
    readonly components: Float32Array;
  };
  readonly fusion?: "rrf" | "linear";
  readonly k0?: number;
  readonly weightLexical?: number;
  readonly weightVector?: number;
  readonly mFusion?: number;
  readonly minRung?: number;
  readonly limit: number;
  readonly first: number;
  readonly after?: string | null;
  readonly reading?: string | null;
  readonly deadlineMs?: number;
};

/** Single-RTT compound `ScreenBundle` (`"GSB1"`, `DR-200` item 1, `Plan 10.26 U12`, `web W9`). */
export type ScreenBundleArgs = {
  readonly space: string;
  readonly spaces?: readonly string[];
  readonly composition?: "union" | "override" | "intersect";
  readonly metaGeoql?: string | null;
  readonly drivingGql: string;
  readonly summaryGql?: string | null;
  readonly propsPlanIndex?: number;
  readonly propsCol?: number;
  readonly drivingEntityCol?: number;
  readonly previewFirst?: number;
  readonly textPreviewBytes?: number;
  readonly explicitProps?: readonly string[];
  readonly targetPreviewProps?: readonly string[];
  readonly metaParams?: readonly QueryParam[];
  readonly drivingParams?: readonly QueryParam[];
  readonly summaryParams?: readonly QueryParam[];
  readonly first: number;
  readonly after?: string | null;
  readonly reading?: string | null;
  readonly deadlineMs?: number;
  readonly explain?: boolean;
  readonly trace?: boolean;
};

export type ScreenBundleFetchNextArgs = ScreenBundleArgs & { readonly fetchPlanIndex: number; readonly after: string };


// --- The writes' and the subscriptions' arguments (plan 10.16) ---------------------------------

/** `ReceiptFor` (docs/api/05 §4): a transaction's receipt by its Space and idempotency key. */
export type ReceiptForArgs = {
  readonly space: string;
  readonly key: string;
  /** The version the transaction started from; absent for none. */
  readonly baseSeq?: number | null;
  readonly report?: { readonly findings: number } | null;
};
/** `ForkBranch` (docs/api/06 §1): a Branch of `baseSpace` at its head (or a sealed version), the key its founding nonce. */
export type ForkBranchArgs = {
  readonly key: string;
  readonly baseSpace: string;
  readonly versionSeq?: number | null;
  readonly name?: string;
};
/** `SaveBranchVersion` (docs/api/06 §2): the Branch's open version sealed under the key. */
export type SaveBranchArgs = {
  readonly branch: string;
  readonly key: string;
  /** A label of 32 bytes, 64 hex digits; absent for none. */
  readonly label?: string | null;
  /** The version the seal targets; absent for the open one. */
  readonly target?: number | null;
  readonly report?: { readonly findings: number } | null;
};
/** Merge / rebase conflict resolution policy (`DR-194`). */
export type MergePolicy = "fail" | "keep_source" | "keep_target";
export const MergePolicyByte: Record<MergePolicy, number> = { fail: 0, keep_source: 1, keep_target: 2 };
/** Publish conflict policy (`DR-194`). */
export type PublishPolicy = "strict_fast_forward" | "auto_rebase_cell_clean";
export const PublishPolicyByte: Record<PublishPolicy, number> = { strict_fast_forward: 0, auto_rebase_cell_clean: 1 };
/** `DeleteBranch` (`DR-194`): delete a leaf Branch Space. */
export type DeleteBranchArgs = { readonly branch: string };
/** `MergeBranch` (`DR-194`): merge `source` into `target`. */
export type MergeBranchArgs = {
  readonly source: string;
  readonly target: string;
  readonly key: string;
  readonly policy?: MergePolicy;
};
/** `RebaseBranch` (`DR-194`): rebase `branch` onto its base's sealed head. */
export type RebaseBranchArgs = {
  readonly branch: string;
  readonly key: string;
  readonly policy?: MergePolicy;
};
/** `PreparePublish` (`DR-194`, `DR-200`, `DR-203`): prepare an unsigned publish `Edit`, optionally with a 32-byte `profileId` (64 hex chars) and `maxChunkBytes` (`> 0` selects the 68-byte multi-part train form). */
export type PreparePublishArgs = {
  readonly branch: string;
  readonly key: string;
  readonly profileId?: string | null;
  readonly maxChunkBytes?: number | null;
};
/** `SubmitPublish` (`DR-194`): submit a prepared publish `Edit` with its attribution envelope. */
export type SubmitPublishArgs = {
  readonly branch: string;
  readonly key: string;
  readonly policy?: PublishPolicy;
  readonly editHash: string;
  /** Encoded `SignatureEnvelope` bytes. */
  readonly attribution: Uint8Array;
  readonly report?: { readonly findings: number } | null;
};
/** `ReadBlob`: a detached value's bytes by the ticket a page's detached cell carried (`blob`, `byteLength`, `codec`, `flags`). */
export type ReadBlobArgs = {
  readonly space: string;
  readonly blob: string;
  readonly byteLength: number;
  readonly codec: number;
  readonly flags: number;
  readonly offset?: number;
  /** Bytes to read from `offset`; default to the value's end. */
  readonly length?: number;
};
/** `SubscribeView`: a GeoQL document over one Space or Branch at its head, each plan's window starting at `credits`. */
export type SubscribeArgs = {
  readonly space: string;
  readonly document: string;
  readonly params?: readonly QueryParam[];
  readonly credits: number;
  readonly snapshot: boolean;
};
/** `SubscribeDrafts` (docs/api/08 §5): a Branch's drafts, from the open version's first batch or after the last one applied. */
export type SubscribeDraftsArgs = {
  readonly branch: string;
  readonly from?: { readonly versionSeq: number; readonly batchSeq: number } | null;
  readonly credits: number;
  readonly withBaseConflicts?: boolean;
};
export type ReplenishArgs = { readonly planIndex: number; readonly credits: number };

/** A JSON cell as the bridge prints one; the shape `@geo/geoql-state`'s readers take. */
export type JsonCell = { type: string; [key: string]: unknown };

/** Native query trace (wire/query.zig Trace). Counts use decimal strings to preserve u64 precision. */
export type QueryTrace = {
  admissionUs: number; planningUs: number; executionUs: number; encodingUs: number;
  seeks: string; scannedRows: string; pagerRows: string;
  rows: number; cells: number; replyBytes: number; plans: number;
};

/** Non-fatal schema conflict reported on a terminal `0x32 Page` (`tlv_schema_conflicts`, `0x0121`). */
export type SchemaConflictKind = "cyclic_formula" | "incompatible_rollup_target" | "depth_exceeded";
export type SchemaConflict = {
  readonly kind: SchemaConflictKind;
  readonly propertyId: string;
  readonly spaceId: string;
};

const SCHEMA_CONFLICT_KINDS: Record<number, SchemaConflictKind> = {
  1: "cyclic_formula",
  2: "incompatible_rollup_target",
  3: "depth_exceeded",
};

export type FlatPage = {
  readonly trace?: QueryTrace;
  readonly planIndex: number;
  readonly rowCount: number;
  readonly columnCount: number;
  readonly cursor: string | null;
  readonly reading: string | null;
  readonly rows: JsonCell[][];
  /**
   * A connection plan's parents' continuations (geo-db plan 10.26 U2, the flat section tagged
   * `1`): each parent, and the cursor that resumes its children alone, null where they ended.
   * Absent on any other plan's page.
   */
  readonly parentCursors?: readonly ParentCursor[];
  /** Non-fatal schema conflicts (e.g. `cyclic_formula`) carried via trailer tag `3`. */
  readonly schemaConflicts?: readonly SchemaConflict[];
};
/** One parent's continuation on a connection plan's page: the parent's id, and its cursor (hex). */
export type ParentCursor = { readonly parent: string; readonly cursor: string | null };

/** The flat page's sections after its cells (`client/flat.zig`): cursors, trace, schema conflicts. */
const FLAT_PARENT_CURSORS = 1,
  FLAT_TRACE = 2,
  FLAT_SCHEMA_CONFLICTS = 3;

/** The `ValueTag` bytes (`model/value/value.zig`), named for a detached or an unrendered value. */
export const ValueTag = ["boolean", "integer", "decimal", "text", "bytes", "instant", "date", "point", "embedding", "reference", "content", "extension"] as const;

const ENCODE_ROOM = 1 << 16;
const SCREEN_BUNDLE_ROOM = 144 * 1024;
const FLAT_ROOM = 1 << 22;

export class Codec {
  readonly client: Client;
  private readonly x: GeodbExports;

  private constructor(exports: GeodbExports) {
    this.x = exports;
    this.client = new Client(exports);
  }

  /** A module instance of its own: ABI 4 modules import nothing and never connect here. */
  static async load(wasm: ArrayBuffer | WebAssembly.Module): Promise<Codec> {
    const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm);
    const exports = await instantiate(module);
    for (const name of ["geodb_opcode", "geodb_encode_query", "geodb_page_flatten"])
      if (typeof (exports as unknown as Record<string, unknown>)[name] !== "function")
        throw new ModuleError("wrong_state", `codec: the module exports no ${name} (built before plan 10.04 U15)`);
    // The encoders' arguments are the ABI's: a module of another revision would read them wrongly.
    const abi = exports.geodb_abi_revision?.() ?? 1;
    if (abi !== CLIENT_ABI)
      throw new ModuleError("protocol", `codec: the module's ABI is ${abi}, this SDK binds ${CLIENT_ABI}; reinstall the SDK release built with it`);
    return new Codec(exports);
  }

  /** The opcode a verb travels under, from the module; checked against the frame table. */
  opcode(verb: VerbName): number {
    const code = this.x.geodb_opcode!(Verb[verb]);
    if (code < 0) throw new ModuleError("wrong_state", `opcode(${verb})`);
    return code;
  }

  /** The 64-hex lowercase `WIRE_FINGERPRINT` exported by this compiled WASM module (`geodb_wire_fingerprint`), or null for older modules. */
  wireFingerprint(): string | null {
    if (!this.x.geodb_wire_fingerprint) return null;
    const bytes = this.withRoom("wireFingerprint", (out, cap) => this.x.geodb_wire_fingerprint!(out, cap), 64);
    if (bytes.length !== 32) throw new ModuleError("protocol", `wireFingerprint: expected 32 bytes, got ${bytes.length}`);
    let hex = "";
    for (let i = 0; i < bytes.length; i++) hex += bytes[i]!.toString(16).padStart(2, "0");
    return hex;
  }

  encode(verb: "query", args: QueryArgs): Uint8Array;
  encode(verb: "gql", args: GqlArgs): Uint8Array;
  encode(verb: "gql_fetch_next", args: GqlFetchNextArgs): Uint8Array;
  encode(verb: "fetch_next", args: FetchNextArgs): Uint8Array;
  encode(verb: "list_spaces", args: ListSpacesArgs): Uint8Array;
  encode(verb: "list_versions", args: ListVersionsArgs): Uint8Array;
  encode(verb: "diff_range", args: DiffRangeArgs): Uint8Array;
  encode(verb: "search", args: LexicalSearchArgs): Uint8Array;
  encode(verb: "search_vector", args: VectorSearchArgs): Uint8Array;
  encode(verb: "search_hybrid", args: HybridSearchArgs): Uint8Array;
  encode(verb: "screen_bundle", args: ScreenBundleArgs): Uint8Array;
  encode(verb: "screen_bundle_next", args: ScreenBundleFetchNextArgs): Uint8Array;
  encode(verb: string, args: unknown): Uint8Array {
    switch (verb) {
      case "query": return this.encodeQuery(args as QueryArgs);
      case "gql": return this.encodeGql(args as GqlArgs);
      case "gql_fetch_next": return this.encodeFetchNextGql(args as GqlFetchNextArgs);
      case "fetch_next": return this.encodeFetchNext(args as FetchNextArgs);
      case "list_spaces": return this.encodeListSpaces(args as ListSpacesArgs);
      case "list_versions": return this.encodeListVersions(args as ListVersionsArgs);
      case "diff_range": return this.encodeDiffRange(args as DiffRangeArgs);
      case "search": return this.encodeSearchLexical(args as LexicalSearchArgs);
      case "search_vector": return this.encodeSearchVector(args as VectorSearchArgs);
      case "search_hybrid": return this.encodeSearchHybrid(args as HybridSearchArgs);
      case "screen_bundle": return this.encodeScreenBundle(args as ScreenBundleArgs);
      case "screen_bundle_next": return this.encodeScreenBundleNext(args as ScreenBundleFetchNextArgs);
      default: throw new ModuleError("wrong_state", `encode(${verb})`);
    }
  }

  /** Opt in to native timing for this codec's subsequent queries. Disabled by default. */
  setRequestTrace(enabled: boolean): void {
    if (!this.x.geodb_request_trace) {
      if (enabled) throw new ModuleError("wrong_state", "The module does not support query tracing.");
      return;
    }
    if (this.x.geodb_request_trace(enabled ? 1 : 0) < 0)
      throw new ModuleError("wrong_state", "Could not configure query tracing.");
  }

  encodeQuery(args: QueryArgs): Uint8Array {
    const spaces = args.spaces && args.spaces.length > 1 ? args.spaces : null;
    if (spaces && !this.x.geodb_encode_query_scoped)
      throw new ModuleError("wrong_state", "encodeQuery: multi-space SourceVector requires geodb_encode_query_scoped");
    const withParams = this.buildParams("encodeQuery", args.params);
    return this.withRoom("encodeQuery", (out, cap) => this.withInputs(a => {
      const doc = a.in(utf8(args.document));
      const after = a.inOpt(args.after), reading = a.inOpt(args.reading);
      if (spaces) {
        const ids = new Uint8Array(16 * spaces.length);
        spaces.forEach((id, i) => ids.set(hexBytes(id, 16), 16 * i));
        const many = a.in(ids);
        const comp = args.composition === "override" ? 1 : 0;
        return this.x.geodb_encode_query_scoped!(many.ptr, spaces.length, comp, doc.ptr, doc.len, args.first, after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, withParams, out, cap);
      }
      const space = a.in(hexBytes(args.spaces?.[0] ?? args.space, 16));
      return this.x.geodb_encode_query!(space.ptr, doc.ptr, doc.len, args.first, after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, withParams, out, cap);
    }));
  }

  /** An ISO GQL request's payload: single Space or multi-Space `SourceVector` under Union/Override. */
  encodeGql(args: GqlArgs): Uint8Array {
    const spaces = args.spaces && args.spaces.length > 1 ? args.spaces : null;
    if (spaces && !this.x.geodb_encode_query_gql_scoped)
      throw new ModuleError("wrong_state", "encodeGql: multi-space SourceVector requires geodb_encode_query_gql_scoped");
    if (!spaces && !this.x.geodb_encode_query_gql)
      throw new ModuleError("wrong_state", "encodeGql: the module exports no geodb_encode_query_gql (built before plan 10.07 U6)");
    const withParams = this.buildParams("encodeGql", args.params);
    return this.withRoom("encodeGql", (out, cap) => this.withInputs(a => {
      const text = a.in(utf8(args.text));
      const after = a.inOpt(args.after), reading = a.inOpt(args.reading);
      if (spaces) {
        const ids = new Uint8Array(16 * spaces.length);
        spaces.forEach((id, i) => ids.set(hexBytes(id, 16), 16 * i));
        const many = a.in(ids);
        const comp = args.composition === "override" ? 1 : 0;
        return this.x.geodb_encode_query_gql_scoped!(many.ptr, spaces.length, comp, text.ptr, text.len, args.first, after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, withParams, out, cap);
      }
      const space = a.in(hexBytes(args.spaces?.[0] ?? args.space, 16));
      return this.x.geodb_encode_query_gql!(space.ptr, text.ptr, text.len, args.first, after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, withParams, out, cap);
    }));
  }

  /** `FetchNextPage` continuation payload for an ISO GQL query over one or more Spaces. */
  encodeFetchNextGql(args: GqlFetchNextArgs): Uint8Array {
    if (!this.x.geodb_encode_fetch_next_gql_scoped)
      throw new ModuleError("wrong_state", "encodeFetchNextGql: the module exports no geodb_encode_fetch_next_gql_scoped");
    const list = args.spaces && args.spaces.length > 0 ? args.spaces : [args.space];
    const withParams = this.buildParams("encodeFetchNextGql", args.params);
    return this.withRoom("encodeFetchNextGql", (out, cap) => this.withInputs(a => {
      const ids = new Uint8Array(16 * list.length);
      list.forEach((id, i) => ids.set(hexBytes(id, 16), 16 * i));
      const many = a.in(ids);
      const comp = args.composition === "override" ? 1 : 0;
      const text = a.in(utf8(args.text));
      const after = a.inOpt(args.after), reading = a.inOpt(args.reading);
      return this.x.geodb_encode_fetch_next_gql_scoped!(args.planIndex, many.ptr, list.length, comp, text.ptr, text.len, args.first, after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, withParams, out, cap);
    }));
  }

  /**
   * `OpenScoped`'s payload (geo-db plan 10.26 U5): a scope's token and, for a proved scope, the
   * principal's signature envelope over the digest `Session` asked of the module for it.
   */
  encodeOpenScoped(token: Uint8Array, proof: Uint8Array | null): Uint8Array {
    if (!this.x.geodb_encode_open_scoped) throw new ModuleError("wrong_state", "encodeOpenScoped: the module exports no geodb_encode_open_scoped (built before plan 10.26 U5)");
    return this.withRoom("encodeOpenScoped", (out, cap) => this.withInputs(a => {
      const t = a.in(token), p = a.in(proof ?? new Uint8Array(0));
      return this.x.geodb_encode_open_scoped!(t.ptr, t.len, p.ptr, p.len, out, cap);
    }));
  }

  /** `CloseScoped`'s payload for a scope's slot. */
  encodeCloseScoped(slot: number): Uint8Array {
    if (!this.x.geodb_encode_close_scoped) throw new ModuleError("wrong_state", "encodeCloseScoped: the module exports no geodb_encode_close_scoped (built before plan 10.26 U5)");
    return this.withRoom("encodeCloseScoped", (out) => this.x.geodb_encode_close_scoped!(slot, out), 2);
  }

  encodeFetchNext(args: FetchNextArgs): Uint8Array {
    const spaces = args.spaces && args.spaces.length > 1 ? args.spaces : null;
    if (spaces && !this.x.geodb_encode_fetch_next_scoped)
      throw new ModuleError("wrong_state", "encodeFetchNext: multi-space SourceVector requires geodb_encode_fetch_next_scoped");
    const withParams = this.buildParams("encodeFetchNext", args.params);
    return this.withRoom("encodeFetchNext", (out, cap) => this.withInputs(a => {
      const doc = a.in(utf8(args.document));
      const after = a.inOpt(args.after), reading = a.inOpt(args.reading);
      if (spaces) {
        const ids = new Uint8Array(16 * spaces.length);
        spaces.forEach((id, i) => ids.set(hexBytes(id, 16), 16 * i));
        const many = a.in(ids);
        const comp = args.composition === "override" ? 1 : 0;
        return this.x.geodb_encode_fetch_next_scoped!(args.planIndex, many.ptr, spaces.length, comp, doc.ptr, doc.len, args.first, after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, withParams, out, cap);
      }
      const space = a.in(hexBytes(args.spaces?.[0] ?? args.space, 16));
      return this.x.geodb_encode_fetch_next!(args.planIndex, space.ptr, doc.ptr, doc.len, args.first, after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, withParams, out, cap);
    }));
  }

  /**
   * The request's parameters built in the module (`geodb_params_begin` .. `geodb_params_end`), the
   * next encoder's `withParams`: `1` with a list built, `0` with none asked. A name given twice or
   * empty, a value outside its canonical form, or more than the wire's `max_params` is the module's
   * `wrong_state`, named by the parameter. Same-thread with the encoder: the module keeps one list.
   */
  private buildParams(operation: string, params: readonly QueryParam[] | undefined): number {
    if (!params || params.length === 0) return 0;
    const x = this.x;
    if (!x.geodb_params_begin || !x.geodb_params_end)
      throw new ModuleError("wrong_state", `${operation}: the module exports no parameter builder (built before plan 10.08 U7)`);
    this.checked(x.geodb_params_begin(), `${operation}: params_begin`);
    for (const p of params) {
      const name = this.in(utf8(p.name));
      try {
        this.checked(this.addParam(name, p.value), `${operation}: parameter ${p.name}`);
      } finally { name.free(); }
    }
    const count = x.geodb_params_end();
    if (count < 0) this.checked(count, `${operation}: params_end`);
    return 1;
  }

  private addParam(name: { ptr: number; len: number }, v: ParamValue): number {
    const x = this.x;
    switch (v.kind) {
      case "text": { const t = this.in(utf8(v.text)); try { return x.geodb_param_text!(name.ptr, name.len, t.ptr, t.len); } finally { t.free(); } }
      case "integer": return x.geodb_param_integer!(name.ptr, name.len, BigInt.asIntN(64, BigInt(v.value)));
      case "decimal": { const t = this.in(utf8(v.text)); try { return x.geodb_param_decimal!(name.ptr, name.len, t.ptr, t.len); } finally { t.free(); } }
      case "boolean": return x.geodb_param_boolean!(name.ptr, name.len, v.value ? 1 : 0);
      case "id": { const id = this.in(hexBytes(v.hex, 16)); try { return x.geodb_param_id!(name.ptr, name.len, id.ptr); } finally { id.free(); } }
      case "date": { const t = this.in(utf8(v.text)); try { return x.geodb_param_date!(name.ptr, name.len, t.ptr, t.len); } finally { t.free(); } }
      case "vector": {
        return this.withInputs(a => {
          const space = a.in(hexBytes(v.embeddingSpace, 32));
          const components = a.in(new Uint8Array(v.components.buffer, v.components.byteOffset, v.components.byteLength));
          const metric = { cosine: 0, l2: 1, inner_product: 2 }[v.metric];
          return x.geodb_param_vector!(name.ptr, name.len, space.ptr, metric, components.ptr, v.components.length);
        });
      }
    }
  }

  private checked(code: number, operation: string): void {
    if (code === Status.ok) return;
    const status = code === Status.exhausted ? "exhausted" : code === Status.protocol ? "protocol" : "wrong_state";
    throw new ModuleError(status, operation);
  }

  encodeListSpaces(args: ListSpacesArgs): Uint8Array {
    return this.withRoom("encodeListSpaces", (out, cap) => {
      const after = args.after ? this.in(hexBytes(args.after, 16)) : null;
      try { return this.x.geodb_encode_list_spaces!(args.first, after?.ptr ?? 0, out, cap); } finally { after?.free(); }
    });
  }

  encodeListVersions(args: ListVersionsArgs): Uint8Array {
    return this.withRoom("encodeListVersions", (out, cap) => this.withInputs(a => {
      const space = a.in(hexBytes(args.space, 16)), reading = a.inOpt(args.reading);
      return this.x.geodb_encode_list_versions!(space.ptr, args.first, args.before ?? 0, reading.ptr, reading.len, out, cap);
    }));
  }

  encodeDiffRange(args: DiffRangeArgs): Uint8Array {
    return this.withRoom("encodeDiffRange", (out, cap) => this.withInputs(a => {
      const space = a.in(hexBytes(args.space, 16)), after = a.inOpt(args.after);
      if (args.count) {
        if (!this.x.geodb_encode_diff_range_typed) throw new ModuleError("wrong_state", "This client does not support diff counts");
        return this.x.geodb_encode_diff_range_typed(space.ptr, args.from, args.to, args.first, 0, 0, 1, after.ptr, after.len, out, cap);
      }
      return this.x.geodb_encode_diff_range!(space.ptr, args.from, args.to, args.first, after.ptr, after.len, out, cap);
    }));
  }

  encodeSearchLexical(args: LexicalSearchArgs): Uint8Array {
    const spaces = args.spaces && args.spaces.length > 1 ? args.spaces : null;
    const types = args.types && args.types.length > 0 ? [...new Set(args.types)].sort() : null;
    const props = normalizePropertyWeights(args.properties);
    if (types && !this.x.geodb_encode_search_lexical_typed && !this.x.geodb_encode_search_lexical_weighted)
      throw new ModuleError("wrong_state", "encodeSearchLexical: a type filter needs geodb_encode_search_lexical_typed");
    if (!types && spaces && !this.x.geodb_encode_search_lexical_scoped && !this.x.geodb_encode_search_lexical_weighted)
      throw new ModuleError("wrong_state", "encodeSearchLexical: the module's encoder takes one Space (geodb_encode_search_lexical builds a single scope); a scope of several needs geodb_encode_search_lexical_scoped");
    if (props.length > 0 && this.x.geodb_encode_search_lexical_weighted) {
      return this.withRoom("encodeSearchLexical", (out, cap) => this.withInputs(a => {
        const spaceList = spaces ?? [args.space];
        const spaceBytes = new Uint8Array(16 * spaceList.length);
        spaceList.forEach((id, i) => spaceBytes.set(hexBytes(id, 16), 16 * i));
        const manySpaces = a.in(spaceBytes);
        const manyTypes = types ? (() => {
          const tb = new Uint8Array(16 * types.length);
          types.forEach((id, i) => tb.set(hexBytes(id, 16), 16 * i));
          return a.in(tb);
        })() : { ptr: 0, len: 0 };
        const manyProps = a.in(encodePropertyWeightsBuffer(props));
        const text = a.in(utf8(args.text));
        const after = a.inOpt(args.after), reading = a.inOpt(args.reading);
        const mode = args.mode === "bm25" ? 0 : 1;
        return this.x.geodb_encode_search_lexical_weighted!(
          manySpaces.ptr, spaceList.length, manyTypes.ptr, types?.length ?? 0,
          manyProps.ptr, props.length,
          text.ptr, text.len, mode, args.limit, args.first,
          after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, out, cap,
        );
      }));
    }
    const base = this.withRoom("encodeSearchLexical", (out, cap) => this.withInputs(a => {
      const text = a.in(utf8(args.text));
      const after = a.inOpt(args.after), reading = a.inOpt(args.reading);
      const mode = args.mode === "bm25" ? 0 : 1;
      if (types) {
        const spaceList = spaces ?? [args.space];
        const spaceBytes = new Uint8Array(16 * spaceList.length);
        spaceList.forEach((id, i) => spaceBytes.set(hexBytes(id, 16), 16 * i));
        const typeBytes = new Uint8Array(16 * types.length);
        types.forEach((id, i) => typeBytes.set(hexBytes(id, 16), 16 * i));
        const manySpaces = a.in(spaceBytes);
        const manyTypes = a.in(typeBytes);
        return this.x.geodb_encode_search_lexical_typed!(
          manySpaces.ptr, spaceList.length, manyTypes.ptr, types.length,
          text.ptr, text.len, mode, args.limit, args.first,
          after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, out, cap,
        );
      }
      if (spaces) {
        const ids = new Uint8Array(16 * spaces.length);
        spaces.forEach((id, i) => ids.set(hexBytes(id, 16), 16 * i));
        const many = a.in(ids);
        return this.x.geodb_encode_search_lexical_scoped!(many.ptr, spaces.length, text.ptr, text.len, mode, args.limit, args.first,
          after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, out, cap);
      }
      const space = a.in(hexBytes(args.space, 16));
      return this.x.geodb_encode_search_lexical!(space.ptr, text.ptr, text.len, mode, args.limit, args.first,
        after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, out, cap);
    }));
    return props.length > 0 ? spliceLexicalPropertyWeights(base, "lexical", props) : base;
  }

  encodeSearchVector(args: VectorSearchArgs): Uint8Array {
    const spaces = args.spaces && args.spaces.length > 0 ? args.spaces : [args.space];
    const multi = spaces.length > 1 || (args.composition !== undefined && args.composition !== "union");
    if (multi && !this.x.geodb_encode_search_vector_composed && !this.x.geodb_encode_search_vector_scoped)
      throw new ModuleError("wrong_state", "encodeSearchVector: multi-space search requires geodb_encode_search_vector_scoped");
    return this.withRoom("encodeSearchVector", (out, cap) => this.withInputs(a => {
      const property = a.in(hexBytes(args.property, 16));
      const embedding = a.in(hexBytes(args.embeddingSpace, 32));
      const vector = a.in(new Uint8Array(args.vector.buffer, args.vector.byteOffset, args.vector.byteLength));
      const after = a.inOpt(args.after), reading = a.inOpt(args.reading);
      const metric = { cosine: 0, l2: 1, inner_product: 2 }[args.metric];
      if (multi) {
        const ids = new Uint8Array(16 * spaces.length);
        spaces.forEach((id, i) => ids.set(hexBytes(id, 16), 16 * i));
        const many = a.in(ids);
        const comp = args.composition === "override" ? 1 : args.composition === "intersect" ? 2 : 0;
        if (this.x.geodb_encode_search_vector_composed) {
          return this.x.geodb_encode_search_vector_composed(
            many.ptr, spaces.length, comp, property.ptr, embedding.ptr, metric, vector.ptr, args.vector.length,
            args.exact ? 1 : 0, args.limit, args.first, after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, out, cap,
          );
        }
        return this.x.geodb_encode_search_vector_scoped!(
          many.ptr, spaces.length, property.ptr, embedding.ptr, metric, vector.ptr, args.vector.length,
          args.exact ? 1 : 0, args.limit, args.first, after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, out, cap,
        );
      }
      const space = a.in(hexBytes(spaces[0]!, 16));
      return this.x.geodb_encode_search_vector!(space.ptr, property.ptr, embedding.ptr, metric, vector.ptr, args.vector.length, args.exact ? 1 : 0,
        args.limit, args.first, after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0, out, cap);
    }));
  }

  /** Encodes a scoped + typed `HybridSearch` (`0x39`, `Plan 09.04 U5b`, `DR-200` item 3, `TBL-036`). */
  encodeSearchHybrid(args: HybridSearchArgs): Uint8Array {
    if (!this.x.geodb_encode_search_hybrid_scoped && !this.x.geodb_encode_search_hybrid_weighted)
      throw new ModuleError("wrong_state", "encodeSearchHybrid: the module exports no geodb_encode_search_hybrid_scoped");
    const spaces = args.spaces && args.spaces.length > 0 ? args.spaces : [args.space];
    const types = args.types && args.types.length > 0 ? [...new Set(args.types)].sort() : null;
    const props = args.lexical ? normalizePropertyWeights(args.lexical.properties ?? args.properties) : [];
    const comp = args.composition === "override" ? 1 : args.composition === "intersect" ? 2 : 0;
    const fusion = args.fusion === "linear" ? 1 : 0;
    if (props.length > 0 && this.x.geodb_encode_search_hybrid_weighted) {
      return this.withRoom("encodeSearchHybrid", (out, cap) => this.withInputs(a => {
        const spaceBytes = new Uint8Array(16 * spaces.length);
        spaces.forEach((id, i) => spaceBytes.set(hexBytes(id, 16), 16 * i));
        const manySpaces = a.in(spaceBytes);
        const manyTypes = types ? (() => {
          const tb = new Uint8Array(16 * types.length);
          types.forEach((id, i) => tb.set(hexBytes(id, 16), 16 * i));
          return a.in(tb);
        })() : { ptr: 0, len: 0 };
        const manyProps = a.in(encodePropertyWeightsBuffer(props));
        const lex = args.lexical ? a.in(utf8(args.lexical.text)) : { ptr: 0, len: 0 };
        const lexMode = args.lexical?.mode === "typeahead" ? 1 : 0;
        const prop = args.vector ? a.in(hexBytes(args.vector.property, 16)) : { ptr: 0, len: 0 };
        const emb = args.vector ? a.in(hexBytes(args.vector.embeddingSpace, 32)) : { ptr: 0, len: 0 };
        const vec = args.vector
          ? a.in(new Uint8Array(args.vector.components.buffer, args.vector.components.byteOffset, args.vector.components.byteLength))
          : { ptr: 0, len: 0 };
        const metric = args.vector ? { cosine: 0, l2: 1, inner_product: 2 }[args.vector.metric] : 0;
        const after = a.inOpt(args.after), reading = a.inOpt(args.reading);
        return this.x.geodb_encode_search_hybrid_weighted!(
          manySpaces.ptr, spaces.length, comp,
          manyTypes.ptr, types?.length ?? 0,
          manyProps.ptr, props.length,
          lex.ptr, lex.len, lexMode,
          prop.ptr, emb.ptr, metric, vec.ptr, args.vector?.components.length ?? 0,
          fusion, args.k0 ?? 60, args.weightLexical ?? 1.0, args.weightVector ?? 1.0,
          args.mFusion ?? 256, args.minRung ?? 0,
          args.limit, args.first,
          after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0,
          out, cap,
        );
      }));
    }
    const base = this.withRoom("encodeSearchHybrid", (out, cap) => this.withInputs(a => {
      const spaceBytes = new Uint8Array(16 * spaces.length);
      spaces.forEach((id, i) => spaceBytes.set(hexBytes(id, 16), 16 * i));
      const manySpaces = a.in(spaceBytes);
      const manyTypes = types ? (() => {
        const tb = new Uint8Array(16 * types.length);
        types.forEach((id, i) => tb.set(hexBytes(id, 16), 16 * i));
        return a.in(tb);
      })() : { ptr: 0, len: 0 };
      const lex = args.lexical ? a.in(utf8(args.lexical.text)) : { ptr: 0, len: 0 };
      const lexMode = args.lexical?.mode === "typeahead" ? 1 : 0;
      const prop = args.vector ? a.in(hexBytes(args.vector.property, 16)) : { ptr: 0, len: 0 };
      const emb = args.vector ? a.in(hexBytes(args.vector.embeddingSpace, 32)) : { ptr: 0, len: 0 };
      const vec = args.vector
        ? a.in(new Uint8Array(args.vector.components.buffer, args.vector.components.byteOffset, args.vector.components.byteLength))
        : { ptr: 0, len: 0 };
      const metric = args.vector ? { cosine: 0, l2: 1, inner_product: 2 }[args.vector.metric] : 0;
      const after = a.inOpt(args.after), reading = a.inOpt(args.reading);
      return this.x.geodb_encode_search_hybrid_scoped!(
        manySpaces.ptr, spaces.length, comp,
        manyTypes.ptr, types?.length ?? 0,
        lex.ptr, lex.len, lexMode,
        prop.ptr, emb.ptr, metric, vec.ptr, args.vector?.components.length ?? 0,
        fusion, args.k0 ?? 60, args.weightLexical ?? 1.0, args.weightVector ?? 1.0,
        args.mFusion ?? 256, args.minRung ?? 0,
        args.limit, args.first,
        after.ptr, after.len, reading.ptr, reading.len, args.deadlineMs ?? 0,
        out, cap,
      );
    }));
    return props.length > 0 ? spliceLexicalPropertyWeights(base, "hybrid", props) : base;
  }

  /** Encodes a single-RTT `"GSB1"` `ScreenBundle` `ExecuteQuery` (`DR-200` item 1, `Plan 10.26 U12`, `web W9`). */
  encodeScreenBundle(args: ScreenBundleArgs): Uint8Array {
    return this.encodeScreenBundleInner("encodeScreenBundle", args, 0xffff);
  }

  /** Encodes a `"GSB1"` `ScreenBundle` `FetchNextPage` continuation (`DR-200` item 1). */
  encodeScreenBundleNext(args: ScreenBundleFetchNextArgs): Uint8Array {
    return this.encodeScreenBundleInner("encodeScreenBundleNext", args, args.fetchPlanIndex);
  }

  private encodeScreenBundleInner(operation: string, args: ScreenBundleArgs, fetchPlanIndex: number): Uint8Array {
    if (!this.x.geodb_encode_screen_bundle)
      throw new ModuleError("wrong_state", `${operation}: the module exports no geodb_encode_screen_bundle`);
    const spaces = args.spaces && args.spaces.length > 0 ? args.spaces : [args.space];
    const sortByName = (list: readonly QueryParam[] | undefined) =>
      list ? [...list].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) : [];
    const metaSorted = sortByName(args.metaParams);
    const drvSorted = sortByName(args.drivingParams);
    const sumSorted = sortByName(args.summaryParams);
    const taggedParams: QueryParam[] = [
      ...metaSorted.map((p, i) => ({ name: `0_${String(i).padStart(3, "0")}_${p.name}`, value: p.value })),
      ...drvSorted.map((p, i) => ({ name: `1_${String(i).padStart(3, "0")}_${p.name}`, value: p.value })),
      ...sumSorted.map((p, i) => ({ name: `2_${String(i).padStart(3, "0")}_${p.name}`, value: p.value })),
    ];
    const withParams = this.buildParams(operation, taggedParams);
    const cfgBuf = new Uint8Array(24);
    const view = new DataView(cfgBuf.buffer);
    view.setUint16(0, args.propsPlanIndex ?? 0xffff, true);
    view.setUint8(2, args.propsCol ?? 0);
    view.setUint8(3, args.drivingEntityCol ?? 0);
    view.setUint16(4, args.previewFirst ?? 4, true);
    view.setUint16(6, args.textPreviewBytes ?? 256, true);
    view.setUint16(8, metaSorted.length, true);
    view.setUint16(10, drvSorted.length, true);
    view.setUint16(12, args.first, true);
    view.setUint16(14, fetchPlanIndex, true);
    view.setUint32(16, args.deadlineMs ?? 0, true);
    const flags = (args.explain ? 1 : 0) | (args.trace ? 2 : 0) | (withParams ? 4 : 0);
    view.setUint8(20, flags);
    view.setUint8(21, args.composition === "override" ? 1 : args.composition === "intersect" ? 2 : 0);

    return this.withRoom(operation, (out, cap) => this.withInputs(a => {
      const cfg = a.in(cfgBuf);
      const spaceBytes = new Uint8Array(16 * spaces.length);
      spaces.forEach((id, i) => spaceBytes.set(hexBytes(id, 16), 16 * i));
      const manySpaces = a.in(spaceBytes);
      const meta = args.metaGeoql ? a.in(utf8(args.metaGeoql)) : { ptr: 0, len: 0 };
      const drv = a.in(utf8(args.drivingGql));
      const sum = args.summaryGql ? a.in(utf8(args.summaryGql)) : { ptr: 0, len: 0 };
      const exp = args.explicitProps && args.explicitProps.length > 0 ? (() => {
        const b = new Uint8Array(16 * args.explicitProps!.length);
        args.explicitProps!.forEach((id, i) => b.set(hexBytes(id, 16), 16 * i));
        return a.in(b);
      })() : { ptr: 0, len: 0 };
      const tgt = args.targetPreviewProps && args.targetPreviewProps.length > 0 ? (() => {
        const b = new Uint8Array(16 * args.targetPreviewProps!.length);
        args.targetPreviewProps!.forEach((id, i) => b.set(hexBytes(id, 16), 16 * i));
        return a.in(b);
      })() : { ptr: 0, len: 0 };
      const after = a.inOpt(args.after), reading = a.inOpt(args.reading);
      return this.x.geodb_encode_screen_bundle!(
        cfg.ptr, manySpaces.ptr, spaces.length,
        meta.ptr, meta.len, drv.ptr, drv.len, sum.ptr, sum.len,
        exp.ptr, args.explicitProps?.length ?? 0,
        tgt.ptr, args.targetPreviewProps?.length ?? 0,
        after.ptr, after.len, reading.ptr, reading.len, out, cap,
      );
    }), SCREEN_BUNDLE_ROOM);
  }

  /** One `page` payload (a reply frame's, header stripped) as the module flattens it, decoded. */
  flattenPage(payload: Uint8Array): FlatPage {
    const flat = this.withRoom("flattenPage", (out, cap) => {
      const copy = this.in(payload);
      try { return this.x.geodb_page_flatten!(copy.ptr, copy.len, out, cap); } finally { copy.free(); }
    }, FLAT_ROOM);
    return decodeFlat(flat);
  }

  // --- The writes and the subscriptions (plan 10.16) --------------------------------------------

  /** `ApplyEdit`'s payload as the module builds it (`stageEdit`, `geodb_encode_apply_edit`); a declared value's bytes are not in it. */
  encodeApplyEdit(request: EditRequest): Uint8Array {
    const x = this.writes("encodeApplyEdit", "geodb_encode_apply_edit");
    stageEdit(new ModuleMemory(x), request);
    return this.withRoom("encodeApplyEdit", (out, cap) => x.geodb_encode_apply_edit!(out, cap), FLAT_ROOM);
  }

  /** The complete immutable native write for an admission service. Both buffers come from
   * the same native builder; the host never chooses which values are inline or declared. */
  encodeRecordedEdit(edit: EditRequest): { request: Uint8Array; values: Uint8Array } {
    const x = this.writes("encodeRecordedEdit", "geodb_encode_apply_edit_values");
    this.writes("encodeRecordedEdit", "geodb_encode_apply_edit");
    stageEdit(new ModuleMemory(x), edit);
    const request = this.withRoom("encodeRecordedEdit", (out, cap) => x.geodb_encode_apply_edit!(out, cap), FLAT_ROOM);
    const values = this.withRoom("encodeRecordedEdit", (out, cap) => x.geodb_encode_apply_edit_values!(out, cap), 8 * 1024 * 1024);
    return { request, values };
  }

  /** A coordinated native module rollout is required before admitted writes can be enabled. */
  supportsRecordedEdits(): boolean { return typeof this.x.geodb_encode_apply_edit_values === "function"; }

  encodeReceiptFor(args: ReceiptForArgs): Uint8Array {
    const x = this.writes("encodeReceiptFor", "geodb_encode_receipt_for");
    return this.withRoom("encodeReceiptFor", (out, cap) => this.withInputs(a => {
      const space = a.in(hexBytes(args.space, 16)), key = a.in(hexBytes(args.key, 16));
      const base = args.baseSeq ?? null, report = args.report ?? null;
      return x.geodb_encode_receipt_for!(space.ptr, key.ptr, base === null ? 0 : 1, base ?? 0, report ? 1 : 0, report?.findings ?? 0, out, cap);
    }));
  }

  encodeForkBranch(args: ForkBranchArgs): Uint8Array {
    const x = this.writes("encodeForkBranch", "geodb_encode_fork_branch");
    return this.withRoom("encodeForkBranch", (out, cap) => this.withInputs(a => {
      const key = a.in(hexBytes(args.key, 16)), base = a.in(hexBytes(args.baseSpace, 16)), name = a.in(utf8(args.name ?? ""));
      const version = args.versionSeq ?? null;
      return x.geodb_encode_fork_branch!(key.ptr, base.ptr, version === null ? 0 : 1, version ?? 0, name.ptr, name.len, out, cap);
    }));
  }

  encodeSaveBranch(args: SaveBranchArgs): Uint8Array {
    const x = this.writes("encodeSaveBranch", "geodb_encode_save_branch");
    return this.withRoom("encodeSaveBranch", (out, cap) => this.withInputs(a => {
      const branch = a.in(hexBytes(args.branch, 16)), key = a.in(hexBytes(args.key, 16));
      const label = args.label ? a.in(hexBytes(args.label, 32)) : null;
      const target = args.target ?? null, report = args.report ?? null;
      return x.geodb_encode_save_branch!(branch.ptr, key.ptr, label?.ptr ?? 0, target === null ? 0 : 1, target ?? 0, report ? 1 : 0, report?.findings ?? 0, out, cap);
    }));
  }

  encodeDeleteBranch(args: DeleteBranchArgs): Uint8Array {
    const x = this.writes("encodeDeleteBranch", "geodb_encode_delete_branch");
    return this.withRoom("encodeDeleteBranch", (out, cap) => this.withInputs(a => {
      const branch = a.in(hexBytes(args.branch, 16));
      return x.geodb_encode_delete_branch!(branch.ptr, out, cap);
    }), 64);
  }

  encodeMergeBranch(args: MergeBranchArgs): Uint8Array {
    const x = this.writes("encodeMergeBranch", "geodb_encode_merge_branch");
    return this.withRoom("encodeMergeBranch", (out, cap) => this.withInputs(a => {
      const source = a.in(hexBytes(args.source, 16));
      const target = a.in(hexBytes(args.target, 16));
      const key = a.in(hexBytes(args.key, 16));
      const policy = MergePolicyByte[args.policy ?? "fail"];
      return x.geodb_encode_merge_branch!(source.ptr, target.ptr, key.ptr, policy, out, cap);
    }), 128);
  }

  encodeRebaseBranch(args: RebaseBranchArgs): Uint8Array {
    const x = this.writes("encodeRebaseBranch", "geodb_encode_rebase_branch");
    return this.withRoom("encodeRebaseBranch", (out, cap) => this.withInputs(a => {
      const branch = a.in(hexBytes(args.branch, 16));
      const key = a.in(hexBytes(args.key, 16));
      const policy = MergePolicyByte[args.policy ?? "fail"];
      return x.geodb_encode_rebase_branch!(branch.ptr, key.ptr, policy, out, cap);
    }), 128);
  }

  encodePreparePublish(args: PreparePublishArgs): Uint8Array {
    if (args.maxChunkBytes !== undefined && args.maxChunkBytes !== null && args.maxChunkBytes > 0) {
      return this.encodePreparePublishWithOptions(args);
    }
    if (args.profileId) {
      const x = this.writes("encodePreparePublish", "geodb_encode_prepare_publish_with_profile");
      return this.withRoom("encodePreparePublish", (out, cap) => this.withInputs(a => {
        const branch = a.in(hexBytes(args.branch, 16));
        const key = a.in(hexBytes(args.key, 16));
        const profile = a.in(hexBytes(args.profileId!, 32));
        return x.geodb_encode_prepare_publish_with_profile!(branch.ptr, key.ptr, profile.ptr, out, cap);
      }), 128);
    }
    const x = this.writes("encodePreparePublish", "geodb_encode_prepare_publish");
    return this.withRoom("encodePreparePublish", (out, cap) => this.withInputs(a => {
      const branch = a.in(hexBytes(args.branch, 16));
      const key = a.in(hexBytes(args.key, 16));
      return x.geodb_encode_prepare_publish!(branch.ptr, key.ptr, out, cap);
    }), 128);
  }

  /** Encodes `PreparePublish` with explicit `profileId` and `maxChunkBytes` (`DR-203` item 1, 68-byte form when `maxChunkBytes > 0`). */
  encodePreparePublishWithOptions(args: PreparePublishArgs): Uint8Array {
    const maxChunkBytes = args.maxChunkBytes ?? 0;
    if (!Number.isInteger(maxChunkBytes) || maxChunkBytes < 0 || maxChunkBytes > 0xffff_ffff) {
      throw new ModuleError("wrong_state", "encodePreparePublishWithOptions: maxChunkBytes must be a uint32");
    }
    const x = this.writes("encodePreparePublishWithOptions", "geodb_encode_prepare_publish_with_options");
    return this.withRoom("encodePreparePublishWithOptions", (out, cap) => this.withInputs(a => {
      const branch = a.in(hexBytes(args.branch, 16));
      const key = a.in(hexBytes(args.key, 16));
      const profile = a.in(args.profileId ? hexBytes(args.profileId, 32) : new Uint8Array(32));
      return x.geodb_encode_prepare_publish_with_options!(branch.ptr, key.ptr, profile.ptr, maxChunkBytes >>> 0, out, cap);
    }), 128);
  }

  encodeSubmitPublish(args: SubmitPublishArgs): Uint8Array {
    const x = this.writes("encodeSubmitPublish", "geodb_encode_submit_publish");
    return this.withRoom("encodeSubmitPublish", (out, cap) => this.withInputs(a => {
      const branch = a.in(hexBytes(args.branch, 16));
      const key = a.in(hexBytes(args.key, 16));
      const editHash = a.in(hexBytes(args.editHash, 32));
      const attribution = a.in(args.attribution);
      const policy = PublishPolicyByte[args.policy ?? "strict_fast_forward"];
      const report = args.report ?? null;
      return x.geodb_encode_submit_publish!(
        branch.ptr, key.ptr, policy,
        editHash.ptr, attribution.ptr, attribution.len,
        report ? 1 : 0, report?.findings ?? 0,
        out, cap,
      );
    }), 4096);
  }

  encodeReadBlob(args: ReadBlobArgs): Uint8Array {
    const x = this.writes("encodeReadBlob", "geodb_encode_read_blob");
    return this.withRoom("encodeReadBlob", (out, cap) => this.withInputs(a => {
      const space = a.in(hexBytes(args.space, 16)), digest = a.in(hexBytes(args.blob, 32));
      const offset = args.offset ?? 0;
      const length = args.length ?? args.byteLength - offset;
      return x.geodb_encode_read_blob!(space.ptr, digest.ptr, args.byteLength, args.codec, args.flags, BigInt(offset), length, out, cap);
    }));
  }

  encodeSubscribe(args: SubscribeArgs): Uint8Array {
    const x = this.writes("encodeSubscribe", "geodb_encode_subscribe");
    const withParams = this.buildParams("encodeSubscribe", args.params);
    return this.withRoom("encodeSubscribe", (out, cap) => this.withInputs(a => {
      const space = a.in(hexBytes(args.space, 16)), doc = a.in(utf8(args.document));
      return x.geodb_encode_subscribe!(space.ptr, doc.ptr, doc.len, withParams, args.credits, args.snapshot ? 1 : 0, out, cap);
    }));
  }

  encodeSubscribeDrafts(args: SubscribeDraftsArgs): Uint8Array {
    const x = this.writes("encodeSubscribeDrafts", "geodb_encode_subscribe_drafts");
    return this.withRoom("encodeSubscribeDrafts", (out, cap) => {
      const branch = this.in(hexBytes(args.branch, 16));
      const from = args.from ?? null;
      try {
        return x.geodb_encode_subscribe_drafts!(branch.ptr, from ? 1 : 0, from?.versionSeq ?? 0, from?.batchSeq ?? 0, args.credits, args.withBaseConflicts ? 1 : 0, out, cap);
      } finally { branch.free(); }
    });
  }

  encodeReplenish(args: ReplenishArgs): Uint8Array {
    const x = this.writes("encodeReplenish", "geodb_encode_replenish");
    return this.withRoom("encodeReplenish", (out, cap) => x.geodb_encode_replenish!(args.planIndex, args.credits, out, cap));
  }

  /** A receipt payload (an `ApplyEdit` or `SaveBranchVersion` reply frame's) flattened by the module, decoded. */
  flattenReceipt(payload: Uint8Array): Receipt {
    return decodeReceiptFlat(this.flattenWith("flattenReceipt", "geodb_receipt_flatten", payload));
  }

  /** A `ReceiptFor` reply payload: the receipt, or null when the store holds none under the key. */
  flattenLookup(payload: Uint8Array): Receipt | null {
    return decodeLookupFlat(this.flattenWith("flattenLookup", "geodb_lookup_flatten", payload));
  }

  /** A `ForkBranch` reply payload: the Branch and the fork's receipt. */
  flattenForked(payload: Uint8Array): Forked {
    return decodeForkedFlat(this.flattenWith("flattenForked", "geodb_forked_flatten", payload));
  }

  /** A `DraftDeltaPush` payload: a delta's rows, a save point's boundary, the re-baseline's notice or a base conflict's rows. */
  flattenDraft(payload: Uint8Array): DraftPush {
    return decodeDraftFlat(this.flattenWith("flattenDraft", "geodb_draft_flatten", payload));
  }

  /** A `MergeBranch` or `RebaseBranch` reply payload (`DR-194`). */
  flattenMergeReply(payload: Uint8Array): MergeReply {
    return decodeMergeReplyFlat(this.flattenWith("flattenMergeReply", "geodb_merge_reply_flatten", payload));
  }

  /** A `PreparePublish` reply payload (`DR-194`, plus optional `tlv_chain_publish_package` `0x0120` and `tlv_chain_publish_train` `0x0122`, `DR-200` item 4, `DR-203` item 1). */
  flattenPrepared(payload: Uint8Array): PreparedPublish {
    const base = decodePreparedFlat(this.flattenWith("flattenPrepared", "geodb_prepared_flatten", payload));
    let chainPublishPackage: ChainPublishPackage | undefined;
    if (typeof this.x.geodb_prepared_chain_package === "function") {
      const pkgFlat = this.withRoom("flattenPreparedChainPackage", (out, cap) => {
        const copy = this.in(payload);
        try { return this.x.geodb_prepared_chain_package!(copy.ptr, copy.len, out, cap); } finally { copy.free(); }
      }, FLAT_ROOM);
      if (pkgFlat.length > 0) chainPublishPackage = decodePreparedChainPackageFlat(pkgFlat);
    }
    let chainPublishTrain: ChainPublishTrain | undefined;
    if (typeof this.x.geodb_prepared_chain_train === "function") {
      const trainFlat = this.withRoom("flattenPreparedChainTrain", (out, cap) => {
        const copy = this.in(payload);
        try { return this.x.geodb_prepared_chain_train!(copy.ptr, copy.len, out, cap); } finally { copy.free(); }
      }, FLAT_ROOM);
      if (trainFlat.length > 0) chainPublishTrain = decodeChainPublishTrain(trainFlat);
    }
    if (!chainPublishPackage && !chainPublishTrain) return base;
    return {
      ...base,
      ...(chainPublishPackage ? { chainPublishPackage } : {}),
      ...(chainPublishTrain ? { chainPublishTrain } : {}),
    };
  }

  /** A `SubmitPublish` reply payload (`DR-194`). */
  flattenPublished(payload: Uint8Array): PublishedReply {
    return decodePublishedFlat(this.flattenWith("flattenPublished", "geodb_published_flatten", payload));
  }

  private flattenWith(
    operation: string,
    name:
      | "geodb_receipt_flatten"
      | "geodb_lookup_flatten"
      | "geodb_forked_flatten"
      | "geodb_draft_flatten"
      | "geodb_merge_reply_flatten"
      | "geodb_prepared_flatten"
      | "geodb_published_flatten",
    payload: Uint8Array,
  ): Uint8Array {
    const x = this.writes(operation, name);
    const flatten = x[name]!;
    return this.withRoom(operation, (out, cap) => {
      const copy = this.in(payload);
      try { return flatten(copy.ptr, copy.len, out, cap); } finally { copy.free(); }
    }, FLAT_ROOM);
  }

  /** The exports, refused `wrong_state` on a module without the write export `name` (built before plan 10.16). */
  private writes(operation: string, name: keyof GeodbExports): GeodbExports {
    if (typeof this.x[name] !== "function")
      throw new ModuleError("wrong_state", `${operation}: the module exports no ${name} (built before plan 10.16)`);
    return this.x;
  }

  // --- memory traffic -------------------------------------------------------------------------

  private bytes(): Uint8Array {
    return new Uint8Array(this.x.memory.buffer);
  }

  /** Stages a filtered `SourceVector` scope (`geodb_scope_add_filtered`, `DR-204` item 1). */
  buildFilteredScope(composition: "union" | "override" | "intersect", slots: readonly FilteredScopeSlot[]): boolean {
    if (!this.x.geodb_scope_begin || !this.x.geodb_scope_add || !this.x.geodb_scope_add_filtered) return false;
    const comp = composition === "override" ? 1 : composition === "intersect" ? 2 : 0;
    this.checked(this.x.geodb_scope_begin(comp), "buildFilteredScope: begin");
    for (const slot of slots) {
      const types = sortDistinctIds(slot.filter?.typeIds);
      const topics = sortDistinctIds(slot.filter?.topicIds);
      const entities = sortDistinctIds(slot.filter?.entityIds);
      this.withInputs(a => {
        const space = a.in(hexBytes(slot.space, 16));
        const version = slot.versionId ? a.in(hexBytes(slot.versionId, 32)) : { ptr: 0, len: 0 };
        const versionTag = slot.versionId ? 1 : 0;
        if (entities.length === 0 && types.length === 0 && topics.length === 0) {
          const rc = this.x.geodb_scope_add!(space.ptr, versionTag, version.ptr);
          if (rc < 0) this.checked(rc, "buildFilteredScope: add");
          return;
        }
        const pack = (ids: string[]) => {
          if (!ids.length) return { ptr: 0, len: 0 };
          const buf = new Uint8Array(16 * ids.length);
          ids.forEach((id, i) => buf.set(hexBytes(id, 16), 16 * i));
          return a.in(buf);
        };
        const entityBuf = pack(entities);
        const typeBuf = pack(types);
        const topicBuf = pack(topics);
        const rc = this.x.geodb_scope_add_filtered!(
          space.ptr,
          versionTag,
          version.ptr,
          entityBuf.ptr,
          entities.length,
          typeBuf.ptr,
          types.length,
          topicBuf.ptr,
          topics.length,
        );
        if (rc < 0) this.checked(rc, "buildFilteredScope: addFiltered");
      });
    }
    return true;
  }

  /** What this module build offers beyond the query path: the search flattener, the refusal decoder, cancel at the node, GQL, parameters, the writes, the `Content` value adder, branch lifecycle, publishing, compound ScreenBundle, scoped/typed hybrid search, and filtered SourceVector scopes. */
  features(): { readonly search: boolean; readonly errorDecode: boolean; readonly cancel: boolean; readonly scopedSearch: boolean; readonly scopedQuery: boolean; readonly scopedGql: boolean; readonly typedSearch: boolean; readonly weightedSearch: boolean; readonly scopedVectorSearch: boolean; readonly hybridSearch: boolean; readonly screenBundle: boolean; readonly chainPublish: boolean; readonly chainPublishTrain: boolean; readonly filteredScope: boolean; readonly gql: boolean; readonly params: boolean; readonly writes: boolean; readonly contentValues: boolean; readonly scopes: boolean; readonly connections: boolean; readonly branchLifecycle: boolean; readonly publish: boolean; readonly abi: number } {
    return {
      search: typeof this.x.geodb_search_flatten === "function",
      errorDecode: typeof this.x.geodb_error_decode === "function",
      cancel: typeof this.x.geodb_cancel === "function",
      scopedSearch: typeof this.x.geodb_encode_search_lexical_scoped === "function",
      scopedQuery: typeof this.x.geodb_encode_query_scoped === "function" && typeof this.x.geodb_encode_fetch_next_scoped === "function",
      scopedGql: typeof this.x.geodb_encode_query_gql_scoped === "function" && typeof this.x.geodb_encode_fetch_next_gql_scoped === "function",
      typedSearch: typeof this.x.geodb_encode_search_lexical_typed === "function",
      weightedSearch: typeof this.x.geodb_encode_search_lexical === "function",
      scopedVectorSearch: typeof this.x.geodb_encode_search_vector_scoped === "function",
      hybridSearch: typeof this.x.geodb_encode_search_hybrid_scoped === "function",
      screenBundle: typeof this.x.geodb_encode_screen_bundle === "function",
      chainPublish: typeof this.x.geodb_prepared_chain_package === "function",
      chainPublishTrain: typeof this.x.geodb_prepared_chain_train === "function" && typeof this.x.geodb_encode_prepare_publish_with_options === "function",
      filteredScope: typeof this.x.geodb_scope_add_filtered === "function",
      gql: typeof this.x.geodb_encode_query_gql === "function",
      params: typeof this.x.geodb_params_begin === "function",
      writes: typeof this.x.geodb_submit_apply_edit === "function",
      contentValues: typeof this.x.geodb_value_content === "function",
      // The scoped sessions (geo-db plan 10.26 U5): the module's half; the node's is `Session.maxScopes`.
      scopes: typeof this.x.geodb_submit_in === "function" && typeof this.x.geodb_encode_open_scoped === "function",
      // A list connection and position order (geo-db plan 10.26 U2, U3): a module that speaks
      // `wire_payload` 20 or later, which only a node of the same revision answers (DR-153); its
      // scoped sessions' exports (21) are the mark a host can read.
      connections: typeof this.x.geodb_max_scopes === "function",
      branchLifecycle: typeof this.x.geodb_encode_merge_branch === "function" && typeof this.x.geodb_merge_reply_flatten === "function",
      publish: typeof this.x.geodb_encode_prepare_publish === "function" && typeof this.x.geodb_published_flatten === "function",
      abi: this.x.geodb_abi_revision?.() ?? 1,
    };
  }

  /** One search page payload (a `LexicalSearch` reply frame's, header stripped) flattened by the module, decoded. */
  flattenSearch(payload: Uint8Array): SearchFlat {
    if (!this.x.geodb_search_flatten)
      throw new ModuleError("wrong_state", "flattenSearch: the module exports no geodb_search_flatten (built before the search half of plan 10.04 U15)");
    const flat = this.withRoom("flattenSearch", (out, cap) => {
      const copy = this.in(payload);
      try { return this.x.geodb_search_flatten!(copy.ptr, copy.len, out, cap); } finally { copy.free(); }
    }, FLAT_ROOM);
    return decodeSearchFlat(flat);
  }

  /** One refusal's `ErrorFrame` payload (header stripped) decoded by the module: category, code and name, diagnostics. */
  decodeError(payload: Uint8Array): ErrorInfo {
    if (!this.x.geodb_error_decode) throw new ModuleError("wrong_state", "decodeError: the module exports no geodb_error_decode");
    const flat = this.withRoom("decodeError", (out, cap) => {
      const copy = this.in(payload);
      try { return this.x.geodb_error_decode!(copy.ptr, copy.len, out, cap); } finally { copy.free(); }
    });
    return decodeErrorFlat(flat);
  }

  private withInputs<T>(
    run: (alloc: {
      in: (bytes: Uint8Array) => { ptr: number; len: number };
      inOpt: (hex: string | null | undefined) => { ptr: number; len: number };
    }) => T,
  ): T {
    const slots: { ptr: number; len: number }[] = [];
    const allocIn = (bytes: Uint8Array): { ptr: number; len: number } => {
      if (!bytes.length) return { ptr: 0, len: 0 };
      const ptr = this.x.geodb_alloc(bytes.length);
      if (!ptr) throw new ModuleError("exhausted", "alloc");
      this.bytes().set(bytes, ptr);
      const slot = { ptr, len: bytes.length };
      slots.push(slot);
      return slot;
    };
    try {
      return run({
        in: allocIn,
        inOpt: hex => (hex ? allocIn(hexBytes(hex)) : { ptr: 0, len: 0 }),
      });
    } finally {
      for (let i = slots.length - 1; i >= 0; i--) {
        const slot = slots[i]!;
        this.x.geodb_free(slot.ptr, slot.len);
      }
    }
  }

  private in(bytes: Uint8Array): { ptr: number; len: number; free: () => void } {
    if (!bytes.length) return { ptr: 0, len: 0, free: () => {} };
    const ptr = this.x.geodb_alloc(bytes.length);
    if (!ptr) throw new ModuleError("exhausted", "alloc");
    this.bytes().set(bytes, ptr);
    return { ptr, len: bytes.length, free: () => this.x.geodb_free(ptr, bytes.length) };
  }

  private inOpt(hex: string | null | undefined): { ptr: number; len: number; free: () => void } {
    return hex ? this.in(hexBytes(hex)) : { ptr: 0, len: 0, free: () => {} };
  }

  private withRoom(operation: string, run: (out: number, cap: number) => bigint, cap = ENCODE_ROOM): Uint8Array {
    const out = this.x.geodb_alloc(cap);
    if (!out) throw new ModuleError("exhausted", operation);
    try {
      const len = Number(run(out, cap));
      if (len < 0) {
        const status = len === Status.wrong_state ? "wrong_state" : len === Status.exhausted ? "exhausted" : len === Status.protocol ? "protocol" : "wrong_state";
        throw new ModuleError(status, operation);
      }
      return this.bytes().slice(out, out + len);
    } finally {
      this.x.geodb_free(out, cap);
    }
  }
}

// --- The flat record buffer -------------------------------------------------------------------

/**
 * The flat cell kinds (`client/wasm.zig` `FlatKind`): an integer, a decimal and a point each its
 * text behind a `u32` length under kinds of their own (8, 19, 20), so the decoder names the value
 * type as the module did and renders nothing itself.
 */
export const FlatKind = {
  none: 0, entity: 1, statement_id: 2, property: 3, statement: 4, text: 5, bytes: 6, boolean: 7, integer: 8,
  instant: 9, date: 10, content: 11, detached: 12, other: 13, int: 14, float: 15, list: 16, path: 17, duration: 18,
  decimal: 19, point: 20,
} as const;

class FlatReader {
  at = 0;
  readonly view: DataView;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  need(n: number) {
    if (this.at + n > this.bytes.length) throw new ModuleError("protocol", "flat buffer ends early");
  }
  u8() { this.need(1); return this.bytes[this.at++]!; }
  u16() { this.need(2); const v = this.view.getUint16(this.at, true); this.at += 2; return v; }
  u32() { this.need(4); const v = this.view.getUint32(this.at, true); this.at += 4; return v; }
  i64() { this.need(8); const v = this.view.getBigInt64(this.at, true); this.at += 8; return v; }
  u64() { this.need(8); const v = this.view.getBigUint64(this.at, true); this.at += 8; return v; }
  f64() { this.need(8); const v = this.view.getFloat64(this.at, true); this.at += 8; return v; }
  raw(n: number) { this.need(n); const v = this.bytes.subarray(this.at, this.at + n); this.at += n; return v; }
  counted() { return this.raw(this.u32()); }
}

/** A flat record buffer (`geodb_page_flatten`) read into the bridge's JSON page shape. */
export function decodeFlat(flat: Uint8Array): FlatPage {
  const r = new FlatReader(flat);
  const planIndex = r.u16();
  const rowCount = r.u32();
  const columnCount = r.u16();
  const cursor = r.counted();
  const reading = r.counted();
  const rows: JsonCell[][] = [];
  for (let i = 0; i < rowCount; i++) {
    const row: JsonCell[] = [];
    for (let c = 0; c < columnCount; c++) row.push(flatCell(r));
    rows.push(row);
  }
  // The sections after the cells, each a tag byte and its bytes: the connections' cursors, then
  // a traced request's trace, in native Trace field order (wire/query.zig).
  let parentCursors: ParentCursor[] | undefined;
  let trace: QueryTrace | undefined;
  let schemaConflicts: SchemaConflict[] | undefined;
  while (r.at < flat.length) {
    const tag = r.u8();
    if (tag === FLAT_PARENT_CURSORS && parentCursors === undefined) {
      parentCursors = [];
      for (let count = r.u16(); count > 0; count--) {
        const kind = r.u8();
        if (kind > 1) throw new ModuleError("protocol", `a connection's parent of kind ${kind}`);
        const parent = hex(r.raw(16));
        const resumes = r.counted();
        parentCursors.push({ parent, cursor: resumes.length ? hex(resumes) : null });
      }
    } else if (tag === FLAT_TRACE && trace === undefined) {
      trace = {
        admissionUs: r.u32(), planningUs: r.u32(), executionUs: r.u32(), encodingUs: r.u32(),
        seeks: r.u64().toString(), scannedRows: r.u64().toString(), pagerRows: r.u64().toString(),
        rows: r.u32(), cells: r.u32(), replyBytes: r.u32(), plans: r.u16(),
      };
    } else if (tag === FLAT_SCHEMA_CONFLICTS && schemaConflicts === undefined) {
      schemaConflicts = [];
      for (let count = r.u16(); count > 0; count--) {
        const rawKind = r.u8();
        const kind = SCHEMA_CONFLICT_KINDS[rawKind];
        if (!kind) throw new ModuleError("protocol", `schema conflict of unknown kind ${rawKind}`);
        const propertyId = hex(r.raw(16));
        const spaceId = hex(r.raw(16));
        schemaConflicts.push({ kind, propertyId, spaceId });
      }
    } else throw new ModuleError("protocol", `flat buffer has a section of tag ${tag} past its rows`);
  }
  return {
    planIndex, rowCount, columnCount,
    cursor: cursor.length ? hex(cursor) : null,
    reading: reading.length ? hex(reading) : null,
    rows,
    ...(parentCursors ? { parentCursors } : {}),
    ...(trace ? { trace } : {}),
    ...(schemaConflicts ? { schemaConflicts } : {}),
  };
}

function flatRef(r: FlatReader, kind: number): JsonCell {
  if (kind === FlatKind.entity) return { type: "entity", kind: "entity", id: hex(r.raw(16)) };
  if (kind === FlatKind.statement_id) return { type: "entity", kind: "statement", id: hex(r.raw(16)) };
  throw new ModuleError("protocol", `a reference of kind ${kind}`);
}

function flatCell(r: FlatReader): JsonCell {
  const kind = r.u8();
  switch (kind) {
    case FlatKind.none: return { type: "none" };
    case FlatKind.entity: case FlatKind.statement_id: return flatRef(r, kind);
    case FlatKind.property: return { type: "property", id: hex(r.raw(16)) };
    case FlatKind.statement: return { type: "statement", space: hex(r.raw(16)), id: hex(r.raw(16)) };
    case FlatKind.text: return { type: "value", valueType: "text", value: new TextDecoder().decode(r.counted()) };
    case FlatKind.bytes: return { type: "value", valueType: "bytes", hex: hex(r.counted()) };
    case FlatKind.boolean: return { type: "value", valueType: "boolean", value: r.u8() !== 0 };
    case FlatKind.integer: return { type: "value", valueType: "integer", value: new TextDecoder().decode(r.counted()) };
    case FlatKind.decimal: return { type: "value", valueType: "decimal", value: new TextDecoder().decode(r.counted()) };
    case FlatKind.point: return { type: "value", valueType: "point", value: new TextDecoder().decode(r.counted()) };
    case FlatKind.instant: return { type: "value", valueType: "instant", seconds: r.i64().toString(), nanoseconds: r.u32() };
    case FlatKind.date: {
      const precision = r.u8(), year = r.i64(), month = r.u8(), day = r.u8();
      return { type: "value", valueType: "date", year: Number(year), month, day, precision };
    }
    case FlatKind.content: return { type: "value", valueType: "content", hex: hex(r.raw(32)) };
    case FlatKind.detached: {
      const tag = r.u8();
      const digest = hex(r.raw(32)), byteLength = r.u32(), codec = r.u8(), flags = r.u8();
      return { type: "value", valueType: ValueTag[tag] ?? `tag${tag}`, detached: true, blob: digest, byteLength, codec, flags };
    }
    case FlatKind.other: { const tag = r.u8(); return { type: "value", valueType: ValueTag[tag] ?? `tag${tag}` }; }
    case FlatKind.int: return { type: "int", value: r.i64().toString() };
    case FlatKind.float: return { type: "float", value: String(r.f64()) };
    case FlatKind.list: {
      const count = r.u16();
      const items: JsonCell[] = [];
      for (let i = 0; i < count; i++) items.push(flatCell(r));
      return { type: "list", items };
    }
    case FlatKind.path: {
      const count = r.u8();
      const refs: JsonCell[] = [];
      for (let i = 0; i < count; i++) { const ref = flatRef(r, r.u8()); refs.push({ kind: ref.kind as string, id: ref.id as string, type: "ref" }); }
      return { type: "path", refs: refs.map(({ kind: k, id }) => ({ kind: k, id })) };
    }
    case FlatKind.duration: return { type: "duration", months: Number(r.i64()), days: Number(r.i64()), nanoseconds: r.i64().toString() };
    default: throw new ModuleError("protocol", `a cell of kind ${kind}`);
  }
}

// --- The search page's and the refusal's flat forms (`client/flat.zig`) --------------------------

export type Highlight = { readonly row: number; readonly start: number; readonly end: number };

/** A search page flattened: hits of entity, float score, (hybrid: int ordinal,) statement; then highlights. `partial` is the trailing candidate count a later server appends. */
export type SearchFlat = {
  readonly rowCount: number;
  readonly columnCount: number;
  readonly highlightCount: number;
  readonly cursor: string | null;
  readonly reading: string | null;
  readonly hits: JsonCell[][];
  readonly highlights: Highlight[];
  /** Candidates the search left undecided, or null when the client wasm stopped at the highlights. */
  readonly partial: number | null;
};

/** `row_count u32 || column_count u8 || highlight_count u32 || cursor || reading || hits' cells || highlights (row, start, end u32 each) || partial u32?`. */
export function decodeSearchFlat(flat: Uint8Array): SearchFlat {
  const r = new FlatReader(flat);
  const rowCount = r.u32();
  const columnCount = r.u8();
  const highlightCount = r.u32();
  const cursor = r.counted();
  const reading = r.counted();
  const hits: JsonCell[][] = [];
  for (let i = 0; i < rowCount; i++) {
    const row: JsonCell[] = [];
    for (let c = 0; c < columnCount; c++) row.push(flatCell(r));
    hits.push(row);
  }
  const highlights: Highlight[] = [];
  for (let i = 0; i < highlightCount; i++) highlights.push({ row: r.u32(), start: r.u32(), end: r.u32() });
  const rest = flat.length - r.at;
  let partial: number | null = null;
  if (rest === 4) partial = r.u32();
  else if (rest !== 0) throw new ModuleError("protocol", "flat search buffer has bytes past its highlights");
  return { rowCount, columnCount, highlightCount, cursor: cursor.length ? hex(cursor) : null, reading: reading.length ? hex(reading) : null, hits, highlights, partial };
}

/** The outcome categories (`format/wire/error_frame.zig` `OutcomeCategory`). */
export const OutcomeCategory: Record<number, string> = {
  1: "DefiniteRefusal", 2: "NotFoundOrRestricted", 3: "PublishConflict", 4: "OutsideCoverage",
  5: "ResourceExhausted", 6: "OutcomeUnknown", 7: "Corruption",
};

export type Diagnostics =
  | { readonly kind: "none" }
  | { readonly kind: "span"; readonly start: number; readonly end: number }
  | { readonly kind: "node"; readonly node: number }
  /** `fits`: the page size that fits, a third field a later server build appends (feature-detected by the frame's length). */
  | { readonly kind: "exhausted"; readonly requested: string; readonly limit: string; readonly fits: string | null }
  | { readonly kind: "property"; readonly property: string }
  | { readonly kind: "grammar"; readonly id: number; readonly offered: number; readonly served: number };

/** A refusal decoded: its category (number and name), its code and the code's name, its diagnostics. */
export type ErrorInfo = {
  readonly category: number;
  readonly categoryName: string | null;
  readonly code: number;
  /** The code's name per the module's build; empty for a code it does not name. */
  readonly name: string;
  readonly diagnostics: Diagnostics;
};

/** `category u8 || code u16 || name counted || diagnostics kind u8 || fields by kind`. */
export function decodeErrorFlat(flat: Uint8Array): ErrorInfo {
  const r = new FlatReader(flat);
  const category = r.u8();
  const code = r.u16();
  const name = new TextDecoder().decode(r.counted());
  const kind = r.u8();
  let diagnostics: Diagnostics;
  switch (kind) {
    case 0: diagnostics = { kind: "none" }; break;
    case 1: diagnostics = { kind: "span", start: r.u32(), end: r.u32() }; break;
    case 2: diagnostics = { kind: "node", node: r.u16() }; break;
    case 3: {
      // `fits` follows `limit` on a build that writes it (geo-db `client/flat.zig` `flattenError`).
      const requested = r.u64().toString(), limit = r.u64().toString();
      diagnostics = { kind: "exhausted", requested, limit, fits: flat.length - r.at === 8 ? r.u64().toString() : null };
      break;
    }
    case 4: diagnostics = { kind: "property", property: hex(r.raw(16)) }; break;
    case 5: diagnostics = { kind: "grammar", id: r.u16(), offered: r.u16(), served: r.u16() }; break;
    default: throw new ModuleError("protocol", `a refusal's diagnostics of kind ${kind}`);
  }
  if (r.at !== flat.length) throw new ModuleError("protocol", "flat error buffer has bytes past its diagnostics");
  return { category, categoryName: OutcomeCategory[category] ?? null, code, name, diagnostics };
}

/** `category u8 || code u16 || kind u8 || requested u64 || limit u64 [|| fits u64]`: an exhaustion's frame. */
const EXHAUSTED_BYTES = 4 + 16;
const EXHAUSTED_WITH_FITS_BYTES = 4 + 24;

/**
 * An exhaustion's figures straight off the error frame's bytes (`format/wire/error_frame.zig`:
 * the head, then `requested` and `limit` as `u64`, and `fits` when the server build appends it,
 * told by the frame's length): what `decodeError` cannot yet name on a module built before
 * `fits`, and the one place the host reads a payload itself. Null for any other frame.
 */
export function exhaustedOf(payload: Uint8Array): Extract<Diagnostics, { kind: "exhausted" }> | null {
  if (payload.length !== EXHAUSTED_BYTES && payload.length !== EXHAUSTED_WITH_FITS_BYTES) return null;
  if (payload[3] !== 3) return null;
  const r = new FlatReader(payload);
  r.at = 4;
  const requested = r.u64().toString(), limit = r.u64().toString();
  const fits = payload.length === EXHAUSTED_WITH_FITS_BYTES ? r.u64().toString() : null;
  return { kind: "exhausted", requested, limit, fits };
}

/** A search page in the bridge's response shape (hits as rows), its highlights beside, for `@geo/geoql-state`'s `readSearch`. */
export function searchResponse(flat: SearchFlat): PagesResponse & { highlights: Highlight[] } {
  return {
    reading: flat.reading,
    pages: [{ plan: 0, columns: flat.rowCount ? flat.columnCount : 0, rows: flat.hits, cursor: flat.cursor }],
    complete: flat.cursor === null,
    highlights: flat.highlights,
  };
}

export type PagesResponse = {
  trace?: QueryTrace;
  /** The reading a query's page carries; a listing's page carries none (docs/api/10 §4). */
  reading: string | null;
  pages: {
    plan: number;
    columns: number;
    rows: JsonCell[][];
    cursor: string | null;
    parentCursors?: readonly ParentCursor[];
    schemaConflicts?: readonly SchemaConflict[];
  }[];
  complete: boolean;
};

/** The pages of one request's frames (every `page` frame, by plan index) in the bridge's response shape. */
export function pagesResponse(pages: readonly FlatPage[]): PagesResponse {
  const ordered = [...pages].sort((a, b) => a.planIndex - b.planIndex);
  const reading = ordered.find(page => page.reading !== null)?.reading ?? null;
  const trace = pages.find(page => page.trace)?.trace;
  return {
    reading,
    pages: ordered.map(page => ({
      plan: page.planIndex, columns: page.columnCount, rows: page.rows, cursor: page.cursor,
      ...(page.parentCursors ? { parentCursors: page.parentCursors } : {}),
      ...(page.schemaConflicts ? { schemaConflicts: page.schemaConflicts } : {}),
    })),
    complete: ordered.every(page => page.cursor === null),
    ...(trace ? { trace } : {}),
  };
}

// --- The write replies' and the draft push's flat forms (`client/flat.zig`, plan 10.16) -----------

/** A finding's rule (`mutate.FindingKind`, by its byte). */
export const FindingKind = ["applies_to", "value_type", "target_type", "max_count", "min_count", "required_property", "schema_conflict", "unverifiable_constraint"] as const;
/** A schema conflict's kind (`mutate.ConflictKind`). */
export const ConflictKind = ["conflicting_value_type", "min_above_max", "negative_count", "unknown_value_type"] as const;
/** Why a constraint is unverifiable (`mutate.Reason`). */
export const UnverifiableReason = ["unindexed", "index_pending", "unscoped_reference", "first_scope_declaration", "min_count_unbound", "references_undeclared"] as const;

/** One finding of a conformance report; a name the build does not know stays its byte. */
export type Finding = {
  readonly kind: string;
  readonly detail: { readonly kind: "none" } | { readonly kind: "conflict"; readonly conflict: string } | { readonly kind: "reason"; readonly reason: string };
  readonly entity: { readonly kind: "entity" | "statement"; readonly id: string } | null;
  readonly property: string | null;
  readonly statement: { readonly space: string; readonly id: string } | null;
};

/** A receipt's conformance: none, the report, an exhaustion's figures, or a read's refusal by its wire code. */
export type Conformance =
  | { readonly kind: "none" }
  | {
    readonly kind: "report";
    readonly introduced: readonly Finding[];
    readonly resolved: readonly Finding[];
    /** The counts by finding kind (decimal text, `u64`), introduced and resolved. */
    readonly counts: { readonly introduced: Readonly<Record<string, string>>; readonly resolved: Readonly<Record<string, string>> };
    /** The findings past the report's room. */
    readonly beyond: string;
  }
  | { readonly kind: "exhausted"; readonly requested: string; readonly limit: string }
  | { readonly kind: "refused"; readonly code: number };

/** A committed transaction's receipt: its version, the store's sequence, durability, the reading to pin the next read to, its conformance. */
export type Receipt = {
  readonly versionId: string;
  readonly versionSeq: number;
  readonly storeSeq: string;
  readonly durable: boolean;
  /** The `db_ref` of the version written (hex), what a read of one's own write passes as `reading`; null where the node states none. */
  readonly reading: string | null;
  readonly conformance: Conformance;
};

export type Forked = { readonly branch: string; readonly receipt: Receipt };

/** One row of a draft push's frame: its weight (`+1` in, `-1` out) and its cells. */
export type DraftRow = { readonly weight: string; readonly cells: JsonCell[] };

/** A `DraftDeltaPush` flattened: a delta of an `Edit`, a save point's boundary, the re-baseline's notice, or a base conflict's rows. */
export type DraftPush = {
  readonly form: "delta" | "sealed" | "resync" | "conflict";
  /** The delta's `Edit` id; null for the other forms. */
  readonly editId: string | null;
  /** The open version's `VersionSeq` (a delta), the version sealed (a boundary), the base's version (a conflict); 0 for a notice. */
  readonly versionSeq: number;
  readonly batchSeq: number;
  readonly last: boolean;
  readonly columnCount: number;
  readonly rows: DraftRow[];
};

const DRAFT_FORMS = ["delta", "sealed", "resync", "conflict"] as const;

function named(names: readonly string[], byte: number): string {
  return names[byte] ?? `${byte}`;
}

function flatFinding(r: FlatReader): Finding {
  const kind = named(FindingKind, r.u8());
  const detailKind = r.u8(), detailValue = r.u8();
  const detail: Finding["detail"] = detailKind === 1 ? { kind: "conflict", conflict: named(ConflictKind, detailValue) }
    : detailKind === 2 ? { kind: "reason", reason: named(UnverifiableReason, detailValue) } : { kind: "none" };
  const entityKind = r.u8(), entityId = hex(r.raw(16));
  const hasProperty = r.u8(), property = hex(r.raw(16));
  const hasStatement = r.u8(), space = hex(r.raw(16)), statementId = hex(r.raw(16));
  return {
    kind, detail,
    entity: entityKind === 0 ? null : { kind: entityKind === 1 ? "entity" : "statement", id: entityId },
    property: hasProperty ? property : null,
    statement: hasStatement ? { space, id: statementId } : null,
  };
}

function flatReceipt(r: FlatReader): Receipt {
  const versionId = hex(r.raw(32));
  const versionSeq = r.u32();
  const storeSeq = r.u64().toString();
  const durable = r.u8() !== 0;
  const reading = r.counted();
  const tag = r.u8();
  let conformance: Conformance;
  switch (tag) {
    case 0: conformance = { kind: "none" }; break;
    case 1: {
      const introducedCount = r.u32(), resolvedCount = r.u32();
      const introducedCounts: Record<string, string> = {}, resolvedCounts: Record<string, string> = {};
      for (const name of FindingKind) introducedCounts[name] = r.u64().toString();
      for (const name of FindingKind) resolvedCounts[name] = r.u64().toString();
      const beyond = r.u64().toString();
      const introduced: Finding[] = [], resolved: Finding[] = [];
      for (let i = 0; i < introducedCount; i++) introduced.push(flatFinding(r));
      for (let i = 0; i < resolvedCount; i++) resolved.push(flatFinding(r));
      conformance = { kind: "report", introduced, resolved, counts: { introduced: introducedCounts, resolved: resolvedCounts }, beyond };
      break;
    }
    case 2: conformance = { kind: "exhausted", requested: r.u64().toString(), limit: r.u64().toString() }; break;
    case 3: conformance = { kind: "refused", code: r.u16() }; break;
    default: throw new ModuleError("protocol", `a receipt's conformance of kind ${tag}`);
  }
  return { versionId, versionSeq, storeSeq, durable, reading: reading.length ? hex(reading) : null, conformance };
}

function ended<T>(r: FlatReader, flat: Uint8Array, value: T, what: string): T {
  if (r.at !== flat.length) throw new ModuleError("protocol", `flat ${what} buffer has bytes past its end`);
  return value;
}

/** `geodb_receipt_flatten`'s buffer: `version_id[32] || version_seq u32 || store_seq u64 || durable u8 || reading counted || conformance u8 || its fields`. */
export function decodeReceiptFlat(flat: Uint8Array): Receipt {
  const r = new FlatReader(flat);
  return ended(r, flat, flatReceipt(r), "receipt");
}

/** `geodb_lookup_flatten`'s buffer: `found u8`, then the receipt. */
export function decodeLookupFlat(flat: Uint8Array): Receipt | null {
  const r = new FlatReader(flat);
  return ended(r, flat, r.u8() ? flatReceipt(r) : null, "lookup");
}

/** `geodb_forked_flatten`'s buffer: `branch[16]`, then the receipt. */
export function decodeForkedFlat(flat: Uint8Array): Forked {
  const r = new FlatReader(flat);
  const branch = hex(r.raw(16));
  return ended(r, flat, { branch, receipt: flatReceipt(r) }, "fork");
}

/** `geodb_draft_flatten`'s buffer: `form u8 || edit_id[16] || version_seq u32 || batch_seq u32 || last u8 || column_count u16 || row_count u32`, then each row's `weight i64` and cells. */
export function decodeDraftFlat(flat: Uint8Array): DraftPush {
  const r = new FlatReader(flat);
  const formByte = r.u8();
  const form = DRAFT_FORMS[formByte];
  if (!form) throw new ModuleError("protocol", `a draft push of form ${formByte}`);
  const editId = r.raw(16);
  const versionSeq = r.u32(), batchSeq = r.u32(), last = r.u8() !== 0, columnCount = r.u16(), rowCount = r.u32();
  const rows: DraftRow[] = [];
  for (let i = 0; i < rowCount; i++) {
    const weight = r.i64().toString();
    const cells: JsonCell[] = [];
    for (let c = 0; c < columnCount; c++) cells.push(flatCell(r));
    rows.push({ weight, cells });
  }
  return ended(r, flat, { form, editId: form === "delta" ? hex(editId) : null, versionSeq, batchSeq, last, columnCount, rows }, "draft");
}

// --- Branch lifecycle & publishing flat decoders (`DR-194`) -------------------------------------

export const MergeConflictKind = ["value_collision", "delete_modify_hazard", "position_collision"] as const;
export type MergeConflictKindName = (typeof MergeConflictKind)[number];

export type MergeConflictCell = {
  readonly entityKind: "entity" | "statement";
  readonly entity: string;
  readonly property: string;
  readonly kind: MergeConflictKindName;
};

export type MergeReply =
  | { readonly status: "up_to_date" }
  | { readonly status: "committed"; readonly receipt: Receipt }
  | { readonly status: "conflicts"; readonly conflicts: readonly MergeConflictCell[] };

export type ChainPublishPackage = {
  readonly spaceId: string;
  readonly profileId: string;
  readonly predecessorCheckpoint: string;
  readonly proposedCheckpoint: string;
  readonly editBlake3Hash: string;
  readonly editBytes: Uint8Array;
};

/** One linked chunk inside `tlv_chain_publish_train` (`0x0122`, `DR-203` item 1). */
export type ChainPublishTrainPart = {
  readonly partIndex: number;
  readonly totalParts: number;
  readonly partEditId: string;
  readonly predecessorCheckpoint: string;
  readonly proposedCheckpoint: string;
  readonly editBlake3Hash: string;
  readonly editBytes: Uint8Array;
};

/** Multi-part Ordered Public-Space chain publish train (`tlv_chain_publish_train = 0x0122`, `DR-203` item 1). */
export type ChainPublishTrain = {
  readonly spaceId: string;
  readonly profileId: string;
  readonly parts: readonly ChainPublishTrainPart[];
};

export type PreparedPublish = {
  readonly target: string;
  readonly editId: string;
  readonly form: "one_edit" | "collapse";
  readonly editHash: string;
  readonly chainPublishPackage?: ChainPublishPackage;
  readonly chainPublishTrain?: ChainPublishTrain;
};

export type PublishedConflictCell = {
  readonly entityKind: "entity" | "statement";
  readonly entity: string;
  readonly property: string;
};

export type PublishedReply =
  | { readonly status: "landed"; readonly signedHead: Uint8Array; readonly receipt: Receipt }
  | {
    readonly status: "conflict";
    readonly cells: readonly PublishedConflictCell[];
    readonly dangling: readonly { readonly space: string; readonly statementId: string }[];
  };

/** `geodb_merge_reply_flatten`: `tag u8` (`0` = up_to_date, `1` = receipt, `2` = count u32 + cells). */
export function decodeMergeReplyFlat(flat: Uint8Array): MergeReply {
  const r = new FlatReader(flat);
  const tag = r.u8();
  if (tag === 0) return ended(r, flat, { status: "up_to_date" }, "mergeReply");
  if (tag === 1) return ended(r, flat, { status: "committed", receipt: flatReceipt(r) }, "mergeReply");
  if (tag === 2) {
    const count = r.u32();
    const conflicts: MergeConflictCell[] = [];
    for (let i = 0; i < count; i++) {
      const refKind = r.u8();
      if (refKind > 1) throw new ModuleError("protocol", `merge conflict entity kind ${refKind}`);
      const entity = hex(r.raw(16));
      const property = hex(r.raw(16));
      const kindByte = r.u8();
      const kind = MergeConflictKind[kindByte];
      if (!kind) throw new ModuleError("protocol", `merge conflict kind ${kindByte}`);
      conflicts.push({ entityKind: refKind === 0 ? "entity" : "statement", entity, property, kind });
    }
    return ended(r, flat, { status: "conflicts", conflicts }, "mergeReply");
  }
  throw new ModuleError("protocol", `mergeReply tag ${tag}`);
}

/** `geodb_prepared_flatten`: `target[16] || edit_id[16] || form u8 || edit_hash[32]`. */
export function decodePreparedFlat(flat: Uint8Array): PreparedPublish {
  const r = new FlatReader(flat);
  const target = hex(r.raw(16));
  const editId = hex(r.raw(16));
  const formByte = r.u8();
  if (formByte > 1) throw new ModuleError("protocol", `prepared form ${formByte}`);
  const editHash = hex(r.raw(32));
  return ended(r, flat, { target, editId, form: formByte === 0 ? "one_edit" : "collapse", editHash }, "prepared");
}

/** `geodb_prepared_chain_package`: `space_id[16] || profile_id[32] || predecessor_checkpoint[32] || proposed_checkpoint[32] || edit_blake3_hash[32] || edit_bytes counted`. */
export function decodePreparedChainPackageFlat(flat: Uint8Array): ChainPublishPackage {
  const r = new FlatReader(flat);
  const spaceId = hex(r.raw(16));
  const profileId = hex(r.raw(32));
  const predecessorCheckpoint = hex(r.raw(32));
  const proposedCheckpoint = hex(r.raw(32));
  const editBlake3Hash = hex(r.raw(32));
  const editBytes = r.counted().slice();
  return ended(r, flat, { spaceId, profileId, predecessorCheckpoint, proposedCheckpoint, editBlake3Hash, editBytes }, "chainPublishPackage");
}

/** `geodb_prepared_chain_train` (`0x0122`): `space_id[16] || profile_id[32] || part_count u16 || [part_index u16 || total_parts u16 || part_edit_id[16] || predecessor_checkpoint[32] || proposed_checkpoint[32] || edit_blake3_hash[32] || edit_bytes counted]*`. */
export function decodeChainPublishTrain(flat: Uint8Array): ChainPublishTrain {
  const r = new FlatReader(flat);
  const spaceId = hex(r.raw(16));
  const profileId = hex(r.raw(32));
  const partCount = r.u16();
  if (partCount === 0 || partCount > 64) {
    throw new ModuleError("protocol", `chainPublishTrain part count ${partCount}`);
  }
  const parts: ChainPublishTrainPart[] = [];
  for (let i = 0; i < partCount; i++) {
    const partIndex = r.u16();
    const totalParts = r.u16();
    if (partIndex !== i || totalParts !== partCount) {
      throw new ModuleError("protocol", `chainPublishTrain part ${i} header (${partIndex}/${totalParts})`);
    }
    const partEditId = hex(r.raw(16));
    const predecessorCheckpoint = hex(r.raw(32));
    const proposedCheckpoint = hex(r.raw(32));
    const editBlake3Hash = hex(r.raw(32));
    if (i > 0 && predecessorCheckpoint !== parts[i - 1]!.proposedCheckpoint) {
      throw new ModuleError("protocol", `chainPublishTrain part ${i} predecessor checkpoint mismatch`);
    }
    const editBytes = r.counted().slice();
    parts.push({ partIndex, totalParts, partEditId, predecessorCheckpoint, proposedCheckpoint, editBlake3Hash, editBytes });
  }
  return ended(r, flat, { spaceId, profileId, parts }, "chainPublishTrain");
}

/** Alias matching `decodePreparedChainPackageFlat`. */
export const decodePreparedChainTrainFlat = decodeChainPublishTrain;

/** `geodb_published_flatten`: `0 || signed_head counted || receipt` OR `1 || cell_count u32 || cells || dangling_count u32 || dangling[16]*`. */
export function decodePublishedFlat(flat: Uint8Array): PublishedReply {
  const r = new FlatReader(flat);
  const tag = r.u8();
  if (tag === 0) {
    const signedHead = r.counted().slice();
    const receipt = flatReceipt(r);
    return ended(r, flat, { status: "landed", signedHead, receipt }, "published");
  }
  if (tag === 1) {
    const cellCount = r.u32();
    const cells: PublishedConflictCell[] = [];
    for (let i = 0; i < cellCount; i++) {
      const refKind = r.u8();
      if (refKind > 1) throw new ModuleError("protocol", `publish conflict entity kind ${refKind}`);
      cells.push({
        entityKind: refKind === 0 ? "entity" : "statement",
        entity: hex(r.raw(16)),
        property: hex(r.raw(16)),
      });
    }
    const danglingCount = r.u32();
    const dangling: { readonly space: string; readonly statementId: string }[] = [];
    for (let i = 0; i < danglingCount; i++) {
      dangling.push({ space: hex(r.raw(16)), statementId: hex(r.raw(16)) });
    }
    return ended(r, flat, { status: "conflict", cells, dangling }, "published");
  }
  throw new ModuleError("protocol", `published tag ${tag}`);
}

export function hex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export { hexBytes };

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export { Opcode };
