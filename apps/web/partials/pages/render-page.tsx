'use client';

/**
 * <RenderPage doc={PageDoc} />: runs every query and resolves every Geo link in parallel, then renders
 * the kit. Each block sits in an error boundary; a failed query or missing link only affects its block.
 */
import { type MouseEvent, type ReactNode, useEffect, useMemo, useState } from 'react';

import { useRouter } from 'next/navigation';

import { formatNumber } from '~/core/pages/format';
import { aggregate, getEntities, getField, normalizeId, runQuery, toNumber } from '~/core/pages/geo';
import type { AggOp, EntityRef, Query, Row } from '~/core/pages/geo';
import { citationNumbers } from '~/core/pages/runtime/citations';
import { INTERP, evaluate } from '~/core/pages/runtime/expr';
import { pageSpaceCounts } from '~/core/pages/runtime/provenance';
import {
  type Resolved,
  collectRefs,
  emptyResolved,
  parseGeoHref,
  refKey,
  resolveRefs,
} from '~/core/pages/runtime/refs';
import type { PageDoc, PageNode } from '~/core/pages/runtime/schema';
import { isStanceValue } from '~/core/pages/runtime/schema';
import { components } from '~/core/pages/runtime/schema';
import { stanceCount } from '~/core/pages/runtime/stance';
import { nodeQueryKey, validateStatic, walk } from '~/core/pages/runtime/validate';
import { pageTheme } from '~/core/pages/themes';

import { BlockError, ErrorBoundary } from './kit/ErrorBoundary';
import { ChartSkeleton } from './kit/chart-skeleton';
import { PageContext, type PageContextValue } from './kit/context';
import { literalRows } from './kit/data';
import './kit/page-kit.css';
import { registry } from './kit/registry';

type QState = { rows?: Row[]; error?: string };

export function computeValues(
  doc: PageDoc,
  rows: Record<string, QState>,
  overrides: Record<string, number>,
  claims: Resolved['claims'] = new Map()
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  const defs = doc.values ?? {};
  for (let pass = 0; pass < 5; pass++) {
    for (const [k, def] of Object.entries(defs)) {
      if (k in overrides) {
        out[k] = overrides[k];
        continue;
      }
      try {
        if (typeof def === 'number') out[k] = def;
        else if (typeof def === 'string') out[k] = evaluate(def, { values: out });
        else {
          if (isStanceValue(def)) {
            const c = claims.get(normalizeId(def.claim) ?? def.claim);
            out[k] = c ? stanceCount(c, def.count) : null;
            continue;
          }
          const d = def;
          let rs = rows[d.query]?.rows ?? [];
          if (d.row) rs = rs.filter(r => r.id === d.row || normalizeId(d.row!) === r.id || r.name === d.row);
          out[k] = rs.length ? aggregate(rs, (d.aggregate ?? (d.row ? 'max' : 'sum')) as AggOp, d.field) : null;
        }
      } catch {
        out[k] = null;
      }
    }
  }
  return out;
}

