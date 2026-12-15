'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

import { toSignIn } from '~/core/auth/sign-in-deep-link';
import { GeoChatRequestError } from '~/core/debates/api';
import type { DebateRoomView } from '~/core/debates/api';
import { isGeoChatDebateId } from '~/core/debates/debate-removal';
import { toDebatesPanel } from '~/core/debates/debates-panel-deep-link';
import { useGeoChatAuth } from '~/core/debates/hooks';
import { LOBBY_LINK_VIA } from '~/core/debates/lobbies/lobby-analytics';
import { useDebateLobbyGuestView } from '~/core/debates/lobbies/lobby-guest-hooks';
import { DebateLobbyPage } from '~/core/debates/lobbies/lobby-page';
import {
  type DebateAnalyticsAttributes,
  debateActionAnalyticsAttributes,
} from '~/core/debates/matchmaking/hub-analytics';
import { useGeoChatUserSummaries } from '~/core/debates/matchmaking/use-geo-chat-user-summaries';
import {
  useDebateRoom,
  useDebateRoomPresence,
  useDebateStatus,
  useRoomPresence,
  useRoomSession,
} from '~/core/debates/rooms/hooks';
import {
  roomAccessDenialFor,
  roomAccessDenialForStatus,
  toRoomAccess,
} from '~/core/debates/rooms/room-access-deep-link';
import { DebateRoomProvider } from '~/core/debates/rooms/room-context';
import {
  ROOM_CANT_MAKE_IT,
  ROOM_JOIN_REFUSED,
  ROOM_NOT_YET_OPEN,
  ROOM_NO_ACCESS,
} from '~/core/debates/rooms/room-copy';
import { opponentName } from '~/core/debates/rooms/room-opponent';
import { noticeFrom, roomPerson, sameId } from '~/core/debates/rooms/room-presence';
import { debateRoomPath } from '~/core/debates/rooms/room-routes';
import { useCurrentGeoChatUserId } from '~/core/debates/use-current-geo-chat-user-id';
import { IS_DEBATES_APP } from '~/core/environment/app-variant';
import { uuidToHex } from '~/core/id/normalize';
import { useSpaceCallRedirect } from '~/core/space-calls/space-call-page';
import { NavUtils } from '~/core/utils/utils';

import { Spinner } from '~/design-system/spinner';
import { Text } from '~/design-system/text';

import { DebateRematchPageClient } from '../../space/[id]/(space)/debates/rematches/[sessionId]/rematch-page-client';

/**
 * A debate room (GEO-2941): the debate-again picker with an indicator over it, so a wrapper rather
 * than a screen. Nothing here ejects anyone — `scheduled_end_at` is never read.
 */
