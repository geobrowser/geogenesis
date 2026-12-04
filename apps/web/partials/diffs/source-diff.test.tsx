import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import { MARKDOC_SOURCE_PROPERTY_ID } from '~/core/pages/ontology';

import { SourceDiffDisplay, isSourceProperty } from './source-diff';

afterEach(cleanup);

describe('SourceDiffDisplay', () => {
  const before = 'title: A\n\nsame\nold line\n';
  const after = 'title: A\n\nsame\nnew line\nextra\n';

  it('keeps line breaks and blank lines', () => {
    render(<SourceDiffDisplay before={null} after={'a\n\nb\n'} side="after" />);
    expect(screen.getByTestId('source-diff').textContent).toBe('a\n\nb');
  });

  it('marks added lines on the after side and removed lines on the before side', () => {
    const { container, unmount } = render(<SourceDiffDisplay before={before} after={after} side="after" />);
    expect([...container.querySelectorAll('.bg-added')].map(e => e.textContent)).toEqual(['new line\nextra']);
    expect(container.querySelector('.bg-deleted')).toBeNull();
    unmount();
    const b = render(<SourceDiffDisplay before={before} after={after} side="before" />);
    expect([...b.container.querySelectorAll('.bg-deleted')].map(e => e.textContent)).toEqual(['old line']);
  });

  it('applies to the page source property, dashed or not', () => {
    const id = MARKDOC_SOURCE_PROPERTY_ID;
    const dashed = `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
    expect(isSourceProperty(id)).toBe(true);
    expect(isSourceProperty(dashed)).toBe(true);
    expect(isSourceProperty('a126ca530c8e48d5b88882c734c38935')).toBe(false);
  });
});
