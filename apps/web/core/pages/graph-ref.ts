import { validateEntityId, validateSpaceId } from '~/core/utils/utils';

/**
 * Every link form an Explainer page can hold.
 *
 *   graph://ID              graph://ID?s=SPACE          entity (as seen in a space)
 *   graph://claim/ID                                    claim citation
 *   graph://space/ID                                    space
 *   graph://fact/ENTITY/PROPERTY[?s=SPACE]              one value or relation of an entity
 *   graph://new/slug                                    an entity the page proposes to create
 *
 * plus the `geo:` aliases the lab accepted (`geo:ID@SPACE`, `geo:claim/ID`, `geo:space/ID`,
 * `geo:fact/E/P@S`, `geo:new:slug`), and a bare `ID@SPACE` / `claim/ID` / `fact/E/P@S` in tag attributes.
 *
 * Separate from `core/utils/graph-link.ts` on purpose: that one parses the entity links text blocks
 * store and the TipTap editor accepts, and stays entity-only.
 */
export type GraphRefKind = 'entity' | 'claim' | 'space' | 'fact' | 'new';

export type GraphRef = {
  kind: GraphRefKind;
  /** Entity, claim or space id (dashless, lowercase), or `new:slug`. For a fact, the entity id. */
  id: string;
  /** Space the link pins (entity and fact links only). */
  space?: string;
  /** Property id (fact links only). */
  property?: string;
};

function normalize(id: string): string {
  return id.replace(/-/g, '').toLowerCase();
}

function entityId(raw: string | undefined): string | null {
  return raw && validateEntityId(raw) ? normalize(raw) : null;
}

function spaceId(raw: string | undefined): string | null {
  return raw && validateSpaceId(raw) ? normalize(raw) : null;
}

/** Parse any supported link form; null when it is not one (or an id in it is malformed). */
export function parseGraphRef(raw: string | null | undefined): GraphRef | null {
  let s = raw?.trim() ?? '';
  let space: string | undefined;

  if (s.startsWith('graph://')) {
    s = s.slice('graph://'.length);
    const q = s.indexOf('?');
    if (q >= 0) {
      space = new URLSearchParams(s.slice(q + 1)).get('s') ?? undefined;
      s = s.slice(0, q);
    }
    if (s.startsWith('new/')) s = 'new:' + s.slice(4);
  } else if (s.startsWith('geo:')) {
    s = s.slice('geo:'.length);
  }

  const at = s.indexOf('@');
  if (at >= 0) {
    space ??= s.slice(at + 1);
    s = s.slice(0, at);
  }
  s = s.replace(/\/+$/, '');
  if (!s) return null;

  // A pin on a claim, space or new link carries no meaning and is ignored, as the lab did.
  let pinned: string | undefined;
  if (space !== undefined) {
    const sid = spaceId(space);
    if (!sid) return null;
    pinned = sid;
  }

  if (s.startsWith('new:')) {
    return /^new:[a-z0-9-]+$/.test(s) ? { kind: 'new', id: s } : null;
  }
  if (s.startsWith('space/')) {
    const id = spaceId(s.slice('space/'.length));
    return id ? { kind: 'space', id } : null;
  }
  if (s.startsWith('claim/')) {
    const id = entityId(s.slice('claim/'.length));
    return id ? { kind: 'claim', id } : null;
  }
  if (s.startsWith('fact/')) {
    const [entity, property, extra] = s.slice('fact/'.length).split('/');
    const id = entityId(entity);
    const prop = entityId(property);
    if (!id || !prop || extra !== undefined) return null;
    return pinned ? { kind: 'fact', id, property: prop, space: pinned } : { kind: 'fact', id, property: prop };
  }
  if (s.includes('/') || /\s/.test(s)) return null;

  const id = entityId(s);
  if (!id) return null;
  return pinned ? { kind: 'entity', id, space: pinned } : { kind: 'entity', id };
}

/** Canonical `graph://` form of a reference (what validation messages suggest). */
export function toGraphHref(r: GraphRef): string {
  const q = r.space ? `?s=${r.space}` : '';
  switch (r.kind) {
    case 'space':
      return `graph://space/${r.id}`;
    case 'claim':
      return `graph://claim/${r.id}`;
    case 'new':
      return `graph://new/${r.id.slice('new:'.length)}`;
    case 'fact':
      return `graph://fact/${r.id}/${r.property}${q}`;
    default:
      return `graph://${r.id}${q}`;
  }
}

/** The renderer's internal `geo:` href for a reference. */
export function toGeoHref(r: GraphRef): string {
  switch (r.kind) {
    case 'space':
      return `geo:space/${r.id}`;
    case 'claim':
      return `geo:claim/${r.id}`;
    case 'new':
      return `geo:${r.id}`;
    case 'fact':
      return `geo:fact/${r.id}/${r.property}${r.space ? '@' + r.space : ''}`;
    default:
      return `geo:${r.id}${r.space ? '@' + r.space : ''}`;
  }
}
