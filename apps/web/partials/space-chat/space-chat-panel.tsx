'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import type { GeoChatRequestError } from '~/core/debates/api';
import { useGeoChatAuth } from '~/core/debates/hooks';
import { useAccessControl } from '~/core/hooks/use-access-control';
import { useIsMobileLayout } from '~/core/hooks/use-is-mobile-layout';
import { useJoinSpace } from '~/core/hooks/use-join-space';
import { useIsMembershipPending } from '~/core/hooks/use-pending-memberships';
import { usePrivySignIn } from '~/core/hooks/use-privy-sign-in';
import { useSpace } from '~/core/hooks/use-space';
import { useSpaceCalls } from '~/core/space-calls/hooks';
import { callDateLabel } from '~/core/space-calls/series/format';
import { useSpacePastCalls } from '~/core/space-calls/series/past-calls';
import type { SpaceChatMessage, SpaceChatRoom, SpaceChatThreadTarget } from '~/core/space-chat/api';
import { useMarkChannelRead, useMarkThreadRead } from '~/core/space-chat/channel-hooks';
import { GENERAL_CHANNEL, channelName, postPolicy } from '~/core/space-chat/channels';
import {
  SPACE_CHAT_ERROR_COPY,
  isSlowModeError,
  retryAfterSeconds,
  spaceChatErrorMessage,
} from '~/core/space-chat/errors';
import {
  type SpaceChatSendTarget,
  useChatViewer,
  useSpaceChatAuth,
  useSpaceChatRoom,
  useSpaceChatRooms,
} from '~/core/space-chat/hooks';
import { mentionedIds } from '~/core/space-chat/mentions';
import { type ChatPerson, unknownPerson, useChatPeople, useSpaceChatParticipants } from '~/core/space-chat/people';
import { spaceChatMessagePath, spaceChatTabPath } from '~/core/space-chat/routes';
import {
  type PendingSpaceChatMessage,
  type SpaceChatState,
  listedMessages,
  sameMessageId,
  shownReactions,
  threadOf,
  threadReplies,
} from '~/core/space-chat/state';
import { type ChatViewer, isViewerId, viewerPersonId } from '~/core/space-chat/viewer';
import { normId } from '~/core/utils/norm-id';

import { CloseSmall } from '~/design-system/icons/close-small';

import { CallMessageCard } from './call-message-card';
import { CommentIcon } from './chat-icons';
import { SPACE_CHAT_VIEW_COPY, SpaceChatView } from './space-chat-view';
import type { ChatViewAuthor, ChatViewComposer, ChatViewMessage } from './types';

export const SPACE_CHAT_COPY = {
  label: 'Space chat',
  title: 'Chat',
  /** The member room's access, as geo-chat grants it. */
  access: 'Everyone can read. Members can post.',
  alsoPostsTo: 'Also posts to',
  empty: 'No messages yet. Say hello.',
  signedOut: (spaceName: string | null) => `Log in and join ${spaceName ?? 'this space'} to chat.`,
  nonMember: (spaceName: string | null) => `Members of ${spaceName ?? 'this space'} can post here. Anyone can read.`,
  /** Signed in while geo-chat is still setting the account up. */
  settingUp: 'Your account is still being set up. You can post once it’s ready.',
  /** A member geo-chat hasn't caught up with yet. */
  joining: 'You’re a member now. Posting opens within a few minutes.',
  unavailable: 'Chat isn’t available for this space.',
  emptyChannel: (name: string) => `No messages in #${name} yet. Say hello.`,
  repliesOnly: (name: string) => `Editors post in # ${name}. Members can reply to a message.`,
  archived: 'This channel is archived. You can read it, but no one can post.',
  threadIn: (name: string) => `# ${name}`,
  emptyThread: 'No replies yet.',
  replyInThread: 'Reply…',
  replyInCallThread: 'Message the call thread',
  callLive: 'live',
  callCancelled: 'cancelled',
  threadGone: 'That message is gone.',
  emptyCall: 'No messages in this call yet. Say hello.',
  messageCall: 'Message the call',
  callGone: 'Chat isn’t available for this call.',
  /** A geo-chat without call chat: the list shows, and posting there would land outside the call. */
  callReadOnly: 'Call chat isn’t available right now. You can post in',
  signedOutAnyone: 'Log in to chat.',
  /** Well under geo-chat's 16 KiB body limit; a chat line, not a document. */
  maxLength: 4000,
} as const;

