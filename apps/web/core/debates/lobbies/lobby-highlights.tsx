'use client';

import * as React from 'react';

import { responsePositionLabel } from '~/core/responses/entity-response';

import { Ellipsis } from '~/design-system/icons/ellipsis';
import { Text } from '~/design-system/text';

import {
  type DebateClaimSummary,
  type DebateLobbyClaim,
  type DebateLobbyHighlight,
  type DebateLobbyRoomVote,
  GeoChatRequestError,
} from '../api';
import { debateActionAnalyticsAttributes } from '../matchmaking/hub-analytics';
import { HubPillButton } from '../matchmaking/hub-pill-button';
import { useLobbyBeforeOpen } from './lobby-before-open';
import { roomRowFor, useLobbyClaimsRoomRows } from './lobby-card-room-rows';
import { moderationErrorMessage, personName } from './lobby-format';
import { LOBBY_GUEST_COPY } from './lobby-guest';
import { useIsLobbyGuest } from './lobby-guest-hooks';
import { HighlightGrip } from './lobby-highlight-grip';
import {
  useAddLobbyHighlight,
  useEndLobbyRoomVote,
  useLobbyHighlights,
  useMoveLobbyHighlight,
  useRoomVoteHint,
  useSetLobbyHighlight,
  useStartLobbyRoomVote,
} from './lobby-highlights-hooks';
import {
  type LobbyHighlightMove,
  type LobbyHighlightsState,
  applyLobbyHighlightMoves,
  findLobbyHighlight,
  hasDebateClaimRow,
  highlightedClaimIds,
  isSameLobbyClaim,
  listedHighlights,
  viewerRoomVotePosition,
} from './lobby-highlights-state';
import { LobbyPopup, LobbyPopupMenuRow } from './lobby-popup';
import { LobbyClaimRequest, LobbyRoomClaims, lobbyRoomClaimFrom } from './lobby-room-claims';
import { type LobbyRoomClaim, LobbyRoomClaimsList, type LobbyRoomOffer } from './lobby-room-claims-list';
import type { LobbyPageView } from './lobby-view';

export const LOBBY_HIGHLIGHTS_COPY = {
  highlight: 'Highlight at the top for everyone',
  removeHighlight: 'Remove highlight',
  askRoom: 'Ask the room to vote',
  endVote: 'End vote',
  noVotes: 'Nobody has voted yet',
  limit: 'You’ve added the most claims a lobby can hold. Remove one first.',
  addFailed: 'Couldn’t add this claim. Try again.',
  showAll: (count: number) => `Show all ${count}`,
} as const;

/** GEO-3995: how many highlights stand above Explore before "Show all N". */
export const EXPLORE_HIGHLIGHTS_SHOWN = 5;

/**
 * "In this room" with the hosts' highlights first (GEO-3135). Highlighted claims leave the list
 * below, and the voted claim shows in the room vote card instead.
 */
export function LobbyRoomClaimsWithHighlights({ lobby, onExplore }: { lobby: LobbyPageView; onExplore?: () => void }) {
  const { data: state } = useLobbyHighlights(lobby.lobby_id);
  const hosting = lobby.viewer.hosting;
  const excludeClaimIds = React.useMemo(() => highlightedClaimIds(state), [state]);
  const { moves, onMove, error: moveError } = useHighlightMoves(lobby.lobby_id);
  // The hosts' picks, on an agenda or not (GEO-3995), in their order with this host's own moves laid
  // over until geo-chat has them; still left out of the list below.
  const highlighted = applyLobbyHighlightMoves(listedHighlights(state), moves);

  const renderMenu = React.useCallback(
    (entry: LobbyRoomClaim) => <LobbyClaimHostMenu lobbyId={lobby.lobby_id} claim={entry.claim} state={state} />,
    [lobby.lobby_id, state]
  );

  return (
    <div className="flex flex-col gap-2">
      {hosting && moveError ? (
        <Text as="p" variant="footnote" color="red-01" className="px-1">
          {lobbyHighlightErrorMessage(moveError)}
        </Text>
      ) : null}
      {highlighted.length > 0 ? (
        <LobbyHighlightedClaims
          lobby={lobby}
          highlights={highlighted}
          renderMenu={hosting ? renderMenu : undefined}
          onMove={hosting ? onMove : undefined}
        />
      ) : null}
      <LobbyRoomClaims
        lobby={lobby}
        excludeClaimIds={excludeClaimIds}
        onExplore={onExplore}
        renderMenu={hosting ? renderMenu : undefined}
      />
    </div>
  );
}

