import { readFileSync } from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

import { THEME_NAMES } from '~/core/pages/themes';

/**
 * Contrast of every theme in light and dark, from the variables in page-kit.css: text roles against the
 * surfaces they sit on (translucent surfaces composited over what is behind them).
 */
const css = postcss.parse(readFileSync(path.resolve(__dirname, 'page-kit.css'), 'utf8'));

type Vars = Record<string, string>;
const declsOf = (selector: string): Vars => {
  const out: Vars = {};
  css.walkRules(r => {
    if (r.selector === selector)
      r.walkDecls(/^--/, d => {
        out[d.prop] = d.value.replace(/\/\*.*?\*\//g, '').trim();
      });
  });
  return out;
};
const base = declsOf('.geo-page');
const forcedDark = new Set<string>();
css.walkRules(r => {
  const m = /^\.geo-page\[data-page-theme='(\w+)'\]$/.exec(r.selector);
  if (m) r.walkDecls('color-scheme', d => void (d.value === 'dark' && forcedDark.add(m[1])));
});

type Scheme = 'light' | 'dark';
function resolve(value: string, vars: Vars, scheme: Scheme, depth = 0): string {
  if (depth > 10) throw new Error(`var cycle: ${value}`);
  let v = value.replace(/var\((--[\w-]+)\)/g, (_m, name: string) => {
    if (!(name in vars)) throw new Error(`undefined ${name}`);
    return resolve(vars[name], vars, scheme, depth + 1);
  });
  v = v.replace(/light-dark\(\s*([^,()]+(?:\([^)]*\))?)\s*,\s*([^,()]+(?:\([^)]*\))?)\s*\)/g, (_m, a, b) =>
    (scheme === 'light' ? a : b).trim()
  );
  return v.trim();
}

type RGBA = [number, number, number, number];
function parse(c: string): RGBA {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map(x => x + x).join('') : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const rgba = /^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)$/.exec(c);
  if (rgba) return [+rgba[1], +rgba[2], +rgba[3], rgba[4] === undefined ? 1 : +rgba[4]];
  throw new Error(`not a color: ${c}`);
}
const over = (top: RGBA, under: RGBA): RGBA => {
  const a = top[3];
  return [0, 1, 2].map(i => top[i] * a + under[i] * (1 - a)).concat(1) as RGBA;
};
const lum = ([r, g, b]: RGBA) =>
  [r, g, b]
    .map(x => x / 255)
    .map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
    .reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (fg: RGBA, bg: RGBA) => {
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
};