/**
 * A space's member-room chat (GEO-3422), on its Chat tab and in its calls. A known `roomId` starts
 * the history read early; the room list still decides who may post.
 */
export function SpaceChatPanel({
  spaceId,
  roomId: knownRoomId = null,
  channel = null,
  title = SPACE_CHAT_COPY.title,
  subtitle = SPACE_CHAT_COPY.access,
  actions,
  onArrival,
  openMessageId = null,
  onOpenThread,
  onThreadRoom,
  callId = null,
  shown = true,
  fillPeople,
  className,
}: {
  spaceId: string;
  roomId?: string | null;
  /** A channel from the room list (GEO-3818); #general when absent. */
  channel?: SpaceChatRoom | null;
  title?: React.ReactNode;
  /** The header's second line; the room's access by default. */
  subtitle?: React.ReactNode;
  /** Header controls after the people. */
  actions?: React.ReactNode;
  /** Called when someone else's message arrives after the first load. */
  onArrival?: () => void;
  /** The thread open beside the list, by its root or any reply in it (GEO-3885). */
  openMessageId?: string | null;
  /** Opens a message's thread, or closes it with `null`. Without it the list draws no threads. */
  onOpenThread?: (messageId: string | null) => void;
  /** The open message belongs to another channel. */
  onThreadRoom?: (roomId: string) => void;
  /** Shows this call's chat alone, in place of the room's list. */
  callId?: string | null;
  /** Whether the panel can be seen: false while mounted on a tab that is not open. */
  shown?: boolean;
  /** Fills a quiet channel's header faces. */
  fillPeople?: readonly ChatPerson[];
  className?: string;
}) {
  const { ready: authReady, authenticated } = useGeoChatAuth();
  const { settingUp } = useSpaceChatAuth();
  const viewer = useChatViewer();
  const rooms = useSpaceChatRooms(spaceId, true);
  const row = channel ?? rooms.memberRoom;
  // The room's own rules (replies-only, slow mode, archived), on the Chat tab and in calls alike. A
  // geo-chat without channels sends none of them, and `can_reply` falls back to `can_post`.
  const rules = row;
  const mayWrite = row?.can_post === true || rules?.can_reply === true;
  const blocked = row?.blocked === true;
  // A blocked viewer's rights aren't waiting on geo-chat's member sync.
  const membership = useChatMembership(spaceId, mayWrite || blocked, settingUp, rooms.refetch);
  const room = React.useMemo(
    () => row ?? (knownRoomId ? { id: knownRoomId, space_id: spaceId, kind: 'member' as const } : null),
    [knownRoomId, row, spaceId]
  );
  // Slow mode: an editor is exempt; anyone else waits after each send, or as long as a refusal says.
  const [cooldownUntil, setCooldownUntil] = React.useState<number | null>(null);
  const slowed = rules?.slow_mode === true && rules.can_moderate !== true;
  const onSent = React.useCallback(() => {
    if (slowed) setCooldownUntil(Date.now() + SLOW_MODE_MS);
  }, [slowed]);
  const target = React.useMemo<SpaceChatThreadTarget | null>(
    () =>
      callId
        ? { kind: 'call', callId }
        : openMessageId && onOpenThread
          ? { kind: 'message', messageId: openMessageId }
          : null,
    [callId, onOpenThread, openMessageId]
  );
  const chat = useSpaceChatRoom(room, room !== null, { onSent, thread: target, listWanted: !callId });
  const { state, thread } = chat;
  const callMissing = callId !== null && thread?.status === 'unsupported';
  const callMode = callId !== null && !callMissing;
  const send = React.useCallback(
    async (body: string, replyTo: string | null, to: SpaceChatSendTarget) => {
      try {
        await chat.send(body, replyTo, to);
      } catch (error) {
        if (isSlowModeError(error)) {
          setCooldownUntil(Date.now() + retryAfterSeconds(error as GeoChatRequestError) * 1000);
        }
        throw error;
      }
    },
    [chat]
  );
  const listed = React.useMemo(() => listedMessages(state), [state]);
  const threadRootId = thread?.rootId ?? null;
  const replies = React.useMemo(() => threadReplies(state, threadRootId), [state, threadRootId]);
  const drawn = callMode ? replies : listed;
  const newestId = listed[0]?.id ?? null;
  const threaded = state?.threaded === true && onOpenThread !== undefined && !callId;
  const threadOpen = threaded || (target !== null && (state === undefined || state.partial === true));
  const pane = !callId && target !== null && thread && thread.status !== 'unsupported' && threadOpen ? thread : null;
  const narrow = useIsMobileLayout();
  // What can be seen now: a narrow screen's open thread covers the list.
  const onScreen = { list: shown && !(pane && narrow), thread: shown && (callMode || pane !== null) };
  useMarkChannelRead(channel, newestId, channel !== null && onScreen.list);
  const newestReplyId = thread?.status === 'ready' ? (replies[0]?.id ?? null) : null;
  useMarkThreadRead(threadRootId, newestReplyId, onScreen.thread);
  const participants = useSpaceChatParticipants(spaceId, true);

  const selfId = viewerPersonId(viewer);
  const ids = React.useMemo(() => personIds(chat.state, selfId), [chat.state, selfId]);
  const people = useChatPeople(ids, participants);
  const self = React.useMemo(
    () => (selfId ? (people.get(normId(selfId)) ?? unknownPerson(selfId)) : null),
    [people, selfId]
  );
  const draw = React.useMemo(() => messageDrawer(state, people, self, viewer), [people, self, state, viewer]);
  // A call's chat, or a call's thread on the Chat tab, pills its hosts.
  const rootCallId = threadRootId
    ? (state?.messages.find(message => sameMessageId(message.id, threadRootId))?.call?.call_id ?? null)
    : null;
  const hostSpaces = useCallHostSpaces(spaceId, callId ?? rootCallId);
  const messages = React.useMemo(
    () =>
      draw(
        drawn,
        callMode
          ? entry => Boolean(entry.call_id && callId && sameMessageId(entry.call_id, callId))
          : entry => !entry.call_id && !entry.thread_root_id,
        callMode ? threadRootId : null,
        callMode ? hostSpaces : undefined
      ),
    [callId, callMode, draw, drawn, hostSpaces, threadRootId]
  );
  const threadMessages = React.useMemo(
    () =>
      draw(
        replies,
        entry => Boolean(entry.thread_root_id && threadRootId && sameMessageId(entry.thread_root_id, threadRootId)),
        threadRootId,
        hostSpaces
      ),
    [draw, hostSpaces, replies, threadRootId]
  );
  const threadRoot = React.useMemo(() => {
    const root = threadRootId ? state?.messages.find(message => sameMessageId(message.id, threadRootId)) : undefined;
    return root ? (draw([root], () => false, null)[0] ?? null) : null;
  }, [draw, state, threadRootId]);
  const recentAuthors = React.useMemo(() => {
    const recent = recentPeople(drawn, people);
    // A quiet channel's faces fill from the space's people, editors first.
    if (!fillPeople || recent.length >= HEADER_FILL) return recent;
    const shown = new Set(recent.map(person => person.id));
    return [...recent, ...fillPeople.filter(person => !shown.has(person.id))].slice(0, HEADER_FILL);
  }, [drawn, fillPeople, people]);
  const drawnLoaded = callMode ? thread?.status === 'ready' : chat.status === 'ready';
  useArrivals(drawn, drawnLoaded, JSON.stringify([room?.id, callMode ? callId : null]), viewer, onArrival);

  const threadRoomId = callId ? null : (thread?.roomId ?? null);
  const roomId = room?.id ?? null;
  React.useEffect(() => {
    if (threadRoomId && roomId && !sameMessageId(threadRoomId, roomId)) onThreadRoom?.(threadRoomId);
  }, [onThreadRoom, roomId, threadRoomId]);
  const signIn = usePrivySignIn(undefined, {
    analytics: {
      component: 'space_chat',
      target_type: 'space',
      target_id: spaceId,
      auth_control: 'space_chat_log_in',
      auth_intent: 'space_chat',
      auth_continuation: 'repeat',
    },
  });
  const mentionName = React.useCallback((personId: string) => people.get(normId(personId))?.name ?? null, [people]);

  if (rooms.data?.supported === false) {
    return <p className="px-4 py-8 text-center text-metadata text-grey-04">{SPACE_CHAT_COPY.unavailable}</p>;
  }

  // An account geo-chat is still setting up reads the public way and writes nothing.
  const archived = rules?.archived === true;
  const writer = authenticated && !settingUp && !archived && !blocked;
  const canPost = writer && row?.can_post === true;
  // Replying and reacting: `can_reply` from a geo-chat with channels, else the same as posting.
  const canReply = writer && (rules?.can_reply ?? rules?.can_post) === true;
  // Why the viewer can't write at all, wherever the composer is.
  const shut = blocked ? SPACE_CHAT_ERROR_COPY.blocked : archived ? SPACE_CHAT_COPY.archived : null;
  // Named copy (placeholder, empty line) is the Chat tab's; the in-call chat keeps its own.
  const name = channel ? channelName(channel) : null;
  const ruleName = rules ? channelName(rules) : null;
  const postComposer = {
    kind: 'post' as const,
    onSend: (body: string, replyTo: string | null) => send(body, replyTo, { kind: 'room' }),
    maxLength: SPACE_CHAT_COPY.maxLength,
    mentionCandidates: participants,
    cooldownUntil: slowed ? cooldownUntil : null,
    ...(name ? { placeholder: `Message #${name}` } : {}),
  };
  const composer: ChatViewComposer = shut
    ? { kind: 'closed', reason: shut }
    : callMode
      ? thread?.status === 'gone'
        ? { kind: 'closed', reason: SPACE_CHAT_COPY.callGone }
        : thread?.status !== 'ready'
          ? { kind: 'none' }
          : canReply
            ? {
                ...postComposer,
                placeholder: SPACE_CHAT_COPY.messageCall,
                onSend: (body, replyTo) => send(body, replyTo, { kind: 'call', callId: callId! }),
              }
            : composerWithoutPosting()
      : callMissing
        ? {
            kind: 'closed',
            reason: (
              <>
                {SPACE_CHAT_COPY.callReadOnly}{' '}
                <Link href={spaceChatTabPath(spaceId)} className="text-text underline">
                  {ALSO_POSTS_TO_CHANNEL}
                </Link>
                .
              </>
            ),
          }
        : canPost
          ? postComposer
          : canReply && ruleName
            ? { ...postComposer, repliesOnly: SPACE_CHAT_COPY.repliesOnly(ruleName) }
            : composerWithoutPosting();
  function composerWithoutPosting(): ChatViewComposer {
    return !authReady
      ? { kind: 'none' }
      : settingUp
        ? { kind: 'closed', reason: SPACE_CHAT_COPY.settingUp }
        : !authenticated
          ? {
              kind: 'sign_in',
              label:
                rules && postPolicy(rules) === 'everyone_signed_in'
                  ? SPACE_CHAT_COPY.signedOutAnyone
                  : SPACE_CHAT_COPY.signedOut(membership.spaceName),
              onSignIn: () => void signIn(),
            }
          : !row || membership.access.isLoading
            ? { kind: 'none' }
            : membership.access.isMember || membership.access.isEditor
              ? { kind: 'closed', reason: SPACE_CHAT_COPY.joining }
              : {
                  kind: 'join',
                  label: SPACE_CHAT_COPY.nonMember(membership.spaceName),
                  state: membership.state,
                  onJoin: membership.join,
                };
  }

  const threadComposer: ChatViewComposer = shut
    ? { kind: 'closed', reason: shut }
    : pane?.status !== 'ready' || !threadRootId
      ? { kind: 'none' }
      : canReply
        ? {
            ...postComposer,
            placeholder: threadRoot?.call ? SPACE_CHAT_COPY.replyInCallThread : SPACE_CHAT_COPY.replyInThread,
            onSend: (body, replyTo) => send(body, replyTo, { kind: 'thread', rootId: threadRootId }),
          }
        : composerWithoutPosting();
  const shared = {
    viewer,
    // geo-chat gates edits, own deletes and reactions on the right to reply (GEO-3818).
    onEdit: canReply ? chat.edit : undefined,
    onDelete: writer ? chat.remove : undefined,
    canDeleteOwn: canReply,
    canDeleteAny: writer && row?.can_moderate === true,
    onReact: canReply ? chat.react : undefined,
    canReply,
    mentionName,
    errorMessage: spaceChatErrorMessage,
    renderCall: (message: ChatViewMessage, threadLine: React.ReactNode) =>
      message.call ? (
        <CallMessageCard spaceId={spaceId} call={message.call} threadLine={threadLine} createdAt={message.createdAt} />
      ) : null,
  };
  const listStatus = callMode ? (thread?.status ?? 'loading') : chat.status;
  const list = (
    <SpaceChatView
      {...shared}
      className={
        pane
          ? // Under the thread, still laid out, so closing it finds the list where it was.
            'min-h-0 min-w-0 flex-1 lg:invisible lg:absolute lg:inset-0'
          : onOpenThread
            ? 'min-h-0 min-w-0 flex-1'
            : className
      }
      header={{
        title,
        subtitle: callId ? <SpaceChatAlsoPostsTo spaceId={spaceId} rootId={threadRootId} /> : subtitle,
        people: recentAuthors,
        actions,
      }}
      label={name ? `# ${name}` : SPACE_CHAT_COPY.label}
      emptyLabel={
        callMode ? SPACE_CHAT_COPY.emptyCall : name ? SPACE_CHAT_COPY.emptyChannel(name) : SPACE_CHAT_COPY.empty
      }
      messages={messages}
      status={
        room === null
          ? rooms.isError
            ? 'error'
            : 'loading'
          : listStatus === 'gone' || listStatus === 'unsupported'
            ? 'ready'
            : listStatus
      }
      onRetry={room === null ? () => void rooms.refetch() : callMode ? thread?.refetch : chat.refetch}
      onLoadOlder={callMode ? thread?.loadOlder : chat.loadOlder}
      loadingOlder={callMode ? thread?.loadingOlder : chat.loadingOlder}
      composer={composer}
      onOpenThread={threaded ? onOpenThread : undefined}
    />
  );
  if (!onOpenThread) return list;

  return (
    <div className={cx('relative flex', className)}>
      {list}
      {pane ? (
        <SpaceChatView
          key={openMessageId}
          {...shared}
          className="min-h-0 w-[340px] shrink-0 border-l border-grey-02 lg:w-full lg:border-l-0"
          header={{
            title: SPACE_CHAT_VIEW_COPY.thread,
            subtitle: [
              threadRoot?.call?.name,
              threadRoot?.call ? callThreadState(threadRoot.call) : null,
              ruleName ? SPACE_CHAT_COPY.threadIn(ruleName) : null,
            ]
              .filter(Boolean)
              .join(' · '),
            people: [],
            actions: (
              <button
                type="button"
                onClick={() => onOpenThread(null)}
                aria-label={SPACE_CHAT_VIEW_COPY.closeThread}
                className="flex size-8 items-center justify-center rounded text-grey-04 hover:bg-grey-01 hover:text-text"
              >
                <CloseSmall />
              </button>
            ),
          }}
          label={SPACE_CHAT_VIEW_COPY.thread}
          emptyLabel={pane.status === 'gone' ? SPACE_CHAT_COPY.threadGone : SPACE_CHAT_COPY.emptyThread}
          // A call's thread lists its replies; the call's card stays in the list beside it.
          root={threadRoot?.call ? null : threadRoot}
          messages={threadMessages}
          status={pane.status === 'gone' || pane.status === 'unsupported' ? 'ready' : pane.status}
          onRetry={pane.refetch}
          onLoadOlder={pane.loadOlder}
          loadingOlder={pane.loadingOlder}
          composer={threadComposer}
          focusComposer
        />
      ) : null}
    </div>
  );
}

