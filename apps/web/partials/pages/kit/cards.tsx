/** Block embeds for linked Geo things + the auto-built References and Sources lists. */
import { type CSSProperties, type ReactNode, useEffect, useRef } from 'react';

import { COLORS, color, focusPos, formatValue, isUrl } from '~/core/pages/format';
import { entityUrl, getField, normalizeId } from '~/core/pages/geo';
import type { EntityRef, Row } from '~/core/pages/geo';
import { refKey } from '~/core/pages/runtime/refs';
import { claimStance } from '~/core/pages/runtime/stance';

import { Markdown } from './Markdown';
import { usePage, usePick } from './context';
import { EntityLink, Missing, Provenance, spaceUrl } from './links';
import { UrlText, ValueText, useFit } from './text';

const n = (id: string) => normalizeId(id) ?? id;

type CardOpts = { fields?: string[]; space?: string; focus?: string; hideImage?: boolean; cover?: 'auto' | 'none' };
function OneEntityCard({ e, fields, space, focus, hideImage, cover = 'auto' }: CardOpts & { e: Row }) {
  const showCover = !!e.image && !hideImage && cover !== 'none';
  const p = usePick()(e, space); // scoped query rows only carry data from their scope, so the data rule picks it
  const href = e.id.startsWith('fixture:') ? undefined : entityUrl(e.id, p.primary);
  return (
    <a
      className="g-ecard"
      href={href}
      style={focusPos(focus) ? ({ '--focus': focusPos(focus) } as CSSProperties) : undefined}
    >
      {showCover && <img className="cover" src={e.image!} alt="" loading="lazy" />}
      <div className="body">
        <div className="g-badges">
          {e.types
            .filter(t => t.name)
            .slice(0, 3)
            .map(t => (
              <span key={t.id} className="g-badge">
                {t.name}
              </span>
            ))}
        </div>
        <div className="name">{e.name}</div>
        {e.description && <div className="desc">{e.description}</div>}
        {fields?.length ? (
          <dl>
            {fields.map(f => (
              <span key={f} style={{ display: 'contents' }}>
                <dt>{f}</dt>
                <dd>{(v => <ValueText v={v} text={formatValue(v)} />)(getField(e, f))}</dd>
              </span>
            ))}
          </dl>
        ) : null}
        <Provenance plain={!!href} spaceIds={[p.primary, ...p.others]} />
      </div>
    </a>
  );
}

export function EntityCard({
  entity,
  space,
  fields,
  columns,
  limit,
  rows,
  focus,
  cover,
  hideImage,
}: CardOpts & { entity?: string; columns?: number; limit?: number; rows?: Row[] }) {
  const { resolved, loading, newEntities } = usePage();
  if (rows && !entity) {
    const list = rows.slice(0, limit ?? 12);
    const cols = columns ?? Math.min(list.length || 1, 3);
    if (!list.length) return <div className="g-empty">No entities.</div>;
    return (
      <div className="g-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {list.map(r => (
          <OneEntityCard key={r.id} e={r} fields={fields} space={space} focus={focus} cover={cover} />
        ))}
      </div>
    );
  }
  if (!entity) return null;
  const ne = newEntities.get(entity);
  if (ne)
    return (
      <div className="g-ecard">
        <div className="body">
          <div className="g-badges">
            <span className="g-new">{ne.name}</span>
          </div>
          <div className="name">{ne.name}</div>
          {ne.description && <div className="desc">{ne.description}</div>}
          <span className="g-prov">Proposed new entity — not in Geo yet</span>
        </div>
      </div>
    );
  const e = resolved.entities.get(n(entity));
  if (!e)
    return loading ? (
      <div className="g-skeleton" style={{ height: 160 }} />
    ) : (
      <div className="g-block-error">
        <Missing what="entity" id={entity} /> Entity {entity} not found in Geo.
      </div>
    );
  return <OneEntityCard e={e} fields={fields} space={space} focus={focus} cover={cover} hideImage={hideImage} />;
}

