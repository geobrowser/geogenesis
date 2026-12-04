import { describe, expect, it, vi } from 'vitest';

import { EXPLAINER_TYPE_ID } from '~/core/pages/ontology';
import type { SearchResult } from '~/core/types';

vi.mock('../sync/use-sync-engine', () => ({}));
vi.mock('../sync/orm', () => ({ E: {} }));

const { searchRows } = await import('./use-search');

const row = (id: string, name: string) => ({ id, name, types: [], spaces: [] }) as unknown as SearchResult;
const dashed = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;

describe('searchRows', () => {
  const rows = [
    row('a'.repeat(32), 'Article'),
    row(EXPLAINER_TYPE_ID, 'Explainer (TBD Placeholder)'),
    row('a'.repeat(32), 'dup'),
  ];

  it('leaves the Explainer type out of every picker and search without the flag', () => {
    expect(searchRows(rows, { offerExplainerType: false }).map(r => r.name)).toEqual(['Article']);
    expect(searchRows([row(dashed(EXPLAINER_TYPE_ID).toUpperCase(), 'x')], { offerExplainerType: false })).toEqual([]);
  });

  it('offers it with the flag, still deduped', () => {
    expect(searchRows(rows, { offerExplainerType: true }).map(r => r.name)).toEqual([
      'Article',
      'Explainer (TBD Placeholder)',
    ]);
  });
});