/** How long a refused drag's error stays above the Highlighted list (GEO-3995). */
export const MOVE_ERROR_MS = 6_000;

/**
 * A host's drags, sent one by one as anchored moves (GEO-3995). Each stays laid over the list until
 * geo-chat answers it: a success stores the answer first, so the list never shows the old order in
 * between; a refusal drops it, reads the highlights again and says why.
 */
function useHighlightMoves(lobbyId: string) {
  const move = useMoveLobbyHighlight(lobbyId);
  const send = move.mutateAsync;
  const [moves, setMoves] = React.useState<(LobbyHighlightMove & { key: number })[]>([]);
  const [error, setError] = React.useState<unknown>(null);
  const nextKey = React.useRef(0);

  const onMove = React.useCallback(
    (next: LobbyHighlightMove) => {
      const key = nextKey.current++;
      setError(null);
      setMoves(current => [...current, { ...next, key }]);
      send(next)
        .catch((failure: unknown) => setError(failure))
        .finally(() => setMoves(current => current.filter(pending => pending.key !== key)));
    },
    [send]
  );
  // The refusal's refetch puts the list right within a moment, so the line says why for a few seconds
  // and goes, rather than standing over a correct list until the next drag.
  React.useEffect(() => {
    if (error === null) return;
    const timeout = setTimeout(() => setError(null), MOVE_ERROR_MS);
    return () => clearTimeout(timeout);
  }, [error]);
  return { moves, onMove, error };
}

/**
 * GEO-3995. The hosts' highlights above Explore's list, in their order, for everyone: the first
 * `EXPLORE_HIGHLIGHTS_SHOWN`, then "Show all N". Explore's own list below is left as it is, so a
 * highlighted claim can show in both. Hosts get the claim menu; reordering lives in "In this room".
 */
export function LobbyExploreHighlights({ lobby }: { lobby: LobbyPageView }) {
  const { data: state } = useLobbyHighlights(lobby.lobby_id);
  const [expanded, setExpanded] = React.useState(false);
  const highlighted = listedHighlights(state);
  const renderMenu = React.useCallback(
    (entry: LobbyRoomClaim) => <LobbyClaimHostMenu lobbyId={lobby.lobby_id} claim={entry.claim} state={state} />,
    [lobby.lobby_id, state]
  );
  if (highlighted.length === 0) return null;
  const collapsed = !expanded && highlighted.length > EXPLORE_HIGHLIGHTS_SHOWN;

  return (
    <div className="flex flex-col gap-2" data-testid="lobby-explore-highlights">
      <LobbyHighlightedClaims
        lobby={lobby}
        listId="lobby_explore_highlighted"
        highlights={collapsed ? highlighted.slice(0, EXPLORE_HIGHLIGHTS_SHOWN) : highlighted}
        renderMenu={lobby.viewer.hosting ? renderMenu : undefined}
      />
      {collapsed ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          {...debateActionAnalyticsAttributes('hub', 'Lobby show all highlights')}
          className="inline-flex h-7 shrink-0 items-center justify-center self-center rounded-full border border-grey-02 px-3 text-metadata whitespace-nowrap text-text transition-colors hover:bg-grey-01"
        >
          {LOBBY_HIGHLIGHTS_COPY.showAll(highlighted.length)}
        </button>
      ) : null}
    </div>
  );
}