export function DebateRoomPageClient({ roomId }: { roomId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const roomQuery = useDebateRoom(roomId);
  const room = roomQuery.data ?? null;
  // A lobby answers `not_a_participant` here, so it is never a denial.
  const isLobby = room?.kind === 'lobby';

  // Refusals arrive in the body, not the status: a stranger gets a 200 saying `not_a_participant`.
  // Only a room that does not exist is an HTTP error.
  // Read the body's own verdict first, and consult the transport only when there is no room to go
  // on. React Query keeps the last payload through a failed refetch, and `retry: false` means one
  // 404 on one 3s poll would otherwise redirect everyone currently sitting in the room.
  // GEO-3427: the other debater said they can't make it, which is what closed the room. The person
  // waiting in it is told that here, with what they wrote, rather than sent to a generic "closed".
  const withdrawal = withdrawalOf(room);

  const denial =
    isLobby || withdrawal
      ? null
      : room
        ? roomAccessDenialFor(room.access)
        : roomQuery.error instanceof GeoChatRequestError
          ? roomAccessDenialForStatus(roomQuery.error.status)
          : null;

  const missingRoomId = room ? null : roomId;
  React.useEffect(() => {
    if (!denial) return;
    // `replace`, so the back button does not walk them into the refusal again.
    router.replace(withLinkedDebate(toRoomAccess(denial), missingRoomId));
  }, [denial, missingRoomId, router]);

  const admitted = room?.access.status === 'admitted';
  const { rejoin, refusal: joinRefusal } = useRoomPresence(roomId, admitted, room?.starts_at ?? null);
  const presence = useDebateRoomPresence(room);
  const { ready, authenticated } = useGeoChatAuth();
  // Signed out, the room's kind is unknown; the guest view answers for a lobby (GEO-3129), and is
  // kept through sign-in so the lobby page stays mounted until the member read says the same.
  const signedOut = ready && !authenticated;
  const guestView = useDebateLobbyGuestView(roomId, { enabled: signedOut });
  const knownLobby = isLobby || guestView.data !== undefined;
  // A space call (GEO-3419) answers as a lobby; it has its own page under its space.
  const toCall = useSpaceCallRedirect(roomId, knownLobby);
  // Debates app, signed out: a version 7 id that isn't a lobby or call is a debate, never a room.
  const debateNotRoom =
    IS_DEBATES_APP &&
    signedOut &&
    isGeoChatDebateId(roomId) &&
    guestView.error instanceof GeoChatRequestError &&
    guestView.error.status === 404;
  React.useEffect(() => {
    if (debateNotRoom) router.replace(`/explore?entry=${uuidToHex(roomId)}`);
  }, [debateNotRoom, roomId, router]);

  // A room whose debate is over would otherwise mount the picker, flash its claims and redirect
  // into the finished debate. Decided on the debate's own status: a session converts on acceptance,
  // while the debate is still to happen. A conversion this visit saw is the handoff, left alone.
  const sessionId = room?.rematch_session_id ?? null;
  const sessionQuery = useRoomSession(sessionId);
  const session = sessionQuery.data ?? null;
  const [liveFor, setLiveFor] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (sessionId && session && session.status !== 'converted') setLiveFor(sessionId);
  }, [session, sessionId]);
  const convertedDebateId =
    session?.status === 'converted' && liveFor !== sessionId ? session.converted_debate_id : null;
  const debateStatusQuery = useDebateStatus(convertedDebateId);
  const debateFinished = debateStatusQuery.data === 'complete' || debateStatusQuery.data === 'cancelled';

  // Nothing renders for someone not in this room: not a degraded room, and not a 404 — the link is
  // valid, they are just not in this one.
  if (denial) return null;

  if (withdrawal) return <RoomWithdrawn {...withdrawal} />;

  // GEO-3131. A lobby's room view is only its kind; the lobby page reads the rest, signed out too.
  // A lobby link opens for everyone, including a brand-new account (GEO-3270).
  if (toCall) return null;
  if (knownLobby) return <DebateLobbyPage key={roomId} lobbyId={roomId} />;

  // A room link is pasted into a calendar invite, so the person opening it is often signed out.
  // The room cannot say who they are, and an error card is a dead end.
  if (signedOut) {
    if ((guestView.isPending && guestView.fetchStatus !== 'idle') || debateNotRoom) {
      return <RoomNotice busy>Opening…</RoomNotice>;
    }
    const lobbyLink = searchParams?.get('via') === LOBBY_LINK_VIA;
    return (
      <RoomNotice
        action={{
          href: toSignIn({ pathname: debateRoomPath(roomId), via: lobbyLink ? LOBBY_LINK_VIA : 'room' }),
          label: 'Sign in',
          analytics: debateActionAnalyticsAttributes('room', 'Notice sign in'),
        }}
      >
        {lobbyLink ? 'Sign in to join the lobby.' : 'Sign in to join your debate.'}
      </RoomNotice>
    );
  }

  // geo-chat turned the join away because either debater is in another open session (geo-chat#383).
  // The room reads as admitted, so this has to come before the picker it would otherwise mount.
  if (joinRefusal) {
    return (
      <RoomNotice
        stacked
        action={{
          href: toDebatesPanel({ tab: 'requests' }),
          label: ROOM_JOIN_REFUSED.action,
          analytics: debateActionAnalyticsAttributes('room', 'Notice open session'),
        }}
      >
        {joinRefusal}
      </RoomNotice>
    );
  }

  if (!room) {
    return roomQuery.isError ? (
      <RoomNotice>Could not open this debate room.</RoomNotice>
    ) : (
      <RoomNotice busy>Opening your debate room…</RoomNotice>
    );
  }

  // On the list, door still locked. The server refuses the join until `opens_at`, so this says when
  // rather than bouncing someone who is merely early.
  if (room.access.status === 'not_yet_open') {
    return (
      <RoomNotice
        action={{
          href: NavUtils.toExplore(),
          label: ROOM_NOT_YET_OPEN.explore,
          analytics: debateActionAnalyticsAttributes('room', 'Notice not yet open explore'),
        }}
        stacked
      >
        {ROOM_NOT_YET_OPEN.message(formatTime(room.access.opens_at), leadMinutes(room.starts_at, room.access.opens_at))}
      </RoomNotice>
    );
  }

  // Created on first join, so it trails admission by a round trip rather than being absent.
  // Waiting only while a read is in flight: a failed one falls through to the picker, as before.
  if (!room.rematch_session_id || sessionQuery.isLoading || debateStatusQuery.isLoading) {
    return <RoomNotice busy>Getting your claims ready…</RoomNotice>;
  }

  if (debateFinished) {
    return (
      <RoomNotice
        action={{
          href: NavUtils.toExplore(),
          label: 'Find a debate',
          analytics: debateActionAnalyticsAttributes('room', 'Notice find a debate'),
        }}
      >
        {ROOM_NO_ACCESS.ended}
      </RoomNotice>
    );
  }

  return (
    <DebateRoomProvider roomId={roomId} presence={presence} rejoin={rejoin} room={room}>
      <DebateRematchPageClient sessionId={room.rematch_session_id} />
    </DebateRoomProvider>
  );
}

/**
 * geo-chat has no such room. In the debates app a version 7 id may be a debate `debateLinkPath` could
 * not identify, so Explore is asked to open on it; it ignores an id it can't find.
 */
