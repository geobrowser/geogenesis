/**
 * The authoring API (geo-ui `architecture/designs/zon-query.md` "Authoring model", the GeoQL
 * grammar of geo-db `docs/api/03-queries.md` §3): a fragment declares the fields a view reads
 * of one entity, by property id or schema shorthand, with nested selections under reference
 * fields; a screen spreads fragments into one document. The projection type of a fragment is
 * derived from its selection, so a view reads typed data and nothing a sibling selected.
 *
 * Field kinds follow the store's expansion (`frontends/geoql/expand.zig`): a scalar (no `first`,
 * no selection), a scalar list (`first`, no selection: one list cell of the owner's row), an
 * object (a selection, no `first`: inlined into the owner's plan) and a list (`first` and a
 * selection: its own plan). A scalar or an object may ask `claims = true`: the statement that
 * carries its value comes beside it (`frontends/geoql/bind.zig`: `claims` is a literal boolean
 * on a scalar or an object, refused on a scalar list and on the root).
 */
import type { Cell } from "./cell";

export type VariableRef = { readonly variable: string };
export type ParameterRef = { readonly parameter: string };
export type Input<T> = T | VariableRef | ParameterRef;

/** A literal an argument, a variable default or a spread argument may carry. */
export type Literal = string | number | boolean | null;

/** A GeoQL type reference: `ID!`, `Int!`, `Int`, `String`... (`[T]` lists are not used by this layer). */
export type TypeRef = `${"ID" | "Int" | "String" | "Boolean"}${"" | "!"}`;

export type Parameter = { readonly type: TypeRef; readonly default?: Literal };

/** A comparison's operand: a scalar literal (never null), the screen's variable or the fragment's parameter. */
export type Operand = string | number | boolean | VariableRef | ParameterRef;

/**
 * The grammar's comparison operators (`bind.zig` `Op`, in its order): `in` and `not_in` over a
 * tuple; `has` a literal boolean (presence of any statement of the property, or of none); `ne`
 * and `not_in` a reference's target or targets the object holds no statement naming. `has`, `ne`
 * and `not_in` each stand alone in their term.
 */
export const OPERATORS = ["eq", "gt", "gte", "lt", "lte", "in", "has", "ne", "not_in"] as const;
export const ALONE = ["has", "ne", "not_in"] as const;
export type Operator = (typeof OPERATORS)[number];

export type Comparisons = {
  readonly eq?: Operand;
  readonly gt?: Operand;
  readonly gte?: Operand;
  readonly lt?: Operand;
  readonly lte?: Operand;
  readonly in?: readonly Operand[];
  readonly has?: boolean;
  readonly ne?: Operand;
  readonly not_in?: readonly Operand[];
};

/** A `where`: one term a property (id or catalog name), each its comparisons, all of them holding. */
export type Where = { readonly [field: string]: Comparisons };

/** An `order`: a property and its direction (`asc` unless `desc`); the pager seeks in that order. */
export type Order = { readonly field: string; readonly direction?: "asc" | "desc" };

/** A list window: its page size, order and filter (`bind.zig`: a list takes `first`, `order`, `where`).
 * `position` reads a relation list in its manual order, one parent at a time (`.order = .position`,
 * geo-db plan 10.26 U3), and `connection` pages it one parent at a time with a cursor a parent
 * (`.connection = true`, U2), gated by `where` and ordered by a property `order`, ties by the
 * child's id (U8). */
export type ListArgs = {
  readonly first: Input<number>;
  readonly order?: Order | string;
  readonly where?: Where;
  readonly position?: boolean;
  readonly connection?: boolean;
  /** The relation read backwards: the entities whose statements of it name the owner (geo-db plan 10.26 U7). */
  readonly inverse?: boolean;
  /** The one target of that id, none when the owner names it in no statement; a missing nullable variable every target (U7). */
  readonly id?: Input<string>;
};

export type ScalarField<C extends boolean = boolean> = { readonly kind: "scalar"; readonly field: string; readonly claims: C };
export type ScalarListField = { readonly kind: "scalarList"; readonly field: string; readonly first: Input<number> };
export type ObjectField<
  S extends Selection = Selection,
  Sp extends readonly SpreadSite[] = readonly SpreadSite[],
  C extends boolean = boolean,
