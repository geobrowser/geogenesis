/**
 * Preparation: a screen's root and its spreads expanded into one merged selection tree, each
 * fragment specialized by its spread arguments (zon-query.md "Fragment parameters and lexical
 * scope"), compatible fields merged (same field, same canonical arguments; objects union their
 * children; `claims` is the union too, the statement column serving every reader of the field),
 * wire response keys assigned so that bytewise key order is index order (`f00`, `f01`, ...: the
 * store orders a plan's columns by response key), and the layout computed as the store computes
 * it (`frontends/geoql/layout.zig`: the root's plan, then one a list field in a pre-order walk of
 * the key-ordered fields; a plan's columns the parent's identity, the object's identity, its
 * scalars in key order each followed by its statement where `claims` asks, then each object
 * field's identity (and statement) and columns depth first). Pure: no network, no store.
 *
 * The card form (docs/api/03 §1.1, the `entity-all` vector): an `entity` root with no selection
 * is the entity's card, every active statement a row of one plan whose columns are the property,
 * the value, the statement (its Space inside) and the entity (the card's own, or a backlink's
 * referrer under `.args.backlinks`), then with `.args.claims` each claim's qualifier property and
 * value; paged by the request's page like any root.
 *
 * Authored names survive in bindings: for the root and for every fragment specialization, each
 * authored name's field signature, so a projection reads its own names out of a store keyed by
 * (entity, signature) whatever wire key the writer gave the field.
 */
import type {
  AnyFragment, Entity, Input, Literal, Operand, Operator, Order, Parameter, Selection, SpreadSite, TypeRef,
  VariableRef, Where,
} from "./fragment";
import { checkWhere, fragmentOf, OPERATORS, orderOf, spreadArgs } from "./fragment";

/** The most rows a wire page carries (`format/wire/query.zig` `max_page_rows`), the top-k bound too (`bounds.zig` `MAX_TOPK_LIMIT`). */
export const MAX_FIRST = 4096;
/** A card keeps at most this many statements per property (`per_property`). */
export const MAX_PER_PROPERTY = 128;
/** Native `entity.args.ids` input bound (geo-db `frontends/geoql/bind.zig`). */
export const MAX_CARD_IDS = 32;
/** The most plans a document lowers to (`layout.zig` `max_plans`). */
export const MAX_PLANS = 16;
/** The most columns one plan's rows carry: `src/query/plan/bounds.zig` line 31, `MAX_PROJECT_COLS: u8 = 64`. */
export const MAX_COLUMNS = 64;
/** Two zero-padded digits a key: `f00`..`f99`. */
const MAX_FIELDS = 100;

/** The store key an entity's card rows live under. */
export const CARD_SIGNATURE = "*card";

/** A projected plan's columns after the parent's identity (geo-db `layout.zig` `projected_fixed`): then a relation target's fields. */
export const PROJECTED_COLUMNS = ["property", "value", "truncated", "statement"] as const;
/** The field a projected cells field reads under in the document. */
export const PROJECTED_FIELD = "*";

/** The card plan's columns (`entity-all.layout`: property:0 value:0 statement:0 identity:0), then the claim columns. */
export const CARD_COLUMNS = ["property", "value", "statement", "entity"] as const;
export const CLAIM_COLUMNS = ["claimProperty", "claimValue"] as const;

/** An argument after lexical substitution: a literal, or one of the screen's variables. */
export type Resolved = { readonly literal: Literal } | { readonly variable: string };

export type NodeKind = "scalar" | "scalarList" | "object" | "list" | "projected";

/** One `where` term after substitution: a property, its comparisons in operator order, each its operands. */
export type Term = {
  readonly field: string;
  readonly comparisons: readonly { readonly op: Operator; readonly operands: readonly Resolved[] }[];
};

