// @vitest-environment node
import * as React from 'react';

import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import {
  ExplainerCard,
  type ExplainerCardData,
  fitExplainerDescription,
  fitExplainerStat,
  fitExplainerTitle,
  generateExplainerCardResponse,
} from './explainer-card-image';
import { THEME_CARDS, THEME_NAMES } from './themes';

const text = (element: React.ReactElement) =>
  renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

async function testImage() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="630" height="630"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2bb3c0"/><stop offset="1" stop-color="#ff5a36"/></linearGradient></defs><rect width="630" height="630" fill="url(#g)"/><circle cx="420" cy="220" r="140" fill="#0a4a6e" opacity="0.6"/></svg>`;
  const jpeg = await sharp(Buffer.from(svg)).jpeg().toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

const base: ExplainerCardData = {
  title: 'OpenAI vs Google',
  eyebrow: null,
  description: null,
  stat: null,
  imageSrc: null,
};

const SHAPES: Record<string, () => Promise<ExplainerCardData>> = {
  'title-only': async () => base,
  'long-title': async () => ({
    ...base,
    title:
      'How the largest AI labs compare on models, people, compute, safety commitments and the claims made about them across Geo',
    eyebrow: 'AI',
  }),
  'full-with-stat': async () => ({
    title: 'Datacenters and water',
    eyebrow: 'Climate',
    description:
      'AI datacenters draw on local water for cooling. What the spaces in Geo record about use, siting and the claims on each side.',
    stat: { value: '4.2 GW', label: 'new capacity planned in arid regions' },
    imageSrc: null,
  }),
  'with-image': async () => ({
    title: 'OpenAI vs Google',
    eyebrow: 'AI labs',
    description: 'A focused startup against a whole tech giant, and both are racing toward self-improving AI.',
    stat: { value: '1M', label: 'Codex downloads in week one' },
    imageSrc: await testImage(),
  }),
};

const claude = async (theme: ExplainerCardData['theme']): Promise<ExplainerCardData> => ({
  title: 'Claude, release by release (2023–2026)',
  eyebrow: 'Timeline · 2023–2026',
  description:
    'From Claude Instant to Opus 5.5: every Claude release in Geo, its context window, and the debate over what Anthropic is worth.',
  stat: { value: '10x', label: 'bigger context window since 2023' },
  imageSrc: await testImage(),
  theme,
});
for (const theme of THEME_NAMES) SHAPES[`theme-${theme}`] = () => claude(theme);

describe('Explainer link preview', () => {
  it.each(Object.keys(SHAPES))('renders %s to a 1200×630 JPEG', async name => {
    const response = await generateExplainerCardResponse(await SHAPES[name]());
    expect(response.headers.get('Content-Type')).toBe('image/jpeg');
    const buffer = Buffer.from(await response.arrayBuffer());
    const meta = await sharp(buffer).metadata();
    expect([meta.width, meta.height]).toEqual([1200, 630]);
    if (process.env.EXPLAINER_CARD_DUMP)
      await sharp(buffer)
        .png()
        .toFile(join(process.env.EXPLAINER_CARD_DUMP, `${name}.png`));
  });

  it('draws each field it is given, and nothing for the ones it is not', () => {
    const full = text(
      <ExplainerCard
        data={{ ...base, eyebrow: 'Climate', description: 'Summary.', stat: { value: '4.2 GW', label: 'capacity' } }}
      />
    );
    for (const s of ['Geo', 'Climate', 'OpenAI vs Google', 'Summary.', '4.2 GW', 'capacity']) expect(full).toContain(s);
    expect(text(<ExplainerCard data={base} />).trim()).toBe('Geo OpenAI vs Google');
  });

  it('takes its band, eyebrow, rule and stat colors from the page theme', () => {
    for (const theme of THEME_NAMES) {
      const html = renderToStaticMarkup(
        <ExplainerCard data={{ ...base, eyebrow: 'E', stat: { value: '1' }, theme }} />
      ).toLowerCase();
      const c = THEME_CARDS[theme];
      for (const color of [c.band[0], c.eyebrow, c.rule, c.stat]) expect(html, theme).toContain(color);
    }
    expect(renderToStaticMarkup(<ExplainerCard data={base} />).toLowerCase()).toContain('#0a4a6e');
  });

  it('shrinks a long title and keeps it to its line limit', () => {
    const long = fitExplainerTitle('word '.repeat(60), 1056, false);
    expect(long.fontSize).toBe(44);
    expect(long.lines.length).toBeLessThanOrEqual(3);
    expect(fitExplainerTitle('Short', 1056, false).fontSize).toBe(76);
    expect(fitExplainerTitle('word '.repeat(60), 1056, true).lines.length).toBeLessThanOrEqual(2);
  });

  it('cuts a long summary at a word, with an ellipsis', () => {
    const words =
      'Datacenters drink less water than golf courses, but the towns hosting them feel it first and hardest. '.repeat(
        4
      );
    const out = fitExplainerDescription(words, 626, 2);
    expect(out.endsWith('…')).toBe(true);
    const lastWord = out.slice(0, -1).split(' ').pop()!;
    expect(words.split(/\s+/).map(w => w.replace(/[,.]$/, ''))).toContain(lastWord);
    expect(fitExplainerDescription('Short summary.', 626, 2)).toBe('Short summary.');
  });

  it('shrinks a long stat to keep it on one line', () => {
    expect(fitExplainerStat('82%', 528)).toBe(72);
    expect(fitExplainerStat('17.4B gal', 200)).toBeLessThan(72);
  });
});
