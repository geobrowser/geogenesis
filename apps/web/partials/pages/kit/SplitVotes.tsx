/**
 * split count="votes": readers' agree/disagree on a claim, from the same tally as the claim-vote card's
 * buttons, so a vote there moves this bar in the same render. Its own chunk, like ClaimVote.
 */
import { normalizeId } from '~/core/pages/geo';
import { useEntityResponseTally } from '~/core/responses/use-entity-response-tally';

import { SplitBar, type SplitProps } from './Split';
import { usePage, usePick } from './context';

const n = (id: string) => normalizeId(id) ?? id;

export default function SplitVotes(props: SplitProps) {
  const { resolved, loading } = usePage();
  const pick = usePick();
  const c = resolved.claims.get(n(props.claim));
  if (!c)
    return loading ? (
      <div className="g-skeleton" style={{ height: 84 }} />
    ) : (
      <div className="g-block-error">Claim {props.claim} not found in Geo.</div>
    );
  // the same space the claim-vote card votes in
  return <Tally {...props} id={c.id} space={pick(c.row).primary ?? c.spaceIds[0]} />;
}

function Tally(props: SplitProps & { id: string; space: string }) {
  const t = useEntityResponseTally({ entityId: props.id, spaceId: props.space });
  if (t.loading) return <div className="g-skeleton" style={{ height: 84 }} />;
  return (
    <SplitBar
      forN={t.positive}
      againstN={t.negative}
      forLabel={props.for ?? 'Agree'}
      againstLabel={props.against ?? 'Disagree'}
      unit="vote"
      caption={props.caption ?? 'Reader votes'}
      title={props.title}
      margin={props.margin}
    />
  );
}
