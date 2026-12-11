'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { useEntityResponseIndexingSnapshot } from '~/core/hooks/use-entity-vote';
import { CLAIM_RESPONSE_KIND } from '~/core/responses/entity-response';
import { normId } from '~/core/utils/norm-id';

import {
  type DebateLobbyGuestView,
  type DebateLobbyHighlights,
  type DebateLobbyRoomVote,
  addDebateLobbyHighlight,
  dashlessId,
  endDebateLobbyRoomVote,
  getDebateLobbyHighlights,
  setDebateLobbyHighlight,
  setDebateLobbyRoomVoteHint,
  startDebateLobbyRoomVote,
} from '../api';
import { debateQueryKeys, debateQueryNetworkOptions, useGeoChatAuth } from '../hooks';
import { viewerReadRetryOptions } from '../matchmaking/hooks';
import { lobbyRoomVoteSeen, lobbyRoomVoteStarted } from './lobby-analytics';
import { useDebateLobbyGuestView, useIsLobbyGuest } from './lobby-guest-hooks';
import {
  type LobbyHighlightMove,
  type LobbyHighlightsState,
  createRoomVoteHintSender,
  lobbyHighlightsFromResponse,
  roomVoteHintAction,
  settleFetchedLobbyHighlights,
  withLobbyHighlights,
} from './lobby-highlights-state';

/**
 * The lobby's highlights and room vote (GEO-3135). Fetched on mount and on gateway reconnect;
 * `debate.lobby_highlights_changed` replaces it in between. A failed GET retries: with no running
 * vote, nothing else would bring the highlights back.
 */
const guestHighlights = (view: DebateLobbyGuestView): LobbyHighlightsState | undefined =>
  view.highlights
    ? lobbyHighlightsFromResponse({ ...view.highlights, viewer: { room_vote_position: null } })
    : undefined;

export function useLobbyHighlights(lobbyId: string, enabled = true) {
  const queryClient = useQueryClient();
  const { accountKey, authenticated, ready, getPrivyIdentityToken } = useGeoChatAuth();
  const queryKey = debateQueryKeys.lobbyHighlights(accountKey, lobbyId);
  // A guest reads them off the page's guest view, which polls; a guest has no side.
  const guest = useIsLobbyGuest();
  const guestQuery = useDebateLobbyGuestView(lobbyId, { enabled: enabled && guest, select: guestHighlights });

  const memberQuery = useQuery({
    ...debateQueryNetworkOptions,
    ...viewerReadRetryOptions(accountKey),
    queryKey,
    queryFn: async ({ signal }) => {
      const response = await getDebateLobbyHighlights(dashlessId(lobbyId), getPrivyIdentityToken, accountKey, signal);
      // An event can land while the GET is in flight; the newer state stands.
      return settleFetchedLobbyHighlights(
        queryClient.getQueryData<LobbyHighlightsState>(queryKey),
        lobbyHighlightsFromResponse(response)
      );
    },
    enabled: enabled && !guest && Boolean(lobbyId) && ready && authenticated,
  });

  return guest ? guestQuery : memberQuery;
}

/**
 * Lays a host action's returned state over the cache when newer, or seeds it after a failed first GET.
 * Returns what the cache holds after: an event can overtake the response, and then the cache stands.
 */
function useStoreLobbyHighlights(lobbyId: string) {
  const queryClient = useQueryClient();
  const { accountKey } = useGeoChatAuth();
  return (state: DebateLobbyHighlights) =>
    queryClient.setQueryData<LobbyHighlightsState>(debateQueryKeys.lobbyHighlights(accountKey, lobbyId), current =>
      withLobbyHighlights(current, state)
    );
}

/** Stores a host's room vote action, then follows the room vote from the freshest state, not the response. */
function useStoreRoomVoteAction(lobbyId: string) {
  const store = useStoreLobbyHighlights(lobbyId);
  return (state: DebateLobbyHighlights) => {
    const current = store(state);
    // Always set after a store; an unknown state is never read as no vote running.
    if (current) lobbyRoomVoteSeen(lobbyId, current.room_vote);
  };
}

/** Highlight or remove the highlight on one claim, by `DebateClaimSummary.id`. Host only. */
export function useSetLobbyHighlight(lobbyId: string) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const store = useStoreLobbyHighlights(lobbyId);

  return useMutation({
    mutationFn: ({ claimId, highlighted }: { claimId: string; highlighted: boolean }) =>
      setDebateLobbyHighlight(dashlessId(lobbyId), claimId, highlighted, getPrivyIdentityToken, accountKey),
    onSuccess: store,
  });
}

/**
 * GEO-3995. Highlight a claim by its graph ids, for a card geo-chat has no claim row for yet. The
 * answer's `debate_claim_id` names the row for whatever comes next (a vote). Host only.
 */
