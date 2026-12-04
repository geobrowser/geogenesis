'use client';

import { CancelledError, type InfiniteData, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query';

import * as React from 'react';

import { isParticipantPositionsQueryKey } from '~/core/debates/participant-positions';
import { isRematchClaimsQueryKey } from '~/core/debates/rematch-claims-query-key';
import { publishRemoteClaimResponse, remoteClaimResponseFromEvent } from '~/core/debates/remote-claim-responses';
import { queryClient } from '~/core/query-client';
import {
  claimResponseTargetKey,
  isClaimResponseSummaryQueryKey,
} from '~/core/responses/claim-response-summary-query-keys';
import type { SpaceCallsResponse } from '~/core/space-calls/api';
import { spaceCallKeys } from '~/core/space-calls/query-keys';
import {
  isPreOpenCallView,
  isPreOpenViewOfCall,
  parseSpaceCallPatch,
  spaceCallsRefetch,
  withSpaceCallPatch,
} from '~/core/space-calls/space-calls-patch';
import { getShownChatRoom } from '~/core/space-chat/shown-room';
import {
  type SpaceChannelRoomEvent,
  type SpaceChatRoomsData,
  type SpaceChatState,
  parseSpaceChannelActivity,
  parseSpaceChannelRoomEvent,
  parseSpaceChatRoomEvent,
  spaceChatQueryKeys,
  withChannelActivity,
  withChannelUpdate,
  withRoomEvent,
  withStreamBreak,
} from '~/core/space-chat/state';
import { currentChatViewer } from '~/core/space-chat/viewer';

import {
  type DebateLobbiesResponse,
  type DebateLobbyCalendarResponse,
  type DebateLobbySummary,
  type DebateLobbyView,
  GeoChatRequestError,
  type GeoChatSession,
  type GetPrivyIdentityToken,
  dashlessId,
  getGeoChatApiBaseUrl,
  getGeoChatSession,
  getStoredGeoChatAccessToken,
  resetGeoChatSession,
} from './api';
import { historyRouteMissing } from './history-route';
import {
  type DebateLobbyCardPatch,
  applyLobbyCardPatch,
  applyLobbyCardPatchToCalendar,
  parseLobbyCardPatch,
} from './lobbies/lobby-card-patch';
import { parseLobbyClaimLists, withLobbyClaimLists } from './lobbies/lobby-claim-lists-state';
import { type LobbyHighlightsState, parseLobbyHighlights, withLobbyHighlights } from './lobbies/lobby-highlights-state';

export type DebateGatewaySession = GeoChatSession;

export type DebateGatewayScope =
  | { scope: 'space'; space_id: string }
  | { scope: 'debate'; debate_id: string }
  /** Subscribed only while the matchmaking hub is open, so presence fan-out stays narrow. */
  | { scope: 'matchmaking' }
  /**
   * A space chat room (GEO-3422). Sent in geo-chat's original room shape, without `scope`, and
   * echoed that way in READY and ERROR.
   */
  | { scope: 'chat-room'; space_id: string; room_id: string; room_kind: SpaceChatRoomKind };

/** `channel` is one an editor made (GEO-3818); `member` is #general, `editor` #editors. */
export type SpaceChatRoomKind = 'member' | 'editor' | 'channel';

export type MatchmakingSection = 'people' | 'claims' | 'matches';

/**
 * Why live updates are paused, when they are.
 *
 * Every pause used to collapse into the same `{ degraded, paused }`, so a client spending its
 * command budget was indistinguishable from a dropped socket — and diagnosing GEO-2670 meant
 * reading the subscription code rather than a log line. These are the distinctions that change what
 * you would do about it:
 *
 * - `rate_limited` is a *client* fault. We sent more gateway commands than the session allows, so
 *   the fix is to send fewer, not to wait.
 * - `subscription_limit` is a ceiling we are sitting against; the account stream still works and
 *   reconnecting would hit it again.
 * - `disconnected` and `session` are ordinary transport trouble that a reconnect resolves.
 * - `unsupported` means the server never advertised the debate capability, so nothing will recover
 *   it without a deploy.
 * - `capacity`: geo-chat turned a signed-out socket away for load; it waits for window focus.
 */
export type DebateGatewayPauseReason =
  'disconnected' | 'session' | 'rate_limited' | 'subscription_limit' | 'unsupported' | 'error' | 'capacity';

export type DebateGatewaySnapshot = {
  status: 'idle' | 'connecting' | 'ready' | 'degraded';
  paused: boolean;
  /** Set whenever `paused` is true, so a pause can be acted on rather than merely noticed. */
  pauseReason: DebateGatewayPauseReason | null;
  /** Capabilities advertised by the last READY. Used to detect `debate_matchmaking_v1`. */
  capabilities: string[];
};

type DebateEventPayload = {
  space_id?: string;
  debate_id?: string;
  rematch_session_id?: string;
  lobby_id?: string;
  /** On `debate.lobbies_changed`; see `parseLobbyCardPatch`. */
  lobby_card?: unknown;
  /** On `debate.lobby_highlights_changed`: the full state; see `parseLobbyHighlights`. */
  lobby_highlights?: unknown;
  /** On `debate.lobby_claim_lists_changed`: the full state; see `parseLobbyClaimLists`. */
  lobby_claim_lists?: unknown;
  /** On `debate.lobby_guests_changed`: visitors without an account. */
  guest_count?: unknown;
  /** On `debate.space_calls_changed`: the call's list row; see `parseSpaceCallPatch`. */
  space_call?: unknown;
  /** On a rowless `debate.space_calls_changed`; see `spaceCallsRefetch`. */
  change?: unknown;
  claim_entity_ids?: string[];
  /** On `debate.claims_changed` from one person's response report; see `remoteClaimResponseFromEvent`. */
  claim_response?: unknown;
  sections?: MatchmakingSection[];
};

/** Each event's audience (geo-chat `events.rs`). Only a `broadcast`'s refetches are spread. */
const DEBATE_EVENT_AUDIENCE = {
  'debate.activity_changed': 'participants',
  'debate.claims_changed': 'broadcast',
  'debate.state_changed': 'participants',
  'debate.rematch_changed': 'participants',
  'debate.media_changed': 'broadcast',
  'debate.share_prompts_changed': 'participants',
  'debate.requests_changed': 'participants',
  'debate.matchmaking_changed': 'broadcast',
  'debate.lobbies_changed': 'broadcast',
  'debate.my_lobby_changed': 'participants',
  'debate.lobby_changed': 'participants',
  'debate.lobby_highlights_changed': 'participants',
  'debate.lobby_claim_lists_changed': 'participants',
  'debate.lobby_guests_changed': 'participants',
  'debate.space_calls_changed': 'broadcast',
  'space.channels_changed': 'broadcast',
  'space.channel_activity': 'participants',
} as const satisfies Record<string, 'broadcast' | 'participants'>;

type DebateEventType = keyof typeof DEBATE_EVENT_AUDIENCE;

type DebateInvalidationEvent = {
  event_id: string;
  event_type: DebateEventType;
  payload: DebateEventPayload;
};

type GatewayEnvelope = {
  v: number;
  op: string;
  seq?: number | null;
  /** Set on a room's events. */
  room_id?: string | null;
  payload: unknown;
};

type ReadyPayload = {
  capabilities?: string[];
  subscriptions?: unknown[];
};

type WebSocketLike = {
  readyState: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: ((event?: { code?: number }) => void) | null;
  send(value: string): void;
  close(): void;
};

type DebateGatewayClientOptions = {
  queryClient: QueryClient;
  getSession: (getPrivyIdentityToken: GetPrivyIdentityToken, accountKey: string) => Promise<DebateGatewaySession>;
  getApiBaseUrl: () => string;
  createWebSocket?: (url: string) => WebSocketLike;
  random?: () => number;
  /**
   * Signed out: connects without a token, carries only member chat rooms, writes their public
   * cache, and runs only while one is retained.
   */
  anonymous?: boolean;
};

type InvalidationFilters = NonNullable<Parameters<QueryClient['invalidateQueries']>[0]>;

const OPEN = 1;
const CAPABILITY = 'debate_invalidations_v1';
export const MATCHMAKING_CAPABILITY = 'debate_matchmaking_v1';
const EMPTY_CAPABILITIES: string[] = [];
const MATCHMAKING_SECTIONS: MatchmakingSection[] = ['people', 'claims', 'matches'];
const MAX_RECENT_EVENT_IDS = 256;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const HANDSHAKE_TIMEOUT_MS = 10_000;
const INVALIDATION_COALESCE_MS = 50;
/**
 * Max random delay on refetches that many viewers make at once (broadcast events, reconnect
 * reconciles), so their reads don't land together.
 */
export const BROADCAST_INVALIDATION_SPREAD_MS = 500;
/** `space.channels_changed` re-reads the room list within this (GEO-3818). */
export const CHANNEL_LIST_SPREAD_MS = 2_000;
const INVALIDATION_RETRY_BASE_MS = 250;
/**
 * How long an unrecognised `ERROR` frame suppresses another reconnect. One recycle repairs a
 * transient rejection; a second inside this window means it is reproducing, and spinning on it
 * would be worse than running degraded.
 */
const ERROR_RECONNECT_COOLDOWN_MS = 60_000;
/** Re-flushes after the first attempt fails transiently, so up to four attempts in all. */
const MAX_INVALIDATION_RETRIES = 3;
const BROAD_INVALIDATION_KEY = 'debates:all';

export class DebateGatewayClient {
  private readonly queryClient: QueryClient;
  private readonly getSession: DebateGatewayClientOptions['getSession'];
  private readonly getApiBaseUrl: DebateGatewayClientOptions['getApiBaseUrl'];
  private readonly createWebSocket: NonNullable<DebateGatewayClientOptions['createWebSocket']>;
  private readonly random: () => number;
  private readonly anonymous: boolean;
  private readonly listeners = new Set<() => void>();
  private readonly scopes = new Map<string, { scope: DebateGatewayScope; count: number }>();
  private readonly sentScopes = new Set<string>();
  private readonly confirmedScopes = new Set<string>();
  /** Retained scopes the server refused; not re-sent on this socket. Retried once per connection. */
  private readonly refusedScopes = new Set<string>();
  /** Dashless ids of retained chat rooms whose subscription geo-chat revoked (GEO-3818). */
  private readonly revokedRooms = new Set<string>();
  /** Backoff for scopes whose subscription check failed transiently; reset once READY confirms them. */
  private readonly subscriptionRetries = new Map<
    string,
    { attempt: number; timer: ReturnType<typeof setTimeout> | null }
  >();
  private readonly recentEventIds = new Set<string>();
  private readonly recentEventIdOrder: string[] = [];
  private readonly pendingInvalidations = new Map<string, InvalidationFilters>();
  private readonly pendingChangedClaimsBySpace = new Map<string, Set<string>>();
  /** The newest card patch per dashless lobby id, laid over each list GET until one catches up. */
  private readonly heldLobbyPatches = new Map<string, DebateLobbyCardPatch>();
  /**
   * Held patches a read has caught up with while another lobby read was still in flight, by lobby,
   * at the `as_of` caught up with. Released once no read is in flight; see `releaseCaughtUpPatches`.
   */
  private readonly caughtUpPatches = new Map<string, string>();
  /** Lobby reads landing (for the held patches) and history losing its last observer. */
  private unsubscribeQueryCache: (() => void) | null = null;

  private snapshot: DebateGatewaySnapshot = {
    status: 'idle',
    paused: false,
    pauseReason: null,
    capabilities: EMPTY_CAPABILITIES,
  };
  private capabilities: string[] = EMPTY_CAPABILITIES;
  private getPrivyIdentityToken: GetPrivyIdentityToken | null = null;
  private accountKey: string | null = null;
  private socket: WebSocketLike | null = null;
  /** The access token `socket` authenticated with. */
  private socketAccessToken: string | null = null;
  private enabled = false;
  private hasReachedReady = false;
  private readyForDebates = false;
  private lastSequence: number | null = null;
  private reconnectAttempt = 0;
  private lastErrorReconnectAt: number | null = null;
  private authExpiredAttempt = 0;
  private lastAuthExpiredAt: number | null = null;
  private heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS;
  private heartbeatsAwaitingAck = 0;
  private debatePresence = true;
  /**
   * Whether this tab is visible right now, with no grace (GEO-3028). `debatePresence` keeps someone
   * online for three minutes behind a video call; this is what decides whether they can be offered
   * a request at all, and a hidden tab cannot see one. `null` until reported, and then left off the
   * heartbeat entirely, which geo-chat reads as "unknown" rather than "hidden".
   */
  private tabVisible: boolean | null = null;
  private presenceTransitionPending = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private tokenRotationTimer: ReturnType<typeof setTimeout> | null = null;
  private invalidationTimer: ReturnType<typeof setTimeout> | null = null;
  private invalidationDueAt = 0;
  /** One random delay shared by everything queued inside `withInvalidationSpread`; 0 outside it. */
  private invalidationSpreadDelayMs = 0;
  private invalidationRetryTimers = new Set<ReturnType<typeof setTimeout>>();
  private connectionGeneration = 0;
  /** Signed out and turned away for load; see `retryAfterFocus`. */
  private parked = false;

  constructor(options: DebateGatewayClientOptions) {
    this.queryClient = options.queryClient;
    this.getSession = options.getSession;
    this.getApiBaseUrl = options.getApiBaseUrl;
    this.createWebSocket = options.createWebSocket ?? (url => new WebSocket(url) as unknown as WebSocketLike);
    this.random = options.random ?? Math.random;
    this.anonymous = options.anonymous ?? false;
  }

  getSnapshot = () => this.snapshot;

  /** Events reach `scope`: the socket is ready and READY confirmed it. Listeners hear each change. */
  isScopeLive(scope: DebateGatewayScope) {
    return this.snapshot.status === 'ready' && this.readyForDebates && this.confirmedScopes.has(scopeKey(scope));
  }

  isChatRoomLive(roomId: string) {
    return [...this.scopes.values()].some(
      ({ scope }) =>
        scope.scope === 'chat-room' && dashlessId(scope.room_id) === dashlessId(roomId) && this.isScopeLive(scope)
    );
  }

  /** Room events are not replayed: messages sent from here on may be missed until a read. */
  private breakChatRoom(scope: DebateGatewayScope | undefined) {
    const key = scope?.scope === 'chat-room' ? this.chatRoomQueryKey(scope.room_id) : null;
    if (!key) return;
    this.queryClient.setQueryData<SpaceChatState>(key, current => (current ? withStreamBreak(current) : current));
  }

  private breakChatRooms(roomId?: string) {
    for (const [key, { scope }] of this.scopes) {
      if (scope.scope !== 'chat-room' || !this.confirmedScopes.has(key)) continue;
      if (roomId === undefined || dashlessId(scope.room_id) === dashlessId(roomId)) this.breakChatRoom(scope);
    }
  }

  private loseScope(key: string) {
    if (this.confirmedScopes.delete(key)) this.breakChatRoom(this.scopes.get(key)?.scope);
  }

  /** The viewer lost access to this retained room; cleared once nothing retains it. */
  isRoomRevoked(roomId: string) {
    return this.revokedRooms.has(dashlessId(roomId));
  }

  /** A revoked room the re-read list still has: the revoke was transient, so subscribe again. */
  readmitRoom(roomId: string) {
    const id = dashlessId(roomId);
    if (!this.revokedRooms.delete(id)) return;
    for (const [key, { scope }] of this.scopes) {
      if (scope.scope !== 'chat-room' || dashlessId(scope.room_id) !== id) continue;
      this.refusedScopes.delete(key);
      this.sendSubscription(scope, 'SUBSCRIBE');
    }
    this.scopesChanged();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  start(getPrivyIdentityToken: GetPrivyIdentityToken, accountKey: string, debatePresence?: boolean) {
    if (this.anonymous) return;
    if (this.enabled && this.accountKey !== accountKey) this.stop();
    if (debatePresence !== undefined) this.setDebatePresence(debatePresence);
    this.getPrivyIdentityToken = getPrivyIdentityToken;
    this.accountKey = accountKey;
    this.unsubscribeQueryCache ??= this.queryClient.getQueryCache().subscribe(event => {
      if (event.type === 'observerRemoved') {
        if (isFirstPageRefetchQueryKey(event.query.queryKey)) this.trimUnwatchedHistory(event.query);
        return;
      }
      // A fetch's own success; the overlay's `setQueryData` is `manual` and does not come back here.
      if (event.type !== 'updated' || event.action.type !== 'success' || event.action.manual) return;
      if (this.accountKey && isLobbyCalendarQueryKey(event.query.queryKey, this.accountKey)) {
        // What the read returned, taken before the overlay rewrites the cache with patches' own
        // `as_of`, which would make a stale week look caught up.
        const week = event.query.state.data as DebateLobbyCalendarResponse | undefined;
        // A calendar week read before a patch would otherwise undo it, as a list read would.
        this.overlayHeldPatchesOnCalendars();
        // A week holds lobbies the capped list never returns, so its reads release patches too.
        if (week) this.releaseCaughtUpPatches(week.lobbies);
      }
      if (this.accountKey && isLobbiesQueryKey(event.query.queryKey, this.accountKey)) {
        this.overlayHeldLobbyPatches(event.query.state.data as DebateLobbiesResponse | undefined);
      }
    });
    if (this.enabled) return;
    this.enabled = true;
    this.setSnapshot({ status: 'connecting', paused: false, pauseReason: null });
    void this.connect();
  }

  setDebatePresence(debatePresence: boolean) {
    if (this.debatePresence === debatePresence) return;
    this.debatePresence = debatePresence;
    this.reportPresenceChange();
  }

  /** Reported on every `visibilitychange`, and sent at once: switching tabs should take someone
   *  off other people's lists within a heartbeat round-trip, not at the next 30-second beat. */
  setTabVisible(tabVisible: boolean) {
    if (this.tabVisible === tabVisible) return;
    this.tabVisible = tabVisible;
    this.reportPresenceChange();
  }

  private reportPresenceChange() {
    if (!this.socket || this.socket.readyState !== OPEN) return;
    if (this.heartbeatsAwaitingAck > 0) {
      this.presenceTransitionPending = true;
      return;
    }
    this.sendHeartbeat();
  }

  /** Runs a waiting reconnect now, for when the server has just become able to accept it. */
  retryNow() {
    if (!this.enabled || this.socket || !this.reconnectTimer) return;
    this.clearTimer('reconnect');
    this.reconnectAttempt = 0;
    void this.connect();
  }

  stop() {
    const accountKey = this.accountKey;
    this.enabled = false;
    this.parked = false;
    this.getPrivyIdentityToken = null;
    this.accountKey = null;
    this.hasReachedReady = false;
    this.lastSequence = null;
    this.reconnectAttempt = 0;
    this.lastErrorReconnectAt = null;
    this.authExpiredAttempt = 0;
    this.lastAuthExpiredAt = null;
    this.clearAllTimers();
    this.disposeSocket();
    this.sentScopes.clear();
    this.confirmedScopes.clear();
    this.refusedScopes.clear();
    this.clearSubscriptionRetries();
    this.pendingInvalidations.clear();
    this.capabilities = EMPTY_CAPABILITIES;
    this.pendingChangedClaimsBySpace.clear();
    this.heldLobbyPatches.clear();
    this.caughtUpPatches.clear();
    this.unsubscribeQueryCache?.();
    this.unsubscribeQueryCache = null;
    if (accountKey) this.queryClient.removeQueries({ queryKey: ['debates'] });
    this.setSnapshot({ status: 'idle', paused: false, pauseReason: null });
  }

  retainScope(scope: DebateGatewayScope) {
    // Signed out, only rooms everyone reads: #general, and channels geo-chat lets in or refuses.
    if (this.anonymous && (scope.scope !== 'chat-room' || scope.room_kind === 'editor')) return () => undefined;
    const key = scopeKey(scope);
    const retained = this.scopes.get(key);
    if (retained) {
      retained.count += 1;
    } else {
      this.scopes.set(key, { scope, count: 1 });
      this.sendSubscription(scope, 'SUBSCRIBE');
    }
    if (this.anonymous && !this.enabled) this.startAnonymous();
    else this.scopesChanged();

    let released = false;
    return () => {
      if (released) return;
      released = true;
      const current = this.scopes.get(key);
      if (!current) return;
      current.count -= 1;
      if (current.count > 0) return;
      this.loseScope(key);
      this.scopes.delete(key);
      this.sentScopes.delete(key);
      this.clearSubscriptionRetry(key);
      if (scope.scope === 'chat-room') this.revokedRooms.delete(dashlessId(scope.room_id));
      if (this.anonymous && this.scopes.size === 0) {
        this.stop();
        return;
      }
      // The server never held a refused scope, so there is nothing to unsubscribe.
      if (!this.refusedScopes.delete(key)) this.sendSubscription(scope, 'UNSUBSCRIBE');
      this.scopesChanged();
    };
  }

  private startAnonymous() {
    this.enabled = true;
    this.setSnapshot({ status: 'connecting', paused: false, pauseReason: null });
    void this.connect();
  }

  /** A scope was confirmed, refused or dropped: `isScopeLive` readers re-read. */
  private scopesChanged() {
    if (this.anonymous) this.updateAnonymousStatus();
    for (const listener of this.listeners) listener();
  }

  /** Signed out, `ready` means every retained room is confirmed; a refused one degrades it. */
  private updateAnonymousStatus() {
    if (!this.enabled || !this.readyForDebates) return;
    const keys = [...this.scopes.keys()];
    if (keys.some(key => this.refusedScopes.has(key))) {
      this.setSnapshot({ status: 'degraded', paused: true, pauseReason: 'error' });
    } else if (keys.every(key => this.confirmedScopes.has(key))) {
      this.setSnapshot({ status: 'ready', paused: false, pauseReason: null });
    } else {
      this.setSnapshot({ status: 'connecting', paused: false, pauseReason: null });
    }
  }

  private async connect() {
    if (this.anonymous) {
      this.connectAnonymous();
      return;
    }
    const getPrivyIdentityToken = this.getPrivyIdentityToken;
    const accountKey = this.accountKey;
    if (!this.enabled || !getPrivyIdentityToken || !accountKey || this.socket) return;
    const generation = ++this.connectionGeneration;

    try {
      const session = await this.getSession(getPrivyIdentityToken, accountKey);
      if (!this.enabled || generation !== this.connectionGeneration) return;

      const socket = this.createWebSocket(gatewayWebSocketUrl(this.getApiBaseUrl(), session.access_token));
      this.socket = socket;
      this.socketAccessToken = session.access_token;
      this.readyForDebates = false;
      this.sentScopes.clear();
      this.confirmedScopes.clear();
      this.refusedScopes.clear();
      // Pending check retries keep their timers, so READY skips them and each goes out when due.
      this.scheduleTokenRotation(session);
      this.handshakeTimer = setTimeout(() => this.forceReconnect(socket), HANDSHAKE_TIMEOUT_MS);

      socket.onopen = () => undefined;
      socket.onmessage = event => this.handleMessage(socket, event.data);
      socket.onerror = () => this.forceReconnect(socket);
      socket.onclose = () => this.handleClose(socket);
    } catch {
      if (!this.enabled || generation !== this.connectionGeneration) return;
      this.setSnapshot({ status: 'degraded', paused: true, pauseReason: 'session' });
      this.scheduleReconnect();
    }
  }

  private connectAnonymous() {
    if (!this.enabled || this.socket || this.parked) return;
    ++this.connectionGeneration;
    const socket = this.createWebSocket(gatewayWebSocketUrl(this.getApiBaseUrl(), null));
    this.socket = socket;
    this.socketAccessToken = null;
    this.readyForDebates = false;
    this.sentScopes.clear();
    this.confirmedScopes.clear();
    this.refusedScopes.clear();
    this.handshakeTimer = setTimeout(() => this.forceReconnect(socket), HANDSHAKE_TIMEOUT_MS);
    socket.onopen = () => undefined;
    socket.onmessage = event => this.handleMessage(socket, event.data);
    socket.onerror = () => this.forceReconnect(socket);
    socket.onclose = event => this.handleClose(socket, event?.code);
  }

  private handleMessage(socket: WebSocketLike, value: unknown) {
    if (socket !== this.socket || typeof value !== 'string') return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(value) as unknown;
    } catch {
      return;
    }
    if (!isGatewayEnvelope(parsed)) return;
    const envelope = parsed;
    if (typeof envelope.seq === 'number') this.lastSequence = Math.max(this.lastSequence ?? 0, envelope.seq);

    switch (envelope.op) {
      case 'HELLO':
        this.handleHello(envelope.payload);
        break;
      case 'READY':
        this.handleReady(envelope.payload);
        break;
      case 'EVENT':
        if (typeof envelope.room_id === 'string') this.handleRoomEvent(envelope.room_id, envelope.payload);
        else if (!this.anonymous) this.handleEvent(envelope.payload);
        break;
      case 'HEARTBEAT_ACK':
        this.heartbeatsAwaitingAck = 0;
        if (this.presenceTransitionPending) this.sendHeartbeat();
        break;
      case 'RESUME':
        this.breakChatRooms();
        this.queueBroadReconcile();
        break;
      case 'ERROR':
        if (isEventsLagged(envelope.payload)) {
          this.breakChatRooms();
          this.queueBroadReconcile();
        } else if (this.anonymous && isAnonymousCapacityError(envelope.payload)) {
          this.parkForCapacity();
        } else if (this.anonymous && this.refuseScope(envelope.payload, 'subscription_limit_reached')) {
          // That room alone polls; the socket and its other rooms stay up.
        } else if (isRateLimited(envelope.payload)) {
          // Signed out, geo-chat closes the socket after any limited command, so reconnecting is the
          // only recovery either way; READY on the new socket resends every room.
          const retryDelayMs = rateLimitRetryDelayMs(envelope.payload);
          // Loud on purpose, and distinct from every other pause. This one is *our* fault: we sent
          // more gateway commands than `gateway_commands_by_session` allows, so waiting does not fix
          // it — sending fewer does. It reads as an ordinary reconnect to the viewer, which is how a
          // subscription bug hid behind the generic banner until GEO-2670 was traced by hand.
          console.error(
            `Debate gateway rate limited; retrying in ${retryDelayMs}ms. This means the client sent ` +
              'too many gateway commands, not that the connection is unhealthy.'
          );
          this.forceReconnect(socket, retryDelayMs, 'rate_limited');
        } else if (isSubscriptionLimitReached(envelope.payload)) {
          // A real ceiling, and reconnecting re-sends the same scopes and hits it again. The
          // account-routed stream keeps working; only the scopes past the limit are lost.
          this.setSnapshot({ status: 'degraded', paused: true, pauseReason: 'subscription_limit' });
        } else if (isAuthenticationExpired(envelope.payload)) {
          // The cached session can still look unexpired, so drop it or the reconnect re-presents it.
          // Only if it is still this socket's: another tab may already have stored a newer one.
          if (getStoredGeoChatAccessToken() === this.socketAccessToken) resetGeoChatSession();
          this.forceReconnect(socket, this.authExpiredReconnectDelayMs(), 'session');
        } else if (this.revokeRoom(envelope.payload)) {
          // That channel alone is gone; the socket and every other subscription stay up.
        } else if (this.refuseForbiddenScope(envelope.payload)) {
          // Only that scope is refused; the socket and every other subscription stay up.
        } else if (this.retryFailedSubscriptionCheck(envelope.payload)) {
          // Transient, and only for that scope; it is re-sent on its own backoff.
        } else if (this.canRecoverFromError()) {
          // Anything else is not known to be permanent, and parking here was a dead end: nothing in
          // this branch closes the socket, so heartbeats keep being acked, `heartbeatsAwaitingAck`
          // never reaches two, and `forceReconnect` is never reached. The connection stayed up in a
          // state the client had already declared dead, for the rest of the session, with no path
          // back to `ready` — a scope-level rejection took the account-level stream down with it.
          // Recycle the socket instead, on the usual backoff (GEO-2650).
          this.lastErrorReconnectAt = Date.now();
          this.forceReconnect(socket);
        } else {
          // Already tried that recently, so the error is reproducing rather than transient and
          // another reconnect would spin: `reconnectAttempt` resets on a successful invalidation
          // flush, which a fresh connection performs before the error recurs, so the backoff would
          // never actually grow. Park, and let the degraded poll carry correctness.
          this.setSnapshot({ status: 'degraded', paused: true, pauseReason: 'error' });
        }
        break;
    }
  }

  private handleHello(payload: unknown) {
    if (isRecord(payload) && typeof payload.heartbeat_interval_ms === 'number') {
      this.heartbeatIntervalMs = Math.max(1_000, payload.heartbeat_interval_ms);
    }
    this.heartbeatsAwaitingAck = 0;
    this.presenceTransitionPending = false;
    this.sendHeartbeat();
  }

  private handleReady(payload: unknown) {
    this.clearTimer('handshake');
    const ready = isRecord(payload) ? (payload as ReadyPayload) : {};
    this.capabilities = Array.isArray(ready.capabilities)
      ? ready.capabilities.filter((capability): capability is string => typeof capability === 'string')
      : EMPTY_CAPABILITIES;
    const supportsDebates = this.capabilities.includes(CAPABILITY);
    if (!supportsDebates) {
      this.breakChatRooms();
      this.readyForDebates = false;
      this.setSnapshot({ status: 'degraded', paused: true, pauseReason: 'unsupported' });
      return;
    }

    const firstReadyForSocket = !this.readyForDebates;
    this.readyForDebates = true;
    if (!this.anonymous) this.setSnapshot({ status: 'ready', paused: false, pauseReason: null });

    // Signed out, each room refetches once READY confirms it, below.
    if (firstReadyForSocket && !this.anonymous) {
      this.queueBroadReconcile();
      if (this.hasReachedReady) {
        if (this.lastSequence !== null) this.sendEnvelope('RESUME', {}, this.lastSequence);
      }
      this.hasReachedReady = true;
    }

    const readyScopes = new Set<string>();
    for (const subscription of Array.isArray(ready.subscriptions) ? ready.subscriptions : []) {
      const scope = parseScope(subscription);
      if (scope) readyScopes.add(scopeKey(scope));
    }

    for (const key of this.confirmedScopes) {
      if (!readyScopes.has(key)) this.loseScope(key);
    }

    const newlyConfirmed: DebateGatewayScope[] = [];
    for (const key of readyScopes) {
      this.clearSubscriptionRetry(key);
      const retained = this.scopes.get(key);
      if (!retained || this.confirmedScopes.has(key)) continue;
      this.confirmedScopes.add(key);
      // The retained spelling, which is what the query keys were built from.
      newlyConfirmed.push(retained.scope);
    }
    // Spread on a socket's first READY (a reconnect); a later one confirms a scope the viewer just opened.
    this.withInvalidationSpread(firstReadyForSocket, () => {
      for (const scope of newlyConfirmed) this.queueScopeReconcile(scope);
    });

    for (const { scope } of this.scopes.values()) this.sendSubscription(scope, 'SUBSCRIBE');
    this.scopesChanged();
  }

  /**
   * `subscription_revoked` (GEO-3818): removed from a channel, or its read policy tightened past
   * the viewer. Not re-sent; the room list is re-read so the channel drops out of it.
   */
  private revokeRoom(payload: unknown) {
    if (!isRecord(payload) || payload.code !== 'subscription_revoked') return false;
    const scope = parseScope(payload.subscription);
    if (!scope || scope.scope !== 'chat-room') return false;
    const key = scopeKey(scope);
    this.sentScopes.delete(key);
    this.loseScope(key);
    this.clearSubscriptionRetry(key);
    if (this.scopes.has(key)) {
      this.refusedScopes.add(key);
      this.revokedRooms.add(dashlessId(scope.room_id));
    }
    this.queueChannelList(scope.space_id);
    this.scopesChanged();
    return true;
  }

  /** Every cached room list of the space, with or without archived channels. */
  private queueChannelList(spaceId: string) {
    this.queueQuery(spaceChatQueryKeys.roomsRoot(spaceId, this.anonymous ? null : this.accountKey));
  }

  /** A space chat room's message event (GEO-3422): applied to the cached room, never refetched. */
  private handleRoomEvent(roomId: string, payload: unknown) {
    const channelEvent = parseSpaceChannelRoomEvent(payload);
    if (channelEvent) {
      this.applyChannelRoomEvent(channelEvent);
      return;
    }
    const event = parseSpaceChatRoomEvent(payload);
    const key = this.chatRoomQueryKey(roomId);
    if (!key) return;
    if (!event) {
      // A message that can't be read is one missed; other kinds of event hide none.
      if (isRecord(payload) && payload.event_type === 'message.created') this.breakChatRooms(roomId);
      return;
    }
    const viewer = this.anonymous ? null : currentChatViewer();
    this.queryClient.setQueryData<SpaceChatState>(key, current =>
      current ? withRoomEvent(current, event, viewer) : current
    );
  }

  /**
   * GEO-3818. `channel.updated` patches the cached rows when newer, then the list is re-read for
   * the viewer's rights; `channel.members_changed` re-reads the channel's people.
   */
  private applyChannelRoomEvent(event: SpaceChannelRoomEvent) {
    if (event.type === 'members_changed') {
      const key = this.accountQueryKey('space-chat-members', dashlessId(event.roomId));
      if (key) this.queueQuery(key);
      return;
    }
    const { room } = event;
    const root = spaceChatQueryKeys.roomsRoot(room.space_id, this.anonymous ? null : this.accountKey);
    this.queryClient.setQueriesData<SpaceChatRoomsData>({ queryKey: root }, current =>
      current ? withChannelUpdate(current, room) : current
    );
    // Signed out the patch is all there is; signed in, the viewer's rights may have changed.
    if (!this.anonymous) this.queueQuery(root);
  }

  private handleEvent(payload: unknown) {
    if (!isDebateEvent(payload) || this.recentEventIds.has(payload.event_id)) return;
    this.rememberEvent(payload.event_id);
    const spread = DEBATE_EVENT_AUDIENCE[payload.event_type] === 'broadcast';
    // The channel list re-read is heavier and every space viewer makes it, so it spreads wider.
    const spreadMs =
      payload.event_type === 'space.channels_changed' ? CHANNEL_LIST_SPREAD_MS : BROADCAST_INVALIDATION_SPREAD_MS;
    this.withInvalidationSpread(spread, () => this.applyEvent(payload), spreadMs);
  }

  /** Spread: one draw for every key `queue` adds, so several keys don't take the earliest of many. */
  private withInvalidationSpread(spread: boolean, queue: () => void, spreadMs = BROADCAST_INVALIDATION_SPREAD_MS) {
    const previous = this.invalidationSpreadDelayMs;
    if (!spread) this.invalidationSpreadDelayMs = 0;
    else if (previous === 0) this.invalidationSpreadDelayMs = this.random() * spreadMs;
    try {
      queue();
    } finally {
      this.invalidationSpreadDelayMs = previous;
    }
  }

  private applyEvent(payload: DebateInvalidationEvent) {
    const identifiers = payload.payload;

    switch (payload.event_type) {
      case 'debate.activity_changed':
        this.queueAccountActivity();
        break;
      case 'debate.claims_changed': {
        if (identifiers.space_id) {
          this.queueClaims(identifiers.space_id, identifiers.claim_entity_ids);
        }
        // Applied at once, before the refetch above can know about it.
        const response = remoteClaimResponseFromEvent(identifiers);
        if (response) publishRemoteClaimResponse(response);
        break;
      }
      case 'debate.state_changed':
        if (identifiers.debate_id) this.queueQuery(['debates', 'detail', dashlessId(identifiers.debate_id)]);
        if (identifiers.space_id) this.queueQuery(['debates', 'space', identifiers.space_id]);
        // Not history, though a debate ending is when its row joins the Requests timeline's past. This
        // reaches space and debate subscribers for any public debate and fires many times within one,
        // and carries neither its state nor whose it is, so refreshing on it re-asked every page held
        // for debates that aren't the viewer's. Their own ending changes their activity, which this
        // refreshes; the timeline refreshes history when the debate leaves it (`useRefreshHistoryWhenLiveEnds`).
        this.queueAccountActivity();
        break;
      case 'debate.rematch_changed':
        if (identifiers.rematch_session_id) {
          this.queueAccountQuery('rematch', identifiers.rematch_session_id);
        }
        this.queueAccountActivity();
        break;
      case 'debate.media_changed':
        if (identifiers.debate_id) {
          this.queueQuery(['debates', 'media', dashlessId(identifiers.debate_id)]);
          this.queueQuery(['debates', 'detail', dashlessId(identifiers.debate_id)]);
          this.queueQuery(['debates', 'transcript', dashlessId(identifiers.debate_id)]);
        }
        if (identifiers.space_id) this.queueQuery(['debates', 'space', identifiers.space_id]);
        break;
      case 'debate.share_prompts_changed':
        this.queueAccountQuery('share-prompts');
        break;
      // Also carries scheduled requests and room arrivals, so the scheduled and room reads go too.
      case 'debate.requests_changed':
        this.queueAccountQuery('requests');
        this.queueAccountQuery('scheduled-debates');
        this.queueAccountQuery('upcoming-rooms');
        this.queueAccountQuery('room');
        // A request ending moves it from the live lists into the Requests timeline's past (GEO-3463).
        this.queueAccountQuery('history');
        // A pending scheduled request holds its time for both people (GEO-3532), so one arriving or
        // ending changes who is free when, for whoever did not press the button.
        this.queueAccountQuery('schedulable-people');
        this.queueAccountQuery('peer-schedule');
        this.queueAccountActivity();
        break;
      case 'debate.matchmaking_changed':
        this.queueMatchmakingSections(identifiers.sections);
        break;
      // GEO-3133. Sent to matchmaking subscribers: the lobbies card, and a lobby page whose viewer
      // is not inside, which `debate.lobby_changed` does not reach.
      case 'debate.lobbies_changed': {
        const patch = parseLobbyCardPatch(identifiers.lobby_card);
        const lobbyId = identifiers.lobby_id ? dashlessId(identifiers.lobby_id) : null;
        if (!patch) {
          // Card-less: a lobby was created, opened or closed. Any lobby, so not history: this goes to
          // every matchmaking subscriber, and one the viewer was in reaches them as
          // `debate.my_lobby_changed` too, which does refresh it.
          this.queueAccountQuery('lobbies');
          if (lobbyId) this.queueAccountQuery('lobby', lobbyId);
        } else {
          this.holdLobbyPatch(patch);
          if (lobbyId && !this.isInsideLobby(lobbyId)) this.queueAccountQuery('lobby', lobbyId);
        }
        break;
      }
      // Sent to this viewer alone when their own standing in a lobby changes.
      // A ban, unban or reminder can change the viewer's lobby page without a `debate.lobby_changed`.
      case 'debate.my_lobby_changed':
        this.queueAccountQuery('lobbies');
        this.queueAccountQuery('my-lobby');
        // A lobby the viewer joined closing belongs in their history now.
        this.queueAccountQuery('history');
        if (identifiers.lobby_id) this.queueAccountQuery('lobby', dashlessId(identifiers.lobby_id));
        break;
      // GEO-3131. Sent to the lobby's present members.
      // `sections: ["claims"]` means only the In this room list changed; `["people"]`, only the view
      // (a pair's round or recording).
      case 'debate.lobby_changed': {
        if (!identifiers.lobby_id) break;
        const lobbyId = dashlessId(identifiers.lobby_id);
        const only = identifiers.sections?.length === 1 ? identifiers.sections[0] : null;
        if (only !== 'claims') this.queueAccountQuery('lobby', lobbyId);
        if (only !== 'people') this.queueAccountQuery('lobby-claims', lobbyId);
        break;
      }
      // GEO-3135. Full state to the roster: replaces the cached copy when newer, never refetches.
      // An empty cache is seeded only for a lobby on screen (its GET in flight or failed), never for
      // one the page isn't showing.
      case 'debate.lobby_highlights_changed': {
        const highlights = parseLobbyHighlights(identifiers.lobby_highlights);
        if (!highlights || !this.accountKey) break;
        const key = ['debates', 'account', this.accountKey, 'lobby-highlights', dashlessId(highlights.lobby_id)];
        const query = this.queryClient.getQueryCache().find({ queryKey: key, exact: true });
        const shown = query !== undefined && (query.state.fetchStatus === 'fetching' || query.getObserversCount() > 0);
        this.queryClient.setQueryData<LobbyHighlightsState>(key, current =>
          current || shown ? withLobbyHighlights(current, highlights) : current
        );
        break;
      }
      // GEO-3273. Full state to the roster: laid over the cached view when newer, never refetches.
      // Guests get the lists from their polled guest view instead.
      case 'debate.lobby_claim_lists_changed': {
        const lists = parseLobbyClaimLists(identifiers.lobby_claim_lists);
        if (!lists || !this.accountKey) break;
        this.queryClient.setQueryData<DebateLobbyView>(
          ['debates', 'account', this.accountKey, 'lobby', dashlessId(lists.lobby_id)],
          current => (current ? withLobbyClaimLists(current, lists) : current)
        );
        break;
      }
      // GEO-3129. Coalesced to the roster; patches the cached view, never refetches.
      case 'debate.lobby_guests_changed': {
        const count = identifiers.guest_count;
        if (!identifiers.lobby_id || !this.accountKey) break;
        if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) break;
        this.queryClient.setQueryData<DebateLobbyView>(
          ['debates', 'account', this.accountKey, 'lobby', dashlessId(identifiers.lobby_id)],
          current => (current ? { ...current, guest_count: count } : current)
        );
        break;
      }
      // GEO-3419. A live row is patched in place when newer; anything else refetches, narrowed by a
      // rowless event's `change` (GEO-3420).
      case 'space.channels_changed':
        if (identifiers.space_id) this.queueChannelList(identifiers.space_id);
        break;
      // GEO-3818. A hint, counted into the cached list; the list itself is re-read on focus and lag.
      case 'space.channel_activity': {
        const activity = parseSpaceChannelActivity(identifiers);
        if (!activity || this.anonymous) break;
        const viewer = currentChatViewer();
        const shown = getShownChatRoom();
        this.queryClient.setQueriesData<SpaceChatRoomsData>(
          { queryKey: spaceChatQueryKeys.roomsRoot(activity.spaceId, this.accountKey) },
          current => (current ? withChannelActivity(current, activity, viewer, shown) : current)
        );
        break;
      }
      case 'debate.space_calls_changed': {
        if (!identifiers.space_id) break;
        const listKey = spaceCallKeys.list(identifiers.space_id);
        const patch = parseSpaceCallPatch(identifiers.space_call);
        const lobbyRoot = this.accountQueryKey('lobby');
        // A call opened early: its pre-call page would otherwise wait for its own opens_at.
        if (patch && patch.status !== 'scheduled' && lobbyRoot) {
          const callId = patch.call.call_id;
          const filters = {
            queryKey: lobbyRoot,
            predicate: (query: Query) => isPreOpenViewOfCall(query.state.data as DebateLobbyView | undefined, callId),
          };
          // Rows mostly carry roster changes; only a cached pre-call view needs a read.
          if (this.queryClient.getQueryCache().findAll(filters).length > 0) {
            this.queueInvalidation(`pre-open-call:${dashlessId(callId)}`, { ...filters, refetchType: 'active' });
          }
        }
        if (!patch || patch.status !== 'live') {
          const refetch = spaceCallsRefetch(patch ? undefined : identifiers.change);
          if (refetch.list) this.queueQuery(listKey);
          if (refetch.past) this.queueQuery(spaceCallKeys.past(identifiers.space_id));
          if (refetch.preOpen && lobbyRoot) {
            const spaceId = identifiers.space_id;
            this.queueInvalidation(`pre-open-calls:${dashlessId(spaceId)}`, {
              queryKey: lobbyRoot,
              predicate: query => isPreOpenCallView(query.state.data as DebateLobbyView | undefined, spaceId),
              refetchType: 'active',
            });
          }
          if (!patch && identifiers.lobby_id) this.queueAccountQuery('lobby', dashlessId(identifiers.lobby_id));
          break;
        }
        this.queryClient.setQueriesData<SpaceCallsResponse>({ queryKey: listKey }, list =>
          list ? withSpaceCallPatch(list, patch) : list
        );
        break;
      }
    }
  }

  /** Connected to that lobby's page here, so `debate.lobby_changed` already keeps it current. */
  private isInsideLobby(lobbyId: string) {
    if (!this.accountKey) return false;
    const view = this.queryClient.getQueryData<DebateLobbyView>([
      'debates',
      'account',
      this.accountKey,
      'lobby',
      lobbyId,
    ]);
    return view?.viewer.connected === true;
  }

  /**
   * Applies a card patch and holds it, so a GET that read the list before the patch cannot undo it.
   * A GET in flight is never cancelled for a patch: patches can outpace its round trip.
   */
  private holdLobbyPatch(patch: DebateLobbyCardPatch) {
    const id = dashlessId(patch.lobby.lobby_id);
    const held = this.heldLobbyPatches.get(id);
    if (held && Date.parse(held.asOf) >= Date.parse(patch.asOf)) return;
    this.heldLobbyPatches.set(id, patch);
    this.overlayHeldLobbyPatches();
  }

  /** Lays held patches over the cached list. `fetched`, a GET's result, also drops those it has caught up with. */
  private overlayHeldLobbyPatches(fetched?: DebateLobbiesResponse) {
    if (!this.accountKey) return;
    this.overlayHeldPatchesOnCalendars();
    const key = ['debates', 'account', this.accountKey, 'lobbies'];
    const list = this.queryClient.getQueryData<DebateLobbiesResponse>(key);
    if (list) {
      let next = list;
      for (const patch of this.heldLobbyPatches.values()) next = applyLobbyCardPatch(next, patch);
      if (next !== list) this.queryClient.setQueryData(key, next);
    }
    // After the overlay: a read that predates a patch needs it laid over before it can go.
    if (fetched) this.releaseCaughtUpPatches(fetched.lobbies);
  }

  /**
   * Releases the held patches a fetched read (the list, or a calendar week) has caught up with,
   * called once that read's data has had the held patches laid over it.
   *
   * Not while any lobby read is still in flight: one may predate a patch, and its landing needs the
   * patch held to lay it back over. The catch-up is remembered instead and released once the last
   * read in flight lands, even if that read does not include the lobby. A newer patch held since
   * then is not the one caught up with, so it stays.
   */
  private releaseCaughtUpPatches(rows: DebateLobbySummary[]) {
    if (!this.accountKey) return;
    for (const row of rows) {
      const id = dashlessId(row.lobby_id);
      const held = this.heldLobbyPatches.get(id);
      if (held && row.as_of && Date.parse(row.as_of) >= Date.parse(held.asOf)) this.caughtUpPatches.set(id, held.asOf);
    }
    if (this.queryClient.isFetching({ queryKey: ['debates', 'account', this.accountKey, 'lobbies'] }) > 0) return;
    for (const [id, asOf] of this.caughtUpPatches) {
      if (this.heldLobbyPatches.get(id)?.asOf === asOf) this.heldLobbyPatches.delete(id);
    }
    this.caughtUpPatches.clear();
  }

  /**
   * Lays held patches over every cached calendar week (GEO-3300), so a lobby's headcount and who is
   * going stay current there too. A week's own row newer than a patch is left as it is.
   */
  private overlayHeldPatchesOnCalendars() {
    if (!this.accountKey || this.heldLobbyPatches.size === 0) return;
    const patches = [...this.heldLobbyPatches.values()];
    this.queryClient.setQueriesData<DebateLobbyCalendarResponse>(
      { queryKey: ['debates', 'account', this.accountKey, 'lobbies', 'calendar'] },
      // `undefined` leaves a week untouched, so one no patch changes is not rewritten.
      week => {
        if (!week) return undefined;
        const next = patches.reduce(applyLobbyCardPatchToCalendar, week);
        return next === week ? undefined : next;
      }
    );
  }

  private queueMatchmakingSections(sections?: MatchmakingSection[]) {
    const changed = sections?.length ? sections : MATCHMAKING_SECTIONS;
    for (const section of changed) {
      if (section === 'people') this.queueAccountQuery('people');
      if (section === 'claims') this.queueAccountQuery('matchmaking-claims');
      if (section === 'matches') this.queueAccountQuery('matches');
    }
  }

  private rememberEvent(eventId: string) {
    this.recentEventIds.add(eventId);
    this.recentEventIdOrder.push(eventId);
    if (this.recentEventIdOrder.length <= MAX_RECENT_EVENT_IDS) return;
    const expired = this.recentEventIdOrder.shift();
    if (expired) this.recentEventIds.delete(expired);
  }

  private queueScopeReconcile(scope: DebateGatewayScope) {
    if (scope.scope === 'space') {
      this.queueQuery(['debates', 'claims', scope.space_id]);
      this.queueQuery(['debates', 'space', scope.space_id]);
      this.queueQuery(spaceCallKeys.list(scope.space_id));
      this.queueQuery(spaceCallKeys.past(scope.space_id));
      return;
    }
    if (scope.scope === 'chat-room') {
      // Room events are not replayed across a reconnect.
      const key = this.chatRoomQueryKey(scope.room_id);
      if (key) this.queueQuery(key);
      return;
    }
    if (scope.scope === 'matchmaking') {
      this.queueMatchmakingSections();
      // `debate.lobbies_changed` rides this scope too.
      this.queueAccountQuery('lobbies');
      this.queueAccountQuery('lobby');
      this.queueAccountQuery('lobby-claims');
      return;
    }
    this.queueQuery(['debates', 'detail', dashlessId(scope.debate_id)]);
    this.queueQuery(['debates', 'media', dashlessId(scope.debate_id)]);
    this.queueQuery(['debates', 'transcript', dashlessId(scope.debate_id)]);
  }

  /** After a (re)connect, which every viewer of a restarted gateway makes together; spread. */
  private queueBroadReconcile() {
    this.withInvalidationSpread(true, () => this.queueBroadReconcileNow());
  }

  private queueBroadReconcileNow() {
    if (this.anonymous) {
      for (const { scope } of this.scopes.values()) this.queueScopeReconcile(scope);
      return;
    }
    this.queueInvalidation(BROAD_INVALIDATION_KEY, {
      predicate: query => {
        const root = query.queryKey[0];
        return (
          root === 'debates' ||
          isClaimResponseSummaryQueryKey(query.queryKey) ||
          isParticipantPositionsQueryKey(query.queryKey)
        );
      },
      refetchType: 'active',
    });
  }

  /** A profile's `can_challenge` folds in the viewer's own activity, so it goes stale with it. */
  private queueAccountActivity() {
    this.queueAccountQuery('activity');
    this.queueAccountQuery('profile');
  }

  private queueAccountQuery(
    kind:
      | 'activity'
      | 'rematch'
      | 'share-prompts'
      | 'profile'
      | 'people'
      | 'matchmaking-claims'
      | 'matches'
      | 'requests'
      | 'scheduled-debates'
      | 'upcoming-rooms'
      | 'room'
      | 'space-chat'
      | 'lobbies'
      | 'lobby'
      | 'lobby-claims'
      | 'my-lobby'
      | 'history'
      | 'schedulable-people'
      | 'peer-schedule',
    id?: string
  ) {
    const queryKey = this.accountQueryKey(kind, id);
    if (!queryKey) return;
    if (kind === 'history' && historyRouteMissing(this.queryClient.getQueryState(queryKey))) return;
    this.queueQuery(queryKey);
  }

  /** The room's cache: public signed out, under the account signed in. */
  private chatRoomQueryKey(roomId: string): QueryKey | null {
    return this.anonymous ? spaceChatQueryKeys.public(roomId) : this.accountQueryKey('space-chat', dashlessId(roomId));
  }

  /** This account's key for `kind`, as `debateQueryKeys` spells it; `null` signed out. */
  private accountQueryKey(kind: string, id?: string): QueryKey | null {
    if (!this.accountKey) return null;
    return id ? ['debates', 'account', this.accountKey, kind, id] : ['debates', 'account', this.accountKey, kind];
  }

  /**
   * The Requests timeline's past (GEO-3463) and a space's past calls (GEO-3885) are infinite queries,
   * and refetching one re-requests every page it holds, one after the other. While nobody is looking at it, the pages past the first are
   * dropped, so the panel opening next asks for one page and the rest load again, from that page's
   * cursor, as the viewer scrolls back. While it is on screen it keeps them all: trimming then would
   * pull the rows the viewer is reading out from under them on every request that changes. Replacing
   * the first page and keeping the rest would be cheaper but wrong: new items push older ones off it,
   * and the old second page's cursor starts after them, so they would fall into a gap no page covers.
   *
   * After the cancel, so a page still in flight cannot land on top and bring the rest back.
   *
   * The cut is not a fetch, so it keeps the data's age and any invalidation: `setQueryData` would
   * stamp the pages fresh and clear `isInvalidated`, and the tab opening again inside `staleTime`
   * would then skip the refetch an ended request was waiting on. A fetch cancelled on the way here
   * (`cancelled`) was one somebody wanted, so it leaves the query invalidated too.
   */
  private keepFirstHistoryPage(queryKey: QueryKey, { cancelled = false }: { cancelled?: boolean } = {}) {
    const query = this.queryClient.getQueryCache().find({ queryKey, exact: true });
    if (!query || query.getObserversCount() > 0) return;
    const stale = cancelled || query.state.isInvalidated;
    const data = query.state.data as InfiniteData<unknown, unknown> | undefined;
    if (data && data.pages.length > 1) {
      this.queryClient.setQueryData<InfiniteData<unknown, unknown>>(
        queryKey,
        { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) },
        { updatedAt: query.state.dataUpdatedAt }
      );
    }
    if (stale) void this.queryClient.invalidateQueries({ queryKey, exact: true, refetchType: 'none' });
  }

  /**
   * History's last observer going away — the Requests tab closing — cuts it to its first page then,
   * not at the next event: paging back ten pages, closing and coming back after it had gone stale
   * otherwise re-asked all ten on the way in. A page still loading is cancelled first, as at a flush,
   * so it cannot land and bring the rest back.
   */
  private trimUnwatchedHistory(query: Query) {
    if (query.getObserversCount() > 0) return;
    const { queryKey } = query;
    if (query.state.fetchStatus !== 'fetching') {
      this.keepFirstHistoryPage(queryKey);
      return;
    }
    void this.queryClient
      .cancelQueries({ queryKey, exact: true })
      .then(() => this.keepFirstHistoryPage(queryKey, { cancelled: true }));
  }

  private queueClaims(spaceId: string, claimEntityIds?: string[]) {
    if (!claimEntityIds?.length) {
      this.queueQuery(['debates', 'claims', spaceId]);
      return;
    }
    let changedClaims = this.pendingChangedClaimsBySpace.get(spaceId);
    if (!changedClaims) {
      changedClaims = new Set();
      this.pendingChangedClaimsBySpace.set(spaceId, changedClaims);
    }
    for (const claimEntityId of claimEntityIds) changedClaims.add(claimEntityId);
    const changedResponseTargets = new Set(
      [...changedClaims].flatMap(entityId =>
        (['stance'] as const).map(responseKind => claimResponseTargetKey({ entityId, responseKind }))
      )
    );
    this.queueInvalidation(`claims:${spaceId}`, {
      predicate: query => {
        const [root, kind, querySpaceId, queryClaimIds] = query.queryKey;
        const isDebateSpaceClaimQuery = root === 'debates' && kind === 'claims' && querySpaceId === spaceId;
        const isDebateClaimQuery =
          isDebateSpaceClaimQuery &&
          // `'all'` is what `debateQueryKeys.claims` stores for a whole-space subscription — it
          // covers every claim in the space, so any change in it lands. Requiring an array here
          // left the browse panel's list stale until a reconnect.
          (queryClaimIds === 'all' ||
            (Array.isArray(queryClaimIds) &&
              queryClaimIds.some(claimId => typeof claimId === 'string' && changedClaims.has(claimId))));
        if (isDebateClaimQuery) return true;

        // The rematch picker lists claims from many spaces and draws both participants' sides, so
        // it has to refresh whenever *anyone's* response lands — its own subscription only covers
        // the viewer's. Without this the opponent's choices appeared only after rejoining.
        //
        // Scoped to the batches that hold a changed claim, though. The picker keeps a batch per
        // hundred ids across every space on screen; refreshing all of them for one response
        // cancelled every in-flight batch on each event and, with round trips slower than the
        // event rate, none of them ever landed. The id-less query is the session's own list —
        // any response can add a row to it — so that one always refreshes.
        const [, accountSegment, , rematchSegment, , claimsSegment, rematchClaimIds] = query.queryKey;
        if (accountSegment === 'account' && rematchSegment === 'rematch' && claimsSegment === 'claims') {
          return (
            !Array.isArray(rematchClaimIds) ||
            rematchClaimIds.length === 0 ||
            rematchClaimIds.some(claimId => typeof claimId === 'string' && changedClaims.has(claimId))
          );
        }

        // The rematch picker reads both participants' sides straight from the graph; any response
        // landing in a space it watches may be one of theirs. One query, so no need to narrow.
        if (isParticipantPositionsQueryKey(query.queryKey)) return true;

        return isClaimResponseSummaryQueryKey(query.queryKey, {
          spaceId,
          targetKeys: changedResponseTargets,
        });
      },
      refetchType: 'active',
    });
  }

  private queueQuery(queryKey: QueryKey) {
    this.queueInvalidation(`query:${JSON.stringify(queryKey)}`, { queryKey, refetchType: 'active' });
  }

  private queueInvalidation(key: string, filters: InvalidationFilters) {
    if (key === BROAD_INVALIDATION_KEY) {
      this.pendingInvalidations.clear();
      this.pendingChangedClaimsBySpace.clear();
    }
    // A pending broad invalidation covers this one; only an unspread one brings its flush sooner.
    if (key !== BROAD_INVALIDATION_KEY && this.pendingInvalidations.has(BROAD_INVALIDATION_KEY)) {
      if (this.invalidationSpreadDelayMs > 0) return;
    } else {
      this.pendingInvalidations.set(key, filters);
    }
    // One flush for everything pending, at the earliest time asked for.
    const delay = INVALIDATION_COALESCE_MS + this.invalidationSpreadDelayMs;
    const dueAt = Date.now() + delay;
    if (this.invalidationTimer) {
      if (dueAt >= this.invalidationDueAt) return;
      clearTimeout(this.invalidationTimer);
    }
    this.invalidationDueAt = dueAt;
    this.invalidationTimer = setTimeout(() => {
      this.invalidationTimer = null;
      const invalidations = [...this.pendingInvalidations.values()];
      this.pendingInvalidations.clear();
      this.pendingChangedClaimsBySpace.clear();
      void this.flushInvalidations(invalidations);
    }, delay);
  }

  private async flushInvalidations(invalidations: InvalidationFilters[], attempt = 0) {
    const results = await Promise.allSettled(
      invalidations.map(async queryFilters => {
        const matches = (query: Query) => queryFilters.predicate === undefined || queryFilters.predicate(query);
        // Cancelling stops a stale in-flight response from overwriting the fresh refetch — which
        // only matters once there is data to overwrite. A query still on its first load has none;
        // aborting it restarts a request that was about to land, and on a screen with slow round
        // trips and frequent events that restart repeated until nothing ever landed.
        //
        // The rematch picker's positions batches are never cancelled, loaded or not. They are one
        // request per page of claims on screen, and responses land on them faster than the round
        // trips complete; restarting every batch on every event starved the list of updates for as
        // long as the other side kept responding. A batch in flight is left to land and is then
        // asked again, so the answer on screen is never older than the event that prompted it.
        //
        // History on screen is the same: its refetch re-asks every page it holds, one after another,
        // and `requests_changed` comes faster than that for a viewer paged a few pages back.
        const inFlightLeftToLand = this.queryClient.getQueryCache().findAll({
          ...queryFilters,
          fetchStatus: 'fetching',
          predicate: query => isLeftToLandAtFlush(query) && matches(query),
        });
        await this.queryClient.cancelQueries({
          ...queryFilters,
          predicate: query => query.state.data !== undefined && !isLeftToLandAtFlush(query) && matches(query),
        });
        // Every query the flush matches, a broad reconcile's too.
        for (const query of this.queryClient.getQueryCache().findAll({
          ...queryFilters,
          predicate: query => isFirstPageRefetchQueryKey(query.queryKey) && matches(query),
        })) {
          this.keepFirstHistoryPage(query.queryKey);
        }
        // `cancelRefetch: false`: a refetch of a query still fetching joins that request instead
        // of aborting it. Everything this flush meant to cancel has been cancelled above.
        //
        // The re-ask runs whether or not the invalidation settled cleanly: a hook-side refresh can
        // cancel one joined batch, and that one batch's `CancelledError` must not cost every other
        // batch in this flush the refetch that brings it past the event.
        try {
          await this.queryClient.invalidateQueries(queryFilters, { throwOnError: true, cancelRefetch: false });
        } finally {
          if (inFlightLeftToLand.length > 0) {
            await this.queryClient.refetchQueries(
              {
                type: 'active',
                predicate: query => inFlightLeftToLand.some(batch => batch.queryHash === query.queryHash),
              },
              { throwOnError: true, cancelRefetch: false }
            );
          }
        }
      })
    );

    // `stop()` may have run while the refetches were in flight; a stopped client owns no socket to
    // recycle and no queries to retry.
    if (!this.enabled) return;

    // `allSettled` preserves order, so a rejection at index i belongs to invalidations[i] — keep the
    // pairing so only the filters that actually failed transiently get flushed again.
    const retryable: InvalidationFilters[] = [];
    const actions: InvalidationRecovery[] = [];
    results.forEach((result, index) => {
      if (result.status !== 'rejected') return;
      const action = invalidationFailureRecovery(result.reason);
      if (action === 'retry') retryable.push(invalidations[index]);
      actions.push(action);
    });
    const recovery = actions.reduce<InvalidationRecovery>(
      (worst, action) => (invalidationRecoveryPriority[action] > invalidationRecoveryPriority[worst] ? action : worst),
      'ignore'
    );

    if (recovery === 'reauthenticate' || recovery === 'reconnect') {
      // The socket authenticates with the same session the refetch just used, and
      // `getGeoChatSession` hands back the stored session until it is close to expiry. Without an
      // explicit reset the reconnect would re-present the very credentials the server rejected.
      if (recovery === 'reauthenticate' && !this.anonymous) resetGeoChatSession();
      this.recentEventIds.clear();
      this.recentEventIdOrder.length = 0;
      if (this.socket) this.forceReconnect(this.socket);
      return;
    }

    if (retryable.length > 0 && attempt < MAX_INVALIDATION_RETRIES) {
      // Rate limits and request timeouts say nothing about the socket, so recycling it is the wrong
      // repair. The affected queries are configured with `retry: false`, so if this flush gives up
      // nothing else refetches them — back off and retry the invalidation itself instead.
      this.scheduleInvalidationRetry(retryable, attempt + 1);
      return;
    }

    this.reconnectAttempt = 0;
  }

  private scheduleInvalidationRetry(invalidations: InvalidationFilters[], attempt: number) {
    // Each failed batch keeps its own backoff. Replacing a pending retry with a newer one would
    // drop the older batch's filters, and with `retry: false` on these queries nothing else would
    // ever refetch them. A retry may re-run filters a later flush has since refreshed; that costs
    // one extra refetch of active queries and is accepted over the alternative of losing one.
    const timer = setTimeout(
      () => {
        this.invalidationRetryTimers.delete(timer);
        if (!this.enabled) return;
        void this.flushInvalidations(invalidations, attempt);
      },
      INVALIDATION_RETRY_BASE_MS * 2 ** (attempt - 1)
    );
    this.invalidationRetryTimers.add(timer);
  }

  private sendSubscription(scope: DebateGatewayScope, op: 'SUBSCRIBE' | 'UNSUBSCRIBE') {
    if (!this.readyForDebates || !this.socket || this.socket.readyState !== OPEN) return;
    const key = scopeKey(scope);
    if (op === 'SUBSCRIBE') {
      // A scope waiting on its check backoff is re-sent only by its own timer, not by each READY.
      if (this.sentScopes.has(key) || this.refusedScopes.has(key) || this.subscriptionRetries.get(key)?.timer) return;
      this.sentScopes.add(key);
    }
    if (scope.scope === 'chat-room') {
      const { space_id, room_id, room_kind } = scope;
      this.sendEnvelope(op, { space_id, room_id, room_kind, resume_after_seq: null });
      return;
    }
    this.sendEnvelope(op, scope);
  }

  private sendHeartbeat() {
    this.clearTimer('heartbeat');
    if (!this.socket || this.socket.readyState !== OPEN) return;
    if (this.heartbeatsAwaitingAck >= 2) {
      this.forceReconnect(this.socket);
      return;
    }
    this.heartbeatsAwaitingAck += 1;
    this.presenceTransitionPending = false;
    this.sendEnvelope(
      'HEARTBEAT',
      // No presence signed out: geo-chat keeps none for an anonymous connection.
      this.anonymous
        ? {}
        : this.tabVisible === null
          ? { debate_presence: this.debatePresence }
          : { debate_presence: this.debatePresence, debate_visible: this.tabVisible },
      this.lastSequence
    );
    this.heartbeatTimer = setTimeout(() => this.sendHeartbeat(), this.heartbeatIntervalMs);
  }

  private sendEnvelope(op: string, payload: unknown, seq: number | null = null) {
    if (!this.socket || this.socket.readyState !== OPEN) return;
    this.socket.send(
      JSON.stringify({
        v: 1,
        op,
        seq,
        request_id: null,
        space_id: null,
        room_id: null,
        room_kind: null,
        payload,
      })
    );
  }

  private scheduleTokenRotation(session: DebateGatewaySession) {
    this.clearTimer('token');
    const delay = Math.max(0, new Date(session.expires_at).getTime() - Date.now() - 30_000);
    this.tokenRotationTimer = setTimeout(() => {
      if (this.socket) this.forceReconnect(this.socket);
    }, delay);
  }

  private handleClose(socket: WebSocketLike, code?: number) {
    if (socket !== this.socket) return;
    this.breakChatRooms();
    this.socket = null;
    this.readyForDebates = false;
    this.clearConnectionTimers();
    if (!this.enabled) return;
    if (this.anonymous && code === ANONYMOUS_CAPACITY_CLOSE_CODE) {
      this.parkForCapacity();
      return;
    }
    this.setSnapshot({ status: 'degraded', paused: true, pauseReason: 'disconnected' });
    this.scheduleReconnect();
  }

  /** Turned away for load: no reconnects until `retryAfterFocus`. Readers poll meanwhile. */
  private parkForCapacity() {
    this.parked = true;
    this.clearTimer('reconnect');
    this.disposeSocket();
    this.clearConnectionTimers();
    this.setSnapshot({ status: 'degraded', paused: true, pauseReason: 'capacity' });
  }

  /** Signed out, on window focus: one more try after a capacity refusal. */
  retryAfterFocus() {
    if (!this.anonymous || !this.enabled || !this.parked) return;
    this.parked = false;
    this.setSnapshot({ status: 'connecting', paused: false, pauseReason: null });
    void this.connect();
  }

  private forceReconnect(socket: WebSocketLike, minimumDelayMs = 0, reason: DebateGatewayPauseReason = 'disconnected') {
    if (socket !== this.socket) return;
    this.breakChatRooms();
    this.socket = null;
    this.readyForDebates = false;
    this.clearConnectionTimers();
    socket.onclose = null;
    socket.close();
    if (!this.enabled) return;
    this.setSnapshot({ status: 'degraded', paused: true, pauseReason: reason });
    this.scheduleReconnect(minimumDelayMs);
  }

  /** `false` when the ERROR names no scope (older geo-chat, or a room), leaving the generic path. */
  private refuseForbiddenScope(payload: unknown) {
    return this.refuseScope(payload, 'subscription_forbidden');
  }

  private refuseScope(payload: unknown, code: 'subscription_forbidden' | 'subscription_limit_reached') {
    const scope = subscriptionErrorScope(payload, code);
    if (!scope) return false;
    const key = scopeKey(scope);
    this.sentScopes.delete(key);
    this.loseScope(key);
    this.clearSubscriptionRetry(key);
    if (this.scopes.has(key)) this.refusedScopes.add(key);
    this.scopesChanged();
    return true;
  }

  /** `false` when the ERROR names no scope (older geo-chat), leaving the generic path. */
  private retryFailedSubscriptionCheck(payload: unknown) {
    const scope = subscriptionErrorScope(payload, 'subscription_check_failed');
    if (!scope) return false;
    const key = scopeKey(scope);
    this.sentScopes.delete(key);
    this.loseScope(key);
    this.scopesChanged();
    if (!this.scopes.has(key)) return true;

    const retry = this.subscriptionRetries.get(key) ?? { attempt: 0, timer: null };
    if (retry.timer) clearTimeout(retry.timer);
    const baseDelay = Math.min(30_000, 1_000 * 2 ** retry.attempt);
    const delay = Math.min(30_000, Math.round(baseDelay + baseDelay * 0.2 * this.random()));
    retry.attempt += 1;
    // Survives a reconnect: a retry that comes due while no socket is ready is left to the next READY.
    retry.timer = setTimeout(() => {
      retry.timer = null;
      const retained = this.scopes.get(key);
      if (retained) this.sendSubscription(retained.scope, 'SUBSCRIBE');
    }, delay);
    this.subscriptionRetries.set(key, retry);
    return true;
  }

  private clearSubscriptionRetry(key: string) {
    const retry = this.subscriptionRetries.get(key);
    if (retry?.timer) clearTimeout(retry.timer);
    this.subscriptionRetries.delete(key);
  }

  private clearSubscriptionRetries() {
    for (const retry of this.subscriptionRetries.values()) {
      if (retry.timer) clearTimeout(retry.timer);
    }
    this.subscriptionRetries.clear();
  }

  /** `reconnectAttempt` resets on each successful flush, so repeated rejections get their own floor. */
  private authExpiredReconnectDelayMs() {
    const now = Date.now();
    if (this.lastAuthExpiredAt === null || now - this.lastAuthExpiredAt >= ERROR_RECONNECT_COOLDOWN_MS) {
      this.authExpiredAttempt = 0;
    }
    this.lastAuthExpiredAt = now;
    const delay = this.authExpiredAttempt === 0 ? 0 : Math.min(30_000, 1_000 * 2 ** this.authExpiredAttempt);
    this.authExpiredAttempt += 1;
    return delay;
  }

  private canRecoverFromError() {
    return this.lastErrorReconnectAt === null || Date.now() - this.lastErrorReconnectAt >= ERROR_RECONNECT_COOLDOWN_MS;
  }

  private scheduleReconnect(minimumDelayMs = 0) {
    if (!this.enabled || this.reconnectTimer) return;
    const baseDelay = Math.min(30_000, 1_000 * 2 ** this.reconnectAttempt);
    const delay = Math.max(minimumDelayMs, Math.min(30_000, Math.round(baseDelay + baseDelay * 0.2 * this.random())));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private disposeSocket() {
    const socket = this.socket;
    this.breakChatRooms();
    this.socket = null;
    this.readyForDebates = false;
    if (!socket) return;
    socket.onclose = null;
    socket.close();
  }

  private clearConnectionTimers() {
    this.clearTimer('heartbeat');
    this.clearTimer('handshake');
    this.clearTimer('token');
    this.heartbeatsAwaitingAck = 0;
    this.presenceTransitionPending = false;
  }

  private clearAllTimers() {
    this.clearConnectionTimers();
    this.clearTimer('reconnect');
    if (this.invalidationTimer) clearTimeout(this.invalidationTimer);
    this.invalidationTimer = null;
    for (const timer of this.invalidationRetryTimers) clearTimeout(timer);
    this.invalidationRetryTimers.clear();
  }

  private clearTimer(timer: 'handshake' | 'heartbeat' | 'reconnect' | 'token') {
    const field =
      timer === 'handshake'
        ? 'handshakeTimer'
        : timer === 'heartbeat'
          ? 'heartbeatTimer'
          : timer === 'reconnect'
            ? 'reconnectTimer'
            : 'tokenRotationTimer';
    const current = this[field];
    if (current) clearTimeout(current);
    this[field] = null;
  }

  private setSnapshot(snapshot: Omit<DebateGatewaySnapshot, 'capabilities'>) {
    const capabilities = this.capabilities;
    if (
      snapshot.status === this.snapshot.status &&
      snapshot.paused === this.snapshot.paused &&
      // Included deliberately: a pause whose reason changed is a different pause, and without this
      // the reason would be written but never delivered to a listener.
      snapshot.pauseReason === this.snapshot.pauseReason &&
      capabilities === this.snapshot.capabilities
    ) {
      return;
    }
    this.snapshot = { ...snapshot, capabilities };
    for (const listener of this.listeners) listener();
  }
}

