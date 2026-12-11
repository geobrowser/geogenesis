import { renderHook } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DebateLobbyClaim } from '../api';
import { claimRowKey } from '../matchmaking/claim-row-key';
import { AgendaClaimFilterContext } from '../todays-claims/agenda-claim-filter';
import { agendaFilterFixture } from '../todays-claims/debate-agenda-fixtures';
import { roomRowFor, useLobbyClaimsRoomRows } from './lobby-card-room-rows';

const ON_AGENDA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OFF_AGENDA = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const SPACE = 'cccccccccccccccccccccccccccccccc';

const mocks = vi.hoisted(() => ({
  roomRows: [] as DebateLobbyClaim[],
  roomSource: 'room' as 'room' | 'recent',
  readRows: [] as DebateLobbyClaim[],
  batches: [] as string[][],
  guest: false,
}));

vi.mock('./lobby-agenda-claims', () => ({
  useLobbyRoomClaims: () => ({ data: { source: mocks.roomSource, claims: mocks.roomRows } }),
}));
vi.mock('./lobby-guest-hooks', () => ({ useIsLobbyGuest: () => mocks.guest }));
vi.mock('./lobby-explore-claims-hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('./lobby-explore-claims-hooks')>()),
  useLobbyExploreRoomClaims: (_lobbyId: string, batches: string[][]) => {
    mocks.batches = batches;
    return new Map(mocks.readRows.map(row => [claimRowKey(row), row]));
  },
}));

afterEach(() => {
  mocks.roomRows = [];
  mocks.roomSource = 'room';
  mocks.readRows = [];
  mocks.batches = [];
  mocks.guest = false;
});

const claim = (entityId: string) => ({
  id: `row-${entityId.slice(0, 4)}`,
  space_id: SPACE,
  claim_entity_id: entityId,
  claim: 'A claim',
  description: null,
});
const row = (entityId: string) => ({ claim: claim(entityId), positions: [] }) as unknown as DebateLobbyClaim;

const inAgendaLobby = ({ children }: { children: React.ReactNode }) => (
  <AgendaClaimFilterContext.Provider value={agendaFilterFixture({ ids: [ON_AGENDA] })}>
    {children}
  </AgendaClaimFilterContext.Provider>
);

/** GEO-3995: highlights show the room's sides whether an agenda lists them or not. */
describe('useLobbyClaimsRoomRows', () => {
  it('reads by id only the highlights no agenda lists, and finds both', () => {
    mocks.roomRows = [row(ON_AGENDA)];
    mocks.readRows = [row(OFF_AGENDA)];
    const claims = [claim(ON_AGENDA), claim(OFF_AGENDA)];
    const { result } = renderHook(() => useLobbyClaimsRoomRows('lobby', claims), { wrapper: inAgendaLobby });

    expect(mocks.batches).toEqual([[OFF_AGENDA]]);
    expect(roomRowFor(result.current, claim(ON_AGENDA))).toBe(mocks.roomRows[0]);
    expect(roomRowFor(result.current, claim(OFF_AGENDA))).toBe(mocks.readRows[0]);
  });

  it('reads nothing by id when every highlight is on an agenda', () => {
    mocks.roomRows = [row(ON_AGENDA)];
    renderHook(() => useLobbyClaimsRoomRows('lobby', [claim(ON_AGENDA)]), { wrapper: inAgendaLobby });
    expect(mocks.batches).toEqual([]);
  });

  it('reads nothing by id while the agendas load, and every highlight once they have failed', () => {
    const claims = [claim(ON_AGENDA), claim(OFF_AGENDA)];
    let filter = agendaFilterFixture({ ids: [ON_AGENDA], pending: true });
    const { rerender } = renderHook(() => useLobbyClaimsRoomRows('lobby', claims), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <AgendaClaimFilterContext.Provider value={filter}>{children}</AgendaClaimFilterContext.Provider>
      ),
    });
    // Until the agendas answer every id looks off-agenda; reading them all would be thrown away.
    expect(mocks.batches).toEqual([]);

    filter = agendaFilterFixture({ ids: [ON_AGENDA] });
    rerender();
    expect(mocks.batches).toEqual([[OFF_AGENDA]]);

    filter = agendaFilterFixture({ ids: [ON_AGENDA], error: new Error('gaia') });
    rerender();
    expect(mocks.batches).toEqual([[ON_AGENDA, OFF_AGENDA]]);
  });

  it('keeps a guest’s room rows, which have no read by id', () => {
    mocks.guest = true;
    mocks.roomRows = [row(OFF_AGENDA)];
    const { result } = renderHook(() => useLobbyClaimsRoomRows('lobby', [claim(OFF_AGENDA)]), {
      wrapper: inAgendaLobby,
    });
    expect(roomRowFor(result.current, claim(OFF_AGENDA))).toBe(mocks.roomRows[0]);
  });

  it('takes no rows from a recent list, whose sides are not the room’s', () => {
    mocks.roomSource = 'recent';
    mocks.roomRows = [row(ON_AGENDA)];
    const { result } = renderHook(() => useLobbyClaimsRoomRows('lobby', [claim(ON_AGENDA)]), {
      wrapper: inAgendaLobby,
    });
    expect(roomRowFor(result.current, claim(ON_AGENDA))).toBeUndefined();
  });
});
