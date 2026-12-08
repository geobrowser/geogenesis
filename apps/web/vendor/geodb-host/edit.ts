/**
 * A transaction as the module builds it (geo-db `client/edit.zig` behind `geodb_edit_*`, plan
 * 10.16 U1): the host hands the module plain arguments one call at a time, the module keeps the
 * intent list and writes `ApplyEdit`'s bytes itself (`mutate.encodeApplyEdit`), so no grammar of
 * the write lives here. `stageEdit` drives one module instance's builder: the codec's, to read the
 * payload (`Codec.encodeApplyEdit`), and the worker's, whose `geodb_submit_apply_edit` sends it with
 * its declared values' frames on the connection (`Client.submitApplyEdit`). A `Text` or `Bytes`
 * above the module's inline bound (2 KiB) is declared by the module and sent as value frames.
 */
import { ModuleError, Status, statusName, type GeodbExports } from "./module";

/** An intent's target entity: an entity's 32 hex digits, or a statement (a meta-claim on it, `entity_kind` 1; DR-208). */
export type EntityRef = string | { readonly statement: string };

/** A value the module's builder takes, each read by the module's one conversion table. */
export type EditValue =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "bytes"; readonly bytes: Uint8Array }
  | { readonly kind: "integer"; readonly value: bigint | number }
  /** The decimal's canonical text: `1.5`, `-0.25`, `3`. */
  | { readonly kind: "decimal"; readonly text: string }
  | { readonly kind: "boolean"; readonly value: boolean }
  /** A `Reference` to the entity of these 32 hex digits (DR-208). */
  | { readonly kind: "reference"; readonly ref: string }
  /** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`. */
  | { readonly kind: "date"; readonly text: string }
  /** A UTC instant: whole seconds and the nanoseconds past them (`0 .. 999_999_999`). */
  | { readonly kind: "instant"; readonly seconds: bigint | number; readonly nanoseconds: number }
  /**
   * A `Content` reference: the BLAKE3-256 digest (64 hex digits) of bytes held outside the store,
   * an image's file among them; GeoDB holds no bytes for it. Needs a module exporting
   * `geodb_value_content` (`features().contentValues`).
   */
  | { readonly kind: "content"; readonly hex: string }
  /**
   * An `Embedding` vector in an embedding Space (`11 §3.1`, `DR-077`): `spaceId` is 64 hex digits,
   * `encoding` 0 `int8` / 1 `f16le` / 2 `f32le`, `metric` 0 `cosine` / 1 `l2` / 2 `inner_product`,
   * `dims` component count, and `components` the packed little-endian component bytes.
   */
  | {
    readonly kind: "embedding";
    readonly spaceId: string;
    readonly encoding: number;
    readonly metric: number;
    readonly dims: number;
    readonly components: Uint8Array;
  };

/** One staged operation, a `Tx` verb (docs/api/05 §1); every id is the host's own, so a request sent again is the same transaction. */
export type EditIntent =
  | { readonly op: "createEntity"; readonly entity: string }
  | {
    readonly op: "add" | "set" | "put";
    readonly statement: string;
    readonly entity: EntityRef;
    readonly property: string;
    readonly value: EditValue;
    /** A fractional-indexing position, printable ASCII, one to 64 bytes; absent for none. */
    readonly position?: string | null;
  }
  | { readonly op: "unset"; readonly entity: EntityRef; readonly property: string }
  | { readonly op: "setActive"; readonly statement: string; readonly active: boolean }
  | {
    readonly op: "setPosition";
    readonly entity: EntityRef;
    readonly property: string;
    readonly statement: string;
    readonly position: string | null;
    /** The id the moved statement's copied body takes (a body is immutable). */
    readonly replacement: string;
  }
  | { readonly op: "deleteEntity"; readonly entity: EntityRef };

/** A cell's expected state at the base: no active statement, exactly one of this value, or exactly this statement. */
export type CellExpectation =
  | { readonly kind: "unassigned" }
  | { readonly kind: "value"; readonly value: EditValue }
  | { readonly kind: "statement"; readonly statement: string };

