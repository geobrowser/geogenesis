'use client';

import {
  type QueryClient,
  type UseQueryResult,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import * as React from 'react';

import { useActionContext } from '~/core/action-context-provider';
import { snapshotAnalyticsRevision } from '~/core/analytics-operations';
import { getCachedIdentityToken, useIdentityTokenSync } from '~/core/auth/identity-token';
import type { AvailabilityBlock } from '~/core/availability/blocks';
import { fromPayload, localTimezone, toPayload } from '~/core/availability/blocks';
import { PEER_SCHEDULE_DAYS, toPeerSchedule } from '~/core/availability/peer-schedule';
import { type ScheduleEditorSurface, debateScheduleSaved } from '~/core/availability/schedule-analytics';
import { SCHEDULE_SAVE_FAILED_COPY } from '~/core/availability/schedule-save-copy';
import { useObservedMutation } from '~/core/hooks/use-observed-mutation';
import { useSetToast } from '~/core/hooks/use-toast';
import { validateSpaceId } from '~/core/io/rest/validation';
import { chunk } from '~/core/utils/chunk';
import { usePrivy } from '~/core/wallet/auth-hooks';

import {
  type CreateDebateChallengeBody,
  DEBATE_PROFILE_LOOKUP_MAX,
  type Debate,
  type DebateActivity,
  type DebateClaimsResponse,
  type DebateMediaArtifactUrlRequest,
  type DebateMediaProcessRequest,
  type DebateMediaResponse,
  type DebateParticipant,
  type DebateParticipantSummary,
  type DebateRematchClaimsResponse,
  type DebateRematchParticipant,
  type DebateRematchSession,
  type DebateScheduleResponse,
  GEO_CHAT_CLAIM_IDS_PER_REQUEST,
  GeoChatRequestError,
  type LocalRecordingCompleteRequest,
  type LocalRecordingUploadRequest,
  type MatchmakingClaimsQuery,
  type OpenRoundPick,
  RECIPIENT_AWAY_CODE,
  type TranscriptFormat,
  type TranscriptInclude,
  abortDebate,
  acceptDebateChallenge,
  acceptDebateRematchRequest,
  cancelDebateRecording,
  completeLocalRecordingUpload,
  consentToDebateRematch,
  createDebateChallenge,
  createDebateRematchRequest,
  createLocalRecordingUpload,
  dashlessId,
  endDebateTurn,
  getDebate,
  getDebateActivity,
  getDebateExtractedClaims,
  getDebateMedia,
  getDebateMediaArtifactUrl,
  getDebateProfile,
  getDebateRematch,
  getDebateSchedule,
  getDebateTranscript,
  getLiveKitToken,
  getRecordingUrl,
  getRematchLiveKitToken,
  getScheduleOverlaps,
  handleDebateSharePrompt,
  isAccountWarmingUp,
  leaveDebateRematch,
  listDebateClaims,
  listDebateRematchClaims,
  listDebateSharePrompts,
  listNotInterestedClaims,
  listSpaceDebates,
  lookupDebateProfiles,
  markDebateCapturing,
  markDebateJoined,
  markDebateReady,
  rejectDebateChallenge,
  rejectDebateRematchRequest,
  replaceDebateSchedule,
  requestDebateMediaProcessing,
  requestDebateMomentExport,
  restoreRematchClaim,
  retryDebatePhaseBoundaryRequest,
  saveOpenRoundPick,
  updateDebateAvailability,
} from './api';
import { claimResponseIndexedEvent } from './claim-response-indexed-notifier';
import { useDebateAttention, useDebateVisibility } from './debate-attention';
import { markEnteringDebate, markEnteringPendingDebate } from './debate-entry-intent';
import { useDebateGatewayScope, useDebateGatewaySnapshot, useDebateGatewaySpaceScopes } from './debate-gateway';
import { isLiveGeoChatAccount, refusedRetryDelayMs } from './geo-chat-account-status';
import { lobbyDebateRequested } from './lobbies/lobby-analytics';
import {
  markLocalDebateLeave,
  markLocalRematchLeave,
  unmarkLocalDebateLeave,
  unmarkLocalRematchLeave,
} from './local-debate-leave';
import { markAskWithdrawn, unmarkAskWithdrawn } from './matchmaking/ask-withdrawals';
import {
  type ParticipantAvatarMapper,
  type ParticipantAvatarSource,
  useParticipantAvatars,
  withRowParticipantAvatars,
} from './participant-avatars';
import { hasProcessedVideo } from './playback-utils';
import {
  isRematchClaimsQueryKey,
  refreshRematchClaimBatches,
  rematchClaimBatchesWithClaim,
} from './rematch-claims-query-key';
import { markRematchAnswered } from './rematch-join-intent';
import { type SpaceDebateSupport, useSpaceDebateSupport } from './space-debate-support';
import type { RecordingUrlVariant } from './stream-playback';
import { withQueryData } from './with-query-data';

export const debateQueryNetworkOptions = {
  // Public and one-shot reads do not repeat themselves: a 503 answered to an anonymous visitor is
  // one request, not four, and `hooks.test` holds that. Viewer-relative reads want the opposite —
  // see `viewerReadRetryOptions` in the matchmaking hooks.
  retry: false,
  refetchOnReconnect: false,
  refetchOnWindowFocus: false,
} as const;

export const debateQueryKeys = {
  /**
   * Viewer-specific, like every other key below that carries an account: the rows hold
   * `viewer_response`, `viewer_debate_ready` and the readiness reason, and geo-chat answers
   * differently per identity — `batchDebateClaims` keys its own batches the same way and says so.
   *
   * The account goes *last* rather than up front so the gateway's positional match on
   * `[root, kind, spaceId, claimIds]` keeps working.
   *
   * Without it a response fetched before the viewer's account was known — `auth: 'optional'`, so it
   * succeeds and comes back with no viewer fields — was stored under the key the signed-in fetch
   * would later read, and never refetched, because the key had not changed. That is a claim the
   * viewer has answered drawn as one they have not, with the pill unselected and a press
   * republishing the side they already hold.
   */
  claims: (spaceId: string, claimIds: string[] | null, accountKey: string | null) =>
    ['debates', 'claims', spaceId, claimIds ?? 'all', accountKey] as const,
  spaceDebates: (spaceId: string) => ['debates', 'space', spaceId] as const,
  /** Per-debate keys are dashless: callers hold either spelling, and both must share one entry. */
  debate: (debateId: string) => ['debates', 'detail', dashlessId(debateId)] as const,
  media: (debateId: string) => ['debates', 'media', dashlessId(debateId)] as const,
  /** GEO-2870. geo-chat's extracted claims for one debate, with whether its media job has finished. */
  extractedClaims: (debateId: string) => ['debates', 'extracted-claims', dashlessId(debateId)] as const,
  /** Viewer-specific: whether a recording can be read at all is decided per identity. */
  recordingUrl: (
    debateId: string,
    filename: string,
    accountKey: string | null,
    variant: RecordingUrlVariant | 'original' = 'original'
  ) => ['debates', 'recording-url', debateId, filename, accountKey, variant] as const,
  transcript: (debateId: string, format: TranscriptFormat, include: readonly TranscriptInclude[] = []) =>
    ['debates', 'transcript', dashlessId(debateId), format, include.join(',')] as const,
  /** Every read of one debate's transcript, whatever its format and `include`: a prefix to invalidate. */
  transcripts: (debateId: string) => ['debates', 'transcript', dashlessId(debateId)] as const,
  /**
   * GEO-3642. The moments editor's transcript, from geo-chat's media-admin route: under
   * `transcripts`, so the refresh after a re-render reads it again too.
   */
  momentsTranscript: (debateId: string, accountKey: string | null) =>
    ['debates', 'transcript', dashlessId(debateId), 'moments', accountKey] as const,
  /**
   * GEO-3671. Whether the viewer is a media admin: per viewer, not per debate, since the allowlist
   * does not depend on the debate it is asked about.
   */
  mediaAdmin: (accountKey: string | null) => ['debates', 'account', accountKey, 'media-admin'] as const,
  /** GEO-3671. A debate's moment-backfill request, and the dry run the moments editor opens with. */
  momentBackfill: (debateId: string, accountKey: string | null) =>
    ['debates', 'account', accountKey, 'moment-backfill', dashlessId(debateId)] as const,
  momentReelPlan: (debateId: string, accountKey: string | null) =>
    ['debates', 'account', accountKey, 'moment-reel-plan', dashlessId(debateId)] as const,
  /** GEO-3673. A debate's audio peaks for the moments editor's waveform, polled while they are built. */
  audioPeaks: (debateId: string, accountKey: string | null) =>
    ['debates', 'account', accountKey, 'audio-peaks', dashlessId(debateId)] as const,
  activity: (accountKey: string | null) => ['debates', 'account', accountKey, 'activity'] as const,
  schedule: (accountKey: string | null) => ['debates', 'account', accountKey, 'schedule'] as const,
  /** Prefix-matchable, so saving the viewer's own schedule can drop every variant at once. */
  schedulablePeopleRoot: (accountKey: string | null) =>
    ['debates', 'account', accountKey, 'schedulable-people'] as const,
  schedulablePeople: (
    accountKey: string | null,
    days: number,
    limit: number,
    calendar = false,
    spaces: string[] = [],
    calendarDate?: string
  ) =>
    calendar
      ? ([
          'debates',
          'account',
          accountKey,
          'schedulable-people',
          days,
          limit,
          'calendar',
          spaces.join(','),
          calendarDate,
        ] as const)
      : (['debates', 'account', accountKey, 'schedulable-people', days, limit] as const),
  calendarConnections: (accountKey: string | null) => ['debates', 'account', accountKey, 'calendar'] as const,
  /** Prefix-matchable, so a calendar change can drop every window at once. */
  calendarBusyRoot: (accountKey: string | null) => ['debates', 'account', accountKey, 'calendar-busy'] as const,
  calendarBusy: (accountKey: string | null, from: string, to: string) =>
    ['debates', 'account', accountKey, 'calendar-busy', from, to] as const,
  peerScheduleRoot: (accountKey: string | null) => ['debates', 'account', accountKey, 'peer-schedule'] as const,
  /** Keyed on the viewer as well as the peer: the answer is the pair, not the person. */
  peerSchedule: (accountKey: string | null, peerUserId: string, days: number) =>
    ['debates', 'account', accountKey, 'peer-schedule', peerUserId, days] as const,
  /** Viewer-specific: presence is answered from the viewer's own side of the access list. */
  room: (accountKey: string | null, roomId: string) => ['debates', 'account', accountKey, 'room', roomId] as const,
  /** Every room view this account has read, to invalidate them together. */
  roomRoot: (accountKey: string | null) => ['debates', 'account', accountKey, 'room'] as const,
  upcomingRooms: (accountKey: string | null) => ['debates', 'account', accountKey, 'upcoming-rooms'] as const,
  /** GEO-3133. Patched or refetched on `debate.lobbies_changed`. */
  lobbies: (accountKey: string | null) => ['debates', 'account', accountKey, 'lobbies'] as const,
  /**
   * GEO-3271. Under `lobbies`, so everything that refetches the list (a lobby created, opened or
   * closed, an RSVP, a reconnect) refetches the calendar's week too. Bounds in ms.
   */
  lobbyCalendar: (accountKey: string | null, from: number, to: number) =>
    ['debates', 'account', accountKey, 'lobbies', 'calendar', from, to] as const,
  /** Refetched on a card-less `debate.lobbies_changed`. */
  myLobby: (accountKey: string | null) => ['debates', 'account', accountKey, 'my-lobby'] as const,
  /** Every lobby view this account has read. */
  lobbyRoot: (accountKey: string | null) => ['debates', 'account', accountKey, 'lobby'] as const,
  /** Dashless, as `debate.lobby_changed` spells it. */
  lobby: (accountKey: string | null, lobbyId: string) =>
    ['debates', 'account', accountKey, 'lobby', dashlessId(lobbyId)] as const,
  /** Dashless. Refetched on `debate.lobby_changed`, and after the viewer's own vote is reported. */
  lobbyClaims: (accountKey: string | null, lobbyId: string) =>
    ['debates', 'account', accountKey, 'lobby-claims', dashlessId(lobbyId)] as const,
  /** Dashless. Everyone going, for a host (GEO-3540); read each time the list opens. */
  lobbyGoing: (accountKey: string | null, lobbyId: string) =>
    ['debates', 'account', accountKey, 'lobby-going', dashlessId(lobbyId)] as const,
  /** Dashless. Replaced by `debate.lobby_highlights_changed`; fetched on mount and reconnect only. */
  lobbyHighlights: (accountKey: string | null, lobbyId: string) =>
    ['debates', 'account', accountKey, 'lobby-highlights', dashlessId(lobbyId)] as const,
  scheduledDebates: (accountKey: string | null) => ['debates', 'account', accountKey, 'scheduled-debates'] as const,
  /** Every admin list of scheduled debates, whatever week it was read from: what New match refreshes. */
  adminScheduledDebatesRoot: ['debates', 'admin-scheduled-debates'] as const,
  adminScheduledDebates: (accountKey: string | null, from: string) =>
    [...debateQueryKeys.adminScheduledDebatesRoot, from, accountKey] as const,
  rematchRoot: (accountKey: string | null) => ['debates', 'account', accountKey, 'rematch'] as const,
  rematch: (accountKey: string | null, sessionId: string) =>
    ['debates', 'account', accountKey, 'rematch', sessionId] as const,
  // Deliberately outside the `debates` root, as the lobby's voice token is. The gateway refetches
  // that whole root on every (re)connect, and a fresh token reaching `<LiveKitRoom>` while it is
  // Reconnecting makes livekit-client abandon the resume and rejoin from scratch (GEO-3343) — and a
  // network blip is exactly when the socket and the call drop together.
  rematchLiveKit: (accountKey: string | null, sessionId: string) => ['rematch-livekit', accountKey, sessionId] as const,
  /**
   * GEO-3538. gaia's current debate agendas, the same for everyone. Outside the `debates` root for
   * the reason `rematchLiveKit` is: the gateway refetches that root on every (re)connect, which would
   * swap an open picker's agendas under the reader, and after midnight New York swap in a new day.
   */
  todaysAgendas: () => ['todays-agendas'] as const,
  rematchClaims: (accountKey: string | null, sessionId: string, claimIds: string[]) =>
    ['debates', 'account', accountKey, 'rematch', sessionId, 'claims', claimIds] as const,
  /**
   * GEO-3489. The answer is the same whoever asks, but geo-chat needs a signed-in caller, so the key
   * carries the account the way `rematchClaims` does: a request made before the account was known
   * fails, and keyed without it that failure would be the answer for the visit.
   */
  claimDebateCounts: (accountKey: string | null, asks: { claimId: string; since: string }[]) =>
    ['debates', 'account', accountKey, 'claim-debate-counts', asks] as const,
  sharePrompts: (accountKey: string | null) => ['debates', 'account', accountKey, 'share-prompts'] as const,
  profile: (accountKey: string | null, profileSpaceId: string) =>
    ['debates', 'account', accountKey, 'profile', profileSpaceId] as const,
  profileLookup: (accountKey: string | null, profileSpaceIds: readonly string[]) =>
    ['debates', 'account', accountKey, 'profile-lookup', profileSpaceIds] as const,
  people: (accountKey: string | null) => ['debates', 'account', accountKey, 'people'] as const,
  /** Prefix covering every filter combination of the claims list. */
  matchmakingClaimsRoot: (accountKey: string | null) =>
    ['debates', 'account', accountKey, 'matchmaking-claims'] as const,
  matchmakingClaims: (accountKey: string | null, filters: MatchmakingClaimsQuery) =>
    ['debates', 'account', accountKey, 'matchmaking-claims', filters] as const,
  matches: (accountKey: string | null) => ['debates', 'account', accountKey, 'matches'] as const,
  requests: (accountKey: string | null) => ['debates', 'account', accountKey, 'requests'] as const,
  /** GEO-3464. The viewer's past requests, invites, debates and lobbies, paged; refreshed with the requests. */
  history: (accountKey: string | null) => ['debates', 'account', accountKey, 'history'] as const,
  blocks: (accountKey: string | null) => ['debates', 'account', accountKey, 'blocks'] as const,
  /** GEO-2862. The viewer's private "Not interested" list. */
  notInterested: (accountKey: string | null) => ['debates', 'account', accountKey, 'not-interested'] as const,
};

/**
 * Every read of who is free when: Find a time and anyone's week. Each is computed from the viewer's
 * schedule, their calendar, and the time both people hold for accepted debates and pending invites
 * (GEO-3532), so a change to any of those leaves all of them stale.
 */
export function invalidateAvailabilityReads(queryClient: QueryClient, accountKey: string | null) {
  void queryClient.invalidateQueries({ queryKey: debateQueryKeys.schedulablePeopleRoot(accountKey) });
  void queryClient.invalidateQueries({ queryKey: debateQueryKeys.peerScheduleRoot(accountKey) });
}

export function useGeoChatAuth() {
  const privy = usePrivy();
  useIdentityTokenSync();

  return {
    ready: privy.ready,
    authenticated: privy.authenticated,
    accountKey: privy.user?.id ?? null,
    getPrivyIdentityToken: getCachedIdentityToken,
  };
}

/**
 * Holds a query's own result open while the space type is still resolving.
 *
 * The gate can't just disable the query and leave it at that: a disabled react-query reports
 * `isLoading: false` with no data, so consumers read the wait as a settled empty answer. See
 * {@link SpaceDebateSupport}.
 */
function holdWhileSpaceResolves<T extends { isLoading: boolean }>(query: T, support: SpaceDebateSupport): T {
  return support === 'unknown' ? { ...query, isLoading: true } : query;
}

// Pass a claim-id array to enrich a known set, or `null` to list every debatable
// claim in the space. geo-chat indexes them, so this skips the KG scan over all
// the space's Claim entities that 504s on large spaces.
/** Stable empty reference, so an unresolved claims query does not rebuild the memos. */
const EMPTY_ONLINE_PARTICIPANTS: DebateParticipantSummary[] = [];

export function useDebateClaims(spaceId: string, claimIds: string[] | null, enabled: boolean) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  const support = useSpaceDebateSupport(spaceId);
  const shouldFetch = enabled && support === 'indexed' && (claimIds === null || claimIds.length > 0);
  useDebateGatewayScope({ scope: 'space', space_id: spaceId }, authenticated && shouldFetch);

  const query = useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.claims(spaceId, claimIds, authenticated ? accountKey : null),
    queryFn: ({ signal }) =>
      listDebateClaims(
        spaceId,
        claimIds ?? [],
        authenticated ? getPrivyIdentityToken : undefined,
        authenticated ? accountKey : null,
        signal
      ),
    enabled: shouldFetch,
  });

  // The claim pills draw their faces off `online_choices`, so these rows need the same treatment as
  // the matchmaking ones. See `participant-avatars`.
  const participants = React.useMemo(
    () =>
      query.data?.claims.flatMap(claim => claim.online_choices.flatMap(choice => choice.participants ?? [])) ??
      EMPTY_ONLINE_PARTICIPANTS,
    [query.data]
  );

  const withAvatar = useParticipantAvatars(participants, shouldFetch);

  const data = React.useMemo(
    () =>
      query.data
        ? { ...query.data, claims: query.data.claims.map(claim => withOnlineChoiceAvatars(claim, withAvatar)) }
        : query.data,
    [query.data, withAvatar]
  );

  return holdWhileSpaceResolves(withQueryData(query, data), support);
}

