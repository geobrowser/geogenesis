import { type CSSProperties, Children, type ReactNode, isValidElement, useState } from 'react';

import { color, focusPos } from '~/core/pages/format';
import { normalizeId } from '~/core/pages/geo';
import { type ColumnRatio, ratioWidths } from '~/core/pages/runtime/schema';

import { Markdown } from './Markdown';
import { cls } from './cls';
import { usePage } from './context';

type C = { children?: ReactNode };

/** Page: Bands render full-bleed; consecutive non-Band children are grouped into a padded column. */
export function Page({ title, subtitle, children }: C & { title?: string; subtitle?: string }) {
  const groups: ReactNode[] = [];
  let loose: ReactNode[] = [];
  const flush = () => {
    if (loose.length)
      groups.push(
        <div className="g-loose" key={'l' + groups.length}>
          <div className="g-wrap">{loose}</div>
        </div>
      );
    loose = [];
  };
  Children.forEach(children, child => {
    if (isValidElement(child) && (child.props as { 'data-kind'?: string })['data-kind'] === 'Band') {
      flush();
      groups.push(child);
    } else loose.push(child);
  });
  flush();
  return (
    <main className="g-page">
      {(title || subtitle) && (
        <header className="g-page-header">
          <div className="g-wrap">
            {title && <h1>{title}</h1>}
            {subtitle && <p>{subtitle}</p>}
          </div>
        </header>
      )}
      {groups}
    </main>
  );
}

export function Band({ tone = 'light', children }: C & { tone?: 'light' | 'muted' | 'dark' }) {
  return (
    <section className={`g-band ${tone}`}>
      <div className="g-wrap">{children}</div>
    </section>
  );
}

export function Section({
  title,
  intro,
  accent,
  rule,
  children,
}: C & { title?: string; intro?: string; accent?: string; rule?: boolean }) {
  return (
    <section
      className={cls('g-section', accent && 'accent', rule && 'ruled')}
      style={accent ? ({ '--accent': color(accent) } as CSSProperties) : undefined}
    >
      {(title || intro) && (
        <header>
          {title && <h2 className="g-h">{title}</h2>}
          {intro && <Markdown text={intro} />}
        </header>
      )}
      <div className="g-stack">{children}</div>
    </section>
  );
}

export function Columns({
  ratio,
  widths,
  gap,
  align,
  children,
}: C & { ratio?: ColumnRatio; widths?: number[]; gap?: 'sm' | 'md' | 'lg'; align?: 'start' | 'center' }) {
  const n = Children.count(children) || 1;
  const w = widths ?? (ratio && n === 2 ? ratioWidths(ratio) : undefined);
  const cols = (w?.length === n ? w : Array(n).fill(1)).map(w => `minmax(0, ${w}fr)`).join(' ');
  return (
    <div
      className={cls('g-columns', `gap-${gap ?? 'md'}`, align === 'center' && 'center')}
      style={{ gridTemplateColumns: cols }}
    >
      {children}
    </div>
  );
}
export const Column = ({ children }: C) => <div className="g-stack">{children}</div>;

export function Grid({ columns, children }: C & { columns?: number }) {
  const n = columns ?? Math.min(Children.count(children) || 1, 3);
  return (
    <div className="g-grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
      {children}
    </div>
  );
}

export function Card({
  title,
  index,
  variant = 'surface',
  color: c,
  children,
}: C & { title?: string; index?: string | number; variant?: 'surface' | 'outline' | 'rule'; color?: string }) {
  return (
    <div className={`g-card ${variant}`} style={c ? ({ '--rule': color(c) } as CSSProperties) : undefined}>
      {title && (
        <h3 className="g-card-title">
          {index != null ? `${index}${/\.$/.test(String(index)) ? '' : '.'} ` : ''}
          {title}
        </h3>
      )}
      {children}
    </div>
  );
}

export function Tabs({ children }: C) {
  const tabs = Children.toArray(children).filter(isValidElement) as React.ReactElement<{
    label?: string;
    'data-label'?: string;
  }>[];
  const [active, setActive] = useState(0);
  return (
    <div>
      <div className="g-tabs-bar" role="tablist">
        {tabs.map((t, i) => (
          <button
            key={i}
            role="tab"
            aria-selected={i === active}
            className={cls('g-tab', i === active && 'active')}
            onClick={() => setActive(i)}
          >
            {t.props['data-label'] ?? t.props.label ?? `Tab ${i + 1}`}
          </button>
        ))}
      </div>
      <div role="tabpanel">{tabs[active]}</div>
    </div>
  );
}
export const Tab = ({ children }: C & { label?: string }) => <div className="g-stack">{children}</div>;