function LobbyHighlightedClaims({
  lobby,
  highlights,
  renderMenu,
  onMove,
  listId = 'lobby_highlighted',
}: {
  lobby: LobbyPageView;
  highlights: readonly DebateLobbyHighlight[];
  renderMenu?: (entry: LobbyRoomClaim) => React.ReactNode;
  /** Hosts in "In this room": reorder by the grip on each row. */
  onMove?: (move: LobbyHighlightMove) => void;
  listId?: React.ComponentProps<typeof LobbyRoomClaimsList>['listId'];
}) {
  // While a drag is on, the rows hold still: a state arriving mid-drag waits for the drop. Only while
  // the list can be sorted: losing hosting mid-drag unmounts the drag without a drop or a cancel.
  const [held, setHeld] = React.useState<readonly DebateLobbyHighlight[] | null>(null);
  const canSort = onMove !== undefined;
  React.useEffect(() => {
    if (!canSort) setHeld(null);
  }, [canSort]);
  const shown = (canSort ? held : null) ?? highlights;
  const roomRows = useHighlightRoomRows(lobby.lobby_id);
  const entries = shown.map(highlight => lobbyClaimEntry(highlight.claim, roomRowFor(roomRows, highlight.claim)));
  const byClaimId = new Map(shown.map(highlight => [highlight.claim.id, highlight]));
  const renderOffer = React.useCallback(
    (offer: LobbyRoomOffer) => <LobbyClaimRequest lobbyId={lobby.lobby_id} offer={offer} />,
    [lobby.lobby_id]
  );
  // dnd-kit arrives only for a host whose list can be sorted; until then the rows draw as a plain list.
  const dnd = useSortableHighlightsModule(canSort && shown.length > 1);
  const ids = shown.map(highlight => highlight.claim.id);
  // A drop goes out only while the dragged highlight is still there: the PUT adds a claim that isn't,
  // so a drop after another host removed it would bring it back.
  const moveIfStillHighlighted = (move: LobbyHighlightMove) => {
    if (highlights.some(highlight => highlight.claim.id === move.claimId)) onMove?.(move);
  };

  return (
    <section aria-label="Highlighted claims" data-testid="lobby-highlighted-claims">
      <LobbyRoomClaimsList
        listId={listId}
        claims={entries}
        renderOffer={renderOffer}
        renderMenu={renderMenu}
        renderHeader={entry => <HighlightedBy highlight={byClaimId.get(entry.claim.id)} />}
        container={
          dnd
            ? rows => (
                <dnd.SortableHighlights
                  ids={ids}
                  onMove={moveIfStillHighlighted}
                  onDragStart={() => setHeld(highlights)}
                  onDragDone={() => setHeld(null)}
                >
                  {rows}
                </dnd.SortableHighlights>
              )
            : undefined
        }
        wrapRow={
          dnd
            ? (entry, row) => <dnd.SortableHighlightRow id={entry.claim.id}>{row}</dnd.SortableHighlightRow>
            : undefined
        }
      />
    </section>
  );
}

type SortableHighlightsModule = typeof import('./lobby-highlights-sortable');
let sortableHighlightsModule: Promise<SortableHighlightsModule> | null = null;

/**
 * The sortable list's module once `enabled`, else `null`. Loaded on demand so dnd-kit stays out of
 * the room page for everyone but a host with rows to reorder; one load per page.
 */
function useSortableHighlightsModule(enabled: boolean): SortableHighlightsModule | null {
  const [loaded, setLoaded] = React.useState<SortableHighlightsModule | null>(null);
  React.useEffect(() => {
    if (!enabled || loaded) return;
    let live = true;
    sortableHighlightsModule ??= import('./lobby-highlights-sortable');
    sortableHighlightsModule.then(
      module => {
        if (live) setLoaded(module);
      },
      () => {
        // A failed chunk leaves the plain list; the next mount tries again.
        sortableHighlightsModule = null;
      }
    );
    return () => {
      live = false;
    };
  }, [enabled, loaded]);
  return enabled ? loaded : null;
}

/**
 * The room's rows for every highlight and the voted claim, from one read shared by the Highlighted
 * list, the block above Explore and the vote card, so all three key it the same way.
 */
function useHighlightRoomRows(lobbyId: string) {
  const { data: state } = useLobbyHighlights(lobbyId);
  const claims = React.useMemo(
    () => [
      ...(state?.highlights ?? []).map(highlight => highlight.claim),
      ...(state?.room_vote ? [state.room_vote.claim] : []),
    ],
    [state?.highlights, state?.room_vote]
  );
  return useLobbyClaimsRoomRows(lobbyId, claims);
}

function HighlightedBy({ highlight }: { highlight: DebateLobbyHighlight | undefined }) {
  if (!highlight) return null;
  return (
    <div className="mb-2 flex items-center gap-1.5 text-footnoteMedium text-purple" data-testid="lobby-highlighted-by">
      <HighlightGrip />
      <PinIcon />
      {highlight.highlighted_by ? `Highlighted by ${personName(highlight.highlighted_by)}` : 'Highlighted'}
    </div>
  );
}

/**
 * The running room vote, above the claims for everyone in the lobby. Agree and Disagree are the
 * claim card's own, so a vote is the viewer's normal position; the tally counts the room.
 */