export function SpaceCard({ space }: { space: string }) {
  const { resolved, loading } = usePage();
  const s = resolved.spaces.get(n(space));
  if (!s)
    return loading ? (
      <div className="g-skeleton" style={{ height: 90 }} />
    ) : (
      <div className="g-block-error">Space {space} not found in Geo.</div>
    );
  return (
    <a className="g-spacecard" href={spaceUrl(s.id)}>
      {s.image ? (
        <img src={s.image} alt="" />
      ) : (
        <span style={{ width: 56, height: 56, borderRadius: 12, background: 'var(--line)', flex: 'none' }} />
      )}
      <span>
        <span className="g-badge">{s.type === 'PERSONAL' ? 'Personal space' : 'Space'}</span>
        <div className="name">{s.name}</div>
        {s.description && <div className="desc">{s.description}</div>}
      </span>
    </a>
  );
}

const STANCE: Record<string, string> = { supports: COLORS.supports, opposes: COLORS.opposes, neutral: COLORS.neutral };

function RefList({ title, items, max = 3 }: { title: string; items: EntityRef[]; max?: number }) {
  if (!items.length) return null;
  return (
    <div>
      <h4>{title}</h4>
      <ul>
        {items.slice(0, max).map(i => (
          <li key={i.id}>
            <EntityLink entity={i.id} label={i.name ?? undefined} soft />
          </li>
        ))}
        {items.length > max && <li style={{ listStyle: 'none', color: 'var(--mute)' }}>+{items.length - max} more</li>}
      </ul>
    </div>
  );
}

/**
 * Claim card. Compact by default: statement, space, stance and evidence counts, with sources /
 * supporting / opposing / topics behind a "Details" toggle. showEvidence true = evidence shown open;
 * false = no evidence at all.
 */
export function ClaimCard({
  claim,
  of,
  showEvidence,
  stance: declared,
  max = 3,
}: {
  claim: string;
  of?: string;
  showEvidence?: boolean;
  stance?: string;
  max?: number;
}) {
  const { resolved, loading, refNumber } = usePage();
  const pick = usePick();
  const c = resolved.claims.get(n(claim));
  const cp = pick(c?.row);
  if (!c)
    return loading ? (
      <div className="g-skeleton" style={{ height: 120 }} />
    ) : (
      <div className="g-block-error">Claim {claim} not found in Geo.</div>
    );
  const num = refNumber.get(`claim:${n(claim)}`);
  // what Geo says about this claim's stance toward `of` (or other claims on the page)
  const targets = of ? [resolved.claims.get(n(of))] : [...resolved.claims.values()];
  const geo = claimStance(c, targets);
  const stance = declared ?? (geo.supports.length ? 'supports' : geo.opposes.length ? 'opposes' : undefined);
  const toward = stance === 'supports' ? geo.supports : stance === 'opposes' ? geo.opposes : [];
  const hasEvidence = c.sources.length > 0 || c.supporting.length > 0 || c.opposing.length > 0 || c.topics.length > 0;
  const plural = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const counts = [
    c.sources.length ? plural(c.sources.length, 'source') : '',
    c.supporting.length ? `${c.supporting.length} supporting` : '',
    c.opposing.length ? `${c.opposing.length} opposing` : '',
  ].filter(Boolean);
  const evidence = (
    <div className="evidence">
      <RefList max={max} title="Sources" items={c.sources} />
      <RefList max={max} title="Supporting" items={c.supporting} />
      <RefList max={max} title="Opposing" items={c.opposing} />
      {c.topics.length > 0 && (
        <div>
          <h4>Topics</h4>
          <div className="g-chips" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {c.topics.slice(0, 6).map(t => (
              <EntityLink key={t.id} entity={t.id} label={t.name ?? undefined} chip soft />
            ))}
          </div>
        </div>
      )}
    </div>
  );
  return (
    <article className="g-claim" style={stance ? ({ '--stance': STANCE[stance] } as CSSProperties) : undefined}>
      <div className="kind">
        {stance === 'supports' ? 'Supporting claim' : stance === 'opposes' ? 'Opposing claim' : 'Claim'}
        {num ? ` · [${num}]` : ''}
      </div>
      <p className="statement">{c.statement}</p>
      {toward.length > 0 && (
        <span className="g-prov">
          {stance === 'supports' ? 'Supports' : 'Opposes'}{' '}
          {toward.slice(0, 2).map((t, i) => (
            <span key={t.id}>
              {i > 0 && ', '}
              <EntityLink entity={t.id} label={t.name ?? undefined} soft />
            </span>
          ))}
        </span>
      )}
      {showEvidence === true && hasEvidence && evidence}
      {showEvidence == null && hasEvidence ? (
        <details className="g-claim-more">
          <summary>
            <Provenance spaceIds={[cp.primary, ...cp.others]} />
            {counts.length > 0 && <span className="g-prov">{counts.join(' · ')}</span>}
            <span className="more" aria-hidden="true" />
            <a className="g-prov open" href={entityUrl(c.id, cp.primary)} onClick={e => e.stopPropagation()}>
              Open
            </a>
          </summary>
          {evidence}
        </details>
      ) : (
        <footer>
          <Provenance spaceIds={[cp.primary, ...cp.others]} />
          {showEvidence === false && counts.length > 0 && <span className="g-prov">{counts.join(' · ')}</span>}
          <a className="g-prov open" href={entityUrl(c.id, cp.primary)}>
            Open
          </a>
        </footer>
      )}
    </article>
  );
}

