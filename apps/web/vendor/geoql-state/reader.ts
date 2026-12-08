/**
 * A page read back into normalized records. A page comes as the bridge prints it or as the WASM
 * host assembles it: `reading`, `versions` (the reading's pins, which the bridge decodes and the
 * host leaves out), `pages` (one a plan, in layout order, each `plan`, `columns`, `rows`,
 * `cursor`) and `complete`, and a `layout` the reader checks when present but never needs: the
 * prepared layout says which column is which, by position, because the wire keys were assigned
 * in bytewise order.
 *
 * Each row's cells are walked by the plan's columns: an identity column names an object (the
 * root's rows, a list's parent and child, an inlined object field), a value column a scalar of
 * the object its `owner` column names, a statement column the statement carrying the value or
 * object identity before it. A card plan's rows (docs/api/03 §1.1) are statements: property,
 * value, statement and the entity they belong to (the card's own, or a backlink's referrer), each
 * stored under that entity's `CARD_SIGNATURE`. The result is a `Delta`: every entity's values by
 * field signature, the root connection's ids in page order, the page's cursor and reading.
 */
import { cellOf, entityIdOf, GeoqlError, HEX32, HEX_BYTES, identityOf, isRecord, textOf, type Cell } from "./cell";
import type { StatementCell } from "./fragment";
import { CARD_SIGNATURE, statementSignature, type AnyPrepared, type Plan } from "./prepare";
import type { VersionRow } from "./versions";

export type SourceVersion = { readonly space: string; readonly version: string; readonly sequence?: string };

/** One row of an entity's card: a property, its value, the statement carrying it, the row's entity and its claim. */
export type CardRow = {
  readonly property: string;
  readonly value: Cell;
  readonly statement: StatementCell | null;
  /** The entity whose statement this is: the card's own, or a backlink's referrer. */
  readonly entity: string;
  /** The claim's qualifier property and value, under `.args.claims`. */
  readonly claim: { readonly property: string | null; readonly value: Cell | null } | null;
  /** The property's display name, under `.args.names`: none for an unnamed property. */
  readonly propertyName: string | null;
  /** The target entity's display name for a reference value, under `.args.names`: none outside the request's scope. */
  readonly targetName: string | null;
  /** The property's statement count among the card's first 1,024, under `.args.per_property`: none past that. */
  readonly count: number | null;
  /** The statement's native GeoDB position string, under `.args.positions`: null when unpositioned. */
  readonly position?: string | null;
};

export type Stored =
  | { readonly kind: "scalar"; readonly cell: Cell | null }
  | { readonly kind: "scalarList"; readonly items: readonly Cell[] }
  | { readonly kind: "object"; readonly id: string | null }
  | { readonly kind: "list"; readonly ids: readonly string[] }
  | { readonly kind: "statement"; readonly statement: StatementCell | null }
  | { readonly kind: "card"; readonly rows: readonly CardRow[] }
  | { readonly kind: "cells"; readonly items: readonly ProjectedRow[] }
  | { readonly kind: "version"; readonly row: VersionRow };

/** One value of an owner's projected cells (geo-db plan 10.26 U7): its property, the value (a text's prefix), whether it was cut, its statement, and a relation's target (its fields on the target's record). */
export type ProjectedRow = {
  readonly property: string;
  readonly value: Cell | null;
  readonly truncated: boolean;
  readonly statement: StatementCell | null;
  readonly target: string | null;
};

/** One entity's values at a reading, by field signature. */
export type EntityRecord = Map<string, Stored>;

export type Delta = {
  readonly reading: string;
  readonly versions: readonly SourceVersion[];
  readonly cursor: string | null;
  readonly complete: boolean;
  /** The cursor this page continued from, null for a first page. */
  readonly after: string | null;
  /** The root's objects in page order, each once. */
  readonly rootIds: readonly string[];
  readonly entities: Map<string, EntityRecord>;
};

export type ReadOptions = { readonly after?: string | null; readonly space?: string };

