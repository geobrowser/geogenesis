import { allTimes, formatValue, isUrl, timeKey } from '~/core/pages/format';
import { availableFields, entityUrl, getField, toNumber } from '~/core/pages/geo';
import type { EntityRef, FieldValue, Row } from '~/core/pages/geo';
import { evaluate } from '~/core/pages/runtime/expr';

import { Markdown } from './Markdown';
import { cls } from './cls';
import { usePage } from './context';
import { EntityLink } from './links';
import { UrlText } from './text';

type Col = string | { field?: string; expr?: string; label?: string; format?: string; align?: 'left' | 'right' };

const SKIP = new Set(['Types', 'Avatar', 'Cover', 'Blocks', 'Name', 'Description']);

export function defaultColumns(rows: Row[]): Col[] {
  // literal data: the author's columns, in the author's order (cells may be long geo: links)
  if (rows[0]?.id.startsWith('literal:')) return [...new Set(rows.flatMap(r => Object.keys(r.values)))];
  const fields = availableFields(rows).filter(f => !SKIP.has(f));
  const scored = fields
    .map(f => ({
      f,
      fill: rows.filter(r => getField(r, f) != null).length,
      len: Math.max(...rows.map(r => String(getField(r, f) ?? '').length)),
    }))
    .filter(x => x.len < 120)
    .sort((a, b) => b.fill - a.fill);
  return ['name', ...scored.slice(0, 4).map(x => x.f)];
}

function Cell({ v, row, field, format }: { v: FieldValue; row: Row; field?: string; format?: string }) {
  if (field === 'name') {
    const isLiteral = row.spaceIds.length === 0;
    return (
      <span className="name-cell">
        {row.image && <img src={row.image} alt="" loading="lazy" />}
        {isLiteral ? (
          <Markdown text={row.name ?? ''} inlineOnly />
        ) : row.id.startsWith('fixture:') ? (
          row.name
        ) : (
          <a href={entityUrl(row.id, row.primarySpace ?? row.spaceIds[0])} style={{ textDecoration: 'none' }}>
            {row.name}
          </a>
        )}
      </span>
    );
  }
  if (Array.isArray(v))
    return (
      <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 4 }}>
        {(v as EntityRef[]).slice(0, 4).map(e => (
          <EntityLink key={e.id} entity={e.id} label={e.name ?? undefined} chip soft />
        ))}
      </span>
    );
  if (typeof v === 'string' && /\]\(|\*\*|`/.test(v)) return <Markdown text={v} inlineOnly />;
  if (isUrl(v)) return <UrlText url={v} link />;
  // a "Year" column shows 2025, not 2,025
  const s =
    !format && typeof v === 'number' && Number.isInteger(v) && v > 999 && v < 3000 && /year/i.test(field ?? '')
      ? String(v)
      : formatValue(v, format);
  return s.length > 90 ? <span className="g-clamp">{s}</span> : <>{s}</>;
}

const DATE_NAME = /date|quarter|period|year|month|week|when|time|published|filed|as of|day/i;

/** The column that holds dates/periods, if any: every value is a time, and numeric years need a date-like name. */
function dateColumn(rows: Row[], cols: { field?: string; label?: string }[]): string | null {
  for (const c of cols) {
    if (!c.field || c.field === 'name') continue;
    const vs = rows.map(r => getField(r, c.field!));
    if (vs.some(v => v == null || Array.isArray(v))) continue;
    if (vs.every(v => typeof v === 'number') && !DATE_NAME.test(`${c.field} ${c.label ?? ''}`)) continue;
    if (allTimes(vs)) return c.field;
  }
  return null;
}

export function Table({
  rows = [],
  columns,
  limit,
  title,
  variant,
  sort,
  sortedByQuery,
}: {
  rows?: Row[];
  columns?: Col[];
  limit?: number;
  title?: string;
  variant?: 'default' | 'compact';
  sort?: string;
  sortedByQuery?: boolean;
}) {
  const { values } = usePage();
  const cols = (columns?.length ? columns : defaultColumns(rows)).map(c => (typeof c === 'string' ? { field: c } : c));
  if (!rows.length) return <div className="g-empty">No rows.</div>;
  const cellValue = (r: Row, c: (typeof cols)[number]): FieldValue =>
    c.expr ? evaluate(c.expr, { values, field: f => toNumber(getField(r, f)) }) : c.field ? getField(r, c.field) : null;
  // order: explicit sort ("Field" / "-Field" / "none"); else a date column, oldest first; else as given
  let sorted = rows;
  const by = sort && sort !== 'none' ? sort.replace(/^-/, '') : !sort && !sortedByQuery ? dateColumn(rows, cols) : null;
  if (by) {
    const desc = !!sort?.startsWith('-');
    const key = (r: Row) => {
      const v = getField(r, by);
      return timeKey(v) ?? (typeof v === 'number' ? v : (toNumber(v as never) ?? String(v ?? '')));
    };
    sorted = [...rows].sort((a, b) => {
      const x = key(a),
        y = key(b);
      const c =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true });
      return desc ? -c : c;
    });
  }
  const list = sorted.slice(0, limit ?? 100);
  const isNum = cols.map(
    c => c.align === 'right' || (c.align == null && (!!c.expr || list.some(r => typeof cellValue(r, c) === 'number')))
  );
  return (
    <div className="g-table-wrap">
      {title && (
        <h3 className="g-h" style={{ marginBottom: 8 }}>
          {title}
        </h3>
      )}
      <table className={cls('g-table', variant === 'compact' && 'compact')}>
        <thead>
          <tr>
            {cols.map((c, i) => (
              <th key={i} className={isNum[i] ? 'num' : ''}>
                {c.label ?? (c.field === 'name' ? 'Name' : (c.field ?? ''))}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.map(r => (
            <tr key={r.id}>
              {cols.map((c, i) => {
                const v = cellValue(r, c);
                // a date keeps to one line ("Nov 28, 2026")
                const date = typeof v === 'string' && timeKey(v) != null;
                return (
                  <td key={i} className={cls(isNum[i] && 'num', date && 'date')}>
                    <Cell v={v} row={r} field={c.field} format={c.format} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function List({
  rows = [],
  secondary,
  format,
  limit,
  ordered,
}: {
  rows?: Row[];
  secondary?: string;
  format?: string;
  limit?: number;
  ordered?: boolean;
}) {
  if (!rows.length) return <div className="g-empty">No rows.</div>;
  return (
    <ul className={cls('g-list', ordered && 'ordered')}>
      {rows.slice(0, limit ?? 20).map(r => (
        <li key={r.id}>
          <span className="main">
            <EntityLink entity={r.id} label={r.name ?? undefined} soft />
          </span>
          {secondary && <span className="sec">{formatValue(getField(r, secondary), format)}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Literal data (hardcoded objects) -> Rows, so every data component takes either. */
export function literalRows(data: Record<string, string | number | boolean | null>[]): Row[] {
  return data.map((d, i) => {
    const name = (d.name ??
      d.label ??
      d.Name ??
      Object.values(d).find(v => typeof v === 'string') ??
      `Row ${i + 1}`) as string;
    return {
      id: `literal:${i}`,
      name: String(name),
      spaceIds: [],
      types: [],
      values: { ...d },
      valuesById: {},
      relations: {},
      relationsById: {},
      fieldNames: {},
    };
  });
}
