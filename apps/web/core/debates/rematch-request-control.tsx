'use client';

import * as React from 'react';

import { type DebateAnalyticsAttributes } from '~/core/debates/matchmaking/hub-analytics';
import { equals as idEquals } from '~/core/id/normalize';

import { Text } from '~/design-system/text';

import type { DebateRematchSession } from './api';
import { RequestDebateControl } from './request-debate-control';
import { debateRequestGate } from './request-gate';
import { ROOM_REQUEST_WAITING } from './rooms/room-copy';

/** Shared by the picker and its entity panel: one eligibility rule and one set of waiting states. */
export function RematchRequestControl({
  session,
  claimId,
  spaceId,
  chatPosition,
  localPosition,
  remotePosition,
  opponentPresent,
  indexingDelayed,
  busy,
  isSending = false,
  recentlyRejected = false,
  previouslyDebated = false,
  onRequest,
  onRestore,
  restoring = false,
  requestError,
  variant,
  className,
  analytics,
}: {
  session: DebateRematchSession | null;
  claimId: string;
  spaceId: string;
  chatPosition: boolean | null | undefined;
  localPosition: boolean | null;
  remotePosition: boolean | null;
  opponentPresent: boolean;
  indexingDelayed: boolean;
  busy: boolean;
  isSending?: boolean;
  recentlyRejected?: boolean;
  previouslyDebated?: boolean;
  onRequest: () => void;
  /**
   * Makes a "Recently rejected" claim available again (GEO-4007), given the id as the session's
   * `recently_rejected_claim_ids` spells it. Offered only while the session is browsing.
   */
  onRestore?: (rejectedClaimId: string) => void;
  restoring?: boolean;
  requestError?: string | null;
  variant?: React.ComponentProps<typeof RequestDebateControl>['variant'];
  className?: string;
  analytics?: DebateAnalyticsAttributes;
}) {
  // A second press can land before `restoring` reaches this render. Released once the restore
  // settles, so a refusal can be tried again.
  const restorePressed = React.useRef(false);
  React.useEffect(() => {
    if (!restoring) restorePressed.current = false;
  }, [restoring]);
  const gate = debateRequestGate({
    chatPosition,
    localPosition,
    opponentPresent,
    indexingDelayed,
    opponentReady: localPosition !== null && remotePosition !== null && localPosition !== remotePosition,
  });
  const requesting =
    session?.status === 'request_pending' &&
    session.request != null &&
    idEquals(session.request.claim.claim_entity_id, claimId) &&
    idEquals(session.request.claim.space_id, spaceId);
  if (!session || !['browsing', 'request_pending'].includes(session.status)) return null;
  if (!gate.canRequest && !gate.pending && !gate.awaitingOpponent && !requesting && !recentlyRejected && !requestError)
    return null;

  const disabled = !gate.canRequest || busy || session.status === 'request_pending' || recentlyRejected;
  const rejectedClaimId = recentlyRejected ? rematchRejectedClaimId(session, claimId) : null;
  const canRestore = Boolean(onRestore) && session.status === 'browsing' && rejectedClaimId !== null;
  const note = recentlyRejected
    ? 'Recently rejected'
    : gate.awaitingOpponent
      ? ROOM_REQUEST_WAITING
      : previouslyDebated
        ? 'Already debated'
        : null;
  return (
    <RequestDebateControl
      onRequest={() => {
        if (!disabled) onRequest();
      }}
      disabled={disabled}
      isRequesting={requesting || isSending}
      pending={gate.pending}
      pendingLabel={gate.pendingLabel}
      requestError={requestError}
      note={
        note ? (
          <Text as="span" variant="footnote" color="grey-04">
            {canRestore ? (
              <>
                <span>{note}</span>
                <span aria-hidden> · </span>
                <button
                  type="button"
                  onClick={() => {
                    if (restoring || restorePressed.current || !rejectedClaimId) return;
                    restorePressed.current = true;
                    onRestore?.(rejectedClaimId);
                  }}
                  disabled={restoring}
                  aria-busy={restoring ? true : undefined}
                  data-geo-analytics-label="Make rejected rematch claim available"
                  data-geo-analytics-intent="debate_rematch_action"
                  className="font-medium text-text underline-offset-2 hover:underline disabled:pointer-events-none disabled:opacity-50"
                >
                  Make available
                </button>
              </>
            ) : (
              note
            )}
          </Text>
        ) : null
      }
      variant={variant}
      className={className}
      analytics={analytics}
    />
  );
}

/**
 * Whether the session holds `claimId` as recently rejected, session first: the session is what a
 * `debate.rematch_changed` updates, so a claim batch fetched before a restore must not keep the
 * label up. A row's own flag counts only until the session has loaded.
 */
export function isRematchClaimRejected(
  session: DebateRematchSession | null | undefined,
  claimId: string,
  rowRejected: boolean | undefined
) {
  return session ? rematchRejectedClaimId(session, claimId) !== null : Boolean(rowRejected);
}

/** The id as the session's `recently_rejected_claim_ids` spells it, which is what a restore sends. */
export function rematchRejectedClaimId(session: DebateRematchSession, claimId: string) {
  return session.recently_rejected_claim_ids.find(id => idEquals(id, claimId)) ?? null;
}