/** A claim row's two sides, as geo-chat reports who is online and available on each. */
function withOnlineChoiceAvatars<T extends { online_choices: Array<{ participants?: ParticipantAvatarSource[] }> }>(
  claim: T,
  withAvatar: ParticipantAvatarMapper
): T {
  return {
    ...claim,
    online_choices: claim.online_choices.map(choice => withRowParticipantAvatars(choice, withAvatar)),
  };
}

/**
 * The same per-space payload as {@link useDebateClaims}, for callers holding claims spread across
 * several spaces — the rematch picker mixes geo-chat's session claims with published ones from
 * anywhere. A hook per space is impossible when the list changes length, so this fans out.
 *
 * `claims` comes back in no particular order: batches are keyed by sorted id so their query keys
 * survive the caller reordering or prepending ids. Key the result by `claim_entity_id`.
 */
export function useDebateClaimsBySpaces(groups: Array<{ spaceId: string; claimIds: string[] }>) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();

  // Deliberately ungated on space type, unlike the single-space {@link useDebateClaims}. The
  // rematch picker filters its claims by `isSpaceDebatePublishable` before they reach here, and it
  // holds scopes on both participants' personal spaces on purpose — a debater's own claims live
  // there, and the opponent's *first* position is exactly the case with no claim to derive the
  // scope from yet. Narrowing this to indexed spaces would strip those, and since a scope-level
  // rejection now recycles the socket rather than parking it (GEO-2650), there is nothing left for
  // the narrowing to save.
  //
  // Same subscription `useDebateClaims` makes for its one space: without it the gateway never
  // delivers this space's claim changes, so nothing here would refresh when someone responds.
  const spaceIds = React.useMemo(() => groups.map(group => group.spaceId), [groups]);
  useDebateGatewaySpaceScopes(spaceIds, authenticated && spaceIds.length > 0);

  // Stable by contract: react-query re-runs `combine` whenever its identity changes and diffs the
  // result with `replaceEqualDeep`, so a fresh closure each render would defeat callers' memos.
  //
  // Status rides along with the claims deliberately. Flattening to a bare list makes a pending or
  // failed lookup indistinguishable from "no readiness on this claim", and callers rendering a
  // readiness switch would then draw it off — misreporting a claim the viewer is standing ready on
  // for as long as the failure lasts.
  const combine = React.useCallback(
    (results: UseQueryResult<DebateClaimsResponse>[]) => ({
      claims: results.flatMap(result => result.data?.claims ?? []),
      isLoading: results.some(result => result.isLoading),
      isError: results.some(result => result.isError),
      // Per batch, so a caller can ask about one claim rather than about the whole fan-out — see
      // `unresolvedSpaceIds` below. Positional: react-query preserves the order of `queries`, and
      // `replaceEqualDeep` keeps this array's identity across renders that do not change it.
      statuses: results.map(result => result.status),
    }),
    []
  );

  const batches = React.useMemo(
    () =>
      groups.flatMap(group =>
        stableClaimIdChunks(group.claimIds).map(claimIds => ({ spaceId: group.spaceId, claimIds }))
      ),
    [groups]
  );

  const rows = useQueries({
    queries: batches.map(group => ({
      ...debateQueryNetworkOptions,
      queryKey: debateQueryKeys.claims(group.spaceId, group.claimIds, authenticated ? accountKey : null),
      queryFn: ({ signal }: { signal?: AbortSignal }) =>
        listDebateClaims(
          group.spaceId,
          group.claimIds,
          authenticated ? getPrivyIdentityToken : undefined,
          authenticated ? accountKey : null,
          signal
        ),
      enabled: authenticated && group.claimIds.length > 0,
      // A refused session exchange recovers through `useGeoChatAccountRecovery`, which refetches
      // these rows once geo-chat accepts the account.
    })),
    combine,
  });

  /**
   * The spaces this lookup cannot yet speak for, which is the question a *card* has.
   *
   * `isError` and `isLoading` are about the fan-out: one batch of one space failing makes both of
   * them say something about all of them. Callers were reading that as "we do not know this
   * viewer's side", so a single unreadable space left every pill in the hub panel dead — including
   * claims in spaces that had answered perfectly well. It showed up the moment the panel stopped
   * being scoped to one space: geo-chat refuses rows for a space the viewer has no access to, that
   * refusal never resolves, and it took the whole panel down with it while the same claims in the
   * main feed stayed pressable, because that surface resolves each claim from its own row.
   *
   * A batch still pending counts as unresolved for the same reason it always did — `null` is the
   * answer for "holds no position" and for "nobody has asked yet" alike, and a pill drawn unselected
   * over the second republishes a side instead of clearing it.
   */
  const unresolvedSpaceIds = React.useMemo(() => {
    const unresolved = new Set<string>();
    batches.forEach((group, index) => {
      if (rows.statuses[index] !== 'success') unresolved.add(group.spaceId);
    });
    return unresolved;
  }, [batches, rows.statuses]);

  return React.useMemo(() => ({ ...rows, unresolvedSpaceIds }), [rows, unresolvedSpaceIds]);
}