/** The answer's envelope every reader checks: the reading, its pins (when carried), its Space. */
export function readEnvelope(response: unknown, space?: string): { reading: string; versions: SourceVersion[]; record: Record<string, unknown> } {
  if (!isRecord(response)) throw new GeoqlError("InvalidResponse", "Invalid GeoDB response.");
  if (typeof response.reading !== "string" || !HEX_BYTES.test(response.reading))
    throw new GeoqlError("InvalidResponse", "GeoDB omitted the exact reading.");
  let versions: SourceVersion[] = [];
  if (response.versions !== undefined) {
    if (!Array.isArray(response.versions) || !response.versions.length)
      throw new GeoqlError("InvalidResponse", "GeoDB omitted source versions.");
    versions = response.versions.map((item): SourceVersion => {
      if (!isRecord(item) || typeof item.space !== "string" || !HEX32.test(item.space) ||
          typeof item.version !== "string" || !/^[0-9a-f]{64}$/.test(item.version))
        throw new GeoqlError("InvalidResponse", "Invalid source version.");
      return { space: item.space, version: item.version, ...(typeof item.sequence === "string" ? { sequence: item.sequence } : {}) };
    });
  }
  if (space) {
    if (!versions.length) throw new GeoqlError("InvalidResponse", "The Space cannot be checked: the answer carries no source versions.");
    if (!versions.some(pin => pin.space === space)) throw new GeoqlError("InvalidResponse", "GeoDB returned a different Space.");
  }
  return { reading: response.reading, versions, record: response };
}

export function readPage(prepared: AnyPrepared, response: unknown, options: ReadOptions = {}): Delta {
  const { reading, versions, record } = readEnvelope(response, options.space);
  const pages = record.pages;
  if (!Array.isArray(pages) || pages.length !== prepared.plans.length)
    throw new GeoqlError("InvalidResponse", `Expected ${prepared.plans.length} plan page(s).`);
  if (record.layout !== undefined) checkLayout(prepared, record.layout);
  if (typeof record.complete !== "boolean")
    throw new GeoqlError("InvalidResponse", "Invalid GeoDB completion.");

  const entities = new Map<string, EntityRecord>();
  const rootIds: string[] = [];
  const seenRoots = new Set<string>();
  let cursor: string | null | undefined;
  prepared.plans.forEach((plan, index) => {
    const page: unknown = pages[index];
    if (!isRecord(page) || page.plan !== index || !Array.isArray(page.rows))
      throw new GeoqlError("InvalidResponse", `Plan ${index}'s page is missing or out of order.`);
    if (page.columns !== plan.columns.length && !(page.columns === 0 && page.rows.length === 0))
      throw new GeoqlError("InvalidResponse", `Plan ${index} carries ${String(page.columns)} columns, not ${plan.columns.length}.`);
    const pageCursor = page.cursor;
    if (pageCursor !== null && (typeof pageCursor !== "string" || !HEX_BYTES.test(pageCursor)))
      throw new GeoqlError("InvalidResponse", "Invalid GeoDB cursor.");
    if (cursor === undefined) cursor = pageCursor;
    else if (cursor !== pageCursor) throw new GeoqlError("InvalidResponse", "Document plans disagree on their continuation.");
    for (const row of page.rows) {
      if (plan.card) readCardRow(plan, row, entities, rootIds, seenRoots);
      else if (plan.projected) readProjectedRow(plan, index, row, entities);
      else readRow(plan, index, row, entities, rootIds, seenRoots);
    }
  });
  if (cursor === undefined) cursor = null;
  if (record.complete !== (cursor === null))
    throw new GeoqlError("InvalidResponse", "Invalid GeoDB completion.");
  if (options.after && cursor === options.after)
    throw new GeoqlError("InvalidResponse", "GeoDB repeated a page cursor.");
  return { reading, versions, cursor, complete: cursor === null, after: options.after ?? null, rootIds, entities };
}

