import { type CSSProperties, Children, type ReactElement, type ReactNode, cloneElement, isValidElement } from 'react';

import { COLORS, color, formatNumber, formatRange, formatValue, isUrl, stanceOf } from '~/core/pages/format';
import { aggregate, toNumber } from '~/core/pages/geo';
import type { AggOp, Row } from '~/core/pages/geo';
import { evaluate } from '~/core/pages/runtime/expr';
import { refKey } from '~/core/pages/runtime/refs';

import { Markdown } from './Markdown';
import { Cite } from './cite';
import { cls } from './cls';
import { usePage } from './context';
import { EntityLink, Provenance } from './links';
import { UrlText, useFit } from './text';

type StatProps = {
  label?: string;
  value?: number | string;
  low?: number | string;
  high?: number | string;
  fact?: { entity: string; property: string; space?: string };
  field?: string;
  aggregate?: AggOp;
  format?: string;
  unit?: string;
  prefix?: string;
  description?: string;
  source?: string;
  color?: string;
  variant?: 'plain' | 'row' | 'card';
  rows?: Row[];
};

export function useNumber() {
  const { values } = usePage();
  return (v: number | string | undefined): number | null => (v == null ? null : evaluate(v, { values }));
}

export function Stat(p: StatProps) {
  const { resolved, loading } = usePage();
  const num = useNumber();
  let text: string;
  let factInfo: ReturnType<typeof resolved.facts.get> | undefined;
  if (p.fact) {
    factInfo = resolved.facts.get(refKey({ kind: 'fact', ...p.fact }));
    text =
      factInfo && factInfo.bySpace.length
        ? formatValue(factInfo.kind === 'relation' ? factInfo.value : factInfo.value, p.format)
        : loading
          ? '…'
          : 'missing';
  } else if (p.low != null || p.high != null) {
    text = formatRange(num(p.low), num(p.high), p.format);
  } else if (p.value != null) {
    text = formatNumber(num(p.value), p.format);
  } else if (p.rows) {
    text = formatNumber(aggregate(p.rows, p.aggregate ?? (p.field ? 'sum' : 'count'), p.field), p.format);
  } else text = '—';
  const variant = p.variant ?? 'plain';
  // a label that names a side of a debate always gets that side's color (same as claim cards and charts)
  const st = stanceOf(p.label);
  const c = st ? COLORS[st] : p.color ? color(p.color) : undefined;
  const url = factInfo && isUrl(factInfo.value);
  const fitRef = useFit<HTMLElement>(text);
  return (
    <div className={`g-stat ${variant}`} style={c ? ({ '--c': c } as CSSProperties) : undefined}>
      {p.label && <span className="g-stat-label">{p.label}</span>}
      <strong ref={fitRef} className={cls('g-stat-value', url ? 'url' : text.length > 14 && 'text')}>
        {p.prefix}
        {url ? <UrlText url={factInfo!.value as string} /> : text}
        {(p.unit || factInfo?.unit) && <span className="unit">{p.unit ?? factInfo?.unit}</span>}
      </strong>
      {p.description && (
        <div className="g-stat-desc">
          <Markdown text={p.description} />
        </div>
      )}
      {p.source && (
        <div className="g-stat-source">
          <Markdown text={p.source} inlineOnly />
        </div>
      )}
      {factInfo && factInfo.bySpace.length > 0 && !p.source && (
        <div className="g-stat-source">
          <EntityLink
            entity={factInfo.entity.id}
            space={factInfo.spaceId ?? undefined}
            label={factInfo.entity.name ?? undefined}
            soft
          />{' '}
          · <Provenance spaceIds={[factInfo.spaceId]} prefix="" />
          <Cite
            r={{ kind: 'fact', ...p.fact! }}
            label={`${factInfo.entity.name ?? ''} ${factInfo.property.name ?? ''}`}
          />
        </div>
      )}
    </div>
  );
}

export function StatRow({ rule = true, children }: { rule?: boolean; children?: ReactNode }) {
  const kids = Children.toArray(children).filter(isValidElement) as ReactElement<{ variant?: string }>[];
  return (
    <div
      className={cls('g-statrow', !rule && 'norule')}
      style={{ gridTemplateColumns: `repeat(${kids.length || 1}, minmax(0, 1fr))` }}
    >
      {kids.map((k, i) => cloneElement(k, { key: i }))}
    </div>
  );
}

export function Meter({
  value,
  max,
  scale,
  color: c,
  label,
  format,
}: {
  value: number | string;
  max?: number | string;
  scale?: string;
  color?: string;
  label?: string;
  format?: string;
}) {
  const { scales } = usePage();
  const num = useNumber();
  const v = num(value) ?? 0;
  const total = max != null ? num(max) : scale ? scales[scale] : null;
  const pct = total ? Math.max(0, Math.min(100, (v / total) * 100)) : 0;
  return (
    <div
      className="g-meter"
      style={{ '--c': color(c, 'var(--aqua)') } as CSSProperties}
      role="meter"
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={total ?? undefined}
    >
      {label && (
        <div className="lab">
          <Markdown text={label} inlineOnly />
        </div>
      )}
      <div className="track">
        <i style={{ width: `${pct}%` }} />
      </div>
      {format && (
        <div className="lab">
          {formatNumber(v, format)} of {formatNumber(total, format)} ({Math.round(pct)}%)
        </div>
      )}
    </div>
  );
}

/** Slider bound to a page value: other blocks recompute. */
export function Input({
  name,
  label,
  min = 0,
  max = 100,
  step = 1,
  format,
}: {
  name: string;
  label?: string;
  min?: number;
  max?: number;
  step?: number;
  default?: number;
  format?: string;
}) {
  const { values, setValue } = usePage();
  const v = values[name] ?? min;
  return (
    <div className="g-input">
      <label htmlFor={`in-${name}`}>
        {label ?? name}: <b>{formatNumber(v, format)}</b>
      </label>
      <input
        id={`in-${name}`}
        type="range"
        min={min}
        max={max}
        step={step}
        value={v}
        onChange={e => setValue(name, Number(e.target.value))}
      />
    </div>
  );
}

export function Choice({
  name,
  label,
  options,
}: {
  name: string;
  label?: string;
  options: { label: string; value: number }[];
  default?: number;
}) {
  const { values, setValue } = usePage();
  const cur = values[name];
  return (
    <div className="g-input">
      {label && <label>{label}</label>}
      <div className="g-seg" role="group" aria-label={label ?? name}>
        {options.map(o => (
          <button key={o.label} type="button" aria-pressed={cur === o.value} onClick={() => setValue(name, o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export { toNumber };