export type EditCellCheck = { readonly entity: EntityRef; readonly property: string; readonly expect: CellExpectation };
export type EditStatementCheck = { readonly statement: string; readonly active: boolean };

/** `ApplyEdit` as a host states it; the module builds and encodes it. */
export type EditRequest = {
  /** The target Space (or Branch), 32 hex digits. */
  readonly space: string;
  /** The idempotency key, the `Edit`'s `EditId`: a UUIDv4 minted once a transaction and kept for its retry (`receiptFor`). */
  readonly key: string;
  /** The head the edit was reviewed at (a `VersionId`, 64 hex digits); absent for none. */
  readonly expectedHead?: string | null;
  /** A label of 32 bytes (64 hex digits); absent for none. */
  readonly label?: string | null;
  /** The conformance report's room; absent for none. */
  readonly report?: { readonly findings: number } | null;
  /** Re-runs on a moved head; default 3. */
  readonly maxRetries?: number;
  /** The `Edit`'s authors (DR-061): Person entity ids, each a UUIDv4. */
  readonly authors?: readonly string[];
  readonly intents: readonly EditIntent[];
  readonly cellChecks?: readonly EditCellCheck[];
  readonly statementChecks?: readonly EditStatementCheck[];
};

/** Bytes in and out of one module instance's memory. */
export class ModuleMemory {
  readonly x: GeodbExports;
  constructor(x: GeodbExports) {
    this.x = x;
  }

  bytes(): Uint8Array {
    return new Uint8Array(this.x.memory.buffer);
  }

  /** `bytes` copied into the module: its pointer (`0` for none), length and release. */
  in(bytes: Uint8Array): { ptr: number; len: number; free: () => void } {
    if (!bytes.length) return { ptr: 0, len: 0, free: () => {} };
    const ptr = this.x.geodb_alloc(bytes.length);
    if (!ptr) throw new ModuleError("exhausted", "alloc");
    this.bytes().set(bytes, ptr);
    return { ptr, len: bytes.length, free: () => this.x.geodb_free(ptr, bytes.length) };
  }

  /** Hex digits of `expected` bytes copied in. */
  hexIn(text: string, expected: number): { ptr: number; len: number; free: () => void } {
    return this.in(hexBytes(text, expected));
  }

  /** Multi-buffer scope: frees every buffer already allocated in reverse order even if a later
   * `geodb_alloc` or `hexBytes` throws mid-argument-preparation. */
  withInputs<T>(
    run: (alloc: {
      in: (bytes: Uint8Array) => { ptr: number; len: number };
      hexIn: (text: string, expected: number) => { ptr: number; len: number };
    }) => T,
  ): T {
    const allocated: { ptr: number; len: number }[] = [];
    const allocBytes = (bytes: Uint8Array): { ptr: number; len: number } => {
      if (!bytes.length) return { ptr: 0, len: 0 };
      const ptr = this.x.geodb_alloc(bytes.length);
      if (!ptr) throw new ModuleError("exhausted", "alloc");
      this.bytes().set(bytes, ptr);
      const slot = { ptr, len: bytes.length };
      allocated.push(slot);
      return slot;
    };
    try {
      return run({
        in: allocBytes,
        hexIn: (text, expected) => allocBytes(hexBytes(text, expected)),
      });
    } finally {
      for (let i = allocated.length - 1; i >= 0; i--) {
        const slot = allocated[i]!;
        this.x.geodb_free(slot.ptr, slot.len);
      }
    }
  }
}

/** A status other than `ok` as the module's error, named by the operation. */
export function check(code: number, operation: string): void {
  if (code === Status.ok) return;
  throw new ModuleError(statusName(code) ?? "protocol", operation);
}

