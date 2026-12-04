import type { FieldValue } from './geo';
import { toLabel } from './geo';

/**
 * Number formats: number | compact (17.4B) | currency | percent | multiplier (12x) | fraction | date |
 * year | text. No format: compact from 1M up, separators below. A "~" prefix marks approximate.
 */
export type Format = string;
export const FORMATS = [
  'number',
  'compact',
  'currency',
  'percent',
  'multiplier',
  'fraction',
  'date',
  'year',
  'text',
  'integer',
] as const;

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const intf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

function compact(n: number): { num: string; suffix: string } {
  const a = Math.abs(n);
  const units: [number, string][] = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ];
  for (const [d, s] of units) if (a >= d) return { num: trim(n / d), suffix: s };
  return { num: trim(n), suffix: '' };
}
function trim(n: number): string {
  const a = Math.abs(n);
  const digits = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 1 : 2;
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(n);
}

const FRACTIONS: [number, string][] = [
  [1 / 2, '½'],
  [1 / 3, '⅓'],
  [2 / 3, '⅔'],
  [1 / 4, '¼'],
  [3 / 4, '¾'],
  [1 / 5, '⅕'],
  [2 / 5, '⅖'],
  [3 / 5, '⅗'],
  [4 / 5, '⅘'],
  [1 / 6, '⅙'],
  [5 / 6, '⅚'],
  [1 / 8, '⅛'],
  [3 / 8, '⅜'],
  [5 / 8, '⅝'],
  [7 / 8, '⅞'],
  [1 / 10, '⅒'],
];
function fraction(n: number): string {
  let best = FRACTIONS[0];
  for (const f of FRACTIONS) if (Math.abs(f[0] - n) < Math.abs(best[0] - n)) best = f;
  return Math.abs(best[0] - n) < 0.04 ? best[1] : `${nf.format(n * 100)}%`;
}

function parts(n: number, format: string): { pre: string; num: string; suf: string } {
  switch (format) {
    case 'compact': {
      const c = compact(n);
      return { pre: '', num: c.num, suf: c.suffix };
    }
    case 'currency': {
      const c = Math.abs(n) >= 1e4 ? compact(n) : { num: Math.abs(n) < 10 ? nf.format(n) : intf.format(n), suffix: '' };
      return { pre: '$', num: c.num, suf: c.suffix };
    }
    case 'percent':
      return { pre: '', num: trim(Math.abs(n) <= 1 ? n * 100 : n), suf: '%' };
    case 'multiplier':
      return { pre: '', num: Math.abs(n) >= 10 ? intf.format(n) : trim(n), suf: 'x' };
    case 'fraction':
      return { pre: '', num: fraction(n), suf: '' };
    case 'year':
      return { pre: '', num: String(Math.round(n)), suf: '' };
    case 'integer':
      return { pre: '', num: intf.format(n), suf: '' };
    case 'number':
      return { pre: '', num: nf.format(n), suf: '' }; // explicit: full digits (opt-out of compact)
    default:
      return { pre: '', num: Math.abs(n) >= 1e6 ? compact(n).num + compact(n).suffix : nf.format(n), suf: '' }; // auto: 1M and up compact
  }
}

function splitFormat(format?: Format): { approx: boolean; base: string } {
  const f = format ?? 'auto';
  return f.startsWith('~') ? { approx: true, base: f.slice(1) || 'auto' } : { approx: false, base: f };
}

export function formatNumber(n: number | null | undefined, format?: Format): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const { approx, base } = splitFormat(format);
  const p = parts(n, base);
  return `${approx ? '~' : ''}${p.pre}${p.num}${p.suf}`;
}

/** Range: "1–5M", "$10–58B", "2–4x". Shared suffix is printed once. */
export function formatRange(lo: number | null, hi: number | null, format?: Format): string {
  if (lo == null) return formatNumber(hi, format);
  if (hi == null) return formatNumber(lo, format);
  const { approx, base } = splitFormat(format);
  const a = parts(lo, base),
    b = parts(hi, base);
  const head = `${approx ? '~' : ''}${a.pre}`;
  if (a.suf === b.suf) return `${head}${a.num}–${b.num}${b.suf}`;
  return `${head}${a.num}${a.suf}–${b.pre}${b.num}${b.suf}`;
}

