/**
 * The ZON document GeoQL parses (geo-db `docs/api/03-queries.md` §3; the vectors in
 * `tests/vectors/frontends/`), written from a prepared screen. Deterministic: one line, fields by
 * wire key, arguments in a fixed order (`type`, `id`, `first`, `order`, `where`, `claims`), a
 * `where`'s terms by property and comparisons by operator, variables by name.
 *
 * Two modes. `inline` (the default) substitutes every `$variable` with its bound value, so the
 * document stands alone and today's bridge, which carries no request parameters, can send it.
 * `declared` writes the grammar's `.variables` block and `.{ .variable = "x" }` references, with
 * `params()` giving the request's parameter slots in bytewise name order for a transport that
 * carries them.
 */
import type { Literal } from "./fragment";
import { PrepareError, type AnyPrepared, type Node, type Resolved, type Variable } from "./prepare";

export type Variables = { readonly [name: string]: Literal | undefined };

export type WriteOptions = {
  readonly mode?: "inline" | "declared";
  readonly variables?: Variables;
};

export type Param = { readonly name: string; readonly kind: "id" | "int" | "text" | "bool"; readonly value: Literal };

/**
 * Every variable's value for one request: the given value, else the default; a nullable
 * variable with neither stays missing (`undefined`), so its argument is omitted and the store's
 * default applies. A required variable with neither is refused before any request.
 */
export function bindVariables(prepared: AnyPrepared, variables: Variables = {}): Map<string, Literal | undefined> {
  const bound = new Map<string, Literal | undefined>();
  for (const name of Object.keys(variables))
    if (!prepared.variables.some(v => v.name === name))
      throw new PrepareError(`Variable ${name} is not declared by ${prepared.name}.`);
  for (const v of prepared.variables) {
    const given = variables[v.name];
    if (given !== undefined) {
      checkValue(v, given);
      bound.set(v.name, given);
    } else if (v.default !== undefined) bound.set(v.name, v.default);
    else if (v.type.endsWith("!")) throw new PrepareError(`Variable ${v.name} (${v.type}) needs a value.`);
    else bound.set(v.name, undefined);
  }
  return bound;
}

function checkValue(v: Variable, value: Literal) {
  const named = v.type.replace(/!$/, "");
  if (value === null) {
    if (v.type.endsWith("!")) throw new PrepareError(`Variable ${v.name} (${v.type}) takes no null.`);
    return;
  }
  const holds =
    named === "ID" ? typeof value === "string" && /^[0-9a-f]{32}$/.test(value)
    : named === "Int" ? typeof value === "number" && Number.isInteger(value)
    : named === "String" ? typeof value === "string"
    : typeof value === "boolean";
  if (!holds) throw new PrepareError(`Variable ${v.name}: ${JSON.stringify(value)} is no ${named}.`);
}

/** The request's parameter slots, one a variable in bytewise name order (`<name>.params` vectors). */
export function params(prepared: AnyPrepared, variables: Variables = {}): Param[] {
  const bound = bindVariables(prepared, variables);
  return prepared.variables.flatMap(v => {
    const value = bound.get(v.name);
    if (value === undefined) return [];
    const named = v.type.replace(/!$/, "");
    const kind = named === "ID" ? "id" : named === "Int" ? "int" : named === "String" ? "text" : "bool";
    return [{ name: v.name, kind, value } as Param];
  });
}

export function writeDocument(prepared: AnyPrepared, options: WriteOptions = {}): string {
  const mode = options.mode ?? "inline";
  const bound = mode === "inline" ? bindVariables(prepared, options.variables) : null;
  const parts = [`.version = 1`, `.name = ${literal(prepared.name)}`];
  if (mode === "declared" && prepared.variables.length)
    parts.push(`.variables = .{ ${prepared.variables.map(writeVariable).join(", ")} }`);
  parts.push(`.select = .{ ${writeNode(prepared.root, bound)} }`);
  return `.{ ${parts.join(", ")} }`;
}

