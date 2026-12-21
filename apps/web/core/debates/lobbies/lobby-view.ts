import type { DebateLobbyGuestLobby, DebateLobbyView } from '../api';

/** A visitor without an account: no role, no powers, never connected. */
export type LobbyGuestViewer = {
  kind: 'guest';
  role: null;
  creator: false;
  hosting: false;
  reminded: false;
  voice_away_at: null;
  connected: false;
  stepped_out: false;
};

export type LobbyMemberViewer = DebateLobbyView['viewer'] & { kind: 'member' };

/**
 * The lobby as the page draws it, for either audience. Components shared with guests take this;
 * member-only ones take `DebateLobbyView`, which a guest's view only reaches through `isMemberView`.
 */
export type LobbyPageView = Omit<DebateLobbyView, 'viewer'> & { viewer: LobbyGuestViewer | LobbyMemberViewer };
export type MemberLobbyPageView = Omit<DebateLobbyView, 'viewer'> & { viewer: LobbyMemberViewer };

const GUEST_VIEWER: LobbyGuestViewer = {
  kind: 'guest',
  role: null,
  creator: false,
  hosting: false,
  reminded: false,
  voice_away_at: null,
  connected: false,
  stepped_out: false,
};

export function lobbyViewForGuest(lobby: DebateLobbyGuestLobby): LobbyPageView {
  return { ...lobby, viewer: GUEST_VIEWER };
}

export function lobbyViewForMember(view: DebateLobbyView): MemberLobbyPageView {
  return { ...view, viewer: { ...view.viewer, kind: 'member' } };
}

export function isMemberView(view: LobbyPageView): view is MemberLobbyPageView {
  return view.viewer.kind === 'member';
}

/**
 * A host inside, or on their way in, before the lobby opens (GEO-4010): geo-chat lets them in early
 * (`can_enter_early`) while `access` still says `not_yet_open` for everyone. In once this tab asked
 * (`entering`), or once the view says they're connected or stepped out, as after a reload. False
 * for a geo-chat that predates the flag, so the page reads as before.
 */
export function enteredEarly(view: LobbyPageView, entering: boolean): boolean {
  if (view.access.status !== 'not_yet_open' || !isMemberView(view)) return false;
  if (view.viewer.can_enter_early !== true) return false;
  return entering || view.viewer.connected || view.viewer.stepped_out;
}

/** The view the room draws for a host let in before it opens: the room as if open. */
export function asOpenForHost<View extends LobbyPageView>(view: View): View {
  return { ...view, access: { status: 'admitted' as const } };
}
