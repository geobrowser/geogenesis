/**
 * Numbered citations: a superscript number that opens a popover built like the app's relation chip
 * popover (Radix, above the anchor, hover or focus to open), on the page's theme surface.
 */
import * as Popover from '@radix-ui/react-popover';

import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { formatValue } from '~/core/pages/format';
import { entityUrl, getField, normalizeId, spaceUrl, toLabel } from '~/core/pages/geo';
import type { EntityRef, Row } from '~/core/pages/geo';
import { type Ref, refKey } from '~/core/pages/runtime/refs';

import { RelationSmall } from '~/design-system/icons/relation-small';

import { usePage, usePick } from './context';
import { UrlText } from './text';

const n = (id: string) => normalizeId(id) ?? id;
// Long enough to cross the gap onto the popover, as on relation chips.
const CLOSE_GRACE_MS = 150;

/** The number, linked to its reference entry. Hover, focus or tap shows `card`. */
export function CiteMark({ num, label, card }: { num: number; label: string; card: () => ReactNode }) {
  const { root } = usePage();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLAnchorElement>(null);
  const touch = useRef(false);
  const openAtTouch = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const popId = useId();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = () => {
    window.clearTimeout(timer.current);
    setOpen(true);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), CLOSE_GRACE_MS);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <a
          ref={anchor}
          className="g-cite"
          href={`#ref-${num}`}
          data-cite={num}
          aria-label={`Citation ${num}: ${label}`}
          aria-describedby={`ref-${num}`}
          aria-controls={open ? popId : undefined}
          aria-expanded={open}
          onPointerDown={e => {
            touch.current = e.pointerType !== 'mouse';
            openAtTouch.current = open;
          }}
          onPointerEnter={e => e.pointerType === 'mouse' && show()}
          onPointerLeave={e => e.pointerType === 'mouse' && hide()}
          onFocus={show}
          onBlur={hide}
          onKeyDown={e => e.key === 'Escape' && setOpen(false)}
          onClick={e => {
            // a tap toggles the popover (focus may already have opened it); a click or Enter goes to the reference
            if (!touch.current) return;
            touch.current = false;
            e.preventDefault();
            window.clearTimeout(timer.current);
            setOpen(!openAtTouch.current);
          }}
        >
          {num}
        </a>
      </Popover.Anchor>
      {open && (
        <Popover.Portal container={root ?? undefined}>
          <Popover.Content
            id={popId}
            className="g-cite-pop"
            side="top"
            sideOffset={6}
            collisionPadding={12}
            onOpenAutoFocus={e => e.preventDefault()}
            onCloseAutoFocus={e => e.preventDefault()}
            onPointerDownOutside={e => {
              if (anchor.current?.contains(e.target as Node)) e.preventDefault();
            }}
            onPointerEnter={show}
            onPointerLeave={e => e.pointerType === 'mouse' && hide()}
          >
            <span className="g-cite-pop-n" aria-hidden="true">
              {num}
            </span>
            <span className="g-cite-pop-body">{card()}</span>
          </Popover.Content>
        </Popover.Portal>
      )}
    </Popover.Root>
  );
}

function OpenInGeo({ href }: { href?: string }) {
  if (!href) return null;
  return (
    <a className="g-cite-open" href={href}>
      <RelationSmall />
      Open in Geo
    </a>
  );
}

function SpaceLine({ spaceId }: { spaceId?: string | null }) {
  const { resolved } = usePage();
  if (!spaceId || spaceId === 'fixture') return null;
  const s = resolved.spaces.get(spaceId);
  return (
    <span className="g-cite-space">
      {s?.image && <img src={s.image} alt="" />}
      {s?.name ?? `space ${spaceId.slice(0, 6)}`}
    </span>
  );
}

const plural = (k: number, one: string, many = one + 's') => `${k} ${k === 1 ? one : many}`;

