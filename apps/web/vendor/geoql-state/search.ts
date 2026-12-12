/**
 * A search page (docs/api/09; opcode 0x39): a hit's cells are the entity first and its score or
 * distance as a float second; after them, each read by its cell type and never by its position,
 * its matched or provenance statement (a statement cell), a hybrid page's final ordinal (an int),
 * and from wire_search revision 3 the matched statement's value (a value cell, recorded after the
 * statement) and its property (a property cell) when the page carries them; a `none` fills the
 * statement first, then the value. A page of three to six cells reads alike. Highlights beside a lexical page
 * name a hit's row and a byte range of its statement's text. The page comes in the bridge's
 * response shape (the host's `searchResponse`: rows of cells, a cursor, the reading, and the
 * highlights beside). A read, not stored; a hit whose matched value is a name stands named,
 * the rest are read through their cards or a fragment at the same reading.
 */
import { GeoqlError, HEX32, isRecord, type Cell } from "./cell";
import type { StatementCell } from "./fragment";
import { onePage, readEnvelope, statementOf, type SourceVersion } from "./reader";

export type SearchHit = {
  readonly entity: string;
  readonly score: number;
  /** A hybrid page's final ordinal; null on a lexical or vector page. */
  readonly ordinal: number | null;
  /** The matched statement's value (wire_search revision 3's cell); null on a page without it. */
  readonly value: Cell | null;
  /** The matched statement's property when the page carries it; null otherwise. */
  readonly property: string | null;
  readonly statement: StatementCell | null;
};

export type Highlight = { readonly row: number; readonly start: number; readonly end: number };

export type SearchPage = {
  readonly reading: string | null;
  readonly versions: readonly SourceVersion[];
  readonly hits: readonly SearchHit[];
  readonly highlights: readonly Highlight[];
  readonly cursor: string | null;
  readonly complete: boolean;
};

/** Reads a search page's hits; `readEnvelope`'s reading check is relaxed: a search page may carry none. */
export function readSearch(response: unknown, options: { readonly space?: string } = {}): SearchPage {
  if (!isRecord(response)) throw new GeoqlError("InvalidResponse", "Invalid GeoDB response.");
  const envelope = typeof response.reading === "string"
    ? readEnvelope(response, options.space)
    : { reading: null, versions: [] as SourceVersion[], record: response };
  const width = widthOf(envelope.record);
  const { rows, cursor } = onePage(envelope.record, width, "A search page");
  const hits = rows.map((cells): SearchHit => {
    const [entity, score] = cells as [Cell, Cell];
    if (entity.type !== "entity" || typeof entity.id !== "string" || !HEX32.test(entity.id))
      throw new GeoqlError("InvalidResponse", "A hit names its entity.");
    const scored = score.type === "float" ? Number(score.value) : Number.NaN;
    if (!Number.isFinite(scored)) throw new GeoqlError("InvalidResponse", "A hit's score is a float.");
    let ordinal: number | null = null;
    let value: Cell | null = null;
    let property: string | null = null;
    let statement: Cell | null = null;
    for (const cell of cells.slice(2)) {
      if (cell.type === "int" && typeof cell.value === "string" && ordinal === null) ordinal = Number(cell.value);
      else if (cell.type === "statement" && statement === null) statement = cell;
      else if (cell.type === "property" && typeof cell.id === "string" && HEX32.test(cell.id) && property === null) property = cell.id;
      else if (cell.type === "none" && statement === null) statement = cell;
      else if ((cell.type === "value" || cell.type === "entity" || cell.type === "none") && value === null) value = cell;
      else throw new GeoqlError("InvalidResponse", "A hit's cells after its score are its statement, an ordinal, a value and a property, each once.");
    }
    if (statement === null) throw new GeoqlError("InvalidResponse", "A hit names its statement (or none).");
    return { entity: entity.id, score: scored, ordinal, value, property, statement: statementOf(statement, "hit") };
  });
  const highlights = Array.isArray(envelope.record.highlights)
    ? envelope.record.highlights.map((item): Highlight => {
      if (!isRecord(item) || typeof item.row !== "number" || typeof item.start !== "number" || typeof item.end !== "number")
        throw new GeoqlError("InvalidResponse", "A highlight names a row and a byte range.");
      return { row: item.row, start: item.start, end: item.end };
    })
    : [];
  return { reading: envelope.reading, versions: envelope.versions, hits, highlights, cursor, complete: cursor === null };
}

function widthOf(record: Record<string, unknown>): number {
  const pages = record.pages;
  const page: unknown = Array.isArray(pages) ? pages[0] : undefined;
  const columns = isRecord(page) ? page.columns : undefined;
  if (columns === 0) return 3;
  if (typeof columns !== "number" || columns < 3 || columns > 6) throw new GeoqlError("InvalidResponse", "A search page's hits are three to six cells.");
  return columns;
}
