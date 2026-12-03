import yaml from 'js-yaml';

import { type ThemeName, isThemeName } from './themes';

/**
 * An Explainer's link preview, read from its front matter only (the page is never compiled here), so
 * the server metadata path and the card route stay cheap. The validator reports the same fields.
 */
export type ExplainerCard = {
  eyebrow?: string;
  stat?: { value: string; label?: string };
  /** ipfs:// (https is accepted but drawn only from Geo's IPFS gateways). */
  image?: string;
};

export type ExplainerShare = {
  title: string | null;
  description: string | null;
  card: ExplainerCard;
  /** The page's theme; the card takes its colors. */
  theme: ThemeName;
};

export const NO_SHARE: ExplainerShare = { title: null, description: null, card: {}, theme: 'default' };

export const DESCRIPTION_MAX = 160;
// Published source is untrusted and unbounded (the 64 KB cap is the editor's): every read below is
// capped first, so the regexes run over bounded text.
const MAX_SOURCE = 64 * 1024;
const MAX_FRONTMATTER = 16 * 1024;
const MAX_PROSE_SCAN = 8000;
const MAX_BLOCK = 2000;
const MAX_PLAIN = 1000;
const CARD_KEYS = ['eyebrow', 'stat', 'image'];
const STAT_KEYS = ['value', 'label'];

const FRONTMATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** The YAML between the opening and closing `---`, or null when the source has none. */
export function frontmatterText(source: string): string | null {
  return FRONTMATTER.exec(source)?.[1] ?? null;
}

function frontmatter(source: string): Record<string, unknown> {
  const text = frontmatterText(source);
  if (!text || text.length > MAX_FRONTMATTER) return {};
  try {
    const parsed = yaml.load(text, { schema: yaml.JSON_SCHEMA });
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined;

/** Problems with a front matter `card`, as validator warnings. Empty when it is fine or absent. */
export function cardIssues(card: unknown): string[] {
  if (card === undefined) return [];
  if (!card || typeof card !== 'object' || Array.isArray(card))
    return ['card must be a map: card: { eyebrow: "…", stat: { value: "…", label: "…" }, image: "ipfs://…" }'];
  const c = card as Record<string, unknown>;
  const issues: string[] = [];
  for (const k of Object.keys(c))
    if (!CARD_KEYS.includes(k)) issues.push(`unknown card key "${k}" (allowed: ${CARD_KEYS.join(', ')})`);
  if (c.eyebrow !== undefined && typeof c.eyebrow !== 'string') issues.push('card.eyebrow must be text');
  if (c.stat !== undefined) {
    const s = c.stat;
    if (!s || typeof s !== 'object' || Array.isArray(s)) issues.push('card.stat must be { value: "…", label: "…" }');
    else {
      const st = s as Record<string, unknown>;
      for (const k of Object.keys(st))
        if (!STAT_KEYS.includes(k)) issues.push(`unknown card.stat key "${k}" (allowed: ${STAT_KEYS.join(', ')})`);
      if (text(st.value) === undefined) issues.push('card.stat needs a value, e.g. value: "4.2 GW"');
      if (st.label !== undefined && typeof st.label !== 'string') issues.push('card.stat.label must be text');
    }
  }
  if (c.image !== undefined) {
    if (!(typeof c.image === 'string' && /^(ipfs:\/\/\S+|https:\/\/\S+)$/.test(c.image)))
      issues.push('card.image must be an ipfs:// image URL');
    else if (!c.image.startsWith('ipfs://')) issues.push('only ipfs:// images are drawn on the share card');
  }
  return issues;
}

function readCard(card: unknown): ExplainerCard {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return {};
  const c = card as Record<string, unknown>;
  const out: ExplainerCard = {};
  const eyebrow = typeof c.eyebrow === 'string' ? text(c.eyebrow) : undefined;
  if (eyebrow) out.eyebrow = eyebrow;
  if (c.stat && typeof c.stat === 'object' && !Array.isArray(c.stat)) {
    const s = c.stat as Record<string, unknown>;
    const value = text(s.value);
    if (value)
      out.stat = { value, ...(typeof s.label === 'string' && s.label.trim() ? { label: s.label.trim() } : {}) };
  }
  if (typeof c.image === 'string' && /^(ipfs:\/\/\S+|https:\/\/\S+)$/.test(c.image)) out.image = c.image;
  return out;
}

/** Link syntax and emphasis reduced to their text. Bounded quantifiers keep unclosed `[` or `{%` linear. */
function plain(md: string): string {
  return md
    .slice(0, MAX_PLAIN)
    .replace(/!\[[^\]\n]{0,300}\]\([^)\n]{0,300}\)/g, '')
    .replace(/\[([^\]\n]{0,300})\]\([^)\n]{0,300}\)/g, '$1')
    .replace(/\{%[\s\S]{0,300}?%\}/g, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The first prose paragraph after the front matter, outside every tag's attributes. */
export function firstProse(source: string): string | null {
  const body = source.replace(FRONTMATTER, '').slice(0, MAX_PROSE_SCAN).replace(/\r\n/g, '\n');
  for (const block of body.split(/\n[ \t]*\n/)) {
    const b = block.trim();
    if (!b || b.length > MAX_BLOCK || /^(#|\||[-*+] |\d+\. |>|---|```)/.test(b)) continue;
    const t = plain(b);
    if (t.length >= 20) return t;
  }
  return null;
}

/** At most `max` characters, cut at a word, with an ellipsis when cut. */
export function clip(s: string, max = DESCRIPTION_MAX): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.–-]+$/, '')}…`;
}

/** Title, description (description, else subtitle, else the first paragraph) and card fields. */
export function readExplainerShare(fullSource: string): ExplainerShare {
  const source = fullSource.slice(0, MAX_SOURCE);
  const fm = frontmatter(source);
  const described = text(fm.description) ?? text(fm.subtitle) ?? firstProse(source);
  return {
    title: text(fm.title) ?? null,
    description: described ? clip(plain(described)) : null,
    card: readCard(fm.card),
    theme: isThemeName(fm.theme) ? fm.theme : 'default',
  };
}
