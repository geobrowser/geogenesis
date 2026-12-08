/**
 * `DiffRange` (opcode 0x32; docs/api/07 §2, 10 §4): a Space's net change between two sealed
 * versions, `1 <= from < to`, the diff template's six columns a row (the entity, the property,
 * the value, the sign, the version and the statement), its reading the Space at `to`. Today the
 * node answers the change whole in one page (a change past `first` refused
 * `ResourceExhausted`); DR-147 pages it by cursor, so the reader carries a cursor: `complete`
 * when the page has none, `after` the cursor the request continued from. A read, not stored.
 */
import { GeoqlError, HEX32, HEX_BYTES, type Cell } from "./cell";
import type { StatementCell } from "./fragment";
import { onePage, propertyIdOf, readEnvelope, statementOf, type SourceVersion } from "./reader";

export const DIFF_COLUMNS = 6;

export type DiffRequest = {
  readonly space: string;
  readonly from: number;
  readonly to: number;
  /** The rows a page may hold, `1..4096`; a change past it is refused by a node that pages nothing. */
  readonly first: number;
  /** The previous page's cursor once the node pages a diff (DR-147); a first page names none. */
  readonly after?: string | null;
};

export type DiffRow = {
  readonly entity: string;
  readonly property: string;
  readonly value: Cell;
  /** `1` added, `-1` removed. */
  readonly sign: 1 | -1;
  readonly version: number;
  readonly statement: StatementCell | null;
};

export type DiffPage = {
  readonly reading: string;
  readonly versions: readonly SourceVersion[];
  readonly rows: readonly DiffRow[];
  /** The next page's cursor, null when the change is whole in this page. */
  readonly cursor: string | null;
  readonly complete: boolean;
  /** The cursor this page continued from, null for a first page. */
  readonly after: string | null;
};

export function diffRequest(request: DiffRequest): DiffRequest {
  if (!HEX32.test(request.space)) throw new GeoqlError("InvalidRequest", "Invalid Space id.");
  if (!Number.isInteger(request.from) || request.from < 0 || request.from > 0xffffffff)
    throw new GeoqlError("InvalidRequest", "A diff's from is 0 (branch base link) or a sealed version's sequence.");
  if (!Number.isInteger(request.to) || request.to < 1 || request.to > 0xffffffff)
    throw new GeoqlError("InvalidRequest", "A diff's to is a sealed version's sequence.");
  if (request.from >= request.to) throw new GeoqlError("InvalidRequest", "A diff reads from an older version to a newer one.");
  if (!Number.isInteger(request.first) || request.first < 1 || request.first > 4096)
    throw new GeoqlError("InvalidRequest", "A diff holds 1 to 4,096 rows a page.");
  if (request.after != null && (request.after.length > 65536 || !HEX_BYTES.test(request.after)))
    throw new GeoqlError("InvalidRequest", "Invalid cursor.");
  return request;
}

export function readDiff(response: unknown, options: { readonly space?: string; readonly after?: string | null } = {}): DiffPage {
  const { reading, versions, record } = readEnvelope(response, options.space);
  const { rows, cursor } = onePage(record, DIFF_COLUMNS, "A diff");
  const after = options.after ?? null;
  if (after !== null && cursor === after) throw new GeoqlError("InvalidResponse", "GeoDB repeated a page cursor.");
  return {
    reading,
    versions,
    rows: rows.map((cells): DiffRow => {
      const [entity, property, value, sign, version, statement] = cells as [Cell, Cell, Cell, Cell, Cell, Cell];
      if (entity.type !== "entity" || typeof entity.id !== "string" || !HEX32.test(entity.id))
        throw new GeoqlError("InvalidResponse", "A diff row names its entity.");
      const propertyId = propertyIdOf(property);
      if (propertyId === null) throw new GeoqlError("InvalidResponse", "A diff row names its property.");
      if (sign.type !== "int" || (sign.value !== "1" && sign.value !== "-1"))
        throw new GeoqlError("InvalidResponse", "A diff row's sign is 1 or -1.");
      if (version.type !== "int" || typeof version.value !== "string" || !/^\d+$/.test(version.value))
        throw new GeoqlError("InvalidResponse", "A diff row names its version.");
      return {
        entity: entity.id,
        property: propertyId,
        value,
        sign: sign.value === "1" ? 1 : -1,
        version: Number(version.value),
        statement: statementOf(statement, propertyId),
      };
    }),
    cursor,
    complete: cursor === null,
    after,
  };
}
