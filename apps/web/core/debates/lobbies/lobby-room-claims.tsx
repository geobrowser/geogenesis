'use client';

import * as React from 'react';

import {
  claimRequestBlockedReason,
  debateRequestErrorMessage,
  useLiveOutboundChallenge,
  useLiveOutboundRequest,
  useMissingIntentRecovery,
} from '~/core/claims/browse/use-claim-matchup';

import { type DebateLobbyClaim, dashlessId } from '../api';
import { useDebateActivity } from '../hooks';
import { useCreateDebateRequest, useDebateRequests } from '../matchmaking/hooks';
import { HubMessageNote, HubQueryState } from '../matchmaking/hub-states';
import { RequestDebateControl } from '../request-debate-control';
import { debateRequestGate } from '../request-gate';
import { type AgendaClaimFilter, useAgendaClaimFilterContext } from '../todays-claims/agenda-claim-filter';
import { useLobbyRoomClaims } from './lobby-agenda-claims';
import { useLobbyBeforeOpen } from './lobby-before-open';
import {
  lobbyClaimRequestErrorMessage,
  readinessDisabledMessage,
  useRefreshLobbyClaimsOnRefusal,
} from './lobby-room-claims-hooks';
import {
  type LobbyRoomClaim,
  LobbyRoomClaimsList,
  type LobbyRoomOffer,
  type LobbyRoomSide,
} from './lobby-room-claims-list';
import type { LobbyPageView } from './lobby-view';

export const LOBBY_ROOM_CLAIMS_COPY = {
  empty: 'Nobody here has taken a side on a claim yet.',
  /** Agenda-only (GEO-3775). */
  agendaEmpty: 'Nobody here has taken a side on one of today’s claims yet.',
  recent: 'Nobody here has taken a side yet. These claims were voted on recently.',
} as const;

/**
 * The lobby's "In this room" claims (GEO-3132), in the server's order. `excludeClaimIds` drops rows
 * by `DebateClaimSummary.id`, for a host that shows some of them elsewhere; the list is only empty
 * when the room has no claims, not when all of them are shown elsewhere.
 */
export function LobbyRoomClaims({
  lobby,
  excludeClaimIds,
  onExplore,
  renderMenu,
}: {
  lobby: LobbyPageView;
  excludeClaimIds?: ReadonlySet<string>;
  /** Offered when the list is empty. */
  onExplore?: () => void;
  /** Host controls on each claim. */
  renderMenu?: (entry: LobbyRoomClaim) => React.ReactNode;
}) {
  const query = useLobbyRoomClaims(lobby.lobby_id);
  const agenda: AgendaClaimFilter = useAgendaClaimFilterContext();
  const source = query.data?.source ?? 'room';
  const claims = React.useMemo(
    () =>
      (query.data?.claims ?? []).filter(row => !excludeClaimIds?.has(row.claim.id)).map(row => lobbyRoomClaimFrom(row)),
    [excludeClaimIds, query.data?.claims]
  );

  const renderOffer = React.useCallback(
    (offer: LobbyRoomOffer) => <LobbyClaimRequest lobbyId={lobby.lobby_id} offer={offer} />,
    [lobby.lobby_id]
  );

  return (
    <HubQueryState
      analyticsSurface="hub"
      isLoading={query.isLoading}
      error={query.error}
      failureReason={query.failureReason}
      onRetry={query.refetch}
      isEmpty={(query.data?.claims.length ?? 0) === 0}
      emptyMessage={agenda.active ? LOBBY_ROOM_CLAIMS_COPY.agendaEmpty : LOBBY_ROOM_CLAIMS_COPY.empty}
      emptyAction={onExplore ? { label: 'Explore claims', onClick: onExplore } : undefined}
    >
      {source === 'recent' && claims.length > 0 ? (
        <div className="pb-2">
          <HubMessageNote>{LOBBY_ROOM_CLAIMS_COPY.recent}</HubMessageNote>
        </div>
      ) : null}
      <LobbyRoomClaimsList
        claims={claims}
        renderOffer={renderOffer}
        renderMenu={renderMenu}
        listId="lobby_room_claims"
      />
    </HubQueryState>
  );
}

/**
 * The row as the card reads it. geo-chat leaves the viewer out of `positions`; they are counted
 * back on their own side so the card's optimistic move between sides keeps the totals right.
 */