export type NodeArgs = {
  type?: Resolved;
  /** Multiple types unioned under an `entities` root (`typeset`, geo-db ISS-577-185). */
  types?: readonly string[];
  /** Enable ontology alignment (`SubtypeOf` / `SubPropertyOf` / `Equivalent*`) on an `entities` or `entity` root. */
  align?: boolean;
  id?: Resolved;
  ids?: readonly string[];
  first?: Resolved;
  order?: { readonly field: string; readonly direction: "asc" | "desc" };
  where?: readonly Term[];
  /** The card's inward references, at most this many (`entity` root, no selection). */
  backlinks?: Resolved;
  /** The card's display names beside each row (`entity` root, no selection). */
  names?: boolean;
  /** The schema roots' observed form: what the Space's statements use (`types`, `properties`). */
  declared?: boolean;
  /** The card keeps at most this many statements per property and counts each property's. */
  perProperty?: Resolved;
  /** The card includes each statement's native position string (text or none, `geo-db` 03 §1.1). */
  positions?: boolean;
  /** Single-statement card lookup by StatementId (automatically includes native `position`, `geo-db` ISS-580-435). */
  statement?: Resolved;
  /** A relation list read one parent at a time in position order, and paged per parent (geo-db 10.26 U3, U2). */
  position?: boolean;
  connection?: boolean;
  /** A relation list read backwards (geo-db 10.26 U7). */
  inverse?: boolean;
  /** A projected cells field's properties: the list field reading this property id, the nearest of its ancestors' (U7). */
  from?: string;
  /** That list's wire keys from the root's selection down, the `from` path the document names. */
  fromPath?: readonly string[];
};

/** One field of the merged selection tree: its wire key, what it reads, its children by key. */
export type Node = {
  key: string;
  field: string;
  kind: NodeKind;
  args: NodeArgs;
  /** Whether any reader of the field asked for its statement beside it (a card root: its claims). */
  claims: boolean;
  /** `field` and its canonical arguments: the store key a value lives under on its entity. */
  signature: string;
  children: Node[];
};

export type Variable = Parameter & { readonly name: string };

export type FieldBinding = {
  readonly signature: string;
  readonly kind: NodeKind;
  /** Whether this reader asked for the statement: its projection is then `{ value, statement }`. */
  readonly claims: boolean;
  readonly select?: SelectionBinding;
};
export type SelectionBinding = {
  readonly fields: Map<string, FieldBinding>;
  readonly spreads: { readonly fragment: string; readonly args: string }[];
};

export type ColumnKind = "identity" | "value" | "statement" | "property";
export type Column = {
  readonly node: Node;
  readonly kind: ColumnKind;
  /** The index, in the same row, of the identity column of the object this column belongs to. */
  readonly owner: number;
};
export type Plan = {
  readonly object: Node;
  /** The object node whose rows this list plan's rows group under; null at the root. */
  readonly parent: Node | null;
  readonly upstream: number | null;
  readonly path: readonly string[];
  readonly columns: readonly Column[];
  /** The card form: rows of statements, read by `CARD_COLUMNS` rather than by field. */
  readonly card: boolean;
  /** A projected cells field's plan (geo-db 10.26 U7): a row a value of its parent's cells, `PROJECTED_COLUMNS` then the target's fields. */
  readonly projected?: boolean;
};

export type Prepared<S extends Selection = Selection, Sp extends readonly SpreadSite[] = readonly SpreadSite[]> = {
  readonly name: string;
  readonly root: Node;
  readonly rootName: string;
  /** The screen's variables in bytewise name order: the request's parameter slots. */
  readonly variables: readonly Variable[];
  readonly plans: readonly Plan[];
  readonly bindings: {
    readonly root: SelectionBinding;
    readonly fragments: Map<string, Map<string, SelectionBinding>>;
  };
  /** The card form: the root is an entity with no selection; its rows land under `CARD_SIGNATURE`. */
  readonly card: boolean;
  /** Phantom: the root's projection type, `Entity<S, Sp>`; never set at run time. */
  readonly __root?: Entity<S, Sp>;
};

/** A prepared screen without its projection type: what the writer, reader and store take. */
export type AnyPrepared = Omit<Prepared, "__root">;

export type RootField = "entities" | "types" | "properties" | "entity";

