'use client';

import * as React from 'react';

import { debatesErrorMessage } from '~/core/debates/account-setup-copy';
import { useEntityResponseIndexingSnapshot } from '~/core/hooks/use-entity-vote';
import { useSpacesByIds } from '~/core/hooks/use-spaces-by-ids';
import { equals as idEquals } from '~/core/id/normalize';
import { CLAIM_RESPONSE_KIND } from '~/core/responses/entity-response';

import { isDebatePublishableSpace } from './debate-publish-target';
import { defaultDebateFormatId } from './formats';
import { useDebateRematchClaims, useRestoreRematchClaim } from './hooks';
import { debateActionAnalyticsAttributes } from './matchmaking/hub-analytics';
import type { RematchPanelContext } from './rematch-panel-context';
import { RematchRequestControl, isRematchClaimRejected } from './rematch-request-control';

export function RematchClaimEndSlot({
  context,
  claimId,
  spaceId,
  enabled = true,
  variant,
  className,
}: {
  context: RematchPanelContext;
  claimId: string;
  spaceId: string;
  enabled?: boolean;
  variant?: 'inline' | 'block';
  className?: string;
}) {
  const { sessionId, session, currentUserId, opponentPresent, canPublishDebateIn, createRequest } = context;
  const claimIds = React.useMemo(() => [claimId], [claimId]);
  const { spacesById, isLoading: isSpaceLoading } = useSpacesByIds([spaceId], enabled);
  const space = [...spacesById].find(([id]) => idEquals(id, spaceId))?.[1];
  const { data } = useDebateRematchClaims(sessionId, claimIds, enabled);
  const indexing = useEntityResponseIndexingSnapshot({ entityId: claimId, spaceId, responseKind: CLAIM_RESPONSE_KIND });
  const row = data?.claims.find(
    row => idEquals(row.claim.claim_entity_id, claimId) && idEquals(row.claim.space_id, spaceId)
  );
  const opponent = session?.participants.find(person => currentUserId && !idEquals(person.user_id, currentUserId));
  const remotePosition =
    row?.participants.find(person => opponent && idEquals(person.user_id, opponent.user_id))?.position ?? null;
  const chatPosition =
    row?.viewer_position !== undefined
      ? row.viewer_position
      : row?.participants.find(person => currentUserId && idEquals(person.user_id, currentUserId))?.position;
  const pendingResponse = indexing.pending?.expectedResponse;
  // The session confirms rematch eligibility; only an in-flight local response takes precedence.
  const localPosition =
    pendingResponse !== undefined
      ? pendingResponse === null
        ? null
        : pendingResponse === 'positive'
      : (chatPosition ?? null);
  const rejected = isRematchClaimRejected(session, claimId, row?.recently_rejected);
  const restore = useRestoreRematchClaim();
  const isCurrentRequest = Boolean(
    createRequest.variables &&
    idEquals(createRequest.variables.claim_id, claimId) &&
    idEquals(createRequest.variables.source_space_id, spaceId)
  );
  const error =
    isCurrentRequest && createRequest.error instanceof Error
      ? debatesErrorMessage(createRequest.error)
      : // Only while the claim is still rejected: once it isn't, the button that would retry is gone
        // and the refusal no longer describes anything on screen.
        rejected && restore.error instanceof Error
        ? debatesErrorMessage(restore.error)
        : null;

  if (
    !enabled ||
    !currentUserId ||
    !session ||
    !session.participants.some(person => idEquals(person.user_id, currentUserId)) ||
    !row ||
    isSpaceLoading ||
    !space ||
    !isDebatePublishableSpace(space) ||
    !canPublishDebateIn(spaceId) ||
    data?.excluded_claim_ids.some(id => idEquals(id, claimId))
  )
    return null;
  return (
    <RematchRequestControl
      session={session}
      claimId={claimId}
      spaceId={spaceId}
      chatPosition={chatPosition}
      localPosition={localPosition}
      remotePosition={remotePosition}
      opponentPresent={opponentPresent}
      indexingDelayed={indexing.status === 'delayed'}
      busy={createRequest.isPending}
      recentlyRejected={rejected}
      onRestore={rejectedClaimId => restore.mutate({ sessionId, claimId: rejectedClaimId })}
      restoring={restore.isPending}
      previouslyDebated={row.previously_debated}
      onRequest={() => {
        createRequest.mutate({ source_space_id: spaceId, claim_id: claimId, format_id: defaultDebateFormatId });
      }}
      isSending={createRequest.isPending && isCurrentRequest}
      requestError={error}
      variant={variant}
      className={className}
      // The claim's side panel, opened from the picker or the room.
      analytics={debateActionAnalyticsAttributes('rematch', 'Panel request debate')}
    />
  );
}
