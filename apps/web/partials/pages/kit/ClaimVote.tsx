/**
 * The kit's only write component: a claim with the app's own vote controls (EntityVoteButtons), so a
 * vote here is the same vote as on the claim's page. Inert in the editor preview.
 */
import { entityUrl, normalizeId } from '~/core/pages/geo';
import { stanceCount } from '~/core/pages/runtime/stance';

import { ResponsePositionIcon } from '~/design-system/icons/response-position-icon';

import { EntityVoteButtons } from '~/partials/entity-page/entity-vote-buttons';

import { usePage, usePick } from './context';
import { Provenance } from './links';

const n = (id: string) => normalizeId(id) ?? id;

export default function ClaimVote({ claim }: { claim: string }) {
  const { resolved, loading, draft } = usePage();
  const pick = usePick();
  const c = resolved.claims.get(n(claim));
  if (!c)
    return loading ? (
      <div className="g-skeleton" style={{ height: 150 }} />
    ) : (
      <div className="g-block-error">Claim {claim} not found in Geo.</div>
    );
  const sp = pick(c.row);
  const space = sp.primary ?? c.spaceIds[0];
  const forN = stanceCount(c, 'supporting');
  const againstN = stanceCount(c, 'opposing');
  return (
    <article className="g-vote" aria-label={`Vote on: ${c.statement ?? 'claim'}`}>
      <div className="kind">Where do you stand?</div>
      <p className="statement">
        <a href={entityUrl(c.id, space)}>{c.statement}</a>
      </p>
      <div className="meta">
        <Provenance spaceIds={[sp.primary, ...sp.others]} />
        <span className="g-prov">
          {forN} supporting · {againstN} opposing {forN + againstN === 1 ? 'argument' : 'arguments'}
        </span>
      </div>
      <div className="controls">
        {draft ? (
          <>
            <span className="inert" aria-hidden="true">
              <span className="vote-cta">
                <ResponsePositionIcon responseKind="stance" position selected={false} />
                Agree
              </span>
              <span className="vote-cta">
                <ResponsePositionIcon responseKind="stance" position={false} selected={false} />
                Disagree
              </span>
            </span>
            <span className="note">Preview: votes work on the published page.</span>
          </>
        ) : (
          <div className="g-app">
            <EntityVoteButtons entityId={c.id} spaceId={space} showInlineError labeled />
          </div>
        )}
      </div>
    </article>
  );
}
