/**
 * Compile .mdoc, run the runtime validator and report each issue at its source line and tag. Adds
 * warnings for unlinked mentions of Geo things, untitled charts and a missing references list.
 */
import { aggregate, getClaim, normalizeId, runQuery, searchEntities, searchSpaces } from '../geo';
import type { AggOp, Query } from '../geo';
import type { Ambiguity } from '../runtime/ambiguity';
import { compile as compileExpr, evaluate } from '../runtime/expr';
import { collectRefs } from '../runtime/refs';
import { components, isStanceValue } from '../runtime/schema';
import { stanceCount } from '../runtime/stance';
import { validateTree, walk } from '../runtime/validate';
import { type Compiled, type Issue, TAGS, allowedAttrs, compile, didYouMean, tagOf } from './compile';

export type MdIssue = Issue;
export type MdResult = {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  ambiguous?: (Ambiguity & { line?: number })[];
  compiled: Compiled;
  stats?: unknown;
};

const COMPONENTS = Object.keys(components).sort((a, b) => b.length - a.length);

/** Map a runtime issue path to a line + tag, and component/prop vocabulary to tag/attribute vocabulary. */
function mapIssue(c: Compiled, path: string, message: string): Issue {
  let loc: { line?: number; tag?: string } | undefined;
  const m = /^(tree(?:\.children\[\d+\])*)/.exec(path.replace(/<[A-Za-z]+>/g, ''));
  let rest = '';
  if (m) {
    let p = m[1];
    while (p && !c.where.has(p))
      p = p.replace(/\.children\[\d+\]$/, '') === p ? '' : p.replace(/\.children\[\d+\]$/, '');
    loc = c.where.get(p || 'tree');
    rest = path.replace(/<[A-Za-z]+>/g, '').slice(m[1].length);
  } else {
    const q = /^(queries\.[^.]+|values\.[^.]+)(.*)$/.exec(path);
    const ne = /^newEntities\[(\d+)\]/.exec(path);
    if (q) {
      loc = c.where.get(q[1]);
      rest = q[2];
    } else if (ne) loc = c.where.get(c.doc.newEntities?.[Number(ne[1])]?.id ?? '');
  }
  let msg = message;
  // an id that came from the links table: say which alias, so the fix goes in one place
  for (const [name, e] of c.links?.entries ?? [])
    if (msg.includes(e.ref.id)) {
      msg += ` (via @${name}, links table line ${e.line})`;
      break;
    }
  const attr = /^\.props\.([A-Za-z]+)/.exec(rest)?.[1];
  if (attr) msg = `${attr}: ${msg}`;
  else if (/^\.query/.test(rest)) msg = `query: ${msg}`;
  if (/^unknown prop\(s\): /.test(message) && loc?.tag && TAGS[loc.tag]) {
    const bad = message.replace(/^unknown prop\(s\): /, '').split(', ');
    const allowed = allowedAttrs(loc.tag);
    msg = `unknown attribute ${bad
      .map(b => {
        const g = didYouMean(b, allowed);
        return g ? `${b} (did you mean ${g}?)` : b;
      })
      .join(', ')}. {% ${loc.tag} %} takes: ${allowed.join(', ')}`;
  }
  for (const comp of COMPONENTS)
    msg = msg.replace(new RegExp(`\\b${comp}\\b(?= (needs|cannot|does|must|children))`, 'g'), `{% ${tagOf(comp)} %}`);
  msg = msg
    .replace(/defined in queries/, 'declared with {% query %}')
    .replace(/not defined in values/, 'not declared (frontmatter values: or {% value %})')
    .replace(/declared in newEntities/, 'declared with {% new-entity %}');
  // quote the author's own link text, not the compiled geo: form
  if (/prints literally|unexpanded/.test(msg) && loc?.line) {
    const src = /\[[^[\]]*\]\([^)]*\)/.exec(c.sourceLines[loc.line - 1] ?? '')?.[0];
    if (src) msg = msg.replace(/"\[[^"]*"/, `"${src}"`);
  }
  return { line: loc?.line, tag: loc?.tag, message: msg };
}