export function formatDate(s: string, format?: Format): string {
  if (format === 'year') return s.slice(0, 4);
  if (/^\d{4}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  if (/^\d{4}-\d{2}$/.test(s))
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', timeZone: 'UTC' });
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T|$)/;

export function formatValue(v: FieldValue, format?: Format): string {
  if (v == null || v === '') return '—';
  if (typeof v === 'number') return format === 'text' ? String(v) : formatNumber(v, format);
  // Geo returns integers as strings ("168775983127"): format them as numbers; a bare 4-digit string stays a year
  if (
    typeof v === 'string' &&
    format !== 'text' &&
    /^-?(0|[1-9]\d{0,19})(\.\d+)?$/.test(v.trim()) &&
    !(format == null && /^\d{4}$/.test(v.trim()))
  )
    return formatNumber(Number(v), format);
  if (typeof v === 'string' && (format === 'date' || format === 'year' || (format == null && ISO_DATE.test(v))))
    return formatDate(v, format);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  // Geo text values can carry stray whitespace ("52B "), which would sit inside a link
  return toLabel(v).trim();
}

/** Named colors usable anywhere a color prop is accepted (or pass a hex). */
/**
 * Locked palette (GOLD: navy, teal, orange, plus light teal and green). Authors pick a semantic role
 * or one of these names; any other value (hex, css name) snaps to the nearest palette color, so a page
 * can never drift off-palette.
 */
export const PALETTE_HEX = {
  navy: '#0a4a6e',
  teal: '#2bb3c0',
  orange: '#ff5a36',
  cyan: '#7fd3dc',
  green: '#8fbf6a',
  slate: '#64748b',
} as const;
export const COLORS: Record<string, string> = {
  navy: 'var(--num)', // deep blue in light mode, aqua in dark mode, white on dark bands
  teal: 'var(--aqua)',
  orange: 'var(--red)',
  cyan: 'var(--c-secondary)',
  green: 'var(--c-positive)',
  slate: 'var(--c-muted)',
  // semantic roles: each a CSS variable, so page themes restyle them
  primary: 'var(--num)',
  accent: 'var(--aqua)',
  highlight: 'var(--red)',
  secondary: 'var(--c-secondary)',
  positive: 'var(--c-positive)',
  muted: 'var(--c-muted)',
  supports: 'var(--supports)',
  opposes: 'var(--opposes)',
  neutral: 'var(--c-muted)',
};
export const COLOR_ROLES = [
  'primary',
  'accent',
  'highlight',
  'secondary',
  'positive',
  'muted',
  'supports',
  'opposes',
  'neutral',
  'navy',
  'teal',
  'orange',
  'cyan',
  'green',
  'slate',
] as const;
/** Series order for multi-series charts: navy, teal, orange, light teal, green, slate. */
export const PALETTE = [
  'var(--num)',
  'var(--aqua)',
  'var(--red)',
  'var(--c-secondary)',
  'var(--c-positive)',
  'var(--c-muted)',
];
/** Solid fills for SVG discs and nodes: theme variables that, unlike --num, keep their color on dark bands. */
export const PALETTE_SOLID = [
  'var(--solid-primary)',
  'var(--solid-accent)',
  'var(--solid-highlight)',
  'var(--c-secondary)',
  'var(--c-positive)',
  'var(--c-muted)',
];

const LEGACY: Record<string, string> = {
  ink: 'navy',
  blue: 'navy',
  purple: 'navy',
  pink: 'orange',
  red: 'orange',
  gold: 'orange',
  yellow: 'orange',
  aqua: 'teal',
};
function hexRgb(h: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(h.trim());
  if (!m) return null;
  const x =
    m[1].length === 3
      ? m[1]
          .split('')
          .map(c => c + c)
          .join('')
      : m[1];
  return [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16)) as [number, number, number];
}
/** Nearest palette name for any color value, or null if it is not a color we can read. */
export function snapColor(c: string): string | null {
  const k = c.trim().toLowerCase();
  if (k in COLORS) return k;
  if (k in LEGACY) return LEGACY[k];
  const rgb = hexRgb(k);
  if (!rgb) return null;
  const hsl = (c: [number, number, number]) => {
    const [r, g, b] = c.map(v => v / 255),
      mx = Math.max(r, g, b),
      mn = Math.min(r, g, b),
      l = (mx + mn) / 2,
      dd = mx - mn;
    const sat = dd === 0 ? 0 : dd / (1 - Math.abs(2 * l - 1));
    const h =
      dd === 0
        ? 0
        : mx === r
          ? (((g - b) / dd + 6) % 6) * 60
          : mx === g
            ? ((b - r) / dd + 2) * 60
            : ((r - g) / dd + 4) * 60;
    return [h, sat, l];
  };
  const [h, sa, l] = hsl(rgb);
  if (sa < 0.15) return 'slate';
  let best = 'navy',
    d = Infinity;
  for (const [name, hex] of Object.entries(PALETTE_HEX)) {
    if (name === 'slate') continue;
    const [h2, s2, l2] = hsl(hexRgb(hex)!);
    const dh = Math.min(Math.abs(h - h2), 360 - Math.abs(h - h2)) / 180;
    const dd = dh * 2 + Math.abs(l - l2) + Math.abs(sa - s2) * 0.3;
    if (dd < d) {
      d = dd;
      best = name;
    }
  }
  return best;
}
export function color(c?: string, fallback = COLORS.navy): string {
  if (!c) return fallback;
  const k = snapColor(c);
  return k ? COLORS[k] : fallback;
}