type InvalidationRecovery = 'ignore' | 'retry' | 'reconnect' | 'reauthenticate';

/** Later entries win when a single flush produces a mix of failures. */
const invalidationRecoveryPriority: Record<InvalidationRecovery, number> = {
  ignore: 0,
  retry: 1,
  reconnect: 2,
  reauthenticate: 3,
};

/**
 * Deterministic request errors: the same call will fail the same way after any amount of
 * reconnecting or backing off, so the only sane response is to leave the socket alone.
 */
const deterministicInvalidationErrorCodes = new Set(['too_many_claim_ids']);

/**
 * Refreshing an active query can expose an application error without saying anything about the
 * gateway socket. Classify by the repair each failure actually needs — recycling a healthy socket
 * for a deterministic query bug just turns it into an endless "live updates paused" loop, and
 * recycling it for a 429 does nothing to refetch the query that was rate limited.
 */
function invalidationFailureRecovery(error: unknown): InvalidationRecovery {
  // A refetch this flush started can be cancelled by the next flush's `cancelQueries` before it
  // lands. That flush owns the refresh from here on; recycling the socket over it would be a
  // spurious "live updates paused".
  if (error instanceof CancelledError) return 'ignore';
  if (error instanceof DOMException && error.name === 'AbortError') return 'ignore';
  // The participants' positions are read from the knowledge graph, which this socket has nothing
  // to do with. Its client has already retried; the query polls, so the next tick picks it up.
  if (isGraphqlRequestError(error)) return 'ignore';
  if (!(error instanceof GeoChatRequestError)) return 'reconnect';
  if (error.code && deterministicInvalidationErrorCodes.has(error.code)) return 'ignore';
  if (error.status === 401 || error.status === 403) return 'reauthenticate';
  // 408 and 429 are the two 4xx statuses that clear on their own; every other 4xx is a request the
  // server will keep rejecting.
  if (error.status === 408 || error.status === 429 || error.status >= 500) return 'retry';
  if (error.status >= 400 && error.status < 500) return 'ignore';
  return 'reconnect';
}