> = {
  readonly kind: "object";
  readonly field: string;
  readonly select: S;
  readonly spreads: Sp;
  readonly claims: C;
};
export type ListField<S extends Selection = Selection, Sp extends readonly SpreadSite[] = readonly SpreadSite[]> = {
  readonly kind: "list";
  readonly field: string;
  readonly first: Input<number>;
  readonly order?: Order;
  readonly where?: Where;
  /** One parent at a time in position order (U3), and paged per parent (U2). */
  readonly position?: boolean;
  readonly connection?: boolean;
  /** Read backwards (U7), and its one target by id (U7). */
  readonly inverse?: boolean;
  readonly id?: Input<string>;
  readonly select: S;
  readonly spreads: Sp;
};
/**
 * A projected cells field (geo-db plan 10.26 U7, `.field = "*"`): each of its owner's cells over
 * the properties a list field elsewhere in the document answers (`from`, that list's property
 * id, the nearest of its owner's ancestors' fields reading it), its first `first` values a cell
 * in position order, a text past 256 bytes its prefix and `truncated`; `select` a relation
 * target's fields (scalars and objects).
 */
export type ProjectedField<S extends Selection = Selection> = {
  readonly kind: "projected";
  readonly from: string;
  readonly first: Input<number>;
  readonly select: S;
};
export type Field = ScalarField | ScalarListField | ObjectField | ListField | ProjectedField;

/** One value of a projected cell: its property, the value (a text's prefix), whether it was cut, its statement, and a relation's target. */
export type ProjectedCell<T = unknown> = {
  readonly property: string;
  readonly value: Cell | null;
  readonly truncated: boolean;
  readonly statement: StatementCell | null;
  readonly target: T | null;
};

/**
 * One of a card's statements (docs/api/03 §1.1: the `entity` root with no `.select`, every
 * active statement a row of property, value, statement and entity): the value, the statement
 * carrying it (its Space inside), and for a backlink (`.args.backlinks`) the referrer whose
 * statement it is, null for the card's own statements.
 */
export type CardValue = {
  readonly value: Cell;
  readonly statement: StatementCell | null;
  readonly referrer: string | null;
};

/** An entity's card: by property id, its values in the card's row order, backlinks among them. */
export type EntityCard = { readonly [property: string]: readonly CardValue[] };

/**
 * The bridge's statement cell: the Space and id of the statement carrying a value. The pinned
 * bridge prints no lifespan (the executor's row tiebreaker never reaches a cell); any further
 * key it prints later rides along as a `Cell` member.
 */
export type StatementCell = Cell & { readonly type: "statement"; readonly space: string; readonly id: string };

/** A field read with `claims = true`: its value and the statement that carries it. */
export type Claimed<T> = { readonly value: T; readonly statement: StatementCell | null };

/** Authored response names to fields; the names are the projection's keys, never wire keys. */
export type Selection = { readonly [name: string]: Field };

export type Fragment<S extends Selection = Selection, Sp extends readonly SpreadSite[] = readonly SpreadSite[]> = {
  readonly kind: "fragment";
  /** The registry name; unique in a document, the specialization key's first half. */
  readonly name: string;
  /** The one object type the graph vocabulary selects. */
  readonly on: "Entity";
  readonly parameters: { readonly [name: string]: Parameter };
  readonly select: S;
  readonly spreads: Sp;
};
export type AnyFragment = Fragment<Selection, readonly SpreadSite[]>;

/** A spread: a fragment by itself (its parameters at their defaults) or with arguments. */
export type SpreadSite =
  | AnyFragment
  | { readonly fragment: AnyFragment; readonly args: { readonly [name: string]: Input<Literal> } };

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FIELD = /^(?:[0-9a-f]{32}|[A-Za-z_][A-Za-z0-9_]*)$/;

function checkName(name: string, what: string): string {
  if (!NAME.test(name) || name.startsWith("__"))
    throw new Error(`Invalid ${what} "${name}": a name is ASCII [A-Za-z_][A-Za-z0-9_]* and never begins "__".`);
  return name;
}

export function checkField(field: string): string {
  if (!FIELD.test(field))
    throw new Error(`Invalid field "${field}": a property id (32 lowercase hex digits), a root or a schema shorthand.`);
  return field;
}

export function scalar(field: string): ScalarField<false>;
export function scalar<const C extends boolean>(field: string, options: { claims: C }): ScalarField<C>;
export function scalar(field: string, options?: { claims: boolean }): ScalarField {
  return { kind: "scalar", field: checkField(field), claims: options?.claims ?? false };
}

export function scalarList(field: string, first: Input<number>): ScalarListField {
  return { kind: "scalarList", field: checkField(field), first };
}

