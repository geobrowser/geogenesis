/**
 * The cells a GeoDB bridge page carries, as the bridge's `query` command prints them: one JSON
 * object a cell with a `type` (`entity`, `value`, `none`, `list`, `int`, `float`, ...), a
 * `value` cell's `valueType`, an identity's `kind` and `id`, a list's `items`. The reader
 * validates them once at the boundary; everything past it trusts a `Cell`.
 */
export type Json = null | string | number | boolean | Json[] | { [key: string]: Json };

export type Cell = {
  type: string;
  valueType?: string;
  kind?: string;
  id?: string;
  value?: Json;
  items?: Cell[];
  [key: string]: unknown;
};

export const HEX32 = /^[0-9a-f]{32}$/;
export const HEX_BYTES = /^(?:[0-9a-f]{2})+$/;

export class GeoqlError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** A cell as the bridge printed it, its items checked to the same rule. */
export function cellOf(value: unknown): Cell {
  if (!isRecord(value) || typeof value.type !== "string")
    throw new GeoqlError("InvalidResponse", "Invalid GeoDB result cell.");
  if (value.type === "list") {
    if (!Array.isArray(value.items))
      throw new GeoqlError("InvalidResponse", "GeoDB returned a list without items.");
    value.items.forEach(cellOf);
  }
  return value as Cell;
}

export const none: Cell = { type: "none" };

/** The entity a cell names: an identity cell of an entity, or a reference value. */
export function entityIdOf(cell: Cell): string | null {
  if (typeof cell.id !== "string" || !HEX32.test(cell.id)) return null;
  if (cell.type === "entity") return cell.kind === undefined || cell.kind === "entity" ? cell.id : null;
  if (cell.type === "value" && cell.valueType === "reference") return cell.id;
  return null;
}

/** An identity column's entity: an entity cell, or `null` for a `none` cell (a missing object). */
export function identityOf(cell: Cell, what: string): string | null {
  if (cell.type === "none") return null;
  if (cell.type !== "entity" || cell.kind !== "entity" || typeof cell.id !== "string" || !HEX32.test(cell.id))
    throw new GeoqlError("InvalidResponse", `${what} has no entity identity.`);
  return cell.id;
}

export function textOf(cell: Cell | null | undefined): string | null {
  return cell && cell.type === "value" && cell.valueType === "text" && typeof cell.value === "string"
    ? cell.value
    : null;
}
