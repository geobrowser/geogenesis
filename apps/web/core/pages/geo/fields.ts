/**
 * Field access and aggregation over Rows. Shared by the kit (charts, tables, stats) and validation.
 *
 * A "field" is a string naming something on a row:
 *   - 'name' | 'description' | 'id' | 'image' | 'type'
 *   - a property NAME ("Population") or property ID ("c6b263ea...")
 *   - a relation NAME ("Authors") or relation ID — resolves to the related entities
 */
import type { EntityRef, Row, Scalar } from './types';

export type FieldValue = Scalar | EntityRef[];

const BUILTIN = new Set(['name', 'description', 'id', 'image', 'type']);

export function getField(row: Row, field: string): FieldValue {
  switch (field) {
    case 'name':
      return row.name;
    case 'description':
      return row.description ?? null;
    case 'id':
      return row.id;
    case 'image':
      return row.image ?? null;
    case 'type':
      return row.types;
  }
  if (field in row.values) return row.values[field];
  if (field in row.valuesById) return row.valuesById[field];
  if (field in row.relations) return row.relations[field];
  if (field in row.relationsById) return row.relationsById[field];
  // case-insensitive name fallback
  const lower = field.toLowerCase();
  for (const k of Object.keys(row.values)) if (k.toLowerCase() === lower) return row.values[k];
  for (const k of Object.keys(row.relations)) if (k.toLowerCase() === lower) return row.relations[k];
  return null;
}

/** True if any row has a non-null value for the field. */
export function fieldExists(rows: Row[], field: string): boolean {
  if (BUILTIN.has(field)) return true;
  return rows.some(r => {
    const v = getField(r, field);
    return v != null && !(Array.isArray(v) && v.length === 0);
  });
}

/** Names of all fields seen across rows (property and relation names). */
export function availableFields(rows: Row[]): string[] {
  const s = new Set<string>();
  for (const r of rows) {
    Object.keys(r.values).forEach(k => s.add(k));
    Object.keys(r.relations).forEach(k => s.add(k));
  }
  return [...s];
}

export function toNumber(v: FieldValue): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (Array.isArray(v)) return v.length;
  const n = Number(String(v).replace(/[,$%\s]/g, ''));
  return Number.isFinite(n) && String(v).trim() !== '' ? n : null;
}

export function toLabel(v: FieldValue): string {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(x => x.name ?? x.id).join(', ');
  return String(v);
}

export type Bucket = 'year' | 'month' | 'day';

function bucketKey(v: FieldValue, bucket?: Bucket): string[] {
  if (Array.isArray(v)) return v.length ? v.map(x => x.name ?? x.id) : ['(none)'];
  if (v == null || v === '') return ['(none)'];
  const s = String(v);
  if (bucket && /^\d{4}/.test(s))
    return [bucket === 'year' ? s.slice(0, 4) : bucket === 'month' ? s.slice(0, 7) : s.slice(0, 10)];
  return [s];
}

export type AggOp = 'count' | 'sum' | 'avg' | 'min' | 'max' | 'median' | 'distinct';

export function aggregateValues(nums: number[], op: AggOp): number | null {
  if (op === 'count') return nums.length;
  if (!nums.length) return null;
  switch (op) {
    case 'sum':
      return nums.reduce((a, b) => a + b, 0);
    case 'avg':
      return nums.reduce((a, b) => a + b, 0) / nums.length;
    case 'min':
      return Math.min(...nums);
    case 'max':
      return Math.max(...nums);
    case 'median': {
      const s = [...nums].sort((a, b) => a - b);
      const m = Math.floor(s.length / 2);
      return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    }
    case 'distinct':
      return new Set(nums).size;
  }
}

/** Aggregate one field over all rows (for Stat). 'count' with no field counts rows. */
export function aggregate(rows: Row[], op: AggOp, field?: string): number | null {
  if (op === 'count' && !field) return rows.length;
  // count with a field = rows where that field is present (any type), not rows where it is numeric
  if (op === 'count')
    return rows.filter(r => {
      const v = getField(r, field!);
      return v != null && v !== '' && !(Array.isArray(v) && !v.length);
    }).length;
  if (op === 'distinct' && field) return new Set(rows.flatMap(r => bucketKey(getField(r, field)))).size;
  const nums = field ? (rows.map(r => toNumber(getField(r, field))).filter(n => n != null) as number[]) : [];
  return aggregateValues(nums, op);
}

/**
 * Group rows by a field (relations explode: a book with 2 authors counts for both) and aggregate
 * one or more numeric fields per group. Result rows: { [groupBy]: key, [y1]: n, [y2]: n }.
 * With op 'count' and no y fields, produces { [groupBy]: key, count: n }.
 */
export function groupRows(
  rows: Row[],
  opts: { groupBy: string; y?: string[]; op?: AggOp; bucket?: Bucket; series?: string }
): Record<string, string | number | null>[] {
  const op = opts.op ?? (opts.y?.length ? 'sum' : 'count');
  const ys = opts.y?.length ? opts.y : ['count'];
  type G = { key: string; series?: string; nums: Record<string, number[]>; n: number };
  const groups = new Map<string, G>();
  for (const r of rows) {
    const keys = bucketKey(getField(r, opts.groupBy), opts.bucket);
    const sers = opts.series ? bucketKey(getField(r, opts.series)) : [undefined];
    for (const k of keys)
      for (const s of sers) {
        const gk = k + '\u0000' + (s ?? '');
        const g = groups.get(gk) ?? { key: k, series: s, nums: {}, n: 0 };
        g.n++;
        for (const y of ys) {
          if (y === 'count') continue;
          const n = toNumber(getField(r, y));
          if (n != null) (g.nums[y] ??= []).push(n);
        }
        groups.set(gk, g);
      }
  }
  if (!opts.series) {
    return [...groups.values()].map(g => {
      const out: Record<string, string | number | null> = { [opts.groupBy]: g.key };
      for (const y of ys) out[y] = y === 'count' ? g.n : aggregateValues(g.nums[y] ?? [], op);
      return out;
    });
  }
  // pivot series into columns: { groupBy: key, [seriesName]: value }
  const pivot = new Map<string, Record<string, string | number | null>>();
  const y = ys[0];
  for (const g of groups.values()) {
    const row = pivot.get(g.key) ?? { [opts.groupBy]: g.key };
    row[g.series ?? '(none)'] = y === 'count' ? g.n : aggregateValues(g.nums[y] ?? [], op);
    pivot.set(g.key, row);
  }
  return [...pivot.values()];
}
