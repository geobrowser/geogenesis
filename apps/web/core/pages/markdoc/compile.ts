/**
 * Markdoc -> PageDoc compiler. Markdoc is parsed, never executed; tags map 1:1 to kit components.
 * Also returns tree paths and declarations mapped to source lines, for "line N {% tag %}" issues.
 */
import Markdoc, { type Node } from '@markdoc/markdoc';

import yaml from 'js-yaml';

import { components } from '../runtime/schema';
import type { NewEntity, PageDoc, PageNode } from '../runtime/schema';
import { cardIssues } from '../share-meta';
import { THEME_NAMES, isThemeName, pageTheme } from '../themes';
import { didYouMean } from './didyoumean';
import { type LinkTable, linkTable, parseRef, resolveLinks } from './links';

export type Issue = { line?: number; tag?: string; message: string };

type Body = 'children' | 'text' | 'description' | 'label' | 'caption' | 'lede' | 'data' | 'none' | 'columns';
type TagDef = { component: string; body: Body; primary?: string };

/** Block tags. Attribute names = the component's prop names (see schema.ts), plus `query`. */
export const TAGS: Record<string, TagDef> = {
  band: { component: 'Band', body: 'children', primary: 'tone' },
  section: { component: 'Section', body: 'children', primary: 'title' },
  columns: { component: 'Columns', body: 'columns' },
  column: { component: 'Column', body: 'children' },
  grid: { component: 'Grid', body: 'children', primary: 'columns' },
  card: { component: 'Card', body: 'children', primary: 'title' },
  tabs: { component: 'Tabs', body: 'children' },
  tab: { component: 'Tab', body: 'children', primary: 'label' },
  callout: { component: 'Callout', body: 'children', primary: 'title' },
  hero: { component: 'Hero', body: 'lede', primary: 'title' },
  divider: { component: 'Divider', body: 'none' },
  text: { component: 'Text', body: 'text' },
  caption: { component: 'Caption', body: 'text' },
  note: { component: 'Note', body: 'text', primary: 'label' },
  image: { component: 'Image', body: 'caption', primary: 'src' },
  'entity-card': { component: 'EntityCard', body: 'none', primary: 'entity' },
  'space-card': { component: 'SpaceCard', body: 'none', primary: 'space' },
  'claim-card': { component: 'ClaimCard', body: 'none', primary: 'claim' },
  'claim-vote': { component: 'ClaimVote', body: 'none', primary: 'claim' },
  split: { component: 'Split', body: 'none', primary: 'claim' },
  'fact-card': { component: 'FactCard', body: 'description', primary: 'fact' },
  references: { component: 'References', body: 'none', primary: 'title' },
  sources: { component: 'Sources', body: 'none', primary: 'title' },
  stat: { component: 'Stat', body: 'description', primary: 'value' },
  'stat-row': { component: 'StatRow', body: 'children' },
  meter: { component: 'Meter', body: 'label', primary: 'value' },
  input: { component: 'Input', body: 'none', primary: 'name' },
  choice: { component: 'Choice', body: 'none', primary: 'name' },
  table: { component: 'Table', body: 'data', primary: 'query' },
  chart: { component: 'Chart', body: 'data', primary: 'kind' },
  graph: { component: 'Graph', body: 'none', primary: 'query' },
  list: { component: 'List', body: 'none', primary: 'query' },
};
/** Inline tags: compile to geo: markdown links. */
export const INLINE_TAGS = ['entity', 'space', 'claim', 'fact'];
export const DECL_TAGS = ['query', 'value', 'new-entity'];
export const ALL_TAGS = [...Object.keys(TAGS), ...INLINE_TAGS, ...DECL_TAGS];

export const tagOf = (component: string) =>
  Object.entries(TAGS).find(([, d]) => d.component === component)?.[0] ?? component;

export function allowedAttrs(tag: string): string[] {
  const d = TAGS[tag];
  if (!d) return [];
  const shape = Object.keys(
    (components[d.component]?.props as unknown as { shape: Record<string, unknown> }).shape ?? {}
  );
  const extra: string[] = [];
  if (components[d.component]?.data) extra.push('query');
  if (d.component === 'FactCard') extra.push('fact');
  return [...shape, ...extra];
}

export { lev, didYouMean } from './didyoumean';

// ---------------------------------------------------------------------------
// geo hrefs in primaries/attributes: accept bare ids, "geo:…", "claim/ID", "fact/E/P@S" interchangeably.

