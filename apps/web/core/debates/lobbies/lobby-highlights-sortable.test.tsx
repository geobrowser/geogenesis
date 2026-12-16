import { render, screen } from '@testing-library/react';

import { describe, expect, it, vi } from 'vitest';

import { HighlightGrip } from './lobby-highlight-grip';
import { SortableHighlightRow, SortableHighlights, highlightMoveFor } from './lobby-highlights-sortable';

/** GEO-3995: a drop is sent as "after the row now above it", which survives others' changes. */
describe('highlightMoveFor', () => {
  const ids = ['a', 'b', 'c', 'd'];

  it('anchors a move down on the row it passed, and a move up on the row above where it landed', () => {
    expect(highlightMoveFor(ids, 'a', 'c')).toEqual({ claimId: 'a', after: 'c' });
    expect(highlightMoveFor(ids, 'd', 'b')).toEqual({ claimId: 'd', after: 'a' });
  });

  it('sends a drop at the top as after nothing', () => {
    expect(highlightMoveFor(ids, 'c', 'a')).toEqual({ claimId: 'c', after: null });
  });

  it('sends nothing for a drop in place or on a row it doesn’t know', () => {
    expect(highlightMoveFor(ids, 'b', 'b')).toBeNull();
    expect(highlightMoveFor(ids, 'b', 'gone')).toBeNull();
  });
});

describe('HighlightGrip', () => {
  it('draws a "Reorder" handle in a sortable row only', () => {
    render(
      <>
        <HighlightGrip />
        <SortableHighlights ids={['a']} onMove={vi.fn()}>
          <SortableHighlightRow id="a">
            <HighlightGrip />
          </SortableHighlightRow>
        </SortableHighlights>
      </>
    );
    const grips = screen.getAllByRole('button', { name: 'Reorder' });
    expect(grips).toHaveLength(1);
    expect(grips[0]!.getAttribute('data-geo-analytics-label')).toBe('Debate hub Lobby reorder highlight');
  });
});