export type RootArgs = {
  readonly type?: Input<string>;
  readonly id?: Input<string>;
  /** Batch cards: 1..32 literal entity IDs; no selection, id, backlinks or perProperty. */
  readonly ids?: readonly string[];
  readonly first?: Input<number>;
  readonly order?: Order | string;
  readonly where?: Where;
  /** A card's inward references, at most this many (an entity root with no selection). */
  readonly backlinks?: Input<number>;
  /** A card's names: each row's property name and target name (`sys.Name` at the card's reading, none outside scope). */
  readonly names?: boolean;
  /** `false` reads the schema roots' observed form: the types and properties the Space's statements use, with their usage figures. */
  readonly declared?: boolean;
  /** A card keeps at most this many statements per property (1..128) and adds each property's statement count. */
  readonly perProperty?: Input<number>;
  /** A card's native statement positions: each row's position string or none (`geo-db` 03 §1.1). */
  readonly positions?: boolean;
  /** Single-statement card lookup by StatementId (returns 1 row with its native `position`, `geo-db` ISS-580-435). */
  readonly statement?: Input<string>;
  /** A card's claims: each statement's qualifier property and value beside it. */
  readonly claims?: boolean;
  /** Multiple types unioned under an `entities` root (geo-db ISS-577-185). */
  readonly types?: readonly string[];
  /** Enable ontology alignment (`geo.subtypeOf` / `geo.subPropertyOf`) on `entities` or `entity`. */
  readonly align?: boolean;
};

export type ScreenDefinition<S extends Selection = Selection, Sp extends readonly SpreadSite[] = readonly SpreadSite[]> = {
  readonly name: string;
  readonly variables?: { readonly [name: string]: Parameter };
  readonly root: {
    readonly name?: string;
    readonly field: RootField;
    readonly args?: RootArgs;
    readonly select: S;
    readonly spreads?: Sp;
  };
};

export class PrepareError extends Error {}

type Scope = {
  readonly kind: "root" | "fragment";
  readonly parameters: ReadonlyMap<string, Resolved>;
};

type Resolver = (input: Input<Literal>, scope: Scope, what: string) => Resolved;

type Merged = Map<string, { node: Node; children: Merged }>;

