/**
 * The normalized store, two tiers.
 *
 * The reading tier: records keyed (reading, entity, signature), shared by every screen pinned at
 * that reading, so a detail pane pinned where a table is reads the table's records and the two
 * never hold an entity twice. A reading's records live while a screen pins it and are dropped
 * when the last pin moves.
 *
 * The screen tier: a screen pins one reading and keeps its own root connection (the page order
 * of ids, the cursor, whether it is complete, the page count). A first page at another reading
 * than the screen's (a refresh that selected a new head) moves the screen's pin, dropping the old
 * reading's records only when no screen still pins them, then lands; a continuation at another
 * reading is refused and changes nothing, since its rows would mix two heads; a continuation
 * must follow the connection's cursor.
 *
 * A card (an `entity` root with no selection) and a versions listing are connections like any
 * root: a card's pages append statement rows under their entities, a listing's pages append
 * version rows under their version ids.
 *
 * Projections are cached per (reading, binding, entity) until the reading's records next change,
 * and the root page per screen until the screen changes, so a subscriber's snapshot keeps its
 * identity while nothing changed: what `useSyncExternalStore` needs. Every screen pinned at a
 * reading is told when its records change, whichever screen landed the page.
 */
import { GeoqlError } from "./cell";
import type { AnyFragment, CardValue, Entity, EntityCard, Input, Literal, ProjectionOf, Selection, SpreadSite } from "./fragment";
import { pageKey, RequestCache } from "./pinned";
import { CARD_SIGNATURE, specializationKey, statementSignature, type AnyPrepared, type Prepared, type SelectionBinding } from "./prepare";
import { readPage, type CardRow, type Delta, type EntityRecord, type SourceVersion } from "./reader";
import { VERSION_SIGNATURE, type VersionRow } from "./versions";

export type Connection = {
  readonly ids: readonly string[];
  readonly cursor: string | null;
  readonly complete: boolean;
  readonly pages: number;
};

export type ScreenSnapshot = {
  /** Increments on every change a subscriber may see; a cheap equality for subscribers. */
  readonly version: number;
  readonly reading: string | null;
  readonly versions: readonly SourceVersion[];
  readonly connection: Connection;
};

type ReadingState = {
  readonly reading: string;
  versions: readonly SourceVersion[];
  readonly records: Map<string, EntityRecord>;
  readonly pins: Set<string>;
  projections: WeakMap<SelectionBinding, Map<string, object>>;
};

type ScreenState = {
  readonly id: string;
  version: number;
  reading: string | null;
  connection: Connection;
  snapshot: ScreenSnapshot;
  derived: Map<string, unknown>;
  readonly listeners: Set<() => void>;
  readonly subscribe: (listener: () => void) => () => void;
};

const emptyConnection: Connection = { ids: [], cursor: null, complete: false, pages: 0 };

export type IngestOutcome = { readonly invalidated: boolean; readonly snapshot: ScreenSnapshot };

export class Store {
  private readonly screens = new Map<string, ScreenState>();
  private readonly tiers = new Map<string, ReadingState>();
  /** Pinned pages by `(reading, document hash, cursor)`: one request however many components ask. */
  readonly requests: RequestCache<Delta>;

  constructor(options: { readonly requestCapacity?: number } = {}) {
    this.requests = new RequestCache<Delta>(options.requestCapacity ?? 256);
  }

  /**
   * A pinned page of a composed screen landed in `screenId`: the request keyed by
   * `(reading, hash, cursor)` is made once for every component or screen that asks it while it
   * is in flight or kept (`requests`), `load` fetching the response (the host's or the bridge's
   * shape), and the Delta ingested here. An unpinned request (no reading) is never deduped: its
   * answer may differ from one call to the next.
   */
  async fetchPage<S extends Selection, Sp extends readonly SpreadSite[]>(
    screenId: string,
    prepared: Prepared<S, Sp>,
    request: { readonly document: string; readonly reading: string | null; readonly after?: string | null; readonly space?: string },
    load: () => Promise<unknown>,
  ): Promise<IngestOutcome> {
    const read = async () => readPage(prepared, await load(), { after: request.after ?? null, ...(request.space ? { space: request.space } : {}) });
    const delta = request.reading === null
      ? await read()
      : await this.requests.fetch(pageKey({ reading: request.reading, document: request.document, cursor: request.after ?? null }), read);
    if (request.reading !== null && delta.reading !== request.reading) throw new GeoqlError("VersionMismatch", "The page arrived at another reading than the one pinned.");
    return this.ingest(screenId, delta);
  }