/** Maximum number of ids accepted by geo-chat's per-space debate-claims endpoint. */
export const DEBATE_CLAIM_ID_BATCH_SIZE = GEO_CHAT_CLAIM_IDS_PER_REQUEST;

/**
 * Smallest chunk a content-defined boundary may close, and how often such a boundary occurs. Chosen
 * so the average chunk lands just under {@link DEBATE_CLAIM_ID_BATCH_SIZE} — batching stays about as
 * dense as fixed-size slicing while boundaries remain content-defined.
 */
const DEBATE_CLAIM_ID_MIN_CHUNK = 32;
const DEBATE_CLAIM_ID_BOUNDARY_DIVISOR = 16;

/**
 * Splits ids into query batches whose boundaries come from the ids themselves rather than from their
 * position in the list.
 *
 * Fixed-size slicing makes every chunk after an insertion point change, and each chunk *is* a query
 * key — so one claim arriving at the head of the list re-fetches the entire space and flips every
 * readiness switch on screen back to unresolved. The rematch picker rebuilds this list on every page
 * and filter change, so that is the ordinary case. Sorting alone would only fix reordering of an
 * unchanged set; deriving the cut points from the ids makes an insertion rebuild the chunk it lands
 * in and then resynchronise at the next boundary, leaving the rest of the space cached.
 */
export function stableClaimIdChunks(claimIds: string[], batchSize = DEBATE_CLAIM_ID_BATCH_SIZE) {
  const uniqueClaimIds = [...new Set(claimIds)].sort();
  const chunks: string[][] = [];
  let current: string[] = [];
  // Scale the boundary rule with the cap so the average chunk stays just under it.
  const minChunk = Math.max(1, Math.round((batchSize * DEBATE_CLAIM_ID_MIN_CHUNK) / DEBATE_CLAIM_ID_BATCH_SIZE));
  const boundaryDivisor = Math.max(
    1,
    Math.round((batchSize * DEBATE_CLAIM_ID_BOUNDARY_DIVISOR) / DEBATE_CLAIM_ID_BATCH_SIZE)
  );

  for (const claimId of uniqueClaimIds) {
    current.push(claimId);
    const atContentBoundary = current.length >= minChunk && claimIdHash(claimId) % boundaryDivisor === 0;
    if (atContentBoundary || current.length >= batchSize) {
      chunks.push(current);
      current = [];
    }
  }
  if (current.length > 0) chunks.push(current);

  return chunks;
}