export function prepare<S extends Selection, const Sp extends readonly SpreadSite[] = readonly []>(
  definition: ScreenDefinition<S, Sp>,
): Prepared<S, Sp> {
  const variables = Object.entries(definition.variables ?? {})
    .map(([name, parameter]) => ({ name, ...parameter }))
    .sort((a, b) => compare(a.name, b.name));
  for (const v of variables) checkDefault(v, `variable ${v.name}`);
  const variableNames = new Set(variables.map(v => v.name));
  const fragments = new Map<string, Map<string, SelectionBinding>>();
  const rootName = definition.root.name ?? "rows";
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(rootName) || rootName.startsWith("__"))
    throw new PrepareError(`Invalid root name "${rootName}".`);
  const rootScope: Scope = { kind: "root", parameters: new Map() };
  const used = new Set<string>();
  const resolver: Resolver = (input, scope, what) => resolve(input, scope, variableNames, used, what);

  const rootArgs: NodeArgs = {};
  const given = definition.root.args ?? {};
  const field = definition.root.field;
  const card = field === "entity" && !Object.keys(definition.root.select).length && !(definition.root.spreads ?? []).length;
  if (given.type !== undefined) rootArgs.type = resolver(given.type, rootScope, "the root's type");
  if (given.types !== undefined) {
    if (field !== "entities" || given.type !== undefined)
      throw new PrepareError("types belongs to an entities root without type.");
    if (!Array.isArray(given.types) || given.types.length < 1 || given.types.length > 32)
      throw new PrepareError("An entities root takes 1 to 32 types.");
    for (const t of given.types) checkLiteral(t, "ID!", "entities types");
    rootArgs.types = [...new Set(given.types)].sort(compare);
  }
  if (given.align === true) rootArgs.align = true;
  if (given.id !== undefined) rootArgs.id = resolver(given.id, rootScope, "the root's id");
  if (given.ids !== undefined) {
    if (
      !card ||
      given.id !== undefined ||
      given.backlinks !== undefined ||
      given.perProperty !== undefined ||
      given.positions !== undefined
    )
      throw new PrepareError("ids belongs to batch cards only, without id, backlinks, per_property or positions.");
    if (!Array.isArray(given.ids) || given.ids.length < 1 || given.ids.length > MAX_CARD_IDS)
      throw new PrepareError(`A batch card takes 1 to ${MAX_CARD_IDS} ids.`);
    for (const id of given.ids) checkLiteral(id, "ID!", "card ids");
    rootArgs.ids = [...new Set(given.ids)].sort(compare);
  }
  if (given.first !== undefined) rootArgs.first = resolver(given.first, rootScope, "the root's first");
  if (given.backlinks !== undefined) rootArgs.backlinks = resolver(given.backlinks, rootScope, "the root's backlinks");
  if (given.names !== undefined) rootArgs.names = given.names;
  if (given.declared !== undefined) {
    if (field !== "types" && field !== "properties") throw new PrepareError("Only a schema root takes declared.");
    rootArgs.declared = given.declared;
  }
  if (given.perProperty !== undefined) rootArgs.perProperty = resolver(given.perProperty, rootScope, "the root's per_property");
  if (given.positions !== undefined) rootArgs.positions = given.positions;
  if (given.statement !== undefined) {
    if (
      !card ||
      given.id !== undefined ||
      given.ids !== undefined ||
      given.claims !== undefined ||
      given.backlinks !== undefined ||
      given.names !== undefined ||
      given.perProperty !== undefined ||
      given.positions !== undefined
    )
      throw new PrepareError("statement belongs to a single-statement card without id, ids, claims, backlinks, names, per_property or positions.");
    rootArgs.statement = resolver(given.statement, rootScope, "the root's statement");
  }
  windowArgs(rootArgs, given.order, given.where, rootScope, resolver, "the root");
  if (field === "entities" && rootArgs.type === undefined && rootArgs.types === undefined)
    throw new PrepareError("An entities root names its type.");
  if (field !== "entities" && (rootArgs.type !== undefined || rootArgs.types !== undefined))
    throw new PrepareError(`A ${field} root takes no type.`);
  if (field === "entity") {
    if (rootArgs.id === undefined && rootArgs.ids === undefined && rootArgs.statement === undefined)
      throw new PrepareError("An entity root names its id.");
    if (rootArgs.order || rootArgs.where)
      throw new PrepareError("An entity root is one object: no order or where.");
    // The node refuses `first` on an entity root (`MalformedRequest`): a card is paged by the
    // wire request's page (`pageRequest`'s `pageSize`), its document carrying no window.
    if (rootArgs.first !== undefined)
      throw new PrepareError("An entity root takes no first: a card is paged by the request's page size, an object is one.");
    if (!card && (rootArgs.backlinks || given.claims || rootArgs.names || rootArgs.perProperty || rootArgs.positions))
      throw new PrepareError("An entity root with a selection is one object: backlinks, claims, names, per_property and positions belong to its card form (no selection).");
  } else {
    if (rootArgs.id !== undefined) throw new PrepareError(`A ${field} root takes no id.`);
    if (rootArgs.first === undefined) throw new PrepareError(`A ${field} root names its page size, first.`);
    if (rootArgs.backlinks !== undefined || given.claims || rootArgs.names || rootArgs.perProperty !== undefined || rootArgs.positions !== undefined)
      throw new PrepareError(`A ${field} root takes no backlinks, claims, names, per_property or positions; those are a card's.`);
  }
  if (rootArgs.first && "literal" in rootArgs.first) checkFirst(rootArgs.first.literal, "the root's first");
  if (rootArgs.backlinks && "literal" in rootArgs.backlinks) checkFirst(rootArgs.backlinks.literal, "the root's backlinks");
  if (rootArgs.perProperty && "literal" in rootArgs.perProperty) checkPerProperty(rootArgs.perProperty.literal);

  const merged: Merged = new Map();
  const rootBinding = expandSelection(
    definition.root.select, definition.root.spreads ?? [], rootScope, merged, [], fragments, resolver,
  );
  const root: Node = {
    key: rootName,
    field,
    kind: "list",
    args: rootArgs,
    claims: card && given.claims === true,
    signature: signatureOf(field, "list", rootArgs),
    children: assignKeys(merged),
  };
  for (const v of variables)
    if (!used.has(v.name)) throw new PrepareError(`Variable ${v.name} is declared but never used.`);
  resolveProjected(root, [root], []);
  const plans = card ? [cardPlan(root)] : layout(root);
  return { name: definition.name, root, rootName, variables, plans, bindings: { root: rootBinding, fragments }, card };
}

