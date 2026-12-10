import { isFetchableUrl } from '~/core/server/public-fetch';
import { stripHtml } from '~/core/server/strip-html';

import type { SourcePreview } from '../source-preview';

const MAX_TITLE_CHARS = 300;
const MAX_SITE_CHARS = 100;
const MAX_META_TAGS = 400;
const MAX_TAG_CHARS = 8_192;
/** Cut-off tags are rescanned from just past their opener, so only a few are allowed. */
const MAX_CUT_TAGS = 50;
const MAX_JSON_LD_BLOCKS = 20;
const MAX_JSON_LD_NODES = 500;

const ARTICLE_TYPE = /(Article|BlogPosting|Report|WebPage|VideoObject|PodcastEpisode|SocialMediaPosting)$/;

function cleanText(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  // Entities are decoded but `<` in a title is text, so it is escaped before the tag strip.
  const text = stripHtml(raw.slice(0, max * 8).replace(/</g, '&lt;'))
    .replace(/[\s\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]+/g, ' ')
    .trim();
  if (!text) return null;
  const chars = [...text];
  return chars.length <= max
    ? text
    : `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`;
}

/** An unambiguous date as an ISO instant. A bare day is midnight UTC, so it stays that day. */
export function toPublishedAt(raw: unknown, now = Date.now()): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2})(:\d{2})?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(text);
  if (!iso) return null;
  const [, year, month, day, clock, seconds, rawZone] = iso;
  const zone = rawZone && rawZone.length === 5 ? `${rawZone.slice(0, 3)}:${rawZone.slice(3)}` : (rawZone ?? 'Z');
  const date = new Date(`${year}-${month}-${day}T${clock ?? '00:00'}${seconds ?? ':00'}${zone}`);
  const time = date.getTime();
  if (Number.isNaN(time)) return null;
  // `Date` rolls an impossible day over (Feb 30 to Mar 2).
  if (new Date(`${year}-${month}-${day}T00:00:00Z`).getUTCDate() !== Number(day)) return null;
  // The epoch, and anything past tomorrow, is a template default rather than a date.
  if (time <= 0 || time > now + 24 * 60 * 60 * 1_000) return null;
  return date.toISOString();
}

/** A tag's end, skipping quoted `>`; -1 when it is cut off or absurdly long. */
function tagEnd(html: string, start: number): number {
  let quote = '';
  const limit = Math.min(html.length, start + MAX_TAG_CHARS);
  for (let i = start; i < limit; i += 1) {
    const char = html[i]!;
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return i;
  }
  return -1;
}

function attributes(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  const isSpace = (char: string | undefined) => char !== undefined && /\s/.test(char);
  let i = 0;
  while (i < tag.length) {
    while (i < tag.length && (isSpace(tag[i]) || tag[i] === '/')) i += 1;
    const nameStart = i;
    while (i < tag.length && !isSpace(tag[i]) && tag[i] !== '=' && tag[i] !== '/') i += 1;
    const name = tag.slice(nameStart, i).toLowerCase();
    while (isSpace(tag[i])) i += 1;
    if (tag[i] !== '=') {
      if (i === nameStart) i += 1;
      continue;
    }
    i += 1;
    while (isSpace(tag[i])) i += 1;
    const quote = tag[i] === '"' || tag[i] === "'" ? tag[i]! : '';
    let value: string;
    if (quote) {
      const close = tag.indexOf(quote, i + 1);
      const end = close === -1 ? tag.length : close;
      value = tag.slice(i + 1, end);
      i = end + 1;
    } else {
      const start = i;
      while (i < tag.length && !isSpace(tag[i])) i += 1;
      value = tag.slice(start, i);
    }
    if (name && !out.has(name)) out.set(name, value);
  }
  return out;
}

type Scan = { meta: Map<string, string>; title: string | null; jsonLd: string[] };

/**
 * One linear pass over the page's markup. Script, style, SVG and comment contents are skipped, so text
 * that looks like a tag inside them is not read. Every loop is bounded: the page is untrusted.
 */