/** FNV-1a. Only needs to spread ids evenly across boundary buckets, so 32 bits is plenty. */
function claimIdHash(claimId: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < claimId.length; index += 1) {
    hash ^= claimId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * Everything under `'debates'` except the rematch claim batches. The root-wide invalidation a
 * mutation used to fire refetched every batch the picker had loaded — a request per page on
 * screen — for a change that touched none of them.
 */
export function invalidateDebatesOutsideRematchClaims(queryClient: QueryClient) {
  return queryClient.invalidateQueries({
    predicate: query => query.queryKey[0] === 'debates' && !isRematchClaimsQueryKey(query.queryKey),
  });
}

/**
 * How often the rematch session re-asks while its picker is on screen (GEO-2650).
 *
 * A backstop, not the delivery mechanism. `debate.rematch_changed` still arrives by push and is
 * what normally updates this — measured at 1.28s average and 2.27s worst from emit to Kafka
 * publish, across every rematch event in the last week.
 *
 * It exists because this query had no fallback at all, and the push has one failure mode with a
 * 30-second budget: a socket that dies silently is not noticed until the next heartbeat
 * (`DEFAULT_HEARTBEAT_INTERVAL_MS` in `debate-gateway`), and only then reconnects and refetches.
 * Preston measured a request taking ~36 seconds to reach an opponent, which is that window plus a
 * reconnect and handshake — and every other link in the chain measures well under it.
 *
 * Five seconds because both people are sitting there waiting for each other: this is the one flow
 * where a stale list is the whole problem rather than a cosmetic lag. It only runs while the picker
 * is foregrounded, so an idle tab still costs nothing.
 */
const REMATCH_POLL_MS = 5_000;

/** How often activity re-asks while this tab is on screen, with a live gateway behind it. */
const ACTIVITY_POLL_MS = 30_000;
/** And while the gateway is paused, when this is the only thing still asking. */
const ACTIVITY_DEGRADED_POLL_MS = 10_000;

/**
 * The viewer's own debate state: the debate or rematch they are in, and the counts that gate the
 * incoming-request popup.
 *
 * This is the entry point for anything that arrives unannounced. `DebateCoordinator` only fetches
 * the request list once `incoming_request_count` says one exists, so a stale answer here is a
 * request the recipient is never shown — and every other route to freshness is switched off:
 * `debateQueryNetworkOptions` turns off `refetchOnWindowFocus` and `refetchOnReconnect`, which
 * leaves the gateway's `debate.requests_changed` as the only thing that ever re-asked.
 *
 * That is fine until the socket is not listening, and it has two ways not to be. A dropped
 * connection backs off for up to thirty seconds before `READY` triggers its reconcile. And an
 * `ERROR` frame the gateway can't act on pauses live updates deliberately, without scheduling a
 * reconnect — a scope-level rejection, but it takes the account-level stream down with it, and
 * nothing recovers it. Either way the popup waited on a remount, which is how a request took
 * "30-60 seconds" to appear (GEO-2638).
 *
 * So: poll while this tab is on screen, faster while the gateway is paused and this is the only
 * thing still asking, and re-ask on return to the tab. The socket still does the fast path — a
 * couple of seconds, of which the outbox relay is two — and this only bounds the bad case.
 *
 * The gate is *presence*, not attention. Attention additionally requires `document.hasFocus()`,
 * and gating the poll on that meant a tab sitting open on screen — but behind the window the
 * viewer happened to be typing in — did not poll at all, leaving the socket as the only delivery
 * path for the exact case this poll exists to cover. An incoming request is by definition the
 * thing that arrives while you are looking at something else, so focus is the wrong question to
 * ask; that is why geo-chat keys reachability (`is_online`) on presence too. This is what was
 * still reported as a ~36 second delivery after GEO-2638 (GEO-2650).
 */
export function useDebateActivity(enabled = true) {
  const queryClient = useQueryClient();
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  const attentive = useDebateAttention();
  const present = useDebateVisibility();
  const { paused } = useDebateGatewaySnapshot();
  const queryEnabled = enabled && authenticated;
  const wasPresent = React.useRef(present);
  const wasAttentive = React.useRef(attentive);

  const query = useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.activity(accountKey),
    queryFn: async ({ signal }) => {
      const activity = await getDebateActivity(getPrivyIdentityToken, accountKey, signal);
      if (activity.debate) {
        queryClient.setQueryData(debateQueryKeys.debate(activity.debate.id), activity.debate);
      }
      if (activity.rematch) {
        queryClient.setQueryData(debateQueryKeys.rematch(accountKey, activity.rematch.id), activity.rematch);
      }
      return activity;
    },
    enabled: queryEnabled,
    // Hidden tabs still don't poll: they have no popup to draw, and browsers throttle their timers
    // anyway. On-screen is the bar, whether or not this is the frontmost window.
    refetchInterval: present ? (paused ? ACTIVITY_DEGRADED_POLL_MS : ACTIVITY_POLL_MS) : false,
  });

  // Coming back is the one moment a viewer expects to be shown what they missed, and the shared
  // options switch off React Query's own focus refetch for every debate query. Both transitions
  // count: becoming visible restarts the poll but not immediately, and regaining focus is when
  // someone is most likely to be waiting on a popup.
  React.useEffect(() => {
    const returned = (present && !wasPresent.current) || (attentive && !wasAttentive.current);
    wasPresent.current = present;
    wasAttentive.current = attentive;
    if (returned && queryEnabled) void query.refetch();
    // `query.refetch` is the stable handle; the `query` object itself is rebuilt whenever its data
    // changes, so depending on it would re-run this on every refetch it caused.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attentive, present, query.refetch, queryEnabled]);

  // Everyone this payload names. The challenge rides here rather than on `useDebateRequests`, and
  // so does the ready debate — `RequestsTab`, `PeopleTab`, `DebateChallengeDialog` and
  // `DebateReadyPrompt` all draw faces straight off it. Empty while nothing is pending, which is
  // the usual case, so this costs nothing until there is something to draw. See
  // `participant-avatars`.
  const activityPeople = React.useMemo(() => {
    const { challenge, outbound_request: outbound, debate, rematch } = query.data ?? {};

    return [
      ...(challenge ? [challenge.requester, challenge.recipient] : []),
      // The tabs fall back to `outbound_request` while `useDebateRequests` is still loading, and
      // draw both parties from it in `OutboundRequestCard`.
      ...(outbound ? [outbound.requester, outbound.recipient] : []),
      // `DebateCoordinator` hands `activity.debate` to `DebateReadyPrompt`, which is where the
      // request dialog and the format details draw their faces from.
      ...(debate?.participants ?? []),
      // This copy seeds the rematch query's cache in `queryFn` above, so leaving it raw would put
      // stale faces into a second query as well as this one.
      ...(rematch?.participants ?? []),
    ];
  }, [query.data]);

  const withAvatar = useParticipantAvatars(activityPeople, queryEnabled);

  const data = React.useMemo(() => {
    if (!query.data) return query.data;
    const { challenge, outbound_request: outbound, debate, rematch } = query.data;
    if (!challenge && !outbound && !debate && !rematch) return query.data;

    // `match` is deliberately left alone: nothing has populated it since GEO-2514 and nothing here
    // reads it, so resolving faces for it would be work for a field that is always null.
    return {
      ...query.data,
      challenge: challenge ? withParties(challenge, withAvatar) : challenge,
      outbound_request: outbound ? withParties(outbound, withAvatar) : outbound,
      debate: debate ? withRowParticipantAvatars(debate, withAvatar) : debate,
      rematch: rematch ? withRowParticipantAvatars(rematch, withAvatar) : rematch,
    };
  }, [query.data, withAvatar]);

  return withQueryData(query, data);
}

/**
 * The viewer's saved availability calendar (GEO-2932, GEO-2936).
 *
 * Returns blocks rather than the wire payload, so callers never handle the one-based `weekday`
 * or the absent-when-empty `exceptions` themselves — `fromPayload` is the only place that knows.
 */
export function useDebateSchedule() {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  const query = useQuery({
    queryKey: debateQueryKeys.schedule(accountKey),
    // Signed out there is no schedule to fetch, and asking would 401 on every render.
    enabled: accountKey !== null,
    // A refused session exchange is left to `useGeoChatAccountRecovery`, which refetches this.
    retry: (failureCount, error) => !isAccountWarmingUp(error) && failureCount < 3,
    queryFn: () => getDebateSchedule(getPrivyIdentityToken, accountKey),
  });

  // Stable across renders and unchanged refetches: the editor tells edits apart by reference.
  const blocks = React.useMemo(() => (query.data ? fromPayload(query.data.schedule) : undefined), [query.data]);

  return {
    ...query,
    blocks,
    /** Whether they have ever saved one, which several surfaces gate on. */
    isSet: query.data?.is_set ?? false,
    /** The zone `blocks` were saved in, which the editor converts from (GEO-3582). */
    timezone: query.data?.schedule.timezone,
  };
}

/**
 * Saves the whole calendar.
 *
 * The timezone is read at save time rather than stored with the editor's state: a schedule means
 * "18:00 where I am", and the zone that matters is the one they were in when they said so.
 */
/** About five minutes of `refusedRetryDelayMs` (2 s doubling to 30 s). */
export const SCHEDULE_SAVE_REFUSED_RETRIES = 13;

/** A save for an account that is not the signed-in one. Never retried and never reported. */
class ScheduleSaveAbandonedError extends Error {
  constructor() {
    super('The account that saved this schedule is no longer signed in.');
    this.name = 'ScheduleSaveAbandonedError';
  }
}

export function useSaveDebateSchedule({ surface }: { surface: ScheduleEditorSurface }) {
  const queryClient = useQueryClient();
  const setToast = useSetToast();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const scheduleKey = debateQueryKeys.schedule(accountKey);

  return useMutation({
    // Retries outlive the editor, so every attempt checks the saving account is still signed in:
    // the token getter is shared and would otherwise sign the next account's request.
    mutationFn: (blocks: AvailabilityBlock[]) => {
      if (!isLiveGeoChatAccount(accountKey)) return Promise.reject(new ScheduleSaveAbandonedError());
      return replaceDebateSchedule(toPayload(blocks, localTimezone()), getPrivyIdentityToken, accountKey);
    },
    // One at a time per account, in order, so an older save still retrying cannot land last.
    scope: { id: `debate-schedule:${accountKey}` },
    // The editor closes on Save, so a refused session is waited out for a while rather than dropped.
    retry: (failureCount, error) =>
      isAccountWarmingUp(error) && failureCount < SCHEDULE_SAVE_REFUSED_RETRIES && isLiveGeoChatAccount(accountKey),
    retryDelay: refusedRetryDelayMs,
    onError: (error, _blocks, isCurrent) => {
      if (error instanceof ScheduleSaveAbandonedError || isCurrent?.() === false) return;
      if (!isLiveGeoChatAccount(accountKey)) return;
      setToast(React.createElement('span', null, SCHEDULE_SAVE_FAILED_COPY));
    },
    // Taken at Save: the answer can arrive after a sign-out or account switch, and it is not the
    // next account's schedule.
    onMutate: snapshotAnalyticsRevision,
    // The server answers with the stored form, so take it rather than re-deriving: anything it
    // normalised on the way in is then what the calendar draws.
    onSuccess: (saved, _blocks, isCurrent) => {
      // Read before the write below replaces it. Here rather than at the call site: the editor
      // closes on Save, and a caller that unmounts with it would never hear the answer.
      const before = queryClient.getQueryData<DebateScheduleResponse>(scheduleKey);
      if (isCurrent()) {
        debateScheduleSaved(fromPayload(saved.schedule), { surface, isFirstSchedule: before?.is_set !== true });
      }
      queryClient.setQueryData(scheduleKey, saved);
      // Who shares a slot with the viewer is computed from this schedule, and so is which of
      // anyone's times the viewer is free for.
      invalidateAvailabilityReads(queryClient, accountKey);
      // An admin's request for more times is answered by saving (GEO-3228).
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.scheduledDebates(accountKey) });
    },
  });
}

/**
 * Another person's availability, ready to draw (GEO-2938).
 *
 * The only data access behind that view. One request: the response carries their week, the
 * viewer's own flag per slot, and `viewer_has_schedule`, so nothing else has to be read.
 */
export function usePeerSchedule(peerUserId: string | null, days: number = PEER_SCHEDULE_DAYS) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  // Viewer-scoped and authenticated, so nothing to ask signed out or without a peer. A closed
  // dialog that stays mounted passes an empty id, not null.
  const enabled = authenticated && Boolean(peerUserId);

  const query = useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.peerSchedule(accountKey, peerUserId ?? '', days),
    queryFn: ({ signal }) =>
      getScheduleOverlaps(peerUserId as string, { days }, getPrivyIdentityToken, accountKey, signal),
    enabled,
  });

  return {
    ...query,
    schedule: query.data ? toPeerSchedule(query.data) : undefined,
    /**
     * Whether this is a question that can be asked at all. A disabled query sits at `pending`
     * forever, which a caller would otherwise draw as a spinner that never resolves.
     */
    enabled,
    isPending: enabled && query.isPending,
  };
}

export function useUpdateDebateAvailability() {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const activityKey = debateQueryKeys.activity(accountKey);

  return useMutation({
    mutationFn: (availableToDebate: boolean) =>
      updateDebateAvailability(availableToDebate, getPrivyIdentityToken, accountKey),
    onMutate: async availableToDebate => {
      await queryClient.cancelQueries({ queryKey: activityKey });
      const previous = queryClient.getQueryData<DebateActivity>(activityKey);
      queryClient.setQueryData<DebateActivity>(activityKey, current =>
        current ? { ...current, available_to_debate: availableToDebate } : current
      );
      return { previous };
    },
    onError: (_error, _availableToDebate, context) => {
      queryClient.setQueryData(activityKey, context?.previous);
    },
    onSuccess: activity => {
      queryClient.setQueryData(activityKey, activity);
    },
    onSettled: () => {
      void invalidateDebatesOutsideRematchClaims(queryClient);
    },
  });
}