function stripGeo(s: string, kind: string): string {
  let v = s.trim().replace(/^geo:/, '');
  if (v.startsWith(kind + '/')) v = v.slice(kind.length + 1);
  return v;
}
export function parseFactString(s: string): { entity: string; property: string; space?: string } | null {
  const v = stripGeo(s, 'fact');
  const [path, space] = v.split('@');
  const [entity, property] = path.split('/');
  if (!entity || !property) return null;
  return space ? { entity, property, space } : { entity, property };
}

// ---------------------------------------------------------------------------
// Markdown serialization of Markdoc inline/block nodes (inline tags -> geo: links)

const line = (n: Node) => (n.lines?.length ? n.lines[0] + 1 : undefined);

function inlineTagHref(n: Node, issues: Issue[]): string | null {
  const a = n.attributes as Record<string, unknown>;
  const p = String(a.primary ?? a.id ?? '');
  switch (n.tag) {
    case 'entity': {
      const id = stripGeo(p || String(a.entity ?? ''), 'entity');
      const sp = a.space ? '@' + stripGeo(String(a.space), 'space') : '';
      return id ? `geo:${id.includes('@') ? id : id + sp}` : null;
    }
    case 'space':
      return p || a.space ? `geo:space/${stripGeo(p || String(a.space), 'space')}` : null;
    case 'claim':
      return p || a.claim ? `geo:claim/${stripGeo(p || String(a.claim), 'claim').split('@')[0]}` : null;
    case 'fact': {
      const f = p
        ? parseFactString(p)
        : a.entity && a.property
          ? { entity: String(a.entity), property: String(a.property), space: a.space ? String(a.space) : undefined }
          : null;
      if (!f) {
        issues.push({
          line: line(n),
          tag: 'fact',
          message: 'needs "ENTITY/PROPERTY@SPACE" (an entity id and the property id from its values)',
        });
        return null;
      }
      return `geo:fact/${f.entity}/${f.property}${f.space ? '@' + f.space : ''}`;
    }
  }
  return null;
}

/** Tag nodes the compiler used; any other tag in the AST was silently dropped (publish gate). */
let CONSUMED: Set<Node> = new Set();

export function inlineMd(nodes: Node[], issues: Issue[]): string {
  let s = '';
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        s += String(n.attributes.content ?? '');
        break;
      case 'strong':
        s += `**${inlineMd(n.children, issues)}**`;
        break;
      case 'em':
        s += `*${inlineMd(n.children, issues)}*`;
        break;
      case 's':
        s += `~~${inlineMd(n.children, issues)}~~`;
        break;
      case 'code':
        s += '`' + String(n.attributes.content ?? '') + '`';
        break;
      case 'link':
        s += `[${inlineMd(n.children, issues)}](${n.attributes.href})`;
        break;
      case 'image':
        s += `![${n.attributes.alt ?? ''}](${n.attributes.src})`;
        break;
      case 'hardbreak':
        s += '  \n';
        break;
      case 'softbreak':
        s += '\n';
        break;
      case 'inline':
        s += inlineMd(n.children, issues);
        break;
      case 'tag': {
        CONSUMED.add(n);
        if (n.tag && INLINE_TAGS.includes(n.tag)) {
          const href = inlineTagHref(n, issues);
          const label = inlineMd(n.children, issues) || (n.attributes.label as string) || '';
          if (href) s += `[${label}](${href})`;
        } else if (n.tag && TAGS[n.tag]) {
          issues.push({
            line: line(n),
            tag: n.tag,
            message: `{% ${n.tag} %} is a block tag; put it on its own line (blank lines around it), not inside a sentence. Inline you can use links: [label](graph://…) or {% entity %} {% claim %} {% fact %} {% space %}`,
          });
        } else {
          issues.push({ line: line(n), tag: n.tag, message: unknownTagMsg(n.tag ?? '') });
        }
        break;
      }
      default:
        if (n.children?.length) s += inlineMd(n.children, issues);
    }
  }
  return s;
}

