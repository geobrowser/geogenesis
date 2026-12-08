/**
 * One page of a screen as the bridge's `query` command takes it: the document on stdin, the
 * page's limit (the root's `first`: the wire page limit is the request's, the document's `first`
 * bounds the root within it, so the two are kept equal), and the continuation as flags.
 * `after` rides the request, never the document (03-queries.md §3 "its page ... after the
 * cursor"), and a continuation names the exact reading it continues (the bridge refuses `--after`
 * without `--reading`).
 */
import { GeoqlError, HEX32, HEX_BYTES } from "./cell";
import { MAX_FIRST, type AnyPrepared } from "./prepare";
import { bindVariables, writeDocument, type Variables } from "./writer";

export type PageRequest = {
  readonly space: string;
  readonly variables?: Variables;
  /** The previous page's cursor; the first page names none. */
  readonly after?: string | null;
  /** The reading every page of the screen continues at; a continuation requires it. */
  readonly reading?: string | null;
  /**
   * The wire page's limit where the document names none: a card (an `entity` root with no
   * selection) is paged by the request's page alone, its document carrying no `first`.
   */
  readonly pageSize?: number;
};

/** Statements a card page carries unless the request says otherwise. */
export const CARD_PAGE_SIZE = 128;

export type BridgeRequest = {
  /** The inline-mode document, for the command's stdin. */
  readonly document: string;
  readonly limit: number;
  /** The command's arguments after the connection flags (`--host`, `--port`, `--node-pin`). */
  readonly args: readonly string[];
  readonly after: string | null;
  readonly reading: string | null;
};

export function pageRequest(prepared: AnyPrepared, request: PageRequest): BridgeRequest {
  if (!HEX32.test(request.space)) throw new GeoqlError("InvalidRequest", "Invalid Space id.");
  const after = request.after ?? null;
  const reading = request.reading ?? null;
  if (after !== null && reading === null)
    throw new GeoqlError("InvalidRequest", "A continuation requires its exact reading.");
  for (const [name, value] of [["cursor", after], ["reading", reading]] as const)
    if (value !== null && (value.length > 65536 || !HEX_BYTES.test(value)))
      throw new GeoqlError("InvalidRequest", `Invalid ${name}.`);
  const limit = pageLimit(prepared, request.variables, request.pageSize);
  const args = ["query", "--space", request.space, "--limit", String(limit)];
  if (after !== null) args.push("--after", after);
  if (reading !== null) args.push("--reading", reading);
  const document = writeDocument(prepared, { mode: "inline", ...(request.variables ? { variables: request.variables } : {}) });
  return { document, limit, args, after, reading };
}

/**
 * The wire page's limit: the root's bound `first`; a card's the request's `pageSize` (else
 * `CARD_PAGE_SIZE`), since its document carries none; one for an `entity` root with a selection.
 */
export function pageLimit(prepared: AnyPrepared, variables?: Variables, pageSize?: number): number {
  const first = prepared.root.args.first;
  if (!first) {
    if (!prepared.card) return 1;
    const value = pageSize ?? CARD_PAGE_SIZE;
    if (!Number.isInteger(value) || value < 1 || value > MAX_FIRST)
      throw new GeoqlError("InvalidRequest", `A card's page size is 1..${MAX_FIRST}.`);
    return value;
  }
  const value = "literal" in first ? first.literal : bindVariables(prepared, variables).get(first.variable);
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_FIRST)
    throw new GeoqlError("InvalidRequest", `The root's first must bind to 1..${MAX_FIRST}.`);
  return value;
}