function isGraphqlRequestError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    '_tag' in error &&
    (error as { _tag?: unknown })._tag === 'GraphqlRequestError'
  );
}

/**
 * The one client every debate surface shares. `useDebateGateway` owns its lifecycle; everything
 * else retains scopes on it.
 *
 * Exported so the scope hooks can be tested against the instance they actually use. Their bug was
 * command *volume* (GEO-2670), which is only observable by counting what reaches this object — a
 * separately constructed client would have tested the test's own wiring instead.
 */
export const debateGateway = new DebateGatewayClient({
  queryClient,
  getSession: getGeoChatSession,
  getApiBaseUrl: getGeoChatApiBaseUrl,
});

/** Signed-out member-room chat: its own connection, opened while a room is retained. */
export const publicChatGateway = new DebateGatewayClient({
  queryClient,
  getSession: () => Promise.reject(new Error('The public chat gateway has no session')),
  getApiBaseUrl: getGeoChatApiBaseUrl,
  anonymous: true,
});

export function useDebateGateway(
  enabled: boolean,
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  debatePresence: boolean
) {
  React.useEffect(() => {
    debateGateway.setDebatePresence(debatePresence);
  }, [debatePresence]);

  // Raw visibility, deliberately without the grace `debatePresence` has: it answers "can this
  // person see a request right now", which stops being true the moment the tab is hidden.
  React.useEffect(() => {
    const report = () => debateGateway.setTabVisible(document.visibilityState === 'visible');
    report();
    document.addEventListener('visibilitychange', report);
    return () => document.removeEventListener('visibilitychange', report);
  }, []);

  React.useEffect(() => {
    if (!enabled || !accountKey) {
      debateGateway.stop();
      return;
    }
    debateGateway.start(getPrivyIdentityToken, accountKey);
    return () => debateGateway.stop();
  }, [accountKey, enabled, getPrivyIdentityToken]);

  return React.useSyncExternalStore(debateGateway.subscribe, debateGateway.getSnapshot, debateGateway.getSnapshot);
}

