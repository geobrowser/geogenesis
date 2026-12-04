/**
 * Static checks (components, props, structure, links, queries) plus online checks against Geo: linked
 * things exist (with "did you mean"), queries run, and chart and table fields exist.
 */
import { COLOR_ROLES, snapColor } from '../format';
import {
  availableFields,
  fieldExists,
  getEntity,
  getField,
  getProperty,
  normalizeId,
  runQuery,
  searchEntities,
  toNumber,
} from '../geo';
import type { Query, Row } from '../geo';
import { FIXTURES_UNAVAILABLE, fixtureData } from '../geo/fixture-source';
import { type Ambiguity, ambiguityMessage, findAmbiguities } from './ambiguity';
import { compile } from './expr';
import { collectRefs, refKey, refsInNode, resolveRefs } from './refs';
import { PageDocSchema, QuerySchema, componentNames, components, isStanceValue } from './schema';
import type { PageDoc, PageNode } from './schema';
import { stanceProblem } from './stance';
import { checkRenderedText } from './textcheck';

export type Issue = { path: string; message: string };
export type ValidationResult = {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  ambiguous?: Ambiguity[];
  stats?: { queries: Record<string, number>; links: number };
};

function closest(name: string, options: string[]): string | undefined {
  const lower = name.toLowerCase();
  return (
    options.find(o => o.toLowerCase() === lower) ??
    options.find(o => lower.includes(o.toLowerCase()) || o.toLowerCase().includes(lower))
  );
}

function zodIssues(
  path: string,
  err: { issues: { path: PropertyKey[]; message: string; code?: string; keys?: string[] }[] }
): Issue[] {
  return err.issues.map(i => ({
    path: [path, ...i.path.map(String)].filter(Boolean).join('.'),
    message: i.code === 'unrecognized_keys' && i.keys ? `unknown prop(s): ${i.keys.join(', ')}` : i.message,
  }));
}

export function nodeQueryKey(node: PageNode, path: string): string | undefined {
  if (node.query == null) return undefined;
  return typeof node.query === 'string' ? node.query : `inline:${path}`;
}

function fieldList(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v))
    return v.flatMap(x =>
      typeof x === 'string'
        ? [x]
        : x && typeof x === 'object' && 'field' in x && (x as { field?: unknown }).field
          ? [String((x as { field: unknown }).field)]
          : []
    );
  return [];
}

export function walk(
  node: PageNode,
  path: string,
  fn: (n: PageNode, path: string, parent?: PageNode) => void,
  parent?: PageNode
) {
  fn(node, path, parent);
  node.children?.forEach((c, i) => walk(c, `${path}.children[${i}]`, fn, node));
}

/** Layout advice shown as warnings, never errors; each message says how to fix it. */
export function layoutWarnings(doc: PageDoc): Issue[] {
  const out: Issue[] = [];
  let prevTone: string | null = null;
  doc.tree.children?.forEach((n, i) => {
    if (n.type !== 'Band') {
      prevTone = null;
      return;
    }
    const tone = (n.props as { tone?: string } | undefined)?.tone ?? 'light';
    if (tone === prevTone)
      out.push({
        path: `tree.children[${i}]`,
        message: `this band has the same tone ("${tone}") as the band before it, so the two read as one: merge them, or give one a different tone (light, muted, dark)`,
      });
    prevTone = tone;
  });
  let statRows = 0;
  let votes = 0;
  walk(doc.tree, 'tree', (n, path) => {
    if (n.type === 'Columns') {
      const p = (n.props ?? {}) as { ratio?: string; widths?: number[] };
      if (p.ratio && p.widths) out.push({ path, message: 'both ratio and widths: widths wins; keep one' });
      else if (p.ratio && n.children?.length !== 2)
        out.push({
          path,
          message: `ratio="${p.ratio}" is for two columns; for ${n.children?.length ?? 0} use widths=[…]`,
        });
    }
    if (n.type === 'Column' && !n.children?.length)
      out.push({
        path,
        message: 'this column is empty, leaving a gap beside the other: add content to it or remove the columns',
      });
    if (n.type === 'StatRow' && ++statRows === 2)
      out.push({
        path,
        message: 'a second stat-row: keep one per page, and turn the other numbers into prose or a single stat',
      });
    if (n.type === 'ClaimVote' && ++votes === 3)
      out.push({ path, message: 'a third claim-vote: use one or two per page, each next to the claim it asks about' });
    if (n.type === 'Hero')
      walk(n, path, (c, at) => {
        if (c.type === 'Image' && (c.props as { height?: number } | undefined)?.height == null)
          out.push({
            path: at,
            message:
              "an image in the hero with no height: the page jumps when it loads. Give it height=… (e.g. 320), or use the hero's own image= / entity=",
          });
      });
  });
  return out;
}

