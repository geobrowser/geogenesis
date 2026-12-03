import { describe, expect, it } from 'vitest';

import { cardIssues, clip, firstProse, frontmatterText, readExplainerShare } from './share-meta';

const page = (fm: string, body = '') => `---\n${fm}\n---\n\n${body}`;

describe('readExplainerShare', () => {
  it('reads title, description and every card field', () => {
    const share = readExplainerShare(
      page(
        [
          'title: Datacenters and water',
          'description: How much water AI datacenters use.',
          'card:',
          '  eyebrow: Climate',
          '  stat: { value: "4.2 GW", label: new capacity }',
          '  image: ipfs://bafyabc',
        ].join('\n')
      )
    );
    expect(share).toEqual({
      title: 'Datacenters and water',
      description: 'How much water AI datacenters use.',
      card: { eyebrow: 'Climate', stat: { value: '4.2 GW', label: 'new capacity' }, image: 'ipfs://bafyabc' },
    });
  });

  it('falls back to the subtitle, then the first paragraph without link syntax', () => {
    expect(readExplainerShare(page('title: T\nsubtitle: The short version')).description).toBe('The short version');
    const body = [
      '{% band "dark" %}',
      '# Heading',
      '**Bold lead.** [OpenAI](@openai) builds models and sells them through [ChatGPT](graph://abc).',
    ].join('\n\n');
    expect(readExplainerShare(page('title: T', body)).description).toBe(
      'Bold lead. OpenAI builds models and sells them through ChatGPT.'
    );
  });

  it('clips a long description at a word, about 160 characters', () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const d = readExplainerShare(page(`title: T\ndescription: ${long}`)).description!;
    expect(d.length).toBeLessThanOrEqual(160);
    expect(d.endsWith('…')).toBe(true);
    expect(d.slice(0, -1).endsWith(' ')).toBe(false);
  });

  it('drops invalid card fields and survives broken YAML or no front matter', () => {
    expect(readExplainerShare(page('card: { eyebrow: 3, stat: { label: x }, image: "http://x" }')).card).toEqual({});
    expect(readExplainerShare(page('title: [unclosed'))).toEqual({ title: null, description: null, card: {} });
    expect(readExplainerShare('No front matter here, just a first paragraph of prose.').title).toBeNull();
    expect(frontmatterText('no front matter')).toBeNull();
  });

  it('returns null title and description for an empty page', () => {
    expect(readExplainerShare(page('title: ""'))).toEqual({ title: null, description: null, card: {} });
  });
});

describe('cardIssues', () => {
  it('accepts a valid or absent card', () => {
    expect(cardIssues(undefined)).toEqual([]);
    expect(cardIssues({ eyebrow: 'x', stat: { value: 12, label: 'y' }, image: 'ipfs://bafy' })).toEqual([]);
    expect(cardIssues({ image: 'https://a.b/c.png' })).toEqual(['only ipfs:// images are drawn on the share card']);
  });

  it('names each problem', () => {
    expect(cardIssues('x')[0]).toMatch(/card must be a map/);
    expect(cardIssues({ colour: 'red', stat: { label: 'y' }, image: 'data:x' })).toEqual([
      'unknown card key "colour" (allowed: eyebrow, stat, image)',
      'card.stat needs a value, e.g. value: "4.2 GW"',
      'card.image must be an ipfs:// image URL',
    ]);
  });
});

describe('helpers', () => {
  it('firstProse skips short lines, headings, lists and tables', () => {
    expect(
      firstProse(
        page(
          'title: T',
          '# H\n\n- a list item that is long enough\n\n| a | b |\n\nShort.\n\nA real opening paragraph here.'
        )
      )
    ).toBe('A real opening paragraph here.');
  });

  it('clip leaves short text alone', () => {
    expect(clip('short')).toBe('short');
  });
});

describe('untrusted published source', () => {
  const fast = (source: string) => {
    const t = performance.now();
    readExplainerShare(source);
    return performance.now() - t;
  };
  const big = (unit: string) => unit.repeat(Math.ceil(100_000 / unit.length));

  it.each(['[', '{%', '![', '[x](', '\n \n', ' '])('reads 100 KB of %j in well under 100 ms', unit => {
    readExplainerShare('warm up');
    expect(fast(big(unit))).toBeLessThan(100);
    expect(fast(page('title: T', big(unit)))).toBeLessThan(100);
    expect(fast(page(`title: T\ndescription: "${big(unit).slice(0, 15_000)}"`))).toBeLessThan(100);
  });

  it('ignores front matter over 16 KB and still reads a normal page after a huge one', () => {
    expect(readExplainerShare(page(`title: T\ndescription: ${'x'.repeat(20_000)}`)).title).toBeNull();
    const huge = page('title: Big', `${'Opening paragraph of the page. '.repeat(5)}\n\n${'y'.repeat(200_000)}`);
    expect(readExplainerShare(huge)).toMatchObject({ title: 'Big', description: expect.stringMatching(/^Opening/) });
  });
});
