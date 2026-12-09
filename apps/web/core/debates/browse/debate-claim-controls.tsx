'use client';

import * as React from 'react';

import { useAtomValue } from 'jotai';

import { ClaimResultsRow, ClaimSummary } from '~/core/claims/browse/claim-summary';
import { LocalVoteNote } from '~/core/claims/browse/local-vote-note';
import type { DebateActionAnalyticsSurface } from '~/core/debates/matchmaking/hub-analytics';
import { type PositionLook, PositionRow } from '~/core/debates/matchmaking/matchmaking-claim-card';
import { pendingActionsAtom } from '~/core/state/pending-actions';
import { normId } from '~/core/utils/norm-id';

import { Text } from '~/design-system/text';

import { ClaimResultsReveal } from '~/partials/explore/explore-card/claim-results-reveal';
import { ExploreArguments, useExploreArguments } from '~/partials/explore/explore-card/explore-arguments';

import type { useDebateClaimResponse } from './use-debate-claim-response';

/**
 * A claim's Agree/Disagree pills, the error a failed response leaves, and — where the host wants it
 * — the claim's split, for a claim inside a debate.
 *
 * The claims panel, the end card, the debate card and the graph explorer's open claim all draw this from the same
 * `useDebateClaimResponse` result. They were three copies of the same wiring, and the part worth
 * having once is the part that drifts: which `control` field feeds which pill prop, and that the
 * split waits for its counts rather than drawing an empty bar.
 */
export function DebateClaimControls({
  claimId,
  spaceId,
  response,
  showParticipants,
  endSlot,
  wideEndSlot = false,
  analyticsSurface,
  className,
  summaryLayout,
  summaryClassName,
  outline,
  look = 'default',
  resultsPending = false,
}: {
  claimId: string;
  spaceId: string;
  response: Pick<ReturnType<typeof useDebateClaimResponse>, 'responseKind' | 'summary' | 'control'> &
    Partial<Pick<ReturnType<typeof useDebateClaimResponse>, 'isViewerResponseResolved'>>;
  /**
   * The `'results'` row reads as loading whatever the counts say. For a host whose claim is still
   * being read: until it lands the counts hook is held back and reports "not loading, no counts",
   * the shape of a failed read, while a device vote already shows the row. Only while the read is
   * in flight — a read that failed or found nothing should say "Results unavailable".
   */
  resultsPending?: boolean;
  /** See `PositionRow`: off where the host already shows who voted. */
  showParticipants?: boolean;
  /** Actions drawn at the end of the row, dropping under the pills when the row is narrow. */
  endSlot?: React.ReactNode;
  /** The end slot carries a third action, so it needs a wider row to stay beside the pills. */
  wideEndSlot?: boolean;
  analyticsSurface?: DebateActionAnalyticsSurface;
  /** On the wrapper of the pills and the error, not on the split. */
  className?: string;
  /**
   * Draw the claim's split after the pills, in this layout. Omitted: the host draws its own, or none.
   *
   * `'results'` is the debates app's row (GEO-3833), drawn only once the viewer holds a side — the
   * app reveals the count as the answer to a vote, not before it.
   *
   * `'results-reveal'` is the Explore redesign's (GEO-3963): the same answer to a vote, in a band that
   * stays mounted and slides open — see `ExploreResultsReveal` below for when it opens and closes.
   */
  summaryLayout?: 'stacked' | 'inline' | 'results' | 'results-reveal';
  summaryClassName?: string;
  /** See `PositionRow`: `'solid'` only for the graph explorer's open claim. */
  outline?: 'dashed' | 'solid';
  /**
   * See `PositionRow`. Every look but the default moves "Not counted yet" under the results — and
   * shows it whenever the vote is only on this device, whatever the total.
   */
  look?: PositionLook;
}) {
  const { responseKind, summary, control } = response;
  const holdsSide = control.viewerPosition !== null || control.localVoteSide != null;
  const results = summaryLayout === 'results';
  const reveal = summaryLayout === 'results-reveal';
  // Only a vote made here animates the reveal; see `ClaimResultsReveal`.
  const [votedHere, setVotedHere] = React.useState(false);
  const respond = React.useCallback(
    (position: boolean) => {
      setVotedHere(true);
      control.respond(position);
    },
    [control]
  );
  const localNote = look !== 'default' && control.localVoteSide != null ? <LocalVoteNote /> : null;
  return (
    <>
      <div className={className}>
        <PositionRow
          positions={control.optimisticPositions}
          responseKind={responseKind}
          viewerPosition={control.viewerPosition}
          onRespond={reveal ? respond : control.respond}
          disabled={!control.canRespond}
          pending={control.isResponseSubmitting}
          titleFor={control.actionTitle}
          localSide={control.localVoteSide}
          showParticipants={showParticipants}
          endSlot={endSlot}
          endSlotWraps={endSlot == null ? undefined : wideEndSlot ? 'wide' : 'compact'}
          analyticsSurface={analyticsSurface}
          outline={outline}
          look={look}
        />
        {control.responseError ? (
          <div role="alert" className="mt-1.5">
            <Text as="p" variant="footnote" color="red-01">
              {control.responseError}
            </Text>
          </div>
        ) : null}
      </div>
      {reveal ? (
        <ExploreResultsReveal
          claimId={claimId}
          spaceId={spaceId}
          response={response}
          resultsPending={resultsPending}
          animate={votedHere}
          note={localNote}
        />
      ) : results ? (
        holdsSide ? (
          <ClaimSummary
            entityId={claimId}
            spaceId={spaceId}
            responseKind={responseKind}
            summary={resultsPending ? { ...summary, isLoading: true } : summary}
            layout="results"
            tone={look === 'viewer' ? 'dark' : 'light'}
            className={summaryClassName}
          />
        ) : null
      ) : summaryLayout && !summary.isLoading ? (
        <ClaimSummary
          entityId={claimId}
          spaceId={spaceId}
          responseKind={responseKind}
          summary={summary}
          layout={summaryLayout}
          className={summaryClassName}
        />
      ) : null}
      {reveal ? null : localNote}
    </>
  );
}