export function useDebateGatewayScope(scope: DebateGatewayScope, enabled: boolean) {
  const scopeType = scope.scope;
  const scopeId = scope.scope === 'space' ? scope.space_id : scope.scope === 'debate' ? scope.debate_id : null;

  React.useEffect(() => {
    if (!enabled) return;
    if (scopeType === 'matchmaking') return debateGateway.retainScope({ scope: 'matchmaking' });
    if (!scopeId) return;
    return debateGateway.retainScope(
      scopeType === 'space' ? { scope: 'space', space_id: scopeId } : { scope: 'debate', debate_id: scopeId }
    );
  }, [enabled, scopeId, scopeType]);
}

/**
 * Holds a space chat room's subscription (GEO-3422) while `enabled`: on the account's gateway
 * signed in, on `publicChatGateway` signed out. Returns whether the room's events are arriving.
 */
export function useSpaceChatRoomScope(
  room: { space_id: string; id: string; kind: SpaceChatRoomKind } | null,
  enabled: boolean,
  signedIn: boolean
) {
  const gateway = signedIn ? debateGateway : publicChatGateway;
  const spaceId = room?.space_id ?? null;
  const roomId = room?.id ?? null;
  const roomKind = room?.kind ?? null;
  React.useEffect(() => {
    if (!enabled || !spaceId || !roomId || !roomKind) return;
    return gateway.retainScope({ scope: 'chat-room', space_id: spaceId, room_id: roomId, room_kind: roomKind });
  }, [enabled, gateway, roomId, roomKind, spaceId]);
  React.useEffect(() => {
    if (signedIn || !enabled) return;
    const retry = () => publicChatGateway.retryAfterFocus();
    window.addEventListener('focus', retry);
    return () => window.removeEventListener('focus', retry);
  }, [enabled, signedIn]);
  const live = React.useCallback(
    () =>
      enabled && spaceId !== null && roomId !== null && roomKind !== null
        ? gateway.isScopeLive({ scope: 'chat-room', space_id: spaceId, room_id: roomId, room_kind: roomKind })
        : false,
    [enabled, gateway, roomId, roomKind, spaceId]
  );
  return React.useSyncExternalStore(gateway.subscribe, live, live);
}

