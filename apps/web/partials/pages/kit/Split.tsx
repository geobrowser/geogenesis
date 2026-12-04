import { normalizeId } from '~/core/pages/geo';
import { stanceCount } from '~/core/pages/runtime/stance';

import { usePage } from './context';

/** The margin between the two sides, in words. */
export function splitHeadline(forN: number, againstN: number, forLabel: string, againstLabel: string): string {
  if (!forN && !againstN) return 'No arguments yet';
  if (forN === againstN) return `Evenly split, ${forN} each`;
  const [lead, by] = forN > againstN ? [forLabel, forN - againstN] : [againstLabel, againstN - forN];
  return `${lead} ahead by ${by}`;
}

/**
 * One claim's supporting and opposing arguments as a single bar split at the supporting share, with a tick
 * at 50%. Counts come from stanceCount, the same as the claim card and the claim value form.
 */
export function Split({
  claim,
  title,
  for: forLabel = 'Supporting',
  against: againstLabel = 'Opposing',
  margin = false,
}: {
  claim: string;
  title?: string;
  for?: string;
  against?: string;
  margin?: boolean;
}) {
  const { resolved, loading } = usePage();
  const c = resolved.claims.get(normalizeId(claim) ?? claim);
  if (!c)
    return loading ? (
      <div className="g-skeleton" style={{ height: 64 }} />
    ) : (
      <div className="g-block-error">Claim {claim} not found in Geo.</div>
    );
  const forN = stanceCount(c, 'supporting');
  const againstN = stanceCount(c, 'opposing');
  const total = forN + againstN;
  const share = total ? (forN / total) * 100 : 50;
  return (
    <figure className="g-split">
      {title && <div className="t">{title}</div>}
      {margin && <div className="headline">{splitHeadline(forN, againstN, forLabel, againstLabel)}</div>}
      <div
        className={total ? 'bar' : 'bar empty'}
        role="img"
        aria-label={`${forN} ${forLabel.toLowerCase()}, ${againstN} ${againstLabel.toLowerCase()}`}
      >
        <i className="for" style={{ width: `${share}%` }} />
        <i className="against" style={{ width: `${100 - share}%` }} />
        <b className="mid" />
      </div>
      <div className="ends" aria-hidden="true">
        <span className="for">
          <strong>{forN}</strong> {forLabel}
        </span>
        <span className="against">
          {againstLabel} <strong>{againstN}</strong>
        </span>
      </div>
    </figure>
  );
}