function blockMd(n: Node, issues: Issue[], indent = ''): string {
  switch (n.type) {
    case 'paragraph':
      return inlineMd(n.children, issues);
    case 'heading':
      return '#'.repeat(Number(n.attributes.level) || 2) + ' ' + inlineMd(n.children, issues);
    case 'hr':
      return '---';
    case 'fence':
      return '```\n' + String(n.attributes.content ?? '').replace(/\n$/, '') + '\n```';
    case 'blockquote':
      return n.children
        .map(c => blockMd(c, issues))
        .join('\n\n')
        .split('\n')
        .map(l => '> ' + l)
        .join('\n');
    case 'list': {
      const ordered = !!n.attributes.ordered;
      return n.children
        .map((item, i) => {
          const marker = ordered ? `${i + 1}. ` : '- ';
          const parts = item.children.map(c =>
            c.type === 'inline' ? inlineMd([c], issues) : blockMd(c, issues, indent + '   ')
          );
          return marker + parts.join('\n').split('\n').join('\n   ');
        })
        .join('\n');
    }
    case 'inline':
      return inlineMd([n], issues);
    default:
      return '';
  }
}

/** Unwraps a paragraph holding only block tags (a one-line `{% stat %}…{% /stat %}` parses as inline). */
function unwrap(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const n of nodes) {
    if (n.type === 'paragraph' && n.children.length === 1 && n.children[0].type === 'inline') {
      const parts = n.children[0].children.filter(
        c =>
          !(
            c.type === 'softbreak' ||
            c.type === 'hardbreak' ||
            (c.type === 'text' && !String(c.attributes.content ?? '').trim())
          )
      );
      if (parts.length && parts.every(c => c.type === 'tag' && c.tag && !INLINE_TAGS.includes(c.tag))) {
        out.push(...parts);
        continue;
      }
    }
    out.push(n);
  }
  return out;
}

// ---------------------------------------------------------------------------

function unknownTagMsg(tag: string): string {
  const g = didYouMean(tag, ALL_TAGS);
  return `unknown tag {% ${tag} %}${g ? ` — did you mean {% ${g} %}?` : ''} Tags: ${ALL_TAGS.join(', ')}`;
}

const NUM = /^-?\$?[\d,]*\.?\d+%?$/;
function cellValue(s: string): string | number {
  const t = s.trim();
  if (/^-?[\d,]*\.?\d+$/.test(t) && !/^0\d/.test(t)) {
    const n = Number(t.replace(/,/g, ''));
    if (Number.isFinite(n)) return n;
  }
  return t;
}

/** A markdown table node -> literal data + column defs. */
function tableData(n: Node, issues: Issue[]) {
  const thead = n.children.find(c => c.type === 'thead');
  const tbody = n.children.find(c => c.type === 'tbody');
  const headRow = thead?.children[0];
  const headers = (headRow?.children ?? []).map(th => inlineMd(th.children, issues).trim());
  const aligns = (headRow?.children ?? []).map(th => th.attributes.align as string | undefined);
  const data: Record<string, string | number | null>[] = [];
  for (const tr of tbody?.children ?? []) {
    const row: Record<string, string | number | null> = {};
    tr.children.forEach((td, i) => {
      const h = headers[i];
      if (h == null) return;
      const v = inlineMd(td.children, issues).trim();
      row[h] = v === '' ? null : cellValue(v);
    });
    data.push(row);
  }
  void NUM;
  return { headers, aligns, data };
}

// ---------------------------------------------------------------------------

export type Compiled = {
  doc: PageDoc;
  errors: Issue[];
  warnings: Issue[];
  /** tree path / "queries.x" / "values.x" -> { line, tag } */
  where: Map<string, { line?: number; tag?: string }>;
  /** prose text (outside links) with lines, for the unlinked-mention check */
  prose: { line?: number; text: string }[];
  /** All {% chart %} without a title, etc. */
  sourceLines: string[];
  /** frontmatter links table (alias -> ref), for messages */
  links?: LinkTable;
};

function parseFrontmatter(src: string, issues: Issue[]): Record<string, unknown> {
  if (!src.trim()) return {};
  try {
    const parsed = yaml.load(src, { schema: yaml.JSON_SCHEMA });
    if (parsed == null) return {};
    if (typeof parsed !== 'object' || Array.isArray(parsed)) {
      issues.push({ line: 1, message: 'frontmatter must be a map of key: value lines' });
      return {};
    }
    return parsed as Record<string, unknown>;
  } catch (e) {
    issues.push({ line: 1, message: `frontmatter is not valid YAML: ${(e as Error).message}` });
    return {};
  }
}

/** In table rows, `{{x | format}}` would split the cell at its pipe: escape it so the cell keeps it. */
export function escapeTablePipes(source: string): string {
  return source.replace(/^([ \t]*\|.*)$/gm, line =>
    line.replace(/\{\{[^}]*\}\}/g, m => m.replace(/(?<!\\)\|/g, '\\|'))
  );
}

