import { cleanup, render } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { compile } from '~/core/pages/markdoc/compile';
import { readExplainerShare } from '~/core/pages/share-meta';

import { RenderPage } from './render-page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('~/core/pages/geo', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/pages/geo')>()),
  runQuery: async () => [],
  getEntities: async () => [],
}));

afterEach(cleanup);

const page = (theme?: string) =>
  `---\ntitle: Water\n${theme === undefined ? '' : `theme: ${theme}\n`}---\n\n{% band %}\n{% section "Start" %}\nHello there.\n{% /section %}\n{% /band %}\n`;

describe('page themes', () => {
  it('takes a known theme from front matter', () => {
    const c = compile(page('editorial'));
    expect(c.errors).toEqual([]);
    expect(c.doc.theme).toBe('editorial');
  });

  it('treats default and a missing theme as no theme', () => {
    expect(compile(page('default')).doc.theme).toBeUndefined();
    expect(compile(page('default')).errors).toEqual([]);
    expect(compile(page()).doc.theme).toBeUndefined();
  });

  it('rejects an unknown theme with a suggestion', () => {
    const c = compile(page('editoral'));
    expect(c.doc.theme).toBeUndefined();
    expect(c.errors.map(e => e.message)).toEqual([
      'unknown theme "editoral" — did you mean "editorial"? (themes: default, editorial, newsroom, mono, vivid)',
    ]);
    expect(compile(page('sparkly')).errors[0].message).toBe(
      'unknown theme "sparkly" (themes: default, editorial, newsroom, mono, vivid)'
    );
    expect(compile(page('[1, 2]')).errors).toHaveLength(1);
  });

  it('sets data-page-theme on the page root, and nothing for the default look', () => {
    const themed = render(<RenderPage doc={compile(page('newsroom')).doc} />);
    expect(themed.container.querySelector('.geo-page')?.getAttribute('data-page-theme')).toBe('newsroom');
    cleanup();
    const plain = render(<RenderPage doc={compile(page()).doc} />);
    expect(plain.container.querySelector('.geo-page')?.hasAttribute('data-page-theme')).toBe(false);
  });

  it('gives the share card the page theme, default when unknown', () => {
    expect(readExplainerShare(page('vivid')).theme).toBe('vivid');
    expect(readExplainerShare(page('editoral')).theme).toBe('default');
    expect(readExplainerShare(page()).theme).toBe('default');
  });
});
