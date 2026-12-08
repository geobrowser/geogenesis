/**
 * Declarative entity-graph patch compiler (`DR-208`, plan 10.36 U2).
 *
 * Compiles an ergonomic, entity-grouped graph patch (`when` preconditions, `entities` with
 * `$handle` local references and `EntityRef` targets including `{ statement }`, `types` shorthand,
 * inline nested `statements`, and an optional low-level `intents` escape hatch) deterministically
 * into one flat `@geo/geodb-host` `EditRequest` — one RTT, one Writer round, one Sealed Record
 * sync pair.
 */
import type {
  CellExpectation,
  EditCellCheck,
  EditIntent,
  EditRequest,
  EditStatementCheck,
  EditValue,
  EntityRef,
} from "./edit";

/** Canonical GRC-20 Root Space `sys.Type` PropertyId used by `EntityPatch.types`. */
export const SYS_TYPE_ID = "8f151ba4de204e3c9cb499ddf96f48f1";

const HEX_32 = /^[0-9a-f]{32}$/;
const HEX_64 = /^[0-9a-f]{64}$/;
const HEX_BYTES = /^(?:[0-9a-f]{2})*$/i;
const DATE_TEXT = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/;
const INT_TEXT = /^-?\d+$/;
const POSITION_ASCII = /^[\x20-\x7e]{1,64}$/;
const HANDLE_RE = /^\$[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const MAX_STATEMENT_DEPTH = 8;

/** JSON-friendly or native tagged `EditValue` input accepted by `compileGraphEdit`. */
export type GraphTaggedValue =
  | EditValue
  | { readonly kind: "bytes"; readonly bytes?: Uint8Array; readonly hex?: string; readonly base64?: string }
  | { readonly kind: "integer"; readonly value: bigint | number | string }
  | { readonly kind: "instant"; readonly seconds: bigint | number | string; readonly nanoseconds: number }
  | {
      readonly kind: "embedding";
      readonly spaceId: string;
      readonly encoding: number;
      readonly metric: number;
      readonly dims: number;
      readonly components?: Uint8Array;
      readonly hex?: string;
      readonly base64?: string;
    };

/** Ergonomic scalar, shorthand, or tagged value accepted in declarative graph patches. */
export type GraphScalarValue =
  | string
  | number
  | bigint
  | boolean
  | Uint8Array
  | { readonly ref: string }
  | { readonly date: string }
  | { readonly decimal: string }
  | { readonly instant: { readonly seconds: bigint | number | string; readonly nanoseconds?: number } }
  | { readonly bytes: Uint8Array | { readonly hex?: string; readonly base64?: string } }
  | { readonly content: string }
  | GraphTaggedValue;

/** Inline statements on a statement, keyed by property ID or symbol (e.g. `sys.LanguageTag`, `sys.ValidFrom`). */
export type StatementMap = Readonly<Record<string, PropertyValueInput | readonly PropertyValueInput[]>>;

/** A statement value carrying optional explicit `statement` ID (or `$handle`), fractional `position`, and inline `statements`. */
export type AnnotatedValue = {
  readonly value: GraphScalarValue;
  readonly statement?: string;
  readonly position?: string | null;
  readonly statements?: StatementMap;
};

/** Either a bare scalar/shorthand/tagged value or an annotated value with inline nested statements. */
export type PropertyValueInput = GraphScalarValue | AnnotatedValue;

/** Declarative entity-level graph patch (a statement is an entity via `{ statement }`). */
export type EntityPatch = {
  /** Existing 32-hex entity ID, symbol, `$handle`, `{ statement: "<32-hex|$stmt>" }`, or omitted to mint a new entity UUID. */
  readonly entity?: EntityRef;
  /** Explicitly emit `createEntity`. Defaults to `true` when `entity` is omitted or a `$handle`, `false` for existing IDs or `{ statement }`. */
  readonly create?: boolean;
  /** Convenience shorthand emitting `add` statements on `sys.Type` (`typesPropertyId`). */
  readonly types?: readonly string[];
  /** Replace all active values on each property (`null` or `[]` unsets; 1 value emits `set`; >1 emits `unset` + `add`s). */
  readonly set?: Readonly<Record<string, PropertyValueInput | readonly PropertyValueInput[] | null>>;
  /** Append one or more statements to each property (`add`). */
  readonly add?: Readonly<Record<string, PropertyValueInput | readonly PropertyValueInput[]>>;
  /** Idempotently assert one or more statements (`put`). */
  readonly put?: Readonly<Record<string, PropertyValueInput | readonly PropertyValueInput[]>>;
  /** Clear all active statements on each listed property (`unset`). */
  readonly unset?: readonly string[];
  /** Delete this entity (`deleteEntity`). Cannot be combined with write fields. */
  readonly delete?: boolean;
};

/** Declarative cell precondition compiled to `EditCellCheck`. */
export type CellWhen =
  | { readonly entity: EntityRef; readonly property: string; readonly unassigned: true }
  | { readonly entity: EntityRef; readonly property: string; readonly equals: GraphScalarValue }
  | { readonly entity: EntityRef; readonly property: string; readonly statement: string };

/** Low-level intent escape hatch (same verbs as `EditIntent`, with optional statement IDs, `$handles`, and ergonomic values). */
export type GraphIntentPatch =
  | { readonly op: "createEntity"; readonly entity: string }
  | {
      readonly op: "add" | "set" | "put";
      readonly statement?: string;
      readonly entity: EntityRef;
      readonly property: string;
      readonly value: GraphScalarValue;
      readonly position?: string | null;
      readonly statements?: StatementMap;
    }
  | { readonly op: "unset"; readonly entity: EntityRef; readonly property: string }
  | { readonly op: "setActive"; readonly statement: string; readonly active: boolean }
  | {
      readonly op: "setPosition";
      readonly entity: EntityRef;
      readonly property: string;
      readonly statement: string;
      readonly position: string | null;
      readonly replacement?: string;
    }
  | { readonly op: "deleteEntity"; readonly entity: EntityRef };

/** Low-level cell check accepting JSON-friendly values and symbols. */
export type GraphCellCheckPatch = {
  readonly entity: EntityRef;
  readonly property: string;
  readonly expect:
    | { readonly kind: "unassigned" }
    | { readonly kind: "value"; readonly value: GraphScalarValue }
    | { readonly kind: "statement"; readonly statement: string };
};

/** Declarative entity-graph transaction compiled into one atomic `EditRequest`. */
export type GraphEditPatch = {
  /** Target Space or Branch (32 hex digits). */
  readonly space: string;
  /** Idempotency key (`EditId`, UUIDv4). Minted automatically if omitted. */
  readonly key?: string;
  /** Expected predecessor `VersionId` (64 hex digits), or `null` / omitted. */
  readonly expectedHead?: string | null;
  /** Optional 32-byte label (64 hex digits). */
  readonly label?: string | null;
  /** Optional conformance report room. */
  readonly report?: { readonly findings: number } | null;
  /** Re-runs on a moved head; default 3. */
  readonly maxRetries?: number;
  /** Author Person entity IDs. */
  readonly authors?: readonly string[];
  /** Declarative cell preconditions (`EditCellCheck`s). */
  readonly when?: readonly CellWhen[];
  /** Declarative entity patches (entities and `{ statement }` refs: create, types, set, add, put, unset, delete, inline statements). */
  readonly entities?: readonly EntityPatch[];
  /** Optional low-level `EditIntent` escape hatch appended after declarative patches. */
  readonly intents?: readonly GraphIntentPatch[];
  /** Optional low-level `EditCellCheck`s appended after `when`. */
  readonly cellChecks?: readonly GraphCellCheckPatch[];
  /** Optional statement liveness preconditions. */
  readonly statementChecks?: readonly EditStatementCheck[];
};

export type CompileGraphEditOptions = {
  /** Deterministic or random 32-hex lowercase UUID generator. Defaults to `crypto.randomUUID()`. */
  readonly mintId?: () => string;
  /** Optional identifier resolver (e.g. `sys.*` / `geo.*` symbolic names -> 32-hex UUIDs). */
  readonly resolveId?: (raw: string) => string;
  /** Property ID used by `EntityPatch.types`. Defaults to GRC-20 `sys.Type`. */
  readonly typesPropertyId?: string;
};

export type CompiledGraphEdit = {
  /** Flat atomic `@geo/geodb-host` `EditRequest` ready for `session.applyEdit` or `Codec.encodeApplyEdit`. */
  readonly request: EditRequest;
  /** Resolved 32-hex UUIDs for every `$handle` declared in `entities` or inline `statement`s. */
  readonly handles: Readonly<Record<string, string>>;
};

function defaultMintId(): string {
  return globalThis.crypto.randomUUID().replaceAll("-", "");
}

function defaultResolveId(raw: string): string {
  const normalized = raw.trim().replaceAll("-", "").toLowerCase();
  if (!HEX_32.test(normalized)) {
    throw new Error(`Invalid entity/property ID "${raw}": expected 32 hex digits (or pass resolveId for symbols).`);
  }
  return normalized;
}

/** Expand decimal notation into canonical GeoDB decimal text without binary float drift. */
function normalizeDecimalText(value: string, label: string): string {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(value.trim());
  if (!match || !(match[2] || match[3])) {
    throw new Error(`${label}: decimal text must be a canonical number string (e.g. "42.5").`);
  }
  const digits = match[2]! + (match[3] ?? "");
  const point = match[2]!.length + Number(match[4] ?? 0);
  if (Math.abs(point) > 500) throw new Error(`${label}: decimal exponent out of range.`);
  const expanded =
    point <= 0
      ? `0.${"0".repeat(-point)}${digits}`
      : point >= digits.length
        ? digits + "0".repeat(point - digits.length)
        : `${digits.slice(0, point)}.${digits.slice(point)}`;
  const [whole = "0", fraction = ""] = expanded.split(".");
  const trimmedFraction = fraction.replace(/0+$/, "");
  const canonical = (whole.replace(/^0+(?=\d)/, "") || "0") + (trimmedFraction ? `.${trimmedFraction}` : "");
  return match[1] === "-" && canonical !== "0" ? `-${canonical}` : canonical;
}

function normalizeInt64(raw: bigint | number | string, label: string): bigint {
  let n: bigint;
  if (typeof raw === "bigint") {
    n = raw;
  } else if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw)) throw new Error(`${label}: expected a safe 64-bit integer.`);
    n = BigInt(raw);
  } else if (typeof raw === "string") {
    const text = raw.trim();
    if (!INT_TEXT.test(text)) throw new Error(`${label}: expected a 64-bit integer.`);
    n = BigInt(text);
  } else {
    throw new Error(`${label}: expected a 64-bit integer.`);
  }
  if (n < -(1n << 63n) || n >= 1n << 63n) throw new Error(`${label}: integer outside signed 64-bit range.`);
  return n;
}