function useClearDebateActivityCache({ clearCooldown, reconcile }: { clearCooldown: boolean; reconcile: boolean }) {
  const queryClient = useQueryClient();
  const { accountKey } = useGeoChatAuth();

  return React.useCallback(
    (debateId: string) => {
      queryClient.setQueryData<DebateActivity>(debateQueryKeys.activity(accountKey), current => {
        if (!current) return current;
        const clearsDebate = current.debate?.id === debateId;
        // The rematch anchored to this debate goes with it. DebateCoordinator navigates into
        // `source_debate_id` for as long as a session is deciding, so leaving the room while the
        // session sat in activity sent the viewer straight back into the room they just left.
        const clearsRematch = current.rematch?.source_debate_id === debateId;
        if (!clearsDebate && !clearsRematch) return current;
        return {
          ...current,
          ...(clearsDebate ? { debate: null } : null),
          ...(clearsDebate && clearCooldown ? { cooldown_until: null } : null),
          ...(clearsRematch ? { rematch: null } : null),
        };
      });
      if (reconcile) {
        void queryClient.invalidateQueries({ queryKey: debateQueryKeys.activity(accountKey) });
      }
    },
    [accountKey, clearCooldown, queryClient, reconcile]
  );
}

export function useClearTimedOutDebateActivity() {
  return useClearDebateActivityCache({ clearCooldown: true, reconcile: true });
}

export function useClearDebateActivity() {
  return useClearDebateActivityCache({ clearCooldown: false, reconcile: false });
}

/**
 * A requester/recipient pair — how a challenge and an outbound request each name their two people,
 * the same shape under two field names.
 */
function withParties<T extends { requester: ParticipantAvatarSource; recipient: ParticipantAvatarSource }>(
  row: T,
  withAvatar: ParticipantAvatarMapper
): T {
  return { ...row, requester: withAvatar(row.requester), recipient: withAvatar(row.recipient) };
}

/** Stable empty reference, so an unresolved debate query does not rebuild the memos. */
const EMPTY_DEBATE_PARTICIPANTS: DebateParticipant[] = [];

export function useSpaceDebates(spaceId: string, enabled: boolean) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  // The browse feed subscribes the same way `useDebateClaims` does, so it needs the same gate:
  // opening the debate feed on a personal space raised the banner on its own.
  const support = useSpaceDebateSupport(spaceId);
  const shouldFetch = enabled && support === 'indexed';
  useDebateGatewayScope({ scope: 'space', space_id: spaceId }, shouldFetch && authenticated);

  const query = useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.spaceDebates(spaceId),
    queryFn: ({ signal }) =>
      listSpaceDebates(
        spaceId,
        authenticated ? getPrivyIdentityToken : undefined,
        authenticated ? accountKey : null,
        signal
      ),
    enabled: shouldFetch,
  });

  // The browse feed and its player draw their debaters from these rows. See `participant-avatars`.
  const participants = React.useMemo(
    () => query.data?.debates.flatMap(debate => debate.participants ?? []) ?? EMPTY_DEBATE_PARTICIPANTS,
    [query.data]
  );

  const withAvatar = useParticipantAvatars(participants, shouldFetch);

  const data = React.useMemo(
    () =>
      query.data
        ? {
            ...query.data,
            debates: query.data.debates.map(debate => withRowParticipantAvatars(debate, withAvatar)),
          }
        : query.data,
    [query.data, withAvatar]
  );

  return holdWhileSpaceResolves(withQueryData(query, data), support);
}

export function useDebate(debateId: string, enabled: boolean) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  useDebateGatewayScope({ scope: 'debate', debate_id: debateId }, enabled && authenticated);

  const query = useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.debate(debateId),
    queryFn: ({ signal }) =>
      getDebate(debateId, authenticated ? getPrivyIdentityToken : undefined, authenticated ? accountKey : null, signal),
    enabled,
  });

  // A single debate feeds the room, its claims panel and the pre-join screen, all of which name
  // both debaters. See `participant-avatars`.
  const participants = React.useMemo(() => query.data?.participants ?? EMPTY_DEBATE_PARTICIPANTS, [query.data]);

  const withAvatar = useParticipantAvatars(participants, enabled);

  const data = React.useMemo(
    () => (query.data ? withRowParticipantAvatars(query.data, withAvatar) : query.data),
    [query.data, withAvatar]
  );

  return withQueryData(query, data);
}

export function useLiveKitJoin(debateId: string) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: () => getLiveKitToken(debateId, getPrivyIdentityToken, accountKey),
  });
}

export function useMarkDebateJoined(debateId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: () => markDebateJoined(debateId, getPrivyIdentityToken, accountKey),
    onSuccess: debate => {
      queryClient.setQueryData(debateQueryKeys.debate(debate.id), debate);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.debate(debate.id) });
    },
  });
}

export function useMarkDebateReady(debateId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: () => markDebateReady(debateId, getPrivyIdentityToken, accountKey),
    onSuccess: debate => {
      queryClient.setQueryData(debateQueryKeys.debate(debate.id), debate);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.debate(debate.id) });
    },
  });
}

/**
 * Tells the server this participant is genuinely capturing, which is what arms the clock
 * (GEO-2644).
 *
 * Retried, unlike `useMarkDebateReady`. A dropped `/ready` leaves a visible stuck button someone
 * will press again; a dropped `/capturing` is silent, and its cost is that the debate waits out the
 * full grace and then starts without this participant's head — the exact failure this replaces. The
 * request is idempotent server-side, so a retry cannot move the timestamp.
 */
export function useMarkDebateCapturing(debateId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: () => markDebateCapturing(debateId, getPrivyIdentityToken, accountKey),
    retry: 3,
    retryDelay: attempt => Math.min(1_000 * 2 ** attempt, 5_000),
    onSuccess: debate => {
      queryClient.setQueryData(debateQueryKeys.debate(debate.id), debate);
    },
  });
}

export function useEndDebateTurn(debateId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: ({ turnIndex, endedAtMs }: { turnIndex: number; endedAtMs: number }) =>
      endDebateTurn(debateId, turnIndex, endedAtMs, getPrivyIdentityToken, accountKey),
    retry: (failureCount, error) =>
      failureCount < 2 &&
      (!(error instanceof GeoChatRequestError) || error.status === 408 || error.status === 429 || error.status >= 500),
    onSuccess: debate => {
      queryClient.setQueryData(debateQueryKeys.debate(debate.id), debate);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.debate(debate.id) });
    },
  });
}

/**
 * Saves an Open rounds pick (GEO-3178). Not retried: the pick card puts the selection back and asks
 * the debater to tap again, which is the retry, and a silent one would hold up any pick queued
 * behind it while the decision window runs out.
 *
 * `round_already_resolved` is not a failure: the round ended while the save was in flight, the room
 * is about to show the result, and the debate is re-read for it. It resolves `null`.
 *
 * Saves for one debate run one after another (`scope`), so a quick switch is sent only once the
 * previous pick has answered. Without that, the two PUTs would run concurrently and could reach the
 * server, or answer, in either order — so the pick switched away from could be what the server
 * keeps, or what the cache shows last.
 */
export function useSaveOpenRoundPick(debateId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    scope: { id: `open-round-pick:${debateId}` },
    mutationFn: async ({ roundIndex, pick }: { roundIndex: number; pick: OpenRoundPick }) => {
      try {
        return await saveOpenRoundPick(debateId, roundIndex, pick, getPrivyIdentityToken, accountKey);
      } catch (error) {
        if (error instanceof GeoChatRequestError && error.code === 'round_already_resolved') return null;
        throw error;
      }
    },
    onSuccess: debate => {
      if (debate) queryClient.setQueryData(debateQueryKeys.debate(debate.id), debate);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.debate(debateId) });
    },
  });
}

export function useAbortDebate(debateId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: () => abortDebate(debateId, getPrivyIdentityToken, accountKey),
    onMutate: () => {
      markLocalDebateLeave(debateId);
    },
    onError: () => {
      unmarkLocalDebateLeave(debateId);
    },
    onSuccess: debate => {
      queryClient.setQueryData(debateQueryKeys.debate(debate.id), debate);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.debate(debate.id) });
    },
  });
}

export function useCancelDebateRecording(debateId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: () => cancelDebateRecording(debateId, getPrivyIdentityToken, accountKey),
    onSuccess: debate => {
      queryClient.setQueryData(debateQueryKeys.debate(debate.id), debate);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.debate(debate.id) });
    },
  });
}

export function useConsentToDebateRematch(debateId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: () =>
      retryDebatePhaseBoundaryRequest(() => consentToDebateRematch(debateId, getPrivyIdentityToken, accountKey)),
    onSuccess: session => {
      queryClient.setQueryData(debateQueryKeys.rematch(accountKey, session.id), session);
      queryClient.setQueryData<Debate>(debateQueryKeys.debate(debateId), current =>
        current ? { ...current, rematch_session_id: session.id } : current
      );
      // Spread what is already there: rebuilding the object from scratch dropped
      // `incoming_request_count` and `outbound_request`, which zeroed the navbar badge and stopped
      // the coordinator fetching requests until the invalidation below landed.
      queryClient.setQueryData<DebateActivity>(debateQueryKeys.activity(accountKey), current => ({
        ...current,
        online: current?.online ?? true,
        available_to_debate: current?.available_to_debate ?? true,
        cooldown_until: null,
        match: null,
        debate: null,
        rematch: session,
        challenge: null,
      }));
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.rematch(accountKey, session.id) });
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.activity(accountKey) });
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.debate(debateId) });
    },
  });
}

/** Stable empty reference, so an unresolved rematch query does not rebuild the memos. */
const EMPTY_REMATCH_PARTICIPANTS: DebateRematchParticipant[] = [];

