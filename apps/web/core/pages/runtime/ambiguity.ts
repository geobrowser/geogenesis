/**
 * Same-name ambiguity: a link (or a proposed new: entity) whose name is shared by other Geo entities
 * (8 Berlins, several Elon Musks, Figure AI vs the "Figure" account). Reports the candidates so the
 * author can confirm the one chosen. Quiet when the link pins a space or the chosen entity clearly
 * dominates (far more data and incoming links than any namesake).
 */
import { getEntityCounts, searchEntities } from '../geo';
import type { SearchResult } from '../geo';

export type Candidate = {
  id: string;
  name: string | null;
  types: string[];
  spaces: string[];
  description: string | null;
  /** outgoing relations, incoming relations (backlinks), values */
  relations: number;
  backlinks: number;
  values: number;
  score: number;
};
export type Ambiguity = {
  path: string;
  name: string;
  /** the entity the page links to; null for a proposed new: entity */
  chosen: Candidate | null;
  newEntity?: string;
  candidates: Candidate[];
  /** chosen-is-not-dominant | another-dominates | new-entity-exists */
  reason: 'not-dominant' | 'another-dominates' | 'new-entity-exists';
};

/** Lowercase, no @/punctuation, without trailing org words: "Figure AI" and "@Figure" both -> "figure". */
export function coreName(s: string): string {
  let t = s
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (let i = 0; i < 2; i++)
    t = t.replace(/\s+(ai|inc|corp|corporation|ltd|llc|co|company|labs?|official|hq|group)$/u, '').trim();
  return t.replace(/^the\s+/, '');
}

const DOMINANCE = 3; // chosen needs 3x the score of the next namesake to stay quiet

function counts(ids: string[]): Promise<Map<string, { relations: number; backlinks: number; values: number }>> {
  return getEntityCounts(ids);
}

const short = (s?: string | null) => (s ? (s.length > 90 ? s.slice(0, 89).trimEnd() + '…' : s) : null);

/**
 * items: one per distinct entity link / new entity on the page. `name` is the entity's Geo name (or the
 * new entity's declared name); `label` is the link text, searched too when its core differs.
 */
export async function findAmbiguities(
  items: { path: string; id: string | null; name: string; label?: string; pinned: boolean; newEntity?: string }[]
): Promise<Ambiguity[]> {
  const todo = items.filter(i => !i.pinned && i.name);
  // search each distinct core name once (exact Geo name + core name + link label)
  const queries = new Set<string>();
  for (const i of todo) {
    queries.add(i.name);
    if (coreName(i.name) !== i.name.toLowerCase()) queries.add(coreName(i.name));
    if (i.label && coreName(i.label) !== coreName(i.name)) queries.add(i.label);
  }
  const hits = new Map<string, SearchResult[]>();
  const qs = [...queries];
  for (let k = 0; k < qs.length; k += 6)
    // a few at a time: polite to the API
    await Promise.all(
      qs.slice(k, k + 6).map(async q => hits.set(q, await searchEntities(q, { limit: 50 }).catch(() => [])))
    );

  // namesakes per item: same core name as the entity's name (or as the link label)
  const perItem = todo.map(i => {
    const cores = new Set([coreName(i.name), ...(i.label ? [coreName(i.label)] : [])]);
    const seen = new Map<string, SearchResult>();
    for (const q of [i.name, coreName(i.name), i.label ?? ''])
      for (const h of hits.get(q) ?? []) if (h.name && cores.has(coreName(h.name))) seen.set(h.id, h);
    return { i, found: seen };
  });
  const ids = [...new Set(perItem.flatMap(p => [...p.found.keys(), ...(p.i.id ? [p.i.id] : [])]))];
  const cnt = await counts(ids).catch(() => new Map());
  const cand = (h: SearchResult | undefined, id: string): Candidate => {
    const c = cnt.get(id) ?? { relations: 0, backlinks: 0, values: 0 };
    return {
      id,
      name: h?.name ?? null,
      types: h?.types.map(t => t.name ?? '').filter(Boolean) ?? [],
      spaces: h?.spaces.map(s => s.name ?? s.id) ?? [],
      description: short(h?.description),
      ...c,
      score: c.relations + c.values + c.backlinks,
    };
  };

  const out: Ambiguity[] = [];
  for (const { i, found } of perItem) {
    // Topic/Tag namesakes are subject pages, not rival entities: ignored unless the chosen one is a Topic/Tag too
    const isTopic = (h?: SearchResult) => !!h?.types.length && h.types.every(t => /^(topic|tag)$/i.test(t.name ?? ''));
    const chosenTopic = i.id ? isTopic(found.get(i.id)) : false;
    const others = [...found.values()]
      .filter(h => h.id !== i.id && (chosenTopic || !isTopic(h)))
      .map(h => cand(h, h.id))
      .sort((a, b) => b.score - a.score);
    if (!others.length) continue;
    if (!i.id) {
      out.push({
        path: i.path,
        name: i.name,
        chosen: null,
        newEntity: i.newEntity,
        candidates: others.slice(0, 8),
        reason: 'new-entity-exists',
      });
      continue;
    }
    const chosen = cand(found.get(i.id), i.id);
    const top = others[0];
    if (chosen.score >= DOMINANCE * Math.max(1, top.score)) continue; // clearly the main one
    out.push({
      path: i.path,
      name: i.name,
      chosen,
      candidates: others.slice(0, 8),
      reason: top.score >= DOMINANCE * Math.max(1, chosen.score) ? 'another-dominates' : 'not-dominant',
    });
  }
  return out;
}

const line = (c: Candidate) => {
  const d = c.description
    ? `, "${c.description.length > 60 ? c.description.slice(0, 59).trimEnd() + '…' : c.description}"`
    : '';
  const sp = c.spaces.slice(0, 2).join(', ') + (c.spaces.length > 2 ? ` +${c.spaces.length - 2}` : '');
  return `${c.id} (${c.types.join('/') || 'untyped'} in ${sp || '?'}; ${c.relations} relation${c.relations === 1 ? '' : 's'}, ${c.backlinks} in-link${c.backlinks === 1 ? '' : 's'}${d})`;
};

/** One warning message per ambiguity (validate --json has the full candidate list). */
export function ambiguityMessage(a: Ambiguity): string {
  const more = a.candidates.length > 3 ? `; +${a.candidates.length - 3} more` : '';
  const list = a.candidates.slice(0, 3).map(line).join('; ') + more;
  if (a.reason === 'new-entity-exists')
    return `new entity "${a.name}" (${a.newEntity}) may already be in Geo: ${list}. Link the existing one if it is the same thing.`;
  const fix = 'Confirm the id, or pin a space (geo:ID@SPACE) to silence this.';
  if (a.reason === 'another-dominates') {
    const rest =
      a.candidates.slice(1, 3).map(line).join('; ') +
      (a.candidates.length > 3 ? `; +${a.candidates.length - 3} more` : '');
    return `"${a.name}" has a much richer namesake. Chosen: ${line(a.chosen!)}. Richer: ${line(a.candidates[0])}.${rest ? ` Others: ${rest}.` : ''} ${fix}`;
  }
  return `"${a.name}" is shared by ${a.candidates.length + 1} entities. Chosen: ${line(a.chosen!)}. Others: ${list}. ${fix}`;
}
