/** Inline references to Geo: entities, spaces, claims, facts. Hover cards + quiet provenance. */
import { type ReactNode, useState } from 'react';

import { formatValue } from '~/core/pages/format';
import { entityUrl, normalizeId, spaceUrl, toLabel } from '~/core/pages/geo';
import type { EntityRef, SpaceInfo } from '~/core/pages/geo';
import { type Ref, refKey } from '~/core/pages/runtime/refs';

import { usePage, usePick } from './context';

export { spaceUrl };
const n = (id: string) => normalizeId(id) ?? id;

/** Wrap an inline element with a hover/focus card. */
export function Hover({ card, children }: { card: () => ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span
      className="g-hover-anchor"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {open && (
        <span className="g-hovercard" role="tooltip">
          {card()}
        </span>
      )}
    </span>
  );
}

export function Missing({ label, what, id }: { label?: string; what: string; id: string }) {
  return (
    <span className="g-missing" title={`${what} ${id} was not found in Geo`}>
      {label || `missing ${what}`}
    </span>
  );
}

/** "in <Space>" provenance line. plain: no link (for use inside a card that is itself a link). */
export function Provenance({
  spaceIds,
  prefix = 'in',
  plain,
}: {
  spaceIds: (string | null | undefined)[];
  prefix?: string;
  plain?: boolean;
}) {
  const { resolved } = usePage();
  const ids = spaceIds.filter(Boolean) as string[];
  if (!ids.length) return null;
  const spaces = ids.map(id => resolved.spaces.get(id) ?? ({ id, name: null } as Partial<SpaceInfo> & { id: string }));
  if (ids[0] === 'fixture')
    return (
      <span className="g-prov">
        <span className="g-fixture-badge">fixture data</span>
      </span>
    );
  return (
    <span className="g-prov">
      {prefix}{' '}
      {(inner => (plain ? <span className="sp">{inner}</span> : <a href={spaceUrl(spaces[0].id)}>{inner}</a>))(
        <>
          {spaces[0].image && <img src={spaces[0].image} alt="" />}{' '}
          {spaces[0].name ?? 'space ' + spaces[0].id.slice(0, 6)}
        </>
      )}
      {spaces.length > 1 && (
        <span
          title={spaces
            .slice(1)
            .map(s => s.name ?? s.id)
            .join(', ')}
        >
          {' '}
          +{spaces.length - 1} more
        </span>
      )}
    </span>
  );
}

function HoverEntity({ id, space }: { id: string; space?: string }) {
  const { resolved, newEntities } = usePage();
  const pick = usePick();
  const ne = newEntities.get(id);
  if (ne)
    return (
      <>
        <span className="hc-kind">New entity · not in Geo yet</span>
        <span className="hc-name">{ne.name}</span>
        {ne.description && <span className="hc-desc">{ne.description}</span>}
      </>
    );
  const e = resolved.entities.get(n(id));
  if (!e) return <span>Not found in Geo</span>;
  return (
    <>
      <span className="hc-top">
        {e.image && <img src={e.image} alt="" />}
        <span>
          <span className="hc-kind">
            {e.types
              .map(t => t.name)
              .filter(Boolean)
              .slice(0, 3)
              .join(' · ') || 'Entity'}
          </span>
          <br />
          <span className="hc-name">{e.name}</span>
        </span>
      </span>
      {e.description && <span className="hc-desc">{e.description}</span>}
      <Provenance spaceIds={(p => [p.primary, ...p.others])(pick(e, space))} />
    </>
  );
}

/** soft: the id came from Geo data itself (a relation target), so if it was not prefetched just link it by name. */
export function EntityLink({
  entity,
  space,
  label,
  chip,
  soft,
}: {
  entity: string;
  space?: string;
  label?: string;
  chip?: boolean;
  soft?: boolean;
}) {
  const { resolved, loading, newEntities } = usePage();
  const pick = usePick();
  if (entity.startsWith('new:')) {
    const ne = newEntities.get(entity);
    return (
      <Hover card={() => <HoverEntity id={entity} />}>
        <span className="g-new" tabIndex={0}>
          {label || ne?.name || entity}
        </span>
      </Hover>
    );
  }
  const e = resolved.entities.get(n(entity));
  const text = label || e?.name || '';
  if (!e) {
    if (soft && label && normalizeId(entity))
      return (
        <a className={chip ? 'g-chip' : 'g-link'} href={entityUrl(n(entity), space ? n(space) : undefined)}>
          {label}
        </a>
      );
    if (soft && entity.startsWith('fixture:')) return <span>{label}</span>;
    if (loading) return <span>{label || '…'}</span>;
    return <Missing label={label} what="entity" id={entity} />;
  }
  const sp = pick(e, space).primary;
  const href = entity.startsWith('fixture:') ? undefined : entityUrl(e.id, sp);
  return (
    <Hover card={() => <HoverEntity id={entity} space={space} />}>
      <a className={chip ? 'g-chip' : 'g-link'} href={href}>
        {chip && e.image && <img src={e.image} alt="" />}
        {text}
      </a>
    </Hover>
  );
}