export function LobbyRoomVote({ lobby }: { lobby: LobbyPageView }) {
  const { data: state } = useLobbyHighlights(lobby.lobby_id);
  // Any claim a host put to the room, on an agenda or not (GEO-3995).
  const vote = state?.room_vote ?? null;
  useRoomVoteHint(lobby.lobby_id, vote, lobby.viewer.connected);
  if (!vote) return null;
  return <RoomVoteCard lobby={lobby} vote={vote} state={state} />;
}

function RoomVoteCard({
  lobby,
  vote,
  state,
}: {
  lobby: LobbyPageView;
  vote: DebateLobbyRoomVote;
  state: LobbyHighlightsState | undefined;
}) {
  const roomRows = useHighlightRoomRows(lobby.lobby_id);
  const endVote = useEndLobbyRoomVote(lobby.lobby_id);
  const guest = useIsLobbyGuest();
  const entry = lobbyClaimEntry(vote.claim, roomRowFor(roomRows, vote.claim), viewerRoomVotePosition(state));
  const renderOffer = React.useCallback(
    (offer: LobbyRoomOffer) => <LobbyClaimRequest lobbyId={lobby.lobby_id} offer={offer} />,
    [lobby.lobby_id]
  );

  return (
    <section
      aria-label="Room vote"
      className="flex flex-col gap-2 rounded-xl bg-ctaTertiary p-2"
      data-testid="lobby-room-vote"
    >
      <div className="flex items-center gap-2 px-1 pt-0.5">
        <Text as="p" variant="metadataMedium" className="min-w-0 flex-1 text-ctaPrimary" ellipsize>
          {vote.started_by ? `Room vote · started by ${personName(vote.started_by)}` : 'Room vote'}
        </Text>
        {lobby.viewer.hosting ? (
          <HubPillButton
            analyticsLabel="Lobby end room vote"
            pending={endVote.isPending}
            onClick={() => endVote.mutate(vote.vote_id)}
          >
            {LOBBY_HIGHLIGHTS_COPY.endVote}
          </HubPillButton>
        ) : null}
      </div>
      {endVote.isError ? (
        <Text as="p" variant="footnote" color="red-01" className="px-1">
          {moderationErrorMessage(endVote.error)}
        </Text>
      ) : null}
      <LobbyRoomClaimsList listId="lobby_room_vote" claims={[entry]} renderOffer={renderOffer} />
      <RoomVoteTally tally={vote.tally} />
      {guest ? (
        <Text as="p" variant="footnote" color="grey-04" className="px-1 pb-0.5">
          {LOBBY_GUEST_COPY.voteNeedsAccount}
        </Text>
      ) : null}
    </section>
  );
}

export function RoomVoteTally({ tally }: { tally: DebateLobbyRoomVote['tally'] }) {
  const voted = tally.agree + tally.disagree;
  const agreeShare = voted === 0 ? 0 : Math.round((tally.agree / voted) * 100);

  return (
    <div className="flex items-center gap-2 px-1 pb-0.5" data-testid="lobby-room-vote-tally">
      <Text as="span" variant="metadataMedium" className="shrink-0">
        {voted === 0 ? LOBBY_HIGHLIGHTS_COPY.noVotes : `${tally.agree} of ${voted} in the room agree`}
      </Text>
      <span className="flex h-0.5 min-w-6 flex-1 overflow-hidden rounded-full bg-grey-02" aria-hidden>
        {voted > 0 ? (
          <>
            <span className="block bg-green" style={{ width: `${agreeShare}%` }} />
            <span className="block bg-red-01" style={{ width: `${100 - agreeShare}%` }} />
          </>
        ) : null}
      </span>
      <Text as="span" variant="footnote" color="grey-04" className="shrink-0">
        {voted} of {tally.eligible} voted
      </Text>
    </div>
  );
}

