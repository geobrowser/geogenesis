/**
 * Tiny safe arithmetic expressions for derived values (no eval).
 *
 *   power / onsite            identifiers = page `values`
 *   [Per prompt] * 20 * 365   [Field name] = a field of the current row (Table computed columns)
 *   round(x, 1), min(a,b), max(a,b), abs(x), sum([Value]) (sum/avg/min/max/count over all rows in row context)
 *   + - * / ( ) and unary minus
 */
export type ExprScope = {
  values?: Record<string, number | null | undefined>;
  field?: (name: string) => number | null;
  /** aggregate a field over the current query's rows */
  agg?: (op: string, field: string) => number | null;
};

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'field'; v: string } | { t: 'op'; v: string };

function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      const m = /^[0-9]*\.?[0-9]+(e[+-]?[0-9]+)?/i.exec(s.slice(i))!;
      if (!m) throw new Error(`bad number at ${i}`);
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (c === '[') {
      const j = s.indexOf(']', i);
      if (j < 0) throw new Error('unclosed [');
      out.push({ t: 'field', v: s.slice(i + 1, j).trim() });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i))!;
      out.push({ t: 'id', v: m[0] });
      i += m[0].length;
      continue;
    }
    if ('+-*/(),'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    throw new Error(`unexpected "${c}" in expression`);
  }
  return out;
}

const FNS: Record<string, (...a: number[]) => number> = {
  round: (x, n = 0) => Math.round(x * 10 ** n) / 10 ** n,
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  abs: x => Math.abs(x),
};
const AGGS = new Set(['sum', 'avg', 'count', 'minOf', 'maxOf', 'median']);

/** Parse once; returns the identifiers/fields used and an evaluator. Throws on syntax errors. */
export function compile(src: string) {
  const toks = tokenize(src);
  let p = 0;
  const ids = new Set<string>();
  const fields = new Set<string>();
  type Node = (s: ExprScope) => number | null;
  const peek = () => toks[p];
  const eat = (v?: string) => {
    const t = toks[p++];
    if (!t || (v && !(t.t === 'op' && t.v === v))) throw new Error(`expected ${v ?? 'token'} in "${src}"`);
    return t;
  };
  const bin =
    (a: Node, b: Node, op: string): Node =>
    s => {
      const x = a(s),
        y = b(s);
      if (x == null || y == null) return null;
      switch (op) {
        case '+':
          return x + y;
        case '-':
          return x - y;
        case '*':
          return x * y;
        default:
          return y === 0 ? null : x / y;
      }
    };
  function expr(): Node {
    let a = term();
    while (peek()?.t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = eat().v as string;
      a = bin(a, term(), op);
    }
    return a;
  }
  function term(): Node {
    let a = unary();
    while (peek()?.t === 'op' && (peek().v === '*' || peek().v === '/')) {
      const op = eat().v as string;
      a = bin(a, unary(), op);
    }
    return a;
  }
  function unary(): Node {
    if (peek()?.t === 'op' && peek().v === '-') {
      eat();
      const a = unary();
      return s => {
        const x = a(s);
        return x == null ? null : -x;
      };
    }
    return atom();
  }
  function atom(): Node {
    const t = eat();
    if (t.t === 'num') return () => t.v;
    if (t.t === 'field') {
      fields.add(t.v);
      return s => s.field?.(t.v) ?? null;
    }
    if (t.t === 'op' && t.v === '(') {
      const a = expr();
      eat(')');
      return a;
    }
    if (t.t === 'id') {
      if (peek()?.t === 'op' && peek().v === '(') {
        eat('(');
        if (AGGS.has(t.v)) {
          const f = eat();
          if (f.t !== 'field') throw new Error(`${t.v}() takes a [Field]`);
          fields.add(f.v);
          eat(')');
          return s => s.agg?.(t.v, f.v as string) ?? null;
        }
        const fn = FNS[t.v];
        if (!fn) throw new Error(`unknown function ${t.v}() (known: ${[...Object.keys(FNS), ...AGGS].join(', ')})`);
        const args: Node[] = [];
        if (!(peek()?.t === 'op' && peek().v === ')')) {
          args.push(expr());
          while (peek()?.t === 'op' && peek().v === ',') {
            eat(',');
            args.push(expr());
          }
        }
        eat(')');
        return s => {
          const v = args.map(a => a(s));
          return v.some(x => x == null) ? null : fn(...(v as number[]));
        };
      }
      ids.add(t.v as string);
      return s => {
        const v = s.values?.[t.v as string];
        return v == null || !Number.isFinite(v) ? null : v;
      };
    }
    throw new Error(`unexpected token in "${src}"`);
  }
  const root = expr();
  if (p < toks.length) throw new Error(`unexpected trailing input in "${src}"`);
  return { ids: [...ids], fields: [...fields], eval: (s: ExprScope) => root(s) };
}

const compiled = new Map<string, ReturnType<typeof compile>>();
export function evaluate(src: string | number, scope: ExprScope): number | null {
  if (typeof src === 'number') return src;
  let c = compiled.get(src);
  if (!c) {
    c = compile(src);
    compiled.set(src, c);
  }
  return c.eval(scope);
}

/** `{{expr}}` or `{{expr | format}}` inside markdown. */
export const INTERP = /\{\{\s*([^}|]+?)\s*(?:\|\s*([^}]+?)\s*)?\}\}/g;