export function RenderPage({ doc, onReady, draft = false }: { doc: PageDoc; onReady?: () => void; draft?: boolean }) {
  const staticCheck = useMemo(() => validateStatic(doc), [doc]);
  const refs = useMemo(() => collectRefs(doc), [doc]);
  const refNumber = useMemo(() => citationNumbers(doc), [doc]);
  // popovers portal into the page root, so kit styles and the page theme apply to them
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const queryDefs = useMemo(() => {
    const q: Record<string, Record<string, unknown>> = { ...(doc.queries ?? {}) };
    walk(doc.tree, 'tree', (n, p) => {
      const k = nodeQueryKey(n, p);
      if (k && typeof n.query === 'object') q[k] = n.query;
    });
    return q;
  }, [doc]);

  const [rows, setRows] = useState<Record<string, QState>>({});
  const [resolved, setResolved] = useState<Resolved>(emptyResolved());
  const [loading, setLoading] = useState(true);
  const [overrides, setOverrides] = useState<Record<string, number>>({});

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const qs = Promise.all(
      Object.entries(queryDefs).map(([k, q]) =>
        runQuery(q as Query).then(
          r => alive && setRows(s => ({ ...s, [k]: { rows: r } })),
          e => alive && setRows(s => ({ ...s, [k]: { error: (e as Error).message } }))
        )
      )
    );
    const links = resolveRefs(refs).then(async res => {
      // second hop: source entities of cited claims, for the Sources list (url, publisher)
      const srcIds = [...res.claims.values()].flatMap(c => c?.sources.map(s => s.id) ?? []);
      if (srcIds.length) {
        const m = await getEntities(srcIds).catch(() => new Map<string, Row>());
        for (const [id, r] of m) res.entities.set(id, r);
      }
      return res;
    });
    Promise.all([qs, links.then(r => alive && setResolved(r))]).finally(() => {
      if (!alive) return;
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [queryDefs, refs]);

  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    if (loading) return;
    // let lazy charts mount and fonts settle before signalling readiness (screenshots, tests)
    let alive = true;
    const t = setTimeout(() => {
      (document.fonts?.ready ?? Promise.resolve()).then(() => {
        if (!alive) return;
        setReady(true);
        onReady?.();
      });
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [loading, onReady]);

  const router = useRouter();
  // Kit links are plain anchors to app routes; follow them with the router instead of a full reload.
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const a = (event.target as HTMLElement).closest('a');
    const href = a?.getAttribute('href');
    if (!a || !href || !href.startsWith('/') || a.target) return;
    event.preventDefault();
    router.push(href);
  };

  const values = useMemo(
    () => computeValues(doc, rows, overrides, resolved.claims),
    [doc, rows, overrides, resolved.claims]
  );
  // initialise Input/Choice defaults from values
  const ctx: PageContextValue = useMemo(() => {
    const scales: Record<string, number> = {};
    walk(doc.tree, 'tree', n => {
      if (n.type !== 'Meter') return;
      const p = n.props ?? {};
      if (typeof p.scale === 'string' && p.max == null) {
        const v = evaluate(p.value as string | number, { values });
        scales[p.scale] = (scales[p.scale] ?? 0) + (v ?? 0);
      }
    });
    const pageRows: Row[] = [];
    walk(doc.tree, 'tree', (n, p) => {
      const k = nodeQueryKey(n, p);
      if (k) pageRows.push(...(rows[k]?.rows ?? []));
    });
    for (const v of Object.values(doc.values ?? {}))
      if (typeof v === 'object' && !isStanceValue(v)) pageRows.push(...(rows[v.query]?.rows ?? []));
    // fixture rows are their own "resolved entities" (Sources list needs their urls)
    for (const r of pageRows)
      if (r.id.startsWith('fixture:') && !resolved.entities.has(r.id)) resolved.entities.set(r.id, r);
    // one references block per page: the last References/Sources node renders it, carrying every Sources node's ask
    const refBlock: PageContextValue['refBlock'] = { path: null, from: null, relation: 'Sources', rows: [], items: [] };
    const kinds = new Set<string>();
    let lastTitle: string | undefined;
    walk(doc.tree, 'tree', (n, path) => {
      if (n.type !== 'References' && n.type !== 'Sources') return;
      const p = (n.props ?? {}) as {
        title?: string;
        from?: 'all' | 'claims' | 'rows';
        items?: { label: string; url?: string }[];
        relation?: string;
      };
      refBlock.path = path;
      kinds.add(n.type);
      lastTitle = p.title;
      if (n.type !== 'Sources') return;
      const k = nodeQueryKey(n, path);
      if (k) refBlock.rows.push(...(rows[k]?.rows ?? []));
      if (p.items) refBlock.items.push(...p.items);
      if (p.relation) refBlock.relation = p.relation;
      const f = p.from ?? (p.items?.length || k ? null : 'all');
      if (f) refBlock.from = refBlock.from && refBlock.from !== f ? 'all' : f;
    });
    refBlock.title = kinds.size === 1 ? lastTitle : undefined;
    // each image shows once: the first node to show a URL keeps it, later ones hide theirs.
    // Inside a Hero, its children come before the hero's own entity image.
    const hideImage = new Set<string>();
    const owner = new Map<string, string>();
    const imgOf = (e: unknown) =>
      typeof e === 'string' ? resolved.entities.get(normalizeId(e) ?? e)?.image : undefined;
    const take = (url: string | null | undefined, path: string) => {
      if (!url) return;
      if (owner.has(url)) hideImage.add(path);
      else owner.set(url, path);
    };
    const visit = (n: PageNode, path: string) => {
      const p = (n.props ?? {}) as Record<string, unknown>;
      const kids = () => n.children?.forEach((c, i) => visit(c, `${path}.children[${i}]`));
      if (n.type === 'Hero') {
        kids();
        take((p.image as string) ?? imgOf(p.entity), path);
        return;
      }
      if (n.type === 'Image') take((p.src as string) ?? imgOf(p.entity), path);
      if (n.type === 'EntityCard' && p.entity && p.cover !== 'none') take(imgOf(p.entity), path);
      kids();
    };
    visit(doc.tree, 'tree');
    return {
      hideImage,
      refBlock,
      resolved,
      loading,
      refs,
      refNumber,
      root,
      newEntities: new Map((doc.newEntities ?? []).map(e => [e.id, e])),
      draft,
      values,
      setValue: (k, v) => setOverrides(o => ({ ...o, [k]: v })),
      colors: doc.colors ?? {},
      scales,
      pageRows,
      pageSpaces: pageSpaceCounts(doc, resolved),
    };
  }, [doc, resolved, loading, refs, refNumber, root, values, rows, draft]);

  const render = (node: PageNode, path: string): ReactNode => {
    const Comp = registry[node.type];
    const props = (node.props ?? {}) as Record<string, unknown>;
    if (!Comp) return <BlockError key={path} name={node.type} message={`unknown component "${node.type}"`} />;
    const extra: Record<string, unknown> = {};
    if (node.type === 'References' || node.type === 'Sources') {
      if (path !== ctx.refBlock.path) return null; // merged into the last one
      extra.title = ctx.refBlock.title;
    }
    if (ctx.hideImage.has(path)) {
      if (node.type === 'Image') return null;
      extra.hideImage = true;
    }
    const qk = nodeQueryKey(node, path);
    if (qk) {
      const st = rows[qk];
      if (!st) {
        const spec = components[node.type];
        if (node.type === 'Chart') return <ChartSkeleton key={path} {...props} />;
        if (spec?.data === 'required')
          return (
            <div
              key={path}
              className="g-skeleton"
              style={{ height: (props.height as number) ?? 220 }}
              data-kind={node.type}
            />
          );
      } else if (st.error) {
        return <BlockError key={path} name={node.type} message={`query failed — ${st.error}`} />;
      } else {
        extra.rows = st.rows;
        if (node.type === 'Table') {
          const q = typeof node.query === 'string' ? doc.queries?.[node.query] : node.query;
          extra.sortedByQuery = !!(q as { sort?: unknown } | undefined)?.sort;
        }
      }
    } else if (Array.isArray(props.data)) {
      // a literal cell that is exactly "{{expr}}" takes a page value, so charts can plot computed numbers
      const data = (props.data as Record<string, unknown>[]).map(r =>
        Object.fromEntries(
          Object.entries(r).map(([k, v]) => {
            const m = typeof v === 'string' ? /^\{\{\s*([^}|]+?)\s*\}\}$/.exec(v) : null;
            if (m) {
              try {
                return [k, evaluate(m[1], { values })];
              } catch {
                return [k, null];
              }
            }
            // a chart cell that is exactly a fact link plots the fact's live value (the link stays in References)
            const fm =
              node.type === 'Chart' && typeof v === 'string'
                ? /^\[[^\]]*\]\((geo:fact\/[^)\s]+)\)$/.exec(v.trim())
                : null;
            if (fm) {
              const ref = parseGeoHref(fm[1]);
              const f = ref ? resolved.facts.get(refKey(ref)) : undefined;
              return [k, typeof f?.value === 'number' ? f.value : toNumber(f?.value as never)];
            }
            if (typeof v === 'string' && v.includes('{{'))
              return [
                k,
                v.replace(INTERP, (_x, e: string, f?: string) => {
                  try {
                    return formatNumber(evaluate(e, { values }), f);
                  } catch {
                    return '—';
                  }
                }),
              ];
            return [k, v];
          })
        )
      );
      extra.rows = literalRows(data as never);
    }
    const kids = node.children?.map((c, i) => render(c, `${path}.children[${i}]`));
    return (
      <ErrorBoundary key={path} name={node.type} data-kind={node.type} data-label={props.label as string | undefined}>
        <Comp {...props} {...extra}>
          {kids}
        </Comp>
      </ErrorBoundary>
    );
  };

  return (
    <div
      ref={setRoot}
      className="geo-page"
      data-page-theme={pageTheme(doc.theme)}
      data-ready={ready ? '1' : undefined}
      onClick={onClick}
    >
      <PageContext.Provider value={ctx}>
        {staticCheck.errors.length > 0 && (
          <div className="g-block-error" style={{ margin: 16 }}>
            <b>This page has {staticCheck.errors.length} validation error(s):</b>
            <ul>
              {staticCheck.errors.slice(0, 8).map((e, i) => (
                <li key={i}>
                  {e.path}: {e.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        {render(doc.tree, 'tree')}
      </PageContext.Provider>
    </div>
  );
}

export { getField };
export type { EntityRef };
