import { describe, expect, it } from 'vitest';

import { frontMatterTitle, withFrontMatterTitle } from './front-matter';

describe('frontMatterTitle', () => {
  it('reads and trims the title', () => {
    expect(frontMatterTitle('---\ntitle: "  Water use "\ntheme: mono\n---\n\nBody')).toBe('Water use');
  });

  it('is null without front matter, a title, or valid YAML', () => {
    expect(frontMatterTitle('# Just a page')).toBeNull();
    expect(frontMatterTitle('---\ntheme: mono\n---\n')).toBeNull();
    expect(frontMatterTitle('---\ntitle: [\n---\n')).toBeNull();
  });
});

describe('withFrontMatterTitle', () => {
  it('replaces a one-line title and keeps everything else', () => {
    const source = '---\ntitle: Old\nlinks:\n  a: graph://x\n---\n\nBody\n';
    expect(withFrontMatterTitle(source, 'New "name"')).toBe(
      '---\ntitle: "New \\"name\\""\nlinks:\n  a: graph://x\n---\n\nBody\n'
    );
    expect(frontMatterTitle(withFrontMatterTitle(source, 'New "name"')!)).toBe('New "name"');
  });

  it('adds a title line, or front matter, when missing', () => {
    expect(withFrontMatterTitle('---\ntheme: mono\n---\nBody', 'T')).toBe('---\ntitle: "T"\ntheme: mono\n---\nBody');
    expect(withFrontMatterTitle('---\n---\nBody', 'T')).toBe('---\ntitle: "T"\n---\nBody');
    expect(withFrontMatterTitle('Body', 'T')).toBe('---\ntitle: "T"\n---\n\nBody');
  });

  it('leaves a multi-line title to the author', () => {
    expect(withFrontMatterTitle('---\ntitle: >\n  Long\n  title\n---\n', 'T')).toBeNull();
    expect(withFrontMatterTitle('---\ntitle:\n  Long\n---\n', 'T')).toBeNull();
    expect(withFrontMatterTitle('---\nunclosed\n', 'T')).toBeNull();
  });
});
