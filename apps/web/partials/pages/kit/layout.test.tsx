import { cleanup, render } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import { Page } from './layout';

afterEach(cleanup);

describe('Page header', () => {
  it('draws a visible title and subtitle', () => {
    const { container } = render(<Page title="Water" subtitle="Short" />);
    expect(container.querySelector('.g-page-header h1')?.textContent).toBe('Water');
    expect(container.querySelector('.g-page-header p')?.textContent).toBe('Short');
  });

  it('draws no empty h1 for a subtitle alone, and no header with neither', () => {
    expect(render(<Page subtitle="Short" />).container.querySelector('h1')).toBeNull();
    cleanup();
    expect(render(<Page />).container.querySelector('.g-page-header')).toBeNull();
  });
});