/** The card's one plan: property, value, statement, entity (the row's owner), then the claim columns. */
function cardPlan(root: Node): Plan {
  const owner = CARD_COLUMNS.indexOf("entity");
  const columns: Column[] = [
    { node: root, kind: "property", owner },
    { node: root, kind: "value", owner },
    { node: root, kind: "statement", owner },
    { node: root, kind: "identity", owner },
  ];
  if (root.claims) columns.push({ node: root, kind: "property", owner }, { node: root, kind: "value", owner });
  // The name cells (property name, target name), then the property's statement count.
  if (root.args.names) columns.push({ node: root, kind: "value", owner }, { node: root, kind: "value", owner });
  if (root.args.perProperty) columns.push({ node: root, kind: "value", owner });
  if (root.args.positions || root.args.statement) columns.push({ node: root, kind: "value", owner });
  return { object: root, parent: null, upstream: null, path: [], columns, card: true };
}

/** A window's `order` and `where`, substituted and canonicalized: terms by property, comparisons by operator. */
function windowArgs(
  args: NodeArgs,
  order: Order | string | undefined,
  where: Where | undefined,
  scope: Scope,
  resolver: Resolver,
  what: string,
) {
  const ordered = orderOf(order);
  if (ordered) args.order = { field: ordered.field, direction: ordered.direction ?? "asc" };
  if (where === undefined) return;
  checkWhere(where);
  const terms = Object.entries(where)
    .sort(([a], [b]) => compare(a, b))
    .map(([field, comparisons]): Term => ({
      field,
      comparisons: OPERATORS.flatMap(op => {
        const operand = comparisons[op];
        if (operand === undefined) return [];
        const operands = op === "in" || op === "not_in" ? (operand as readonly Operand[]) : [operand as Operand];
        return [{ op, operands: operands.map((item, index) => resolver(item, scope, `${what}.where.${field}.${op}[${index}]`)) }];
      }),
    }));
  for (const term of terms)
    for (const comparison of term.comparisons)
      for (const operand of comparison.operands)
        if ("literal" in operand && operand.literal === null)
          throw new PrepareError(`${what}.where.${term.field}.${comparison.op}: an operand is never null.`);
  args.where = terms;
}

function expandSelection(
  select: Selection,
  spreads: readonly SpreadSite[],
  scope: Scope,
  into: Merged,
  stack: readonly string[],
  fragments: Map<string, Map<string, SelectionBinding>>,
  resolver: Resolver,
): SelectionBinding {
  const binding: SelectionBinding = { fields: new Map(), spreads: [] };
  for (const [name, field] of Object.entries(select).sort(([a], [b]) => compare(a, b))) {
    const args: NodeArgs = {};
    if (field.kind === "scalarList" || field.kind === "list") {
      args.first = resolver(field.first, scope, `${name}.first`);
      if ("literal" in args.first) checkFirst(args.first.literal, `${name}.first`);
    }
    if (field.kind === "list") {
      windowArgs(args, field.order, field.where, scope, resolver, name);
      if (field.position) args.position = true;
      if (field.connection) args.connection = true;
      if (field.inverse) args.inverse = true;
      if (field.id !== undefined) args.id = resolver(field.id, scope, `${name}.id`);
    }
    if (field.kind === "projected") {
      args.first = resolver(field.first, scope, `${name}.first`);
      if ("literal" in args.first) checkFirst(args.first.literal, `${name}.first`);
      args.from = field.from;
    }
    const claims = field.kind === "scalar" || field.kind === "object" ? field.claims : false;
    const fieldName = field.kind === "projected" ? PROJECTED_FIELD : field.field;
    const signature = signatureOf(fieldName, field.kind, args);
    let entry = into.get(signature);
    if (!entry) {
      entry = { node: { key: "", field: fieldName, kind: field.kind, args, claims: false, signature, children: [] }, children: new Map() };
      into.set(signature, entry);
    }
    entry.node.claims ||= claims;
    let select: SelectionBinding | undefined;
    if (field.kind === "object" || field.kind === "list")
      select = expandSelection(field.select, field.spreads, scope, entry.children, stack, fragments, resolver);
    if (field.kind === "projected")
      select = expandSelection(field.select, [], scope, entry.children, stack, fragments, resolver);
    binding.fields.set(name, { signature, kind: field.kind, claims, ...(select ? { select } : {}) });
  }
  for (const site of spreads) {
    const fragment = fragmentOf(site);
    if (stack.includes(fragment.name))
      throw new PrepareError(`Fragment ${fragment.name} spreads itself: ${[...stack, fragment.name].join(" > ")}.`);
    const args = spreadArgs(site);
    const parameters = bindParameters(fragment, args, (input, what) => resolver(input, scope, what));
    const key = argsKey(parameters);
    const inner: Scope = { kind: "fragment", parameters };
    const specialized = expandSelection(
      fragment.select, fragment.spreads, inner, into, [...stack, fragment.name], fragments, resolver,
    );
    let specializations = fragments.get(fragment.name);
    if (!specializations) fragments.set(fragment.name, specializations = new Map());
    if (!specializations.has(key)) specializations.set(key, specialized);
    binding.spreads.push({ fragment: fragment.name, args: key });
    // A fragment's names and its spreads' must agree where they coincide (zon-query.md
    // "Compatible-field merging"): one name, one field.
    for (const [name, field] of specialized.fields) {
      const own = binding.fields.get(name);
      if (own && own.signature !== field.signature)
        throw new PrepareError(`Response name "${name}" reads two fields; alias one of them.`);
    }
  }
  return binding;
}

