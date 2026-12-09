import { describe, expect, it } from 'vitest';

import { fitPills } from './pack-lines';

const unpicked = (...widths: number[]) => widths.map(width => ({ width, picked: false }));

describe('fitPills', () => {
  it('keeps every pill when they all fit', () => {
    expect(fitPills({ leading: 50, items: unpicked(50, 50, 50), trailing: 30, available: 400, lines: 2, gap: 8 })).toBe(
      3
    );
  });

  it('stops at the line cap, leaving room for the trailing control', () => {
    // 100px pills with 8px gaps: three to a 320px line. All + 5 pills fill two lines exactly, so
    // with "More" to fit as well, one pill has to go.
    expect(
      fitPills({
        leading: 100,
        items: unpicked(100, 100, 100, 100, 100, 100),
        trailing: 36,
        available: 320,
        lines: 2,
        gap: 8,
      })
    ).toBe(4);
  });

  it('keeps picked pills wherever they sit, and gives way with the unpicked ones', () => {
    const items = [...unpicked(100, 100, 100, 100, 100), { width: 100, picked: true }];
    // All, the pick at the end and "More" leave room for three of the five unpicked pills.
    expect(fitPills({ leading: 100, items, trailing: 36, available: 320, lines: 2, gap: 8 })).toBe(3);
  });
});

describe('fitPills with options past the measured ones', () => {
  it('reserves room for "More" even when every measured pill fits', () => {
    // All + five pills fill two 320px lines exactly. With unmeasured options still to come, the
    // "More" is drawn regardless, so a pill has to give way for it instead of "More" wrapping to a
    // third line.
    const items = unpicked(100, 100, 100, 100, 100);
    expect(fitPills({ leading: 100, items, trailing: 36, available: 320, lines: 2, gap: 8 })).toBe(5);
    expect(fitPills({ leading: 100, items, trailing: 36, available: 320, lines: 2, gap: 8, moreBeyond: true })).toBe(4);
  });
});

describe('fitPills with no leading item', () => {
  it('fits a plain chip row, with the trailing control reserved only when something is left over', () => {
    // 100px chips with 6px gaps: three to a 320px line, so six fill two lines and need no control.
    expect(
      fitPills({ items: unpicked(100, 100, 100, 100, 100, 100), trailing: 80, available: 320, lines: 2, gap: 6 })
    ).toBe(6);
    // A seventh is left over, so "Show more" needs room on the second line and two chips give way.
    expect(
      fitPills({ items: unpicked(100, 100, 100, 100, 100, 100, 100), trailing: 80, available: 320, lines: 2, gap: 6 })
    ).toBe(5);
  });

  it('gives an item wider than the line a line of its own', () => {
    // The 500px chip is drawn truncated on a line of its own, so it uses up the second line.
    expect(fitPills({ items: unpicked(100, 500, 100), trailing: 80, available: 320, lines: 2, gap: 6 })).toBe(1);
  });
});