/** "live" while on, "cancelled", else the call's date ("Wed, Oct 14"). */
export function callThreadState(call: { status: string; starts_at: string }): string | null {
  if (call.status === 'live') return SPACE_CHAT_COPY.callLive;
  if (call.status === 'cancelled') return SPACE_CHAT_COPY.callCancelled;
  return callDateLabel(call.starts_at);
}

const ALSO_POSTS_TO_CHANNEL = `# ${GENERAL_CHANNEL}`;

/** A call chat's header line: its messages are a thread in #general, once there are any. */
export function SpaceChatAlsoPostsTo({ spaceId, rootId = null }: { spaceId: string; rootId?: string | null }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span aria-hidden className="text-grey-04">
        <CommentIcon size={12} />
      </span>
      {SPACE_CHAT_COPY.alsoPostsTo}{' '}
      <Link
        href={rootId ? spaceChatMessagePath(spaceId, GENERAL_CHANNEL, rootId) : spaceChatTabPath(spaceId)}
        className="text-text underline"
      >
        {ALSO_POSTS_TO_CHANNEL}
      </Link>
    </span>
  );
}

/**
 * Reports a newer stored message written by someone else. What a chat (`chatKey`) holds when it has
 * loaded, older pages and the viewer's own sends are not arrivals.
 */
