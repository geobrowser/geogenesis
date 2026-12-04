/** Charts (lazy-loaded). Recharts for standard kinds; a hand-made SVG for `bubbles` (area = value). */
import { type CSSProperties, useEffect, useRef, useState } from 'react';

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { COLORS, PALETTE, PALETTE_SOLID, allTimes, color, formatNumber, stanceOf } from '~/core/pages/format';
import { getField, groupRows, toLabel, toNumber } from '~/core/pages/geo';
import type { AggOp, Bucket, Row } from '~/core/pages/geo';

import { Markdown } from './Markdown';
import { chartHeight } from './chart-skeleton';
import { usePage } from './context';

export type ChartProps = {
  rows?: Row[];
  kind: 'bar' | 'line' | 'area' | 'scatter' | 'pie' | 'donut' | 'bubbles';
  x: string;
  y?: string | string[];
  aggregate?: AggOp;
  bucket?: Bucket;
  series?: string;
  stacked?: boolean;
  horizontal?: boolean;
  sort?: 'x' | 'y' | '-y' | 'none';
  limit?: number;
  title?: string;
  caption?: string;
  height?: number;
  format?: string;
  logScale?: boolean;
  color?: string;
  /** value labels on bars (default on when there are 24 bars or fewer) */
  labels?: boolean;
  /** true keeps the value axis on a labeled bar chart (by default it is dropped when every bar has a label) */
  axis?: boolean;
};

const FONT = 'Inter, system-ui, -apple-system, sans-serif';
const tick = { fontFamily: FONT, fontSize: 12, fill: 'var(--mute)' };
type Datum = Record<string, string | number | null>;

/**
 * A log value axis: from the power of ten at or below the smallest positive value, since bars grow
 * from the axis floor and log(0) has no position. Null when nothing is positive (draw it linear).
 */
export function logDomain(data: Datum[], keys: string[]): [number, 'auto'] | null {
  let min = Infinity;
  for (const d of data)
    for (const k of keys) if (typeof d[k] === 'number' && (d[k] as number) > 0) min = Math.min(min, d[k] as number);
  if (!Number.isFinite(min)) return null;
  // the floor sits below the smallest value: a bar of exactly 10^n would otherwise draw at zero length
  return [10 ** Math.ceil(Math.log10(min) - 1), 'auto'];
}

/**
 * Pie and donut slices: past the palette's length the colors would repeat on neighbouring slices, so
 * the smallest ones are summed into a last "Other" slice.
 */
export function pieSlices(data: Datum[], x: string, key: string, max = PALETTE.length): Datum[] {
  if (data.length <= max) return data;
  const sorted = [...data].sort((a, b) => (Number(b[key]) || 0) - (Number(a[key]) || 0));
  const rest = sorted.slice(max - 1).reduce((sum, d) => sum + (Number(d[key]) || 0), 0);
  return [...sorted.slice(0, max - 1), { [x]: 'Other', [key]: rest }];
}

/** Width of a category axis: fits the longest label at 12px, within [60, 200]; longer labels wrap. */
/** Rough width of a bar label in px (12px semibold). */
export const labelWidth = (s: string) => Math.ceil(s.length * 7.2) + 6;

/**
 * Whether a bar chart keeps its value axis. Labeled bars drop it (and its gridlines) when every label fits:
 * beside each bar for horizontal charts, above it within its slot for vertical ones. Unmeasured (width 0)
 * counts as fitting; the chart re-checks once it knows its width.
 */
export function showValueAxis(o: {
  axis?: boolean;
  labeled: boolean;
  horizontal?: boolean;
  labels: string[];
  barsPerSlot: number;
  width: number;
}): boolean {
  if (o.axis) return true;
  if (!o.labeled) return true;
  if (o.horizontal || !o.width || !o.labels.length) return false;
  const slot = (o.width - 64) / (o.labels.length / o.barsPerSlot);
  const widest = Math.max(...o.labels.map(labelWidth));
  return widest * o.barsPerSlot > slot * 0.95;
}

/** A donut or pie legend entry: the slice name and its formatted value. */
export const sliceLegend = (name: string, value: unknown, format = 'compact') =>
  `${name} ${formatNumber(Number(value), format)}`;

export function categoryAxisWidth(labels: unknown[]): number {
  const longest = labels.reduce<number>((m, l) => Math.max(m, String(l ?? '').length), 0);
  return Math.min(200, Math.max(60, Math.ceil(longest * 6.8) + 12));
}

