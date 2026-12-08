/**
 * `ListVersions` (opcode 0x3A; docs/api/10 §4, revision 7): a Space's sealed versions newest
 * first, eight cells a row (`version_seq` int, `VersionId` bytes, `timestamp_ns` int, the sealing
 * `EditId` entity, the base Space entity and version int or none twice, the authors as a list of
 * entity cells, the label bytes or none), one page a request, its cursor the oldest row's
 * `version_seq` (four bytes) when older versions remain. Here a listing is a root connection of a
 * screen: its ids the version ids, each row a record under `VERSION_SIGNATURE`, paged by `before`.
 */
import { GeoqlError, HEX32, type Cell } from "./cell";
import { onePage, readEnvelope, type Delta, type EntityRecord } from "./reader";

export const LIST_VERSIONS_COLUMNS = 9;
export const VERSION_SIGNATURE = "*version";

export type VersionsRequest = {
  readonly space: string;
  /** Versions a page, `1..4096`. */
  readonly first: number;
  /** The listing's cursor: the `version_seq` below which the next page lists; absent for the newest. */
  readonly before?: number | null;
  /** A reading an earlier answer carried, to list as of its pin; absent for the sealed head. */
  readonly reading?: string | null;
};

export type VersionRow = {
  readonly versionSeq: number;
  /** 64 hex digits. */
  readonly versionId: string;
  /** Nanoseconds since the epoch, as decimal text (past 2^53). */
  readonly timestampNs: string;
  readonly editId: string;
  readonly base: { readonly space: string; readonly version: number } | null;
  readonly authors: readonly string[];
  /** The seal's label bytes as hex, or null. */
  readonly label: string | null;
  /** The version's reading as hex (wire_payload revision 13): the one-slot pin that opens the Space at this sealed version. */
  readonly reading: string;
};

export function versionsRequest(request: VersionsRequest): VersionsRequest {
  if (!HEX32.test(request.space)) throw new GeoqlError("InvalidRequest", "Invalid Space id.");
  if (!Number.isInteger(request.first) || request.first < 1 || request.first > 4096)
    throw new GeoqlError("InvalidRequest", "A listing takes 1 to 4,096 versions a page.");
  if (request.before != null && (!Number.isInteger(request.before) || request.before < 1 || request.before > 0xffffffff))
    throw new GeoqlError("InvalidRequest", "A listing's cursor is a version sequence.");
  return request;
}

/** The listing's cursor, four little-endian bytes of the oldest `version_seq`, as the page carries it. */
export function versionCursor(cursor: string | null): number | null {
  if (cursor === null) return null;
  if (!/^[0-9a-f]{8}$/.test(cursor)) throw new GeoqlError("InvalidResponse", "A versions cursor is four bytes.");
  const bytes = cursor.match(/../g)!.map(pair => parseInt(pair, 16));
  return (bytes[0]! | (bytes[1]! << 8) | (bytes[2]! << 16)) + bytes[3]! * 0x1000000;
}

export function cursorHex(versionSeq: number): string {
  return [0, 8, 16, 24].map(shift => (Math.floor(versionSeq / 2 ** shift) & 0xff).toString(16).padStart(2, "0")).join("");
}

/**
 * A `ListVersions` page read into a `Delta` whose root ids are the version ids (newest first) and
 * whose records hold one `VersionRow` each; `after` is the request's `before` as the page cursor hex.
 */
export function readVersions(response: unknown, options: { readonly before?: number | null; readonly space?: string } = {}): Delta {
  const { reading, versions, record } = readEnvelope(response, options.space);
  const { rows, cursor } = onePage(record, LIST_VERSIONS_COLUMNS, "A versions listing");
  const entities = new Map<string, EntityRecord>();
  const rootIds: string[] = [];
  let last = Number.POSITIVE_INFINITY;
  for (const cells of rows) {
    const row = versionRow(cells);
    if (row.versionSeq >= last) throw new GeoqlError("InvalidResponse", "Versions list newest first, each once.");
    last = row.versionSeq;
    rootIds.push(row.versionId);
    entities.set(row.versionId, new Map([[VERSION_SIGNATURE, { kind: "version", row }]]));
  }
  const next = versionCursor(cursor);
  if (next !== null && next !== last) throw new GeoqlError("InvalidResponse", "A versions cursor is the oldest row's sequence.");
  const before = options.before ?? null;
  return { reading, versions, cursor, complete: cursor === null, after: before === null ? null : cursorHex(before), rootIds, entities };
}

function readingOf(cell: Cell): string {
  const hex = bytesHexOf(cell, "reading");
  if (hex.length === 0 || hex.length > 131072) throw new GeoqlError("InvalidResponse", "reading: a pin's bytes.");
  return hex;
}

function intOf(cell: Cell, what: string): number {
  if (cell.type !== "int" || typeof cell.value !== "string" || !/^-?\d+$/.test(cell.value))
    throw new GeoqlError("InvalidResponse", `${what}: an int cell.`);
  const n = Number(cell.value);
  if (!Number.isSafeInteger(n)) throw new GeoqlError("InvalidResponse", `${what}: past the safe integers.`);
  return n;
}

function bytesHexOf(cell: Cell, what: string): string {
  if (cell.type !== "value" || cell.valueType !== "bytes" || typeof cell.hex !== "string" || !/^(?:[0-9a-f]{2})*$/.test(cell.hex))
    throw new GeoqlError("InvalidResponse", `${what}: a bytes cell.`);
  return cell.hex;
}

function entityOf(cell: Cell, what: string): string {
  if (cell.type !== "entity" || typeof cell.id !== "string" || !HEX32.test(cell.id))
    throw new GeoqlError("InvalidResponse", `${what}: an entity cell.`);
  return cell.id;
}

export function versionRow(cells: readonly Cell[]): VersionRow {
  const [seq, id, stamp, edit, baseSpace, baseVersion, authors, label, reading] = cells as [Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell];
  const versionId = bytesHexOf(id, "version id");
  if (versionId.length !== 64) throw new GeoqlError("InvalidResponse", "A version id is thirty-two bytes.");
  if (stamp.type !== "int" || typeof stamp.value !== "string" || !/^\d+$/.test(stamp.value))
    throw new GeoqlError("InvalidResponse", "timestamp_ns: an int cell.");
  if ((baseSpace.type === "none") !== (baseVersion.type === "none"))
    throw new GeoqlError("InvalidResponse", "A base names its Space and version together, or none twice.");
  if (authors.type !== "list" || !Array.isArray(authors.items))
    throw new GeoqlError("InvalidResponse", "authors: a list cell.");
  return {
    versionSeq: intOf(seq, "version_seq"),
    versionId,
    timestampNs: stamp.value,
    editId: entityOf(edit, "edit id"),
    base: baseSpace.type === "none" ? null : { space: entityOf(baseSpace, "base space"), version: intOf(baseVersion, "base version") },
    authors: authors.items.map(item => entityOf(item, "author")),
    label: label.type === "none" ? null : bytesHexOf(label, "label"),
    reading: readingOf(reading),
  };
}