function resolve(
  input: Input<Literal>,
  scope: Scope,
  variables: ReadonlySet<string>,
  used: Set<string>,
  what: string,
): Resolved {
  if (input !== null && typeof input === "object") {
    if ("variable" in input) {
      if (scope.kind !== "root")
        throw new PrepareError(`${what}: a fragment captures no screen variable ($${input.variable}).`);
      if (!variables.has(input.variable))
        throw new PrepareError(`${what}: variable ${input.variable} is not declared.`);
      used.add(input.variable);
      return { variable: input.variable };
    }
    if (scope.kind !== "fragment")
      throw new PrepareError(`${what}: the root selection names no parameter (${input.parameter}).`);
    const value = scope.parameters.get(input.parameter);
    if (!value) throw new PrepareError(`${what}: parameter ${input.parameter} is not declared.`);
    return value;
  }
  return { literal: input };
}

function checkDefault(variable: Variable, what: string) {
  if (variable.default !== undefined) checkLiteral(variable.default, variable.type, what);
}

export function checkLiteral(value: Literal, type: TypeRef, what: string): void {
  const named = type.replace(/!$/, "");
  if (value === null) {
    if (type.endsWith("!")) throw new PrepareError(`${what}: ${type} takes no null.`);
    return;
  }
  const holds =
    named === "ID" ? typeof value === "string" && /^[0-9a-f]{32}$/.test(value)
    : named === "Int" ? typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= 0x7fffffff
    : named === "String" ? typeof value === "string"
    : typeof value === "boolean";
  if (!holds) throw new PrepareError(`${what}: ${JSON.stringify(value)} is no ${named}.`);
}

function checkFirst(value: Literal, what: string) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_FIRST)
    throw new PrepareError(`${what}: a window takes 1 to ${MAX_FIRST} rows.`);
}

/** A spread's parameters bound: the given argument, else the default, else null for a nullable. */
function bindParameters(
  fragment: AnyFragment,
  args: { readonly [name: string]: Input<Literal> },
  resolveArg: (input: Input<Literal>, what: string) => Resolved,
): Map<string, Resolved> {
  const parameters = new Map<string, Resolved>();
  for (const [name, parameter] of Object.entries(fragment.parameters).sort(([a], [b]) => compare(a, b))) {
    const given = args[name];
    const what = `${fragment.name}(${name})`;
    if (given !== undefined) {
      const resolved = resolveArg(given, what);
      if ("literal" in resolved) checkLiteral(resolved.literal, parameter.type, what);
      parameters.set(name, resolved);
    } else if (parameter.default !== undefined) {
      parameters.set(name, { literal: parameter.default });
    } else if (!parameter.type.endsWith("!")) {
      parameters.set(name, { literal: null });
    } else throw new PrepareError(`Spread of ${fragment.name} supplies no value for its required parameter ${name}.`);
  }
  for (const name of Object.keys(args))
    if (!(name in fragment.parameters))
      throw new PrepareError(`Fragment ${fragment.name} declares no parameter "${name}".`);
  return parameters;
}