function scan(html: string): Scan {
  const out: Scan = { meta: new Map(), title: null, jsonLd: [] };
  const opener = /<(?:(meta|title|script|style|svg|noscript|template)(?=[\s/>])|!--)/gi;
  let metaTags = 0;
  let cutTags = 0;
  for (let match = opener.exec(html); match; match = opener.exec(html)) {
    const name = match[1]?.toLowerCase();
    if (!name) {
      const close = html.indexOf('-->', opener.lastIndex);
      if (close === -1) break;
      opener.lastIndex = close + 3;
      continue;
    }
    const end = tagEnd(html, opener.lastIndex);
    if (end === -1) {
      cutTags += 1;
      if (name === 'script' || name === 'style' || cutTags > MAX_CUT_TAGS) break;
      continue;
    }
    const attrs = name === 'meta' || name === 'script' ? attributes(html.slice(opener.lastIndex, end)) : null;
    opener.lastIndex = end + 1;

    if (name === 'meta') {
      metaTags += 1;
      if (metaTags > MAX_META_TAGS) continue;
      const key = (attrs!.get('property') ?? attrs!.get('name') ?? attrs!.get('itemprop'))?.trim().toLowerCase();
      const content = attrs!.get('content');
      if (key && content?.trim() && !out.meta.has(key)) out.meta.set(key, content);
      continue;
    }
    if (name === 'noscript' || name === 'template') continue;

    const closer = new RegExp(`</${name}(?=[\\s>])`, 'gi');
    closer.lastIndex = end + 1;
    const closed = closer.exec(html);
    if (!closed) break;
    const body = html.slice(end + 1, closed.index);
    if (name === 'title') out.title ??= body;
    else if (
      name === 'script' &&
      out.jsonLd.length < MAX_JSON_LD_BLOCKS &&
      /^application\/ld\+json/i.test(attrs!.get('type')?.trim() ?? '')
    ) {
      out.jsonLd.push(body);
    }
    opener.lastIndex = closed.index + name.length + 2;
  }
  return out;
}

type JsonLdFacts = { title: unknown; siteName: unknown; publishedAt: unknown };

/** The first article-like node across the page's JSON-LD, `@graph` included. */
function jsonLdFacts(blocks: readonly string[]): JsonLdFacts | null {
  let fallback: JsonLdFacts | null = null;
  for (const block of blocks) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(block);
    } catch {
      continue;
    }
    const queue: unknown[] = [parsed];
    for (let i = 0; i < queue.length && i < MAX_JSON_LD_NODES; i += 1) {
      const node = queue[i];
      if (Array.isArray(node)) {
        queue.push(...node.slice(0, MAX_JSON_LD_NODES));
        continue;
      }
      if (!node || typeof node !== 'object') continue;
      const record = node as Record<string, unknown>;
      if (Array.isArray(record['@graph'])) queue.push(...record['@graph'].slice(0, MAX_JSON_LD_NODES));
      if (record['mainEntity']) queue.push(record['mainEntity']);

      const types = [record['@type']].flat().filter((type): type is string => typeof type === 'string');
      if (!types.some(type => ARTICLE_TYPE.test(type))) continue;
      const publisher = [record['publisher']].flat()[0] as { name?: unknown } | undefined;
      const facts = {
        title: record['headline'] ?? record['name'],
        siteName: publisher && typeof publisher === 'object' ? publisher.name : undefined,
        publishedAt: record['datePublished'] ?? record['uploadDate'],
      };
      if (!types.every(type => type.endsWith('WebPage'))) return facts;
      fallback ??= facts;
    }
  }
  return fallback;
}

function firstText(max: number, ...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    const text = cleanText(candidate, max);
    if (text) return text;
  }
  return null;
}

/** Title, publisher and published date from OpenGraph, JSON-LD and meta tags, in that order of trust. */
export function parsePageMetadata(html: string, pageUrl?: string): SourcePreview {
  const { meta, title, jsonLd } = scan(html);
  const ld = jsonLdFacts(jsonLd);

  const dates = [
    meta.get('article:published_time'),
    ld?.publishedAt,
    meta.get('datepublished'),
    meta.get('og:published_time'),
    meta.get('parsely-pub-date'),
    meta.get('citation_publication_date')?.replace(/\//g, '-'),
    meta.get('dc.date.issued'),
  ];
  let publishedAt: string | null = null;
  for (const date of dates) publishedAt ??= toPublishedAt(date);

  let imageUrl: string | undefined;
  for (const raw of [
    meta.get('og:image'),
    meta.get('og:image:url'),
    meta.get('twitter:image'),
    meta.get('twitter:image:src'),
  ]) {
    if (!raw) continue;
    try {
      const candidate = new URL(stripHtml(raw.replace(/</g, '&lt;')).trim(), pageUrl).href;
      if (isFetchableUrl(candidate)) {
        imageUrl = candidate;
        break;
      }
    } catch {
      /* Ignore unusable publisher metadata. */
    }
  }

  return {
    title: firstText(MAX_TITLE_CHARS, meta.get('og:title'), ld?.title, meta.get('twitter:title'), title),
    siteName: firstText(MAX_SITE_CHARS, meta.get('og:site_name'), ld?.siteName, meta.get('application-name')),
    publishedAt,
    ...(imageUrl ? { imageUrl } : {}),
  };
}