/** As the gateway has it now; `useSpaceChatRoomScope` says it a render later. */
export function isSpaceChatRoomLive(roomId: string, signedIn: boolean) {
  return (signedIn ? debateGateway : publicChatGateway).isChatRoomLive(roomId);
}

/**
 * Whether geo-chat revoked the viewer's subscription to this retained room (GEO-3818), and
 * `readmit` for when the re-read room list still has it.
 */
export function useSpaceChatRoomRevoked(roomId: string | null, signedIn: boolean) {
  const gateway = signedIn ? debateGateway : publicChatGateway;
  const revoked = React.useCallback(() => (roomId ? gateway.isRoomRevoked(roomId) : false), [gateway, roomId]);
  const readmit = React.useCallback(() => {
    if (roomId) gateway.readmitRoom(roomId);
  }, [gateway, roomId]);
  return { revoked: React.useSyncExternalStore(gateway.subscribe, revoked, () => false), readmit };
}

/**
 * Retains a space scope for every id in the list. `debate.claims_changed` is space-scoped, so a
 * surface showing claims from several spaces at once — the rematch picker — has to hold them all
 * or it only hears about some of its own rows.
 */
/**
 * Hold a space scope for each id, reconciling rather than rebuilding when the set changes.
 *
 * The set arrives in stages — the rematch picker adds spaces as the opponent's claims land, then
 * the curated ones, then each browsed page — and it used to key one retain/release block on the
 * whole joined list. Because retention is refcounted and React runs cleanup before the next
 * effect, adding a single space released all N and re-retained all N: roughly `2N + 1` gateway
 * commands where one was needed, every time the set grew.
 *
 * `gateway_commands_by_session` allows 120 per minute. A picker spanning fifteen spaces across a
 * few arrival stages passes that on its own, and the server answers `rate_limited`, which the
 * client turns into a reconnect — and on READY it re-subscribes every scope in one burst, spending
 * the budget again. That is the reconnecting banner that would not go away in the debate-again
 * flow (GEO-2670), and it is self-inflicted: the churn was almost entirely
 * unsubscribe-then-resubscribe for spaces that never left the set.
 *
 * Reconciling makes a growing set cost one command per genuinely new space.
 */
