/**
 * Composition: components declare fragments; a screen composes ONE document from its root and
 * every fragment its components declared (each specialization once, in a canonical order, so two
 * components declaring the same fragment cost one spread and two screens with the same
 * declarations write byte-identical documents), writes it for a set of variables and hashes it
 * (`documentHash`), so a request is named by `(reading, hash, cursor)` wherever it is made
 * (`pageKey`) and identical requests across components dedupe (`Store.fetchPage`).
 */
import { fragmentOf, spreadArgs, type AnyFragment, type Parameter, type Selection, type SpreadSite } from "./fragment";
import { prepare, PrepareError, specializationKey, type AnyPrepared, type FieldBinding, type Prepared, type RootArgs, type RootField, type SelectionBinding } from "./prepare";
import { documentHash, pageKey } from "./pinned";
import { bindVariables, writeDocument, type Variables, type WriteOptions } from "./writer";

export type ScreenComposition<S extends Selection = Selection> = {
  readonly name: string;
  readonly variables?: { readonly [name: string]: Parameter };
  readonly root: { readonly name?: string; readonly field: RootField; readonly args?: RootArgs; readonly select: S };
  /** What the screen's components declared, in any order, duplicates allowed. */
  readonly fragments: readonly SpreadSite[];
};

export type ComposedScreen<S extends Selection = Selection> = {
  readonly prepared: Prepared<S, readonly SpreadSite[]>;
  /** The specializations composed, each once, in the order they stand in the document. */
  readonly spreads: readonly { readonly fragment: AnyFragment; readonly key: string }[];
  /** The document for `variables` (the screen's defaults otherwise), written once a set. */
  document(variables?: Variables, options?: WriteOptions): string;
  /** `documentHash` of `document(variables)`. */
  hash(variables?: Variables, options?: WriteOptions): string;
  /** `pageKey` of a request of this screen: the reading, the document's hash, the cursor. */
  key(reading: string, variables?: Variables, cursor?: string | null): string;
};

/**
 * A field's binding by its response key, through the root selection's own fields and every
 * fragment composed into it (a nested selection's spreads too), so a reader of a composed
 * screen reads a key wherever its component declared it. Null for a key no component declared.
 */
export function fieldOf(prepared: AnyPrepared, key: string, within: SelectionBinding = prepared.bindings.root): FieldBinding | null {
  const own = within.fields.get(key);
  if (own) return own;
  for (const spread of within.spreads) {
    const specialization = prepared.bindings.fragments.get(spread.fragment)?.get(spread.args);
    if (!specialization) continue;
    const found = fieldOf(prepared, key, specialization);
    if (found) return found;
  }
  return null;
}

/**
 * One prepared document for a screen: the fragments deduped by specialization key (a fragment
 * spread with the same arguments twice is one spread) and ordered by it, so composition is a
 * pure function of the set declared, whichever component declared first.
 */
export function composeScreen<S extends Selection>(composition: ScreenComposition<S>): ComposedScreen<S> {
  const byKey = new Map<string, { fragment: AnyFragment; site: SpreadSite }>();
  for (const site of composition.fragments) {
    const fragment = fragmentOf(site);
    const key = `${fragment.name}:${specializationKey(fragment, spreadArgs(site))}`;
    const prior = byKey.get(key);
    if (prior && prior.fragment !== fragment) throw new PrepareError(`Fragment ${fragment.name} is declared twice with different selections.`);
    if (!prior) byKey.set(key, { fragment, site });
  }
  const ordered = [...byKey.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const prepared = prepare({
    name: composition.name,
    ...(composition.variables ? { variables: composition.variables } : {}),
    root: { ...composition.root, spreads: ordered.map(([, entry]) => entry.site) },
  }) as unknown as Prepared<S, readonly SpreadSite[]>;
  const written = new Map<string, string>();
  const document = (variables?: Variables, options?: WriteOptions) => {
    const bound = JSON.stringify(variables ? [...bindVariables(prepared, variables)] : null) + JSON.stringify(options ?? null);
    let text = written.get(bound);
    if (text === undefined) written.set(bound, text = writeDocument(prepared, { ...(options ?? {}), ...(variables ? { variables } : {}) }));
    return text;
  };
  return {
    prepared,
    spreads: ordered.map(([key, entry]) => ({ fragment: entry.fragment, key })),
    document,
    hash: (variables, options) => documentHash(document(variables, options)),
    key: (reading, variables, cursor) => pageKey({ reading, document: document(variables), cursor: cursor ?? null }),
  };
}