function useArrivals(
  drawn: SpaceChatMessage[],
  loaded: boolean,
  chatKey: string,
  viewer: ChatViewer | null,
  onArrival?: () => void
) {
  const newest = drawn[0];
  const newestId = newest ? normId(newest.id) : '';
  const previous = React.useRef<{ chatKey: string; newestId: string } | null>(null);
  const callback = React.useRef(onArrival);
  callback.current = onArrival;
  React.useEffect(() => {
    if (!loaded) return;
    const before = previous.current?.chatKey === chatKey ? previous.current.newestId : null;
    previous.current = { chatKey, newestId };
    if (before === null || newestId <= before || !newest || isViewerId(viewer, newest.author_id)) return;
    callback.current?.();
  }, [chatKey, loaded, newest, newestId, viewer]);
}

/** Faces in a channel's header. */
const HEADER_FILL = 4;

/** Distinct authors of the loaded messages, newest first. */
function recentPeople(shown: SpaceChatMessage[], people: Map<string, ChatPerson>): ChatViewAuthor[] {
  const seen = new Map<string, ChatViewAuthor>();
  for (const message of shown) {
    if (message.deleted_at !== null || message.call) continue;
    const id = normId(message.author_id);
    if (!seen.has(id)) seen.set(id, people.get(id) ?? unknownPerson(message.author_id));
  }
  return [...seen.values()];
}