function readRow(
  plan: Plan,
  index: number,
  row: unknown,
  entities: Map<string, EntityRecord>,
  rootIds: string[],
  seenRoots: Set<string>,
) {
  if (!Array.isArray(row) || row.length !== plan.columns.length)
    throw new GeoqlError("InvalidResponse", `Plan ${index}: invalid row width.`);
  const cells = row.map(cellOf);
  const identities = plan.columns.map((column, at) =>
    column.kind === "identity" ? identityOf(cells[at]!, `${column.node.field} (plan ${index}, column ${at})`) : null);
  const ids = (at: number): string | null => identities[at] ?? null;
  const self = plan.parent ? 1 : 0;
  const selfId = ids(self);
  if (plan.parent) {
    const parentId = ids(0);
    if (parentId === null) throw new GeoqlError("InvalidResponse", `Plan ${index}: a list row without its owner.`);
    const record = recordOf(entities, parentId);
    const prior = record.get(plan.object.signature);
    const list = prior?.kind === "list" ? [...prior.ids] : [];
    if (selfId !== null && !list.includes(selfId)) list.push(selfId);
    record.set(plan.object.signature, { kind: "list", ids: list });
  } else {
    if (selfId === null) throw new GeoqlError("InvalidResponse", "A root row without its entity.");
    if (seenRoots.has(selfId)) throw new GeoqlError("InvalidResponse", "A member stands on the page twice.");
    seenRoots.add(selfId);
    rootIds.push(selfId);
  }
  if (selfId === null) return;
  plan.columns.forEach((column, at) => {
    if (at === self || (plan.parent && at === 0)) return;
    const ownerId = ids(column.owner);
    if (ownerId === null) return;
    const record = recordOf(entities, ownerId);
    const cell = cells[at]!;
    if (column.kind === "statement") {
      record.set(statementSignature(column.node.signature), { kind: "statement", statement: statementOf(cell, column.node.field) });
    } else if (column.kind === "identity") {
      record.set(column.node.signature, { kind: "object", id: ids(at) });
    } else if (column.node.kind === "scalarList") {
      if (cell.type !== "none" && cell.type !== "list")
        throw new GeoqlError("InvalidResponse", `${column.node.field}: a scalar list answers a list cell.`);
      record.set(column.node.signature, { kind: "scalarList", items: cell.type === "list" ? cell.items! : [] });
    } else {
      record.set(column.node.signature, { kind: "scalar", cell: cell.type === "none" ? null : cell });
    }
  });
  // A list field with no child on this page still reads as an empty list on its owner, a
  // projected field as no value.
  for (const child of plan.object.children) {
    if (recordOf(entities, selfId).has(child.signature)) continue;
    if (child.kind === "list") recordOf(entities, selfId).set(child.signature, { kind: "list", ids: [] });
    if (child.kind === "projected") recordOf(entities, selfId).set(child.signature, { kind: "cells", items: [] });
  }
}

/**
 * A projected plan's row (geo-db `layout.zig`): the owner's identity, the property, the value,
 * the cut mark (an int, `1` for a text cut at its prefix) and the statement, then a relation
 * target's fields, stored on the target's record (the value its identity). The row joins its
 * owner's `cells` under the field's signature, in the page's order.
 */
