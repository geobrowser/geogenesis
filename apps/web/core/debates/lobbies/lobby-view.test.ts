import { describe, expect, it } from 'vitest';

import type { DebateLobbyGuestLobby, DebateLobbyView } from '../api';
import { asOpenForHost, enteredEarly, lobbyViewForGuest, lobbyViewForMember } from './lobby-view';

const OPENS_AT = '2026-10-09T09:50:00Z';

function view(
  viewer: Partial<DebateLobbyView['viewer']> = {},
  access: DebateLobbyView['access'] = { status: 'not_yet_open', opens_at: OPENS_AT }
): DebateLobbyView {
  return {
    lobby_id: 'lobby1',
    name: 'Debate hour',
    access,
    starts_at: '2026-10-09T10:00:00Z',
    opens_at: OPENS_AT,
    scheduled: true,
    created_by: 'adam',
    acting_host_id: null,
    hosts_changed_at: null,
    reminder_count: 0,
    members: [],
    viewer: {
      role: 'host',
      creator: true,
      hosting: false,
      reminded: false,
      voice_away_at: null,
      connected: false,
      stepped_out: false,
      can_enter_early: true,
      ...viewer,
    },
  };
}

/** GEO-4010. */
describe('enteredEarly', () => {
  it('is false for a host who may go in until they ask to', () => {
    expect(enteredEarly(lobbyViewForMember(view()), false)).toBe(false);
    expect(enteredEarly(lobbyViewForMember(view()), true)).toBe(true);
  });

  it('is true for a host the view has inside or stepped out, as after a reload', () => {
    expect(enteredEarly(lobbyViewForMember(view({ connected: true })), false)).toBe(true);
    expect(enteredEarly(lobbyViewForMember(view({ stepped_out: true })), false)).toBe(true);
  });

  it('is false for anyone geo-chat does not let in early, including an older geo-chat with no flag', () => {
    expect(enteredEarly(lobbyViewForMember(view({ role: 'speaker', can_enter_early: false })), true)).toBe(false);
    const older = view({ connected: true });
    delete older.viewer.can_enter_early;
    expect(enteredEarly(lobbyViewForMember(older), true)).toBe(false);
  });

  it('is false once the lobby is open, closed or the viewer is banned', () => {
    expect(enteredEarly(lobbyViewForMember(view({ connected: true }, { status: 'admitted' })), true)).toBe(false);
    expect(
      enteredEarly(lobbyViewForMember(view({ connected: true }, { status: 'closed', reason: 'cancelled' })), true)
    ).toBe(false);
    expect(enteredEarly(lobbyViewForMember(view({}, { status: 'banned' })), true)).toBe(false);
  });

  it('is false for a guest', () => {
    const { viewer: _viewer, ...lobby } = view();
    expect(enteredEarly(lobbyViewForGuest(lobby as DebateLobbyGuestLobby), true)).toBe(false);
  });
});

describe('asOpenForHost', () => {
  it('draws the room as open and leaves the rest of the view alone', () => {
    const member = lobbyViewForMember(view({ connected: true }));
    const open = asOpenForHost(member);
    expect(open.access).toEqual({ status: 'admitted' });
    expect(open.viewer).toBe(member.viewer);
    expect(open.opens_at).toBe(OPENS_AT);
    expect(member.access.status).toBe('not_yet_open');
  });
});