export function useDebateRematch(sessionId: string, enabled = true) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  // Presence, not attention. `useDebateAttention` also requires `document.hasFocus()`, so a tab
  // sitting open on screen behind whatever window the viewer is typing in would not poll — and
  // waiting for an opponent while looking elsewhere is exactly this flow. That distinction is the
  // one GEO-2650 already cost once on the activity poll; see the note on `useDebateActivity`.
  const present = useDebateVisibility();

  const query = useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.rematch(accountKey, sessionId),
    queryFn: ({ signal }) => getDebateRematch(sessionId, getPrivyIdentityToken, accountKey, signal),
    enabled: enabled && Boolean(sessionId),
    // See REMATCH_POLL_MS. The push still does the work; this bounds the case where it never
    // arrives, which this query previously had no answer to.
    refetchInterval: present ? REMATCH_POLL_MS : false,
  });

  // The rematch voice rows name both debaters off this session. See `participant-avatars`.
  const participants = React.useMemo(() => query.data?.participants ?? EMPTY_REMATCH_PARTICIPANTS, [query.data]);

  const withAvatar = useParticipantAvatars(participants, enabled && Boolean(sessionId));

  const data = React.useMemo(
    () => (query.data ? withRowParticipantAvatars(query.data, withAvatar) : query.data),
    [query.data, withAvatar]
  );

  return withQueryData(query, data);
}

/**
 * Mints the LiveKit token for the rematch voice channel. A query rather than a mutation because
 * voice auto-joins with the picker — there is no user gesture to hang a mutation on.
 *
 * The token is minted once per mount and held forever (`staleTime: Infinity`): handing
 * `<LiveKitRoom>` a fresh token mid-session tears the connection down. Recovery from a dead
 * connection goes through invalidating this key and remounting the room instead.
 */
export function useRematchLiveKitJoin(sessionId: string, enabled: boolean) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();

  return useQuery({
    queryKey: debateQueryKeys.rematchLiveKit(accountKey, sessionId),
    queryFn: () => getRematchLiveKitToken(sessionId, getPrivyIdentityToken, accountKey),
    enabled: enabled && authenticated && Boolean(sessionId),
    staleTime: Infinity,
    // Fresh token on re-entry: a cached one may be near expiry or minted for a session state
    // that has since changed.
    gcTime: 0,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: (failureCount, error) => {
      if (error instanceof GeoChatRequestError && [400, 403, 404, 503].includes(error.status)) return false;
      return failureCount < 2;
    },
  });
}

export function useLeaveDebateRematch(sessionId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: () => leaveDebateRematch(sessionId, getPrivyIdentityToken, accountKey),
    onMutate: () => {
      markLocalRematchLeave(sessionId);
    },
    onError: () => {
      unmarkLocalRematchLeave(sessionId);
    },
    onSuccess: session => {
      queryClient.setQueryData(debateQueryKeys.rematch(accountKey, session.id), session);
      forgetEndedRematch(queryClient, accountKey, session);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.rematch(accountKey, session.id) });
    },
  });
}

/**
 * Drops an ended debate-again session from the viewer's cached activity, then asks again.
 *
 * `DebateCoordinator` routes into a picker for as long as activity says its session is browsing, and
 * activity refreshes on its own schedule. A session the viewer has just seen end stays in it until
 * then, so the coordinator sent them straight back into the picker they had just left, which sent
 * them out again (GEO-3342). The same reason `useClearDebateActivityCache` drops a room's rematch.
 *
 * A poll already in flight is cancelled too: its answer predates the end.
 */
function forgetEndedRematch(queryClient: QueryClient, accountKey: string | null, session: DebateRematchSession) {
  const activityKey = debateQueryKeys.activity(accountKey);
  const activity = queryClient.getQueryData<DebateActivity>(activityKey);
  if (activity) {
    const debate = activity.debate?.id === session.source_debate_id ? null : activity.debate;
    const rematch = activity.rematch?.id === session.id ? null : activity.rematch;
    if (debate !== activity.debate || rematch !== activity.rematch) {
      queryClient.setQueryData(activityKey, { ...activity, debate, rematch });
    }
  }
  // Cancelled first, then asked again. An invalidation alone cancels a request in flight only when
  // there is data to protect: with none cached yet it joins that request, whose answer predates the
  // end and would put the session straight back. The patch above stays synchronous, ahead of this.
  void queryClient
    .cancelQueries({ queryKey: activityKey })
    .then(() => queryClient.invalidateQueries({ queryKey: activityKey }));
}

/** For the picker, which learns its session ended without a Leave of its own: the other person left. */
export function useForgetEndedRematch() {
  const queryClient = useQueryClient();
  const { accountKey } = useGeoChatAuth();
  return React.useCallback(
    (session: DebateRematchSession) => forgetEndedRematch(queryClient, accountKey, session),
    [accountKey, queryClient]
  );
}

/**
 * geo-chat rejects a request naming more than this many claims outright, so a caller browsing more
 * claims than this has to ask in batches rather than in one request that 400s.
 *
 * {@link GEO_CHAT_CLAIM_IDS_PER_REQUEST}, rather than a number of its own. This said a hundred
 * against a server that caps at fifty, so every batch that filled past fifty 400'd with
 * `too_many_claim_ids` — permanently, since `debateQueryNetworkOptions` sets `retry: false`.
 */
export const REMATCH_CLAIM_ID_BATCH_SIZE = GEO_CHAT_CLAIM_IDS_PER_REQUEST;

/**
 * {@link useDebateRematchClaims} for a list of ids of any length, split across as many requests as
 * the server's per-request cap needs. The rematch picker accumulates claims a page at a time and
 * adds curated ones on top, so it passes the cap in ordinary use — and losing the whole response
 * to a 400 takes every claim's positions with it, not just the ones past the limit.
 */
export function useDebateRematchClaimsForIds(sessionId: string, claimIds: string[], enabled = true) {
  // Content-defined chunks for the same reason as `useDebateClaimsBySpaces`: callers rebuild this
  // list as they filter, and index-sliced batches would all change key on every insertion.
  const batches = React.useMemo(() => stableClaimIdChunks(claimIds, REMATCH_CLAIM_ID_BATCH_SIZE), [claimIds]);
  return useDebateRematchClaimBatches(sessionId, batches, enabled);
}

function useDebateRematchClaimBatches(sessionId: string, batches: string[][], enabled: boolean) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  // Stable by contract, as in `useDebateClaimsBySpaces`.
  const combine = React.useCallback(
    (results: UseQueryResult<DebateRematchClaimsResponse>[]) => ({
      data: {
        claims: results.flatMap(result => result.data?.claims ?? []),
        excluded_claim_ids: [...new Set(results.flatMap(result => result.data?.excluded_claim_ids ?? []))],
      },
      isLoading: results.some(result => result.isLoading),
      error: results.find(result => result.error)?.error ?? null,
    }),
    []
  );

  return useQueries({
    queries: batches.map(batch => ({
      ...debateQueryNetworkOptions,
      queryKey: debateQueryKeys.rematchClaims(accountKey, sessionId, batch),
      queryFn: ({ signal }: { signal?: AbortSignal }) =>
        listDebateRematchClaims(sessionId, batch, getPrivyIdentityToken, accountKey, signal),
      enabled: enabled && Boolean(sessionId),
    })),
    combine,
  });
}

const NO_CLAIM_IDS: string[] = [];

export function useDebateRematchClaims(sessionId: string, claimIds: string[] = NO_CLAIM_IDS, enabled = true) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  React.useEffect(
    function refetchRematchClaimsAfterIndexedResponse() {
      if (!enabled || !sessionId) return;

      return queryClient.getQueryCache().subscribe(event => {
        if (event.type !== 'updated' || event.action.type !== 'success') return;
        const response = claimResponseIndexedEvent(event.query.queryKey, event.query.state.data);
        if (!response || (claimIds.length > 0 && !claimIds.includes(response.entityId))) {
          return;
        }

        // Only the batches that name the claim, plus the session's own list. Refetching every
        // batch the picker holds — one per page on screen — for a single response is what left
        // the positions trailing on a long list.
        void refreshRematchClaimBatches(
          queryClient,
          rematchClaimBatchesWithClaim(accountKey, response.entityId, sessionId)
        );
      });
    },
    [accountKey, claimIds, enabled, queryClient, sessionId]
  );

  return useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.rematchClaims(accountKey, sessionId, claimIds),
    queryFn: ({ signal }) => listDebateRematchClaims(sessionId, claimIds, getPrivyIdentityToken, accountKey, signal),
    enabled: enabled && Boolean(sessionId),
  });
}

export function useCreateDebateRematchRequest(sessionId: string) {
  const getContext = useActionContext('debate_matchmaking', 'entity', '');
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  const mutation = useMutation({
    mutationFn: (request: { source_space_id: string; claim_id: string; format_id: string }) =>
      createDebateRematchRequest(sessionId, request, getPrivyIdentityToken, accountKey),
    onSuccess: result => {
      queryClient.setQueryData(debateQueryKeys.rematch(accountKey, sessionId), result.session);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.rematch(accountKey, sessionId) });
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.activity(accountKey) });
    },
  });
  return useObservedMutation(
    mutation,
    'start_debate',
    request => getContext({ target_type: 'claim', target_id: request.claim_id }),
    undefined,
    // GEO-3495: the rematch request geo-chat records as the debate's accepted request.
    result => (result.request ? { request_id: result.request.id } : {})
  );
}

export function useAcceptDebateRematchRequest() {
  const getContext = useActionContext('debate_matchmaking', 'entity', '');
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  const mutation = useMutation({
    mutationFn: (requestId: string) => acceptDebateRematchRequest(requestId, getPrivyIdentityToken, accountKey),
    // Same window as the hub's accept: the debate is created inside this round trip and announced to
    // this tab over its own socket, so the id-keyed intent below is taken too late to stop the
    // coordinator prompting us to join it (GEO-2604).
    onMutate: () => ({ releaseEntry: markEnteringPendingDebate() }),
    onSettled: (_result, _error, _variables, context) => context?.releaseEntry(),
    onSuccess: result => {
      queryClient.setQueryData(debateQueryKeys.rematch(accountKey, result.session.id), result.session);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.rematch(accountKey, result.session.id) });
      if (result.debate) {
        // The converted session routes from the rematch picker on its next render. Activity can
        // refetch first and would otherwise make the app-wide coordinator prompt this accepting tab
        // to join the same debate it is already walking into.
        markEnteringDebate(result.debate.id);
        queryClient.setQueryData(debateQueryKeys.debate(result.debate.id), result.debate);
        void queryClient.invalidateQueries({ queryKey: debateQueryKeys.debate(result.debate.id) });
      }
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.activity(accountKey) });
    },
  });
  return useObservedMutation(mutation, 'join_debate', requestId =>
    getContext({ target_type: 'debate_request', target_id: requestId })
  );
}

