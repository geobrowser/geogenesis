'use client';

import * as React from 'react';

import { useAtom } from 'jotai';
import { usePathname, useRouter } from 'next/navigation';

import { debatesErrorMessage } from '~/core/debates/account-setup-copy';
import { isSpaceCallPath } from '~/core/space-calls/routes';
import { useFeatureFlag } from '~/core/state/feature-flags';
import { validateSpaceId } from '~/core/utils/utils';

import { Button } from '~/design-system/button';
import { Upload } from '~/design-system/icons/upload';
import { Spinner } from '~/design-system/spinner';
import { Text } from '~/design-system/text';

import { ScheduledDebateNoticeDialog } from '~/partials/scheduled-debates/scheduled-debate-notice';

import { activeDebate } from './activity-state';
import { type DebateSharePrompt, GeoChatRequestError } from './api';
import { ChallengeAcceptedPrompt } from './challenge-accepted-prompt';
import { useClaimResponseIndexedNotifier } from './claim-response-indexed-notifier';
import { useDebateAttention, useDebatePresence } from './debate-attention';
import { DebateChallengeDialog } from './debate-challenge-dialog';
import { clearEnteringDebate, useEnteringDebateId, useEnteringDebatePending } from './debate-entry-intent';
import { type DebateGatewayPauseReason, useDebateGateway } from './debate-gateway';
import { DebateReadyPrompt, DebateRejoinBar } from './debate-ready-prompt';
import { useDebateRequestAlert } from './debate-request-alert';
import { useDebateRequestReceipts } from './debate-request-receipts';
import { rememberDebateReturnDestination } from './debate-return-navigation';
import { debateRematchPath } from './debate-routes';
import { debateRoomClaimKey, useForeignDebateTabClaim } from './debate-tab-claims';
import {
  useAcceptDebateChallenge,
  useDebateActivity,
  useDebateMedia,
  useDebateSharePrompts,
  useGeoChatAuth,
  useHandleDebateSharePrompt,
  useLeaveDebateRematch,
  useRejectDebateChallenge,
} from './hooks';
import { useMyDebateLobby } from './lobbies/hooks';
import { useLobbyDebateAnalytics } from './lobbies/lobby-analytics';
import { routeIntoDebate } from './lobbies/step-out';
import { useDebateRequests } from './matchmaking/hooks';
import { IncomingRequestPopup } from './matchmaking/incoming-request-popup';
import { useDebatesHub } from './matchmaking/use-debates-hub';
import { useUnexpiredRequests } from './matchmaking/use-request-countdown';
import { OpponentLeftDialog } from './opponent-left-dialog';
import { hasAnsweredRematchJoin, markRematchAnswered, rememberRematchJoinIntent } from './rematch-join-intent';
import { useDebateRoom, useFinishedRoomIds, useUpcomingDebateRooms } from './rooms/hooks';
import { DebateRoomJoinPrompt, type RoomJoinPromptNotice } from './rooms/room-join-prompt';
import { RoomNudgePopup } from './rooms/room-nudge-popup';
import { sameId } from './rooms/room-presence';
import { debateRoomIdFromPath } from './rooms/room-routes';
import { SocialVideoCaptionChoiceRows, useSocialVideoCaptionChoice } from './social-video-caption-choice';
import {
  type PreparedSocialVideo,
  type SocialVideoVariant,
  getPreparedSocialVideoHandoffMethod,
  handoffPreparedSocialVideo,
  isAbortError,
  socialVideoShareData,
} from './social-video-share';
import { useCurrentGeoChatUserId } from './use-current-geo-chat-user-id';
import { useDebateInteractionReporter } from './use-debate-interaction-reporter';
import { useGeoChatAccountRecovery } from './use-geo-chat-account-recovery';
import { useMomentExportOnOpen } from './use-moment-export-on-open';
import { useScrollLock } from './use-scroll-lock';
import { opponentLeftNoticeAtom } from '~/atoms';

/**
 * What to tell the viewer about a paused gateway, given why it paused.
 *
 * One sentence used to cover all six reasons, and it said "reconnecting" for every one of them.
 * That is how GEO-2670 stayed open for two weeks: a client spending its command budget, a page
 * holding more scopes than the server will follow, and an actual dropped socket all produced the
 * same words, so every report had to be re-diagnosed from scratch and two of the causes were not
 * reconnecting at all.
 *
 * `disconnected` and `session` keep the original wording because for those it is true. The rest say
 * what is actually happening, without asking the reader to care that a gateway exists.
 */
function pausedBannerText(reason: DebateGatewayPauseReason | null | undefined) {
  switch (reason) {
    // Our own command budget. It does resume on its own, so the viewer needs to know it is
    // temporary and nothing is broken on their end.
    case 'rate_limited':
      return 'Live debate updates are catching up.';
    // A ceiling, not a fault: the rest of the page is live, and only the claims past the limit are
    // not. Saying "reconnecting" here promised a recovery that was never coming.
    case 'subscription_limit':
      return 'Too many claims on this page to follow live. Some may be out of date.';
    // Needs a deploy. Nothing the viewer or the client can do will change it.
    case 'unsupported':
      return 'Live debate updates are unavailable.';
    case 'error':
      return 'Live debate updates are paused while retrying.';
    default:
      return 'Live debate updates are paused while reconnecting.';
  }
}

/**
 * Console fallback for the banner, now that only `debateDebugging` sees it. Hiding it must not cost
 * the diagnosis GEO-2670 put into it, so every viewer still gets the reason — once per transition,
 * and a recovery is only remembered, not announced.
 */