export function useDebateGatewaySpaceScopes(spaceIds: string[], enabled: boolean) {
  // Joined so the effect keys off the ids themselves rather than a fresh array each render.
  const key = spaceIds.join(',');
  const heldRef = React.useRef<Map<string, () => void>>(new Map());

  React.useEffect(() => {
    const held = heldRef.current;
    const wanted = new Set(enabled && key ? key.split(',') : []);

    // Copied before iterating: releasing mutates the map being walked.
    for (const [spaceId, release] of [...held]) {
      if (wanted.has(spaceId)) continue;
      release();
      held.delete(spaceId);
    }
    for (const spaceId of wanted) {
      if (held.has(spaceId)) continue;
      held.set(spaceId, debateGateway.retainScope({ scope: 'space', space_id: spaceId }));
    }
  }, [enabled, key]);

  // Unmount only, deliberately. Putting this on the effect above is what caused the churn: its
  // cleanup runs on every key change, not just when the caller goes away.
  React.useEffect(
    () => () => {
      for (const release of heldRef.current.values()) release();
      heldRef.current.clear();
    },
    []
  );
}

/** Read-only view of the gateway snapshot. Unlike `useDebateGateway` this never starts a socket. */
export function useDebateGatewaySnapshot() {
  return React.useSyncExternalStore(debateGateway.subscribe, debateGateway.getSnapshot, debateGateway.getSnapshot);
}