/**
 * The specialization a reader names when a fragment was spread with arguments: the same key
 * preparation gave that spread, from literals and the screen's `variable(...)` references.
 */
export function specializationKey(fragment: AnyFragment, args: { readonly [name: string]: Input<Literal> } = {}): string {
  return argsKey(bindParameters(fragment, args, (input, what) => {
    if (input !== null && typeof input === "object") {
      if ("variable" in input) return { variable: input.variable };
      throw new PrepareError(`${what}: a reader names a spread by literals and variables, not by a parameter.`);
    }
    return { literal: input };
  }));
}

function argsKey(parameters: ReadonlyMap<string, Resolved>): string {
  return JSON.stringify([...parameters.entries()]);
}

export function resolvedText(value: Resolved): string {
  return "literal" in value ? JSON.stringify(value.literal) : `$${value.variable}`;
}

/** A field's store key: the field and its window; `claims` is not part of it (the statement has its own key). */
export function signatureOf(field: string, kind: NodeKind, args: NodeArgs): string {
  const parts = [field];
  if (args.type) parts.push(`type=${resolvedText(args.type)}`);
  if (args.id) parts.push(`id=${resolvedText(args.id)}`);
  if (args.ids) parts.push(`ids=${args.ids.join(",")}`);
  if (args.first) parts.push(`first=${resolvedText(args.first)}`);
  if (args.order) parts.push(`order=${args.order.field}:${args.order.direction}`);
  if (args.where)
    parts.push(`where=${args.where.map(term =>
      `${term.field}{${term.comparisons.map(c => `${c.op}:${c.operands.map(resolvedText).join(",")}`).join(";")}}`).join("&")}`);
  if (args.backlinks) parts.push(`backlinks=${resolvedText(args.backlinks)}`);
  if (args.names) parts.push("names");
  if (args.perProperty) parts.push(`per_property=${resolvedText(args.perProperty)}`);
  if (args.positions) parts.push("positions");
  if (args.statement) parts.push(`statement=${resolvedText(args.statement)}`);
  if (args.position) parts.push("position");
  if (args.connection) parts.push("connection");
  if (args.inverse) parts.push("inverse");
  if (args.from) parts.push(`from=${args.from}`);
  if (kind === "object" || kind === "list" || kind === "projected") parts.push(kind);
  return parts.join("|");
}

/** The store key of the statement beside a field's value. */
export function statementSignature(signature: string): string {
  return `${signature}#statement`;
}

/** Keys by signature order, so the document is the same whatever order the views were authored in. */
function assignKeys(merged: Merged): Node[] {
  const entries = [...merged.entries()].sort(([a], [b]) => compare(a, b));
  if (entries.length > MAX_FIELDS)
    throw new PrepareError(`A selection holds at most ${MAX_FIELDS} distinct fields.`);
  return entries.map(([, entry], index) => {
    entry.node.key = `f${String(index).padStart(2, "0")}`;
    entry.node.children = assignKeys(entry.children);
    if ((entry.node.kind === "object" || entry.node.kind === "list") && !entry.node.children.length)
      throw new PrepareError(`Field ${entry.node.field} selects an object but names no field of it.`);
    return entry.node;
  });
}

/**
 * Each projected cells field's `fromPath`: the nearest of its ancestors holding a list field of
 * its `from` property, that list's wire keys from the root's selection down (`bind.zig` `fromOf`).
 */
function resolveProjected(node: Node, ancestors: readonly Node[], path: readonly string[]) {
  for (const child of node.children) {
    if (child.kind === "projected") {
      let found: string[] | null = null;
      for (let at = ancestors.length - 1; at >= 0 && !found; at--) {
        const holder = ancestors[at]!;
        const list = holder.children.find(item => item.kind === "list" && item.field === child.args.from);
        if (list) found = [...pathOf(ancestors, at), list.key];
      }
      if (!found) throw new PrepareError(`A projected field reads the properties of ${child.args.from}, which no ancestor lists.`);
      child.args.fromPath = found;
      continue;
    }
    resolveProjected(child, [...ancestors, child], [...path, child.key]);
  }
}