function decodeHexBytes(hex: string, label: string): Uint8Array {
  if (!HEX_BYTES.test(hex)) throw new Error(`${label}: hex bytes must have an even number of hex digits.`);
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function decodeBase64Bytes(base64: string, label: string): Uint8Array {
  try {
    const binary = globalThis.atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    throw new Error(`${label}: invalid base64 bytes.`);
  }
}

function normalizeBytesInput(
  input: Uint8Array | { readonly bytes?: Uint8Array; readonly hex?: string; readonly base64?: string },
  label: string,
): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (!input || typeof input !== "object") throw new Error(`${label}: expected Uint8Array or { hex | base64 }.`);
  if (input.bytes instanceof Uint8Array) return input.bytes;
  if (typeof input.hex === "string") return decodeHexBytes(input.hex, label);
  if (typeof input.base64 === "string") return decodeBase64Bytes(input.base64, label);
  throw new Error(`${label}: provide bytes, hex, or base64.`);
}

function normalizePosition(position: string | null | undefined, label: string): string | null | undefined {
  if (position === undefined || position === null) return position;
  if (typeof position !== "string" || !POSITION_ASCII.test(position)) {
    throw new Error(`${label}: position must be 1..64 printable ASCII bytes.`);
  }
  return position;
}

function assertNoLegacySubject(obj: Record<string, unknown>, label: string): void {
  if ("subject" in obj) {
    throw new Error(`${label}: "subject" was renamed to "entity" (DR-208). Replace "subject" with "entity".`);
  }
}

