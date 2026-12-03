/**
 * Which space to show (and link) as the home of an entity or claim. Deterministic, never random:
 *   1. the space named in the link itself (geo:ID@SPACE, space prop, fact @SPACE)
 *   2. the space where a fact referenced on this page about this entity lives
 *   3. the space the page already leans on (links, facts, queries) that the entity is in, most-used first
 *   4. the space holding the most data on the entity, community (DAO) spaces before personal ones
 *   5. the API's first space
 */
import { normalizeId } from '../geo';
import type { Row, SpaceInfo } from '../geo';
import type { Resolved } from './refs';
import { collectRefs } from './refs';
import type { PageDoc, PageNode } from './schema';

export type SpacePick = {
  primary?: string;
  others: string[];
  reason: 'link' | 'fact' | 'page' | 'data' | 'first' | 'none';
};

export function pickSpace(opts: {
  spaceIds: string[];
  explicit?: string;
  factSpaces?: string[];
  pageSpaces?: Map<string, number>;
  dataBySpace?: Record<string, number>;
  spaceInfo?: (id: string) => SpaceInfo | null | undefined;
}): SpacePick {
  const ids = opts.spaceIds.filter(s => s !== 'fixture');
  const rest = (p?: string) => ids.filter(s => s !== p);
  const ex = opts.explicit ? (normalizeId(opts.explicit) ?? opts.explicit) : undefined;
  if (ex) return { primary: ex, others: rest(ex), reason: 'link' };
  if (!ids.length) return { others: [], reason: 'none' };
  const fact = opts.factSpaces?.find(s => ids.includes(s));
  if (fact) return { primary: fact, others: rest(fact), reason: 'fact' };
  const onPage = ids
    .filter(s => (opts.pageSpaces?.get(s) ?? 0) > 0)
    .sort((a, b) => (opts.pageSpaces!.get(b) ?? 0) - (opts.pageSpaces!.get(a) ?? 0));
  if (onPage.length) return { primary: onPage[0], others: rest(onPage[0]), reason: 'page' };
  const data = opts.dataBySpace ?? {};
  const personal = (s: string) => (opts.spaceInfo?.(s)?.type === 'PERSONAL' ? 1 : 0);
  const ranked = ids
    .map((s, i) => ({ s, i, n: data[s] ?? 0, p: personal(s) }))
    .sort((a, b) => a.p - b.p || b.n - a.n || a.i - b.i);
  if (ranked[0].n > 0 || ranked[0].p < personal(ids[0]))
    return { primary: ranked[0].s, others: rest(ranked[0].s), reason: 'data' };
  return { primary: ids[0], others: rest(ids[0]), reason: 'first' };
}

/** Spaces the page itself points at: link/fact @spaces, linked spaces, resolved facts, query scopes. */
export function pageSpaceCounts(doc: PageDoc, resolved: Resolved): Map<string, number> {
  const m = new Map<string, number>();
  const add = (s?: string | null, w = 1) => {
    const n = s ? normalizeId(s) : null;
    if (n) m.set(n, (m.get(n) ?? 0) + w);
  };
  for (const r of collectRefs(doc)) {
    if (r.kind === 'space') add(r.id);
    if ((r.kind === 'entity' || r.kind === 'fact') && r.space) add(r.space, 2);
  }
  for (const f of resolved.facts.values()) add(f?.spaceId);
  for (const q of Object.values(doc.queries ?? {})) {
    add(q.space as string | undefined);
    (q.spaces as string[] | undefined)?.forEach(s => add(s));
  }
  const visit = (n: PageNode) => {
    if (n.query && typeof n.query === 'object') add(n.query.space as string | undefined);
    n.children?.forEach(visit);
  };
  visit(doc.tree);
  return m;
}

/** Facts on this page about an entity -> the spaces they were read from. */
export function factSpacesFor(entityId: string, resolved: Resolved): string[] {
  const id = normalizeId(entityId) ?? entityId;
  const out: string[] = [];
  for (const f of resolved.facts.values()) if (f && f.entity.id === id && f.spaceId) out.push(f.spaceId);
  return out;
}

export function pickForRow(
  row: Row,
  ctx: { explicit?: string; resolved: Resolved; pageSpaces: Map<string, number> }
): SpacePick {
  return pickSpace({
    spaceIds: row.spaceIds,
    explicit: ctx.explicit,
    factSpaces: factSpacesFor(row.id, ctx.resolved),
    pageSpaces: ctx.pageSpaces,
    dataBySpace: row.dataBySpace,
    spaceInfo: s => ctx.resolved.spaces.get(s),
  });
}