/** Popover content for a citation, by kind. Null when the target did not resolve. */
export function CitationCard({ r }: { r: Ref }) {
  const { resolved } = usePage();
  const pick = usePick();
  if (r.kind === 'claim') {
    const c = resolved.claims.get(n(r.id));
    if (!c) return null;
    const sp = pick(c.row).primary;
    const counts = [
      `${c.supporting.length} for · ${c.opposing.length} against`,
      c.sources.length ? plural(c.sources.length, 'source') : '',
    ].filter(Boolean);
    return (
      <>
        <span className="g-cite-kind">{c.isClaim ? 'Claim' : 'Claim (untyped)'}</span>
        <span className="g-cite-title">{c.statement}</span>
        <span className="g-cite-meta">{counts.join(' · ')}</span>
        <span className="g-cite-foot">
          <SpaceLine spaceId={sp} />
          <OpenInGeo href={entityUrl(c.id, sp)} />
        </span>
      </>
    );
  }
  if (r.kind === 'fact') {
    const f = resolved.facts.get(refKey(r));
    if (!f || !f.bySpace.length) return null;
    const value =
      f.kind === 'relation'
        ? (f.value as EntityRef[]).map(v => v.name).join(', ')
        : formatValue(f.value) + (f.unit ? ` ${f.unit}` : '');
    const others = f.bySpace.filter(b => b.spaceId !== f.spaceId);
    return (
      <>
        <span className="g-cite-kind">Fact</span>
        <span className="g-cite-title">{f.entity.name}</span>
        <span className="g-cite-fact">
          <span className="p">{f.property.name}</span>
          <span className="v">{value}</span>
        </span>
        {others.length > 0 && (
          <span className="g-cite-meta">
            Also{' '}
            {others
              .map(b => `${toLabel(b.value)} in ${resolved.spaces.get(b.spaceId)?.name ?? b.spaceId.slice(0, 6)}`)
              .join('; ')}
          </span>
        )}
        <span className="g-cite-foot">
          <SpaceLine spaceId={f.spaceId} />
          <OpenInGeo href={entityUrl(f.entity.id, f.spaceId ?? undefined)} />
        </span>
      </>
    );
  }
  if (r.kind === 'space') {
    const s = resolved.spaces.get(n(r.id));
    if (!s) return null;
    return (
      <>
        <span className="g-cite-kind">Space</span>
        <span className="g-cite-title">{s.name}</span>
        {s.description && <span className="g-cite-meta">{s.description}</span>}
        <span className="g-cite-foot">
          <OpenInGeo href={spaceUrl(s.id)} />
        </span>
      </>
    );
  }
  if (r.kind === 'entity') {
    const e = resolved.entities.get(n(r.id));
    if (!e) return null;
    return <SourceCard e={e} space={pick(e, r.space).primary} />;
  }
  return null;
}

/** What a source looks like: title, publisher, URL and date when Geo has them. */
export function sourceFields(e: Row) {
  const url = getField(e, 'Web URL') ?? getField(e, 'URL') ?? getField(e, 'Url');
  const pub = getField(e, 'Publisher');
  const date = getField(e, 'Publish date') ?? getField(e, 'Published') ?? getField(e, 'Publish datetime');
  return {
    url: typeof url === 'string' && /^https?:\/\//.test(url) ? url : null,
    publisher: Array.isArray(pub) && pub.length ? pub.map(p => p.name).join(', ') : null,
    date: date ? String(date).slice(0, 10) : null,
  };
}

function SourceCard({ e, space }: { e: Row; space?: string | null }) {
  const { url, publisher, date } = sourceFields(e);
  const kind = e.types[0]?.name ?? 'Source';
  return (
    <>
      <span className="g-cite-kind">{kind}</span>
      <span className="g-cite-title">{e.name}</span>
      {(publisher || date) && <span className="g-cite-meta">{[publisher, date].filter(Boolean).join(' · ')}</span>}
      {url && (
        <span className="g-cite-meta">
          <UrlText url={url} link max={48} />
        </span>
      )}
      {!publisher && !date && !url && e.description && <span className="g-cite-meta">{e.description}</span>}
      <span className="g-cite-foot">
        <SpaceLine spaceId={space} />
        <OpenInGeo href={e.id.startsWith('fixture:') ? undefined : entityUrl(e.id, space ?? undefined)} />
      </span>
    </>
  );
}

/** The citation mark for a ref, or nothing when the ref is not a numbered citation. */
export function Cite({ r, label }: { r: Ref; label: string }) {
  const { refNumber } = usePage();
  const num = refNumber.get(refKey(r));
  if (!num) return null;
  return <CiteMark num={num} label={label} card={() => <CitationCard r={r} />} />;
}
