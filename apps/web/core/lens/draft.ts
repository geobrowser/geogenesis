import type { FlagStance } from './ontology';

/**
 * The flag draft Geo Lens hands the publish window, and its parser. Nothing from the extension is
 * drawn or published before it passes here. Limits match the extension's (src/background/messages.ts
 * and src/anchoring/stored.ts in geo-lens-extension).
 */

export const DRAFT_VERSION = 1;
export const ANCHOR_VERSION = 1;

export const DRAFT_LIMITS = {
  note: 2_000,
  sources: 20,
  url: 8_192,
  title: 1_000,
  claimName: 1_000,
  quote: 5_000,
  context: 1_000,
  spans: 200,
} as const;

export type Span = [number, number, 'sup' | 'sub'];
export type StoredText = { text: string; raised: Span[] };
/** The extension's StoredAnchor v1: a folded quote with up to 1,000 characters on each side. */
export type StoredAnchor = { v: typeof ANCHOR_VERSION; quote: StoredText; prefix: StoredText; suffix: StoredText };

export type FlagDraft = {
  v: typeof DRAFT_VERSION;
  /** Minted by the extension, so a retry from any window rewrites the same flag. */
  flagId: string;
  label: FlagStance;
  /** The comment's text. */
  note: string;
  /** The address is shown and published as sent; canonical form is the extension's (GEO-3902). */
  page: { url: string; title: string; entityId: string };
  anchor: StoredAnchor;
  sources: { url: string; entityId: string }[];
  /** The claim the flag replies to; with none it replies to the page's Article. */
  claim: { entityId: string; spaceId: string; name: string } | null;
};

const GEO_ID = /^[0-9a-f]{32}$/;
// Characters only the extension's index may write; a stored anchor never holds them.
const INTERNAL = /[\uFDD0-\uFDD2\u2029]/;

const isObject = (raw: unknown): raw is Record<string, unknown> =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw);
const isId = (raw: unknown): raw is string => typeof raw === 'string' && GEO_ID.test(raw);
const isText = (raw: unknown, max: number): raw is string => typeof raw === 'string' && raw.length <= max;

export function isWebUrl(raw: unknown): raw is string {
  if (!isText(raw, DRAFT_LIMITS.url) || raw.length === 0) return false;
  try {
    const url = new URL(raw);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.hostname.length > 0 &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function storedText(raw: unknown, max: number): StoredText | null {
  if (!isObject(raw)) return null;
  const { text, raised } = raw;
  if (!isText(text, max) || INTERNAL.test(text) || !Array.isArray(raised) || raised.length > DRAFT_LIMITS.spans)
    return null;
  const spans: Span[] = [];
  let at = 0;
  for (const span of raised as unknown[]) {
    if (!Array.isArray(span) || span.length !== 3) return null;
    const [start, end, kind] = span as unknown[];
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || (kind !== 'sup' && kind !== 'sub')) return null;
    // In order, not overlapping, not empty, and inside the text.
    if ((start as number) < at || (end as number) <= (start as number) || (end as number) > text.length) return null;
    spans.push([start as number, end as number, kind]);
    at = end as number;
  }
  return { text, raised: spans };
}

export function parseStoredAnchor(raw: unknown): StoredAnchor | null {
  if (!isObject(raw) || raw.v !== ANCHOR_VERSION) return null;
  const quote = storedText(raw.quote, DRAFT_LIMITS.quote);
  const prefix = storedText(raw.prefix, DRAFT_LIMITS.context);
  const suffix = storedText(raw.suffix, DRAFT_LIMITS.context);
  return quote && prefix && suffix && quote.text.trim() ? { v: ANCHOR_VERSION, quote, prefix, suffix } : null;
}

function parseClaim(raw: unknown): FlagDraft['claim'] | undefined {
  if (raw === null || raw === undefined) return null;
  if (!isObject(raw) || !isId(raw.entityId) || !isId(raw.spaceId) || !isText(raw.name, DRAFT_LIMITS.claimName))
    return undefined;
  return { entityId: raw.entityId, spaceId: raw.spaceId, name: raw.name };
}

/** A draft from the extension, fully checked. Null for anything else. */
export function parseFlagDraft(raw: unknown): FlagDraft | null {
  if (!isObject(raw) || raw.v !== DRAFT_VERSION) return null;
  const { flagId, label, note, page, anchor: rawAnchor, sources: rawSources } = raw;
  if (!isId(flagId) || (label !== 'Context' && label !== 'Dispute')) return null;
  if (!isText(note, DRAFT_LIMITS.note) || !note.trim()) return null;
  if (!isObject(page) || !isWebUrl(page.url) || !isText(page.title, DRAFT_LIMITS.title) || !isId(page.entityId))
    return null;

  const anchor = parseStoredAnchor(rawAnchor);
  if (!anchor) return null;

  if (!Array.isArray(rawSources) || rawSources.length > DRAFT_LIMITS.sources) return null;
  const sources: FlagDraft['sources'] = [];
  for (const source of rawSources as unknown[]) {
    if (!isObject(source) || !isWebUrl(source.url) || !isId(source.entityId)) return null;
    sources.push({ url: source.url, entityId: source.entityId });
  }

  const claim = parseClaim(raw.claim);
  if (claim === undefined) return null;

  // Every minted id names a different entity.
  const ids = [flagId, page.entityId, ...sources.map(s => s.entityId)];
  if (new Set(ids).size !== ids.length) return null;
  if (claim && ids.includes(claim.entityId)) return null;

  return {
    v: DRAFT_VERSION,
    flagId,
    label,
    note,
    page: { url: page.url, title: page.title, entityId: page.entityId },
    anchor,
    sources,
    claim,
  };
}