// Overloads by arity: a call inside another generic call (a selection literal inside `prepare`)
// has no argument to infer an omitted type parameter from and would take the contextual
// constraint instead (the wide spreads, `boolean` claims); a signature without the parameter has
// nothing to widen.
export function object<S extends Selection>(field: string, select: S): ObjectField<S, readonly [], false>;
export function object<S extends Selection, const Sp extends readonly SpreadSite[]>(
  field: string, select: S, spreads: Sp,
): ObjectField<S, Sp, false>;
export function object<S extends Selection, const Sp extends readonly SpreadSite[], const C extends boolean>(
  field: string, select: S, spreads: Sp, options: { claims: C },
): ObjectField<S, Sp, C>;
export function object(
  field: string,
  select: Selection,
  spreads?: readonly SpreadSite[],
  options?: { claims: boolean },
): ObjectField {
  return { kind: "object", field: checkField(field), select, spreads: spreads ?? [], claims: options?.claims ?? false };
}

export function list<S extends Selection>(field: string, args: ListArgs, select: S): ListField<S, readonly []>;
export function list<S extends Selection, const Sp extends readonly SpreadSite[]>(
  field: string, args: ListArgs, select: S, spreads: Sp,
): ListField<S, Sp>;
export function list(field: string, args: ListArgs, select: Selection, spreads?: readonly SpreadSite[]): ListField {
  const order = orderOf(args.order);
  if (args.where !== undefined) checkWhere(args.where);
  const perParent = args.position === true || args.connection === true;
  // A connection may be gated and ordered by a property (geo-db plan 10.26 U8); a list in
  // position order has its order.
  if (args.position && order) throw new Error(`${field}: a list in position order takes no property order.`);
  if (args.inverse && (perParent || args.id !== undefined))
    throw new Error(`${field}: a list read backwards takes no id and is read with its parents' page.`);
  if (args.id !== undefined && perParent)
    throw new Error(`${field}: a list read one parent at a time takes no id.`);
  return {
    kind: "list",
    field: checkField(field),
    first: args.first,
    ...(order ? { order } : {}),
    ...(args.where !== undefined ? { where: args.where } : {}),
    ...(args.position ? { position: true } : {}),
    ...(args.connection ? { connection: true } : {}),
    ...(args.inverse ? { inverse: true } : {}),
    ...(args.id !== undefined ? { id: args.id } : {}),
    select,
    spreads: spreads ?? [],
  };
}

/** A projected cells field over the properties list field `from` answers (`ProjectedField`). */
export function projected<S extends Selection = Record<never, never>>(
  from: string,
  first: Input<number>,
  select?: S,
): ProjectedField<S> {
  for (const [name, child] of Object.entries(select ?? {}))
    if (child.kind !== "scalar" && child.kind !== "object")
      throw new Error(`projected.${name}: a projected field's targets select scalars and objects.`);
  return { kind: "projected", from: checkField(from), first, select: (select ?? {}) as S };
}

/** An order as given (a property alone means ascending), its field and direction checked. */
export function orderOf(order: Order | string | undefined): Order | undefined {
  if (order === undefined) return undefined;
  const given = typeof order === "string" ? { field: order } : order;
  checkField(given.field);
  if (given.direction !== undefined && given.direction !== "asc" && given.direction !== "desc")
    throw new Error(`Invalid order direction "${String(given.direction)}": asc or desc.`);
  return given.direction === "desc" ? { field: given.field, direction: "desc" } : { field: given.field };
}

/**
 * What the binder refuses of a `where`, refused here first: an unknown operator, a term with no
 * comparison, a null or a list where a scalar operand goes, a scalar where `in`'s tuple goes.
 */
export function checkWhere(where: Where): void {
  for (const [field, comparisons] of Object.entries(where)) {
    checkField(field);
    const entries = Object.entries(comparisons).filter(([, operand]) => operand !== undefined);
    if (!entries.length) throw new Error(`where.${field}: a term names at least one comparison.`);
    for (const [op, operand] of entries) {
      if (!(OPERATORS as readonly string[]).includes(op))
        throw new Error(`where.${field}: unknown operator "${op}" (${OPERATORS.join(", ")}).`);
      if ((ALONE as readonly string[]).includes(op) && entries.length > 1)
        throw new Error(`where.${field}.${op}: stands alone in its term.`);
      if (op === "has") {
        if (typeof operand !== "boolean")
          throw new Error(`where.${field}.has: a literal true or false.`);
      } else if (op === "in" || op === "not_in") {
        if (!Array.isArray(operand) || !operand.length)
          throw new Error(`where.${field}.${op}: a non-empty tuple of operands.`);
        for (const item of operand) checkOperand(item, `where.${field}.${op}`);
      } else checkOperand(operand, `where.${field}.${op}`);
    }
  }
}

