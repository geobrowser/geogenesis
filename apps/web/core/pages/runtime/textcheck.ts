/**
 * Post-compile check, shared by every format: link syntax must only appear where the kit renders it.
 * - plain-text props (Card.title, Stat.label, column labels, ...): any [label](href), graph:// or geo:
 *   would print literally;
 * - markdown props and Table cells: link targets must be geo:, http(s):, mailto: or #. An @alias or
 *   graph:// target means the format compiler did not expand it;
 * - Chart data cells: only a cell that is exactly a fact link is turned into a value; any other link
 *   syntax prints literally on an axis or tooltip.
 */
import { z } from 'zod';

import { components, markdownSchema } from './schema';

const MD_LINK = /\[([^\]]*)\]\(([^)\s]*)\)/g;
const RAW_LINK = /(graph:\/\/|\bgeo:)[\w/@:-]+/;
const OK_HREF = /^(geo:|https?:\/\/|mailto:|#)/;
/** Props a component renders as markdown even though the schema types them as plain strings. */
const EXTRA_MARKDOWN: Record<string, string[]> = { Heading: ['text'], Hero: ['title'] };
/** Props that hold ids, fields, enums or urls, not display text. */
export const NOT_TEXT = new Set([
  'entity',
  'space',
  'claim',
  'of',
  'property',
  'src',
  'image',
  'x',
  'y',
  'series',
  'field',
  'expr',
  'format',
  'kind',
  'variant',
  'tone',
  'color',
  'accent',
  'focus',
  'fit',
  'cover',
  'sort',
  'name',
  'url',
  'relation',
  'relations',
  'include',
  'from',
  'bucket',
  'aggregate',
  'fields',
  'value',
  'low',
  'high',
  'max',
]);

let mdKeys: Map<string, Set<string>> | null = null;
export function markdownKeys(type: string): Set<string> {
  if (!mdKeys) {
    mdKeys = new Map();
    for (const [name, spec] of Object.entries(components)) {
      const set = new Set(EXTRA_MARKDOWN[name] ?? []);
      const shape = (spec.props as unknown as { shape?: Record<string, z.ZodType> }).shape ?? {};
      for (const [k, v] of Object.entries(shape)) {
        let t: z.ZodType = v;
        while (t instanceof z.ZodOptional || t instanceof z.ZodNullable) t = (t as z.ZodOptional<z.ZodType>).unwrap();
        if (t === markdownSchema) set.add(k);
      }
      mdKeys.set(name, set);
    }
  }
  return mdKeys.get(type) ?? new Set();
}

export type TextIssue = { path: string; message: string };

const show = (s: string) => (s.length > 60 ? s.slice(0, 59) + '…' : s);

function badHrefs(s: string): string[] {
  return [...s.matchAll(MD_LINK)].map(m => m[2]).filter(h => !OK_HREF.test(h));
}
function hrefHint(h: string) {
  return h.startsWith('@') || h.startsWith('graph://')
    ? `"${h}" is an unexpanded link alias; the format compiler should have turned it into geo:…`
    : `"${h}" is not a link the kit renders (use geo:ID, geo:space/ID, geo:claim/ID, geo:fact/E/P@S or https://)`;
}

export function checkRenderedText(type: string, props: Record<string, unknown>, at: string): TextIssue[] {
  const out: TextIssue[] = [];
  const md = markdownKeys(type);
  const plain = (s: string, where: string) => {
    const m = s.match(MD_LINK) ?? (RAW_LINK.test(s) ? [s.match(RAW_LINK)![0]] : null);
    if (m)
      out.push({
        path: where,
        message: `this prop is plain text, so "${show(m[0])}" prints literally. Move the link into a markdown prop (text, lede, intro, caption, description) or use the entity/claim prop, and keep the text plain here.`,
      });
  };
  const visit = (v: unknown, where: string, key: string) => {
    if (typeof v === 'string') {
      if (md.has(key)) for (const h of badHrefs(v)) out.push({ path: where, message: hrefHint(h) });
      else if (!NOT_TEXT.has(key)) plain(v, where);
    } else if (Array.isArray(v)) v.forEach((x, i) => visit(x, `${where}[${i}]`, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) visit(x, `${where}.${k}`, k);
  };
  for (const [k, v] of Object.entries(props)) {
    if (k === 'data' && Array.isArray(v)) {
      v.forEach((row, i) => {
        for (const [col, cell] of Object.entries((row ?? {}) as Record<string, unknown>)) {
          if (typeof cell !== 'string') continue;
          const where = `${at}.props.data[${i}].${col}`;
          if (type === 'Chart') {
            if (/^\[[^\]]*\]\(geo:fact\/[^)\s]+\)$/.test(cell.trim())) continue;
            if (MD_LINK.test(cell) || RAW_LINK.test(cell))
              out.push({
                path: where,
                message: `chart cells are plain text: "${show(cell)}" prints literally on the axis/tooltip. Only a cell that is exactly a fact link ([](geo:fact/E/P@S)) becomes a value.`,
              });
            MD_LINK.lastIndex = 0;
          } else for (const h of badHrefs(cell)) out.push({ path: where, message: hrefHint(h) });
        }
      });
      continue;
    }
    visit(v, `${at}.props.${k}`, k);
  }
  return out;
}