/**
 * The explore card's results band, and the rule for when it is open.
 *
 * Open while the viewer holds a side. The one hard case is signing in after a signed-out vote: the
 * device vote (`localVoteSide`) clears the moment the account connects, before the server's answer
 * (`viewerPosition`) is in, and a band that followed `holdsSide` literally would fold shut and spring
 * back open under the reader. So once open it stays open — on the last side it showed — until the
 * question is settled: the viewer's response has resolved, no vote is publishing or indexing, and no
 * queued vote for this claim is waiting to run. Then it shows whatever is true: the saved side, the
 * restored device vote with its note (a declined or failed save), or — only if the vote is gone
 * everywhere — it closes.
 *
 * Under the results, once open: "See arguments" (GEO-3975). `animate` doubles as its "voted here".
 */
function ExploreResultsReveal({
  claimId,
  spaceId,
  response: { summary, control, isViewerResponseResolved = true },
  resultsPending,
  animate,
  note,
}: {
  claimId: string;
  spaceId: string;
  response: React.ComponentProps<typeof DebateClaimControls>['response'];
  resultsPending: boolean;
  animate: boolean;
  note: React.ReactNode;
}) {
  const side = control.viewerPosition ?? control.localVoteSide ?? null;
  const queuedVote = useAtomValue(pendingActionsAtom).some(action => isPositionActionFor(action.id, claimId));
  const settled =
    isViewerResponseResolved && !control.isResponsePending && !control.isResponseSubmitting && !queuedVote;

  const [shownSide, setShownSide] = React.useState<boolean | null>(side);
  if (side !== null && side !== shownSide) setShownSide(side);
  if (side === null && shownSide !== null && settled) setShownSide(null);

  const open = shownSide !== null;
  const argumentsRow = useExploreArguments({ claimId, spaceId, open, votedHere: animate });
  return (
    <ClaimResultsReveal open={open} animate={animate} flushBottom={argumentsRow.shown}>
      <ClaimResultsRow
        summary={resultsPending ? { ...summary, isLoading: true } : summary}
        look="explore"
        viewerSide={shownSide}
        open={open}
      />
      {note ? <div className="px-[var(--card-pad,20px)]">{note}</div> : null}
      <ExploreArguments claimId={claimId} spaceId={spaceId} state={argumentsRow} />
    </ClaimResultsReveal>
  );
}

/** Whether a queued action is a claim position for this claim — `useClaimPositionControl`'s id. */
function isPositionActionFor(actionId: string, claimId: string) {
  const [kind, id] = actionId.split(':');
  return kind === 'claim-position' && id !== undefined && normId(id) === normId(claimId);
}