export function FactCard({
  entity,
  property,
  space,
  label,
  description,
  format,
  color: c,
}: {
  entity: string;
  property: string;
  space?: string;
  label?: string;
  description?: string;
  format?: string;
  color?: string;
}) {
  const { resolved, loading } = usePage();
  const f = resolved.facts.get(refKey({ kind: 'fact', entity, property, space }));
  const fitRef = useFit<HTMLSpanElement>(f?.value);
  if (!f || !f.bySpace.length)
    return loading ? (
      <div className="g-skeleton" style={{ height: 110 }} />
    ) : (
      <div className="g-block-error">
        Fact {entity}/{property} not found in Geo.
      </div>
    );
  const value =
    f.kind === 'relation' ? (f.value as EntityRef[]).map(v => v.name).join(', ') : formatValue(f.value, format);
  const url = isUrl(f.value);
  const isText = f.kind === 'relation' || typeof f.value !== 'number' || value.length > 12;
  return (
    <div className="g-factcard g-stat" style={c ? ({ '--c': color(c) } as CSSProperties) : undefined}>
      <span className="g-stat-label">{label ?? `${f.property.name}`}</span>
      <span ref={fitRef} className={`g-stat-value${url ? 'url' : isText ? 'text' : ''}`}>
        {url ? <UrlText url={f.value as string} /> : value}
        {f.unit && <span className="unit">{f.unit}</span>}
      </span>
      {description ? (
        <div className="g-stat-desc">
          <Markdown text={description} />
        </div>
      ) : null}
      <span className="g-prov">
        <EntityLink entity={f.entity.id} space={f.spaceId ?? undefined} label={f.entity.name ?? undefined} soft /> ·{' '}
        {f.property.name}
      </span>
      <Provenance spaceIds={[f.spaceId]} prefix="from" />
    </div>
  );
}

type Group = {
  key: string;
  label: ReactNode;
  image?: string | null;
  order: number;
  items: { key: string; num?: number; body: ReactNode }[];
};

/**
 * One quiet block for everything the page cites: Geo links (numbered, so [n] citations land here) and
 * publication sources, grouped by the space they come from. Shown expanded and compact by default
 * (open: false collapses it to one summary line).
 * The runtime renders only the last References/Sources node on a page; it carries all of them.
 */