  /** The screen's state as subscribers see it; a screen never ingested is empty at no reading. */
  snapshot(screenId: string): ScreenSnapshot {
    return this.screen(screenId).snapshot;
  }

  /** The readings some screen pins, each with records. */
  readings(): readonly string[] {
    return [...this.tiers.keys()];
  }

  /** The records at a reading, or undefined once no screen pins it. */
  recordsAt(reading: string): ReadonlyMap<string, EntityRecord> | undefined {
    return this.tiers.get(reading)?.records;
  }

  /** The screens pinned at a reading. */
  pinsAt(reading: string): readonly string[] {
    return [...(this.tiers.get(reading)?.pins ?? [])];
  }

  /**
   * Pins a screen at a reading before any page of its own lands (a detail pane opening on a
   * table's reading), so it reads that reading's records now; its own pages must then continue
   * at that reading or move it. A screen already there is left as it is.
   */
  pin(screenId: string, reading: string, versions: readonly SourceVersion[] = []): void {
    const state = this.screen(screenId);
    if (state.reading === reading) return;
    this.move(state, reading, versions);
    state.connection = emptyConnection;
    this.bump(state);
  }

  /** Lands one page. Returns whether the screen's pin moved to a new reading. */
  ingest(screenId: string, delta: Delta): IngestOutcome {
    const state = this.screen(screenId);
    let invalidated = false;
    if (delta.after !== null) {
      if (state.reading !== null && state.reading !== delta.reading)
        throw new GeoqlError("VersionMismatch", "A continuation arrived at another reading than the screen's.");
      if (state.connection.cursor !== delta.after)
        throw new GeoqlError("InvalidRequest", "A continuation did not follow the connection's cursor.");
    } else if (state.reading !== null && state.reading !== delta.reading) {
      invalidated = true;
    }
    const tier = this.move(state, delta.reading, delta.versions);
    tier.versions = delta.versions;
    for (const [id, record] of delta.entities) {
      const existing = tier.records.get(id);
      if (!existing) {
        tier.records.set(id, new Map(record));
        continue;
      }
      for (const [signature, stored] of record) {
        const prior = existing.get(signature);
        if (stored.kind === "list" && prior?.kind === "list")
          existing.set(signature, { kind: "list", ids: [...new Set([...prior.ids, ...stored.ids])] });
        else if (stored.kind === "card" && prior?.kind === "card")
          existing.set(signature, { kind: "card", rows: mergeCardRows(prior.rows, stored.rows) });
        else existing.set(signature, stored);
      }
    }
    tier.projections = new WeakMap();
    const ids = delta.after === null ? [] : [...state.connection.ids];
    const seen = new Set(ids);
    for (const id of delta.rootIds) if (!seen.has(id)) { seen.add(id); ids.push(id); }
    state.connection = {
      ids,
      cursor: delta.cursor,
      complete: delta.complete,
      pages: delta.after === null ? 1 : state.connection.pages + 1,
    };
    // Every screen at this reading may now read more: tell them all, this one included.
    for (const pinned of tier.pins) this.bump(this.screen(pinned));
    return { invalidated, snapshot: state.snapshot };
  }

  /** Drops the screen's pin and connection; the reading's records go with the last pin. */
  invalidate(screenId: string): void {
    const state = this.screen(screenId);
    this.unpin(state);
    state.connection = emptyConnection;
    this.bump(state);
  }

  /** The root's objects in page order, each read through the root selection and its spreads. */
  readRootPage<S extends Selection, Sp extends readonly SpreadSite[]>(
    screenId: string,
    prepared: Prepared<S, Sp>,
  ): readonly Entity<S, Sp>[] {
    const state = this.screen(screenId);
    return this.derive(state, `root:${prepared.name}`, () => {
      const tier = this.tierOf(state);
      return tier
        ? state.connection.ids.map(id => this.readSelection(tier, prepared, prepared.bindings.root, id) as Entity<S, Sp>)
        : [];
    });
  }

