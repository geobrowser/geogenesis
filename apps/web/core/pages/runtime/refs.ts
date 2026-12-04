/** Collect every Geo link on a page in document order and resolve them in parallel. */
import { fixtureEntity, getClaim, getEntities, getFact, getSpaces, normalizeId } from '../geo';
import type { ClaimInfo, FactInfo, Row, SpaceInfo } from '../geo';
import { type PageDoc, type PageNode, isStanceValue } from './schema';

export type Ref =
  | { kind: 'entity'; id: string; space?: string; label?: string }
  | { kind: 'space'; id: string; label?: string }
  | { kind: 'claim'; id: string; label?: string }
  | { kind: 'fact'; entity: string; property: string; space?: string; label?: string }
  | { kind: 'new'; id: string; label?: string };

export function refKey(r: Ref): string {
  switch (r.kind) {
    case 'entity':
      return `entity:${norm(r.id)}`;
    case 'space':
      return `space:${norm(r.id)}`;
    case 'claim':
      return `claim:${norm(r.id)}`;
    case 'fact':
      return `fact:${norm(r.entity)}/${norm(r.property)}${r.space ? '@' + norm(r.space) : ''}`;
    case 'new':
      return `new:${r.id.replace(/^new:/, '')}`;
  }
}
const norm = (s: string) => normalizeId(s) ?? s;

/** Parse a markdown link href "geo:…". Returns null for non-geo hrefs. */
export function parseGeoHref(href: string, label?: string): Ref | null {
  if (!href.startsWith('geo:')) return null;
  const body = href.slice(4);
  const [path, space] = body.split('@');
  const lab = label || undefined;
  if (path.startsWith('space/')) return { kind: 'space', id: path.slice(6), label: lab };
  if (path.startsWith('claim/')) return { kind: 'claim', id: path.slice(6), label: lab };
  if (path.startsWith('fact/')) {
    const [entity, property] = path.slice(5).split('/');
    return { kind: 'fact', entity: entity ?? '', property: property ?? '', space, label: lab };
  }
  if (path.startsWith('new:')) return { kind: 'new', id: path, label: lab };
  return { kind: 'entity', id: path, space, label: lab };
}

const MD_LINK = /\[([^\]]*)\]\((geo:[^)\s]+)\)/g;
export const MARKDOWN_PROPS = ['text', 'intro', 'lede', 'description', 'caption', 'source', 'label', 'subtitle'];

export function refsInMarkdown(s: string): Ref[] {
  const out: Ref[] = [];
  for (const m of s.matchAll(MD_LINK)) {
    const r = parseGeoHref(m[2], m[1]);
    if (r) out.push(r);
  }
  return out;
}

export function refsInNode(node: PageNode): Ref[] {
  const p = (node.props ?? {}) as Record<string, unknown>;
  const out: Ref[] = [];
  const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : undefined);
  for (const k of MARKDOWN_PROPS) {
    const v = str(k);
    if (v) out.push(...refsInMarkdown(v));
  }
  // literal Table/Chart cells can hold geo: links (a chart cell that is a fact link plots the live value)
  if (Array.isArray(p.data))
    for (const row of p.data as Record<string, unknown>[])
      for (const v of Object.values(row ?? {}))
        if (typeof v === 'string' && v.includes('geo:')) out.push(...refsInMarkdown(v));
  const ent = str('entity');
  switch (node.type) {
    case 'SpaceLink':
    case 'SpaceCard':
      if (str('space')) out.push({ kind: 'space', id: str('space')!, label: str('label') });
      break;
    case 'ClaimCite':
    case 'ClaimCard':
    case 'ClaimVote':
    case 'Split':
      if (str('claim')) out.push({ kind: 'claim', id: str('claim')!, label: str('label') });
      if (node.type === 'ClaimCard' && str('of')) out.push({ kind: 'claim', id: str('of')! });
      break;
    case 'FactRef':
    case 'FactCard':
      if (ent && str('property'))
        out.push({ kind: 'fact', entity: ent, property: str('property')!, space: str('space'), label: str('label') });
      break;
    case 'Stat': {
      const f = p.fact as { entity?: string; property?: string; space?: string } | undefined;
      if (f?.entity && f.property) out.push({ kind: 'fact', entity: f.entity, property: f.property, space: f.space });
      break;
    }
    default:
      if (ent)
        out.push(
          ent.startsWith('new:')
            ? { kind: 'new', id: ent, label: str('label') }
            : { kind: 'entity', id: ent, space: str('space'), label: str('label') }
        );
  }
  if (ent && (node.type === 'FactRef' || node.type === 'FactCard')) {
    /* fact covers it */
  }
  return out;
}