export function prepare(p: ChartProps): { data: Datum[]; keys: string[] } {
  const rows = p.rows ?? [];
  const ys = p.y == null ? [] : Array.isArray(p.y) ? p.y : [p.y];
  let data: Datum[];
  let keys: string[];
  const grouped = !!(p.aggregate || !ys.length || p.series);
  if (grouped) {
    data = groupRows(rows, {
      groupBy: p.x,
      y: ys,
      op: p.aggregate ?? (ys.length ? 'sum' : 'count'),
      bucket: p.bucket,
      series: p.series,
    });
    keys = p.series
      ? [...new Set(data.flatMap(d => Object.keys(d).filter(k => k !== p.x)))]
      : ys.length
        ? ys
        : ['count'];
  } else {
    data = rows.map(r => {
      const d: Datum = {
        [p.x]: p.kind === 'scatter' ? toNumber(getField(r, p.x)) : toLabel(getField(r, p.x)),
        __name: r.name,
      };
      for (const y of ys) d[y] = toNumber(getField(r, y));
      return d;
    });
    keys = ys;
  }
  // x values that are all times (Q3 2024, 2025, Mar 2025, ISO dates), ignoring rows with no x, are a
  // time axis: rows with no x are dropped and the rest sorted by real date. Bucketed x is always a time axis.
  const noX = (v: Datum[string]) => v == null || v === '' || (grouped && v === '(none)');
  const present = data.filter(d => !noX(d[p.x]));
  const times = allTimes(present.map(d => d[p.x]));
  if (times || p.bucket) data = present;
  if (times) data.forEach((d, i) => (d.__t = times[i]));
  else if (p.kind !== 'scatter' && !grouped) for (const d of data) if (noX(d[p.x])) d[p.x] = d.__name;
  const sort =
    p.sort ??
    (times || p.bucket
      ? 'x'
      : p.kind === 'line' || p.kind === 'area'
        ? 'x'
        : p.kind === 'scatter'
          ? 'none'
          : p.aggregate || !ys.length
            ? '-y'
            : 'none');
  const k0 = keys[0];
  const tot = (d: Datum) => keys.reduce((a, k) => a + (Number(d[k]) || 0), 0);
  if (sort === 'x') {
    if (times) data.sort((a, b) => Number(a.__t) - Number(b.__t));
    else if (p.bucket) data.sort((a, b) => String(a[p.x]).localeCompare(String(b[p.x])));
    else data.sort((a, b) => String(a[p.x]).localeCompare(String(b[p.x]), undefined, { numeric: true }));
  }
  if (sort === 'y') data.sort((a, b) => (keys.length > 1 ? tot(a) - tot(b) : Number(a[k0]) - Number(b[k0])));
  if (sort === '-y') data.sort((a, b) => (keys.length > 1 ? tot(b) - tot(a) : Number(b[k0]) - Number(a[k0])));
  if (p.limit) data = data.slice(0, p.limit);
  return { data, keys };
}

function Tip({
  active,
  payload,
  label,
  format,
  x,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color?: string; payload?: Datum }[];
  label?: string;
  format?: string;
  x: string;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const head = d?.__name ?? (d?.__t != null ? d[x] : label) ?? d?.[x];
  return (
    <div className="g-tooltip">
      <div className="t">{String(head ?? '')}</div>
      {payload.map(p => (
        <div key={p.name}>
          <span style={{ color: p.color }}>●</span> {p.name}: <b>{formatNumber(p.value, format)}</b>
        </div>
      ))}
    </div>
  );
}