type FieldUse = { path: string; queryKey: string; fields: string[]; numeric: string[]; exprs: string[] };

export function validateStatic(input: unknown) {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const fieldUses: FieldUse[] = [];
  const inlineQueries: Record<string, Record<string, unknown>> = {};
  const refPaths = new Map<string, string>(); // ref key -> first path
  const parsed = PageDocSchema.safeParse(input);
  if (!parsed.success)
    return { errors: zodIssues('', parsed.error as never), warnings, fieldUses, inlineQueries, refPaths };
  const doc = parsed.data as PageDoc;
  const queries = doc.queries ?? {};

  for (const [name, q] of Object.entries(queries)) {
    const r = QuerySchema.safeParse(q);
    if (!r.success) errors.push(...zodIssues(`queries.${name}`, r.error as never));
  }
  const valueNames = new Set(Object.keys(doc.values ?? {}));
  const checkExpr = (path: string, src: unknown, rowCtx = false) => {
    if (typeof src !== 'string') return;
    try {
      const c = compile(src);
      for (const id of c.ids)
        if (!valueNames.has(id))
          errors.push({
            path,
            message: `"${id}" is not defined in values (defined: ${[...valueNames].join(', ') || 'none'})`,
          });
      if (c.fields.length && !rowCtx)
        errors.push({ path, message: `[Field] references only work in Table column expr` });
    } catch (e) {
      errors.push({ path, message: `bad expression "${src}": ${(e as Error).message}` });
    }
  };
  for (const [k, v] of Object.entries(doc.values ?? {})) {
    if (typeof v === 'string') checkExpr(`values.${k}`, v);
    else if (typeof v === 'object' && isStanceValue(v)) {
      if (!normalizeId(v.claim)) errors.push({ path: `values.${k}`, message: `claim "${v.claim}" is not a claim id` });
      if (v.count !== 'supporting' && v.count !== 'opposing')
        errors.push({ path: `values.${k}`, message: `count must be "supporting" or "opposing"` });
    } else if (typeof v === 'object' && !(v.query in queries))
      errors.push({ path: `values.${k}`, message: `query "${v.query}" is not defined` });
  }
  const declaredNew = new Set((doc.newEntities ?? []).map(e => e.id));

  for (const [k, v] of Object.entries(doc.colors ?? {}))
    if (!(COLOR_ROLES as readonly string[]).includes(v.toLowerCase()))
      warnings.push({
        path: `colors.${k}`,
        message: `color "${v}" is not a palette role; it renders as ${snapColor(v) ?? 'navy'}. Use a role (primary, accent, highlight, secondary, positive, muted, supports, opposes)`,
      });
  if (doc.tree.type !== 'Page')
    warnings.push({ path: 'tree', message: `root should be a Page (got ${doc.tree.type})` });

  walk(doc.tree, 'tree', (node, path, parent) => {
    const spec = components[node.type];
    const at = `${path}<${node.type}>`;
    if (!spec) {
      const guess = closest(node.type, componentNames);
      errors.push({
        path: at,
        message: `unknown component "${node.type}"${guess ? ` (did you mean ${guess}?)` : ''}. Known: ${componentNames.join(', ')}`,
      });
      return;
    }
    const props = (node.props ?? {}) as Record<string, unknown>;
    const pr = spec.props.safeParse(props);
    if (!pr.success) errors.push(...zodIssues(`${at}.props`, pr.error as never));
    if (node.children?.length && !spec.container)
      errors.push({ path: at, message: `${node.type} cannot have children` });
    errors.push(...checkRenderedText(node.type, props, at));
    const pairs: [string, string][] = [
      ['Tab', 'Tabs'],
      ['Column', 'Columns'],
    ];
    for (const [child, par] of pairs) {
      if (node.type === child && parent?.type !== par)
        errors.push({ path: at, message: `${child} must be a direct child of ${par}` });
      if (node.type === par && node.children?.some(c => c.type !== child))
        errors.push({ path: at, message: `${par} children must all be ${child}` });
    }
    if (node.type === 'Band' && parent && parent.type !== 'Page')
      warnings.push({ path: at, message: 'Band is full-bleed; put it directly under Page' });
    // palette is locked: colors are roles; anything else snaps to the nearest palette color
    for (const k of ['color', 'accent'] as const) {
      const v = (node.props as Record<string, unknown> | undefined)?.[k];
      if (typeof v === 'string' && !(COLOR_ROLES as readonly string[]).includes(v.toLowerCase()))
        warnings.push({
          path: `${at}.props.${k}`,
          message: `color "${v}" is not a palette role; it renders as ${snapColor(v) ?? 'navy'}. Use one of: ${COLOR_ROLES.slice(0, 9).join(', ')}`,
        });
    }

    // data
    const hasLiteral = Array.isArray(props.data);
    if (node.query != null) {
      if (!spec.data) errors.push({ path: at, message: `${node.type} does not take a query` });
      if (typeof node.query === 'string') {
        if (!(node.query in queries))
          errors.push({
            path: at,
            message: `query "${node.query}" is not defined in queries (defined: ${Object.keys(queries).join(', ') || 'none'})`,
          });
      } else {
        const r = QuerySchema.safeParse(node.query);
        if (!r.success) errors.push(...zodIssues(`${at}.query`, r.error as never));
        inlineQueries[`inline:${path}`] = node.query;
      }
    } else if (spec.data === 'required' && !hasLiteral) {
      errors.push({ path: at, message: `${node.type} needs a query or a literal data array` });
    }
    if (node.type === 'EntityCard' && node.query == null && !props.entity)
      errors.push({ path: at, message: 'EntityCard needs an entity id or a query' });
    if (node.type === 'Image' && !props.src && !props.entity)
      errors.push({ path: at, message: 'Image needs src or entity' });
    if (node.type === 'Stat' && props.value == null && props.low == null && props.fact == null && node.query == null)
      errors.push({ path: at, message: 'Stat needs value, low/high, fact, or a query' });
    for (const k of ['value', 'low', 'high', 'max'])
      if (node.type === 'Stat' || node.type === 'Meter') checkExpr(`${at}.props.${k}`, props[k]);

    const qk = nodeQueryKey(node, path);
    if (qk && spec.fieldProps) {
      const fields = spec.fieldProps.flatMap(p => fieldList(props[p]));
      const numeric: string[] = [];
      const exprs: string[] = [];
      if (node.type === 'Chart') {
        const a = props.aggregate as string | undefined;
        if (a !== 'count' && a !== 'distinct') numeric.push(...fieldList(props.y));
        if (props.aggregate == null && props.y == null)
          errors.push({ path: at, message: 'Chart needs y (numeric field) or aggregate (e.g. "count")' });
      }
      if (node.type === 'Stat' && props.field && props.aggregate !== 'count' && props.aggregate !== 'distinct')
        numeric.push(String(props.field));
      if (node.type === 'Table' && Array.isArray(props.columns))
        for (const c of props.columns)
          if (c && typeof c === 'object' && 'expr' in c) {
            exprs.push(String((c as { expr: unknown }).expr));
            checkExpr(`${at}.columns`, (c as { expr: unknown }).expr, true);
          }
      fieldUses.push({ path: at, queryKey: qk, fields, numeric, exprs });
    }

    for (const r of refsInNode(node)) {
      const k = refKey(r);
      if (!refPaths.has(k)) refPaths.set(k, at);
      if (r.kind === 'new' && !declaredNew.has(r.id))
        errors.push({ path: at, message: `"${r.id}" is not declared in newEntities` });
    }
  });

  if (!fixtureData()) {
    for (const [name, q] of Object.entries(queries))
      if ((q as Query).fixture) errors.push({ path: `queries.${name}`, message: FIXTURES_UNAVAILABLE });
    for (const [key, q] of Object.entries(inlineQueries))
      if ((q as Query).fixture) errors.push({ path: key.slice('inline:'.length), message: FIXTURES_UNAVAILABLE });
    for (const [key, at] of refPaths)
      if (key.includes('fixture:')) errors.push({ path: at, message: FIXTURES_UNAVAILABLE });
  }

  warnings.push(...layoutWarnings(doc));
  return { doc, errors, warnings, fieldUses, inlineQueries, refPaths };
}

