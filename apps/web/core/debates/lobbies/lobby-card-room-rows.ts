'use client';

import * as React from 'react';

import type { DebateLobbyClaim } from '../api';
import { claimRowKey } from '../matchmaking/claim-row-key';
import { INACTIVE_AGENDA_FILTER, useAgendaClaimFilterContext } from '../todays-claims/agenda-claim-filter';
import { useLobbyRoomClaims } from './lobby-agenda-claims';
import { roomClaimIdBatches, roomRowsByClaim, useLobbyExploreRoomClaims } from './lobby-explore-claims-hooks';
import { useIsLobbyGuest } from './lobby-guest-hooks';

/**
 * The room's sides for the batches of claim ids given, by `claimRowKey`. GEO-3775: an agenda-only
 * member's "In this room" read already holds every agenda claim's, so only a batch with a claim no
 * agenda lists (a host's "All claims" scope, a highlight, or a host list with
 * `AGENDA_ONLY_LOBBY_CLAIM_LISTS` off) is read again. GEO-4009: a guest has no filtered read, so
 * theirs come from the guest view's room list (the room's 50 most split), every claim of it, not just
 * the agenda's. Explore's cards and the highlights share it.
 */
export function useLobbyCardRoomRows(lobbyId: string, active: string[][]) {
  const agenda = useAgendaClaimFilterContext();
  const guest = useIsLobbyGuest();
  const fromRoom = guest || agenda.active;
  const { data: room } = useLobbyRoomClaims(lobbyId, fromRoom, guest ? INACTIVE_AGENDA_FILTER : undefined);
  const unread = React.useMemo(
    () => (guest ? NO_BATCHES : fromRoom ? active.filter(batch => batch.some(id => !agenda.has(id))) : active),
    [active, agenda, fromRoom, guest]
  );
  const read = useLobbyExploreRoomClaims(lobbyId, unread);
  return React.useMemo(() => {
    if (!fromRoom || !room) return read;
    // A `recent` list is claims nobody here holds, with empty sides: not the room's.
    const rows = roomRowsByClaim([room.source === 'room' ? room.claims : undefined]);
    for (const [key, row] of read) rows.set(key, row);
    return rows;
  }, [fromRoom, read, room]);
}

const NO_BATCHES: string[][] = [];

/**
 * GEO-3995. The room's rows for highlighted claims, on an agenda or not, so a highlight shows who in
 * the room holds each side: the room's own read (a guest's only one), and a read by id for any the
 * agendas leave out. Look a claim up with `claimRowKey`.
 */
export function useLobbyClaimsRoomRows(
  lobbyId: string,
  claims: readonly { space_id: string; claim_entity_id: string }[]
): ReadonlyMap<string, DebateLobbyClaim> {
  const { data: room } = useLobbyRoomClaims(lobbyId);
  const agenda = useAgendaClaimFilterContext();
  const guest = useIsLobbyGuest();
  // Only the ids the room's agenda read lacks, so adding or removing an agenda claim's highlight
  // leaves the read's key, and every present member's request, alone. None while the agendas load:
  // until they answer, every id would look lacking and be read once for nothing. Failed, all of them.
  const filtered = agenda.active && !guest && !agenda.error;
  const lacking = !filtered ? () => true : agenda.pending ? () => false : (id: string) => !agenda.has(id);
  const idsKey = [...new Set(claims.map(claim => claim.claim_entity_id).filter(lacking))].sort().join(',');
  const batches = React.useMemo(() => roomClaimIdBatches(idsKey ? idsKey.split(',') : []), [idsKey]);
  const read = useLobbyCardRoomRows(lobbyId, batches);
  return React.useMemo(() => {
    // A `recent` list is claims nobody here holds, with empty sides: not the room's.
    const rows = roomRowsByClaim([room?.source === 'room' ? room.claims : undefined]);
    for (const [key, row] of read) rows.set(key, row);
    return rows;
  }, [read, room]);
}

/** A highlight's row in `useLobbyClaimsRoomRows`' map. */
export function roomRowFor(rows: ReadonlyMap<string, DebateLobbyClaim>, claim: DebateLobbyClaim['claim']) {
  return rows.get(claimRowKey({ claim }));
}
