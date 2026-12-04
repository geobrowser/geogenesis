/** Block embeds for linked Geo things + the auto-built References and Sources lists. */
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';

import { COLORS, color, focusPos, formatValue, isUrl } from '~/core/pages/format';
import { entityUrl, getField, normalizeId } from '~/core/pages/geo';
import type { EntityRef, Row } from '~/core/pages/geo';
import { type Ref, refKey } from '~/core/pages/runtime/refs';
import { claimStance, stanceCount } from '~/core/pages/runtime/stance';

import { Markdown } from './Markdown';
import { Cite, sourceFields } from './cite';
import { cls } from './cls';
import { usePage, usePick } from './context';
import { EntityLink, Missing, Provenance, spaceUrl } from './links';
import { focusWithoutPopover } from './popover';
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
  const { resolved, loading, newEntities, draft } = usePage();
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
          {draft && (
            <div className="g-badges">
              <span className="g-new">{ne.name}</span>
            </div>
          )}
          <div className="name">{ne.name}</div>
          {ne.description && <div className="desc">{ne.description}</div>}
          {draft && <span className="g-prov">Proposed new entity — not in Geo yet</span>}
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
 * Claim card: statement, space, stance and evidence counts, details behind a toggle. showEvidence
 * true shows evidence open; false shows none.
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
  const { resolved, loading } = usePage();
  const pick = usePick();
  const c = resolved.claims.get(n(claim));
  const cp = pick(c?.row);
  if (!c)
    return loading ? (
      <div className="g-skeleton" style={{ height: 120 }} />
    ) : (
      <div className="g-block-error">Claim {claim} not found in Geo.</div>
    );
  // what Geo says about this claim's stance toward `of` (or other claims on the page)
  const targets = of ? [resolved.claims.get(n(of))] : [...resolved.claims.values()];
  const geo = claimStance(c, targets);
  const stance = declared ?? (geo.supports.length ? 'supports' : geo.opposes.length ? 'opposes' : undefined);
  const toward = stance === 'supports' ? geo.supports : stance === 'opposes' ? geo.opposes : [];
  const hasEvidence = c.sources.length > 0 || c.supporting.length > 0 || c.opposing.length > 0 || c.topics.length > 0;
  const plural = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const counts = [
    c.sources.length ? plural(c.sources.length, 'source') : '',
    stanceCount(c, 'supporting') ? `${stanceCount(c, 'supporting')} supporting` : '',
    stanceCount(c, 'opposing') ? `${stanceCount(c, 'opposing')} opposing` : '',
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
        <Cite r={{ kind: 'claim', id: claim }} label={c.statement ?? 'claim'} />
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
      <span ref={fitRef} className={cls('g-stat-value', url ? 'url' : isText && 'text')}>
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
        <Cite r={{ kind: 'fact', entity, property, space }} label={`${f.entity.name ?? ''} ${f.property.name ?? ''}`} />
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
  items: { key: string; body: ReactNode }[];
};

/** One citation in the numbered list: what it is, a link to it, and the space it is from. */
type Entry = { key: string; num: number; kind: string; body: ReactNode; space?: string | null; back: boolean };

/**
 * The page's references: citations numbered as in the text, publication sources after them, then everything
 * else linked, grouped by space. Only the last References/Sources node renders, carrying all of them.
 */