/** Highlight and room vote controls on one claim. Rendered for hosts only. */
export function LobbyClaimHostMenu({
  lobbyId,
  claim,
  state,
}: {
  lobbyId: string;
  claim: DebateClaimSummary;
  state: LobbyHighlightsState | undefined;
}) {
  const [open, setOpen] = React.useState(false);

  return (
    <LobbyPopup
      open={open}
      onOpenChange={setOpen}
      title="Claim options"
      trigger={
        <button
          type="button"
          aria-label="Claim options"
          {...debateActionAnalyticsAttributes('hub', 'Lobby claim options', 'open_lobby_claim_options')}
          className="flex h-5 w-7 shrink-0 items-center justify-center rounded-full bg-grey-01 text-grey-04 transition-colors hover:text-text"
        >
          <Ellipsis />
        </button>
      }
    >
      <LobbyClaimHostActions lobbyId={lobbyId} claim={claim} state={state} onDone={() => setOpen(false)} />
    </LobbyPopup>
  );
}

export function LobbyClaimHostActions({
  lobbyId,
  claim,
  state,
  onDone,
}: {
  lobbyId: string;
  claim: DebateClaimSummary;
  state: LobbyHighlightsState | undefined;
  onDone?: () => void;
}) {
  const setHighlight = useSetLobbyHighlight(lobbyId);
  const addHighlight = useAddLobbyHighlight(lobbyId);
  const startVote = useStartLobbyRoomVote(lobbyId);
  // The running vote this one would end, once the host is asked to confirm.
  const [replacing, setReplacing] = React.useState<string | null>(null);
  // GEO-3995: matched by graph id too, so a card with no row yet knows its claim once it's added.
  const highlight = findLobbyHighlight(state, claim);
  const highlighted = highlight !== undefined;
  // The claim row the row endpoints take: the highlight's own, else the card's when it has one.
  const rowId = highlight?.claim.id ?? (hasDebateClaimRow(claim) ? claim.id : null);
  const running = state?.room_vote ?? null;
  const votingOnThis = running !== null && isSameLobbyClaim(running.claim, claim);
  // A host in before it opens (GEO-4010) sets up highlights; a room vote waits for a room to ask.
  const beforeOpen = useLobbyBeforeOpen() !== null;
  const pending = setHighlight.isPending || addHighlight.isPending || startVote.isPending;
  const error = setHighlight.error ?? addHighlight.error ?? startVote.error;
  const errorMessage =
    error && error === addHighlight.error ? lobbyHighlightAddErrorMessage(error) : lobbyHighlightErrorMessage(error);

  /** Adds a claim geo-chat has no row for, by its graph ids; the answer names the row. */
  const addByGraphId = () =>
    addHighlight.mutateAsync({ spaceId: claim.space_id, claimEntityId: claim.claim_entity_id });

  const toggleHighlight = () => {
    if (highlight) {
      setHighlight.mutate({ claimId: highlight.claim.id, highlighted: false }, { onSuccess: () => onDone?.() });
    } else if (rowId) {
      setHighlight.mutate({ claimId: rowId, highlighted: true }, { onSuccess: () => onDone?.() });
    } else {
      addByGraphId().then(
        () => onDone?.(),
        // Shown from the mutation's error.
        () => {}
      );
    }
  };

  const start = async (replace: boolean) => {
    let claimId = rowId;
    if (!claimId) {
      // Two requests: the add lands first, so a refused vote still leaves the claim highlighted,
      // and the menu then says so ("Remove highlight") alongside the vote's error.
      try {
        claimId = (await addByGraphId()).debate_claim_id;
      } catch {
        return;
      }
    }
    startVote.mutate(
      { claimId, replace },
      {
        onSuccess: () => onDone?.(),
        onError: failure => {
          // Another host started a vote this page had not heard of yet.
          if (failure instanceof GeoChatRequestError && failure.code === 'lobby_room_vote_running') {
            const runningClaimId = failure.details?.debate_claim_id;
            setReplacing(runningClaimName(state, typeof runningClaimId === 'string' ? runningClaimId : null));
            startVote.reset();
          }
        },
      }
    );
  };

  return (
    <div className="flex flex-col" role="group" aria-label="Claim options" data-testid="lobby-claim-host-actions">
      <Text as="p" variant="footnote" color="grey-04" className="px-3 pt-2 pb-1">
        Host controls
      </Text>
      {replacing !== null ? (
        <div className="flex flex-col gap-2 px-3 py-2">
          <Text as="p" variant="metadata">
            End the vote on “{replacing}” and start this one?
          </Text>
          <div className="flex flex-wrap gap-2">
            <HubPillButton
              variant="primary"
              analyticsLabel="Lobby replace room vote confirm"
              pending={addHighlight.isPending || startVote.isPending}
              onClick={() => void start(true)}
            >
              End and start
            </HubPillButton>
            <HubPillButton
              analyticsLabel="Lobby replace room vote cancel"
              onClick={() => {
                setReplacing(null);
                startVote.reset();
              }}
            >
              Cancel
            </HubPillButton>
          </div>
        </div>
      ) : (
        <>
          <LobbyPopupMenuRow
            analyticsIntent="moderate_lobby_claim"
            analyticsLabel={highlighted ? 'Lobby remove highlight' : 'Lobby highlight claim'}
            disabled={pending}
            onClick={toggleHighlight}
          >
            {highlighted ? LOBBY_HIGHLIGHTS_COPY.removeHighlight : LOBBY_HIGHLIGHTS_COPY.highlight}
          </LobbyPopupMenuRow>
          {votingOnThis || beforeOpen ? null : (
            <LobbyPopupMenuRow
              analyticsIntent="moderate_lobby_claim"
              analyticsLabel="Lobby ask room to vote"
              disabled={pending}
              onClick={() => (running ? setReplacing(running.claim.claim) : void start(false))}
            >
              {LOBBY_HIGHLIGHTS_COPY.askRoom}
            </LobbyPopupMenuRow>
          )}
        </>
      )}
      {error ? (
        <Text as="p" variant="footnote" color="red-01" className="px-3 pb-2">
          {errorMessage}
        </Text>
      ) : null}
    </div>
  );
}

