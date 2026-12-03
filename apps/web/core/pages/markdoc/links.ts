/**
 * Author-facing references -> the runtime's internal `geo:` hrefs.
 *
 * Authors may write any of:
 *   graph://ID            graph://ID?s=SPACE         (Geo's own rich-text link; canonical)
 *   graph://claim/ID      graph://space/ID           graph://fact/ENTITY/PROPERTY?s=SPACE    graph://new/slug
 *   geo:ID@SPACE          geo:claim/ID  geo:space/ID  geo:fact/E/P@S  geo:new:slug             (alias scheme)
 *   @name                 an entry of the frontmatter `links:` table (whose value is any form above)
 * In tag attributes the scheme may be dropped: "ID@SPACE", "claim/ID", "fact/E/P@S".
 *
 * resolveLinks() rewrites every reference in the Markdoc AST in place, before compilation, so the
 * rest of the compiler and the runtime only ever see `geo:` hrefs / bare ids.
 */
import type { Node } from '@markdoc/markdoc';

import { type GraphRef, type GraphRefKind, parseGraphRef, toGeoHref, toGraphHref } from '../graph-ref';
import { didYouMean } from './didyoumean';

export type RefKind = GraphRefKind;
export type ParsedRef = GraphRef;
export type Issue = { line?: number; tag?: string; message: string };

const ALIAS = /^@([A-Za-z][\w-]*)$/;

/** Parse a scheme-qualified or bare reference (not an alias). */
export const parseRef = parseGraphRef;
export { toGeoHref, toGraphHref };

/** Attribute value for a tag attribute expecting `want` (the forms the compiler already accepts). */
function attrForm(r: ParsedRef, want: RefKind | 'id'): string {
  if (want === 'id') return r.id;
  if (want === 'fact') return `${r.id}/${r.property}${r.space ? '@' + r.space : ''}`;
  if (want === 'entity') return r.space ? `${r.id}@${r.space}` : r.id;
  return r.id; // claim, space
}

/** Which attributes hold references, and of what kind. Keys of nested objects count too (where: [{to: "@x"}]). */
const ATTR_KIND: Record<string, RefKind | 'id'> = {
  entity: 'entity',
  claim: 'claim',
  of: 'claim',
  space: 'space',
  fact: 'fact',
  to: 'id',
  row: 'id',
  types: 'id',
  type: 'id',
  property: 'id',
  relation: 'id',
  from: 'id',
};
/** Unnamed (primary) value of these tags is a reference. */
const PRIMARY_KIND: Record<string, RefKind> = {
  entity: 'entity',
  claim: 'claim',
  space: 'space',
  fact: 'fact',
  'entity-card': 'entity',
  'claim-card': 'claim',
  'space-card': 'space',
  'fact-card': 'fact',
};
/** Kinds an attribute accepts (a claim is an entity, so entity attrs take claims and vice versa). */
const ACCEPTS: Record<RefKind | 'id', RefKind[]> = {
  entity: ['entity', 'claim'],
  claim: ['claim', 'entity'],
  space: ['space'],
  fact: ['fact'],
  new: ['new'],
  id: ['entity', 'claim', 'space'],
};

const MD_HREF = /\]\(([^)\s]+)\)/g;
const line = (n: Node) => (n.lines?.length ? n.lines[0] + 1 : undefined);

export type LinkTable = {
  entries: Map<string, { ref: ParsedRef; line?: number; raw: string }>;
  used: Set<string>;
};

/** Parse and check the frontmatter `links:` table. */
export function linkTable(raw: unknown, fmLines: string[], errors: Issue[]): LinkTable {
  const t: LinkTable = { entries: new Map(), used: new Set() };
  if (raw == null) return t;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ line: 1, message: 'links: must be a map of name: "graph://ID?s=SPACE" (one per line)' });
    return t;
  }
  for (const [name, v] of Object.entries(raw as Record<string, unknown>)) {
    const ln = fmLines.findIndex(l => new RegExp(`^\\s+["']?${name.replace(/[-]/g, '\\-')}["']?\\s*:`).test(l));
    const at = ln >= 0 ? ln + 2 : 1; // +1 for 0-based, +1 for the opening ---
    if (!/^[A-Za-z][\w-]*$/.test(name)) {
      errors.push({
        line: at,
        tag: 'links',
        message: `link name "${name}" must start with a letter and use only letters, digits, _ or -`,
      });
      continue;
    }
    const s = typeof v === 'string' ? v : '';
    if (ALIAS.test(s)) {
      errors.push({
        line: at,
        tag: 'links',
        message: `links.${name} points at another alias (${s}); give the id itself`,
      });
      continue;
    }
    const r = s ? parseRef(s) : null;
    if (!r) {
      errors.push({
        line: at,
        tag: 'links',
        message: `links.${name}: "${String(v)}" is not a link. Use graph://ID, graph://ID?s=SPACE, graph://claim/ID, graph://space/ID or graph://fact/E/P?s=SPACE`,
      });
      continue;
    }
    t.entries.set(name, { ref: r, line: at, raw: s });
  }
  return t;
}