function readProjectedRow(plan: Plan, index: number, row: unknown, entities: Map<string, EntityRecord>) {
  if (!Array.isArray(row) || row.length !== plan.columns.length)
    throw new GeoqlError("InvalidResponse", `Plan ${index}: invalid row width.`);
  const cells = row.map(cellOf);
  const owner = identityOf(cells[0]!, `${plan.object.field} (plan ${index}, its owner)`);
  if (owner === null) throw new GeoqlError("InvalidResponse", `Plan ${index}: a cell without its owner.`);
  const property = propertyIdOf(cells[1]!);
  if (property === null) throw new GeoqlError("InvalidResponse", `Plan ${index}: a cell names its property.`);
  const value = cells[2]!.type === "none" ? null : cells[2]!;
  const mark = cells[3]!;
  const truncated = (mark.type === "int" || mark.valueType === "int") && Number(mark.value) === 1;
  const target = value ? entityIdOf(value) : null;
  const record = recordOf(entities, owner);
  const prior = record.get(plan.object.signature);
  const items = prior?.kind === "cells" ? [...prior.items] : [];
  items.push({ property, value, truncated, statement: statementOf(cells[4]!, plan.object.field), target });
  record.set(plan.object.signature, { kind: "cells", items });
  if (target === null) return;
  plan.columns.forEach((column, at) => {
    if (at < 5) return;
    // The target's own fields (owned by the value, column 2), or an object field's of it.
    const ownerId = column.owner === 2 ? target : identityOf(cells[column.owner]!, column.node.field);
    if (ownerId === null) return;
    const own = recordOf(entities, ownerId);
    const cell = cells[at]!;
    if (column.kind === "statement") {
      own.set(statementSignature(column.node.signature), { kind: "statement", statement: statementOf(cell, column.node.field) });
    } else if (column.kind === "identity") {
      own.set(column.node.signature, { kind: "object", id: identityOf(cell, column.node.field) });
    } else {
      own.set(column.node.signature, { kind: "scalar", cell: cell.type === "none" ? null : cell });
    }
  });
}

/** A card row: property, value, statement, entity (and the claim's property and value), under the row's entity. */
function readCardRow(
  plan: Plan,
  row: unknown,
  entities: Map<string, EntityRecord>,
  rootIds: string[],
  seenRoots: Set<string>,
) {
  if (!Array.isArray(row) || row.length !== plan.columns.length)
    throw new GeoqlError("InvalidResponse", `A card row carries ${plan.columns.length} cells.`);
  const cells = row.map(cellOf);
  const [property, value, statement, owner] = cells as [Cell, Cell, Cell, Cell];
  const propertyId = propertyIdOf(property);
  if (propertyId === null) throw new GeoqlError("InvalidResponse", "A card row names its property.");
  if (value.type === "none") throw new GeoqlError("InvalidResponse", "A card row carries a value.");
  const entity = identityOf(owner, "A card row's entity");
  if (entity === null) throw new GeoqlError("InvalidResponse", "A card row names its entity.");
  let claim: CardRow["claim"] = null;
  const named = plan.object.args.names === true;
  const counted = plan.object.args.perProperty !== undefined;
  const positioned = plan.object.args.positions === true || plan.object.args.statement !== undefined;
  // Columns: 4 base, 2 for claims, 2 for names, 1 for the count, 1 for positions; the width is the plan's.
  const claimed = plan.object.claims;
  let at = 4;
  if (claimed) {
    const [claimProperty, claimValue] = [cells[at]!, cells[at + 1]!];
    at += 2;
    claim = {
      property: claimProperty.type === "none" ? null : propertyIdOf(claimProperty),
      value: claimValue.type === "none" ? null : claimValue,
    };
    if (claimProperty.type !== "none" && claim.property === null)
      throw new GeoqlError("InvalidResponse", "A card row's claim names its property or none.");
  }
  let propertyName: string | null = null;
  let targetName: string | null = null;
  if (named) {
    propertyName = nameOf(cells[at]!, "property name");
    targetName = nameOf(cells[at + 1]!, "target name");
    at += 2;
  }
  let count: number | null = null;
  if (counted) {
    const cell = cells[at]!;
    at += 1;
    if (cell.type !== "none") {
      const n = cell.type === "int" || cell.valueType === "int" ? Number(cell.value) : NaN;
      if (!Number.isInteger(n) || n < 0) throw new GeoqlError("InvalidResponse", "A card row's count is an int or none.");
      count = n;
    }
  }
  let position: string | null = null;
  if (positioned) {
    position = nameOf(cells[at]!, "statement position");
  }
  if (!seenRoots.has(entity)) { seenRoots.add(entity); rootIds.push(entity); }
  const record = recordOf(entities, entity);
  const prior = record.get(CARD_SIGNATURE);
  const rows = prior?.kind === "card" ? [...prior.rows] : [];
  rows.push({
    property: propertyId,
    value,
    statement: statementOf(statement, propertyId),
    entity,
    claim,
    propertyName,
    targetName,
    count,
    ...(positioned ? { position } : {}),
  });
  record.set(CARD_SIGNATURE, { kind: "card", rows });
}

