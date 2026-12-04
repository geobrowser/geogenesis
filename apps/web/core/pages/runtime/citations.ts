/**
 * Which links are numbered citations, and their numbers. Claims and facts always are (inline links,
 * claim-cards, fact-cards, stats with a fact); any other link is one when its label is `^`.
 */
import { MARKDOWN_PROPS, type Ref, refKey, refsInMarkdown } from './refs';
import type { PageDoc, PageNode } from './schema';

/** Link label that turns any Geo link into a bare citation number: `[^](@source)`. */
export const CITE_LABEL = '^';

export function isCitation(r: Ref): boolean {
  return r.kind === 'claim' || r.kind === 'fact' || (r.label === CITE_LABEL && r.kind !== 'new');
}

/** The citations one node makes, in reading order: its own text first, then the block's own target. */
function citationsInNode(node: PageNode): Ref[] {
  const p = (node.props ?? {}) as Record<string, unknown>;
  const out: Ref[] = [];
  for (const k of MARKDOWN_PROPS) if (typeof p[k] === 'string') out.push(...refsInMarkdown(p[k] as string));
  if (Array.isArray(p.data))
    for (const row of p.data as Record<string, unknown>[])
      for (const v of Object.values(row ?? {})) if (typeof v === 'string') out.push(...refsInMarkdown(v));
  const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : undefined);
  if ((node.type === 'ClaimCite' || node.type === 'ClaimCard') && str('claim'))
    out.push({ kind: 'claim', id: str('claim')! });
  if ((node.type === 'FactRef' || node.type === 'FactCard') && str('entity') && str('property'))
    out.push({ kind: 'fact', entity: str('entity')!, property: str('property')!, space: str('space') });
  const f = p.fact as { entity?: string; property?: string; space?: string } | undefined;
  if (node.type === 'Stat' && f?.entity && f.property)
    out.push({ kind: 'fact', entity: f.entity, property: f.property, space: f.space });
  return out.filter(isCitation);
}

/** Citation ref key -> number, 1-based, in order of first appearance; a repeat keeps its number. */
export function citationNumbers(doc: PageDoc): Map<string, number> {
  const numbers = new Map<string, number>();
  const visit = (n: PageNode) => {
    for (const r of citationsInNode(n)) {
      const k = refKey(r);
      if (!numbers.has(k)) numbers.set(k, numbers.size + 1);
    }
    n.children?.forEach(visit);
  };
  visit(doc.tree);
  return numbers;
}