/**
 * Rewrite every reference in the AST to the internal form. Errors for unknown aliases, malformed
 * graph:// links and kind mismatches; returns the map of ids that came from aliases (for messages).
 */
export function resolveLinks(ast: Node, table: LinkTable, errors: Issue[]): void {
  const names = () => [...table.entries.keys()];
  const unknown = (name: string) => {
    const g = didYouMean(name, names());
    return `@${name} is not in the frontmatter links table${g ? ` — did you mean @${g}?` : ''}${
      table.entries.size
        ? ` (links: ${names()
            .map(n => '@' + n)
            .join(', ')})`
        : '. Add it: links: { ' + name + ': "graph://ID?s=SPACE" }'
    }`;
  };
  /** resolve one written reference; null + error when it cannot be resolved */
  const resolve = (raw: string, ctx: { line?: number; tag?: string }, want?: RefKind | 'id'): ParsedRef | null => {
    const m = ALIAS.exec(raw.trim());
    let r: ParsedRef | null;
    if (m) {
      const e = table.entries.get(m[1]);
      if (!e) {
        errors.push({ ...ctx, message: unknown(m[1]) });
        return null;
      }
      table.used.add(m[1]);
      r = e.ref;
    } else {
      r = parseRef(raw);
      if (!r) {
        errors.push({
          ...ctx,
          message: `"${raw}" is not a valid link. Use graph://ID, graph://ID?s=SPACE, graph://claim/ID, graph://space/ID, graph://fact/E/P?s=SPACE or @name`,
        });
        return null;
      }
    }
    if (want && !ACCEPTS[want].includes(r.kind)) {
      errors.push({
        ...ctx,
        message: `${raw.trim()} is ${r.kind === 'entity' ? 'an entity' : 'a ' + r.kind} link, but this place needs ${want === 'id' ? 'an entity id' : want === 'entity' ? 'an entity' : 'a ' + want}${m ? ` (links.${m[1]} = ${table.entries.get(m[1])!.raw})` : ''}`,
      });
      return null;
    }
    return r;
  };
  const isRefLike = (s: string) => ALIAS.test(s.trim()) || s.trim().startsWith('graph://');

  // markdown inside string attributes: [label](@x) / [label](graph://…)
  const rewriteMd = (s: string, ctx: { line?: number; tag?: string }) =>
    s.replace(MD_HREF, (whole, href: string) => {
      if (!isRefLike(href) && !href.startsWith('geo:')) return whole;
      const r = resolve(href, ctx);
      return r ? `](${toGeoHref(r)})` : whole;
    });

  // attribute values: walk nested arrays/objects, tracking the nearest key
  const rewriteAttr = (v: unknown, key: string | undefined, ctx: { line?: number; tag?: string }): unknown => {
    if (typeof v === 'string') {
      const want = key ? ATTR_KIND[key] : undefined;
      const t = v.trim();
      if (ALIAS.test(t)) {
        // "@handle" in a label/text is just text unless it names a link (or the attribute expects one)
        if (!want && !table.entries.has(t.slice(1))) return v;
        const r = resolve(t, ctx, want);
        return r ? (want ? attrForm(r, want) : toGeoHref(r)) : v;
      }
      if (t.startsWith('graph://')) {
        const r = resolve(t, ctx, want);
        return r ? (want ? attrForm(r, want) : toGeoHref(r)) : v;
      }
      if (/\]\(/.test(v)) return rewriteMd(v, ctx);
      return v;
    }
    if (Array.isArray(v)) return v.map(x => rewriteAttr(x, key, ctx));
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rewriteAttr(x, k, ctx)]));
    return v;
  };

  for (const n of ast.walk()) {
    const ctx = { line: line(n), tag: n.tag };
    if (n.type === 'link') {
      const href = String(n.attributes.href ?? '');
      if (isRefLike(href) || href.startsWith('geo:')) {
        const r = resolve(href, { line: line(n) });
        if (r) n.attributes.href = toGeoHref(r);
      }
    } else if (n.type === 'tag') {
      const a = n.attributes as Record<string, unknown>;
      for (const k of Object.keys(a)) {
        if (k === 'primary') {
          const want = n.tag ? PRIMARY_KIND[n.tag] : undefined;
          const v = a.primary;
          if (typeof v === 'string' && want && (isRefLike(v) || v.startsWith('geo:'))) {
            const r = resolve(v, ctx, want);
            if (r) a.primary = attrForm(r, want);
          } else a.primary = rewriteAttr(v, undefined, ctx);
        } else a[k] = rewriteAttr(a[k], k, ctx);
      }
    }
  }
}