/** geo-chat's slow mode: one message every 10 seconds per person. */
const SLOW_MODE_MS = 10_000;

/** Backs off, then stops: 5m45s in all, past one of geo-chat's 5-minute member syncs. */
export const MEMBER_RECHECK_MS = [15_000, 30_000, 60_000, 60_000, 60_000, 60_000, 60_000];

/** The join path, plus room-list refetches while geo-chat's member sync may lag. None while setting up. */
function useChatMembership(spaceId: string, settled: boolean, settingUp: boolean, refetchRooms: () => unknown) {
  const { space } = useSpace(spaceId);
  const spaceName = space?.entity?.name || null;
  const { join, status, optimisticRequested } = useJoinSpace({
    spaceId,
    space: spaceName ? { name: spaceName } : undefined,
  });
  const pending = useIsMembershipPending(spaceId);
  const access = useAccessControl(spaceId);
  const joined = access.isMember || access.isEditor;

  const checking = !settled && !settingUp;
  const wasPending = React.useRef(pending);
  React.useEffect(() => {
    if (wasPending.current && !pending && checking) void refetchRooms();
    wasPending.current = pending;
  }, [checking, pending, refetchRooms]);
  React.useEffect(() => {
    if (joined && checking) void refetchRooms();
  }, [checking, joined, refetchRooms]);
  React.useEffect(() => {
    if (!checking) return;
    const onFocus = () => void refetchRooms();
    window.addEventListener('focus', onFocus);
    let timer: number | undefined;
    const recheck = (step: number) => {
      if (step >= MEMBER_RECHECK_MS.length) return;
      timer = window.setTimeout(() => {
        onFocus();
        recheck(step + 1);
      }, MEMBER_RECHECK_MS[step]);
    };
    if (joined) recheck(0);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearTimeout(timer);
    };
  }, [checking, joined, refetchRooms]);

  const state: 'idle' | 'sending' | 'requested' | 'error' =
    status === 'success' || optimisticRequested || pending
      ? 'requested'
      : status === 'pending'
        ? 'sending'
        : status === 'error'
          ? 'error'
          : 'idle';
  return { spaceName, join, state, access };
}

