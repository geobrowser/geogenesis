import '@testing-library/jest-dom/vitest';
import { cleanup, render } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import { APP_FRAME_COLUMN_CLASS, AppFrameMat, isFramedPath } from './app-frame';

afterEach(cleanup);

describe('isFramedPath', () => {
  it('frames Explore only', () => {
    expect(isFramedPath('/explore')).toBe(true);
    for (const path of ['/explore/x', '/bounties', '/space/abc', '/', null, undefined]) {
      expect(isFramedPath(path)).toBe(false);
    }
  });
});

describe('APP_FRAME_COLUMN_CLASS', () => {
  it('insets the column by the prototype’s gutters and publishes the top one', () => {
    expect(APP_FRAME_COLUMN_CLASS.split(' ')).toEqual(
      expect.arrayContaining(['mt-4', 'mr-4', '[--app-frame-top:16px]', 'mobile:mt-1', 'mobile:[--app-frame-top:4px]'])
    );
  });
});

describe('AppFrameMat', () => {
  it('starts at the nav’s edge, never takes pointer events, and draws the rounded border', () => {
    const { container, rerender } = render(<AppFrameMat navWidth={220} />);
    const mat = container.querySelector<HTMLElement>('[data-app-frame]')!;
    expect(mat).toHaveAttribute('aria-hidden');
    expect(mat).toHaveClass('pointer-events-none', 'fixed', 'z-[62]');
    expect(mat.style.left).toBe('220px');
    const edge = mat.firstElementChild!;
    expect(edge).toHaveClass('rounded-t-[20px]', 'border-[#ececec]', 'top-4', 'right-4');

    rerender(<AppFrameMat navWidth={64} />);
    expect(mat.style.left).toBe('64px');
  });
});