const STOP = new Set(
  'A An The This That These Those It Its In On At Of For And Or But If When While As By To From With Without Into Over Under After Before Between Both Each Every Some Most Many More Less Few All No Not Yes Nationally Locally Read Why How What Who Where Which Here There Geo Claim Claims Fact Facts Space Spaces Entity For Against Bottom Line Sources References Note Q1 Q2 Q3 Q4 I We You They He She Our Their His Her One Two Three Four Five Six Seven Eight Nine Ten First Second Third Today Yesterday Also However Meanwhile Still Even Then Than So Such Per About Around Across Like Unlike Data January February March April May June July August September October November December Monday Tuesday Wednesday Thursday Friday Saturday Sunday Jan Feb Mar Apr Jun Jul Aug Sep Sept Oct Nov Dec Mon Tue Tues Wed Thu Thur Thurs Fri Sat Sun Mr Mrs Ms Dr St Jr Sr Inc Ltd LLC Corp Co CEO CTO CFO COO API URL USD EUR GBP PhD Fig Vol Ch Pt Est Approx'.split(
    ' '
  )
);

/**
 * Capitalized phrases in prose that are not linked. ¤ marks an empty-label fact link: the capitalized
 * words just before it name that fact ("GitHub [](@github)"), so they count as linked.
 */