/** "supports" / "opposes" if a label clearly names a side of a debate. One color per stance, everywhere. */
export function stanceOf(label?: string | null): 'supports' | 'opposes' | null {
  if (!label) return null;
  const t = String(label).toLowerCase().trim();
  const head = t.split(/[:·—]|\s[-–]\s/)[0].trim(); // "For: the motion" -> "for"; "Pro-crypto" stays whole
  const opp = /\boppos\w*|\bagainst\b|\bcontra\b/.test(t) || /^(con|cons|no)$/.test(head);
  const sup = /\bsupport\w*|\bin favou?r\b/.test(t) || /^(for|pro|pros|yes)$/.test(head);
  return opp && !sup ? 'opposes' : sup && !opp ? 'supports' : null;
}
/** Color for a label that names a stance, else the given color. */
export function stanceColor(label: string | null | undefined, c?: string, fallback?: string): string {
  const s = stanceOf(label);
  return s ? COLORS[s] : color(c, fallback);
}

/** Shorter, wrap-friendly display of a URL: no scheme, no www., no trailing slash; long paths elided. */
export function shortUrl(u: string, max = 34): string {
  let s = u
    .replace(/^https?:\/\/(www\.)?/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/$/, '');
  if (s.length <= max) return s;
  const [host, ...path] = s.split('/');
  const last = path[path.length - 1] ?? '';
  s = path.length > 1 ? `${host}/…/${last}` : `${host}/${last}`;
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}
export const isUrl = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\/\S+$/i.test(v.trim());

/** Sortable time key (ms) for labels like "Q3 2024", "FY2025", "Mar 2025" or ISO dates; null when not a time. */
export function timeKey(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v > 1000 && v < 3000 && Number.isInteger(v) ? Date.UTC(v, 0, 1) : null;
  const t = String(v).trim();
  let m = /^Q([1-4])\s*[-/ ]?\s*'?(\d{2}|\d{4})$/i.exec(t);
  if (m) return Date.UTC(m[2].length === 2 ? 2000 + +m[2] : +m[2], (+m[1] - 1) * 3, 1);
  m = /^(\d{4})\s*[-/ ]?\s*Q([1-4])$/i.exec(t);
  if (m) return Date.UTC(+m[1], (+m[2] - 1) * 3, 1);
  m = /^(?:FY|CY)\s*'?(\d{2}|\d{4})$/i.exec(t);
  if (m) return Date.UTC(m[1].length === 2 ? 2000 + +m[1] : +m[1], 0, 1);
  m = /^H([12])\s*(\d{4})$/i.exec(t);
  if (m) return Date.UTC(+m[2], (+m[1] - 1) * 6, 1);
  if (/^\d{4}$/.test(t)) return Date.UTC(+t, 0, 1);
  if (!/\d{4}/.test(t)) return null;
  const d = Date.parse(t);
  return Number.isNaN(d) ? null : d;
}
/** All values are times (and at least two of them). */
export function allTimes(vs: unknown[]): number[] | null {
  const ks = vs.map(timeKey);
  return ks.length > 1 && ks.every(k => k != null) ? (ks as number[]) : null;
}

/** Image focal point: top | face | center | bottom | left | right | "x% y%". Feeds CSS object-position. */
export function focusPos(f?: string): string | undefined {
  if (!f) return undefined;
  const k = f.trim().toLowerCase();
  const named: Record<string, string> = {
    top: '50% 12%',
    face: '50% 25%',
    center: '50% 50%',
    middle: '50% 50%',
    bottom: '50% 88%',
    left: '15% 50%',
    right: '85% 50%',
  };
  if (named[k]) return named[k];
  return /^\d{1,3}%\s+\d{1,3}%$/.test(k) ? k : undefined;
}