export function useRejectDebateRematchRequest() {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: (requestId: string) => rejectDebateRematchRequest(requestId, getPrivyIdentityToken, accountKey),
    onSuccess: result => {
      queryClient.setQueryData(debateQueryKeys.rematch(accountKey, result.session.id), result.session);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.rematch(accountKey, result.session.id) });
      // A rejection marks one claim `recently_rejected`; only the batches carrying it need to hear.
      const rejectedClaimId = result.request?.claim.claim_entity_id;
      void refreshRematchClaimBatches(
        queryClient,
        rejectedClaimId
          ? rematchClaimBatchesWithClaim(accountKey, rejectedClaimId, result.session.id)
          : { queryKey: ['debates', 'account', accountKey, 'rematch', result.session.id, 'claims'] }
      );
    },
  });
}

/**
 * Makes a rejected claim available again in a rematch picker (GEO-4007). Either person may.
 * `claimId` is the id as the session's `recently_rejected_claim_ids` holds it.
 */
export function useRestoreRematchClaim() {
  const getContext = useActionContext('debate_matchmaking', 'claim', '');
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  const mutation = useMutation({
    mutationFn: ({ sessionId, claimId }: { sessionId: string; claimId: string }) =>
      restoreRematchClaim(sessionId, claimId, getPrivyIdentityToken, accountKey),
    onSuccess: session => {
      queryClient.setQueryData(debateQueryKeys.rematch(accountKey, session.id), session);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.rematch(accountKey, session.id) });
      // Every batch of the session: the batch keys spell the claim as the picker does, which need not
      // be how the rejection stored it. A restore is rare, so the wider refresh costs little.
      void refreshRematchClaimBatches(queryClient, {
        queryKey: ['debates', 'account', accountKey, 'rematch', session.id, 'claims'],
      });
    },
  });
  return useObservedMutation(mutation, 'restore_rematch_claim', ({ claimId }) =>
    getContext({ target_type: 'claim', target_id: claimId })
  );
}

export function useDebateProfile(
  profileSpaceId: string,
  enabled = true,
  {
    signedOut = false,
  }: {
    /**
     * Ask signed out too. geo-chat answers anonymously (`auth: 'optional'`), with the viewer fields
     * false, which is enough to learn whether this person can be booked at all. Off by default: the
     * profile's Debate button has nothing to show a signed-out viewer.
     */
    signedOut?: boolean;
  } = {}
) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  const foreground = useDebateAttention();
  const queryEnabled = enabled && (authenticated || signedOut) && Boolean(profileSpaceId);
  const wasForeground = React.useRef(foreground);

  const query = useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.profile(accountKey, profileSpaceId),
    queryFn: ({ signal }) => getDebateProfile(profileSpaceId, getPrivyIdentityToken, accountKey, signal),
    enabled: queryEnabled,
    refetchInterval: foreground ? 30_000 : false,
  });

  React.useEffect(() => {
    const returnedToForeground = foreground && !wasForeground.current;
    wasForeground.current = foreground;
    if (returnedToForeground && queryEnabled) void query.refetch();
    // `query.refetch` is the stable handle; the `query` object itself is rebuilt whenever its data
    // changes, so depending on it would re-run this on every refetch it caused.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foreground, query.refetch, queryEnabled]);

  return query;
}

/**
 * The geo-chat accounts behind these profile spaces, for people found in the graph. Spaces with no
 * account are left out: they cannot be debated or matched.
 */
export function useDebateProfilesBySpace(profileSpaceIds: readonly string[], enabled = true) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  const ids = React.useMemo(
    () => [...new Set(profileSpaceIds.flatMap(id => validateSpaceId(id) ?? []))].sort(),
    [profileSpaceIds]
  );
  return useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.profileLookup(accountKey, ids),
    queryFn: async ({ signal }) => {
      const pages = chunk(ids, DEBATE_PROFILE_LOOKUP_MAX);
      const found = await Promise.all(
        pages.map(page => lookupDebateProfiles(page, getPrivyIdentityToken, accountKey, signal))
      );
      return found.flat();
    },
    enabled: enabled && authenticated && ids.length > 0,
    // Which account a space belongs to does not change under it.
    staleTime: 10 * 60_000,
  });
}

export function useCreateDebateChallenge() {
  const getContext = useActionContext('debate_matchmaking', 'entity', '');
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  const mutation = useMutation({
    mutationFn: (request: CreateDebateChallengeBody) =>
      createDebateChallenge(request, getPrivyIdentityToken, accountKey),
    // Runs even if the caller unmounted before the response.
    onSuccess: (challenge, request) => {
      if (request.lobby_id) lobbyDebateRequested(request.lobby_id, { kind: 'person', requestId: challenge.id });
      queryClient.setQueryData<DebateActivity>(debateQueryKeys.activity(accountKey), current =>
        current ? { ...current, challenge } : current
      );
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.activity(accountKey) });
    },
    onError: (error, request) => {
      if (!(error instanceof GeoChatRequestError)) return;
      if (error.code !== 'challenge_unavailable' && error.code !== RECIPIENT_AWAY_CODE) return;
      void queryClient.invalidateQueries({
        queryKey: debateQueryKeys.profile(accountKey, request.recipient_profile_space_id),
      });
      // They went away between the list loading and the press (GEO-3119): redraw them as Away.
      if (error.code === RECIPIENT_AWAY_CODE) {
        void queryClient.invalidateQueries({ queryKey: debateQueryKeys.people(accountKey) });
      }
    },
  });
  return useObservedMutation(
    mutation,
    'start_debate',
    request => getContext({ target_type: 'space', target_id: request.recipient_profile_space_id }),
    undefined,
    // GEO-3495: geo-chat records the challenge as the origin of the debate it becomes.
    challenge => ({ request_id: challenge.id })
  );
}

export function useAcceptDebateChallenge() {
  const getContext = useActionContext('debate_matchmaking', 'entity', '');
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  const mutation = useMutation({
    mutationFn: (challengeId: string) => acceptDebateChallenge(challengeId, getPrivyIdentityToken, accountKey),
    onSuccess: result => {
      if (result.session) {
        markRematchAnswered(result.session.id);
        queryClient.setQueryData(debateQueryKeys.rematch(accountKey, result.session.id), result.session);
      }
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.activity(accountKey) });
    },
  });
  return useObservedMutation(mutation, 'join_debate', challengeId =>
    getContext({ target_type: 'debate_challenge', target_id: challengeId })
  );
}

export function useRejectDebateChallenge() {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: (challengeId: string) => rejectDebateChallenge(challengeId, getPrivyIdentityToken, accountKey),
    // The requester taking theirs back is not "nobody took it" (GEO-3463), and is marked on the press
    // so a poll that drops it first still reads that way. A recipient's own reject is recorded too,
    // harmlessly: only the viewer's outgoing asks are ever looked up.
    onMutate: challengeId => markAskWithdrawn(challengeId),
    onError: (_error, challengeId) => unmarkAskWithdrawn(challengeId),
    onSuccess: () => {
      queryClient.setQueryData<DebateActivity>(debateQueryKeys.activity(accountKey), current =>
        current ? { ...current, challenge: null } : current
      );
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.activity(accountKey) });
    },
  });
}

export function useDebateSharePrompts(enabled = true) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();

  return useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.sharePrompts(accountKey),
    queryFn: ({ signal }) => listDebateSharePrompts(getPrivyIdentityToken, accountKey, signal),
    enabled: enabled && authenticated,
    // Recheck after a lobby/debate even within the app's cache freshness window: another tab
    // may have handled a prompt before its gateway notification reaches this one.
    staleTime: 0,
  });
}

export function useHandleDebateSharePrompt() {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: ({ promptId, action }: { promptId: string; action: 'shared' | 'dismissed' }) =>
      handleDebateSharePrompt(promptId, action, getPrivyIdentityToken, accountKey),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: debateQueryKeys.sharePrompts(accountKey) }),
  });
}

export function useCreateLocalRecordingUpload(debateId: string) {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: (request: LocalRecordingUploadRequest) =>
      createLocalRecordingUpload(debateId, request, getPrivyIdentityToken, accountKey),
  });
}

export function useCompleteLocalRecordingUpload(debateId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: (request: LocalRecordingCompleteRequest) =>
      completeLocalRecordingUpload(debateId, request, getPrivyIdentityToken, accountKey),
    onSuccess: result => {
      queryClient.setQueryData(debateQueryKeys.debate(result.debate.id), result.debate);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.debate(result.debate.id) });
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.media(result.debate.id) });
    },
  });
}

/**
 * How long a signed recording URL is handed out again from cache (GEO-2965).
 *
 * geo-chat signs these with its default presign lifetime, `PRESIGN_EXPIRES_DEFAULT` = 15 minutes
 * (`crates/attachments/src/storage.rs`). A cached URL must outlive the playback that starts from
 * it — the element keeps making range requests with it for the whole debate — so it is reused
 * only for the first third of that, which leaves every URL served at least ten minutes of life.
 * A playback that still outlasts it is what `refreshSlotUrl` is for.
 */
export const RECORDING_URL_STALE_MS = 5 * 60 * 1000;

/** `variant: 'mobile'` signs the recording's feed rendition (GEO-3118, still named `mobile`) instead of the file itself. */
type RecordingUrlRequest = { debateId: string; filename: string; variant?: RecordingUrlVariant };

/**
 * The signed playback URL for one debate recording, cached.
 *
 * This used to be a mutation, so nothing de-duplicated it: every card that mounted, and every
 * return to one the feed had unmounted, was two real round trips before either video could even
 * start opening. As a query it is fetched once per recording per five minutes, and the feed's
 * look-ahead fills the same cache the active card reads.
 *
 * `lookup` reads through the cache. `refresh` always signs anew, for the one caller that has
 * evidence the URL it holds has stopped working, and replaces the cached one so no other card is
 * handed the dead URL afterwards.
 */