// The wire keys from the root's selection down to ancestor `at` (the root itself none).
function pathOf(ancestors: readonly Node[], at: number): string[] {
  return ancestors.slice(1, at + 1).map(node => node.key);
}

function layout(root: Node): Plan[] {
  type Draft = { object: Node; parent: Node | null; upstream: number | null; path: string[]; projected?: boolean };
  const drafts: Draft[] = [{ object: root, parent: null, upstream: null, path: [] }];
  const rootFirst = literalFirst(root);
  // Each list's `first` times its list ancestors' and the root's stays within the top-k bound
  // (`bind.zig` `products`); a window bound to a variable is checked by the store at bind.
  const discover = (object: Node, plan: number, path: string[], product: number | null) => {
    for (const child of object.children) {
      if (child.kind === "scalar" || child.kind === "scalarList") continue;
      if (child.kind === "projected") {
        if (drafts.length === MAX_PLANS)
          throw new PrepareError(`A document lowers to at most ${MAX_PLANS} plans; the projected cells are one too many.`);
        drafts.push({ object: child, parent: object, upstream: plan, path: [...path, child.key], projected: true });
        continue;
      }
      if (child.kind === "object") {
        discover(child, plan, [...path, child.key], product);
        continue;
      }
      if (drafts.length === MAX_PLANS)
        throw new PrepareError(`A document lowers to at most ${MAX_PLANS} plans; ${child.field} is one too many.`);
      const first = literalFirst(child);
      const grown = product !== null && first !== null ? product * first : null;
      if (grown !== null && grown > MAX_FIRST)
        throw new PrepareError(`${child.field}: the windows' product along its path (${grown}) exceeds ${MAX_FIRST}.`);
      const at = drafts.push({ object: child, parent: object, upstream: plan, path: [...path, child.key] }) - 1;
      discover(child, at, [...path, child.key], grown);
    }
  };
  discover(root, 0, [], rootFirst ?? 1);
  return drafts.map(draft => {
    const columns: Column[] = [];
    if (draft.projected) {
      // The parent, then `PROJECTED_COLUMNS` (the mark a value column), then the target's fields,
      // owned by the target, whose identity the value is (column 2).
      columns.push(
        { node: draft.parent!, kind: "identity", owner: 0 },
        { node: draft.object, kind: "property", owner: 0 },
        { node: draft.object, kind: "value", owner: 0 },
        { node: draft.object, kind: "value", owner: 0 },
        { node: draft.object, kind: "statement", owner: 0 },
      );
      objectColumns(draft.object, 2, columns);
      if (columns.length > MAX_COLUMNS) throw new PrepareError(`A plan carries at most ${MAX_COLUMNS} columns.`);
      return { object: draft.object, parent: draft.parent, upstream: draft.upstream, path: draft.path, columns, card: false, projected: true };
    }
    if (draft.parent) columns.push({ node: draft.parent, kind: "identity", owner: 0 });
    const self = columns.push({ node: draft.object, kind: "identity", owner: columns.length }) - 1;
    objectColumns(draft.object, self, columns);
    if (columns.length > MAX_COLUMNS)
      throw new PrepareError(`A plan carries at most ${MAX_COLUMNS} columns.`);
    return { object: draft.object, parent: draft.parent, upstream: draft.upstream, path: draft.path, columns, card: false };
  });
}

function literalFirst(node: Node): number | null {
  const first = node.args.first;
  return first && "literal" in first && typeof first.literal === "number" ? first.literal : null;
}

function objectColumns(object: Node, owner: number, columns: Column[]) {
  for (const child of object.children) {
    if (child.kind !== "scalar" && child.kind !== "scalarList") continue;
    columns.push({ node: child, kind: "value", owner });
    if (child.claims) columns.push({ node: child, kind: "statement", owner });
  }
  for (const child of object.children) {
    if (child.kind !== "object") continue;
    const self = columns.push({ node: child, kind: "identity", owner }) - 1;
    if (child.claims) columns.push({ node: child, kind: "statement", owner });
    objectColumns(child, self, columns);
  }
}

export function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type { AnyFragment, VariableRef };

function checkPerProperty(value: unknown): void {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_PER_PROPERTY)
    throw new PrepareError(`The root's per_property is 1..${MAX_PER_PROPERTY}.`);
}