/** All refs in document order, de-duplicated by key (first use wins). */
export function collectRefs(doc: PageDoc): Ref[] {
  const seen = new Map<string, Ref>();
  const visit = (n: PageNode) => {
    for (const r of refsInNode(n)) {
      const k = refKey(r);
      if (!seen.has(k)) seen.set(k, r);
    }
    n.children?.forEach(visit);
  };
  visit(doc.tree);
  // stance values count from the resolved claim
  for (const v of Object.values(doc.values ?? {}))
    if (typeof v === 'object' && isStanceValue(v)) {
      const r: Ref = { kind: 'claim', id: v.claim };
      if (!seen.has(refKey(r))) seen.set(refKey(r), r);
    }
  return [...seen.values()];
}

export type Resolved = {
  entities: Map<string, Row | null>;
  spaces: Map<string, SpaceInfo | null>;
  claims: Map<string, ClaimInfo | null>;
  facts: Map<string, FactInfo | null>;
  errors: Map<string, string>;
};

export function emptyResolved(): Resolved {
  return { entities: new Map(), spaces: new Map(), claims: new Map(), facts: new Map(), errors: new Map() };
}

/** Resolve refs in parallel (entities batched), then the spaces they live in, for provenance. */
export async function resolveRefs(refs: Ref[], extraSpaceIds: string[] = []): Promise<Resolved> {
  const res = emptyResolved();
  const entityIds = new Set<string>();
  const spaceIds = new Set<string>(extraSpaceIds);
  const tasks: Promise<unknown>[] = [];
  for (const r of refs) {
    const key = refKey(r);
    if (r.kind === 'entity') {
      if (r.id.startsWith('fixture:')) res.entities.set(r.id, fixtureEntity(r.id) ?? null);
      else if (normalizeId(r.id)) entityIds.add(normalizeId(r.id)!);
      else res.errors.set(key, `invalid entity id "${r.id}"`);
      if (r.space && normalizeId(r.space)) spaceIds.add(normalizeId(r.space)!);
    } else if (r.kind === 'space') {
      if (normalizeId(r.id)) spaceIds.add(normalizeId(r.id)!);
      else res.errors.set(key, `invalid space id "${r.id}"`);
    } else if (r.kind === 'claim') {
      const id = normalizeId(r.id);
      if (!id) {
        res.errors.set(key, `invalid claim id "${r.id}"`);
        continue;
      }
      tasks.push(
        getClaim(id).then(
          c => res.claims.set(id, c),
          e => {
            res.claims.set(id, null);
            res.errors.set(key, (e as Error).message);
          }
        )
      );
    } else if (r.kind === 'fact') {
      if (!normalizeId(r.entity) || !normalizeId(r.property)) {
        res.errors.set(key, `invalid fact ids "${r.entity}/${r.property}"`);
        continue;
      }
      if (r.space && normalizeId(r.space)) spaceIds.add(normalizeId(r.space)!);
      entityIds.add(normalizeId(r.entity)!); // fact cards and stats link the fact's entity too
      tasks.push(
        getFact(r.entity, r.property, r.space).then(
          f => res.facts.set(key, f),
          e => {
            res.facts.set(key, null);
            res.errors.set(key, (e as Error).message);
          }
        )
      );
    }
  }
  tasks.push(
    getEntities([...entityIds]).then(
      m => {
        for (const id of entityIds) res.entities.set(id, m.get(id) ?? null);
      },
      e => {
        for (const id of entityIds) {
          res.entities.set(id, null);
          res.errors.set(`entity:${id}`, (e as Error).message);
        }
      }
    )
  );
  await Promise.all(tasks);
  // provenance: spaces of everything we resolved
  for (const e of res.entities.values()) e?.spaceIds.forEach(s => spaceIds.add(s));
  for (const c of res.claims.values()) c?.spaceIds.forEach(s => spaceIds.add(s));
  // every space a fact is in: the popover names the others ("Also 52B in AI")
  for (const f of res.facts.values()) f?.bySpace.forEach(b => spaceIds.add(b.spaceId));
  spaceIds.delete('fixture');
  const spaces = await getSpaces([...spaceIds]).catch(() => new Map<string, SpaceInfo | null>());
  for (const id of spaceIds) res.spaces.set(id, spaces.get(id) ?? null);
  return res;
}
