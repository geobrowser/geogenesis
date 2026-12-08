import { describe, expect, it } from 'vitest';

import { EXPLORE_FEED_COLUMN_CLASS, EXPLORE_FEED_COLUMN_PX } from './explore-layout';

describe('Explore feed column', () => {
  it('writes the same width into its classes as its number', () => {
    const widths = EXPLORE_FEED_COLUMN_CLASS.match(/min\((\d+)px/g) ?? [];
    expect(widths).toHaveLength(2);
    for (const width of widths) expect(width).toBe(`min(${EXPLORE_FEED_COLUMN_PX}px`);
  });
});