  /** One root object through the root selection, or null when the screen's reading holds no record of it. */
  readRoot<S extends Selection, Sp extends readonly SpreadSite[]>(
    screenId: string,
    prepared: Prepared<S, Sp>,
    entityId: string,
  ): Entity<S, Sp> | null {
    const tier = this.tierOf(this.screen(screenId));
    if (!tier?.records.has(entityId)) return null;
    return this.readSelection(tier, prepared, prepared.bindings.root, entityId) as Entity<S, Sp>;
  }

  /**
   * An entity through one fragment the screen spread. A fragment spread with arguments at more
   * than one site is named by the site's arguments; without them a unique specialization is
   * implied. Null when the screen's reading holds no record of the entity.
   */
  readFragment<F extends AnyFragment>(
    screenId: string,
    prepared: AnyPrepared,
    fragment: F,
    entityId: string,
    args?: { readonly [name: string]: Input<Literal> },
  ): ProjectionOf<F> | null {
    const state = this.screen(screenId);
    return state.reading === null ? null : this.readFragmentAt(state.reading, prepared, fragment, entityId, args);
  }

  /** `readFragment` by reading rather than by screen: what a view pinned nowhere yet may read. */
  readFragmentAt<F extends AnyFragment>(
    reading: string,
    prepared: AnyPrepared,
    fragment: F,
    entityId: string,
    args?: { readonly [name: string]: Input<Literal> },
  ): ProjectionOf<F> | null {
    const specializations = prepared.bindings.fragments.get(fragment.name);
    if (!specializations) throw new GeoqlError("InvalidRequest", `${prepared.name} spreads no fragment ${fragment.name}.`);
    let binding: SelectionBinding | undefined;
    if (args !== undefined || specializations.size > 1) {
      binding = specializations.get(specializationKey(fragment, args));
      if (!binding)
        throw new GeoqlError("InvalidRequest", `${prepared.name} spreads ${fragment.name} with other arguments.`);
    } else binding = specializations.values().next().value;
    const tier = this.tiers.get(reading);
    if (!tier?.records.has(entityId)) return null;
    return this.readSelection(tier, prepared, binding!, entityId) as ProjectionOf<F>;
  }

  /**
   * An entity's card as the screen's pages landed it: its own statements by property id, and the
   * backlinks the connection carries (rows of other entities whose value references it), each
   * with its referrer. Null when the screen's reading holds no card rows of the entity.
   */
  readCard(screenId: string, entityId: string): EntityCard | null {
    const state = this.screen(screenId);
    return this.derive(state, `card:${entityId}`, () => {
      const tier = this.tierOf(state);
      const own = tier?.records.get(entityId)?.get(CARD_SIGNATURE);
      if (!tier || own?.kind !== "card") return null;
      const byProperty: Record<string, CardValue[]> = {};
      const add = (row: CardRow, referrer: string | null) =>
        (byProperty[row.property] ??= []).push(Object.freeze({ value: row.value, statement: row.statement, referrer }));
      for (const row of own.rows) add(row, null);
      for (const id of state.connection.ids) {
        if (id === entityId) continue;
        const stored = tier.records.get(id)?.get(CARD_SIGNATURE);
        if (stored?.kind !== "card") continue;
        for (const row of stored.rows) if (row.value.id === entityId) add(row, id);
      }
      for (const values of Object.values(byProperty)) Object.freeze(values);
      return Object.freeze(byProperty);
    });
  }

  /** A versions listing's rows in page order (newest first), as the screen's pages landed them. */
  readVersions(screenId: string): readonly VersionRow[] {
    const state = this.screen(screenId);
    return this.derive(state, "versions", () => {
      const tier = this.tierOf(state);
      if (!tier) return [];
      return state.connection.ids.flatMap(id => {
        const stored = tier.records.get(id)?.get(VERSION_SIGNATURE);
        return stored?.kind === "version" ? [stored.row] : [];
      });
    });
  }

  /** A stable subscribe function per screen, for `useSyncExternalStore`. */
  subscribe(screenId: string, listener: () => void): () => void {
    return this.screen(screenId).subscribe(listener);
  }

  subscriber(screenId: string): (listener: () => void) => () => void {
    return this.screen(screenId).subscribe;
  }

  private derive<T>(state: ScreenState, key: string, compute: () => T): T {
    if (state.derived.has(key)) return state.derived.get(key) as T;
    const value = compute();
    state.derived.set(key, value);
    return value;
  }