export function lobbyRoomClaimFrom(row: DebateLobbyClaim): LobbyRoomClaim {
  const viewerSide = row.viewer_response?.position ?? null;
  return {
    claim: row.claim,
    readiness: {
      response_kind: row.response_kind,
      viewer_response: row.viewer_response,
      viewer_debate_ready: row.viewer_debate_ready,
      readiness_disabled_reason: row.readiness_disabled_reason,
    },
    activeDebate: row.active_debate,
    positions: roomPositions(row.positions, viewerSide),
  };
}

/**
 * The room's sides as a card's pills draw them: the others in the room, plus the viewer on the side
 * they hold. GEO-4009: every lobby claim tab draws these, never Geo-wide sides.
 */
function roomPositions(sides: DebateLobbyClaim['positions'], viewerSide: boolean | null): LobbyRoomSide[] {
  return sides.map(side => {
    const total = side.total_in_room + (side.position === viewerSide ? 1 : 0);
    return {
      position: side.position,
      position_label: side.position_label,
      total_count: total,
      available_now_count: side.requestable_count,
      present_count: total,
      participants: side.participants,
      requestable_count: side.requestable_count,
    };
  });
}

/**
 * Request debate, offered only to people in this lobby on the other side, or only to
 * `recipientUserId` when given.
 */
export function LobbyClaimRequest(props: LobbyClaimRequestProps) {
  // A host in before it opens (GEO-4010): geo-chat refuses lobby-scoped requests until then.
  const beforeOpen = useLobbyBeforeOpen() !== null;
  if (beforeOpen) return null;
  return <OpenLobbyClaimRequest {...props} />;
}

type LobbyClaimRequestProps = {
  lobbyId: string;
  offer: LobbyRoomOffer;
  recipientUserId?: string;
  /** Holds the offer disabled rather than unmounting it, so a refusal it just showed stays readable. */
  unavailableReason?: string | null;
};

function OpenLobbyClaimRequest({ lobbyId, offer, recipientUserId, unavailableReason }: LobbyClaimRequestProps) {
  const { claim, readiness } = offer.entry;
  const { data: activity } = useDebateActivity(true);
  const { data: requests } = useDebateRequests(true);
  // Past its expiry, not "withdraw it", though geo-chat has not said it ended yet.
  const outbound = useLiveOutboundRequest(activity, requests);
  const outboundChallenge = useLiveOutboundChallenge(activity);
  const createRequest = useCreateDebateRequest();
  const recoverFromMissingIntent = useMissingIntentRecovery({
    claimId: claim.claim_entity_id,
    spaceId: claim.space_id,
    viewerPosition: offer.viewerPosition,
    indexedViewerPosition: offer.indexedPosition,
  });
  const refreshOnRefusal = useRefreshLobbyClaimsOnRefusal(lobbyId);

  // A request is checked against a ready readiness row, so only a ready side counts as geo-chat's.
  const gate = debateRequestGate({
    chatPosition: readiness.viewer_debate_ready ? (readiness.viewer_response?.position ?? null) : null,
    localPosition: offer.viewerPosition,
    opponentReady: true,
    indexingDelayed: offer.indexingDelayed,
  });
  // Only while the side on screen is geo-chat's (a newer vote clears the reason once it lands), and
  // not for a withdrawn row the chain holds a side on again, which the card's backfill repairs.
  const reason = readiness.readiness_disabled_reason;
  const repairing = reason === 'claim_response_withdrawn' && offer.indexedPosition !== null;
  const readinessBlock =
    readiness.viewer_response?.position === offer.viewerPosition && !repairing
      ? readinessDisabledMessage(reason)
      : null;
  const blockedReason =
    claimRequestBlockedReason(activity, outbound, outboundChallenge) ??
    readinessBlock ??
    unavailableReason ??
    undefined;

  return (
    <RequestDebateControl
      onRequest={() =>
        createRequest.mutate(
          {
            space_id: claim.space_id,
            claim_entity_id: claim.claim_entity_id,
            lobby_id: dashlessId(lobbyId),
            ...(recipientUserId ? { recipient_user_id: dashlessId(recipientUserId) } : {}),
          },
          {
            onError: error => {
              recoverFromMissingIntent(error);
              refreshOnRefusal(error);
            },
          }
        )
      }
      disabled={Boolean(blockedReason) || !gate.canRequest}
      blockedReason={blockedReason}
      isRequesting={createRequest.isPending}
      pending={!readinessBlock && gate.pending}
      pendingLabel={gate.pendingLabel}
      requestError={
        lobbyClaimRequestErrorMessage(createRequest.error) ??
        debateRequestErrorMessage(createRequest.error, offer.viewerPosition)
      }
    />
  );
}