function withLinkedDebate(href: string, missingRoomId: string | null): string {
  return IS_DEBATES_APP && missingRoomId && isGeoChatDebateId(missingRoomId)
    ? `${href}&entry=${uuidToHex(missingRoomId)}`
    : href;
}

/**
 * Why this room closed, when that is news to say in it (GEO-3427): a debater's Can't make it, which
 * closes it `cancelled` or `rescheduled`, or any move to a new time, which is not "finished" though
 * the room is gone. `null` for every other room, which gets the ordinary closed page.
 */
function withdrawalOf(room: DebateRoomView | null) {
  if (room?.access.status !== 'closed') return null;
  const { reason } = room.access;
  if (reason === 'rescheduled') return { reason, room };
  if (reason !== 'cancelled') return null;
  return (room.notices ?? []).some(notice => notice.kind === 'cant_make_it') ? { reason, room } : null;
}

/** What the person left in the room is told, naming the one who withdrew and what they wrote. */
function RoomWithdrawn({ reason, room }: { reason: 'cancelled' | 'rescheduled'; room: DebateRoomView }) {
  const router = useRouter();
  const viewerId = useCurrentGeoChatUserId();
  const otherId = viewerId ? (room.participants.find(userId => !sameId(userId, viewerId)) ?? null) : null;
  // The other debater's. Someone reading the room they called off themselves, from a second tab
  // say, gets the ordinary closed-room page.
  const notice = noticeFrom(room.notices, otherId, 'cant_make_it');
  const people = React.useMemo(() => (notice ? [roomPerson(room, notice.user_id)] : []), [notice, room]);
  const person = useGeoChatUserSummaries(people, notice !== null)[0] ?? null;
  const rescheduled = reason === 'rescheduled';
  // Called off by the viewer themselves, from a second tab say: the ordinary closed page. A move
  // without a Can't make it is said to both of them below instead.
  const own = viewerId !== null && notice === null && !rescheduled;

  React.useEffect(() => {
    if (!own) return;
    const denial = roomAccessDenialFor(room.access);
    if (denial) router.replace(toRoomAccess(denial));
  }, [room.access, own, router]);

  if (viewerId === null) return <RoomNotice busy>Opening your debate room…</RoomNotice>;
  const seeNewTime = {
    href: toDebatesPanel({ tab: 'requests' }),
    label: ROOM_CANT_MAKE_IT.seeNewTime,
    analytics: debateActionAnalyticsAttributes('room', 'Notice see the new time'),
  };
  if (!notice) {
    return own ? null : (
      <RoomNotice stacked action={seeNewTime}>
        {ROOM_CANT_MAKE_IT.moved}
      </RoomNotice>
    );
  }
  const name = opponentName(person);
  return (
    <RoomNotice
      stacked
      action={
        rescheduled
          ? seeNewTime
          : {
              href: toDebatesPanel({ tab: 'people' }),
              label: ROOM_CANT_MAKE_IT.findSomeone,
              analytics: debateActionAnalyticsAttributes('room', 'Notice find someone else'),
            }
      }
    >
      {rescheduled ? ROOM_CANT_MAKE_IT.rescheduled(name) : ROOM_CANT_MAKE_IT.cancelled(name)}
      {notice.note && (
        <>
          <br />“{notice.note}”
        </>
      )}
    </RoomNotice>
  );
}

/**
 * `opens_at` has no lower bound — a room booked for next week is `not_yet_open` all week — so the
 * date is only dropped when it is today.
 */
function formatTime(iso: string) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'the scheduled time';

  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const today = new Date();
  const sameDay =
    at.getFullYear() === today.getFullYear() && at.getMonth() === today.getMonth() && at.getDate() === today.getDate();

  return sameDay ? time : `${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`;
}

/** How long before the start the door unlocks, or `null` when the room's times do not say. */
function leadMinutes(startsAt: string, opensAt: string) {
  const minutes = Math.round((new Date(startsAt).getTime() - new Date(opensAt).getTime()) / 60_000);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
}

function RoomNotice({
  children,
  busy = false,
  action,
  stacked = false,
}: {
  children: React.ReactNode;
  busy?: boolean;
  /** `analytics` names the click, since a link's text never reaches the warehouse. */
  action?: { href: string; label: string; analytics: DebateAnalyticsAttributes };
  /** Puts the action under the message rather than beside it, for a message long enough to wrap. */
  stacked?: boolean;
}) {
  return (
    <div className="flex min-h-[calc(100dvh-2.75rem)] items-center justify-center px-5 py-8" role="status">
      <div
        className={cx(
          'flex gap-3 rounded-lg border border-grey-02 bg-white px-5 py-4 shadow-light',
          stacked ? 'max-w-sm flex-col items-center text-center' : 'items-center'
        )}
      >
        {busy && <Spinner />}
        <Text color="grey-04">{children}</Text>
        {action && (
          <Link
            href={action.href}
            {...action.analytics}
            className="shrink-0 rounded-full bg-text px-3 py-1.5 text-metadata text-white"
          >
            {action.label}
          </Link>
        )}
      </div>
    </div>
  );
}