/** Everyone the loaded messages name: authors and mentions, and the viewer for pending sends. */
function personIds(state: SpaceChatState | undefined, selfId: string | null) {
  const ids = new Set<string>();
  if (selfId) ids.add(normId(selfId));
  for (const message of state?.messages ?? []) {
    // A call message's author is an account nobody is.
    if (!message.call) ids.add(normId(message.author_id));
    for (const id of (state && threadOf(state, message)?.recent_replier_ids) ?? []) ids.add(normId(id));
    for (const id of mentionedIds(message.body)) ids.add(id);
  }
  return [...ids];
}

const NO_HOSTS: ReadonlySet<string> = new Set();

/**
 * A call's hosts by personal space id: its row's hosts and starter while live, its starter once
 * ended. Reads the space's lists the call card shares; none without a call.
 */
function useCallHostSpaces(spaceId: string, callId: string | null): ReadonlySet<string> {
  const { data: list } = useSpaceCalls(spaceId, callId !== null);
  const past = useSpacePastCalls(spaceId, callId !== null);
  const row = callId ? list?.calls.find(item => sameMessageId(item.call_id, callId)) : undefined;
  const pastRow = callId
    ? past.data?.pages.flatMap(page => page.calls).find(item => sameMessageId(item.call_id, callId))
    : undefined;
  const key = [...(row?.hosts ?? []), row?.started_by, pastRow?.started_by]
    .filter((person): person is NonNullable<typeof person> => Boolean(person))
    .map(person => normId(person.profile_space_id))
    .sort()
    .join(',');
  return React.useMemo(() => (key ? new Set(key.split(',')) : NO_HOSTS), [key]);
}