function checkOperand(operand: unknown, what: string): void {
  const message = `${what}: an operand is a string, a number, a boolean, a variable or a parameter.`;
  if (operand === null || operand === undefined || Array.isArray(operand)) throw new Error(message);
  if (typeof operand === "object") {
    const keys = Object.keys(operand);
    if (keys.length !== 1 || (keys[0] !== "variable" && keys[0] !== "parameter")) throw new Error(message);
    return;
  }
  if (typeof operand === "number" && !Number.isFinite(operand))
    throw new Error(`${what}: a number operand is finite.`);
  if (!["string", "number", "boolean"].includes(typeof operand)) throw new Error(message);
}

export function fragment<S extends Selection, const Sp extends readonly SpreadSite[] = readonly []>(definition: {
  name: string;
  parameters?: { readonly [name: string]: Parameter };
  select: S;
  spreads?: Sp;
}): Fragment<S, Sp> {
  for (const name of Object.keys(definition.select)) checkName(name, "response name");
  for (const name of Object.keys(definition.parameters ?? {})) checkName(name, "parameter name");
  return {
    kind: "fragment",
    name: checkName(definition.name, "fragment name"),
    on: "Entity",
    parameters: definition.parameters ?? {},
    select: definition.select,
    spreads: (definition.spreads ?? []) as unknown as Sp,
  };
}

/** A spread with arguments, each a literal, the caller's `$variable` or the caller's own parameter. */
export function spread<F extends AnyFragment>(
  fragment: F,
  args: { readonly [name: string]: Input<Literal> },
): { readonly fragment: F; readonly args: { readonly [name: string]: Input<Literal> } } {
  for (const name of Object.keys(args))
    if (!(name in fragment.parameters))
      throw new Error(`Fragment ${fragment.name} declares no parameter "${name}".`);
  return { fragment, args };
}

export function variable(name: string): VariableRef {
  return { variable: checkName(name, "variable name") };
}

export function parameter(name: string): ParameterRef {
  return { parameter: checkName(name, "parameter name") };
}

export function fragmentOf(site: SpreadSite): AnyFragment {
  return "fragment" in site ? site.fragment : site;
}

/** A spread site's arguments: none for a bare fragment. */
export function spreadArgs(site: SpreadSite): { readonly [name: string]: Input<Literal> } {
  return "fragment" in site ? site.args : {};
}

// --- Projection types -------------------------------------------------------------------------

type UnionToIntersection<U> = (U extends unknown ? (value: U) => void : never) extends (value: infer I) => void ? I : never;

type FragmentOfSite<T> = T extends { readonly fragment: infer F } ? F : T;

// The wide types (`readonly SpreadSite[]`, an index-signature `Selection`) stand for "any
// fragment"; they project to `unknown` keys rather than recurse without end.
type SpreadsProjection<Sp extends readonly SpreadSite[]> = Sp extends readonly []
  ? unknown
  : readonly SpreadSite[] extends Sp
    ? unknown
    : UnionToIntersection<FragmentOfSite<Sp[number]> extends infer F
        ? F extends AnyFragment ? Entity<F["select"], F["spreads"]> : never
        : never>;

type FieldProjection<F> = F extends ScalarField<infer C>
  ? C extends true ? Claimed<Cell | null> : Cell | null
  : F extends ScalarListField
    ? readonly Cell[]
    : F extends ObjectField<infer S, infer Sp, infer C>
      ? C extends true ? Claimed<Entity<S, Sp> | null> : Entity<S, Sp> | null
      : F extends ListField<infer S, infer Sp>
        ? readonly Entity<S, Sp>[]
        : F extends ProjectedField<infer S>
          ? readonly ProjectedCell<Entity<S, readonly []>>[]
          : never;

type SelectionProjection<S extends Selection> = string extends keyof S
  ? { readonly [name: string]: unknown }
  : { readonly [K in keyof S]: FieldProjection<S[K]> };

/** An entity as a selection and its spreads read it: its id, then one key an authored name. */
export type Entity<S extends Selection, Sp extends readonly SpreadSite[]> =
  { readonly id: string } & SelectionProjection<S> & SpreadsProjection<Sp>;

/** What a view reads through its fragment: the fragment's own fields and its spreads' closure. */
export type ProjectionOf<F extends AnyFragment> = Entity<F["select"], F["spreads"]>;