export const EntityChip = (p: { entity: string; space?: string; label?: string }) => <EntityLink {...p} chip />;

export function SpaceLink({ space, label }: { space: string; label?: string }) {
  const { resolved, loading } = usePage();
  const s = resolved.spaces.get(n(space));
  if (!s) return loading ? <span>{label || '…'}</span> : <Missing label={label} what="space" id={space} />;
  return (
    <Hover
      card={() => (
        <>
          <span className="hc-top">
            {s.image && <img src={s.image} alt="" />}
            <span>
              <span className="hc-kind">
                Space{s.type ? ` · ${s.type === 'PERSONAL' ? 'personal' : 'community'}` : ''}
              </span>
              <br />
              <span className="hc-name">{s.name}</span>
            </span>
          </span>
          {s.description && <span className="hc-desc">{s.description}</span>}
        </>
      )}
    >
      <a className="g-link g-space-mention" href={spaceUrl(s.id)}>
        {label || s.name}
      </a>
    </Hover>
  );
}

export function ClaimCite({ claim, label }: { claim: string; label?: string }) {
  const { resolved, loading, refNumber } = usePage();
  const pick = usePick();
  const c = resolved.claims.get(n(claim));
  const num = refNumber.get(`claim:${n(claim)}`);
  const cp = pick(c?.row);
  if (!c) return loading ? <span>{label}</span> : <Missing label={label} what="claim" id={claim} />;
  const card = () => (
    <>
      <span className="hc-kind">Claim{c.isClaim ? '' : ' (untyped)'}</span>
      <span className="hc-name" style={{ fontSize: 15 }}>
        {c.statement}
      </span>
      {c.sources.length > 0 && (
        <span className="hc-desc">
          Sources:{' '}
          {c.sources
            .slice(0, 3)
            .map(s => s.name)
            .join('; ')}
        </span>
      )}
      {(c.supporting.length > 0 || c.opposing.length > 0) && (
        <span className="hc-desc">
          {c.supporting.length} supporting · {c.opposing.length} opposing
        </span>
      )}
      <Provenance spaceIds={[cp.primary, ...cp.others]} />
    </>
  );
  return (
    <Hover card={card}>
      {label ? (
        <a className="g-link" href={entityUrl(c.id, cp.primary)}>
          {label}
        </a>
      ) : null}
      <a className="g-cite" href={`#ref-${num}`} aria-label={`Reference ${num}: ${c.statement}`}>
        [{num}]
      </a>
    </Hover>
  );
}

export function FactRef({
  entity,
  property,
  space,
  format,
  label,
}: {
  entity: string;
  property: string;
  space?: string;
  format?: string;
  label?: string;
}) {
  const { resolved, loading, refNumber } = usePage();
  const key = refKey({ kind: 'fact', entity, property, space });
  const f = resolved.facts.get(key);
  if (!f || !f.bySpace.length)
    return loading ? <span>{label || '…'}</span> : <Missing label={label} what="fact" id={`${entity}/${property}`} />;
  const shown =
    label ||
    (f.kind === 'relation'
      ? (f.value as EntityRef[]).map(v => v.name).join(', ')
      : formatValue(f.value, format) + (f.unit ? ` ${f.unit}` : ''));
  const num = refNumber.get(key);
  const card = () => (
    <>
      <span className="hc-kind">Fact</span>
      <span>
        <b>{f.entity.name}</b> → {f.property.name}:{' '}
        <b>{f.kind === 'relation' ? (f.value as EntityRef[]).map(v => v.name).join(', ') : toLabel(f.value)}</b>
      </span>
      {f.bySpace.length > 1 && (
        <span className="hc-desc">
          Also:{' '}
          {f.bySpace
            .filter(b => b.spaceId !== f.spaceId)
            .map(b => `${toLabel(b.value)} (${resolved.spaces.get(b.spaceId)?.name ?? b.spaceId.slice(0, 6)})`)
            .join('; ')}
        </span>
      )}
      <Provenance spaceIds={[f.spaceId]} prefix="from" />
    </>
  );
  return (
    <Hover card={card}>
      <a
        className="g-fact"
        href={entityUrl(f.entity.id, f.spaceId ?? undefined)}
        aria-describedby={num ? `ref-${num}` : undefined}
      >
        {shown}
      </a>
    </Hover>
  );
}

/** Render any parsed ref (used by Markdown for geo: links). */
export function RefLink({ r }: { r: Ref }) {
  switch (r.kind) {
    case 'entity':
      return <EntityLink entity={r.id} space={r.space} label={r.label} />;
    case 'new':
      return <EntityLink entity={r.id} label={r.label} />;
    case 'space':
      return <SpaceLink space={r.id} label={r.label} />;
    case 'claim':
      return <ClaimCite claim={r.id} label={r.label} />;
    case 'fact':
      return <FactRef entity={r.entity} property={r.property} space={r.space} label={r.label} />;
  }
}