function Bubbles({
  data,
  x,
  k,
  height,
  colorOf: rawColorOf,
  format,
}: {
  data: Datum[];
  x: string;
  k: string;
  height: number;
  colorOf: (s: string, i: number) => string;
  format?: string;
}) {
  // navy is var(--num), which turns white on dark bands; a filled disc needs a real color
  const colorOf = (s: string, i: number) => {
    const c = rawColorOf(s, i);
    const at = PALETTE.indexOf(c);
    return at >= 0
      ? PALETTE_SOLID[at]
      : c.startsWith('var(--supports')
        ? 'var(--solid-supports)'
        : c.startsWith('var(--opposes')
          ? 'var(--solid-opposes)'
          : c;
  };
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  const items = data
    .map((d, i) => ({ label: String(d[x]), v: Math.max(0, Number(d[k]) || 0), i }))
    .filter(d => d.v > 0)
    .sort((a, b) => a.v - b.v);
  if (!items.length) return <div className="g-empty">No values.</div>;
  const big = items[items.length - 1];
  const small = items.slice(0, -1);
  const short = w < 520;
  // labels wrap to at most 2 lines; the big circle starts after the label column so nothing is clipped
  const wrap = (t: string, n = short ? 20 : 26): string[] => {
    const words = t.split(/\s+/);
    const lines: string[] = [''];
    for (const wd of words) {
      const cur = lines[lines.length - 1];
      if ((cur + ' ' + wd).trim().length <= n || !cur) lines[lines.length - 1] = (cur + ' ' + wd).trim();
      else if (lines.length < 2) lines.push(wd);
      else {
        lines[1] = (lines[1] + ' ' + wd).slice(0, n - 1) + '…';
        break;
      }
    }
    return lines;
  };
  const labelLines = small.map(s => wrap(s.label));
  const R0 = Math.min(height / 2 - 4, w * 0.36);
  const rMaxSmall = small.length ? Math.max(3, R0 * Math.sqrt(small[small.length - 1].v / big.v)) : 0;
  const labelEnd =
    8 +
    rMaxSmall * 2 +
    12 +
    Math.max(0, ...labelLines.flat().map(l => l.length * 6.6), ...small.map(s => formatNumber(s.v, format).length * 9));
  const R = Math.max(Math.min(R0, w * 0.2), Math.min(R0, (w - labelEnd - 8) / 2));
  const r = (v: number) => Math.max(3, R * Math.sqrt(v / big.v));
  const cx = w - R - 4;
  const slot = small.length ? (height - 20) / small.length : 0;
  return (
    <div ref={ref} style={{ width: '100%' }}>
      <svg
        width={w}
        height={height}
        role="img"
        aria-label={`Circle area shows ${k}: ${items.map(i => `${i.label} ${formatNumber(i.v, format)}`).join(', ')}`}
        style={{ fontFamily: FONT }}
      >
        <circle cx={cx} cy={height / 2} r={R} fill={colorOf(big.label, big.i)} />
        <text
          x={cx}
          y={height / 2 - 6}
          textAnchor="middle"
          fontFamily={FONT}
          fontWeight={800}
          fontSize={short ? 18 : 24}
          fill="var(--on-solid)"
        >
          {formatNumber(big.v, format)}
        </text>
        <text
          x={cx}
          y={height / 2 + 16}
          textAnchor="middle"
          fontFamily={FONT}
          fontSize={13}
          fill="var(--on-solid)"
          fillOpacity={0.85}
        >
          {big.label}
        </text>
        {small.map((s, j) => {
          const cy = 10 + slot * j + slot / 2;
          const rr = r(s.v);
          const lx = 8 + r(small[small.length - 1].v) * 2 + 12;
          return (
            <g key={s.label}>
              <circle cx={8 + r(small[small.length - 1].v)} cy={cy} r={rr} fill={colorOf(s.label, s.i)} />
              <text x={lx} y={cy - 2} fontFamily={FONT} fontWeight={700} fontSize={short ? 14 : 16} fill="currentColor">
                {formatNumber(s.v, format)}
              </text>
              <text x={lx} y={cy + 16} fontFamily={FONT} fontSize={12.5} fill="currentColor" opacity={0.7}>
                {labelLines[j].map((l, li) => (
                  <tspan key={li} x={lx} dy={li ? 15 : 0}>
                    {l}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function Chart(p: ChartProps) {
  const { colors } = usePage();
  const fmt = (v: number) => formatNumber(v, p.format ?? 'compact');
  const fmtLabel = fmt;
  const prepared = prepare(p);
  const { keys } = prepared;
  const data =
    (p.kind === 'pie' || p.kind === 'donut') && keys.length ? pieSlices(prepared.data, p.x, keys[0]) : prepared.data;
  const height = chartHeight(p, data.length);
  // stance names (For/Against, Supporting/Opposing) always get the stance colors; then page colors, then the locked palette
  const colorOf = (name: string, i: number) => {
    const st = stanceOf(name);
    if (st) return COLORS[st];
    if (colors[name]) return color(colors[name]);
    if (keys.length === 1 && p.color && p.kind !== 'pie' && p.kind !== 'donut' && p.kind !== 'bubbles')
      return color(p.color);
    return PALETTE[i % PALETTE.length]; // first is --num: navy on light, white on dark bands
  };
  // a single-series bar chart whose categories are stances colors each bar by its stance
  const stanceBars = keys.length === 1 && data.some(d => stanceOf(String(d[p.x])));
  const timeAxis = (p.kind === 'line' || p.kind === 'area') && data.length > 1 && data.every(d => d.__t != null);
  const labelOf = new Map(data.map(d => [Number(d.__t), String(d[p.x])]));
  const showLabels = p.kind === 'bar' && (p.labels ?? (!p.stacked && data.length * keys.length <= 24));
  const bodyRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(e => setWidth(Math.round(e[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const barLabels = showLabels
    ? data
        .flatMap(d => keys.map(k => d[k]))
        .filter(v => typeof v === 'number')
        .map(v => fmtLabel(v as number))
    : [];
  const valueAxis =
    p.kind !== 'bar' ||
    showValueAxis({
      axis: p.axis,
      labeled: showLabels && !p.stacked,
      horizontal: p.horizontal,
      labels: barLabels,
      barsPerSlot: keys.length,
      width,
    });
  // horizontal labels sit past the bar end: leave room for the widest
  const labelRoom = barLabels.length ? Math.max(...barLabels.map(labelWidth)) + 8 : 52;
  const barLabel =
    (k: string) =>
    (props: {
      x?: number | string;
      y?: number | string;
      width?: number | string;
      height?: number | string;
      value?: unknown;
    }) => {
      const x = Number(props.x),
        y = Number(props.y),
        w = Number(props.width),
        h = Number(props.height),
        v = Number(props.value);
      if (!Number.isFinite(v) || !Number.isFinite(x)) return null;
      return p.horizontal ? (
        <text
          key={k + x + y}
          x={x + w + 6}
          y={y + h / 2}
          dy="0.35em"
          fontFamily={FONT}
          fontSize={12}
          fontWeight={600}
          fill="var(--ink)"
        >
          {fmt(v)}
        </text>
      ) : (
        <text
          key={k + x + y}
          x={x + w / 2}
          y={y - 6}
          textAnchor="middle"
          fontFamily={FONT}
          fontSize={12}
          fontWeight={600}
          fill="var(--ink)"
        >
          {fmt(v)}
        </text>
      );
    };
  const tip = (
    <Tooltip
      content={<Tip format={p.format} x={p.x} />}
      cursor={{ fill: 'color-mix(in srgb, var(--ink) 6%, transparent)' }}
    />
  );
  const grid = <CartesianGrid stroke="var(--line)" vertical={false} />;
  const xAxis = timeAxis ? (
    <XAxis
      dataKey="__t"
      type="number"
      scale="time"
      domain={['dataMin', 'dataMax']}
      ticks={data.map(d => Number(d.__t))}
      tickFormatter={(t: number) => labelOf.get(t) ?? ''}
      tick={tick}
      tickLine={false}
      axisLine={{ stroke: 'var(--line)' }}
      interval="preserveStartEnd"
      minTickGap={8}
      padding={{ left: 12, right: 12 }}
    />
  ) : (
    <XAxis
      dataKey={p.x}
      tick={tick}
      tickLine={false}
      axisLine={{ stroke: 'var(--line)' }}
      interval="preserveStartEnd"
      minTickGap={8}
    />
  );
  const log = p.logScale ? logDomain(data, keys) : null;
  const yAxis = (
    <YAxis
      tick={tick}
      tickLine={false}
      axisLine={false}
      tickFormatter={fmt}
      width={56}
      scale={log ? 'log' : 'auto'}
      domain={log ?? undefined}
      allowDataOverflow={!!log}
    />
  );
  let body;
  if (!data.length) body = <div className="g-empty">No data.</div>;
  else if (p.kind === 'bubbles')
    body = <Bubbles data={data} x={p.x} k={keys[0]} height={height} colorOf={colorOf} format={p.format ?? 'compact'} />;
  else
    body = (
      <ResponsiveContainer width="100%" height={height}>
        {p.kind === 'bar' ? (
          <BarChart
            data={data}
            layout={p.horizontal ? 'vertical' : 'horizontal'}
            margin={{
              top: showLabels && !p.horizontal ? 22 : 4,
              right: showLabels && p.horizontal ? labelRoom : 8,
              left: 0,
              bottom: 4,
            }}
          >
            {valueAxis && (p.horizontal ? <CartesianGrid stroke="var(--line)" horizontal={false} /> : grid)}
            {p.horizontal ? (
              <XAxis
                type="number"
                hide={!valueAxis}
                tick={tick}
                tickFormatter={fmt}
                axisLine={false}
                tickLine={false}
                scale={log ? 'log' : 'auto'}
                domain={log ?? undefined}
                allowDataOverflow={!!log}
              />
            ) : (
              xAxis
            )}
            {p.horizontal ? (
              <YAxis
                type="category"
                dataKey={p.x}
                tick={tick}
                width={categoryAxisWidth(data.map(d => d[p.x]))}
                axisLine={false}
                tickLine={false}
              />
            ) : valueAxis ? (
              yAxis
            ) : (
              <YAxis hide scale={log ? 'log' : 'auto'} domain={log ?? undefined} allowDataOverflow={!!log} />
            )}
            {tip}
            {keys.map((k, i) => (
              <Bar
                key={k}
                dataKey={k}
                stackId={p.stacked ? 's' : undefined}
                fill={colorOf(k, i)}
                radius={p.stacked ? 0 : p.horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]}
                maxBarSize={48}
                minPointSize={(v: unknown) => (Number(v) === 0 ? 2 : 0)}
                isAnimationActive={false}
                label={showLabels ? barLabel(k) : undefined}
              >
                {stanceBars && data.map((d, j) => <Cell key={j} fill={colorOf(String(d[p.x]), 0)} />)}
              </Bar>
            ))}
          </BarChart>
        ) : p.kind === 'line' ? (
          <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
            {grid}
            {xAxis}
            {yAxis}
            {tip}
            {keys.map((k, i) => (
              <Line
                key={k}
                dataKey={k}
                stroke={colorOf(k, i)}
                strokeWidth={2.5}
                dot={data.length < 30}
                isAnimationActive={false}
                connectNulls
              />
            ))}
          </LineChart>
        ) : p.kind === 'area' ? (
          <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
            {grid}
            {xAxis}
            {yAxis}
            {tip}
            {keys.map((k, i) => (
              <Area
                key={k}
                dataKey={k}
                stackId={p.stacked ? 's' : undefined}
                stroke={colorOf(k, i)}
                fill={colorOf(k, i)}
                fillOpacity={0.25}
                strokeWidth={2}
                isAnimationActive={false}
                connectNulls
              />
            ))}
          </AreaChart>
        ) : p.kind === 'scatter' ? (
          <ScatterChart margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid stroke="var(--line)" />
            <XAxis
              dataKey={p.x}
              type="number"
              name={p.x}
              tick={tick}
              tickFormatter={fmt}
              scale={p.logScale ? 'log' : 'auto'}
              domain={['auto', 'auto']}
            />
            <YAxis
              dataKey={keys[0]}
              type="number"
              name={keys[0]}
              tick={tick}
              tickFormatter={fmt}
              width={56}
              scale={p.logScale ? 'log' : 'auto'}
              domain={['auto', 'auto']}
            />
            {tip}
            <Scatter data={data} fill={colorOf(keys[0], 0)} isAnimationActive={false} />
          </ScatterChart>
        ) : (
          <PieChart>
            {tip}
            <Pie
              data={data}
              dataKey={keys[0]}
              nameKey={p.x}
              innerRadius={p.kind === 'donut' ? '58%' : 0}
              outerRadius="88%"
              paddingAngle={p.kind === 'donut' ? 1.5 : 0}
              stroke="none"
              isAnimationActive={false}
            >
              {data.map((d, i) => (
                <Cell key={i} fill={colorOf(String(d[p.x]), i)} />
              ))}
            </Pie>
          </PieChart>
        )}
      </ResponsiveContainer>
    );
  const legend =
    p.kind === 'pie' || p.kind === 'donut'
      ? data.map((d, i) => ({ n: sliceLegend(String(d[p.x]), d[keys[0]], p.format), c: colorOf(String(d[p.x]), i) }))
      : keys.length > 1
        ? keys.map((k, i) => ({ n: k, c: colorOf(k, i) }))
        : [];
  return (
    <figure className="g-chart" style={{ margin: 0 }}>
      {p.title && <h3 className="g-chart-title">{p.title}</h3>}
      {legend.length > 0 && (
        <div className="g-legend">
          {legend.map(l => (
            <span key={l.n} style={{ '--c': l.c } as CSSProperties}>
              {l.n}
            </span>
          ))}
        </div>
      )}
      <div className="g-chart-body" ref={bodyRef}>
        {body}
      </div>
      {p.caption && (
        <figcaption className="g-caption">
          <Markdown text={p.caption} />
        </figcaption>
      )}
    </figure>
  );
}