/**
 * `request` staged in `memory`'s module (`geodb_edit_begin`, then the authors, the intents and
 * the checks in order), the module's builder holding it for `geodb_encode_apply_edit` or
 * `geodb_submit_apply_edit`. A call the module refuses throws `ModuleError` naming the
 * operation and its index (`wrong_state` for an argument outside its form, `exhausted` past the
 * grammar's list bound); the edit as a whole is checked when it is encoded or submitted.
 */
export function stageEdit(memory: ModuleMemory, request: EditRequest): void {
  const x = memory.x;
  if (!x.geodb_edit_begin) throw new ModuleError("wrong_state", "edit: the module exports no edit builder (built before plan 10.16)");
  memory.withInputs(a => {
    const space = a.hexIn(request.space, 16);
    const key = a.hexIn(request.key, 16);
    const head = request.expectedHead ? a.hexIn(request.expectedHead, 32) : null;
    const label = request.label ? a.hexIn(request.label, 32) : null;
    const report = request.report ?? null;
    check(x.geodb_edit_begin!(space.ptr, key.ptr, head?.ptr ?? 0, label?.ptr ?? 0, report ? 1 : 0, report?.findings ?? 0, request.maxRetries ?? 3), "edit: begin");
  });
  (request.authors ?? []).forEach((author, i) => withIds(memory, [author], ([a]) => check(x.geodb_edit_author!(a), `edit: author ${i}`)));
  request.intents.forEach((intent, i) => stageIntent(memory, intent, `edit: ${intent.op} ${i}`));
  (request.cellChecks ?? []).forEach((c, i) => stageCellCheck(memory, c, `edit: checkCell ${i}`));
  (request.statementChecks ?? []).forEach((c, i) =>
    withIds(memory, [c.statement], ([s]) => check(x.geodb_edit_check_statement!(s, c.active ? 1 : 0), `edit: checkStatement ${i}`)));
}

function stageIntent(memory: ModuleMemory, intent: EditIntent, operation: string): void {
  const x = memory.x;
  switch (intent.op) {
    case "createEntity":
      return withIds(memory, [intent.entity], ([e]) => check(x.geodb_edit_create_entity!(e), operation));
    case "add": case "set": case "put": {
      pend(memory, intent.value, operation);
      const verb = intent.op === "add" ? x.geodb_edit_add! : intent.op === "set" ? x.geodb_edit_set! : x.geodb_edit_put!;
      return memory.withInputs(a => {
        const at = a.in(utf8(intent.position ?? ""));
        const s = a.hexIn(intent.statement, 16);
        const entity = a.hexIn(entityRefId(intent.entity), 16);
        const p = a.hexIn(intent.property, 16);
        check(verb(s.ptr, entityRefKind(intent.entity), entity.ptr, p.ptr, at.ptr, at.len), operation);
      });
    }
    case "unset":
      return withIds(memory, [entityRefId(intent.entity), intent.property], ([entity, p]) =>
        check(x.geodb_edit_unset!(entityRefKind(intent.entity), entity, p), operation));
    case "setActive":
      return withIds(memory, [intent.statement], ([s]) => check(x.geodb_edit_set_active!(s, intent.active ? 1 : 0), operation));
    case "setPosition": {
      return memory.withInputs(a => {
        const at = a.in(utf8(intent.position ?? ""));
        const entity = a.hexIn(entityRefId(intent.entity), 16);
        const p = a.hexIn(intent.property, 16);
        const s = a.hexIn(intent.statement, 16);
        const r = a.hexIn(intent.replacement, 16);
        check(x.geodb_edit_set_position!(entityRefKind(intent.entity), entity.ptr, p.ptr, s.ptr, at.ptr, at.len, r.ptr), operation);
      });
    }
    case "deleteEntity":
      return withIds(memory, [entityRefId(intent.entity)], ([entity]) =>
        check(x.geodb_edit_delete_entity!(entityRefKind(intent.entity), entity), operation));
  }
}

