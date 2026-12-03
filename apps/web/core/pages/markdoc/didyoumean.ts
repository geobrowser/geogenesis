/** Edit distance and "did you mean" suggestions for tags, attributes and link names. */
export function lev(a: string, b: string): number {
  const m = a.length,
    n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
export function didYouMean(x: string, options: string[]): string | undefined {
  const lx = x.toLowerCase().replace(/[_\s]/g, '-');
  const exact = options.find(o => o.toLowerCase() === lx || o.replace(/-/g, '') === lx.replace(/-/g, ''));
  if (exact) return exact;
  let best: string | undefined,
    bd = Infinity;
  for (const o of options) {
    const dd = lev(lx, o.toLowerCase());
    if (dd < bd) {
      bd = dd;
      best = o;
    }
  }
  return bd <= Math.max(2, Math.floor(x.length / 3)) ? best : undefined;
}