/** Messages as the view draws them, oldest first, then the viewer's unconfirmed sends to the same place. */
function messageDrawer(
  state: SpaceChatState | undefined,
  people: Map<string, ChatPerson>,
  self: ChatPerson | null,
  viewer: ChatViewer | null
) {
  const byId = new Map((state?.messages ?? []).map(message => [normId(message.id), message]));
  // The viewer's own messages show their profile under either wire id.
  const person = (id: string) =>
    (self && isViewerId(viewer, id) ? self : null) ?? people.get(normId(id)) ?? unknownPerson(id);
  const author = (id: string): ChatViewAuthor => person(id);
  // Inside its thread, an answer to the root needs no quote.
  const replyTo = (id: string | null, threadRootId: string | null): ChatViewMessage['replyTo'] => {
    if (!id || (threadRootId && sameMessageId(id, threadRootId))) return undefined;
    const original = byId.get(normId(id));
    if (!original) return { id, found: false };
    return {
      id,
      found: true,
      authorName: author(original.author_id).name,
      body: original.body,
      deleted: original.deleted_at !== null,
    };
  };
  const threadLine = (message: SpaceChatMessage): ChatViewMessage['thread'] => {
    const thread = state ? threadOf(state, message) : null;
    if (!thread || thread.reply_count === 0) return null;
    return {
      count: thread.reply_count,
      lastReplyAt: thread.last_reply_at,
      repliers: thread.recent_replier_ids.map(author),
    };
  };

  return (
    newestFirst: SpaceChatMessage[],
    isHere: (entry: PendingSpaceChatMessage) => boolean,
    threadRootId: string | null,
    /** A call's hosts by personal space id, pilled Host in its chat or thread. */
    hosts: ReadonlySet<string> = NO_HOSTS
  ): ChatViewMessage[] => {
    if (!state) return [];
    const withRole = (id: string): ChatViewAuthor => {
      const who = person(id);
      const role = who.spaceId !== undefined && hosts.has(who.spaceId) ? 'host' : who.editor ? 'editor' : null;
      return { ...who, role };
    };
    const stored = [...newestFirst].reverse().map((message): ChatViewMessage => ({
      id: message.id,
      author: withRole(message.author_id),
      body: message.body,
      createdAt: message.created_at,
      editedAt: message.edited_at,
      deleted: message.deleted_at !== null,
      replyTo: replyTo(message.reply_to_message_id, threadRootId),
      reactions: shownReactions(message, state.pendingReactions),
      thread: threadLine(message),
      call: message.call,
    }));
    if (!self) return stored;
    return [
      ...stored,
      ...state.pending.filter(isHere).map(entry => ({
        id: `pending:${entry.client_nonce}`,
        author: withRole(self.id),
        body: entry.body,
        createdAt: entry.created_at,
        editedAt: null,
        deleted: false,
        pending: true,
        replyTo: replyTo(entry.reply_to_message_id, threadRootId),
      })),
    ];
  };
}
