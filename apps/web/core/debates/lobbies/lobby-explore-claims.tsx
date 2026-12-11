'use client';

import * as React from 'react';

import { useNearViewport } from '~/core/hooks/use-near-viewport';
import { responsePositionLabel } from '~/core/responses/entity-response';

import type { DebateLobbyClaim, MatchmakingClaim } from '../api';
import { claimRowKey } from '../matchmaking/claim-row-key';
import { type ClaimCardDefaults, ClaimsTab } from '../matchmaking/claims-tab';
import { HubFilterMenu } from '../matchmaking/hub-filter-menu';
import { useHubScrollSelector } from '../matchmaking/hub-scroll';
import { INACTIVE_AGENDA_FILTER, useAgendaClaimFilterContext } from '../todays-claims/agenda-claim-filter';
import { useLobbyCardRoomRows } from './lobby-card-room-rows';
import { LOBBY_CLAIMS_CONTROLS_TOP_CLASS } from './lobby-claims-sticky';
import { exploreRoomClaimBatches, useNearExploreBatches } from './lobby-explore-claims-hooks';
import { LobbyClaimHostMenu, LobbyExploreHighlights } from './lobby-highlights';
import { useLobbyHighlights } from './lobby-highlights-hooks';
import { LobbyClaimRequest, lobbyRoomClaimFrom } from './lobby-room-claims';
import {
  type LobbyRoomClaim,
  LobbyRoomClaimCard,
  type LobbyRoomOffer,
  type LobbyRoomSide,
} from './lobby-room-claims-list';
import type { LobbyPageView } from './lobby-view';

export const LOBBY_EXPLORE_SCOPE_COPY = { agenda: 'Agenda', all: 'All claims' } as const;

type LobbyExploreScope = keyof typeof LOBBY_EXPLORE_SCOPE_COPY;

const SCOPE_OPTIONS = (['agenda', 'all'] as const).map(value => ({
  value,
  label: LOBBY_EXPLORE_SCOPE_COPY[value],
  analyticsLabel: value === 'all' ? 'Lobby claims scope all' : 'Lobby claims scope agenda',
}));

/**
 * The lobby's "Explore" claims tab: the debates panel's claim browser, with each card drawn as an
 * "In this room" card so its request is lobby-scoped and its faces are the room's. The hosts'
 * highlights sit above the list while nothing narrows it (GEO-3995).
 */
export function LobbyExploreClaims({ lobby }: { lobby: LobbyPageView }) {
  const [batches, setBatches] = React.useState<string[][]>([]);
  const onVisibleClaims = React.useCallback((entries: MatchmakingClaim[]) => {
    const next = exploreRoomClaimBatches(entries);
    setBatches(current => (sameBatches(current, next) ? current : next));
  }, []);
  const renderRoomCard = useLobbyRoomCardRenderer(lobby, batches);
  // GEO-3775: agenda claims only when the lobby is; the room provides the filter.
  const agendaFilter = useAgendaClaimFilterContext();
  // GEO-3995: hosts and co-hosts can search every claim, to bring one in. Only while hosting (inside,
  // not stepped out), and back to the agenda whenever that ends.
  const scopeOffered = lobby.viewer.hosting && agendaFilter.active;
  const [pickedScope, setScope] = React.useState<LobbyExploreScope>('agenda');
  React.useEffect(() => {
    if (!scopeOffered) setScope('agenda');
  }, [scopeOffered]);
  const scope = scopeOffered ? pickedScope : 'agenda';
  const renderClaim = React.useCallback(
    (entry: MatchmakingClaim, card: ClaimCardDefaults) => renderRoomCard(entry, card.answersReady),
    [renderRoomCard]
  );
  const notice = React.useCallback(
    (_listHasRows: boolean, narrowed: boolean) => (narrowed ? null : <LobbyExploreHighlights lobby={lobby} />),
    [lobby]
  );

  // The tab pads its own controls and list, inside the claims pane's padding. They pin under the
  // claims area's pinned tab row; see `lobby-claims-sticky`.
  return (
    <div className="-mx-4">
      <ClaimsTab
        variant="lobbyExplore"
        agendaFilter={scope === 'all' ? INACTIVE_AGENDA_FILTER : agendaFilter}
        renderClaim={renderClaim}
        onVisibleClaims={onVisibleClaims}
        stickyTopClassName={LOBBY_CLAIMS_CONTROLS_TOP_CLASS}
        notice={notice}
        scopePicker={
          scopeOffered ? (
            <HubFilterMenu
              label={LOBBY_EXPLORE_SCOPE_COPY[scope]}
              analytics={{ name: 'Lobby claims scope', surface: 'hub' }}
              options={SCOPE_OPTIONS}
              value={scope}
              onChange={setScope}
            />
          ) : null
        }
      />
    </div>
  );
}

/**
 * Draws a graph-sourced claim as an "In this room" card: lobby-scoped request, the room's faces,
 * the host menu. The room's sides are read only for the `batches` holding a card near the viewport.
 * Shared by Explore and the claim list tabs (GEO-3274), which list claims the same way.
 */
