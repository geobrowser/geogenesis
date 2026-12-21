import tailwind from '@tailwindcss/postcss';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import postcss, { type AcceptedPlugin } from 'postcss';
import { describe, expect, it } from 'vitest';

const WEB = join(__dirname, '..');
const STYLES = readFileSync(join(WEB, 'styles', 'styles.css'), 'utf8');
const TAILWIND = tailwind({ base: WEB }) as unknown as AcceptedPlugin;

const BREAKPOINTS = [...STYLES.matchAll(/^@custom-variant ([\w-]+) \(@media \(max-width: (\d+)px\)\);$/gm)].map(
  ([line, name, px]) => ({ line, name, px: Number(px) })
);

async function compile(classes: string): Promise<string> {
  const input = [
    "@import 'tailwindcss/utilities' source(none);",
    ...BREAKPOINTS.map(b => b.line),
    `@source inline('${classes}');`,
  ].join('\n');
  const { css } = await postcss([TAILWIND]).process(input, { from: join(WEB, 'styles', 'x.css') });
  return css.replace(/\s+/g, ' ');
}

describe('breakpoint variant order', () => {
  it('finds the desktop-first breakpoints', () => {
    expect(BREAKPOINTS.map(b => b.name)).toEqual(expect.arrayContaining(['mobile', 'md', 'lg', 'xl', '2xl', '3xl']));
  });

  it('emits narrower breakpoints after wider ones, so the narrowest wins', async () => {
    const flat = await compile(BREAKPOINTS.map(b => `${b.name}:hidden`).join(' '));
    const rules = BREAKPOINTS.map(b => ({
      px: b.px,
      at: flat.indexOf(`@media (max-width: ${b.px}px) { display: none; }`),
    }));
    expect(rules.filter(r => r.at === -1)).toEqual([]);

    const emitted = [...rules].sort((a, b) => a.at - b.at).map(r => r.px);
    expect(emitted).toEqual([...emitted].sort((a, b) => b - a));
  });
});