function useDebateGatewayPauseLog(paused: boolean, reason: DebateGatewayPauseReason | null | undefined) {
  // 'resumed', not null: a mount that was never paused has nothing to report.
  const lastLoggedRef = React.useRef<string>('resumed');

  React.useEffect(() => {
    const state = paused ? (reason ?? 'unknown') : 'resumed';
    if (lastLoggedRef.current === state) return;
    lastLoggedRef.current = state;
    if (paused) console.warn(`[debates] live updates paused (${state}): ${pausedBannerText(reason)}`);
  }, [paused, reason]);
}

/** `/space/{id}/debates/{debateId}` exactly: the debate itself, not its recording or the tab. */
export function isDebatePagePath(pathname: string): boolean {
  const segments = pathname.split(/[?#]/, 1)[0].split('/').filter(Boolean);
  return segments.length === 4 && segments[0] === 'space' && segments[2] === 'debates' && segments[3] !== 'rematches';
}

export function DebateCoordinator() {
  const router = useRouter();
  const pathname = usePathname();

  const [opponentLeftNotice, setOpponentLeftNotice] = useAtom(opponentLeftNoticeAtom);
  const debatesHub = useDebatesHub();
  const debateDebuggingEnabled = useFeatureFlag('debateDebugging');
  const geoChatAuth = useGeoChatAuth();
  // Presence, not attention or visibility: being available to debate has to survive looking at
  // another window *and* having this tab behind a video call (GEO-2849). This is now the
  // connection-backed signal, so it stays true while the tab is merely hidden.
  //
  // The polling gates in `hooks.ts` deliberately did NOT move with it — a hidden tab should stop
  // refetching even though it is still present. Splitting those two is GEO-2842.
  const visiblePresence = useDebatePresence();
  // The strict half of presence. Mounted beside the gateway because it answers the question the
  // gateway's heartbeat cannot: that heartbeat proves a tab exists, this proves someone is in
  // front of it. geo-chat ranks matchmaking by it and never gates on it.
  useDebateInteractionReporter(
    geoChatAuth.ready && geoChatAuth.authenticated,
    geoChatAuth.getPrivyIdentityToken,
    geoChatAuth.accountKey
  );
  // Exactly one tab: visible *and* focused. See the rematch routing effect below.
  const hasAttention = useDebateAttention();
  const activityQuery = useDebateActivity();
  const currentUserId = useCurrentGeoChatUserId();
  const activity = activityQuery.data ?? null;
  useLobbyDebateAnalytics(activity?.debate);
  // Hiding the tab drops presence after a short grace (GEO-3119), but never at the cost of the
  // viewer's own pending things: geo-chat refuses an accept from an offline requester, hides their
  // request from its recipient, and ends a debate-again session whose people went offline. So while
  // the viewer is waiting on a request they sent, or is in a debate or debate-again session, they stay
  // online. They are still not *requestable* while hidden — geo-chat decides that separately.
  const holdsPresence = Boolean(
    activity?.outbound_request ||
    (activity?.challenge?.status === 'pending' && activity.challenge.requester.user_id === currentUserId) ||
    activity?.rematch ||
    activity?.debate
  );
  const debatePresence = visiblePresence || holdsPresence;
  const gateway = useDebateGateway(
    geoChatAuth.ready && geoChatAuth.authenticated,
    geoChatAuth.getPrivyIdentityToken,
    geoChatAuth.accountKey,
    debatePresence
  );
  useDebateGatewayPauseLog(gateway.paused, gateway.pauseReason);
  useGeoChatAccountRecovery();
  useClaimResponseIndexedNotifier(
    geoChatAuth.ready && geoChatAuth.authenticated,
    geoChatAuth.getPrivyIdentityToken,
    geoChatAuth.accountKey
  );
  const debate = activeDebate(activity);
  const reportedChallenge = activity?.challenge?.status === 'pending' ? activity.challenge : null;
  // A challenge expires the way a request does, so the same filter owns both — otherwise the popup
  // keeps prompting for a dead one until activity next refetches.
  const liveChallenges = useUnexpiredRequests(
    React.useMemo(() => (reportedChallenge ? [reportedChallenge] : []), [reportedChallenge])
  );
  const challenge = liveChallenges[0] ?? null;
  const acceptChallenge = useAcceptDebateChallenge();
  const rejectChallenge = useRejectDebateChallenge();
  const challengeError = acceptChallenge.error ?? rejectChallenge.error;
  // "Already in it" has to cover the walk there as well as the arrival. The room is a server
  // segment with no `loading` boundary, so the tab that accepted keeps this page — and this
  // pathname — for the seconds the route takes, while the activity it invalidated on the way out
  // comes straight back reporting the debate.
  const enteringDebateId = useEnteringDebateId();
  // And the same, one step earlier: an accept in flight has no debate id to key on yet, but this tab
  // is just as much on its way in, and its own `debate.state_changed` can arrive before the response
  // does (GEO-2604). Not keyed on `debate` — the point is to cover the window where the id is not
  // known, so it cannot be matched against one.
  const enteringPending = useEnteringDebatePending();
  const atDebate =
    enteringPending ||
    Boolean(debate && (pathname.includes(`/debates/${debate.id}`) || debate.id === enteringDebateId));
  // The rematch page walks the viewer into its own converted debate, and accepting fires a single
  // `debate.rematch_changed` that the gateway turns into *two* refetches — the account's activity
  // and the rematch session — either of which can land first. When activity wins, this coordinator
  // sees a `ready` debate, no rematch, and nobody at it, which is the exact shape it opens the
  // ready prompt for, while the page has not yet learned to redirect. So it opened the dialog on
  // top of a page that was already navigating, and it flashed up and vanished without being touched
  // (GEO-2604).
  //
  // Nothing app-wide belongs over that page: it owns its own routing, and whatever it is about to
  // do is more current than activity is.
  //
  // A room (GEO-2941) is the same surface under a different route, and open for as long as the pair
  // are in it, so nothing app-wide may sit over it either.
  //
  // A lobby (GEO-3131) shares the room's path but is where people wait between debates, so it is
  // neither: requests and challenges accepted there must route out of it. Read from the room view
  // the page already loaded; until it lands, the path counts as a room.
  const roomIdAtPath = debateRoomIdFromPath(pathname);
  const atLobby = useDebateRoom(roomIdAtPath ?? '', false).data?.kind === 'lobby';
  const atRoom = roomIdAtPath !== null && !atLobby;
  const atDebateFlowPage = pathname.includes('/debates/rematches/') || atRoom;
  // Raised on the way out of a debate, picker or room, so it waits until the page has left one:
  // drawn over the exit it flashes there, and closing it in that window loses it.
  const showOpponentLeftNotice = opponentLeftNotice && !atDebateFlowPage && !isDebatePagePath(pathname);
  const activeFlow = Boolean(debate || activity?.rematch || challenge);
  const myLobby = useMyDebateLobby();
  // A step-out to debate is still part of the lobby session, including in other tabs. Wait until
  // the viewer leaves its roster. The path also covers arrival before the room/lobby reads land.
  // Background reads can replace cached "no lobby" membership, so wait for those as well.
  const deferSharePrompts =
    activeFlow ||
    roomIdAtPath !== null ||
    myLobby.isLoading ||
    myLobby.isFetching ||
    Boolean(myLobby.data?.current_lobby_id);
  const sharePromptsQuery = useDebateSharePrompts(Boolean(activity) && !deferSharePrompts);
  // Failed refetches keep cached data; only a successful read may open a new dialog.
  const queriedSharePrompt =
    deferSharePrompts || sharePromptsQuery.isFetching || sharePromptsQuery.isError
      ? null
      : (sharePromptsQuery.data?.prompts[0] ?? null);
  const [retainedSharePrompt, setRetainedSharePrompt] = React.useState<DebateSharePrompt | null>(null);
  const [closedSharePromptId, setClosedSharePromptId] = React.useState<string | null>(null);

  // Only fetch the request list once activity says one exists, so idle sessions stay quiet. "Not
  // now" snoozes a request for this session; it stays in the hub's Requests tab either way.
  const hasIncomingRequests = (activity?.incoming_request_count ?? 0) > 0;
  const requestsQuery = useDebateRequests(hasIncomingRequests && !activeFlow);
  const [snoozedRequestIds, setSnoozedRequestIds] = React.useState<string[]>([]);
  // Expired requests are dropped here too, so the popup can never prompt for a dead request while
  // waiting on the server's `debate.requests_changed` event.
  const incomingRequests = useUnexpiredRequests(requestsQuery.data?.incoming ?? []);
  const promptedRequest =
    activeFlow || !currentUserId
      ? null
      : (incomingRequests.find(request => request.status === 'pending' && !snoozedRequestIds.includes(request.id)) ??
        null);

  React.useEffect(() => {
    const liveIds = new Set(incomingRequests.map(request => request.id));
    setSnoozedRequestIds(current => {
      const next = current.filter(id => liveIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [incomingRequests]);

  // The claimless challenge gets the same treatment: "Not now" only closes the popup, and the
  // challenge keeps its place in the hub's Requests tab until it is answered or expires.
  const [snoozedChallengeId, setSnoozedChallengeId] = React.useState<string | null>(null);
  /*
   * Re-read on every render rather than held in state: the answer lives in module memory so that
   * it survives the walk into the picker, and this is what closes the card as soon as it is given.
   */
  const rematchAnswered = Boolean(activity?.rematch && hasAnsweredRematchJoin(activity.rematch.id));
  const [, setAnsweredRematchTick] = React.useState(0);
  const leaveRematch = useLeaveDebateRematch(activity?.rematch?.id ?? '');
  const [rematchJoinError, setRematchJoinError] = React.useState<string | null>(null);
  const promptedChallenge = challenge && challenge.id !== snoozedChallengeId ? challenge : null;

  // Only the recipient is prompted. `challenge` itself stays live for everyone, since `activeFlow`
  // above reads it to keep other popups from stacking on top of an outstanding challenge.
  const isChallengeRecipient = promptedChallenge?.recipient.user_id === currentUserId;

  React.useEffect(() => {
    if (snoozedChallengeId && challenge?.id !== snoozedChallengeId) setSnoozedChallengeId(null);
  }, [challenge, snoozedChallengeId]);

  // Everything waiting on this viewer's answer, for the tone and the tab title (GEO-3026). Snoozes
  // are ignored on purpose: a snoozed request was already seen, and each id alerts only once.
  const challengeForViewerId = challenge && challenge.recipient.user_id === currentUserId ? challenge.id : null;
  const pendingIncomingIds = React.useMemo(
    () => [
      ...(challengeForViewerId ? [challengeForViewerId] : []),
      ...incomingRequests.filter(request => request.status === 'pending').map(request => request.id),
    ],
    [challengeForViewerId, incomingRequests]
  );
  useDebateRequestAlert(pendingIncomingIds);
  // Whether each of those reached this screen, and whether anyone was there (GEO-3119).
  const pendingIncomingReceipts = React.useMemo(
    () => [
      ...(challengeForViewerId ? [{ kind: 'challenge' as const, id: challengeForViewerId }] : []),
      ...incomingRequests
        .filter(request => request.status === 'pending')
        .map(request => ({ kind: 'claim_request' as const, id: request.id })),
    ],
    [challengeForViewerId, incomingRequests]
  );
  useDebateRequestReceipts(
    geoChatAuth.ready && geoChatAuth.authenticated,
    pendingIncomingReceipts,
    geoChatAuth.getPrivyIdentityToken,
    geoChatAuth.accountKey
  );

  // GEO-2941. Offered, never entered for them. `joinable` is the server's door check, so this
  // cannot offer a room that would refuse the join.
  const upcomingRoomsQuery = useUpcomingDebateRooms(!atRoom);
  const [snoozedRoomIds, setSnoozedRoomIds] = React.useState<string[]>([]);
  const snoozeRoom = (roomId: string) => setSnoozedRoomIds(current => [...current, roomId]);
  // The join banner's Running late or Can't make it, open over the page (GEO-3430).
  const [roomNotice, setRoomNotice] = React.useState<(RoomJoinPromptNotice & { roomId: string }) | null>(null);
  // GEO-3428: while a nudge's popup is up, the join banner waits behind it: one prompt at a time.
  const [nudgeOpen, setNudgeOpen] = React.useState(false);
  const upcomingRooms = React.useMemo(() => upcomingRoomsQuery.data?.rooms ?? [], [upcomingRoomsQuery.data]);
  const finishedRoomIds = useFinishedRoomIds(upcomingRooms, !atRoom);
  // A room whose debate already happened is never offered again. Reminded lobbies ride the same
  // list (GEO-3133).
  const joinableRooms = React.useMemo(
    () => upcomingRooms.filter(room => room.joinable && !finishedRoomIds.has(room.room_id)),
    [finishedRoomIds, upcomingRooms]
  );
  // The sessions rooms have handed out, per the server, so the rematch effect below can tell one
  // from a challenge's on every device. A joinable room with none yet may be about to hand one out.
  const roomSessionIds = React.useMemo(
    () => new Set(upcomingRooms.flatMap(room => (room.rematch_session_id ? [room.rematch_session_id] : []))),
    [upcomingRooms]
  );
  // A lobby never hands out a session.
  const hasRoomAwaitingSession = joinableRooms.some(room => room.kind !== 'lobby' && room.rematch_session_id === null);
  // `undefined` is a geo-chat that predates the field, where no room's session can be identified.
  // Until it deploys, an open room suppresses the push as it did before: a redirect into a room's
  // session is what the ticket bans, and a delayed challenge push is the lesser cost.
  const roomSessionsReported = upcomingRooms.every(room => room.rematch_session_id !== undefined);
  // Only loaded rooms prove a session is not room-owned: every guard below reads vacuously safe on
  // `[]`, so routing on an unloaded list pushes a room's own session into the ordinary picker.
  // A 404 is the exception -- no rooms endpoint means no room can own one.
  const roomsQueryError = upcomingRoomsQuery.error;
  const roomsKnown =
    upcomingRoomsQuery.isSuccess || (roomsQueryError instanceof GeoChatRequestError && roomsQueryError.status === 404);

  const rematchSenderUserId =
    activity?.rematch?.participants.find(participant => participant.participant_slot === 1)?.user_id ?? null;

  const promptedRematchSender =
    hasAttention &&
    activity?.rematch &&
    !activity.rematch.source_debate_id &&
    !rematchAnswered &&
    (activity.rematch.status === 'browsing' || activity.rematch.status === 'request_pending') &&
    !atRoom &&
    !roomSessionIds.has(activity.rematch.id) &&
    roomsKnown &&
    validateSpaceId(activity.rematch.source_space_id) &&
    pathname !== debateRematchPath(activity.rematch) &&
    rematchSenderUserId === currentUserId
      ? activity.rematch
      : null;

  const refetchUpcomingRooms = upcomingRoomsQuery.refetch;
  // One refetch per session before routing on it, and a tick so the effect re-runs even when the
  // refetch changes nothing.
  const checkedSessionRef = React.useRef<string | null>(null);
  const routingToRef = React.useRef<string | null>(null);
  const [roomsChecked, setRoomsChecked] = React.useState(0);
  // `activeFlow` for the same reason every other prompt here carries it: a debate that overruns
  // into the next slot must not get a Join button floating over a recording, one click from
  // leaving it. That is prompt 2's job, and prompt 2 is gated on recording state (GEO-2946).
  const promptedRoom =
    atRoom || activeFlow
      ? null
      : // A booked debate outranks a reminded lobby.
        ([...joinableRooms]
          .sort((a, b) => Number(a.kind === 'lobby') - Number(b.kind === 'lobby'))
          // Not the lobby on screen: a reminded lobby stays listed after it opens.
          .find(
            room => !snoozedRoomIds.includes(room.room_id) && !(roomIdAtPath && sameId(room.room_id, roomIdAtPath))
          ) ?? null);

  React.useEffect(() => {
    const liveIds = new Set(joinableRooms.map(room => room.room_id));
    setSnoozedRoomIds(current => {
      const next = current.filter(id => liveIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [joinableRooms]);

  // How the person who *sent* the request learns it was accepted (GEO-2514): the debate exists
  // already, and this is the only thing that tells them. `atDebate` keeps it off the accepting
  // tab's screen, which is walking into the room and does not need telling.
  //
  // There is no snooze here, unlike the request and challenge popups. Those leave something behind
  // that the other side is not waiting on; this one is a debate with an opponent already in the
  // room, so the only two honest answers are to join or to decline — and declining cancels it for
  // both of them. Dismissing it locally stranded the opponent in the ready screen.
  //
  // The dialog names both sides, so it needs both. Deciding that here rather than letting the
  // dialog render nothing keeps the rejoin bar as the fallback — otherwise a debate reported
  // without its participants would offer no way in at all.
  //
  // Only while it is still `ready`, for the same reason declining cancels: past that point there is
  // nothing to decline. Aborting an `in_progress` debate ends a room the pair is recording in, and
  // aborting a `thanking` one throws away a recording that is finished but not yet published. This
  // coordinator is mounted app-wide, so a second tab opened on any other Geo page would put that
  // button in front of someone mid-debate, in a dialog that covers the page and has no other way
  // out. Everything past `ready` falls through to the rejoin bar, which offers the way in without
  // offering a way to destroy it.
  const describable = (debate?.participants?.length ?? 0) >= 2;
  // GEO-3149. When another of the viewer's tabs already has the room, this tab has nothing to ask:
  // a modal here — with a Decline that cancels the debate for both — would sit in front of whichever
  // tab the viewer next looks at. The rejoin bar offers the same way in without blocking anything.
  const debateOpenInAnotherTab = useForeignDebateTabClaim(debate ? debateRoomClaimKey(debate.id) : null);
  const promptedDebate =
    debate && debate.status === 'ready' && describable && !atDebate && !atDebateFlowPage && !debateOpenInAnotherTab
      ? debate
      : null;

  // Held until a navigation commits, then released. Arriving at the room is the expected end, and
  // `atDebate` carries on from the pathname there. Going anywhere else abandons the walk — holding
  // the intent past that would suppress the prompt and the rejoin bar both, which are the only two
  // ways into an unfinished debate, for the rest of the window. The timeout in the store is the
  // backstop for a push that commits nothing at all.
  const entryPathnameRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!enteringDebateId) {
      entryPathnameRef.current = null;
      return;
    }
    if (pathname.includes(`/debates/${enteringDebateId}`)) {
      clearEnteringDebate(enteringDebateId);
      return;
    }
    if (entryPathnameRef.current === null) {
      entryPathnameRef.current = pathname;
      return;
    }
    if (pathname !== entryPathnameRef.current) clearEnteringDebate(enteringDebateId);
  }, [enteringDebateId, pathname]);

  React.useEffect(() => {
    if (!queriedSharePrompt || retainedSharePrompt || queriedSharePrompt.id === closedSharePromptId) return;
    setRetainedSharePrompt(queriedSharePrompt);
  }, [closedSharePromptId, queriedSharePrompt, retainedSharePrompt]);

  React.useEffect(() => {
    // Re-read pending prompts after the flow: another tab may have handled the retained one.
    if (deferSharePrompts) setRetainedSharePrompt(null);
  }, [deferSharePrompts]);

  React.useEffect(() => {
    if (!activity) return;
    const rematch = activity.rematch;
    if (!rematch) return;
    const sourceDebatePath = rematch.source_debate_id ? `/debates/${rematch.source_debate_id}` : null;
    // A debate-again session is shared across every tab, but only the tab already in the source
    // room owns its recording and transition into the rematch browser. Routing from this app-wide
    // coordinator sent every other open tab into that room, where ownership correctly rejected it.
    // The room handles deciding, recording finalization, browsing, and conversion itself.
    if (sourceDebatePath) return;
    /*
     * A profile challenge waits for its sender to say how they want to join.
     */
    if (
      !rematch.source_debate_id &&
      rematchSenderUserId === currentUserId &&
      !hasAnsweredRematchJoin(rematch.id) &&
      rematch.participants.length >= 2
    )
      return;
    // Past that guard there is no room to hand off from — a session with no source debate comes
    // from the matchmaking hub or a profile challenge, so this coordinator is the only thing that
    // can route the viewer in, and it must. But it runs in *every* tab, and the guard above only
    // covers the source-debate branch: a null `source_debate_id` fell through and pushed every
    // open tab into the picker at once (GEO-2648, and the majority of sessions take this branch).
    //
    // Attention rather than presence is what makes it one tab. Presence is per-document
    // visibility, so several windows report it together; attention additionally requires
    // `document.hasFocus()`, which is true of at most one tab in the browser — the one the viewer
    // is actually looking at, which is the only one that should move under them. Unfocused tabs
    // stay put, and because attention is a subscription this re-runs when one is focused, so
    // whichever tab they turn to still routes in rather than stranding them.
    if (!hasAttention) return;
    // Never out of, or on behalf of, a room (GEO-2941). Keyed on the session itself, so a
    // challenge's rematch still routes normally while a room is open.
    if (atRoom || roomSessionIds.has(rematch.id)) return;
    if (!roomsKnown) return;
    if (!roomSessionsReported && joinableRooms.length > 0) return;
    // A joinable room with no session yet may have just minted this one on a join this tab has
    // not heard about. Ask the server once before moving anyone.
    if (hasRoomAwaitingSession && checkedSessionRef.current !== rematch.id) {
      checkedSessionRef.current = rematch.id;
      void refetchUpcomingRooms().finally(() => setRoomsChecked(tick => tick + 1));
      return;
    }
    if (rematch.status === 'browsing' || rematch.status === 'request_pending') {
      // A room's session carries geo-chat's `debates` sentinel rather than a space, and the
      // rematch route 404s on it. It also proves the session is a room's when no room list can.
      // A challenge's session carries its challenge's real space and still routes.
      if (!validateSpaceId(rematch.source_space_id)) return;
      const path = debateRematchPath(rematch);
      if (pathname !== path && routingToRef.current !== path) {
        rememberDebateReturnDestination();
        routingToRef.current = path;
        routeIntoDebate(() => {
          routingToRef.current = null;
          router.push(path);
        });
      }
    }
    // `hasAttention` is in here on purpose: an unfocused tab returns early above, and this is what
    // re-runs the effect when the viewer turns to a tab, so it routes in then rather than never.
  }, [
    activity,
    atRoom,
    currentUserId,
    hasAttention,
    hasRoomAwaitingSession,
    joinableRooms,
    pathname,
    roomsKnown,
    roomSessionsReported,
    refetchUpcomingRooms,
    rematchSenderUserId,
    roomSessionIds,
    roomsChecked,
    router,
  ]);

  // Hide immediately on entry; the effect clears retention without dismissing anything on the server.
  const visibleSharePrompt = deferSharePrompts
    ? null
    : (retainedSharePrompt ?? (queriedSharePrompt?.id === closedSharePromptId ? null : queriedSharePrompt));

  return (
    <>
      {showOpponentLeftNotice && (
        <OpponentLeftDialog
          onClose={() => setOpponentLeftNotice(false)}
          onFindDebate={() => {
            setOpponentLeftNotice(false);
            debatesHub.open();
          }}
        />
      )}
      {gateway.paused && debateDebuggingEnabled && (
        <div
          role="status"
          aria-live="polite"
          // Exposed in the DOM so a report can name the cause without needing the console. Two
          // weeks of GEO-2670 went into establishing which of six pauses a screenshot meant.
          data-pause-reason={gateway.pauseReason ?? 'unknown'}
          className="pointer-events-none fixed top-3 left-1/2 z-[1400] w-[calc(100%-1.5rem)] max-w-md -translate-x-1/2 rounded-full bg-text px-4 py-2 text-center text-sm text-white shadow-card mobile:w-auto"
        >
          {pausedBannerText(gateway.pauseReason)}
        </div>
      )}
      <RoomNudgePopup
        // Per account: nothing held or seen carries over a sign-out or a switch.
        key={geoChatAuth.accountKey ?? 'signed-out'}
        rooms={joinableRooms}
        // Not over an incoming request or the share prompt, which want an answer of their own.
        // Off on any room page, a lobby's or a space call's too: a live room is not the place.
        // Not over the opponent-left notice either, which goes first: see the request popup below.
        enabled={
          roomIdAtPath === null &&
          !isSpaceCallPath(pathname) &&
          !activeFlow &&
          !promptedRequest &&
          !visibleSharePrompt &&
          !showOpponentLeftNotice
        }
        onOpenChange={setNudgeOpen}
      />
      {promptedRoom && !nudgeOpen && (
        <DebateRoomJoinPrompt
          key={promptedRoom.room_id}
          room={promptedRoom}
          onDismiss={() => snoozeRoom(promptedRoom.room_id)}
          onNotice={notice => setRoomNotice({ ...notice, roomId: promptedRoom.room_id })}
        />
      )}
      {/* Here rather than in the banner: Can't make it drops the room from the list, and the banner
          with it, before the dialog has said it worked. */}
      {roomNotice && (
        <ScheduledDebateNoticeDialog
          key={`${roomNotice.step}:${roomNotice.requestId}`}
          open
          requestId={roomNotice.requestId}
          initialStep={roomNotice.step}
          // Told, the other debater knows something; until then the banner stays (GEO-3430).
          onSent={() => snoozeRoom(roomNotice.roomId)}
          onClose={() => setRoomNotice(null)}
        />
      )}
      {promptedDebate && currentUserId && !activity?.rematch && (
        <DebateReadyPrompt key={promptedDebate.id} debate={promptedDebate} currentUserId={currentUserId} />
      )}
      {debate && !atDebate && !atDebateFlowPage && !promptedDebate && !activity?.rematch && (
        <DebateRejoinBar debate={debate} openInAnotherTab={debateOpenInAnotherTab} />
      )}
      {/* Recipient only: they have a decision to make. The sender's copy waits under Sent in the
          hub's Requests tab, and the rematch routing effect above walks them into the claim picker
          the moment it is accepted. */}
      {promptedRematchSender && currentUserId && (
        <ChallengeAcceptedPrompt
          key={promptedRematchSender.id}
          session={promptedRematchSender}
          currentUserId={currentUserId}
          busy={leaveRematch.isPending}
          error={rematchJoinError}
          onExplore={() => {
            markRematchAnswered(promptedRematchSender.id);
            setAnsweredRematchTick(tick => tick + 1);
            rememberDebateReturnDestination();
            routeIntoDebate(() => router.push(debateRematchPath(promptedRematchSender)));
          }}
          onDecline={() => {
            setRematchJoinError(null);
            leaveRematch.mutate(undefined, {
              onSuccess: () => markRematchAnswered(promptedRematchSender.id),
              onError: error =>
                setRematchJoinError(error instanceof Error ? error.message : 'Could not decline. Try again.'),
            });
          }}
        />
      )}
      {promptedChallenge && isChallengeRecipient && !debate && !activity?.rematch && (
        <DebateChallengeDialog
          challenge={promptedChallenge}
          busy={acceptChallenge.isPending || rejectChallenge.isPending}
          error={challengeError instanceof Error ? debatesErrorMessage(challengeError) : null}
          onAccept={chosen => {
            // Recorded against the session id, which is also what stops the sender's card
            // appearing in front of the person who just answered here.
            acceptChallenge.mutate(promptedChallenge.id, {
              onSuccess: result => {
                if (!result.session) return;
                rememberRematchJoinIntent(result.session.id, { ...chosen, source: 'card' });
              },
            });
          }}
          onReject={() => rejectChallenge.mutate(promptedChallenge.id)}
          onNotNow={() => setSnoozedChallengeId(promptedChallenge.id)}
        />
      )}
      {/* Behind a nudge popup that is being answered (one that is not steps aside for this). Behind
          the opponent-left notice too: it says why the viewer is here, and is one click to close.
          A request mounted under it would sit hidden, and could expire there. */}
      {promptedRequest && currentUserId && !nudgeOpen && !showOpponentLeftNotice && (
        <IncomingRequestPopup
          key={promptedRequest.id}
          request={promptedRequest}
          currentUserId={currentUserId}
          onNotNow={() => setSnoozedRequestIds(current => [...current, promptedRequest.id])}
        />
      )}
      {!promptedRequest && !nudgeOpen && !showOpponentLeftNotice && visibleSharePrompt && (
        <DebateSharePromptDialog
          key={visibleSharePrompt.id}
          prompt={visibleSharePrompt}
          stackCount={sharePromptsQuery.data?.prompts.length ?? 1}
          onClose={() => {
            setClosedSharePromptId(visibleSharePrompt.id);
            setRetainedSharePrompt(null);
          }}
        />
      )}
    </>
  );
}

function DebateSharePromptDialog({
  prompt,
  stackCount,
  onClose,
}: {
  prompt: { id: string; debate_id: string; source_space_id: string; claim: string };
  stackCount: number;
  onClose: () => void;
}) {
  const handlePrompt = useHandleDebateSharePrompt();
  const [shareError, setShareError] = React.useState<string | null>(null);
  const [isSharing, setIsSharing] = React.useState(false);
  const [isUpdatingPrompt, setIsUpdatingPrompt] = React.useState(false);
  const [handoffCompleted, setHandoffCompleted] = React.useState(false);
  const [promptHandled, setPromptHandled] = React.useState(false);
  const [choosingCaptions, setChoosingCaptions] = React.useState(false);
  const sharingRef = React.useRef(false);
  const promptActionRef = React.useRef(false);
  const media = useDebateMedia(prompt.debate_id, true, { pollMomentExport: choosingCaptions });
  // Unlike the share dialog, nothing re-read the media when this step opened. It reads it now, and
  // asks for the moments files in the rare case this debate has none coming (GEO-3925).
  useMomentExportOnOpen(prompt.debate_id, choosingCaptions, media.refetch);

  useScrollLock();

  const closeDialog = () => {
    onClose();
  };
  const finishPrompt = (action: 'shared' | 'dismissed', keepOpen = false) => {
    if (promptActionRef.current) return;
    promptActionRef.current = true;
    setIsUpdatingPrompt(true);
    setShareError(null);
    handlePrompt.mutate(
      { promptId: prompt.id, action },
      {
        onSuccess: () => {
          promptActionRef.current = false;
          setIsUpdatingPrompt(false);
          if (action === 'shared') setPromptHandled(true);
          if (!keepOpen) closeDialog();
        },
        onError: () => {
          promptActionRef.current = false;
          setIsUpdatingPrompt(false);
          setShareError(
            action === 'shared'
              ? "The video was handed off, but Geo couldn't finish updating this prompt. Try again."
              : 'Could not dismiss the share prompt. Try again.'
          );
        },
      }
    );
  };
  const dismiss = () => {
    if (promptHandled) {
      closeDialog();
      return;
    }
    finishPrompt(handoffCompleted ? 'shared' : 'dismissed');
  };
  // Called from the caption row's click, so the system share sheet still has its gesture.
  const shareVideo = async (video: PreparedSocialVideo, variant: SocialVideoVariant) => {
    if (!video.file || !video.downloadUrl) return;
    if (sharingRef.current) return;
    sharingRef.current = true;
    setIsSharing(true);
    setShareError(null);
    try {
      await handoffPreparedSocialVideo({
        debateId: prompt.debate_id,
        title: prompt.claim,
        file: video.file,
        downloadUrl: video.downloadUrl,
        variant,
      });
      setChoosingCaptions(false);
      setHandoffCompleted(true);
      finishPrompt('shared', true);
    } catch (error) {
      if (isAbortError(error)) return;
      setShareError(error instanceof Error ? error.message : 'Could not share the video.');
    } finally {
      sharingRef.current = false;
      setIsSharing(false);
    }
  };
  const captionChoice = useSocialVideoCaptionChoice({
    debateId: prompt.debate_id,
    media: media.data,
    enabled: true,
    includePreview: true,
    handoff: (video, variant) => void shareVideo(video, variant),
    refetchMedia: () => void media.refetch(),
    // A file that finishes after the tap may still download, but must not open the share sheet:
    // browsers refuse that outside a gesture. The ready row then asks for one more tap.
    canHandoffWithoutGesture: video =>
      video.file !== null &&
      getPreparedSocialVideoHandoffMethod(socialVideoShareData({ title: prompt.claim, file: video.file })) ===
        'download',
  });
  const preparedVideo = captionChoice.captioned;
  // Probed with an empty MP4 until the real file arrives: the share capability depends on the
  // file's type, not its bytes, so the button can name the right action before the download ends.
  const handoffMethod = React.useMemo(
    () =>
      getPreparedSocialVideoHandoffMethod(
        socialVideoShareData({
          title: prompt.claim,
          file: preparedVideo.file ?? new File([], 'debate-social.mp4', { type: 'video/mp4' }),
        })
      ),
    [preparedVideo.file, prompt.claim]
  );
  const share = () => {
    if (handoffCompleted) {
      if (promptHandled) closeDialog();
      else finishPrompt('shared', true);
      return;
    }
    setShareError(null);
    setChoosingCaptions(true);
  };
  const shareButtonLabel = isSharing
    ? 'Sharing…'
    : isUpdatingPrompt
      ? 'Finishing…'
      : handoffCompleted
        ? promptHandled
          ? 'Done'
          : 'Finish sharing'
        : handoffMethod === 'native_share'
          ? 'Share video'
          : 'Download video';

  return (
    <div className="fixed inset-0 z-[1300] flex items-center justify-center overflow-y-auto bg-text/55 p-4 backdrop-blur-sm">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="debate-share-title"
        className="relative w-[min(370px,100%)] rounded-lg bg-bg p-5 shadow-card"
      >
        {stackCount > 1 && (
          <span aria-hidden="true" className="absolute inset-x-4 top-4 -bottom-3 -z-10 rounded-xl bg-grey-02" />
        )}
        {stackCount > 2 && (
          <span aria-hidden="true" className="absolute inset-x-7 top-7 -bottom-6 -z-20 rounded-xl bg-grey-03" />
        )}
        <header className="flex items-start justify-between gap-4">
          <h2 id="debate-share-title" className="text-cardEntityTitle">
            Your debate is ready to share!
          </h2>
          <button
            type="button"
            aria-label="Close share prompt"
            onClick={dismiss}
            disabled={isSharing || isUpdatingPrompt || handlePrompt.isPending}
            className="grid size-9 shrink-0 place-items-center rounded-full text-2xl text-grey-04 hover:bg-grey-02"
          >
            ×
          </button>
        </header>

        <div className="relative mx-auto mt-5 aspect-[9/16] w-full max-w-[270px] overflow-hidden rounded-lg bg-text text-white shadow-card">
          {preparedVideo.playbackUrl ? (
            <video
              src={preparedVideo.playbackUrl}
              poster={preparedVideo.previewUrl ?? undefined}
              controls
              playsInline
              preload="metadata"
              aria-label={`Social video for ${prompt.claim}`}
              className="size-full object-contain"
            />
          ) : preparedVideo.previewUrl ? (
            // The preview is extracted from the MP4, so this is the exact social composition.
            <img
              src={preparedVideo.previewUrl}
              alt={`Social video preview for ${prompt.claim}`}
              className="size-full object-cover"
            />
          ) : (
            <div className="grid size-full place-items-center bg-purple px-6 text-center">
              <Text color="white">{preparedVideo.previewFailed ? 'Preview unavailable' : 'Loading preview…'}</Text>
            </div>
          )}
        </div>

        {preparedVideo.status === 'preparing' && (
          <div aria-live="polite" className="mt-4">
            <div className="flex items-center justify-center gap-2 text-center">
              <Spinner />
              <Text>
                Preparing video…
                {preparedVideo.progressPercent !== null ? ` ${preparedVideo.progressPercent}%` : ''}
              </Text>
            </div>
            <div
              role="progressbar"
              aria-label="Preparing social video"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={preparedVideo.progressPercent ?? undefined}
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-grey-02"
            >
              <div
                className={`h-full rounded-full bg-purple transition-[width] ${
                  preparedVideo.progressPercent === null ? 'w-1/3 animate-pulse' : ''
                }`}
                style={
                  preparedVideo.progressPercent === null ? undefined : { width: `${preparedVideo.progressPercent}%` }
                }
              />
            </div>
          </div>
        )}
        {preparedVideo.error && (
          <div className="mt-3 text-center">
            <Text color="red-01">{preparedVideo.error}</Text>
            <Button type="button" variant="secondary" onClick={preparedVideo.retry} className="mt-2 rounded-full">
              Retry preparation
            </Button>
          </div>
        )}
        {shareError && (
          <Text color="red-01" className="mt-3 text-center">
            {shareError}
          </Text>
        )}
        {choosingCaptions ? (
          <div className="mt-5">
            <SocialVideoCaptionChoiceRows
              options={captionChoice.options}
              moments={captionChoice.moments}
              onChoose={captionChoice.choose}
              readyAction={handoffMethod === 'native_share' ? 'share' : 'download'}
              disabled={isSharing || isUpdatingPrompt || handlePrompt.isPending}
            />
            <button
              type="button"
              onClick={() => {
                captionChoice.cancel();
                setChoosingCaptions(false);
              }}
              disabled={isSharing}
              className="mx-auto mt-3 block text-[13px] text-grey-04 transition-colors hover:text-text"
            >
              Back
            </button>
          </div>
        ) : (
          <div className="mt-5 flex justify-center">
            <Button
              type="button"
              onClick={share}
              disabled={isSharing || isUpdatingPrompt || handlePrompt.isPending}
              icon={<Upload />}
              className="gap-2 rounded-full"
            >
              {shareButtonLabel}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