function measure(theme: string, scheme: Scheme) {
  const vars = { ...base, ...(theme === 'default' ? {} : declsOf(`.geo-page[data-page-theme='${theme}']`)) };
  const col = (name: string) => resolve(`var(${name})`, vars, scheme);
  const bg = parse(col('--bg'));
  const card = over(parse(col('--card')), bg);
  // a gradient band is checked at each of its stops
  const bands = (col('--dk-bg').match(/#[0-9a-f]{6}|rgba?\([^)]*\)/gi) ?? []).map(c => over(parse(c), bg));
  const results: { pair: string; ratio: number; min: number }[] = [];
  const check = (pair: string, fg: string, surface: RGBA, min: number) =>
    results.push({ pair, ratio: ratio(over(parse(col(fg)), surface), surface), min });
  for (const t of ['--ink', '--mute', '--faint']) {
    check(`${t} on bg`, t, bg, 4.5);
    check(`${t} on card`, t, card, 4.5);
  }
  check('--link on bg', '--link', bg, 4.5);
  check('--link on link-bg (citation number)', '--link', over(parse(col('--link-bg')), bg), 4.5);
  check('--pill-ink on pill', '--pill-ink', over(parse(col('--pill-bg')), bg), 4.5);
  check('--pop-ink on popover', '--pop-ink', parse(col('--pop-bg')), 4.5);
  check('--pop-mute on popover', '--pop-mute', parse(col('--pop-bg')), 4.5);
  check('--seg-on on accent', '--seg-on', over(parse(col('--aqua')), bg), 4.5);
  check('--mute badge on bg', '--mute', bg, 4.5);
  // claim-vote: thumbs rest at --mute and hover to --ink on the card; non-text controls need 3:1, the tally 4.5
  check('--mute vote thumbs on card', '--mute', card, 3);
  check('--ink vote tally on card', '--ink', card, 4.5);
  // vote buttons: --mute outline (3:1); picked, an --ink fill (3:1 on the card) holding --vote-on text (4.5)
  check('--mute vote button outline on card', '--mute', card, 3);
  check('--ink picked vote fill on card', '--ink', card, 3);
  check('--vote-on label on picked vote fill', '--vote-on', parse(col('--ink')), 4.5);
  // split bar: each side's fill is a non-text graphic, 3:1 on the page and on a card; the 50% tick is --ink
  for (const side of ['--supports', '--opposes']) {
    check(`${side} split fill on bg`, side, bg, 3);
    check(`${side} split fill on card`, side, card, 3);
  }
  bands.forEach((band, i) => {
    const dkCard = over(parse(col('--dk-card')), band);
    for (const t of ['--dk-ink', '--dk-mute', '--dk-faint', '--dk-lede', '--dk-link']) {
      check(`${t} on dark band ${i}`, t, band, 4.5);
      if (t !== '--dk-lede') check(`${t} on dark-band card ${i}`, t, dkCard, 4.5);
    }
    check(`--dk-pill on dark-band pill ${i}`, '--dk-pill', over(parse(col('--pill-bg')), band), 4.5);
    check(`--dk-seg-on on dark-band selected segment ${i}`, '--dk-seg-on', over(parse(col('--dk-accent')), band), 4.5);
    check(`--dk-mute badge on dark band ${i}`, '--dk-mute', over(parse(col('--dk-card')), band), 4.5);
    check(`--dk-mute vote thumbs on dark-band card ${i}`, '--dk-mute', dkCard, 3);
    check(`--dk-ink vote tally on dark-band card ${i}`, '--dk-ink', dkCard, 4.5);
    for (const side of ['--dk-supports', '--dk-opposes']) check(`${side} split fill on dark band ${i}`, side, band, 3);
    check(`--dk-ink picked vote fill on dark-band card ${i}`, '--dk-ink', dkCard, 3);
    check(`--dk-vote-on label on dark-band picked vote fill ${i}`, '--dk-vote-on', parse(col('--dk-ink')), 4.5);
  });
  // big numbers (stats, 30px+): large text, 3:1
  for (const t of ['--num', '--aqua', '--red', '--c-positive']) check(`${t} big number on card`, t, card, 3);
  return results;
}

// Known open item: the default theme's gold-standard teal, orange and green big numbers on pale cards.
const KNOWN_LOW = new Set([
  'default light --aqua big number on card',
  'default light --red big number on card',
  'default light --c-positive big number on card',
]);

describe('theme contrast', () => {
  for (const theme of THEME_NAMES)
    for (const scheme of ['light', 'dark'] as const) {
      it(`${theme} ${scheme}: text meets its minimum on every surface`, () => {
        const s = forcedDark.has(theme) ? 'dark' : scheme;
        const failing = measure(theme, s)
          .filter(r => r.ratio < r.min && !KNOWN_LOW.has(`${theme} ${scheme} ${r.pair}`))
          .map(r => `${r.pair}: ${r.ratio.toFixed(2)} < ${r.min}`);
        expect(failing).toEqual([]);
      });
    }

  it('the known low default big numbers are still the only exceptions', () => {
    const low = measure('default', 'light')
      .filter(r => r.ratio < r.min)
      .map(r => `default light ${r.pair}`);
    expect(new Set(low)).toEqual(KNOWN_LOW);
  });
});