function writeVariable(v: Variable): string {
  const members = [`.type = ${literal(v.type)}`];
  if (v.default !== undefined) members.push(`.default = ${literal(v.default)}`);
  return `.${v.name} = .{ ${members.join(", ")} }`;
}

type Bound = Map<string, Literal | undefined> | null;

function writeNode(node: Node, bound: Bound): string {
  const members = [`.field = ${literal(node.field)}`];
  const args: string[] = [];
  const arg = (name: string, value: Resolved | undefined) => {
    if (!value) return;
    const text = writeInput(value, bound);
    if (text !== null) args.push(`.${name} = ${text}`);
  };
  arg("type", node.args.type);
  if (node.args.types) args.push(`.types = .{ ${node.args.types.map(literal).join(", ")} }`);
  if (node.args.align) args.push(".align = true");
  arg("id", node.args.id);
  if (node.args.ids) args.push(`.ids = .{ ${node.args.ids.map(literal).join(", ")} }`);
  arg("first", node.args.first);
  if (node.args.order) {
    const order = [`.field = ${literal(node.args.order.field)}`];
    if (node.args.order.direction === "desc") order.push(".direction = .desc");
    args.push(`.order = .{ ${order.join(", ")} }`);
  }
  if (node.args.position) args.push(".order = .position");
  if (node.args.connection) args.push(".connection = true");
  if (node.args.inverse) args.push(".inverse = true");
  if (node.args.fromPath) args.push(`.properties = .{ .from = ${literal(node.args.fromPath.join("."))} }`);
  if (node.args.where) {
    const terms = node.args.where.map(term => {
      const comparisons = term.comparisons.map(({ op, operands }) => {
        const texts = operands.map(operand => writeInput(operand, bound));
        if (texts.some(text => text === null))
          throw new PrepareError(`where.${term.field}.${op}: a comparison's variable needs a value.`);
        return op === "in" || op === "not_in" ? `.${op} = .{ ${texts.join(", ")} }` : `.${op} = ${texts[0]}`;
      });
      return `${key(term.field)} = .{ ${comparisons.join(", ")} }`;
    });
    args.push(`.where = .{ ${terms.join(", ")} }`);
  }
  arg("backlinks", node.args.backlinks);
  if (node.args.names) args.push(".names = true");
  if (node.args.declared === false) args.push(".declared = false");
  arg("per_property", node.args.perProperty);
  if (node.args.positions) args.push(".positions = true");
  arg("statement", node.args.statement);
  if (node.claims) args.push(".claims = true");
  if (args.length) members.push(`.args = .{ ${args.join(", ")} }`);
  if (node.children.length)
    members.push(`.select = .{ ${node.children.map(child => writeNode(child, bound)).join(", ")} }`);
  return `.${node.key} = .{ ${members.join(", ")} }`;
}

/** A ZON object key: an identifier as is, anything else (a hex id opening with a digit) in `@"..."`. */
export function key(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? `.${name}` : `.@${JSON.stringify(name)}`;
}

/** An argument's text; null for a missing nullable variable, whose argument is left absent. */
function writeInput(value: Resolved, bound: Bound): string | null {
  if ("literal" in value) return literal(value.literal);
  if (!bound) return `.{ .variable = ${literal(value.variable)} }`;
  const resolved = bound.get(value.variable);
  return resolved === undefined ? null : literal(resolved);
}

/**
 * A ZON literal: strings quoted with JSON's escapes (a hex id, a name, a text operand), integers
 * as digits, other finite numbers in their shortest decimal form (a `Decimal` operand), booleans, null.
 */
export function literal(value: Literal): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new PrepareError(`${value} is no literal.`);
    if (Number.isInteger(value)) return String(value);
    const text = String(value);
    if (/e/i.test(text)) throw new PrepareError(`${value}: a decimal literal is written in plain notation.`);
    return text;
  }
  return String(value);
}