export function RefBlock({ title, include, open = true }: { title?: string; include?: string[]; open?: boolean }) {
  const { refs, resolved, refNumber, newEntities, refBlock, pageRows, root, draft } = usePage();
  const pick = usePick();
  const det = useRef<HTMLDetailsElement>(null);
  // "Also linked" starts collapsed on phones; the numbered list stays open because cites jump to it
  const narrow = useNarrow();
  const [alsoOpen, setAlsoOpen] = useState(false);
  useEffect(() => {
    // a link to anything in the block (a cite's #ref-N, any other anchor) opens every disclosure around it
    const openIfRef = (h: string) => {
      if (!h.startsWith('#') || !det.current) return;
      const target = h.startsWith('#ref-') ? det.current : document.getElementById(decodeURIComponent(h.slice(1)));
      if (!target || !det.current.contains(target)) return;
      for (
        let d = target.closest('details');
        d && det.current.contains(d);
        d = d.parentElement?.closest('details') ?? null
      )
        d.open = true;
    };
    const onClick = (ev: MouseEvent) => {
      const a = (ev.target as HTMLElement).closest?.('a[href^="#"]');
      if (a) openIfRef(a.getAttribute('href')!);
    };
    openIfRef(location.hash);
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
  const want = (k: string) => !include || include.includes(k);
  const byKey = new Map(refs.map(r => [refKey(r), r]));

  const entries: Entry[] = [];
  for (const [key, num] of refNumber) {
    const r = byKey.get(key);
    if (!r) continue;
    const entry = citationEntry(r, key, num);
    if (entry) entries.push(entry);
  }
  function citationEntry(r: Ref, key: string, num: number): Entry | null {
    const missing = (what: string, id: string) => ({
      key,
      num,
      kind: what,
      body: <Missing what={what} id={id} label={r.label === '^' ? undefined : r.label} />,
      back: true,
    });
    if (r.kind === 'claim') {
      if (!want('claims')) return null;
      const c = resolved.claims.get(n(r.id));
      if (!c) return missing('claim', r.id);
      const sp = pick(c.row).primary;
      return { key, num, kind: 'Claim', space: sp, back: true, body: <a href={entityUrl(c.id, sp)}>{c.statement}</a> };
    }
    if (r.kind === 'fact') {
      if (!want('facts')) return null;
      const f = resolved.facts.get(key);
      if (!f || !f.bySpace.length) return missing('fact', `${r.entity}/${r.property}`);
      const val =
        f.kind === 'relation' ? (
          (f.value as EntityRef[]).map(v => v.name).join(', ')
        ) : isUrl(f.value) ? (
          <UrlText url={f.value} />
        ) : (
          formatValue(f.value) + (f.unit ? ` ${f.unit}` : '')
        );
      return {
        key,
        num,
        kind: 'Fact',
        space: f.spaceId,
        back: true,
        body: (
          <a href={entityUrl(f.entity.id, f.spaceId ?? undefined)}>
            {f.entity.name} · {f.property.name}: {val}
          </a>
        ),
      };
    }
    if (r.kind === 'space') {
      const sp = resolved.spaces.get(n(r.id));
      if (!sp) return missing('space', r.id);
      return { key, num, kind: 'Space', back: true, body: <a href={spaceUrl(sp.id)}>{sp.name}</a> };
    }
    if (r.kind === 'entity') {
      const e = resolved.entities.get(n(r.id));
      if (!e) return missing('source', r.id);
      const sp = e.id.startsWith('fixture:') ? null : pick(e, r.space).primary;
      return { key, num, kind: e.types[0]?.name ?? 'Source', space: sp, back: true, body: sourceBody(e) };
    }
    return null;
  }

  // publication sources (only when the page has a Sources node), numbered after the citations
  if (refBlock.from || refBlock.rows.length || refBlock.items.length) {
    const seen = new Set(entries.map(e => e.key));
    const addSource = (s: Row | EntityRef, spaceHint?: string | null) => {
      const key = `entity:${n(s.id)}`;
      if (seen.has(key)) return;
      seen.add(key);
      const row = 'values' in s ? s : (resolved.entities.get(s.id) ?? null);
      const sp = s.id.startsWith('fixture:') ? null : row ? pick(row).primary : spaceHint;
      entries.push({
        key,
        num: entries.length + 1,
        kind: row?.types[0]?.name ?? 'Source',
        space: sp,
        back: false,
        body: row ? sourceBody(row) : <a href={entityUrl(s.id)}>{s.name}</a>,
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
      entries.push({
        key: 'item:' + i,
        num: entries.length + 1,
        kind: 'Source',
        back: false,
        body: it.url ? (
          <a href={it.url} target="_blank" rel="noreferrer">
            {it.label}
          </a>
        ) : (
          it.label
        ),
      })
    );
  }

  // everything else the page links (entities, spaces, new entities), grouped by space, unnumbered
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
  for (const r of refs) {
    const key = refKey(r);
    if (refNumber.has(key)) continue;
    if (r.kind === 'claim') {
      // a claim the page links without citing it, such as a claim-card's `of` motion
      if (!want('claims')) continue;
      const c = resolved.claims.get(n(r.id));
      if (!c) {
        group(null, '_missing').items.push({ key, body: <Missing what="claim" id={r.id} label={r.label} /> });
        continue;
      }
      const sp = pick(c.row).primary;
      group(sp).items.push({
        key,
        body: (
          <>
            <span className="kind">Claim</span>
            <a href={entityUrl(c.id, sp)}>{c.statement}</a>
          </>
        ),
      });
    } else if (r.kind === 'fact') {
      continue; // every fact on a page is a citation
    } else if (r.kind === 'space') {
      if (!want('spaces')) continue;
      if (resolved.spaces.get(n(r.id))) group(n(r.id));
      else group(null, '_missing').items.push({ key, body: <Missing what="space" id={r.id} label={r.label} /> });
    } else if (r.kind === 'new') {
      if (!draft) continue; // readers get no draft list
      group(null, '_new').items.push({ key, body: <>{newEntities.get(r.id)?.name ?? r.id}</> });
    } else {
      if (!want('entities')) continue;
      const e = resolved.entities.get(n(r.id));
      if (!e) {
        group(null, '_missing').items.push({ key, body: <Missing what="entity" id={r.id} label={r.label} /> });
        continue;
      }
      if (e.id.startsWith('fixture:')) {
        group(null, '_fixture').items.push({ key, body: <>{e.name}</> });
        continue;
      }
      const ep = pick(e, r.space);
      group(ep.primary).items.push({
        key,
        body: (
          <>
            <span className="kind">{e.types[0]?.name ?? 'Entity'}</span>
            <a href={entityUrl(e.id, ep.primary)}>{e.name}</a>
          </>
        ),
      });
    }
  }
  const list = [...groups.values()].sort((a, b) => a.order - b.order);
  if (!entries.length && !list.length) return null;
  const spaceIds = new Set([
    ...entries.map(e => e.space).filter((s): s is string => !!s && s !== 'fixture'),
    ...list.filter(g => !g.key.startsWith('_')).map(g => g.key),
  ]);
  const spaces = [...spaceIds].map(id => resolved.spaces.get(id)).filter(Boolean) as {
    id: string;
    name: string | null;
    image?: string | null;
  }[];
  const linked = list.reduce((a, g) => a + Math.max(1, g.items.length), 0);
  const heading = title ?? refBlock.title ?? (entries.length ? 'Sources and references' : 'Referenced in Geo');
  const backTo = (num: number) => (ev: React.MouseEvent) => {
    const mark = root?.querySelector<HTMLElement>(`[data-cite="${num}"]`);
    if (!mark) return;
    ev.preventDefault();
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    mark.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    focusWithoutPopover(mark);
  };
  const groupList = <RefGroups list={list} />;
  return (
    <section className="g-refs" aria-label={heading}>
      <details ref={det} open={open}>
        <summary>
          <span className="t">{heading}</span>
          <span className="meta">
            <span>
              {[
                entries.length ? `${entries.length} cited` : '',
                linked ? `${linked} linked` : '',
                spaces.length ? `from ${spaces.length} ${spaces.length === 1 ? 'space' : 'spaces'}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            {spaces.slice(0, 4).map(sp => (
              <span key={sp.id} className="sp">
                {sp.image && <img src={sp.image} alt="" />}
                {sp.name}
              </span>
            ))}
            {spaces.length > 4 && <span>+{spaces.length - 4}</span>}
            {list.some(g => g.key === '_fixture') && <span className="g-fixture-badge">fixture data</span>}
            {list.some(g => g.key === '_missing') && <span className="g-missing">missing links</span>}
          </span>
          <span className="toggle" aria-hidden="true" />
        </summary>
        {entries.length > 0 && (
          <ol className="g-citations">
            {entries.map(e => {
              const sp = e.space ? resolved.spaces.get(e.space) : null;
              return (
                <li key={e.key} id={`ref-${e.num}`}>
                  <span className="n">{e.num}</span>
                  <span className="x">
                    <span className="kind">{e.kind}</span>
                    {e.body}
                    {sp && (
                      <span className="sp">
                        {sp.image && <img src={sp.image} alt="" />}
                        {sp.name}
                      </span>
                    )}
                  </span>
                  {e.back && (
                    <a
                      className="back"
                      href={`#cite-${e.num}`}
                      onClick={backTo(e.num)}
                      aria-label={`Back to citation ${e.num} in the text`}
                    >
                      ↩
                    </a>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {list.length > 0 && entries.length > 0 && !narrow && (
          <>
            <h4 className="g-refs-also">Also linked</h4>
            {groupList}
          </>
        )}
        {list.length > 0 && entries.length > 0 && narrow && (
          <details className="g-also" open={alsoOpen} onToggle={e => setAlsoOpen(e.currentTarget.open)}>
            <summary className="g-refs-also">
              Also linked <span className="count">({linked})</span>
            </summary>
            {groupList}
          </details>
        )}
        {list.length > 0 && !entries.length && groupList}
      </details>
    </section>
  );
}

const NARROW = '(max-width: 599px)';

/** Below 600px, following the viewport as it changes. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => !!window.matchMedia?.(NARROW).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(NARROW);
    if (!mq) return;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return narrow;
}

function RefGroups({
  list,
}: {
  list: { key: string; label: ReactNode; image?: string | null; items: { key: string; body: ReactNode }[] }[];
}) {
  return (
    <div className="groups">
      {list.map(g => (
        <div key={g.key} className="group">
          <h4>
            {g.image && <img src={g.image} alt="" />}
            {g.label}
          </h4>
          <ol>
            {g.items.length ? (
              g.items.map(it => (
                <li key={it.key}>
                  <span className="x">{it.body}</span>
                </li>
              ))
            ) : (
              <li>
                <span className="x">linked as a space</span>
              </li>
            )}
          </ol>
        </div>
      ))}
    </div>
  );
}

/** A source's line: its name (linked to its URL, else to Geo), publisher and date. */
function sourceBody(e: Row) {
  const { url, publisher, date } = sourceFields(e);
  const href = url ?? (e.id.startsWith('fixture:') ? undefined : entityUrl(e.id));
  return (
    <>
      <a href={href} {...(url ? { target: '_blank', rel: 'noreferrer' } : {})}>
        {e.name}
      </a>
      {publisher ? <span className="pub"> · {publisher}</span> : ''}
      {date ? <span className="pub"> · {date.slice(0, 4)}</span> : ''}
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