function stageCellCheck(memory: ModuleMemory, c: EditCellCheck, operation: string): void {
  const x = memory.x;
  const expect = c.expect.kind === "unassigned" ? 0 : c.expect.kind === "value" ? 1 : 2;
  if (c.expect.kind === "value") pend(memory, c.expect.value, operation);
  const stmtHex = c.expect.kind === "statement" ? c.expect.statement : null;
  memory.withInputs(a => {
    const statement = stmtHex ? a.hexIn(stmtHex, 16) : null;
    const entity = a.hexIn(entityRefId(c.entity), 16);
    const p = a.hexIn(c.property, 16);
    check(x.geodb_edit_check_cell!(entityRefKind(c.entity), entity.ptr, p.ptr, expect, statement?.ptr ?? 0), operation);
  });
}

/** `value` the module's pending value, taken by the next intent or check that carries one. */
function pend(memory: ModuleMemory, value: EditValue, operation: string): void {
  const x = memory.x;
  const withBytes = (bytes: Uint8Array, run: (ptr: number, len: number) => number) =>
    memory.withInputs(a => {
      const b = a.in(bytes);
      check(run(b.ptr, b.len), `${operation}: value`);
    });
  switch (value.kind) {
    case "text": return withBytes(utf8(value.text), (p, n) => x.geodb_value_text!(p, n));
    case "bytes": return withBytes(value.bytes, (p, n) => x.geodb_value_bytes!(p, n));
    case "integer": return check(x.geodb_value_integer!(BigInt.asIntN(64, BigInt(value.value))), `${operation}: value`);
    case "decimal": return withBytes(utf8(value.text), (p, n) => x.geodb_value_decimal!(p, n));
    case "boolean": return check(x.geodb_value_boolean!(value.value ? 1 : 0), `${operation}: value`);
    case "reference": return withIds(memory, [value.ref], ([e]) => check(x.geodb_value_id!(e), `${operation}: value`));
    case "date": return withBytes(utf8(value.text), (p, n) => x.geodb_value_date!(p, n));
    case "instant":
      return check(x.geodb_value_instant!(BigInt.asIntN(64, BigInt(value.seconds)), value.nanoseconds >>> 0), `${operation}: value`);
    case "content": {
      if (!x.geodb_value_content)
        throw new ModuleError("wrong_state", `${operation}: value: the module exports no geodb_value_content (built before plan 10.16 U8)`);
      return memory.withInputs(a => {
        const digest = a.hexIn(value.hex, 32);
        check(x.geodb_value_content!(digest.ptr), `${operation}: value`);
      });
    }
    case "embedding": {
      if (!x.geodb_value_embedding)
        throw new ModuleError("wrong_state", `${operation}: value: the module exports no geodb_value_embedding`);
      return memory.withInputs(a => {
        const space = a.hexIn(value.spaceId, 32);
        const comp = a.in(value.components);
        check(
          x.geodb_value_embedding!(
            space.ptr,
            value.encoding & 0xff,
            value.metric & 0xff,
            value.dims >>> 0,
            comp.ptr,
            comp.len,
          ),
          `${operation}: value`,
        );
      });
    }
  }
}

function entityRefKind(entity: EntityRef): number {
  return typeof entity === "string" ? 0 : 1;
}

function entityRefId(entity: EntityRef): string {
  return typeof entity === "string" ? entity : entity.statement;
}

/** Up to four ids' pointers, in the order given (the rest `0`). */
type Ids = readonly [number, number, number, number];

/** Sixteen-byte ids copied into the module for one call, released after. */
function withIds(memory: ModuleMemory, ids: readonly string[], run: (ptrs: Ids) => void): void {
  memory.withInputs(a => {
    const copies = ids.map(id => a.hexIn(id, 16));
    const at = (i: number) => copies[i]?.ptr ?? 0;
    run([at(0), at(1), at(2), at(3)]);
  });
}

export function hexBytes(text: string, expected?: number): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/i.test(text) || (expected !== undefined && text.length !== expected * 2))
    throw new RangeError(`${expected ?? "some"} bytes of hex digits`);
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}