export function useLobbyRoomCardRenderer(lobby: LobbyPageView, batches: string[][]) {
  const lobbyId = lobby.lobby_id;
  const { active, onNear } = useNearExploreBatches(batches);
  const roomRows = useLobbyCardRoomRows(lobbyId, active);
  const { data: highlights } = useLobbyHighlights(lobbyId);
  const hosting = lobby.viewer.hosting;

  const renderOffer = React.useCallback(
    (offer: LobbyRoomOffer) => <LobbyClaimRequest lobbyId={lobbyId} offer={offer} />,
    [lobbyId]
  );
  // Every card, a claim geo-chat has no row for included: adding it makes the row (GEO-3995).
  const renderMenu = React.useCallback(
    (entry: LobbyRoomClaim) => <LobbyClaimHostMenu lobbyId={lobbyId} claim={entry.claim} state={highlights} />,
    [highlights, lobbyId]
  );

  return React.useCallback(
    (entry: MatchmakingClaim, answersReady: boolean) => (
      <NearViewport claimEntityId={entry.claim.claim_entity_id} onNear={onNear}>
        <LobbyRoomClaimCard
          entry={exploreRoomClaim(entry, roomRows.get(claimRowKey(entry)))}
          answersReady={answersReady}
          renderOffer={renderOffer}
          renderMenu={hosting ? renderMenu : undefined}
        />
      </NearViewport>
    ),
    [hosting, onNear, renderMenu, renderOffer, roomRows]
  );
}

/** Reports whether its card is near the viewport, both ways, so far-off batches stop being read. */
function NearViewport({
  claimEntityId,
  onNear,
  children,
  ref: listRef,
}: {
  claimEntityId: string;
  onNear: (claimEntityId: string, near: boolean) => void;
  children: React.ReactNode;
  /** The list's popLayout measures the row through this. */
  ref?: React.Ref<HTMLDivElement>;
}) {
  const hubScrollSelector = useHubScrollSelector();
  const { ref, nearViewport } = useNearViewport({ sticky: false, rootSelector: hubScrollSelector });
  // Paired, as `onNear` counts cards per id.
  React.useEffect(() => {
    if (!nearViewport) return;
    onNear(claimEntityId, true);
    return () => onNear(claimEntityId, false);
  }, [claimEntityId, nearViewport, onNear]);
  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      ref(node);
      if (typeof listRef === 'function') listRef(node);
      else if (listRef) listRef.current = node;
    },
    [listRef, ref]
  );
  return <div ref={setRef}>{children}</div>;
}

function sameBatches(a: string[][], b: string[][]) {
  return a.length === b.length && a.every((batch, index) => batch.join(',') === b[index]!.join(','));
}

/**
 * An Explore row for the room card. GEO-4009: the pills show only people in the room. Where geo-chat
 * has a room row, the card is the "In this room" card for it (`lobbyRoomClaimFrom`): its sides and
 * the viewer's readiness come from that one row, so the viewer's side and the counts that include
 * them can't disagree. A claim nobody in the room holds (or whose room read hasn't answered) keeps
 * the Explore entry's readiness and gets empty sides, never Geo-wide ones. The entry's id is
 * geo-chat's claim row, which host actions need.
 */
export function exploreRoomClaim(entry: MatchmakingClaim, roomRow: DebateLobbyClaim | undefined): LobbyRoomClaim {
  if (roomRow) {
    return {
      ...lobbyRoomClaimFrom(roomRow),
      claim: { ...entry.claim, id: roomRow.claim.id },
      activeDebate: entry.active_debate,
      roomSides: roomRow.positions.map(roomSide),
    };
  }
  return {
    claim: entry.claim,
    readiness: entry,
    activeDebate: entry.active_debate,
    positions: emptyRoomPositions(entry, entry.viewer_response?.position ?? null),
    roomSides: null,
  };
}

/** Both sides with nobody else in the room on them: just the viewer, on the side they hold. */
function emptyRoomPositions(entry: MatchmakingClaim, viewerSide: boolean | null): LobbyRoomSide[] {
  return [true, false].map(position => {
    const count = position === viewerSide ? 1 : 0;
    return {
      position,
      position_label:
        entry.positions.find(side => side.position === position)?.position_label ?? responsePositionLabel(position),
      total_count: count,
      available_now_count: 0,
      present_count: count,
      participants: [],
      requestable_count: 0,
    };
  });
}

/** One side as the room line counts it: the others in the room, without the viewer. */
function roomSide(side: DebateLobbyClaim['positions'][number]): LobbyRoomSide {
  return {
    position: side.position,
    position_label: side.position_label,
    total_count: side.total_in_room,
    available_now_count: side.requestable_count,
    present_count: side.total_in_room,
    participants: side.participants,
    requestable_count: side.requestable_count,
  };
}

export { hasDebateClaimRow } from './lobby-highlights-state';