/** A name cell: text, or none for an unnamed entity or a target outside the request's scope. */
function nameOf(cell: Cell, what: string): string | null {
  if (cell.type === "none") return null;
  const text = textOf(cell);
  if (text === null) throw new GeoqlError("InvalidResponse", `A card row's ${what} is text or none.`);
  return text;
}

/** A property cell, an entity cell or a reference naming the property entity. */
export function propertyIdOf(cell: Cell): string | null {
  const id = cell.type === "property" || cell.type === "entity" || cell.valueType === "reference" ? cell.id : undefined;
  return typeof id === "string" && HEX32.test(id) ? id : null;
}

/** A statement column's cell: the statement's Space and id, or none where the value is missing. */
export function statementOf(cell: Cell, field: string): StatementCell | null {
  if (cell.type === "none") return null;
  if (cell.type !== "statement" || typeof cell.space !== "string" || !HEX32.test(cell.space) ||
      typeof cell.id !== "string" || !HEX32.test(cell.id))
    throw new GeoqlError("InvalidResponse", `${field}: a claims column answers a statement cell.`);
  return cell as StatementCell;
}

function recordOf(entities: Map<string, EntityRecord>, id: string): EntityRecord {
  let record = entities.get(id);
  if (!record) entities.set(id, record = new Map());
  return record;
}

/** One page of a response in the bridge's shape: its rows as cells, its width and cursor checked. */
export function onePage(record: Record<string, unknown>, columns: number, what: string): { rows: Cell[][]; cursor: string | null } {
  const pages = record.pages;
  const page: unknown = Array.isArray(pages) && pages.length === 1 ? pages[0] : undefined;
  if (!isRecord(page) || !Array.isArray(page.rows)) throw new GeoqlError("InvalidResponse", `${what} answers one page.`);
  const given: unknown[] = page.rows;
  if (page.columns !== columns && !(page.columns === 0 && given.length === 0))
    throw new GeoqlError("InvalidResponse", `${what} carries ${columns} columns, not ${String(page.columns)}.`);
  const cursor = page.cursor;
  if (cursor !== null && (typeof cursor !== "string" || !HEX_BYTES.test(cursor)))
    throw new GeoqlError("InvalidResponse", "Invalid GeoDB cursor.");
  if (record.complete !== (cursor === null)) throw new GeoqlError("InvalidResponse", "Invalid GeoDB completion.");
  const rows = given.map(row => {
    if (!Array.isArray(row) || row.length !== columns) throw new GeoqlError("InvalidResponse", `${what}: invalid row width.`);
    return row.map(cellOf);
  });
  return { rows, cursor };
}

/** The bridge's layout, when printed, names each plan's path and columns as the prepared layout does. */
export function checkLayout(prepared: AnyPrepared, layout: unknown): void {
  if (!Array.isArray(layout) || layout.length !== prepared.plans.length)
    throw new GeoqlError("InvalidResponse", "GeoDB laid the document out in another number of plans.");
  prepared.plans.forEach((plan, index) => {
    const printed = layout[index];
    const expectedPath = [prepared.rootName, ...plan.path];
    if (!isRecord(printed) || printed.plan !== index || !Array.isArray(printed.path) || !Array.isArray(printed.columns) ||
        printed.path.length !== expectedPath.length || printed.path.some((key, at) => key !== expectedPath[at]))
      throw new GeoqlError("InvalidResponse", `GeoDB laid plan ${index} out at another path.`);
    if (printed.columns.length !== plan.columns.length)
      throw new GeoqlError("InvalidResponse", `GeoDB laid plan ${index} out with ${printed.columns.length} columns.`);
    printed.columns.forEach((column, at) => {
      const expected = plan.columns[at]!;
      if (!isRecord(column) || column.kind !== expected.kind || column.key !== expected.node.key)
        throw new GeoqlError("InvalidResponse", `GeoDB laid plan ${index}, column ${at} out as another field.`);
    });
  });
}