function runningClaimName(state: LobbyHighlightsState | undefined, claimId: string | null) {
  const known =
    state?.room_vote?.claim.id === claimId
      ? state.room_vote.claim
      : state?.highlights.find(highlight => highlight.claim.id === claimId)?.claim;
  return known?.claim ?? 'the current claim';
}

/** A refused highlight or vote action, in the host's terms. */
export function lobbyHighlightErrorMessage(error: unknown) {
  if (error instanceof GeoChatRequestError) {
    switch (error.code) {
      case 'lobby_highlight_limit':
        return LOBBY_HIGHLIGHTS_COPY.limit;
      // GEO-3995: adding by graph id. Only a failed graph read is worth another try.
      case 'claim_lookup_failed':
      case 'claim_response_resolution_not_configured':
        return LOBBY_HIGHLIGHTS_COPY.addFailed;
      case 'debate_claim_not_found':
      case 'debate_claim_unavailable':
      case 'claim_not_found':
      case 'claim_not_in_space':
      case 'claim_not_supported':
      case 'invalid_claim_snapshot':
      case 'topic_not_highlightable':
      case 'space_not_found':
        return 'This claim can’t be highlighted.';
      case 'lobby_room_vote_not_found':
      case 'lobby_room_vote_ended':
        return 'That vote has already ended.';
    }
  }
  return moderationErrorMessage(error);
}

/**
 * A refused add by graph id (GEO-3995). A geo-chat from before #408 (a rollback) has no POST route and
 * answers 404/405 with no code: that is a failed add worth another try, not a moderation error.
 */
export function lobbyHighlightAddErrorMessage(error: unknown) {
  if (error instanceof GeoChatRequestError && error.code === null && (error.status === 404 || error.status === 405)) {
    return LOBBY_HIGHLIGHTS_COPY.addFailed;
  }
  return lobbyHighlightErrorMessage(error);
}

/**
 * A claim as the list draws it: from the room's row when someone in the room holds a side,
 * otherwise with empty sides and the viewer's side, where known.
 */
export function lobbyClaimEntry(
  claim: DebateClaimSummary,
  row: DebateLobbyClaim | undefined,
  viewerPosition: boolean | null = null
): LobbyRoomClaim {
  if (row) return lobbyRoomClaimFrom(row);
  return {
    claim,
    readiness: {
      response_kind: 'stance',
      viewer_response:
        viewerPosition === null
          ? null
          : { position: viewerPosition, position_label: responsePositionLabel(viewerPosition) },
      viewer_debate_ready: false,
      readiness_disabled_reason: null,
    },
    positions: [true, false].map(position => ({
      position,
      position_label: responsePositionLabel(position),
      total_count: position === viewerPosition ? 1 : 0,
      available_now_count: 0,
      present_count: position === viewerPosition ? 1 : 0,
      participants: [],
      requestable_count: 0,
    })),
  };
}

function PinIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 17v5" />
      <path d="M9 3h6l-1 6 4 4H6l4-4-1-6z" />
    </svg>
  );
}