function assertNoLegacyClaims(obj: Record<string, unknown>, label: string): void {
  if ("claims" in obj) {
    throw new Error(`${label}: "claims" was renamed to "statements" (DR-208). Replace "claims" with "statements".`);
  }
}

function isValueArray(input: unknown): input is readonly PropertyValueInput[] {
  return Array.isArray(input);
}

function isAnnotatedValue(input: unknown): input is AnnotatedValue {
  return (
    Boolean(input) &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    !(input instanceof Uint8Array) &&
    "value" in (input as Record<string, unknown>) &&
    !("kind" in (input as Record<string, unknown>))
  );
}

/**
 * Compiles a declarative `GraphEditPatch` deterministically into one atomic `@geo/geodb-host`
 * `EditRequest` plus a map of all minted `$handle` UUIDs.
 */
export function compileGraphEdit(patch: GraphEditPatch, options: CompileGraphEditOptions = {}): CompiledGraphEdit {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new Error("Graph edit patch must be an object.");
  }
  if ("claims" in (patch as Record<string, unknown>)) {
    throw new Error(
      '"claims" was removed (DR-208): attach inline statements with "statements: { ... }" or target a statement directly in "entities" via { entity: { statement: "<id|$stmt>" }, add/set/put: { ... } }.',
    );
  }
  const mintRaw = options.mintId ?? defaultMintId;
  const resolveRaw = options.resolveId ?? defaultResolveId;
  const mint = (): string => {
    const minted = mintRaw().trim().replaceAll("-", "").toLowerCase();
    if (!HEX_32.test(minted)) throw new Error(`mintId returned invalid 32-hex UUID "${minted}".`);
    return minted;
  };
  const resolveIdOnly = (raw: string, label: string): string => {
    if (typeof raw !== "string" || !raw.trim()) throw new Error(`${label}: expected a non-empty identifier.`);
    try {
      const resolved = resolveRaw(raw.trim()).replaceAll("-", "").toLowerCase();
      if (!HEX_32.test(resolved)) throw new Error(`${label}: resolved ID "${resolved}" is not 32 hex digits.`);
      return resolved;
    } catch (cause) {
      if (cause instanceof Error && cause.message.startsWith(label)) throw cause;
      throw new Error(`${label}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    }
  };

  const space = resolveIdOnly(patch.space, "space");
  const key = patch.key !== undefined ? resolveIdOnly(patch.key, "key") : mint();
  const typesPropertyId =
    options.typesPropertyId !== undefined ? resolveIdOnly(options.typesPropertyId, "typesPropertyId") : SYS_TYPE_ID;

  if (patch.expectedHead !== undefined && patch.expectedHead !== null) {
    if (typeof patch.expectedHead !== "string" || !HEX_64.test(patch.expectedHead)) {
      throw new Error("expectedHead must be null or a 64-hex VersionId.");
    }
  }
  if (patch.label !== undefined && patch.label !== null) {
    if (typeof patch.label !== "string" || !HEX_64.test(patch.label)) {
      throw new Error("label must be null or 64 hex digits.");
    }
  }

  const handles = new Map<string, string>();
  const statementHandles = new Set<string>();
  const entityEntries: {
    readonly patch: EntityPatch;
    readonly target: { readonly kind: "entity"; readonly id: string } | { readonly kind: "statement"; readonly raw: string };
    readonly shouldCreate: boolean;
    readonly label: string;
  }[] = [];

  const registerHandle = (name: string, kind: "entity" | "statement", label: string): string => {
    if (!HANDLE_RE.test(name)) {
      throw new Error(`${label}: invalid handle "${name}". Handles must match $name (letters, digits, _, -).`);
    }
    if (handles.has(name)) {
      throw new Error(`${label}: duplicate handle "${name}" declared more than once in the same edit.`);
    }
    const id = mint();
    handles.set(name, id);
    if (kind === "statement") statementHandles.add(name);
    return id;
  };

  const preScanValueHandles = (raw: unknown, label: string, depth: number): void => {
    if (raw === null || raw === undefined) return;
    if (depth > MAX_STATEMENT_DEPTH) {
      throw new Error(`${label}: nested inline statements exceed max depth (${MAX_STATEMENT_DEPTH}).`);
    }
    const items = isValueArray(raw) ? raw : [raw];
    items.forEach((item, idx) => {
      if (!isAnnotatedValue(item)) return;
      const itemLabel = isValueArray(raw) ? `${label}[${idx}]` : label;
      assertNoLegacyClaims(item as unknown as Record<string, unknown>, itemLabel);
      if (typeof item.statement === "string" && item.statement.startsWith("$")) {
        registerHandle(item.statement, "statement", `${itemLabel}.statement`);
      }
      if (item.statements && typeof item.statements === "object" && !Array.isArray(item.statements)) {
        for (const [prop, nestedVal] of Object.entries(item.statements)) {
          preScanValueHandles(nestedVal, `${itemLabel}.statements[${prop}]`, depth + 1);
        }
      }
    });
  };

  // Pass 1: register all entity and inline statement `$handle` declarations deterministically in source order.
  if (patch.entities !== undefined) {
    if (!Array.isArray(patch.entities)) throw new Error("entities must be an array.");
    patch.entities.forEach((entry, index) => {
      const label = `entities[${index}]`;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new Error(`${label}: expected an entity patch object.`);
      }
      assertNoLegacySubject(entry as Record<string, unknown>, label);
      let target:
        | { readonly kind: "entity"; readonly id: string }
        | { readonly kind: "statement"; readonly raw: string };
      let shouldCreate: boolean;
      if (entry.entity === undefined) {
        if (entry.delete) throw new Error(`${label}: delete requires an explicit entity ID.`);
        target = { kind: "entity", id: mint() };
        shouldCreate = entry.create ?? true;
      } else if (typeof entry.entity === "string" && entry.entity.startsWith("$")) {
        if (entry.delete) throw new Error(`${label}: cannot delete a freshly declared handle "${entry.entity}".`);
        target = { kind: "entity", id: registerHandle(entry.entity, "entity", `${label}.entity`) };
        shouldCreate = entry.create ?? true;
      } else if (typeof entry.entity === "string") {
        target = { kind: "entity", id: resolveIdOnly(entry.entity, `${label}.entity`) };
        shouldCreate = entry.create ?? false;
      } else if (
        entry.entity &&
        typeof entry.entity === "object" &&
        !Array.isArray(entry.entity) &&
        typeof entry.entity.statement === "string" &&
        entry.entity.statement.trim()
      ) {
        if (entry.create) throw new Error(`${label}: create cannot be used when entity targets a statement.`);
        target = { kind: "statement", raw: entry.entity.statement.trim() };
        shouldCreate = false;
      } else {
        throw new Error(`${label}.entity: must be a 32-hex entity ID, symbol, $handle, or { statement }.`);
      }
      entityEntries.push({ patch: entry, target, shouldCreate, label });
      for (const bucket of ["set", "add", "put"] as const) {
        const record = entry[bucket];
        if (!record) continue;
        if (typeof record !== "object" || Array.isArray(record)) {
          throw new Error(`${label}.${bucket}: expected a property-to-value object.`);
        }
        for (const [prop, rawVal] of Object.entries(record)) {
          preScanValueHandles(rawVal, `${label}.${bucket}[${prop}]`, 0);
        }
      }
    });
  }

  // Also pre-scan statement handles declared on low-level `intents`.
  if (patch.intents !== undefined) {
    if (!Array.isArray(patch.intents)) throw new Error("intents must be an array.");
    patch.intents.forEach((intent, index) => {
      if (!intent || typeof intent !== "object" || Array.isArray(intent)) return;
      assertNoLegacyClaims(intent as Record<string, unknown>, `intents[${index}]`);
      if ((intent.op === "add" || intent.op === "set" || intent.op === "put") && typeof intent.statement === "string" && intent.statement.startsWith("$")) {
        registerHandle(intent.statement, "statement", `intents[${index}].statement`);
      }
      if ((intent.op === "add" || intent.op === "set" || intent.op === "put") && intent.statements) {
        for (const [prop, nestedVal] of Object.entries(intent.statements)) {
          preScanValueHandles(nestedVal, `intents[${index}].statements[${prop}]`, 0);
        }
      }
    });
  }

  const resolveRef = (raw: string, label: string): string => {
    if (typeof raw !== "string" || !raw.trim()) throw new Error(`${label}: expected a 32-hex ID, symbol, or $handle.`);
    const trimmed = raw.trim();
    if (trimmed.startsWith("$")) {
      const resolved = handles.get(trimmed);
      if (!resolved) throw new Error(`${label}: unknown handle "${trimmed}". Declare it in entities or an inline statement.`);
      return resolved;
    }
    return resolveIdOnly(trimmed, label);
  };

  const resolveEntityRef = (ref: EntityRef, label: string): EntityRef => {
    if (typeof ref === "string") return resolveRef(ref, label);
    if (ref && typeof ref === "object" && !Array.isArray(ref) && typeof ref.statement === "string") {
      return { statement: resolveRef(ref.statement, `${label}.statement`) };
    }
    throw new Error(`${label}: entity must be a 32-hex entity ID, symbol, $handle, or { statement }.`);
  };

  const resolveStatementId = (raw: string | undefined, label: string): string => {
    if (raw === undefined) return mint();
    if (typeof raw !== "string" || !raw.trim()) throw new Error(`${label}: statement must be a 32-hex UUID or $handle.`);
    const trimmed = raw.trim();
    if (trimmed.startsWith("$")) {
      const resolved = handles.get(trimmed);
      if (!resolved) throw new Error(`${label}: unknown statement handle "${trimmed}".`);
      return resolved;
    }
    return resolveIdOnly(trimmed, label);
  };

  const compileValue = (raw: GraphScalarValue, label: string): EditValue => {
    if (typeof raw === "string") return { kind: "text", text: raw };
    if (typeof raw === "boolean") return { kind: "boolean", value: raw };
    if (typeof raw === "bigint") return { kind: "integer", value: normalizeInt64(raw, label) };
    if (typeof raw === "number") {
      if (!Number.isFinite(raw)) throw new Error(`${label}: number must be finite.`);
      if (Number.isSafeInteger(raw)) return { kind: "integer", value: BigInt(raw) };
      return { kind: "decimal", text: normalizeDecimalText(String(raw), label) };
    }
    if (raw instanceof Uint8Array) return { kind: "bytes", bytes: raw };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error(`${label}: unsupported value.`);
    }
    const obj = raw as Record<string, unknown>;
    if ("kind" in obj) {
      switch (obj.kind) {
        case "id":
          throw new Error(
            `${label}: value kind "id" was renamed to "reference" (DR-208). Use { "kind": "reference", "ref": "..." } or { "ref": "..." }.`,
          );
        case "text":
          if (typeof obj.text !== "string") throw new Error(`${label}: text value must be a string.`);
          return { kind: "text", text: obj.text };
        case "bytes":
          return {
            kind: "bytes",
            bytes: normalizeBytesInput(obj as { bytes?: Uint8Array; hex?: string; base64?: string }, label),
          };
        case "integer":
          return { kind: "integer", value: normalizeInt64(obj.value as bigint | number | string, label) };
        case "decimal":
          if (typeof obj.text !== "string") throw new Error(`${label}: decimal text must be a string.`);
          return { kind: "decimal", text: normalizeDecimalText(obj.text, label) };
        case "boolean":
          if (typeof obj.value !== "boolean") throw new Error(`${label}: boolean value must be true or false.`);
          return { kind: "boolean", value: obj.value };
        case "reference":
          if (typeof obj.ref !== "string") {
            throw new Error(`${label}: reference value must have string "ref" (32-hex ID, symbol, or $handle).`);
          }
          return { kind: "reference", ref: resolveRef(obj.ref, `${label}.ref`) };
        case "date":
          if (typeof obj.text !== "string" || !DATE_TEXT.test(obj.text)) {
            throw new Error(`${label}: date must be YYYY, YYYY-MM, or YYYY-MM-DD.`);
          }
          return { kind: "date", text: obj.text };
        case "instant": {
          const seconds = normalizeInt64(obj.seconds as bigint | number | string, `${label}.seconds`);
          const nanoseconds = obj.nanoseconds;
          if (typeof nanoseconds !== "number" || !Number.isInteger(nanoseconds) || nanoseconds < 0 || nanoseconds > 999_999_999) {
            throw new Error(`${label}: instant.nanoseconds must be an integer in 0..999999999.`);
          }
          return { kind: "instant", seconds, nanoseconds };
        }
        case "content": {
          const hex = typeof obj.hex === "string" ? obj.hex.trim().toLowerCase() : "";
          if (!HEX_64.test(hex)) throw new Error(`${label}: content hex must be a 64-hex BLAKE3 digest.`);
          return { kind: "content", hex };
        }
        case "embedding": {
          const spaceId = typeof obj.spaceId === "string" ? obj.spaceId.trim().toLowerCase() : "";
          if (!HEX_64.test(spaceId)) throw new Error(`${label}: embedding spaceId must be 64 hex digits.`);
          if (typeof obj.encoding !== "number" || !Number.isInteger(obj.encoding) || obj.encoding < 0 || obj.encoding > 2) {
            throw new Error(`${label}: embedding encoding must be 0 (int8), 1 (f16le), or 2 (f32le).`);
          }
          if (typeof obj.metric !== "number" || !Number.isInteger(obj.metric) || obj.metric < 0 || obj.metric > 2) {
            throw new Error(`${label}: embedding metric must be 0 (cosine), 1 (l2), or 2 (inner_product).`);
          }
          if (typeof obj.dims !== "number" || !Number.isInteger(obj.dims) || obj.dims < 1) {
            throw new Error(`${label}: embedding dims must be a positive integer.`);
          }
          const components =
            obj.components instanceof Uint8Array
              ? obj.components
              : normalizeBytesInput(obj as { hex?: string; base64?: string }, `${label} embedding`);
          return {
            kind: "embedding",
            spaceId,
            encoding: obj.encoding,
            metric: obj.metric,
            dims: obj.dims,
            components,
          };
        }
        default:
          throw new Error(`${label}: unsupported EditValue kind "${String(obj.kind)}".`);
      }
    }

    // Ergonomic shorthands (disjoint single-key objects).
    if ("ref" in obj && typeof obj.ref === "string") {
      return { kind: "reference", ref: resolveRef(obj.ref, `${label}.ref`) };
    }
    if ("date" in obj && typeof obj.date === "string") {
      if (!DATE_TEXT.test(obj.date)) throw new Error(`${label}: date must be YYYY, YYYY-MM, or YYYY-MM-DD.`);
      return { kind: "date", text: obj.date };
    }
    if ("decimal" in obj && typeof obj.decimal === "string") {
      return { kind: "decimal", text: normalizeDecimalText(obj.decimal, label) };
    }
    if ("instant" in obj && obj.instant && typeof obj.instant === "object" && !Array.isArray(obj.instant)) {
      const inst = obj.instant as { seconds?: unknown; nanoseconds?: unknown };
      const seconds = normalizeInt64(inst.seconds as bigint | number | string, `${label}.instant.seconds`);
      const nanoseconds = inst.nanoseconds ?? 0;
      if (typeof nanoseconds !== "number" || !Number.isInteger(nanoseconds) || nanoseconds < 0 || nanoseconds > 999_999_999) {
        throw new Error(`${label}: instant.nanoseconds must be an integer in 0..999999999.`);
      }
      return { kind: "instant", seconds, nanoseconds };
    }
    if ("bytes" in obj) {
      return {
        kind: "bytes",
        bytes: normalizeBytesInput(
          obj.bytes as Uint8Array | { hex?: string; base64?: string },
          `${label}.bytes`,
        ),
      };
    }
    if ("content" in obj && typeof obj.content === "string") {
      const hex = obj.content.trim().toLowerCase();
      if (!HEX_64.test(hex)) throw new Error(`${label}: content must be a 64-hex BLAKE3 digest.`);
      return { kind: "content", hex };
    }
    throw new Error(`${label}: unrecognized value object. Use a scalar, { ref }, { date }, { decimal }, { instant }, { bytes }, { content }, or a tagged EditValue.`);
  };

  const intents: EditIntent[] = [];

  const emitStatement = (
    op: "add" | "set" | "put",
    entity: EntityRef,
    property: string,
    input: PropertyValueInput,
    label: string,
    depth: number,
  ): void => {
    if (depth > MAX_STATEMENT_DEPTH) {
      throw new Error(`${label}: nested inline statements exceed max depth (${MAX_STATEMENT_DEPTH}).`);
    }
    let value: EditValue;
    let statement: string;
    let position: string | null | undefined;
    let nestedStatements: StatementMap | undefined;
    if (isAnnotatedValue(input)) {
      assertNoLegacyClaims(input as unknown as Record<string, unknown>, label);
      statement = resolveStatementId(input.statement, `${label}.statement`);
      position = normalizePosition(input.position, `${label}.position`);
      value = compileValue(input.value, `${label}.value`);
      nestedStatements = input.statements;
    } else {
      statement = mint();
      value = compileValue(input, label);
    }
    intents.push({
      op,
      statement,
      entity,
      property,
      value,
      ...(position !== undefined ? { position } : {}),
    });
    if (nestedStatements !== undefined) {
      if (!nestedStatements || typeof nestedStatements !== "object" || Array.isArray(nestedStatements)) {
        throw new Error(`${label}.statements: expected a property-to-value object.`);
      }
      for (const [nestedProp, nestedVal] of Object.entries(nestedStatements)) {
        const resolvedProp = resolveRef(nestedProp, `${label}.statements[${nestedProp}]`);
        const items: readonly PropertyValueInput[] = isValueArray(nestedVal) ? nestedVal : [nestedVal];
        items.forEach((item, idx) => {
          emitStatement(
            "add",
            { statement },
            resolvedProp,
            item,
            isValueArray(nestedVal)
              ? `${label}.statements[${nestedProp}][${idx}]`
              : `${label}.statements[${nestedProp}]`,
            depth + 1,
          );
        });
      }
    }
  };

  // Pass 2: compile `when` and `cellChecks`.
  const cellChecks: EditCellCheck[] = [];
  if (patch.when !== undefined) {
    if (!Array.isArray(patch.when)) throw new Error("when must be an array.");
    patch.when.forEach((cond, index) => {
      const label = `when[${index}]`;
      if (!cond || typeof cond !== "object" || Array.isArray(cond)) throw new Error(`${label}: invalid cell precondition.`);
      const obj = cond as Record<string, unknown>;
      assertNoLegacySubject(obj, label);
      const entity = resolveEntityRef(cond.entity, `${label}.entity`);
      const property = resolveRef(cond.property, `${label}.property`);
      const modes =
        (obj.unassigned === true ? 1 : 0) +
        ("equals" in obj ? 1 : 0) +
        ("statement" in obj ? 1 : 0);
      if (modes !== 1) {
        throw new Error(`${label}: specify exactly one of "unassigned: true", "equals", or "statement".`);
      }
      if (obj.unassigned === true) {
        cellChecks.push({ entity, property, expect: { kind: "unassigned" } });
      } else if ("equals" in obj) {
        cellChecks.push({
          entity,
          property,
          expect: { kind: "value", value: compileValue(obj.equals as GraphScalarValue, `${label}.equals`) },
        });
      } else {
        cellChecks.push({
          entity,
          property,
          expect: { kind: "statement", statement: resolveRef(String(obj.statement), `${label}.statement`) },
        });
      }
    });
  }
  if (patch.cellChecks !== undefined) {
    if (!Array.isArray(patch.cellChecks)) throw new Error("cellChecks must be an array.");
    patch.cellChecks.forEach((check, index) => {
      const label = `cellChecks[${index}]`;
      if (!check || typeof check !== "object" || Array.isArray(check) || !check.expect) {
        throw new Error(
          `${label}: invalid cell check. Expected { entity: "<32-hex>" | { statement: "<32-hex>" }, property: "<32-hex|sys.*>", expect: { kind: "unassigned" } | { kind: "value", value: <EditValue> } | { kind: "statement", statement: "<32-hex>" } } (or use high-level "when": [{ entity, property, unassigned: true | equals | statement }]).`,
        );
      }
      assertNoLegacySubject(check as Record<string, unknown>, label);
      const entity = resolveEntityRef(check.entity, `${label}.entity`);
      const property = resolveRef(check.property, `${label}.property`);
      let expect: CellExpectation;
      if (check.expect.kind === "unassigned") {
        expect = { kind: "unassigned" };
      } else if (check.expect.kind === "value") {
        expect = { kind: "value", value: compileValue(check.expect.value, `${label}.expect.value`) };
      } else if (check.expect.kind === "statement") {
        expect = { kind: "statement", statement: resolveRef(check.expect.statement, `${label}.expect.statement`) };
      } else {
        throw new Error(
          `${label}: unsupported cell expectation kind "${String((check.expect as { kind?: unknown }).kind)}". Expected "unassigned", "value", or "statement".`,
        );
      }
      cellChecks.push({ entity, property, expect });
    });
  }

  // Pass 3: compile declarative `entities` (entities and `{ statement }` refs uniformly).
  for (const { patch: entry, target, shouldCreate, label } of entityEntries) {
    let entityRef: EntityRef;
    if (target.kind === "entity") {
      entityRef = target.id;
    } else {
      if (target.raw.startsWith("$") && handles.has(target.raw) && !statementHandles.has(target.raw)) {
        throw new Error(`${label}.entity.statement: "${target.raw}" is an entity handle, not a statement handle.`);
      }
      entityRef = { statement: resolveRef(target.raw, `${label}.entity.statement`) };
    }
    if (entry.delete) {
      if (entry.create || entry.types?.length || entry.set || entry.add || entry.put || entry.unset?.length) {
        throw new Error(`${label}: delete cannot be combined with create, types, set, add, put, or unset.`);
      }
      intents.push({ op: "deleteEntity", entity: entityRef });
      continue;
    }
    if (shouldCreate && typeof entityRef === "string") {
      intents.push({ op: "createEntity", entity: entityRef });
    }
    if (entry.types !== undefined) {
      if (!Array.isArray(entry.types)) throw new Error(`${label}.types: must be an array of type IDs, symbols, or $handles.`);
      entry.types.forEach((typeRef, idx) => {
        intents.push({
          op: "add",
          statement: mint(),
          entity: entityRef,
          property: typesPropertyId,
          value: { kind: "reference", ref: resolveRef(typeRef, `${label}.types[${idx}]`) },
        });
      });
    }
    if (entry.set !== undefined) {
      for (const [prop, raw] of Object.entries(entry.set)) {
        const property = resolveRef(prop, `${label}.set[${prop}]`);
        if (raw === null || (isValueArray(raw) && raw.length === 0)) {
          intents.push({ op: "unset", entity: entityRef, property });
        } else if (isValueArray(raw)) {
          if (raw.length === 1) {
            emitStatement("set", entityRef, property, raw[0]!, `${label}.set[${prop}][0]`, 0);
          } else {
            intents.push({ op: "unset", entity: entityRef, property });
            raw.forEach((item, idx) => emitStatement("add", entityRef, property, item, `${label}.set[${prop}][${idx}]`, 0));
          }
        } else {
          emitStatement("set", entityRef, property, raw, `${label}.set[${prop}]`, 0);
        }
      }
    }
    if (entry.add !== undefined) {
      for (const [prop, raw] of Object.entries(entry.add)) {
        const property = resolveRef(prop, `${label}.add[${prop}]`);
        const items: readonly PropertyValueInput[] = isValueArray(raw) ? raw : [raw];
        items.forEach((item, idx) =>
          emitStatement(
            "add",
            entityRef,
            property,
            item,
            isValueArray(raw) ? `${label}.add[${prop}][${idx}]` : `${label}.add[${prop}]`,
            0,
          ),
        );
      }
    }
    if (entry.put !== undefined) {
      for (const [prop, raw] of Object.entries(entry.put)) {
        const property = resolveRef(prop, `${label}.put[${prop}]`);
        const items: readonly PropertyValueInput[] = isValueArray(raw) ? raw : [raw];
        items.forEach((item, idx) =>
          emitStatement(
            "put",
            entityRef,
            property,
            item,
            isValueArray(raw) ? `${label}.put[${prop}][${idx}]` : `${label}.put[${prop}]`,
            0,
          ),
        );
      }
    }
    if (entry.unset !== undefined) {
      if (!Array.isArray(entry.unset)) throw new Error(`${label}.unset: must be an array of property IDs or symbols.`);
      entry.unset.forEach((prop, idx) => {
        intents.push({ op: "unset", entity: entityRef, property: resolveRef(prop, `${label}.unset[${idx}]`) });
      });
    }
  }

  // Pass 4: append low-level `intents` escape hatch.
  if (patch.intents !== undefined) {
    patch.intents.forEach((intent, index) => {
      const label = `intents[${index}]`;
      if (!intent || typeof intent !== "object" || Array.isArray(intent)) throw new Error(`${label}: invalid intent.`);
      assertNoLegacySubject(intent as Record<string, unknown>, label);
      assertNoLegacyClaims(intent as Record<string, unknown>, label);
      switch (intent.op) {
        case "createEntity":
          intents.push({ op: "createEntity", entity: resolveRef(intent.entity, `${label}.entity`) });
          break;
        case "add":
        case "set":
        case "put": {
          const entity = resolveEntityRef(intent.entity, `${label}.entity`);
          const property = resolveRef(intent.property, `${label}.property`);
          emitStatement(
            intent.op,
            entity,
            property,
            intent.statement !== undefined || intent.position !== undefined || intent.statements !== undefined
              ? {
                  value: intent.value,
                  ...(intent.statement !== undefined ? { statement: intent.statement } : {}),
                  ...(intent.position !== undefined ? { position: intent.position } : {}),
                  ...(intent.statements !== undefined ? { statements: intent.statements } : {}),
                }
              : intent.value,
            label,
            0,
          );
          break;
        }
        case "unset":
          intents.push({
            op: "unset",
            entity: resolveEntityRef(intent.entity, `${label}.entity`),
            property: resolveRef(intent.property, `${label}.property`),
          });
          break;
        case "setActive":
          if (typeof intent.active !== "boolean") throw new Error(`${label}: active must be boolean.`);
          intents.push({ op: "setActive", statement: resolveRef(intent.statement, `${label}.statement`), active: intent.active });
          break;
        case "setPosition":
          intents.push({
            op: "setPosition",
            entity: resolveEntityRef(intent.entity, `${label}.entity`),
            property: resolveRef(intent.property, `${label}.property`),
            statement: resolveRef(intent.statement, `${label}.statement`),
            position: normalizePosition(intent.position, `${label}.position`) ?? null,
            replacement: intent.replacement ? resolveRef(intent.replacement, `${label}.replacement`) : mint(),
          });
          break;
        case "deleteEntity":
          intents.push({ op: "deleteEntity", entity: resolveEntityRef(intent.entity, `${label}.entity`) });
          break;
        default:
          throw new Error(`${label}: unsupported intent op "${String((intent as { op?: unknown }).op)}".`);
      }
    });
  }

  if (intents.length === 0) {
    throw new Error("Graph edit must produce at least one intent (provide entities or intents).");
  }

  let statementChecks: EditStatementCheck[] | undefined;
  if (patch.statementChecks !== undefined) {
    if (!Array.isArray(patch.statementChecks)) throw new Error("statementChecks must be an array.");
    if (patch.statementChecks.length) {
      statementChecks = patch.statementChecks.map((check, index) => {
        if (!check || typeof check !== "object" || typeof check.active !== "boolean") {
          throw new Error(`statementChecks[${index}]: invalid statement check.`);
        }
        return {
          statement: resolveRef(check.statement, `statementChecks[${index}].statement`),
          active: check.active,
        };
      });
    }
  }

  const authors = patch.authors?.map((a, idx) => resolveRef(a, `authors[${idx}]`));

  const request: EditRequest = {
    space,
    key,
    ...(patch.expectedHead !== undefined ? { expectedHead: patch.expectedHead } : {}),
    ...(patch.label !== undefined ? { label: patch.label } : {}),
    ...(patch.report !== undefined ? { report: patch.report } : {}),
    ...(patch.maxRetries !== undefined ? { maxRetries: patch.maxRetries } : {}),
    ...(authors?.length ? { authors } : {}),
    intents,
    ...(cellChecks.length ? { cellChecks } : {}),
    ...(statementChecks?.length ? { statementChecks } : {}),
  };

  return {
    request,
    handles: Object.fromEntries(handles),
  };
}