async function didYouMean(label?: string): Promise<string> {
  if (!label) return '';
  const hits = await searchEntities(label, { limit: 3 }).catch(() => []);
  if (!hits.length) return ` No entity named like "${label}" found — declare it in newEntities if it is new.`;
  return ` Did you mean: ${hits.map(h => `${h.name} ${h.id} (${h.types.map(t => t.name).join('/') || 'untyped'}; in ${h.spaces.map(s => s.name ?? s.id).join(', ')})`).join(' | ')}`;
}

/** Full validation. With online=true (default) it resolves every link against Geo and dry-runs queries. */
export async function validateTree(input: unknown, opts: { online?: boolean } = {}): Promise<ValidationResult> {
  const { doc, errors, warnings, fieldUses, inlineQueries, refPaths } = validateStatic(input);
  if (!doc || errors.length || opts.online === false) return { ok: errors.length === 0, errors, warnings };

  const allQueries: Record<string, Record<string, unknown>> = { ...(doc.queries ?? {}), ...inlineQueries };
  const used = new Set<string>();
  walk(doc.tree, 'tree', (n, p) => {
    const k = nodeQueryKey(n, p);
    if (k) used.add(k);
  });
  for (const v of Object.values(doc.values ?? {})) if (typeof v === 'object' && !isStanceValue(v)) used.add(v.query);
  for (const name of Object.keys(doc.queries ?? {}))
    if (!used.has(name)) warnings.push({ path: `queries.${name}`, message: 'query is never used' });

  const refs = collectRefs(doc);
  const stats: Record<string, number> = {};
  const rowsByKey: Record<string, Row[]> = {};
  const propIds = new Set<string>();
  for (const q of Object.values(allQueries)) {
    if (q.fixture) continue;
    const s = q.sort as { property?: string } | undefined;
    if (s?.property && normalizeId(s.property)) propIds.add(s.property);
  }

  const [resolved, props] = await Promise.all([
    resolveRefs(refs),
    Promise.all([...propIds].map(async p => [p, await getProperty(p).catch(() => null)] as const)),
    Promise.all(
      Object.entries(allQueries)
        .filter(([k]) => used.has(k))
        .map(async ([k, q]) => {
          const where = k.startsWith('inline:') ? k.slice(7) + '.query' : `queries.${k}`;
          try {
            const rows = await runQuery(q as Query);
            rowsByKey[k] = rows;
            stats[k] = rows.length;
            if (!rows.length) warnings.push({ path: where, message: 'query returned 0 rows' });
          } catch (e) {
            errors.push({ path: where, message: `query failed: ${(e as Error).message}` });
          }
        })
    ),
  ]);
  for (const [p, info] of props)
    if (!info) errors.push({ path: 'queries', message: `sort property ${p} does not exist in Geo` });

  // links
  await Promise.all(
    refs.map(async r => {
      const key = refKey(r);
      const at = refPaths.get(key) ?? 'tree';
      const err = resolved.errors.get(key);
      if (err) {
        errors.push({ path: at, message: `${key}: ${err}` });
        return;
      }
      if (r.kind === 'entity') {
        const e = resolved.entities.get(normalizeId(r.id) ?? r.id);
        if (!e) {
          errors.push({ path: at, message: `entity ${r.id} does not exist.${await didYouMean(r.label)}` });
          return;
        }
        if (r.space && !e.spaceIds.includes(normalizeId(r.space)!))
          warnings.push({
            path: at,
            message: `entity "${e.name}" has no data in space ${r.space}; it lives in ${e.spaceIds.map(s => resolved.spaces.get(s)?.name ?? s).join(', ')}`,
          });
      } else if (r.kind === 'space') {
        if (!resolved.spaces.get(normalizeId(r.id)!))
          errors.push({ path: at, message: `space ${r.id} does not exist (search Geo for the space by name)` });
      } else if (r.kind === 'claim') {
        const c = resolved.claims.get(normalizeId(r.id)!);
        if (!c) errors.push({ path: at, message: `claim ${r.id} does not exist.${await didYouMean(r.label)}` });
        else if (!c.isClaim)
          warnings.push({
            path: at,
            message: `"${c.statement}" is not typed Claim (it is ${c.row.types.map(t => t.name).join('/') || 'untyped'}); use an entity link instead?`,
          });
      } else if (r.kind === 'fact') {
        const f = resolved.facts.get(key);
        if (!f) {
          errors.push({ path: at, message: `fact entity ${r.entity} does not exist` });
          return;
        }
        if (!f.bySpace.length) {
          const e = await getEntity(r.entity).catch(() => null);
          const have = e
            ? Object.entries(e.fieldNames)
                .map(([id, n]) => `${n} ${id}`)
                .join(', ')
            : '';
          errors.push({
            path: at,
            message: `"${f.entity.name}" has no value for property ${r.property}. Its properties: ${have}`,
          });
        } else if (r.space && !f.bySpace.some(b => b.spaceId === normalizeId(r.space!))) {
          errors.push({
            path: at,
            message: `"${f.entity.name}" has no ${f.property.name} in space ${r.space}; it has one in: ${f.bySpace.map(b => `${resolved.spaces.get(b.spaceId)?.name ?? ''} ${b.spaceId}`).join(', ')}`,
          });
        }
      }
    })
  );

  // same-name ambiguity: links and proposed new entities whose name other Geo entities share
  const ambItems = [
    ...refs.flatMap(r => {
      if (r.kind !== 'entity' || r.id.startsWith('fixture:')) return [];
      const e = resolved.entities.get(normalizeId(r.id) ?? r.id);
      return e?.name
        ? [{ path: refPaths.get(refKey(r)) ?? 'tree', id: e.id, name: e.name, label: r.label, pinned: !!r.space }]
        : [];
    }),
    ...(doc.newEntities ?? []).map((e, i) => ({
      path: `newEntities[${i}]`,
      id: null,
      name: e.name,
      pinned: false,
      newEntity: e.id,
    })),
  ];
  const ambiguous = await findAmbiguities(ambItems).catch(() => [] as Ambiguity[]);
  for (const a of ambiguous) warnings.push({ path: a.path, message: ambiguityMessage(a) });

  // a vote card writes a claim response, so its target must be typed Claim
  walk(doc.tree, 'tree', (node, path) => {
    if (node.type !== 'ClaimVote') return;
    const id = (node.props as { claim?: string } | undefined)?.claim;
    const c = id ? resolved.claims.get(normalizeId(id) ?? '') : undefined;
    if (c && !c.isClaim)
      errors.push({
        path: `${path}<ClaimVote>.props.claim`,
        message: `"${c.statement}" is not typed Claim, so it cannot be voted on; claim-vote needs a claim`,
      });
  });

  // ClaimCard stance must match Geo's Supports/Opposes relations
  const pageClaims = refs
    .filter(r => r.kind === 'claim')
    .map(r => normalizeId((r as { id: string }).id)!)
    .filter(Boolean);
  walk(doc.tree, 'tree', (node, path) => {
    if (node.type !== 'ClaimCard') return;
    const p = (node.props ?? {}) as { claim?: string; of?: string; stance?: string };
    if (p.stance !== 'supports' && p.stance !== 'opposes') return;
    const c = resolved.claims.get(normalizeId(p.claim ?? '') ?? '');
    if (!c) return; // missing claim already reported
    const targets = (p.of ? [normalizeId(p.of)!] : pageClaims.filter(id => id !== c.id)).map(id =>
      resolved.claims.get(id)
    );
    const prob = stanceProblem(p.stance, c, targets, p.of);
    if (prob)
      (prob.level === 'error' ? errors : warnings).push({
        path: `${path}<ClaimCard>.props.stance`,
        message: prob.message,
      });
  });

  for (const use of fieldUses) {
    const rows = rowsByKey[use.queryKey];
    if (!rows?.length) continue;
    const avail = availableFields(rows);
    for (const f of use.fields)
      if (!fieldExists(rows, f))
        errors.push({
          path: use.path,
          message: `field "${f}" not found in query rows. Available: name, description, ${avail.join(', ')}`,
        });
    for (const f of use.numeric)
      if (fieldExists(rows, f) && !rows.some(r => toNumber(getField(r, f)) != null))
        errors.push({
          path: use.path,
          message: `field "${f}" has no numeric values (use aggregate:"count", or a numeric field)`,
        });
    for (const ex of use.exprs) {
      try {
        for (const f of compile(ex).fields)
          if (!fieldExists(rows, f))
            errors.push({ path: use.path, message: `expr field [${f}] not found. Available: ${avail.join(', ')}` });
      } catch {
        /* reported statically */
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings, ambiguous, stats: { queries: stats, links: refs.length } };
}
