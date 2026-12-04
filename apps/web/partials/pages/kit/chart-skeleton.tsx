/** The chart's frame while its data or code loads: same title, body height and caption, so nothing moves. */
import { Markdown } from './Markdown';

type Size = { kind?: string; height?: number; horizontal?: boolean };

/** The plot's height: the author's, else by kind; a horizontal bar chart grows with its rows. */
export function chartHeight(p: Size, rows?: number): number {
  return p.height ?? (p.kind === 'bubbles' ? 380 : p.horizontal ? Math.max(220, (rows ?? 6) * 30 + 40) : 300);
}

export function ChartSkeleton(p: Size & { title?: string; caption?: string; rows?: number }) {
  const pie = p.kind === 'pie' || p.kind === 'donut';
  return (
    <figure className="g-chart" style={{ margin: 0 }} aria-busy="true">
      {p.title && <h3 className="g-chart-title">{p.title}</h3>}
      {pie && <div className="g-legend" style={{ minHeight: 18 }} />}
      <div className="g-chart-body">
        <div className="g-skeleton" style={{ height: chartHeight(p, p.rows) }} />
      </div>
      {p.caption && (
        <figcaption className="g-caption">
          <Markdown text={p.caption} />
        </figcaption>
      )}
    </figure>
  );
}