export function candidates(c: Pick<Compiled, 'prose'>): { name: string; line?: number; text: string }[] {
  const out = new Map<string, { line?: number; text: string }>();
  for (const p of c.prose) {
    const text = p.text.replace(/(?:\p{Lu}[\p{L}\p{N}.&'’-]*\s+){1,3}(?:\p{Ll}+\s+)?¤/gu, ' ¤');
    for (const sent of text.split(/(?<=[.!?:;—])\s+|\s[¶¤]\s|[()"“”]/)) {
      const words = sent.split(/\s+/).filter(Boolean);
      let i = 0;
      while (i < words.length) {
        const clean = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/['’]s$/, '');
        const isCap = (w: string) => /^\p{Lu}[\p{L}\p{N}.&-]*$/u.test(clean(w)) && clean(w).length > 1;
        if (!isCap(words[i])) {
          i++;
          continue;
        }
        const run: string[] = [clean(words[i])];
        let j = i + 1;
        while (
          j < words.length &&
          run.length < 4 &&
          (isCap(words[j]) || (/^(of|de|the|and|du|la)$/.test(words[j]) && words[j + 1] && isCap(words[j + 1])))
        ) {
          run.push(clean(words[j]));
          if (/[,.;:!?]$/.test(words[j])) {
            j++;
            break;
          }
          j++;
        }
        const sentenceStart = i === 0;
        const phrase = run.join(' ');
        // a dropped stop word ("CEO of Acme") takes its connector with it
        const trimmed = (STOP.has(run[0]) ? run.slice(1) : run).join(' ').replace(/^(of|de|the|and|du|la)\s+/, '');
        if (
          trimmed &&
          !(run.length === 1 && (sentenceStart || STOP.has(phrase))) &&
          !STOP.has(trimmed) &&
          trimmed.length > 2 &&
          !out.has(trimmed)
        )
          out.set(trimmed, { line: p.line, text: p.text });
        i = j;
      }
    }
  }
  return [...out].map(([name, v]) => ({ name, ...v }));
}

/** Evaluate page values like the renderer does; flag ones that come out empty or 0. */
async function checkValues(c: Compiled): Promise<Issue[]> {
  const defs = c.doc.values ?? {};
  const queries = c.doc.queries ?? {};
  const out: Record<string, number | null> = {};
  const issues: Issue[] = [];
  for (const [k, def] of Object.entries(defs)) {
    if (typeof def !== 'object') continue;
    if (isStanceValue(def)) {
      const claim = await getClaim(def.claim).catch(() => null);
      out[k] = claim ? stanceCount(claim, def.count) : null;
      continue;
    }
    const q = queries[def.query];
    if (!q) continue;
    try {
      let rs = await runQuery(q as Query);
      if (def.row) rs = rs.filter(r => r.id === def.row || normalizeId(def.row!) === r.id || r.name === def.row);
      out[k] = rs.length ? aggregate(rs, (def.aggregate ?? (def.row ? 'max' : 'sum')) as AggOp, def.field) : null;
      if (!rs.length && def.row)
        issues.push({
          ...c.where.get(`values.${k}`),
          message: `value "${k}": no row "${def.row}" in query "${def.query}"`,
        });
    } catch {
      out[k] = null;
    }
  }
  for (let pass = 0; pass < 5; pass++)
    for (const [k, def] of Object.entries(defs)) {
      if (typeof def === 'number') out[k] = def;
      else if (typeof def === 'string') {
        try {
          out[k] = evaluate(def, { values: out });
        } catch {
          out[k] = null;
        }
      }
    }
  for (const [k, def] of Object.entries(defs)) {
    const v = out[k];
    if (typeof def === 'object' && isStanceValue(def)) {
      if (v == null)
        issues.push({
          ...c.where.get(`values.${k}`),
          message: `value "${k}": claim ${def.claim} was not found in Geo`,
        });
      continue;
    }
    if (v == null || !Number.isFinite(v))
      issues.push({
        ...c.where.get(`values.${k}`),
        message: `value "${k}" comes out empty${typeof def === 'object' ? ` (query "${def.query}", field "${def.field}"${def.aggregate ? `, aggregate ${def.aggregate}` : ''}: is the field numeric?)` : ''}`,
      });
    else if (v === 0 && typeof def === 'object')
      issues.push({
        ...c.where.get(`values.${k}`),
        message: `value "${k}" is 0 (query "${def.query}", field "${def.field}"); check the field and aggregate`,
      });
  }
  return issues;
}

async function unlinkedMentions(c: Compiled): Promise<Issue[]> {
  const refs = collectRefs(c.doc);
  const linkedIds = new Set(
    refs.flatMap(r =>
      r.kind === 'entity' || r.kind === 'space'
        ? [normalizeId(r.id) ?? r.id]
        : r.kind === 'fact'
          ? [normalizeId(r.entity) ?? r.entity]
          : []
    )
  );
  const linkedLabels = new Set(refs.map(r => (r.label ?? '').toLowerCase()).filter(Boolean));
  const newNames = new Set((c.doc.newEntities ?? []).map(e => e.name.toLowerCase()));
  const cands = candidates(c)
    .filter(x => !linkedLabels.has(x.name.toLowerCase()) && !newNames.has(x.name.toLowerCase()))
    .slice(0, 24);
  const res = await Promise.all(
    cands.map(async cand => {
      // a space named in prose ("the World affairs space"): suggest the space link
      const spaces = await searchSpaces(cand.name, 5).catch(() => []);
      const sp = spaces.find(
        x =>
          x.name &&
          x.name.toLowerCase().startsWith(cand.name.toLowerCase()) &&
          cand.text.toLowerCase().includes(x.name.toLowerCase())
      );
      if (sp) {
        if (linkedIds.has(sp.id) || linkedLabels.has(sp.name!.toLowerCase())) return null;
        return {
          line: cand.line,
          message: `the space "${sp.name}" is mentioned but not linked. Link it: [${sp.name}](graph://space/${sp.id}). Not this space? Ignore the warning.`,
        } as Issue;
      }
      const hits = await searchEntities(cand.name, { limit: 8 }).catch(() => []);
      // schema entities (properties, types, relations) are not things a reader means by a word in prose
      const SCHEMA = /^(Property|Type|Relation|Relation type|Verdict)$/;
      const exact = hits.filter(
        h => h.name?.toLowerCase() === cand.name.toLowerCase() && !h.types.some(t => SCHEMA.test(t.name ?? ''))
      );
      if (!exact.length || exact.some(h => linkedIds.has(h.id))) return null;
      const show = exact.slice(0, 4).map(
        h =>
          `[${h.name}](graph://${h.id}${h.spaces[0]?.id ? `?s=${h.spaces[0].id}` : ''}) — ${h.types.map(t => t.name).join('/') || 'untyped'}, in ${h.spaces
            .slice(0, 3)
            .map(s => s.name ?? s.id)
            .join(', ')}`
      );
      return {
        line: cand.line,
        message: `"${cand.name}" is mentioned but not linked. ${exact.length > 1 ? `${exact.length} Geo entities have that name; pick the right one: ` : 'Link it: '}${show.join(' | ')}${exact.length > 4 ? ` (+${exact.length - 4} more: search Geo for "${cand.name}" and pick by type)` : ''}. Not this thing? Ignore the warning.`,
      } as Issue;
    })
  );
  return res.filter((x): x is Issue => !!x);
}

export async function validateMarkdoc(source: string, opts: { online?: boolean } = {}): Promise<MdResult> {
  const compiled = compile(source);
  const errors: Issue[] = [...compiled.errors];
  const warnings: Issue[] = [...compiled.warnings];
  // with syntax errors, still run the offline checks so the author sees everything in one pass
  const online = opts.online !== false && errors.length === 0;
  const [r, mentions, valueIssues] = await Promise.all([
    validateTree(compiled.doc, { online }),
    online ? unlinkedMentions(compiled).catch(() => []) : Promise.resolve([]),
    online ? checkValues(compiled).catch(() => []) : Promise.resolve([]),
  ]);
  // a line that already has a compile error (bad link, unparsable tag) gets no follow-on runtime errors
  const compileLines = new Set(compiled.errors.map(e => e.line).filter(Boolean));
  errors.push(
    ...r.errors.map(i => mapIssue(compiled, i.path, i.message)).filter(i => !i.line || !compileLines.has(i.line))
  );
  warnings.push(
    ...r.warnings.filter(w => !/root should be a Page/.test(w.message)).map(i => mapIssue(compiled, i.path, i.message))
  );

  // format-level nudges
  let hasRefs = false;
  walk(compiled.doc.tree, 'tree', (n, path) => {
    if (n.type === 'References') hasRefs = true;
    const data = (n.props as { data?: unknown } | undefined)?.data;
    if (Array.isArray(data))
      for (const row of data)
        for (const v of Object.values(row ?? {})) {
          const m = typeof v === 'string' ? /\{\{\s*([^}|]+?)\s*(\|[^}]*)?\}\}/.exec(v) : null;
          if (!m) continue;
          const loc = compiled.where.get(path);
          try {
            for (const id of compileExpr(m[1]).ids)
              if (!(id in (compiled.doc.values ?? {})))
                errors.push({
                  line: loc?.line,
                  tag: loc?.tag,
                  message: `table cell {{${m[1]}}}: "${id}" is not a page value (declare it under values: in the frontmatter)`,
                });
          } catch (e) {
            errors.push({ line: loc?.line, tag: loc?.tag, message: `table cell "${v}": ${(e as Error).message}` });
          }
        }
    if ((n.type === 'Chart' || n.type === 'Graph') && !(n.props as { title?: string } | undefined)?.title) {
      const loc = compiled.where.get(path);
      warnings.push({ line: loc?.line, tag: loc?.tag, message: `${loc?.tag} has no title="…"; say what it shows` });
    }
  });
  if (!hasRefs && collectRefs(compiled.doc).length)
    warnings.push({
      message:
        'no {% references /%} list: add one at the end so readers see every Geo thing the page links, with its space',
    });
  // [^] makes a citation only from a Geo link; on a web URL it renders a bare caret
  compiled.sourceLines.forEach((text, i) => {
    if (/\[\^\]\(https?:/.test(text))
      warnings.push({
        line: i + 1,
        message:
          '[^] cites only Geo links. For a web source write a plain link ([the 2024 LBNL report](https://…)), or list it with {% sources items=[{label: "…", url: "https://…"}] /%}',
      });
  });
  // Publishing writes only the page: graph://new links stay "new" chips. A warning, not an error, for now.
  const newEntities = compiled.doc.newEntities ?? [];
  if (newEntities.length)
    warnings.push({
      ...compiled.where.get(newEntities[0].id),
      message: `${newEntities.length} new entit${newEntities.length === 1 ? 'y' : 'ies'} (${newEntities.map(e => e.name).join(', ')}) will not be created when you publish: readers see plain, unlinked text. Link an existing Geo entity where one fits.`,
    });
  warnings.push(...mentions, ...valueIssues);
  errors.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  warnings.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  const ambiguous = (r.ambiguous ?? []).map(a => ({ ...a, line: mapIssue(compiled, a.path, '').line }));
  return { ok: errors.length === 0, errors, warnings, ambiguous, compiled, stats: r.stats };
}

export function formatIssue(kind: 'ERROR' | 'warning', i: Issue): string {
  return `${kind.padEnd(7)} ${i.line ? `line ${i.line}` : 'page'}${i.tag ? ` {% ${i.tag} %}` : ''}: ${i.message}`;
}
