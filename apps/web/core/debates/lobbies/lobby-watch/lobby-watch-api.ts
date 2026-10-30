import {
  type Debate,
  type DebateLobbyChatViewer,
  type DebateLobbyPerson,
  type GetPrivyIdentityToken,
  geoChatRequest,
} from '../../api';

/* Watching a lobby's debate, and lobby and debate chat (GEO-3138). Every id here is dashless. */

export type LobbyWatchLease = {
  watch_id: string;
  debate_id: string;
  token: string;
  url: string;
  room_name: string;
  /** The token's: only for connecting. */
  expires_at: string;
  lease_expires_at: string;
  heartbeat_interval_seconds: number;
  /** Including this watcher. */
  watcher_count: number;
};

/** Checked by geo-chat in this order. Only `lapsed` should start again. */
export type LobbyWatchGoneReason =
  | 'disabled'
  | 'lobby_ended'
  | 'banned'
  | 'removed'
  | 'debate_ended'
  | 'left_lobby'
  | 'moved'
  /** Another of this person's connections holds the watch; members only. */
  | 'elsewhere'
  | 'lapsed';

export type LobbyWatchHeartbeat = {
  alive: boolean;
  reason: LobbyWatchGoneReason | null;
  lease_expires_at: string | null;
  watcher_count: number | null;
};

/** A member watches on the page's lobby connection; a guest on the guest session it holds. */
export type LobbyWatchCredentials =
  | { kind: 'member'; connectionId: string; getPrivyIdentityToken: GetPrivyIdentityToken; accountKey: string | null }
  | { kind: 'guest'; guestSecret: string; admission: number };

function watchPath(lobbyId: string, debateId: string, credentials: LobbyWatchCredentials, action = '') {
  const route = credentials.kind === 'member' ? 'watch' : 'guest-watch';
  return `/debate-lobbies/${lobbyId}/debates/${debateId}/${route}${action}`;
}

function watchRequest(credentials: LobbyWatchCredentials) {
  return credentials.kind === 'member'
    ? {
        body: { connection_id: credentials.connectionId },
        auth: true as const,
        getPrivyIdentityToken: credentials.getPrivyIdentityToken,
        accountKey: credentials.accountKey,
      }
    : { body: { guest_secret: credentials.guestSecret, admission: credentials.admission } };
}

/** Starts watching, or renews a live lease with a fresh token. Mint right before connecting. */
export async function startLobbyWatch(lobbyId: string, debateId: string, credentials: LobbyWatchCredentials) {
  return geoChatRequest<LobbyWatchLease>(watchPath(lobbyId, debateId, credentials), {
    method: 'POST',
    ...watchRequest(credentials),
  });
}

/** Never `404`/`409` for a missing lease: `alive: false` with a reason. */
export async function sendLobbyWatchHeartbeat(lobbyId: string, debateId: string, credentials: LobbyWatchCredentials) {
  return geoChatRequest<LobbyWatchHeartbeat>(watchPath(lobbyId, debateId, credentials, '/heartbeat'), {
    method: 'POST',
    ...watchRequest(credentials),
  });
}

/** Always `204`. */
export async function leaveLobbyWatch(
  lobbyId: string,
  debateId: string,
  credentials: LobbyWatchCredentials,
  keepalive = false
) {
  return geoChatRequest<void>(watchPath(lobbyId, debateId, credentials, '/leave'), {
    method: 'POST',
    ...watchRequest(credentials),
    keepalive,
  });
}

/**
 * Every watcher's read of the debate. Signed out it is shared and cached; signed in it is fresh and
 * limited per person. `404 lobby_debate_not_found` / `409 lobby_debate_not_live` once over.
 */
export async function getLobbyLiveDebate(
  lobbyId: string,
  debateId: string,
  { auth, signal }: { auth: LobbyChatAuth | null; signal?: AbortSignal }
) {
  return geoChatRequest<{ debate: Debate; watcher_count: number }>(
    `/debate-lobbies/${lobbyId}/debates/${debateId}/live`,
    { auth: auth ? 'optional' : false, ...auth, signal }
  );
}

export type LobbyChatRef = { kind: 'lobby'; lobbyId: string } | { kind: 'debate'; debateId: string };

export type LobbyChatMessage = {
  /** Time-ordered. */
  message_id: string;
  chat: { kind: 'lobby' | 'debate'; lobby_id: string; debate_id: string | null };
  author: DebateLobbyPerson;
  /** `""` once deleted. */
  body: string;
  client_nonce: string;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  deleted_by_host: boolean;
};

export type LobbyChatViewer = DebateLobbyChatViewer;

export type LobbyChatPage = {
  /** Newest first. */
  messages: LobbyChatMessage[];
  next_before: string | null;
  viewer: LobbyChatViewer;
};

export type LobbyChatAuth = { getPrivyIdentityToken: GetPrivyIdentityToken; accountKey: string | null };

function chatPath(ref: LobbyChatRef) {
  return ref.kind === 'lobby' ? `/debate-lobbies/${ref.lobbyId}/chat` : `/debates/${ref.debateId}/chat`;
}

/** Signed out too; a guest's unchanged poll is a `304` the browser answers from its cache. */
export async function getLobbyChat(
  ref: LobbyChatRef,
  { before, auth, signal }: { before?: string; auth: LobbyChatAuth | null; signal?: AbortSignal }
) {
  const query = before ? `?before=${encodeURIComponent(before)}` : '';
  return geoChatRequest<LobbyChatPage>(`${chatPath(ref)}${query}`, {
    auth: auth ? 'optional' : false,
    ...auth,
    signal,
  });
}

/** Idempotent on `client_nonce`. */
export async function postLobbyChatMessage(
  ref: LobbyChatRef,
  body: { body: string; client_nonce: string },
  auth: LobbyChatAuth
) {
  return geoChatRequest<LobbyChatMessage>(chatPath(ref), { method: 'POST', body, auth: true, ...auth });
}

export async function editLobbyChatMessage(ref: LobbyChatRef, messageId: string, body: string, auth: LobbyChatAuth) {
  return geoChatRequest<LobbyChatMessage>(`${chatPath(ref)}/${messageId}`, {
    method: 'PATCH',
    body: { body },
    auth: true,
    ...auth,
  });
}

/** Deleting a deleted message succeeds. */
export async function deleteLobbyChatMessage(ref: LobbyChatRef, messageId: string, auth: LobbyChatAuth) {
  return geoChatRequest<LobbyChatMessage>(`${chatPath(ref)}/${messageId}`, { method: 'DELETE', auth: true, ...auth });
}