export function useAddLobbyHighlight(lobbyId: string) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const store = useStoreLobbyHighlights(lobbyId);

  return useMutation({
    mutationFn: ({ spaceId, claimEntityId }: { spaceId: string; claimEntityId: string }) =>
      addDebateLobbyHighlight(
        dashlessId(lobbyId),
        { space_id: normId(spaceId), claim_entity_id: normId(claimEntityId) },
        getPrivyIdentityToken,
        accountKey
      ),
    onSuccess: store,
  });
}

/**
 * GEO-3995. Move a highlight, by anchor: right after another highlight, or to the top. Host only. A
 * refusal (the anchor removed meanwhile, the host stepped out) reads the highlights again, so the
 * list goes back to what geo-chat holds.
 */
export function useMoveLobbyHighlight(lobbyId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const store = useStoreLobbyHighlights(lobbyId);

  return useMutation({
    mutationFn: ({ claimId, after }: LobbyHighlightMove) =>
      setDebateLobbyHighlight(dashlessId(lobbyId), claimId, true, getPrivyIdentityToken, accountKey, { after }),
    onSuccess: store,
    onError: () =>
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.lobbyHighlights(accountKey, lobbyId) }),
  });
}

/** Ask the room to vote on a claim. `replace` ends a vote another host started. Host only. */
export function useStartLobbyRoomVote(lobbyId: string) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const storeAction = useStoreRoomVoteAction(lobbyId);

  return useMutation({
    mutationFn: ({ claimId, replace }: { claimId: string; replace?: boolean }) =>
      startDebateLobbyRoomVote(
        dashlessId(lobbyId),
        { debate_claim_id: claimId, ...(replace ? { replace: true } : {}) },
        getPrivyIdentityToken,
        accountKey
      ),
    onSuccess: (state, { replace }) => {
      // A vote this one replaced ends first, with the tally it had.
      storeAction(state);
      // The response is geo-chat confirming this start, whatever has happened since.
      if (state.room_vote) lobbyRoomVoteStarted(lobbyId, state.room_vote, { replaced: replace === true });
    },
  });
}

/** End the vote; its claim stays highlighted. Host only. */
export function useEndLobbyRoomVote(lobbyId: string) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const storeAction = useStoreRoomVoteAction(lobbyId);

  return useMutation({
    mutationFn: (voteId: string) =>
      endDebateLobbyRoomVote(dashlessId(lobbyId), voteId, getPrivyIdentityToken, accountKey),
    onSuccess: storeAction,
  });
}

/**
 * Counts the viewer's vote in the room tally while it indexes. Follows their write on the voted
 * claim from any surface: hints its side as it starts and withdraws the hint if it rolls back.
 * Only while they are in the room, which is all geo-chat accepts. Hints go one at a time per vote,
 * latest wins (see `createRoomVoteHintSender`).
 */
export function useRoomVoteHint(lobbyId: string, vote: DebateLobbyRoomVote | null, inRoom: boolean) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const snapshot = useEntityResponseIndexingSnapshot({
    entityId: vote?.claim.claim_entity_id ?? '',
    spaceId: vote?.claim.space_id ?? '',
    responseKind: CLAIM_RESPONSE_KIND,
  });
  const voteId = vote?.vote_id ?? null;
  const tracking = React.useRef<{
    key: string | null;
    hinted: string | null;
    sender: ReturnType<typeof createRoomVoteHintSender> | null;
  }>({ key: null, hinted: null, sender: null });

  React.useEffect(() => {
    if (!voteId || !inRoom) return;
    const key = `${accountKey}:${dashlessId(lobbyId)}:${voteId}`;
    if (tracking.current.key !== key) {
      tracking.current.sender?.close(false);
      tracking.current = {
        key,
        hinted: null,
        sender: createRoomVoteHintSender(request =>
          // A refused hint leaves the tally to the response-indexed report.
          setDebateLobbyRoomVoteHint(dashlessId(lobbyId), voteId, request, getPrivyIdentityToken, accountKey)
        ),
      };
    }
    const state = tracking.current;
    const action = roomVoteHintAction(snapshot, state.hinted);
    if (!action) return;

    if (action.kind === 'hint') {
      state.hinted = action.runId;
      state.sender?.request(action.position);
    } else if (action.kind === 'withdraw') {
      state.hinted = null;
      state.sender?.request(undefined);
    } else {
      state.hinted = null;
      state.sender?.forget();
    }
  }, [accountKey, getPrivyIdentityToken, inRoom, lobbyId, snapshot, voteId]);

  // Unmounting still sends the queued hint, so the newest side wins. The ref is cleared so a remount
  // (Strict Mode runs one) builds a fresh sender.
  React.useEffect(
    () => () => {
      tracking.current.sender?.close(true);
      tracking.current = { key: null, hinted: null, sender: null };
    },
    []
  );
}