export function compile(source: string): Compiled {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const where = new Map<string, { line?: number; tag?: string }>();
  const prose: { line?: number; text: string }[] = [];
  const ast = Markdoc.parse(escapeTablePipes(source));
  CONSUMED = new Set();

  // syntax errors Markdoc attached to nodes
  for (const n of ast.walk()) {
    for (const e of n.errors ?? []) {
      let msg = e.message;
      if (e.id === 'missing-closing')
        msg = `{% ${n.tag} %} is never closed: add {% /${n.tag} %}, or self-close it as {% ${n.tag} … /%}`;
      else if (e.id === 'missing-opening')
        msg = `closing tag has no matching opening tag (check the tags above are closed in order)`;
      else if (/^Expected/.test(msg))
        msg = `cannot parse this tag (${msg}). Attribute values must be "double-quoted strings", numbers, true/false, ["arrays"] or {key: "objects"}`;
      errors.push({ line: line(n), tag: n.tag, message: msg });
    }
  }
  // publish gate, part 1: tag syntax Markdoc could not parse is left as raw "{%" / "%}" text
  for (const n of ast.walk())
    if (n.type === 'text' && /\{%|%\}/.test(String(n.attributes.content ?? '')))
      errors.push({
        line: line(n),
        message: `could not parse tag "${String(n.attributes.content).trim().slice(0, 80)}": check quotes, = signs and brackets. Strings need "double quotes"; arrays look like ["a", "b"]; objects like {field: "x", label: "Y"}`,
      });
  // ... or sits inside an attribute string, where it would print as text
  for (const n of ast.walk())
    if (n.type === 'tag')
      for (const [k, v] of Object.entries(n.attributes ?? {}))
        if (typeof v === 'string' && /\{%|%\}/.test(v))
          errors.push({
            line: line(n),
            tag: n.tag,
            message: `${k}="…" contains a {% tag %}; tags cannot go inside attribute strings. Use a link instead: [label](graph://ID)`,
          });

  const fmText = String(ast.attributes.frontmatter ?? '');
  const fm = parseFrontmatter(fmText, errors);
  const links: LinkTable = linkTable(fm.links, fmText.split('\n'), errors);
  resolveLinks(ast, links, errors);
  const doc: PageDoc = { tree: { type: 'Page', children: [] } };
  const allowedFm = ['title', 'subtitle', 'theme', 'description', 'card', 'colors', 'values', 'links'];
  for (const k of Object.keys(fm))
    if (!allowedFm.includes(k))
      errors.push({ line: 1, message: `unknown frontmatter key "${k}" (allowed: ${allowedFm.join(', ')})` });
  // Link preview fields: a bad one only costs the preview, so these are warnings.
  if (fm.description !== undefined && typeof fm.description !== 'string')
    warnings.push({ line: 1, message: 'description must be text (the link preview summary)' });
  for (const message of cardIssues(fm.card)) warnings.push({ line: 1, message });
  if (typeof fm.title === 'string') doc.title = fm.title;
  if (fm.theme !== undefined) {
    if (isThemeName(fm.theme)) {
      if (pageTheme(fm.theme)) doc.theme = fm.theme;
    } else {
      const name = String(fm.theme);
      const g = didYouMean(name, THEME_NAMES);
      errors.push({
        line: 1,
        message: `unknown theme "${name}"${g ? ` — did you mean "${g}"?` : ''} (themes: ${THEME_NAMES.join(', ')})`,
      });
    }
  }
  if (fm.colors && typeof fm.colors === 'object') doc.colors = fm.colors as Record<string, string>;
  if (fm.values && typeof fm.values === 'object') {
    doc.values = {};
    for (const [k, v] of Object.entries(fm.values as Record<string, unknown>)) {
      doc.values[k] = v as never;
      // { claim: "@motion", count: supporting }: the claim takes a links alias like tag attributes do
      const c = v && typeof v === 'object' ? (v as { claim?: unknown }).claim : undefined;
      if (typeof c === 'string') {
        const alias = /^@([A-Za-z][\w-]*)$/.exec(c.trim());
        const e = alias ? links.entries.get(alias[1]) : null;
        if (alias && !e)
          errors.push({ line: 1, message: `values.${k}: @${alias[1]} is not in the frontmatter links table` });
        else if (e) links.used.add(alias![1]);
        const id = e ? e.ref.id : (parseRef(c)?.id ?? c);
        doc.values[k] = { ...(v as object), claim: id } as never;
      }
      where.set(`values.${k}`, { line: 1, tag: 'frontmatter values' });
    }
  }
  const queries: Record<string, Record<string, unknown>> = {};
  const newEntities: NewEntity[] = [];

  const visitBody = (nodes: Node[], parentPath: string, parentTag: string | undefined): PageNode[] => {
    const out: PageNode[] = [];
    let mdBuf: string[] = [];
    let mdLine: number | undefined;
    const flush = () => {
      if (mdBuf.length) {
        const path = `${parentPath}.children[${out.length}]`;
        where.set(path, { line: mdLine, tag: 'text' });
        out.push({ type: 'Text', props: { text: mdBuf.join('\n\n') } });
      }
      mdBuf = [];
      mdLine = undefined;
    };
    for (const n of unwrap(nodes)) {
      if (n.type === 'tag' && n.tag && DECL_TAGS.includes(n.tag)) {
        declareTag(n);
        continue;
      }
      if (n.type === 'heading') {
        flush();
        const path = `${parentPath}.children[${out.length}]`;
        where.set(path, { line: line(n), tag: 'heading' });
        out.push({
          type: 'Heading',
          props: { text: inlineMd(n.children, errors), level: Math.min(4, Number(n.attributes.level) || 2) },
        });
        continue;
      }
      if (n.type === 'table') {
        flush();
        const path = `${parentPath}.children[${out.length}]`;
        where.set(path, { line: line(n), tag: 'table' });
        const t = tableData(n, errors);
        out.push({
          type: 'Table',
          props: {
            data: t.data,
            columns: t.headers.map((h, i) => (t.aligns[i] === 'right' ? { field: h, align: 'right' } : h)),
          },
        });
        continue;
      }
      if (n.type === 'tag') {
        const tag = n.tag ?? '';
        if (INLINE_TAGS.includes(tag)) {
          // an inline tag on its own line: treat as a paragraph
          mdBuf.push(inlineMd([n], errors));
          mdLine ??= line(n);
          continue;
        }
        if (!TAGS[tag]) {
          CONSUMED.add(n);
          errors.push({ line: line(n), tag, message: unknownTagMsg(tag) });
          continue;
        }
        flush();
        const path = `${parentPath}.children[${out.length}]`;
        const node = visitTag(n, path, parentTag);
        if (node) out.push(node);
        continue;
      }
      // paragraph/list/blockquote/fence/hr -> markdown text
      if (n.type === 'paragraph') collectProse(n);
      if (n.type === 'list') for (const c of n.walk()) if (c.type === 'inline') collectProse(c);
      const md = blockMd(n, errors);
      if (md.trim()) {
        mdBuf.push(md);
        mdLine ??= line(n);
      }
    }
    flush();
    return out;
  };

  const collectProse = (n: Node) => {
    const parts: string[] = [];
    const rec = (x: Node) => {
      if (x.type === 'link' || x.type === 'tag' || x.type === 'code') {
        // ¤: an empty-label fact link, whose value the words before it name
        const fact = x.type === 'link' && !x.children.length && /^geo:fact\//.test(String(x.attributes.href ?? ''));
        parts.push(fact ? ' ¤ ' : ' ¶ ');
        return;
      }
      if (x.type === 'text') parts.push(String(x.attributes.content ?? ''));
      else if (x.type === 'softbreak' || x.type === 'hardbreak') parts.push(' ');
      else x.children.forEach(rec);
    };
    n.children.forEach(rec);
    prose.push({ line: line(n), text: parts.join('') });
  };

  const declareTag = (n: Node) => {
    CONSUMED.add(n);
    const a = { ...(n.attributes as Record<string, unknown>) };
    const l = line(n);
    const name = String(a.primary ?? a.name ?? '');
    delete a.primary;
    delete a.name;
    if (n.tag === 'query') {
      if (!name) {
        errors.push({ line: l, tag: 'query', message: 'needs a name: {% query "my-name" types=[…] /%}' });
        return;
      }
      if (queries[name]) errors.push({ line: l, tag: 'query', message: `query "${name}" is declared twice` });
      queries[name] = a;
      where.set(`queries.${name}`, { line: l, tag: 'query' });
    } else if (n.tag === 'value') {
      if (!name || !/^[A-Za-z_]\w*$/.test(name)) {
        errors.push({
          line: l,
          tag: 'value',
          message: 'needs an identifier name: {% value "ratio" expr="power / onsite" /%}',
        });
        return;
      }
      doc.values ??= {};
      if ('expr' in a) doc.values[name] = String(a.expr);
      else if ('value' in a) doc.values[name] = a.value as number;
      else if ('query' in a) doc.values[name] = a as never;
      else if ('claim' in a) doc.values[name] = { claim: String(a.claim), count: a.count as never };
      else {
        errors.push({
          line: l,
          tag: 'value',
          message:
            'needs value=NUMBER, expr="a / b", query="name" field="Field" [row="ID"] [aggregate="sum"], or claim="@motion" count="supporting|opposing"',
        });
        return;
      }
      where.set(`values.${name}`, { line: l, tag: 'value' });
    } else {
      const slug = name.replace(/^geo:/, '').replace(/^new:/, '');
      if (!/^[a-z0-9-]+$/.test(slug)) {
        errors.push({
          line: l,
          tag: 'new-entity',
          message: `id must be a lowercase slug like "acme-robotics" (got "${name}")`,
        });
        return;
      }
      const allowed = ['label', 'description', 'types', 'relations'];
      for (const k of Object.keys(a))
        if (!allowed.includes(k))
          errors.push({
            line: l,
            tag: 'new-entity',
            message: `unknown attribute ${k} (allowed: name/"slug", label, description, types, relations)`,
          });
      newEntities.push({
        id: `new:${slug}`,
        name: String(a.label ?? slug),
        ...(a.description ? { description: String(a.description) } : {}),
        ...(a.types ? { types: a.types as string[] } : {}),
        ...(a.relations ? { relations: a.relations as Record<string, string[]> } : {}),
      });
      where.set(`new:${slug}`, { line: l, tag: 'new-entity' });
    }
  };

  const visitTag = (n: Node, path: string, parentTag: string | undefined): PageNode | null => {
    CONSUMED.add(n);
    const tag = n.tag!;
    const def = TAGS[tag];
    const l = line(n);
    where.set(path, { line: l, tag });
    const attrs = { ...(n.attributes as Record<string, unknown>) };
    const props: Record<string, unknown> = {};
    const node: PageNode = { type: def.component };
    if ('primary' in attrs) {
      if (!def.primary)
        errors.push({
          line: l,
          tag,
          message: `{% ${tag} %} takes no unnamed value; use named attributes: ${allowedAttrs(tag).join(', ')}`,
        });
      else if (def.primary in attrs) errors.push({ line: l, tag, message: `${def.primary} given twice` });
      else attrs[def.primary] = attrs.primary;
      delete attrs.primary;
    }
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'query' && components[def.component]?.data) {
        node.query = v as string;
        continue;
      }
      props[k] = v;
    }
    // link-ish attributes: accept geo: hrefs
    if (typeof props.entity === 'string') {
      const e = stripGeo(props.entity, 'entity');
      const [id, sp] = e.split('@');
      props.entity = id;
      if (sp && props.space == null && def.component !== 'Hero' && def.component !== 'Image') props.space = sp;
    }
    if (typeof props.space === 'string') props.space = stripGeo(props.space, 'space');
    if (typeof props.claim === 'string') props.claim = stripGeo(props.claim, 'claim').split('@')[0]; // a claim card always shows all its spaces
    if (def.component === 'FactCard' && props.fact != null) {
      const f = typeof props.fact === 'string' ? parseFactString(props.fact) : null;
      if (!f) {
        if (!errors.some(e => e.line === l))
          errors.push({
            line: l,
            tag,
            message: 'fact must be "ENTITY/PROPERTY@SPACE" (an entity id and the property id from its values)',
          });
      } else Object.assign(props, f);
      delete props.fact;
    }
    if (def.component === 'Stat' && typeof props.fact === 'string') {
      const f = parseFactString(props.fact);
      if (!f) {
        if (!errors.some(e => e.line === l))
          errors.push({
            line: l,
            tag,
            message: 'fact must be "ENTITY/PROPERTY@SPACE" (an entity id and the property id from its values)',
          });
      } else props.fact = f;
    }
    // prose in attributes (intro, title is not prose) feeds the unlinked-mention check
    for (const k of ['intro', 'lede', 'description', 'caption', 'text'])
      if (typeof props[k] === 'string')
        prose.push({ line: l, text: (props[k] as string).replace(/\[[^\]]*\]\([^)]*\)/g, ' ¶ ') });

    const BLOCK = new Set(['paragraph', 'heading', 'list', 'table', 'fence', 'blockquote', 'hr', 'tag']);
    let kids = unwrap(n.children);
    if (
      kids.length &&
      kids.some(c => !BLOCK.has(c.type) || (c.type === 'tag' && c.tag && INLINE_TAGS.includes(c.tag)))
    ) {
      // one-line form {% tag %}inline text{% /tag %}: wrap the inline content in a paragraph
      const inl = new Markdoc.Ast.Node('inline', {}, kids);
      inl.lines = n.lines;
      const para = new Markdoc.Ast.Node('paragraph', {}, [inl]);
      para.lines = n.lines;
      kids = [para];
    }
    const tagsIn = (ns: Node[]) =>
      ns.filter(c => c.type === 'tag' && c.tag && !INLINE_TAGS.includes(c.tag) && !DECL_TAGS.includes(c.tag));
    const nonTags = (ns: Node[]) => ns.filter(c => !(c.type === 'tag' && c.tag && !INLINE_TAGS.includes(c.tag)));
    const mdOf = (ns: Node[]) => {
      ns.forEach(c => {
        if (c.type === 'paragraph') collectProse(c);
      });
      return ns
        .map(c =>
          c.type === 'tag' && c.tag && INLINE_TAGS.includes(c.tag) ? inlineMd([c], errors) : blockMd(c, errors)
        )
        .filter(s => s.trim())
        .join('\n\n');
    };
    // children/columns bodies go through visitBody, which declares queries itself
    if (def.body !== 'children' && def.body !== 'columns')
      kids.filter(c => c.type === 'tag' && c.tag && DECL_TAGS.includes(c.tag)).forEach(declareTag);

    switch (def.body) {
      case 'children':
        node.children = visitBody(kids, path, tag);
        break;
      case 'columns': {
        const colTags = kids.filter(c => c.type === 'tag' && c.tag === 'column');
        if (colTags.length) {
          node.children = visitBody(kids, path, tag);
        } else {
          // split on --- into columns
          const groups: Node[][] = [[]];
          for (const c of kids) {
            if (c.type === 'hr') groups.push([]);
            else groups[groups.length - 1].push(c);
          }
          if (groups.length < 2)
            errors.push({
              line: l,
              tag,
              message:
                'columns needs {% column %} … {% /column %} children, or content split by a line with --- between columns',
            });
          node.children = groups.map((g, i) => {
            const cp = `${path}.children[${i}]`;
            where.set(cp, { line: g[0] ? line(g[0]) : l, tag: 'column' });
            return { type: 'Column', children: visitBody(g, cp, 'column') };
          });
        }
        break;
      }
      case 'lede': {
        const md = mdOf(nonTags(kids).filter(c => c.type !== 'table'));
        if (md) props.lede = props.lede ? `${props.lede}\n\n${md}` : md;
        const t = tagsIn(kids);
        if (t.length) node.children = visitBody(t, path, tag);
        break;
      }
      case 'data': {
        const tbl = kids.find(c => c.type === 'table');
        if (tbl) {
          if (props.data || node.query)
            errors.push({
              line: l,
              tag,
              message: 'give data either as a markdown table in the body, data=[…], or query=… — not several',
            });
          const t = tableData(tbl, errors);
          // charts draw plain labels: [label](geo:…) in a cell becomes "label"
          if (def.component === 'Chart')
            for (const r of t.data)
              for (const k of Object.keys(r))
                if (typeof r[k] === 'string' && !/^\[[^\]]*\]\(geo:fact\//.test((r[k] as string).trim()))
                  r[k] = (r[k] as string).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
          props.data = t.data;
          if (def.component === 'Table' && !props.columns)
            props.columns = t.headers.map((h, i) => (t.aligns[i] === 'right' ? { field: h, align: 'right' } : h));
          if (def.component === 'Chart') {
            props.x ??= t.headers[0];
            if (props.y == null) {
              const numeric = t.headers
                .slice(1)
                .filter(h =>
                  t.data.some(
                    r =>
                      typeof r[h] === 'number' ||
                      /^(\{\{[^}|]+\}\}|\[[^\]]*\]\(geo:fact\/[^)]+\))$/.test(String(r[h] ?? '').trim())
                  )
                );
              if (numeric.length) props.y = numeric.length === 1 ? numeric[0] : numeric;
              else if (!props.aggregate)
                errors.push({
                  line: l,
                  tag,
                  message: `the table has no numeric column to plot (columns: ${t.headers.join(', ')}). Use plain numbers like 17400000000 (no units or commas-with-text), or {{valueName}}, or a cell that is exactly a fact link [](@name), or set y= / aggregate="count"`,
                });
            }
          }
        }
        const rest = nonTags(kids).filter(c => c.type !== 'table');
        const md = mdOf(rest);
        if (md) {
          if (def.component === 'Chart') props.caption = props.caption ? `${props.caption}\n\n${md}` : md;
          else
            errors.push({
              line: l,
              tag,
              message: `only a markdown table may go inside {% ${tag} %}; put prose outside it`,
            });
        }
        for (const t of tagsIn(kids))
          errors.push({ line: line(t), tag: t.tag, message: `{% ${t.tag} %} cannot go inside {% ${tag} %}` });
        break;
      }
      case 'none':
        for (const c of kids) {
          if (c.type === 'tag' || nonTags([c]).length) {
            errors.push({
              line: line(c) ?? l,
              tag,
              message: `{% ${tag} %} has no body: self-close it as {% ${tag} … /%}`,
            });
            break;
          }
        }
        break;
      default: {
        // body markdown -> a markdown prop (text, description, label, caption)
        const md = mdOf(nonTags(kids));
        if (md) props[def.body] = props[def.body] ? `${props[def.body]}\n\n${md}` : md;
        for (const t of tagsIn(kids))
          errors.push({
            line: line(t),
            tag: t.tag,
            message: `{% ${t.tag} %} cannot go inside {% ${tag} %} (only text goes there). Wrap them both in a {% card %} or {% column %} instead`,
          });
      }
    }
    void parentTag;
    if (Object.keys(props).length) node.props = props;
    return node;
  };

  doc.tree.children = visitBody(ast.children, 'tree', undefined);
  // The page header shows the front matter title and subtitle, unless the page opens with a hero,
  // which already carries the headline (title and subtitle then serve only Name and the share card).
  const first = doc.tree.children[0];
  const opensWithHero = first?.type === 'Hero' || (first?.type === 'Band' && first.children?.[0]?.type === 'Hero');
  if (!opensWithHero && (doc.title?.trim() || fm.subtitle))
    doc.tree.props = {
      ...(doc.title?.trim() ? { title: doc.title.trim() } : {}),
      ...(fm.subtitle ? { subtitle: String(fm.subtitle) } : {}),
    };
  if (Object.keys(queries).length) doc.queries = queries;

  // new: links used without a {% new-entity %}: declare automatically from the link label
  const declared = new Set(newEntities.map(e => e.id));
  const newRe = /\[([^\]]*)\]\(geo:new:([a-z0-9-]+)\)/g;
  const scan = (v: unknown) => {
    if (typeof v === 'string')
      for (const m of v.matchAll(newRe)) {
        const id = `new:${m[2]}`;
        if (!declared.has(id)) {
          declared.add(id);
          newEntities.push({ id, name: m[1] || m[2] });
          warnings.push({
            message: `"${m[1] || m[2]}" (geo:new:${m[2]}) is a new entity with no {% new-entity "${m[2]}" label="…" description="…" /%}; add one so readers see what it is`,
          });
        }
      }
    else if (v && typeof v === 'object') Object.values(v).forEach(scan);
  };
  scan(doc.tree);
  if (newEntities.length) doc.newEntities = newEntities;

  // publish gate, part 2: every tag must have been used; a tag the compiler never reached (inside a list
  // item, heading, blockquote or table cell) would silently disappear from the page
  for (const n of ast.walk()) {
    if (n.type !== 'tag' || CONSUMED.has(n)) continue;
    const l = line(n);
    if (errors.some(e => e.line === l)) continue; // already explained
    errors.push({
      line: l,
      tag: n.tag,
      message: `{% ${n.tag} %} would be dropped from the page: tags cannot go inside list items, headings, quotes or table cells. Put it on its own line with blank lines around it${n.tag && INLINE_TAGS.includes(n.tag) ? ', or use a link [label](graph://…)' : ''}`,
    });
  }
  for (const [name, e] of links.entries)
    if (!links.used.has(name))
      warnings.push({
        line: e.line,
        tag: 'links',
        message: `links.${name} is never used; remove it or link it with [label](@${name})`,
      });

  return { doc, errors, warnings, where, prose, sourceLines: source.split('\n'), links };
}