  private readSelection(tier: ReadingState, prepared: AnyPrepared, binding: SelectionBinding, entityId: string): object {
    let cache = tier.projections.get(binding);
    if (!cache) tier.projections.set(binding, cache = new Map());
    const cached = cache.get(entityId);
    if (cached) return cached;
    const record = tier.records.get(entityId);
    const projection: Record<string, unknown> = { id: entityId };
    for (const [name, field] of binding.fields) {
      const stored = record?.get(field.signature);
      let value: unknown;
      switch (field.kind) {
        case "scalar":
          value = stored?.kind === "scalar" ? stored.cell : null;
          break;
        case "scalarList":
          value = stored?.kind === "scalarList" ? stored.items : [];
          break;
        case "object":
          value = stored?.kind === "object" && stored.id !== null
            ? this.readSelection(tier, prepared, field.select!, stored.id) : null;
          break;
        case "list":
          value = stored?.kind === "list"
            ? stored.ids.map(id => this.readSelection(tier, prepared, field.select!, id)) : [];
          break;
        case "projected":
          value = stored?.kind === "cells"
            ? stored.items.map(item => Object.freeze({
                ...item,
                target: item.target === null ? null : this.readSelection(tier, prepared, field.select!, item.target),
              }))
            : [];
          break;
      }
      if (field.claims) {
        const stamped = record?.get(statementSignature(field.signature));
        value = Object.freeze({ value, statement: stamped?.kind === "statement" ? stamped.statement : null });
      }
      projection[name] = value;
    }
    for (const spread of binding.spreads) {
      const specialization = prepared.bindings.fragments.get(spread.fragment)?.get(spread.args);
      if (!specialization) throw new GeoqlError("InvalidRequest", `${prepared.name} lost the binding of ${spread.fragment}.`);
      const { id: _id, ...fields } = this.readSelection(tier, prepared, specialization, entityId) as Record<string, unknown>;
      Object.assign(projection, fields);
    }
    const frozen = Object.freeze(projection);
    cache.set(entityId, frozen);
    return frozen;
  }

  private tierOf(state: ScreenState): ReadingState | null {
    return state.reading === null ? null : this.tiers.get(state.reading) ?? null;
  }

  /** Pins the screen at `reading`, creating its tier, and releases the one it was at. */
  private move(state: ScreenState, reading: string, versions: readonly SourceVersion[]): ReadingState {
    if (state.reading !== reading) this.unpin(state);
    let tier = this.tiers.get(reading);
    if (!tier) {
      this.tiers.set(reading, tier = { reading, versions, records: new Map(), pins: new Set(), projections: new WeakMap() });
    }
    tier.pins.add(state.id);
    state.reading = reading;
    return tier;
  }

  private unpin(state: ScreenState) {
    if (state.reading === null) return;
    const tier = this.tiers.get(state.reading);
    if (tier) {
      tier.pins.delete(state.id);
      if (!tier.pins.size) this.tiers.delete(state.reading);
    }
    state.reading = null;
  }

  private screen(screenId: string): ScreenState {
    let state = this.screens.get(screenId);
    if (!state) {
      const listeners = new Set<() => void>();
      const created: ScreenState = {
        id: screenId,
        version: 0,
        reading: null,
        connection: emptyConnection,
        snapshot: { version: 0, reading: null, versions: [], connection: emptyConnection },
        derived: new Map(),
        listeners,
        subscribe: listener => {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
      };
      this.screens.set(screenId, state = created);
    }
    return state;
  }

  private bump(state: ScreenState) {
    state.version += 1;
    state.derived = new Map();
    state.snapshot = {
      version: state.version,
      reading: state.reading,
      versions: this.tierOf(state)?.versions ?? [],
      connection: state.connection,
    };
    for (const listener of [...state.listeners]) listener();
  }
}

/** A card's rows across pages, each statement once. */
function mergeCardRows(prior: readonly CardRow[], more: readonly CardRow[]): CardRow[] {
  const seen = new Set(prior.map(row => row.statement?.id ?? JSON.stringify([row.property, row.value])));
  const merged = [...prior];
  for (const row of more) {
    const key = row.statement?.id ?? JSON.stringify([row.property, row.value]);
    if (!seen.has(key)) { seen.add(key); merged.push(row); }
  }
  return merged;
}
