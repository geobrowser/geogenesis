/** Node-link graph (lazy). Rows are primary nodes; their relations add secondary nodes. Static d3-force layout. */
import { useMemo } from 'react';

import {
  type SimulationNodeDatum,
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
} from 'd3-force';

import { PALETTE_SOLID } from '~/core/pages/format';
import { entityUrl } from '~/core/pages/geo';
import type { Row } from '~/core/pages/geo';

type N = SimulationNodeDatum & { id: string; name: string; primary: boolean; group: string; space?: string };
type L = { source: string | N; target: string | N; rel: string };
const SKIP = new Set(['Types', 'Avatar', 'Cover', 'Blocks', 'Tabs', 'Properties']);
const FONT = 'Inter, system-ui, sans-serif';

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export default function Graph({
  rows = [],
  relations,
  height = 520,
  title,
  maxNodes = 120,
  labels,
}: {
  rows?: Row[];
  relations?: string[];
  height?: number;
  title?: string;
  maxNodes?: number;
  labels?: number;
}) {
  const width = 1000;
  const { nodes, links, rels, label, radius } = useMemo(() => {
    const nodes = new Map<string, N>();
    const links: L[] = [];
    for (const r of rows)
      nodes.set(r.id, {
        id: r.id,
        name: r.name ?? r.id,
        primary: true,
        group: r.types[0]?.name ?? '',
        space: r.primarySpace ?? r.spaceIds[0],
      });
    for (const r of rows) {
      for (const [rel, refs] of Object.entries(r.relations)) {
        if (relations ? !relations.includes(rel) && !relations.some(x => r.relationsById[x] === refs) : SKIP.has(rel))
          continue;
        for (const t of refs) {
          if (!nodes.has(t.id)) {
            if (nodes.size >= maxNodes) continue;
            nodes.set(t.id, { id: t.id, name: t.name ?? t.id, primary: false, group: rel });
          }
          links.push({ source: r.id, target: t.id, rel });
        }
      }
    }
    const ns = [...nodes.values()];
    const deg = new Map<string, number>();
    links.forEach(l => {
      deg.set(l.target as string, (deg.get(l.target as string) ?? 0) + 1);
      deg.set(l.source as string, (deg.get(l.source as string) ?? 0) + 1);
    });
    ns.forEach(n => ((n as N & { deg: number }).deg = deg.get(n.id) ?? 0));
    const sim = forceSimulation<N>(ns)
      .force(
        'link',
        forceLink<N, L>(links)
          .id(d => d.id)
          .distance(60)
          .strength(0.6)
      )
      .force('charge', forceManyBody().strength(ns.length > 40 ? -240 : -160))
      .force('center', forceCenter(width / 2, height / 2))
      .force('collide', forceCollide(ns.length > 40 ? 22 : 18))
      .stop();
    for (let i = 0; i < 300; i++) sim.tick();
    // fit the layout to the box (uniform scale, centered), leaving room for labels
    const xs = ns.map(n => n.x ?? 0),
      ys = ns.map(n => n.y ?? 0);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const padX = 90,
      padY = 28;
    const k = Math.min((width - 2 * padX) / Math.max(1, x1 - x0), (height - 2 * padY) / Math.max(1, y1 - y0), 3);
    const ox = (width - (x1 - x0) * k) / 2,
      oy = (height - (y1 - y0) * k) / 2;
    for (const n of ns) {
      n.x = ox + ((n.x ?? 0) - x0) * k;
      n.y = oy + ((n.y ?? 0) - y0) * k;
    }
    const all = ns as (N & { deg: number })[];
    const radius = (n: N & { deg: number }) => (n.primary ? 7 : Math.min(13, 4 + Math.sqrt(n.deg) * 2.2));
    // label only a few hubs, most connected first, each placed where it overlaps no other label or node
    const primaries = all.filter(n => n.primary).length;
    const budget = labels ?? (all.length <= 12 ? all.length : 8);
    const cands = [...all]
      .filter(n => all.length <= 12 || !n.primary || primaries <= 8 || n.deg >= 3)
      .sort((a, b) => b.deg - a.deg || Number(a.primary) - Number(b.primary));
    const nodeBoxes = all.map(n => {
      const r = radius(n);
      return { id: n.id, b: { x: n.x! - r, y: n.y! - r, w: 2 * r, h: 2 * r } };
    });
    const placed: Box[] = [];
    const label = new Map<string, { x: number; y: number; anchor: 'start' | 'end' | 'middle'; text: string }>();
    for (const n of cands) {
      if (label.size >= budget) break;
      const text = n.name.length > 22 ? n.name.slice(0, 21) + '…' : n.name;
      const w = text.length * 6.6 + 4,
        h = 15,
        r = radius(n);
      const opts = [
        { x: n.x! + r + 4, y: n.y! + 4, anchor: 'start' as const, b: { x: n.x! + r + 2, y: n.y! - 8, w, h } },
        { x: n.x! - r - 4, y: n.y! + 4, anchor: 'end' as const, b: { x: n.x! - r - 2 - w, y: n.y! - 8, w, h } },
        { x: n.x!, y: n.y! - r - 6, anchor: 'middle' as const, b: { x: n.x! - w / 2, y: n.y! - r - 19, w, h } },
        { x: n.x!, y: n.y! + r + 14, anchor: 'middle' as const, b: { x: n.x! - w / 2, y: n.y! + r + 1, w, h } },
      ];
      const ok = opts.find(
        o =>
          o.b.x >= 2 &&
          o.b.x + o.b.w <= width - 2 &&
          o.b.y >= 2 &&
          o.b.y + o.b.h <= height - 2 &&
          !placed.some(p => overlaps(p, o.b)) &&
          !nodeBoxes.some(nb => nb.id !== n.id && overlaps(nb.b, o.b))
      );
      if (!ok) continue;
      placed.push(ok.b);
      label.set(n.id, { x: ok.x, y: ok.y, anchor: ok.anchor, text });
    }
    return { nodes: all, links, rels: [...new Set(links.map(l => l.rel))], label, radius };
  }, [rows, relations, height, maxNodes, labels]);
  const relColor = (rel: string) => PALETTE_SOLID[(rels.indexOf(rel) + 1) % PALETTE_SOLID.length];
  if (!rows.length) return <div className="g-empty">No nodes.</div>;
  return (
    <figure className="g-graph g-chart" style={{ margin: 0 }}>
      {title && <h3 className="g-chart-title">{title}</h3>}
      <div className="g-legend">
        {rels.map(r => (
          <span key={r} style={{ ['--c' as string]: relColor(r) }}>
            {r}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={title ?? 'Entity graph'}
        style={{ fontFamily: FONT }}
      >
        {links.map((l, i) => {
          const s = l.source as N,
            t = l.target as N;
          return (
            <line
              key={i}
              x1={s.x}
              y1={s.y}
              x2={t.x}
              y2={t.y}
              stroke={relColor(l.rel)}
              strokeOpacity={0.45}
              strokeWidth={1.2}
            />
          );
        })}
        {nodes.map(n => {
          const r = radius(n);
          const lab = label.get(n.id);
          return (
            <a key={n.id} href={entityUrl(n.id, n.space)}>
              <title>{n.name}</title>
              <circle
                cx={n.x}
                cy={n.y}
                r={r}
                fill={n.primary ? 'var(--node-primary)' : relColor(n.group)}
                stroke="var(--card)"
                strokeWidth={1.5}
              />
              {lab && (
                <text
                  x={lab.x}
                  y={lab.y}
                  textAnchor={lab.anchor}
                  fontFamily={FONT}
                  fontSize={12}
                  fontWeight={600}
                  fill="var(--ink)"
                  style={{ paintOrder: 'stroke', stroke: 'var(--card)', strokeWidth: 3, strokeLinejoin: 'round' }}
                >
                  {lab.text}
                </text>
              )}
            </a>
          );
        })}
      </svg>
    </figure>
  );
}