export function RefBlock({ title, include, open = true }: { title?: string; include?: string[]; open?: boolean }) {
  const { refs, resolved, refNumber, newEntities, refBlock, pageRows } = usePage();
  const pick = usePick();
  const det = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    // a [n] citation or a #ref- link opens the block
    const openIfRef = (h: string) => {
      if (h.startsWith('#ref-') && det.current) det.current.open = true;
    };
    const onClick = (ev: MouseEvent) => {
      const a = (ev.target as HTMLElement).closest?.('a[href^="#ref-"]');
      if (a) openIfRef(a.getAttribute('href')!);
    };
    openIfRef(location.hash);
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
  const groups = new Map<string, Group>();
  const group = (spaceId: string | null | undefined, special?: string): Group => {
    const key = special ?? spaceId ?? '_none';
    let g = groups.get(key);
    if (!g) {
      const sp = spaceId ? resolved.spaces.get(spaceId) : null;
      const label =
        special === '_fixture' ? (
          'Fixture data (not from Geo)'
        ) : special === '_new' ? (
          'Proposed, not in Geo yet'
        ) : special === '_missing' ? (
          'Not found in Geo'
        ) : special === '_other' ? (
          'Other sources'
        ) : sp ? (
          <a href={spaceUrl(sp.id)}>{sp.name}</a>
        ) : (
          'Geo'
        );
      g = { key, label, image: sp?.image, order: special ? 1e6 + groups.size : groups.size, items: [] };
      groups.set(key, g);
    }
    return g;
  };
  const want = (k: string) => !include || include.includes(k);
  for (const r of refs) {
    const key = refKey(r);
    const num = refNumber.get(key);
    if (r.kind === 'claim') {
      if (!want('claims')) continue;
      const c = resolved.claims.get(n(r.id));
      if (!c) {
        group(null, '_missing').items.push({ key, num, body: <Missing what="claim" id={r.id} label={r.label} /> });
        continue;
      }
      const cp = pick(c.row);
      group(cp.primary).items.push({
        key,
        num,
        body: (
          <>
            <span className="kind">Claim</span>
            <a href={entityUrl(c.id, cp.primary)}>{c.statement}</a>
          </>
        ),
      });
    } else if (r.kind === 'fact') {
      if (!want('facts')) continue;
      const f = resolved.facts.get(key);
      if (!f || !f.bySpace.length) {
        group(null, '_missing').items.push({
          key,
          num,
          body: <Missing what="fact" id={`${r.entity}/${r.property}`} label={r.label} />,
        });
        continue;
      }
      const val =
        f.kind === 'relation' ? (
          (f.value as EntityRef[]).map(v => v.name).join(', ')
        ) : isUrl(f.value) ? (
          <UrlText url={f.value} />
        ) : (
          formatValue(f.value)
        );
      group(f.spaceId).items.push({
        key,
        num,
        body: (
          <>
            <span className="kind">Fact</span>
            <a href={entityUrl(f.entity.id, f.spaceId ?? undefined)}>
              {f.entity.name} · {f.property.name}: {val}
            </a>
          </>
        ),
      });
    } else if (r.kind === 'space') {
      if (!want('spaces')) continue;
      if (resolved.spaces.get(n(r.id)))
        group(n(r.id)); // the space itself is the group heading
      else group(null, '_missing').items.push({ key, num, body: <Missing what="space" id={r.id} label={r.label} /> });
    } else if (r.kind === 'new') {
      group(null, '_new').items.push({ key, num, body: <>{newEntities.get(r.id)?.name ?? r.id}</> });
    } else {
      if (!want('entities')) continue;
      const e = resolved.entities.get(n(r.id));
      if (!e) {
        group(null, '_missing').items.push({ key, num, body: <Missing what="entity" id={r.id} label={r.label} /> });
        continue;
      }
      if (e.id.startsWith('fixture:')) {
        group(null, '_fixture').items.push({ key, num, body: <>{e.name}</> });
        continue;
      }
      const ep = pick(e, r.space);
      group(ep.primary).items.push({
        key,
        num,
        body: (
          <>
            <span className="kind">{e.types[0]?.name ?? 'Entity'}</span>
            <a href={entityUrl(e.id, ep.primary)}>{e.name}</a>
          </>
        ),
      });
    }
  }
  // publication sources (only when the page has a Sources node)
  if (refBlock.from || refBlock.rows.length || refBlock.items.length) {
    const seen = new Set<string>();
    const addSource = (s: Row | EntityRef, spaceHint?: string | null) => {
      if (seen.has(s.id)) return;
      seen.add(s.id);
      const row = 'values' in s ? s : (resolved.entities.get(s.id) ?? null);
      const sp = s.id.startsWith('fixture:') ? null : row ? pick(row).primary : spaceHint;
      group(sp, s.id.startsWith('fixture:') ? '_fixture' : undefined).items.push({
        key: 'src:' + s.id,
        body: sourceLine(row ?? s),
      });
    };
    refBlock.rows.forEach(r => addSource(r));
    if (refBlock.from && refBlock.from !== 'rows')
      for (const c of resolved.claims.values()) c?.sources.forEach(s => addSource(s, c && pick(c.row).primary));
    if (refBlock.from && refBlock.from !== 'claims')
      for (const r of pageRows) {
        const rel = getField(r, refBlock.relation);
        if (Array.isArray(rel)) rel.forEach(s => addSource(pageRows.find(x => x.id === s.id) ?? s, r.primarySpace));
      }
    refBlock.items.forEach((it, i) =>
      group(null, '_other').items.push({ key: 'item:' + i, body: it.url ? <a href={it.url}>{it.label}</a> : it.label })
    );
  }
  const list = [...groups.values()].sort((a, b) => a.order - b.order);
  const total = list.reduce((a, g) => a + g.items.length, 0);
  if (!list.length) return null;
  const spaces = list.filter(g => !g.key.startsWith('_'));
  const hasSources = refBlock.from || refBlock.rows.length || refBlock.items.length;
  const heading = title ?? refBlock.title ?? (hasSources ? 'Sources and references' : 'Referenced in Geo');
  return (
    <section className="g-refs" aria-label={heading}>
      <details ref={det} open={open}>
        <summary>
          <span className="t">{heading}</span>
          <span className="meta">
            <span>
              {total} {total === 1 ? 'item' : 'items'}
              {spaces.length ? ` from ${spaces.length} ${spaces.length === 1 ? 'space' : 'spaces'}` : ''}
            </span>
            {spaces.slice(0, 4).map(g => (
              <span key={g.key} className="sp">
                {g.image && <img src={g.image} alt="" />}
                {typeof g.label === 'string' ? g.label : resolved.spaces.get(g.key)?.name}
              </span>
            ))}
            {spaces.length > 4 && <span>+{spaces.length - 4}</span>}
            {list.some(g => g.key === '_fixture') && <span className="g-fixture-badge">fixture data</span>}
            {list.some(g => g.key === '_missing') && <span className="g-missing">missing links</span>}
          </span>
          <span className="toggle" aria-hidden="true" />
        </summary>
        <div className="groups">
          {list.map(g => (
            <div key={g.key} className="group">
              <h4>
                {g.image && <img src={g.image} alt="" />}
                {g.label}
              </h4>
              {g.items.length ? (
                <ol>
                  {g.items
                    .sort((a, b) => (a.num ?? 1e9) - (b.num ?? 1e9))
                    .map(it => (
                      <li key={it.key} id={it.num ? `ref-${it.num}` : undefined}>
                        <span className="n">{it.num ?? '·'}</span>
                        <span className="x">{it.body}</span>
                      </li>
                    ))}
                </ol>
              ) : (
                <ol>
                  <li>
                    <span className="n">·</span>
                    <span className="x">linked as a space</span>
                  </li>
                </ol>
              )}
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}

function sourceLine(s: Row | EntityRef) {
  const row = 'values' in s ? s : null;
  const url = row ? (getField(row, 'Web URL') ?? getField(row, 'URL') ?? getField(row, 'Url')) : null;
  const pub = row ? (getField(row, 'Publisher') as EntityRef[] | null) : null;
  const date = row
    ? (getField(row, 'Publish date') ?? getField(row, 'Published') ?? getField(row, 'Publish datetime'))
    : null;
  const href =
    typeof url === 'string' && /^https?:/.test(url)
      ? url
      : 'id' in s && !s.id.startsWith('fixture:')
        ? entityUrl(s.id)
        : undefined;
  return (
    <>
      <span className="kind">Source</span>
      <a href={href} {...(href && /^https?:/.test(href) ? { target: '_blank', rel: 'noreferrer' } : {})}>
        {s.name}
      </a>
      {Array.isArray(pub) && pub.length ? <span className="pub"> · {pub.map(p => p.name).join(', ')}</span> : ''}
      {date ? <span className="pub"> · {String(date).slice(0, 4)}</span> : ''}
    </>
  );
}

/** Geo links on the page, grouped by space. Merges with any Sources node into one block (see RefBlock). */
export function References({ title, include, open }: { title?: string; include?: string[]; open?: boolean }) {
  return <RefBlock title={title} include={include} open={open} />;
}

/** Publication sources. Rendered inside the page's single references block (see RefBlock). */
export function Sources({
  title,
  open,
}: {
  title?: string;
  relation?: string;
  items?: { label: string; url?: string }[];
  rows?: Row[];
  from?: 'all' | 'claims' | 'rows';
  open?: boolean;
}) {
  return <RefBlock title={title} open={open} />;
}