export function useRecordingPlaybackUrl() {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return React.useMemo(() => {
    const options = ({ debateId, filename, variant }: RecordingUrlRequest, staleTime: number) => ({
      queryKey: debateQueryKeys.recordingUrl(debateId, filename, accountKey, variant),
      queryFn: () => getRecordingUrl(debateId, filename, getPrivyIdentityToken, accountKey, variant),
      staleTime,
      // Dropped once it could no longer be served anyway.
      gcTime: RECORDING_URL_STALE_MS,
      // A failed signature is the caller's to report; a silent retry only delays the error.
      retry: false,
    });
    return {
      lookup: (request: RecordingUrlRequest) => queryClient.fetchQuery(options(request, RECORDING_URL_STALE_MS)),
      refresh: (request: RecordingUrlRequest) => queryClient.fetchQuery(options(request, 0)),
    };
  }, [accountKey, getPrivyIdentityToken, queryClient]);
}

/** How often the download step asks again while the moments files are being made (GEO-3925). */
export const MOMENT_EXPORT_POLL_MS = 10_000;
/** When the download step stops asking. The rows stay "being made"; a later open asks again. */
export const MOMENT_EXPORT_POLL_CAP_MS = 15 * 60_000;

/**
 * Polls while the moments files are being made, for at most the cap since polling began. A row
 * waiting out a failed attempt's hour reads `preparing` all that time, so the cap is what stops it.
 */
export function momentExportRefetchInterval(
  data: Pick<DebateMediaResponse, 'moment_export'> | undefined,
  pollingSince: number | null,
  now = Date.now()
): number | false {
  if (pollingSince === null || data?.moment_export?.status !== 'preparing') return false;
  return now - pollingSince < MOMENT_EXPORT_POLL_CAP_MS ? MOMENT_EXPORT_POLL_MS : false;
}

export function useDebateMedia(
  debateId: string,
  enabled: boolean,
  { pollMomentExport = false }: { pollMomentExport?: boolean } = {}
) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  useDebateGatewayScope({ scope: 'debate', debate_id: debateId }, enabled && authenticated);
  // Restarts the cap each time the caller turns polling on, so a reopened step gets its own 15 minutes.
  const [pollingSince, setPollingSince] = React.useState<number | null>(null);
  const polling = enabled && pollMomentExport;
  React.useEffect(() => setPollingSince(polling ? Date.now() : null), [polling]);

  return useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.media(debateId),
    queryFn: ({ signal }) =>
      getDebateMedia(
        debateId,
        authenticated ? getPrivyIdentityToken : undefined,
        authenticated ? accountKey : null,
        signal
      ),
    enabled,
    refetchInterval: query => momentExportRefetchInterval(query.state.data, polling ? pollingSince : null),
  });
}

/** How often the "From this debate" source asks again while extraction may still be writing. */
export const EXTRACTED_CLAIMS_POLL_MS = 10_000;

/**
 * GEO-2870 phase 2. The claims geo-chat extracted from one debate, read from its fast path, and
 * whether that payload can still change.
 *
 * Polled until it cannot. geo-chat commits the payload when extraction finishes — minutes after the
 * debate, well before the video — and may write it again before the media job ends (D4's final
 * pass). A finished job, either way, is the last write, so the poll stops there; until then an
 * empty payload is "not yet", never "none".
 *
 * The media read is folded into the same query rather than read off `useDebateMedia`, because that
 * one does not poll: its status would sit at `running` for the whole visit and the poll would never
 * stop. A failed media read only costs the stop signal, so it is not allowed to fail the claims.
 */
export function useDebateExtractedClaims(debateId: string, enabled: boolean) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();

  return useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.extractedClaims(debateId),
    queryFn: async ({ signal }) => {
      const token = authenticated ? getPrivyIdentityToken : undefined;
      const account = authenticated ? accountKey : null;
      const [payload, media] = await Promise.all([
        getDebateExtractedClaims(debateId, token, account, signal),
        getDebateMedia(debateId, token, account, signal).catch(() => null),
      ]);
      const status = media?.job?.status;
      return { payload, final: status === 'succeeded' || status === 'failed' };
    },
    enabled: enabled && Boolean(debateId),
    refetchInterval: query => extractedClaimsRefetchInterval(query.state.data),
  });
}

/** Polls until the payload is known to be final; a failed or pending first read keeps polling. */
export function extractedClaimsRefetchInterval(data: { final: boolean } | undefined): number | false {
  return data?.final ? false : EXTRACTED_CLAIMS_POLL_MS;
}

const NO_NOT_INTERESTED_IDS: string[] = [];

/**
 * The claims the viewer marked "Not interested" (GEO-2862), as ids. Private to the viewer, so
 * signed out there is nothing to ask and nothing hidden.
 */
export function useNotInterestedClaimIds(enabled = true) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  const query = useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.notInterested(accountKey),
    queryFn: ({ signal }) => listNotInterestedClaims(getPrivyIdentityToken, accountKey, signal),
    enabled: enabled && authenticated,
  });
  const ids = React.useMemo(
    () => query.data?.claims.map(claim => claim.claim_entity_id) ?? NO_NOT_INTERESTED_IDS,
    [query.data]
  );
  return { ids, isLoading: query.isLoading };
}

/**
 * Which of the given debates have a processed `final_video`. The space debates endpoint carries
 * recordings but no media artifacts, so readiness can only be answered one debate at a time — pass
 * only already-watchable debates to bound the fan-out. Shares `debateQueryKeys.media` with the
 * player's own lookup, and opens no gateway scope since it's a one-shot check.
 */
export function useProcessedVideoDebateIds(debateIds: string[], enabled: boolean) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();

  // `combine` has to be stable: react-query re-runs it whenever its identity changes, and the
  // result is diffed with `replaceEqualDeep`, which compares arrays structurally but treats every
  // new Set as changed. An inline closure returning a Set therefore hands callers a fresh object
  // each render and defeats their `useMemo`s — hence the callback, and ids as an array.
  const combine = React.useCallback(
    (results: UseQueryResult<DebateMediaResponse>[]) => ({
      processedIds: debateIds.filter((_, index) => hasProcessedVideo(results[index]?.data)),
      isLoading: enabled && results.some(result => result.isPending),
      // A failed lookup is "unknown", not "not ready". It still withholds the debate — nothing
      // should render that can't play — but callers need to tell the two apart, or a geo-chat blip
      // reads to the viewer as "this space has no debates".
      hasError: results.some(result => result.isError),
    }),
    [debateIds, enabled]
  );

  return useQueries({
    queries: debateIds.map(debateId => ({
      ...debateQueryNetworkOptions,
      queryKey: debateQueryKeys.media(debateId),
      // Readiness only moves when the media worker finishes, so don't re-ask on every remount of
      // the feed — that's one request per candidate, up to the list endpoint's 50.
      staleTime: 30_000,
      queryFn: ({ signal }: { signal?: AbortSignal }) =>
        getDebateMedia(
          debateId,
          authenticated ? getPrivyIdentityToken : undefined,
          authenticated ? accountKey : null,
          signal
        ),
      enabled,
    })),
    combine,
  });
}

export function useRequestDebateMediaProcessing(debateId: string) {
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: (request?: DebateMediaProcessRequest) =>
      requestDebateMediaProcessing(debateId, getPrivyIdentityToken, accountKey, request),
    onSuccess: media => {
      queryClient.setQueryData(debateQueryKeys.media(debateId), media);
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.media(debateId) });
    },
  });
}

const momentExportRequestKey = ['debates', 'moment-export-request'] as const;

/**
 * GEO-3925. Asks geo-chat to make the moments files, and shows its answer at once: a queued request
 * comes back `preparing`, which turns the rows to "being made" without waiting for the next read.
 * A refused or failed call changes nothing on screen.
 *
 * The debate id rides the call, not the hook: a pending mutation takes the options of each later
 * render, so an id read from the hook would file debate A's answer under debate B's media once the
 * caller moved on.
 *
 * Callers ask through `requestIfUnavailable`, which asks nothing while a request for that debate is
 * still out or once the cache no longer says `unavailable`. Writing an answer cancels reads in
 * flight, and a cancelled read hands its caller the older `unavailable` it started from, so a read
 * alone can't tell whether to ask.
 */
export function useRequestDebateMomentExport() {
  const queryClient = useQueryClient();
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();

  const mutation = useMutation({
    mutationKey: momentExportRequestKey,
    mutationFn: (debateId: string) =>
      requestDebateMomentExport(
        debateId,
        authenticated ? getPrivyIdentityToken : undefined,
        authenticated ? accountKey : null
      ),
    onSuccess: async (media, debateId) => {
      const queryKey = debateQueryKeys.media(debateId);
      // A read that left before this answer was written would land after it and put back the
      // `unavailable` it saw, which stops the poll. This answer is the newer one.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, media);
    },
  });
  const { mutate } = mutation;

  const requestIfUnavailable = React.useCallback(
    (debateId: string) => {
      const asking = queryClient.isMutating({
        mutationKey: momentExportRequestKey,
        predicate: pending => pending.state.variables === debateId,
      });
      const status = queryClient.getQueryData<DebateMediaResponse>(debateQueryKeys.media(debateId))?.moment_export
        ?.status;
      if (asking > 0 || status !== 'unavailable') return;
      mutate(debateId);
    },
    [queryClient, mutate]
  );

  return { ...mutation, requestIfUnavailable };
}

export function useDebateMediaArtifactUrl() {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  return useMutation({
    mutationFn: ({ debateId, request }: { debateId: string; request: DebateMediaArtifactUrlRequest }) =>
      getDebateMediaArtifactUrl(debateId, request, getPrivyIdentityToken, accountKey),
  });
}

export function useDebateTranscript(
  debateId: string,
  format: TranscriptFormat = 'json',
  enabled = true,
  /** Words and sentences (GEO-3349), which the moments editor snaps and counts speakers with. */
  include: readonly TranscriptInclude[] = []
) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  useDebateGatewayScope({ scope: 'debate', debate_id: debateId }, enabled && authenticated);

  return useQuery({
    ...debateQueryNetworkOptions,
    queryKey: debateQueryKeys.transcript(debateId, format, include),
    queryFn: ({ signal }) =>
      getDebateTranscript(
        debateId,
        format,
        authenticated ? getPrivyIdentityToken : undefined,
        authenticated ? accountKey : null,
        signal,
        include
      ),
    enabled,
  });
}