/**
 * `true` once geo-chat advertises the matchmaking capability. Lets surfaces keep the legacy
 * debate-queue behavior until the backend ships GEO-2514.
 */

function gatewayWebSocketUrl(apiBaseUrl: string, accessToken: string | null) {
  const url = new URL(apiBaseUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/gateway/ws`;
  url.search = '';
  if (accessToken) url.searchParams.set('access_token', accessToken);
  return url.toString();
}

/**
 * Canonical, so a scope retained from a route matches geo-chat's READY and ERROR echoes whatever
 * spelling each uses. Payloads keep the retained spelling; only keys are normalized.
 */
function scopeKey(scope: DebateGatewayScope) {
  if (scope.scope === 'space') return `space:${canonicalSpaceId(scope.space_id)}`;
  if (scope.scope === 'matchmaking') return 'matchmaking';
  if (scope.scope === 'chat-room') return `chat-room:${dashlessId(scope.room_id.trim().toLowerCase())}`;
  return `debate:${dashlessId(scope.debate_id.trim())}`;
}

/** Mirrors geo-chat's `normalize_space_id`, including its zero-padded 32-byte form. */
function canonicalSpaceId(value: string) {
  const trimmed = value.trim().toLowerCase();
  const withoutPrefix = trimmed.startsWith('0x') ? trimmed.slice(2) : trimmed;
  if (/^[0-9a-f]{32}0{32}$/.test(withoutPrefix)) return withoutPrefix.slice(0, 32);
  const compact = withoutPrefix.replace(/-/g, '');
  if (/^[0-9a-f]{32}$/.test(compact)) return compact;
  return trimmed;
}

function parseScope(value: unknown): DebateGatewayScope | null {
  if (!isRecord(value)) return null;
  if (value.scope === 'space' && typeof value.space_id === 'string') {
    return { scope: 'space', space_id: value.space_id };
  }
  if (value.scope === 'debate' && typeof value.debate_id === 'string') {
    return { scope: 'debate', debate_id: value.debate_id };
  }
  if (value.scope === 'matchmaking') {
    return { scope: 'matchmaking' };
  }
  if (
    value.scope === undefined &&
    typeof value.room_id === 'string' &&
    typeof value.space_id === 'string' &&
    (value.room_kind === 'member' || value.room_kind === 'editor' || value.room_kind === 'channel')
  ) {
    return { scope: 'chat-room', space_id: value.space_id, room_id: value.room_id, room_kind: value.room_kind };
  }
  return null;
}

/** The scope a subscription ERROR names, when geo-chat echoes one this client can send. */
function subscriptionErrorScope(
  payload: unknown,
  code: 'subscription_forbidden' | 'subscription_check_failed' | 'subscription_limit_reached'
) {
  if (!isRecord(payload) || payload.code !== code) return null;
  return parseScope(payload.subscription);
}

function isAuthenticationExpired(payload: unknown) {
  return isRecord(payload) && payload.code === 'authentication_expired';
}

function isEventsLagged(payload: unknown) {
  return isRecord(payload) && payload.code === 'events_lagged';
}

const ANONYMOUS_CAPACITY_CLOSE_CODE = 4429;

/** geo-chat's per-address and per-replica caps on signed-out sockets. */
function isAnonymousCapacityError(payload: unknown) {
  return isRecord(payload) && (payload.code === 'anonymous_connection_limit' || payload.code === 'anonymous_capacity');
}

function isRateLimited(payload: unknown) {
  return isRecord(payload) && payload.code === 'rate_limited';
}

function isSubscriptionLimitReached(payload: unknown) {
  return isRecord(payload) && payload.code === 'subscription_limit_reached';
}

function rateLimitRetryDelayMs(payload: unknown) {
  if (isRecord(payload) && typeof payload.retry_after_seconds === 'number' && payload.retry_after_seconds > 0) {
    return payload.retry_after_seconds * 1_000;
  }
  if (!isRecord(payload) || typeof payload.message !== 'string') return 1_000;
  const seconds = payload.message.match(/retry after (\d+) seconds/)?.[1];
  return seconds ? Number(seconds) * 1_000 : 1_000;
}

function isGatewayEnvelope(value: unknown): value is GatewayEnvelope {
  return isRecord(value) && value.v === 1 && typeof value.op === 'string' && 'payload' in value;
}

/** A calendar week of lobbies (GEO-3300): `debateQueryKeys.lobbyCalendar`, under the list's key. */
function isLobbyCalendarQueryKey(queryKey: readonly unknown[], accountKey: string) {
  return (
    queryKey.length === 7 &&
    queryKey[0] === 'debates' &&
    queryKey[1] === 'account' &&
    queryKey[2] === accountKey &&
    queryKey[3] === 'lobbies' &&
    queryKey[4] === 'calendar'
  );
}

/** An account's history list (`debateQueryKeys.history`), whose refetch is held to its first page. */
function isAccountHistoryQueryKey(queryKey: QueryKey | undefined): queryKey is QueryKey {
  return (
    Array.isArray(queryKey) &&
    queryKey.length === 4 &&
    queryKey[0] === 'debates' &&
    queryKey[1] === 'account' &&
    queryKey[3] === 'history'
  );
}

/** A space's past calls (`spaceCallKeys.past`), held to its first page like history. */
function isSpacePastCallsQueryKey(queryKey: QueryKey | undefined): queryKey is QueryKey {
  const [root, kind] = spaceCallKeys.past('');
  return Array.isArray(queryKey) && queryKey.length === 3 && queryKey[0] === root && queryKey[1] === kind;
}

/** Infinite queries whose refetch is held to their first page while nobody is looking at them. */
function isFirstPageRefetchQueryKey(queryKey: QueryKey | undefined): queryKey is QueryKey {
  return isAccountHistoryQueryKey(queryKey) || isSpacePastCallsQueryKey(queryKey);
}

/**
 * What a flush never cancels, loaded or not: the rematch picker's batches, and history or past calls
 * while on screen. Unwatched history is still cancelled, so a page in flight cannot land on top of
 * the cut to its first page.
 */
function isLeftToLandAtFlush(query: Query) {
  return (
    isRematchClaimsQueryKey(query.queryKey) ||
    (isFirstPageRefetchQueryKey(query.queryKey) && query.getObserversCount() > 0)
  );
}

function isLobbiesQueryKey(queryKey: readonly unknown[], accountKey: string) {
  return (
    queryKey.length === 4 &&
    queryKey[0] === 'debates' &&
    queryKey[1] === 'account' &&
    queryKey[2] === accountKey &&
    queryKey[3] === 'lobbies'
  );
}

function isDebateEvent(value: unknown): value is DebateInvalidationEvent {
  return (
    isRecord(value) &&
    typeof value.event_id === 'string' &&
    typeof value.event_type === 'string' &&
    Object.hasOwn(DEBATE_EVENT_AUDIENCE, value.event_type) &&
    isRecord(value.payload)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