const TONES: Record<string, string> = {
  info: 'var(--tone-info)',
  note: 'var(--tone-note)',
  success: 'var(--tone-success)',
  warning: 'var(--tone-warning)',
  danger: 'var(--tone-danger)',
};
export function Callout({
  tone = 'info',
  title,
  text,
  children,
}: C & { tone?: string; title?: string; text?: string }) {
  return (
    <div className="g-callout" style={{ '--tone': TONES[tone] } as CSSProperties}>
      {title && <div className="g-callout-title">{title}</div>}
      {text && <Markdown text={text} />}
      {children}
    </div>
  );
}

export function Hero({
  eyebrow,
  title,
  lede,
  image,
  entity,
  focus,
  hideImage,
  children,
}: C & {
  eyebrow?: string;
  title: string;
  lede?: string;
  image?: string;
  entity?: string;
  focus?: string;
  hideImage?: boolean;
}) {
  const { resolved, loading } = usePage();
  const img = hideImage
    ? undefined
    : (image ?? (entity ? resolved.entities.get(normalizeId(entity) ?? entity)?.image : undefined));
  // hold the entity's image slot while it resolves, so the hero doesn't grow under the reader
  const imgPending = !img && !hideImage && !!entity && loading;
  const visual = Children.toArray(children).length > 0 || img || imgPending;
  return (
    <div className={cls('g-hero', !visual && 'solo')}>
      <div>
        {eyebrow && <span className="g-pill">{eyebrow}</span>}
        <h1>{/\]\(/.test(title) ? <Markdown text={title} inlineOnly /> : title}</h1>
        {lede && <Markdown className="lede" text={lede} />}
      </div>
      {visual && (
        <div
          className="g-hero-visual"
          style={focusPos(focus) ? ({ '--focus': focusPos(focus) } as CSSProperties) : undefined}
        >
          {img && <img src={img} alt="" />}
          {imgPending && <div className="g-skeleton g-hero-img" aria-hidden />}
          {children}
        </div>
      )}
    </div>
  );
}

export const Divider = () => <hr className="g-divider" />;

export function Heading({ text, level = 2 }: { text: string; level?: number }) {
  const Tag = `h${level}` as 'h2';
  return (
    <Tag className="g-h">
      <Markdown text={text} inlineOnly />
    </Tag>
  );
}
export const Text = ({ text, size }: { text: string; size?: 'sm' | 'md' | 'lg' }) => (
  <Markdown text={text} className={size} />
);
export const Caption = ({ text }: { text: string }) => (
  <div className="g-caption">
    <Markdown text={text} />
  </div>
);
export const Note = ({ label, text }: { label?: string; text: string }) => (
  <div className="g-note">
    {label ? <Markdown text={`<<RUNIN>>${text}`.replace('<<RUNIN>>', `**${label}** `)} /> : <Markdown text={text} />}
  </div>
);

export function Image({
  src,
  entity,
  alt,
  caption,
  height,
  focus,
  fit,
}: {
  src?: string;
  entity?: string;
  alt?: string;
  caption?: string;
  height?: number;
  focus?: string;
  fit?: 'cover' | 'contain';
}) {
  const { resolved } = usePage();
  const e = entity ? resolved.entities.get(normalizeId(entity) ?? entity) : undefined;
  const url = src ?? e?.image;
  if (!url) return <div className="g-empty">No image{entity ? ` for ${e?.name ?? entity}` : ''}</div>;
  return (
    <figure
      className={cls('g-figure', fit === 'contain' && 'contain')}
      style={focusPos(focus) ? ({ '--focus': focusPos(focus) } as CSSProperties) : undefined}
    >
      <img src={url} alt={alt ?? e?.name ?? ''} style={height ? { height } : undefined} loading="lazy" />
      {caption && (
        <figcaption className="g-caption">
          <Markdown text={caption} />
        </figcaption>
      )}
    </figure>
  );
}
