import { describe, expect, it } from 'vitest';

import type { Row } from '~/core/pages/geo';

import { categoryAxisWidth, logDomain, pieSlices, prepare } from './Chart';

const row = (name: string, values: Record<string, string | number>, relations: Row['relations'] = {}): Row => ({
  id: name,
  name,
  spaceIds: [],
  types: [],
  values,
  valuesById: {},
  relations,
  relationsById: {},
  fieldNames: {},
});

// Value order differs from date order, and one row has no date.
const models = [
  row('a', { 'Release date': '2026-02-01', 'Context length': 1_000_000 }),
  row('b', { 'Release date': '2023-03-14', 'Context length': 100_000 }),
  row('c', { 'Release date': '2025-05-22', 'Context length': 1_000_000 }),
  row('d', { 'Release date': '2024-03-04', 'Context length': 200_000 }),
  row('e', { 'Context length': 200_000 }),
];

const xs = (data: Record<string, unknown>[], x = 'Release date') => data.map(d => d[x]);

describe('chart x order and missing x', () => {
  it('bucketed x runs oldest to newest and drops rows with no date', () => {
    const { data } = prepare({
      kind: 'bar',
      rows: models,
      x: 'Release date',
      y: 'Context length',
      aggregate: 'max',
      bucket: 'year',
    });
    expect(xs(data)).toEqual(['2023', '2024', '2025', '2026']);
    expect(data.map(d => d['Context length'])).toEqual([100_000, 200_000, 1_000_000, 1_000_000]);
  });

  it('counts per bucket skip undated rows', () => {
    const { data } = prepare({ kind: 'bar', rows: models, x: 'Release date', bucket: 'year', aggregate: 'count' });
    expect(xs(data)).toEqual(['2023', '2024', '2025', '2026']);
    expect(data.every(d => d.count === 1)).toBe(true);
  });

  it('unbucketed date x is a time axis: undated rows dropped, sorted by date', () => {
    const { data } = prepare({ kind: 'bar', rows: models, x: 'Release date', y: 'Context length' });
    expect(xs(data)).toEqual(['2023-03-14', '2024-03-04', '2025-05-22', '2026-02-01']);
    const grouped = prepare({ kind: 'bar', rows: models, x: 'Release date', aggregate: 'count' });
    expect(xs(grouped.data)).toEqual(['2023-03-14', '2024-03-04', '2025-05-22', '2026-02-01']);
  });

  it('categorical x keeps its (none) group and its value sort', () => {
    const rows = [
      row('a', {}, { Maker: [{ id: 'm1', name: 'Anthropic' }] }),
      row('b', {}, { Maker: [{ id: 'm1', name: 'Anthropic' }] }),
      row('c', {}),
    ];
    const { data } = prepare({ kind: 'bar', rows, x: 'Maker', aggregate: 'count' });
    expect(xs(data, 'Maker')).toEqual(['Anthropic', '(none)']);
  });

  it('categorical x without a value still falls back to the row name', () => {
    const rows = [row('Alpha', { Label: 'x', N: 2 }), row('Beta', { N: 1 })];
    const { data } = prepare({ kind: 'bar', rows, x: 'Label', y: 'N' });
    expect(xs(data, 'Label')).toEqual(['x', 'Beta']);
  });
});

describe('log axis domain', () => {
  it('starts at the power of ten below the smallest positive value', () => {
    expect(logDomain([{ a: 340, b: 0 }, { a: 52_000 }], ['a', 'b'])).toEqual([100, 'auto']);
    expect(logDomain([{ a: 0.4 }], ['a'])).toEqual([0.1, 'auto']);
    // a smallest value that is a power of ten still gets a visible bar
    expect(logDomain([{ a: 1 }, { a: 186 }], ['a'])).toEqual([0.1, 'auto']);
  });

  it('is null with no positive values', () => {
    expect(logDomain([{ a: 0 }, { a: -3 }, { a: 'x' }], ['a'])).toBeNull();
  });
});

describe('category axis width', () => {
  it('fits short labels and caps long ones', () => {
    expect(categoryAxisWidth(['US', 'EU'])).toBe(60);
    expect(categoryAxisWidth(['Data centers (US)'])).toBe(Math.ceil(17 * 6.8) + 12);
    expect(categoryAxisWidth(['A very long label that would otherwise wrap onto three lines'])).toBe(200);
  });
});

describe('pie slices', () => {
  const slices = (n: number) => Array.from({ length: n }, (_, i) => ({ k: `s${i}`, v: n - i }));

  it('keeps up to the palette length as is', () => {
    expect(pieSlices(slices(6), 'k', 'v')).toHaveLength(6);
  });

  it('groups the smallest into Other so no two slices share a color', () => {
    const out = pieSlices(slices(9), 'k', 'v');
    expect(out.map(d => d.k)).toEqual(['s0', 's1', 's2', 's3', 's4', 'Other']);
    expect(out[5].v).toBe(4 + 3 + 2 + 1);
  });
});
