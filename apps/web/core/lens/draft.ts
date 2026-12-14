import { MAX_SOURCE_URL_CHARS } from '~/core/templates/source-add/source-url';

import { lensEntityId } from './ids';
import type { FlagStance } from './ontology';
import { lensPageAddress } from './page-address';

// The draft Geo Lens hands the window; nothing from the extension is drawn or published unparsed.
// Limits match the extension's (src/flags/draft.ts, src/anchoring/stored.ts).

export const DRAFT_VERSION = 1;
export const ANCHOR_VERSION = 1;

export const DRAFT_LIMITS = {
  note: 2_000,
  sources: 20,
  /** Page and source links, as Sources "+" takes them. */
  url: MAX_SOURCE_URL_CHARS,
  title: 1_000,
  claimName: 1_000,
  quote: 5_000,
  context: 1_000,
  spans: 200,
} as const;

export type Span = [number, number, 'sup' | 'sub'];
export type StoredText = { text: string; raised: Span[] };
/** The extension's StoredAnchor v1: the page's exact words, with up to 1,000 characters on each side. */
export type StoredAnchor = { v: typeof ANCHOR_VERSION; quote: StoredText; prefix: StoredText; suffix: StoredText };

export type FlagDraft = {
  v: typeof DRAFT_VERSION;
  /** The extension's random key for this draft; the flag id derives from it (./ids.ts). */
  draftKey: string;
  flagId: string;
  label: FlagStance;
  /** The comment's text. */
  note: string;
  /** The address as sent, shown in the window; the flag publishes it normalised (`normaliseLink`). */
  page: { url: string; title: string };
  anchor: StoredAnchor;
  /** Normalised links, one per source. */
  sources: string[];
  /** The claim the flag replies to; with none it replies to the page's Article. */
  claim: { entityId: string; spaceId: string; name: string } | null;
};

const GEO_ID = /^[0-9a-f]{32}$/;
// At least 128 bits: 22 base64url characters, or 32 hex.
const DRAFT_KEY = /^[A-Za-z0-9_-]{22,64}$/;
// Characters only the extension's index may write; a stored anchor never holds them.
const INTERNAL = /[\uFDD0-\uFDD2\u2029]/;

const isObject = (raw: unknown): raw is Record<string, unknown> =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw);
const isId = (raw: unknown): raw is string => typeof raw === 'string' && GEO_ID.test(raw);
const isText = (raw: unknown, max: number): raw is string => typeof raw === 'string' && raw.length <= max;

/** A link as Lens keys and publishes it, page or source: {@link lensPageAddress}. Null if it can't be. */
export const normaliseLink = (url: string): string | null => lensPageAddress(url);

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

/** What Text anchor publishes: the version and raised spans, without the words. */
export type AnchorSpans = {
  v: typeof ANCHOR_VERSION;
  quote: { raised: Span[] };
  prefix: { raised: Span[] };
  suffix: { raised: Span[] };
};

export const anchorSpans = (anchor: StoredAnchor): AnchorSpans => ({
  v: anchor.v,
  quote: { raised: anchor.quote.raised },
  prefix: { raised: anchor.prefix.raised },
  suffix: { raised: anchor.suffix.raised },
});

/** A published flag's StoredAnchor, from its Quote, Text before, Text after and Text anchor. Null if they don't fit. */
export function readStoredAnchor(values: { quote: string; textBefore: string; textAfter: string; textAnchor: string }) {
  let spans: unknown;
  try {
    spans = JSON.parse(values.textAnchor);
  } catch {
    return null;
  }
  if (!isObject(spans)) return null;
  const raised = (part: unknown) => (isObject(part) ? part.raised : undefined);
  return parseStoredAnchor({
    v: spans.v,
    quote: { text: values.quote, raised: raised(spans.quote) },
    prefix: { text: values.textBefore, raised: raised(spans.prefix) },
    suffix: { text: values.textAfter, raised: raised(spans.suffix) },
  });
}

function parseClaim(raw: unknown): FlagDraft['claim'] | undefined {
  if (raw === null || raw === undefined) return null;
  if (!isObject(raw) || !isId(raw.entityId) || !isId(raw.spaceId) || !isText(raw.name, DRAFT_LIMITS.claimName))
    return undefined;
  return { entityId: raw.entityId, spaceId: raw.spaceId, name: raw.name };
}

/** A draft from the extension, fully checked, with its flag id derived. Null for anything else. */
export function parseFlagDraft(raw: unknown): FlagDraft | null {
  if (!isObject(raw) || raw.v !== DRAFT_VERSION) return null;
  const { draftKey, label, note, page, anchor: rawAnchor, sources: rawSources } = raw;
  if (typeof draftKey !== 'string' || !DRAFT_KEY.test(draftKey)) return null;
  if (label !== 'Context' && label !== 'Dispute') return null;
  if (!isText(note, DRAFT_LIMITS.note) || !note.trim()) return null;
  if (!isObject(page) || !isWebUrl(page.url) || !isText(page.title, DRAFT_LIMITS.title)) return null;
  if (!normaliseLink(page.url)) return null;

  const anchor = parseStoredAnchor(rawAnchor);
  if (!anchor) return null;

  if (!Array.isArray(rawSources) || rawSources.length > DRAFT_LIMITS.sources) return null;
  const sources: FlagDraft['sources'] = [];
  for (const source of rawSources as unknown[]) {
    if (!isWebUrl(source)) return null;
    const url = normaliseLink(source);
    if (!url) return null;
    // A link sent twice is one source.
    if (!sources.includes(url)) sources.push(url);
  }

  const claim = parseClaim(raw.claim);
  if (claim === undefined) return null;

  return {
    v: DRAFT_VERSION,
    draftKey,
    flagId: lensEntityId(draftKey, 'flag'),
    label,
    note,
    page: { url: page.url, title: page.title },
    anchor,
    sources,
    claim,
  };
}
