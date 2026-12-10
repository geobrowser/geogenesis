import { Suspense, lazy } from 'react';

import { normalizeId } from '~/core/pages/geo';
import { stanceCount } from '~/core/pages/runtime/stance';

import { usePage } from './context';

const LazySplitVotes = lazy(() => import('./SplitVotes'));

type Unit = 'argument' | 'vote';
const plural = (n: number, unit: Unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** The margin between the two sides, in words, naming what is counted. */
export function splitHeadline(
  forN: number,
  againstN: number,
  forLabel: string,
  againstLabel: string,
  unit: Unit = 'argument'
): string {
  if (!forN && !againstN) return `No ${unit}s yet`;
  if (forN === againstN) return `Evenly split, ${plural(forN, unit)} each`;
  const [lead, by] = forN > againstN ? [forLabel, forN - againstN] : [againstLabel, againstN - forN];
  return `${lead} ahead by ${plural(by, unit)}`;
}

export type SplitProps = {
  claim: string;
  count?: 'arguments' | 'votes';
  title?: string;
  caption?: string;
  for?: string;
  against?: string;
  margin?: boolean;
};

/** One bar split at the first side's share, a tick at 50%, counts at each end and a caption naming what is counted. */
export function SplitBar(p: {
  forN: number;
  againstN: number;
  forLabel: string;
  againstLabel: string;
  unit: Unit;
  caption: string;
  title?: string;
  margin?: boolean;
}) {
  const total = p.forN + p.againstN;
  const share = total ? (p.forN / total) * 100 : 50;
  return (
    <figure className="g-split">
      {p.title && <div className="t">{p.title}</div>}
      {p.margin && (
        <div className="headline">{splitHeadline(p.forN, p.againstN, p.forLabel, p.againstLabel, p.unit)}</div>
      )}
      <div
        className={total ? 'bar' : 'bar empty'}
        role="img"
        aria-label={`${p.forN} ${p.forLabel.toLowerCase()}, ${p.againstN} ${p.againstLabel.toLowerCase()} (${p.caption.toLowerCase()})`}
      >
        <i className="for" style={{ width: `${share}%` }} />
        <i className="against" style={{ width: `${100 - share}%` }} />
        <b className="mid" />
      </div>
      <div className="ends" aria-hidden="true">
        <span className="for">
          <strong>{p.forN}</strong> {p.forLabel}
        </span>
        <span className="against">
          {p.againstLabel} <strong>{p.againstN}</strong>
        </span>
      </div>
      <figcaption className="cap">{p.caption}</figcaption>
    </figure>
  );
}

/**
 * A claim's two sides on one bar. Arguments (default) count with stanceCount, as the claim card does;
 * votes count reader agree/disagree responses, as the claim-vote card does.
 */
export function Split(props: SplitProps) {
  const { resolved, loading } = usePage();
  if (props.count === 'votes')
    return (
      <Suspense fallback={<div className="g-skeleton" style={{ height: 84 }} />}>
        <LazySplitVotes {...props} />
      </Suspense>
    );
  const c = resolved.claims.get(normalizeId(props.claim) ?? props.claim);
  if (!c)
    return loading ? (
      <div className="g-skeleton" style={{ height: 84 }} />
    ) : (
      <div className="g-block-error">Claim {props.claim} not found in Geo.</div>
    );
  return (
    <SplitBar
      forN={stanceCount(c, 'supporting')}
      againstN={stanceCount(c, 'opposing')}
      forLabel={props.for ?? 'Supporting'}
      againstLabel={props.against ?? 'Opposing'}
      unit="argument"
      caption={props.caption ?? 'Arguments filed in Geo'}
      title={props.title}
      margin={props.margin}
    />
  );
}
