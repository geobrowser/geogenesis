'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';
import Textarea from 'react-textarea-autosize';

import {
  type DraftMention,
  bodyToDraft,
  draftToBody,
  mentionQueryAt,
  messageSegments,
} from '~/core/space-chat/mentions';
import { type ChatViewer, isViewerId } from '~/core/space-chat/viewer';

import { Avatar } from '~/design-system/avatar';
import { AvatarGroup } from '~/design-system/avatar-group';
import { Button, PILL_BUTTON_CLASS_NAME, PILL_BUTTON_SECONDARY_CLASS_NAME } from '~/design-system/button';

import { CommentIcon, PencilIcon, ReplyIcon, SendIcon, SmileIcon, TrashIcon } from './chat-icons';
import { dayBreaks } from './day-dividers';
import type {
  ChatViewComposer,
  ChatViewHeader,
  ChatViewMessage,
  ChatViewPerson,
  ChatViewReaction,
  ChatViewStatus,
  ChatViewThread,
} from './types';

export const SPACE_CHAT_VIEW_COPY = {
  empty: 'No messages yet.',
  loading: 'Loading messages…',
  failed: 'Could not load the chat.',
  retry: 'Try again',
  logIn: 'Log in',
  join: 'Join space',
  joinRetry: 'Try again',
  membershipRequested: 'Membership requested',
  loadOlder: 'Load earlier messages',
  loadingOlder: 'Loading…',
  deleted: 'Message deleted',
  edited: 'edited',
  sending: 'Sending…',
  send: 'Send',
  reply: 'Reply',
  react: 'React',
  addReaction: 'Add reaction',
  editor: 'Editor',
  host: 'Host',
  edit: 'Edit',
  delete: 'Delete',
  save: 'Save',
  cancel: 'Cancel',
  confirmDelete: 'Delete this message?',
  newMessages: 'New messages',
  placeholder: 'Send a message…',
  replyingTo: (name: string) => `Replying to ${name}`,
  originalMessage: 'Original message',
  sendFailed: 'Could not send. Try again.',
  notSent: (text: string) => `Not sent: ${text}`,
  restore: 'Restore',
  editFailed: 'Could not save the edit. Try again.',
  deleteFailed: 'Could not delete. Try again.',
  reactFailed: 'Could not react. Try again.',
  unknownPerson: 'someone',
  thread: 'Thread',
  closeThread: 'Close thread',
  replies: (count: number) => (count === 1 ? '1 reply' : `${count} replies`),
  lastReply: (when: string) => `last reply ${when}`,
  slowMode: (seconds: number) => `Slow mode is on. You can send again in ${seconds}s.`,
} as const;

/** The reactions offered; others already on a message show and toggle too. */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '🤔', '👀', '🔥', '🙏'] as const;

const GROUPING_WINDOW_MS = 5 * 60_000;
const STICK_TO_BOTTOM_PX = 48;
const MENTION_RESULTS = 6;
const HEADER_PEOPLE = 4;

type Props = {
  /** Oldest first. */
  messages: ChatViewMessage[];
  status: ChatViewStatus;
  onRetry?: () => void;
  /** Absent once the start of the room is loaded. */
  onLoadOlder?: () => void;
  loadingOlder?: boolean;
  composer: ChatViewComposer;
  /** Dashless or dashed. */
  viewer: ChatViewer | null;
  onEdit?: (id: string, body: string) => Promise<void>;
  /** Offered on the viewer's own with `canDeleteOwn`, and on everyone's with `canDeleteAny`. */
  onDelete?: (id: string) => Promise<void>;
  canDeleteOwn?: boolean;
  canDeleteAny?: boolean;
  /** Reactions toggle when given; otherwise they only show. */
  onReact?: (id: string, value: string, added: boolean) => Promise<void>;
  /** Replies are offered when the composer posts and this is set. */
  canReply?: boolean;
  /** A mentioned person's name; `null` leaves the token's fallback. */
  mentionName?: (personId: string) => string | null;
  errorMessage?: (error: unknown, fallback: string) => string;
  /** A strip above the messages; none when absent. */
  header?: ChatViewHeader;
  /** Opens a message's thread; Reply does so too, in place of answering in this list. */
  onOpenThread?: (id: string) => void;
  /** A thread's first message, above its replies. */
  root?: ChatViewMessage | null;
  /** Draws a call message's card, with its thread line. */
  renderCall?: (message: ChatViewMessage, threadLine: React.ReactNode) => React.ReactNode;
  /** Puts the caret in the composer once shown. */
  focusComposer?: boolean;
  /** The list's accessible name. */
  label: string;
  emptyLabel?: string;
  className?: string;
};

/**
 * A room's text chat: messages, then a composer. Knows nothing about where the messages come from.
 * Follows lobby chat's `RoomChat` and adds replies, reactions and mentions.
 */
export function SpaceChatView({
  messages,
  status,
  onRetry,
  onLoadOlder,
  loadingOlder = false,
  composer,
  viewer,
  onEdit,
  onDelete,
  canDeleteOwn = true,
  canDeleteAny = false,
  onReact,
  canReply = false,
  onOpenThread,
  root = null,
  renderCall,
  focusComposer = false,
  mentionName = () => null,
  errorMessage = (_error, fallback) => fallback,
  header,
  label,
  emptyLabel = SPACE_CHAT_VIEW_COPY.empty,
  className,
}: Props) {
  const listRef = React.useRef<HTMLOListElement>(null);
  const atBottomRef = React.useRef(true);
  const heightRef = React.useRef(0);
  const [unseen, setUnseen] = React.useState(false);
  const [replyTo, setReplyTo] = React.useState<ChatViewMessage | null>(null);
  const firstId = messages[0]?.id ?? null;
  const lastId = messages.at(-1)?.id ?? null;
  const lastIsOwn = messages.length > 0 && isViewerId(viewer, messages.at(-1)!.author.id);
  const previousEnds = React.useRef<{ first: string | null; last: string | null }>({ first: null, last: null });
  const posting = composer.kind === 'post';
  const breaks = React.useMemo(() => dayBreaks(messages), [messages]);

  React.useLayoutEffect(() => {
    const list = listRef.current;
    const previous = previousEnds.current;
    previousEnds.current = { first: firstId, last: lastId };
    if (!list || lastId === null) return;
    if (previous.last === lastId && previous.first !== firstId) {
      // An older page went in above: keep what the reader was looking at in place.
      list.scrollTop += list.scrollHeight - heightRef.current;
    } else if (previous.last !== lastId) {
      if (atBottomRef.current || lastIsOwn) {
        list.scrollTop = list.scrollHeight;
        setUnseen(false);
      } else {
        setUnseen(true);
      }
    }
    heightRef.current = list.scrollHeight;
  }, [firstId, lastId, lastIsOwn]);

  const onScroll = () => {
    const list = listRef.current;
    if (!list) return;
    heightRef.current = list.scrollHeight;
    atBottomRef.current = list.scrollHeight - list.scrollTop - list.clientHeight <= STICK_TO_BOTTOM_PX;
    if (atBottomRef.current) setUnseen(false);
  };

  const jumpToLatest = () => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
    atBottomRef.current = true;
    setUnseen(false);
  };

  const row = (message: ChatViewMessage, grouped: boolean) => {
    const own = !message.call && isViewerId(viewer, message.author.id);
    const deletable = !message.call && ((own && canDeleteOwn) || canDeleteAny);
    return (
      <ChatRow
        key={message.id}
        message={message}
        showHeader={!grouped}
        onEdit={own && onEdit ? onEdit : undefined}
        onDelete={onDelete && deletable ? onDelete : undefined}
        onReact={onReact}
        onReply={
          onOpenThread && canReply
            ? () => onOpenThread(message.id)
            : !onOpenThread && posting && canReply && message.id !== root?.id
              ? () => setReplyTo(message)
              : undefined
        }
        onOpenThread={onOpenThread}
        renderCall={renderCall}
        mentionName={mentionName}
        mentionCandidates={composer.kind === 'post' ? composer.mentionCandidates : undefined}
        errorMessage={errorMessage}
      />
    );
  };

  return (
    <div className={cx('relative flex min-h-0 flex-col', className)} data-testid="space-chat">
      {header ? <ChatHeader header={header} /> : null}
      {status === 'loading' && messages.length === 0 && !root ? (
        <ChatNotice>{SPACE_CHAT_VIEW_COPY.loading}</ChatNotice>
      ) : status === 'error' && messages.length === 0 && !root ? (
        <ChatNotice>
          {SPACE_CHAT_VIEW_COPY.failed}
          {onRetry ? (
            <button type="button" onClick={onRetry} className="ml-2 text-text underline">
              {SPACE_CHAT_VIEW_COPY.retry}
            </button>
          ) : null}
        </ChatNotice>
      ) : messages.length === 0 && !root ? (
        <ChatNotice>{emptyLabel}</ChatNotice>
      ) : (
        <ol
          ref={listRef}
          onScroll={onScroll}
          aria-label={label}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-2"
        >
          {root ? (
            <>
              {row(root, false)}
              <li aria-hidden className="mx-3 my-2 h-px bg-grey-02" />
            </>
          ) : null}
          {onLoadOlder ? (
            <li className="flex justify-center py-1">
              <button
                type="button"
                onClick={onLoadOlder}
                disabled={loadingOlder}
                className="rounded px-2 py-0.5 text-footnoteMedium text-grey-04 hover:bg-grey-01 hover:text-text disabled:opacity-60"
              >
                {loadingOlder ? SPACE_CHAT_VIEW_COPY.loadingOlder : SPACE_CHAT_VIEW_COPY.loadOlder}
              </button>
            </li>
          ) : null}
          {messages.map((message, index) => {
            const previous = messages[index - 1];
            const day = breaks.get(index);
            const grouped =
              day === undefined &&
              previous !== undefined &&
              !previous.deleted &&
              !message.replyTo &&
              !message.call &&
              !previous.call &&
              sameId(previous.author.id, message.author.id) &&
              Date.parse(message.createdAt) - Date.parse(previous.createdAt) < GROUPING_WINDOW_MS;
            return day === undefined ? (
              row(message, grouped)
            ) : (
              <React.Fragment key={message.id}>
                <DayDivider label={day} />
                {row(message, grouped)}
              </React.Fragment>
            );
          })}
        </ol>
      )}

      {unseen ? (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-16 left-1/2 -translate-x-1/2 rounded-full bg-text px-3 py-1 text-footnoteMedium text-white shadow-light"
        >
          {SPACE_CHAT_VIEW_COPY.newMessages}
        </button>
      ) : null}

      <ChatComposer
        composer={composer}
        errorMessage={errorMessage}
        replyTo={posting ? replyTo : null}
        onCancelReply={() => setReplyTo(null)}
        onRestoreReply={setReplyTo}
        autoFocus={focusComposer}
      />
    </div>
  );
}

function ChatHeader({ header }: { header: ChatViewHeader }) {
  const people = header.people.slice(0, HEADER_PEOPLE);
  return (
    <div className="flex items-center justify-between gap-3 border-b border-grey-02 px-3 py-2">
      <div className="min-w-0">
        {header.title ? <h2 className="text-metadataMedium text-text">{header.title}</h2> : null}
        <p className="text-footnote text-grey-04">{header.subtitle}</p>
      </div>
      {people.length > 0 || header.actions ? (
        <div className="flex shrink-0 items-center gap-2">
          {people.length > 0 ? (
            <div className="mobile:hidden" data-testid="space-chat-header-people">
              <AvatarGroup>
                {people.map(person => (
                  <AvatarGroup.Item key={person.id} size={20}>
                    <Avatar avatarUrl={person.avatarUrl} value={person.avatarSeed} size={20} />
                  </AvatarGroup.Item>
                ))}
              </AvatarGroup>
            </div>
          ) : null}
          {header.actions}
        </div>
      ) : null}
    </div>
  );
}

/** A local-day boundary in the list. */
function DayDivider({ label }: { label: string }) {
  return (
    <li role="separator" aria-label={label} className="flex items-center gap-2 px-3 pt-3 pb-1">
      <span aria-hidden className="h-px flex-1 bg-grey-02" />
      <span aria-hidden className="shrink-0 text-footnote text-grey-04">
        {label}
      </span>
      <span aria-hidden className="h-px flex-1 bg-grey-02" />
    </li>
  );
}

function ChatNotice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-24 flex-1 items-center justify-center px-4 text-center text-metadata text-grey-04">
      <p>{children}</p>
    </div>
  );
}

function MessageBody({ body, mentionName }: { body: string; mentionName: (personId: string) => string | null }) {
  return (
    <>
      {messageSegments(body).map((segment, index) =>
        segment.kind === 'text' ? (
          <React.Fragment key={index}>{segment.text}</React.Fragment>
        ) : (
          <span key={index} className="text-ctaPrimary">
            @{mentionName(segment.personId) ?? SPACE_CHAT_VIEW_COPY.unknownPerson}
          </span>
        )
      )}
    </>
  );
}

/** A reply's quote of the message it answers, as plain text. */
function quoteText(body: string, mentionName: (personId: string) => string | null) {
  return messageSegments(body)
    .map(segment =>
      segment.kind === 'text' ? segment.text : `@${mentionName(segment.personId) ?? SPACE_CHAT_VIEW_COPY.unknownPerson}`
    )
    .join('');
}

function ChatRow({
  message,
  showHeader,
  onEdit,
  onDelete,
  onReact,
  onReply,
  onOpenThread,
  renderCall,
  mentionName,
  mentionCandidates,
  errorMessage,
}: {
  message: ChatViewMessage;
  showHeader: boolean;
  onEdit?: (id: string, body: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onReact?: (id: string, value: string, added: boolean) => Promise<void>;
  onReply?: () => void;
  onOpenThread?: (id: string) => void;
  renderCall?: (message: ChatViewMessage, threadLine: React.ReactNode) => React.ReactNode;
  mentionName: (personId: string) => string | null;
  mentionCandidates?: ChatViewPerson[];
  errorMessage: (error: unknown, fallback: string) => string;
}) {
  const [mode, setMode] = React.useState<'read' | 'editing' | 'confirm_delete' | 'reacting'>('read');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const actionable = !message.deleted && !message.pending;
  const reactions = message.reactions ?? [];

  const save = async (body: string) => {
    if (!onEdit || busy) return;
    if (body === message.body) return setMode('read');
    setBusy(true);
    setError(null);
    try {
      await onEdit(message.id, body);
      setMode('read');
    } catch (cause) {
      setError(errorMessage(cause, SPACE_CHAT_VIEW_COPY.editFailed));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!onDelete || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(message.id);
      setMode('read');
    } catch (cause) {
      setError(errorMessage(cause, SPACE_CHAT_VIEW_COPY.deleteFailed));
    } finally {
      setBusy(false);
    }
  };

  const react = async (value: string, added: boolean) => {
    if (!onReact) return;
    setMode('read');
    setError(null);
    try {
      await onReact(message.id, value, added);
    } catch (cause) {
      setError(errorMessage(cause, SPACE_CHAT_VIEW_COPY.reactFailed));
    }
  };

  const threadLine =
    message.thread && onOpenThread ? (
      <ThreadLine thread={message.thread} onOpen={() => onOpenThread(message.id)} call={Boolean(message.call)} />
    ) : null;
  const card = message.call && renderCall && !message.deleted ? renderCall(message, threadLine) : null;
  const canReact = Boolean(onReact) && actionable;

  // Under the body or the call's card alike.
  const reactionRow = (
    <>
      {message.pending ? <p className="text-footnote text-grey-04">{SPACE_CHAT_VIEW_COPY.sending}</p> : null}
      {!message.deleted && reactions.length > 0 ? (
        <ReactionBar
          reactions={reactions}
          onToggle={canReact ? react : undefined}
          onAdd={canReact ? () => setMode('reacting') : undefined}
        />
      ) : null}
    </>
  );
  const below = (
    <>
      {mode === 'reacting' ? (
        <ReactionPicker
          reactions={reactions}
          onPick={(value, added) => void react(value, added)}
          onClose={() => setMode('read')}
        />
      ) : null}
      {mode === 'confirm_delete' ? (
        <div className="mt-1 flex items-center gap-2" role="group" aria-label={SPACE_CHAT_VIEW_COPY.confirmDelete}>
          <span className="text-footnote text-grey-04">{SPACE_CHAT_VIEW_COPY.confirmDelete}</span>
          <SmallButton onClick={() => void remove()} disabled={busy} danger>
            {SPACE_CHAT_VIEW_COPY.delete}
          </SmallButton>
          <SmallButton onClick={() => setMode('read')}>{SPACE_CHAT_VIEW_COPY.cancel}</SmallButton>
        </div>
      ) : null}
      {error ? (
        <p className="text-footnote text-red-01" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
  // A call's card has no body to edit.
  const edit = card ? undefined : onEdit;
  const actions = (
    <>
      {actionable && mode === 'read' && (edit || onDelete || onReact || onReply) ? (
        // Visible on hover and focus; always on a touch screen, which has no hover.
        <div
          className={cx(
            'absolute right-2 flex gap-0.5 rounded-md border border-grey-02 bg-white p-0.5 opacity-0 shadow-light group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:self-start [@media(hover:none)]:border-0 [@media(hover:none)]:opacity-100 [@media(hover:none)]:shadow-none',
            // Over a card's row edge, clear of the card's Join or Watch.
            card ? '-top-3 z-10' : 'top-1'
          )}
          data-testid="space-chat-message-actions"
        >
          {onReact ? (
            <IconButton onClick={() => setMode('reacting')} label={`${SPACE_CHAT_VIEW_COPY.react} to message`}>
              <SmileIcon />
            </IconButton>
          ) : null}
          {onReply ? (
            <IconButton onClick={onReply} label={`${SPACE_CHAT_VIEW_COPY.reply} to message`}>
              <ReplyIcon />
            </IconButton>
          ) : null}
          {edit ? (
            <IconButton
              onClick={() => {
                setError(null);
                setMode('editing');
              }}
              label={`${SPACE_CHAT_VIEW_COPY.edit} message`}
            >
              <PencilIcon />
            </IconButton>
          ) : null}
          {onDelete ? (
            <IconButton
              onClick={() => {
                setError(null);
                setMode('confirm_delete');
              }}
              label={`${SPACE_CHAT_VIEW_COPY.delete} message`}
              danger
            >
              <TrashIcon />
            </IconButton>
          ) : null}
        </div>
      ) : null}
    </>
  );

  if (card) {
    // A call's card draws its own host, time and avatar column; reactions sit under it.
    return (
      <li className="group relative px-3 pt-2" data-testid="space-chat-message">
        {card}
        <div className="pl-[42px]">
          {reactionRow}
          {below}
        </div>
        {actions}
      </li>
    );
  }

  return (
    <li
      className={cx('group relative flex gap-2.5 px-3', showHeader ? 'pt-2' : 'pt-0.5')}
      data-testid="space-chat-message"
    >
      <div className="w-8 shrink-0">
        {showHeader ? (
          <span className="block size-8 overflow-hidden rounded-full">
            <Avatar avatarUrl={message.author.avatarUrl} value={message.author.avatarSeed} size={32} />
          </span>
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        {showHeader ? (
          <div className="flex items-baseline gap-1.5">
            {message.author.profileLink ? (
              <Link
                href={message.author.profileLink}
                className="truncate text-metadataMedium text-text hover:underline"
              >
                {message.author.name}
              </Link>
            ) : (
              <span className="truncate text-metadataMedium text-text">{message.author.name}</span>
            )}
            {message.author.role ? <RolePill role={message.author.role} /> : null}
            <time dateTime={message.createdAt} className="shrink-0 text-browseSection text-grey-04">
              {timeLabel(message.createdAt)}
            </time>
          </div>
        ) : null}
        {message.replyTo ? <ReplyQuote replyTo={message.replyTo} mentionName={mentionName} /> : null}
        {message.deleted ? (
          <p className="text-metadata text-grey-04 italic">{SPACE_CHAT_VIEW_COPY.deleted}</p>
        ) : mode === 'editing' ? (
          <EditForm
            body={message.body}
            busy={busy}
            mentionName={mentionName}
            mentionCandidates={mentionCandidates}
            onSave={body => void save(body)}
            onCancel={() => setMode('read')}
          />
        ) : (
          <p
            className={cx(
              'text-metadata wrap-break-word whitespace-pre-wrap text-text',
              message.pending && 'opacity-60'
            )}
          >
            <MessageBody body={message.body} mentionName={mentionName} />
            {message.editedAt ? (
              <span className="ml-1 text-footnote text-grey-04">({SPACE_CHAT_VIEW_COPY.edited})</span>
            ) : null}
          </p>
        )}
        {reactionRow}
        {threadLine}
        {below}
      </div>
      {actions}
    </li>
  );
}

/** "Editor" or "Host" after a name. */
export function RolePill({ role }: { role: 'editor' | 'host' }) {
  return (
    <span className="shrink-0 self-center rounded-sm bg-grey-01 px-1 text-footnoteMedium text-grey-04">
      {role === 'host' ? SPACE_CHAT_VIEW_COPY.host : SPACE_CHAT_VIEW_COPY.editor}
    </span>
  );
}

function IconButton({
  label,
  onClick,
  danger = false,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cx(
        'flex size-7 items-center justify-center rounded',
        danger ? 'text-grey-04 hover:bg-red-02 hover:text-red-01' : 'text-grey-04 hover:bg-grey-01 hover:text-text'
      )}
    >
      {children}
    </button>
  );
}

/** The emoji a reaction can be, as a small popover under the message. */
function ReactionPicker({
  reactions,
  onPick,
  onClose,
}: {
  reactions: ChatViewReaction[];
  onPick: (value: string, added: boolean) => void;
  onClose: () => void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const onDown = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [onClose]);
  return (
    <div
      ref={ref}
      className="mt-1 flex w-fit flex-wrap items-center gap-0.5 rounded-lg border border-grey-02 bg-white p-1 shadow-dropdown"
      role="group"
      aria-label={SPACE_CHAT_VIEW_COPY.react}
    >
      {QUICK_REACTIONS.map(value => {
        const reacted = reactions.some(reaction => reaction.value === value && reaction.reacted);
        return (
          <button
            key={value}
            type="button"
            aria-label={`React ${value}`}
            aria-pressed={reacted}
            onClick={() => onPick(value, !reacted)}
            className={cx(
              'flex size-8 items-center justify-center rounded-md text-listItem',
              reacted ? 'bg-ctaTertiary' : 'hover:bg-grey-01'
            )}
          >
            {value}
          </button>
        );
      })}
      <SmallButton onClick={onClose}>{SPACE_CHAT_VIEW_COPY.cancel}</SmallButton>
    </div>
  );
}

/** A root's replies, and the way into its thread. A call's card shows its people, so its line does not. */
function ThreadLine({ thread, onOpen, call = false }: { thread: ChatViewThread; onOpen: () => void; call?: boolean }) {
  const last = thread.lastReplyAt ? replyTimeLabel(thread.lastReplyAt) : '';
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="space-chat-thread-line"
      className="mt-1 flex max-w-full min-w-0 items-center gap-2 text-chatMedium text-ctaPrimary"
    >
      {call ? (
        <CommentIcon />
      ) : thread.repliers.length > 0 ? (
        <AvatarGroup>
          {thread.repliers.map(person => (
            <AvatarGroup.Item key={person.id} size={20}>
              <Avatar avatarUrl={person.avatarUrl} value={person.avatarSeed} size={20} />
            </AvatarGroup.Item>
          ))}
        </AvatarGroup>
      ) : null}
      <span className="truncate">
        <span className="hover:underline">{SPACE_CHAT_VIEW_COPY.replies(thread.count)}</span>
        {last ? (
          <span className={call ? undefined : 'font-normal text-grey-04'}>
            {' '}
            · {SPACE_CHAT_VIEW_COPY.lastReply(last)}
          </span>
        ) : null}
      </span>
    </button>
  );
}

function ReplyQuote({
  replyTo,
  mentionName,
}: {
  replyTo: NonNullable<ChatViewMessage['replyTo']>;
  mentionName: (personId: string) => string | null;
}) {
  return (
    <p
      className="my-0.5 flex min-w-0 items-center gap-1.5 text-browseSection text-grey-04"
      data-testid="space-chat-reply-quote"
    >
      <span className="shrink-0">
        <ReplyIcon size={12} />
      </span>
      <span className="truncate">
        {replyTo.found ? (
          <>
            {replyTo.authorName}:{' '}
            {replyTo.deleted ? SPACE_CHAT_VIEW_COPY.deleted : quoteText(replyTo.body, mentionName)}
          </>
        ) : (
          SPACE_CHAT_VIEW_COPY.originalMessage
        )}
      </span>
    </p>
  );
}

function ReactionBar({
  reactions,
  onToggle,
  onAdd,
}: {
  reactions: ChatViewReaction[];
  onToggle?: (value: string, added: boolean) => Promise<void>;
  /** Opens the picker for a reaction not on the message yet. */
  onAdd?: () => void;
}) {
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      {reactions.map(reaction => (
        <button
          key={reaction.value}
          type="button"
          disabled={!onToggle}
          aria-pressed={reaction.reacted}
          aria-label={`${reaction.value} ${reaction.count}`}
          onClick={() => void onToggle?.(reaction.value, !reaction.reacted)}
          className={cx(
            'inline-flex h-6 items-center gap-1 rounded-full border px-2 text-chat disabled:cursor-default',
            reaction.reacted ? 'border-ctaPrimary bg-ctaTertiary text-ctaPrimary' : 'border-grey-02 text-grey-04',
            onToggle && !reaction.reacted && 'hover:bg-grey-01'
          )}
        >
          <span>{reaction.value}</span>
          <span className="tabular-nums">{reaction.count}</span>
        </button>
      ))}
      {onAdd ? (
        <button
          type="button"
          onClick={onAdd}
          aria-label={SPACE_CHAT_VIEW_COPY.addReaction}
          title={SPACE_CHAT_VIEW_COPY.addReaction}
          className="inline-flex h-6 items-center rounded-full border border-grey-02 px-1.5 text-grey-04 hover:bg-grey-01 hover:text-text"
        >
          <SmileIcon size={14} />
        </button>
      ) : null}
    </div>
  );
}

function EditForm({
  body,
  busy,
  mentionName,
  mentionCandidates,
  onSave,
  onCancel,
}: {
  body: string;
  busy: boolean;
  mentionName: (personId: string) => string | null;
  mentionCandidates?: ChatViewPerson[];
  onSave: (body: string) => void;
  onCancel: () => void;
}) {
  const initial = React.useMemo(() => bodyToDraft(body, mentionName), [body, mentionName]);
  const mention = useMentionDraft(initial.draft, initial.mentions, mentionCandidates);
  const save = () => {
    if (busy || mention.draft.trim() === '') return;
    onSave(draftToBody(mention.draft.trim(), mention.mentions));
  };
  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        save();
      }}
      className="relative flex flex-col gap-1.5"
    >
      <MentionPicker mention={mention} />
      <Textarea
        ref={mention.inputRef}
        value={mention.draft}
        onChange={mention.onChange}
        onSelect={mention.onSelect}
        onKeyDown={event => {
          if (mention.onKeyDown(event)) return;
          if (event.key === 'Escape') onCancel();
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            save();
          }
        }}
        aria-label="Edit message"
        // Text typed while the save is in flight would close with the form.
        readOnly={busy}
        autoFocus
        minRows={1}
        maxRows={5}
        className="w-full resize-none rounded-md border border-grey-02 bg-white px-2 py-1 text-metadata text-text focus:outline-hidden"
      />
      <div className="flex gap-2">
        <SmallButton type="submit" disabled={busy || mention.draft.trim() === ''}>
          {SPACE_CHAT_VIEW_COPY.save}
        </SmallButton>
        <SmallButton onClick={onCancel}>{SPACE_CHAT_VIEW_COPY.cancel}</SmallButton>
      </div>
    </form>
  );
}

function SmallButton({
  danger = false,
  type = 'button',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { danger?: boolean }) {
  return (
    <button
      {...props}
      type={type}
      className={cx(
        'rounded px-1.5 py-0.5 text-footnoteMedium disabled:opacity-40',
        danger ? 'text-red-01 hover:bg-red-02' : 'text-grey-04 hover:bg-grey-01 hover:text-text',
        className
      )}
    />
  );
}

type MentionDraft = ReturnType<typeof useMentionDraft>;

type UnsentDraft = { draft: string; mentions: DraftMention[]; replyTo: ChatViewMessage | null };

/** A draft with `@` mentions: the text, the people picked, and the open picker's state. */
function useMentionDraft(initialDraft: string, initialMentions: DraftMention[], candidates?: ChatViewPerson[]) {
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = React.useState(initialDraft);
  const [mentions, setMentions] = React.useState<DraftMention[]>(initialMentions);
  const [query, setQuery] = React.useState<{ start: number; query: string } | null>(null);
  const [highlight, setHighlight] = React.useState(0);

  const results = React.useMemo(() => {
    if (!query || !candidates) return [];
    const needle = query.query.toLowerCase();
    return candidates.filter(person => person.name.toLowerCase().includes(needle)).slice(0, MENTION_RESULTS);
  }, [candidates, query]);

  const track = (value: string, caret: number | null) => {
    const next = candidates && caret !== null ? mentionQueryAt(value, caret) : null;
    setQuery(next);
    setHighlight(0);
  };

  const pick = (person: ChatViewPerson) => {
    if (!query) return;
    const input = inputRef.current;
    const caret = input?.selectionStart ?? draft.length;
    const inserted = `@${person.name} `;
    const next = draft.slice(0, query.start) + inserted + draft.slice(caret);
    setDraft(next);
    setMentions(current =>
      current.some(mention => mention.personId === person.id)
        ? current
        : [...current, { personId: person.id, name: person.name }]
    );
    setQuery(null);
    const at = query.start + inserted.length;
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(at, at);
    });
  };

  return {
    inputRef,
    draft,
    mentions,
    results,
    highlight,
    pick,
    reset: () => {
      setDraft('');
      setMentions([]);
      setQuery(null);
    },
    restore: (nextDraft: string, nextMentions: DraftMention[]) => {
      setDraft(nextDraft);
      setMentions(nextMentions);
      setQuery(null);
    },
    onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      setDraft(event.target.value);
      track(event.target.value, event.target.selectionStart);
    },
    onSelect: (event: React.SyntheticEvent<HTMLTextAreaElement>) => {
      const target = event.currentTarget;
      track(target.value, target.selectionStart);
    },
    /** `true` when the picker took the key. */
    onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (results.length === 0) return false;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setHighlight(current => (current + step + results.length) % results.length);
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        pick(results[highlight] ?? results[0]!);
        return true;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setQuery(null);
        return true;
      }
      return false;
    },
  };
}

function MentionPicker({ mention }: { mention: MentionDraft }) {
  if (mention.results.length === 0) return null;
  return (
    <ul
      role="listbox"
      aria-label="Mention someone"
      className="absolute bottom-full left-0 z-10 mb-1 w-64 overflow-hidden rounded-md border border-grey-02 bg-white py-1 shadow-light"
    >
      {mention.results.map((person, index) => (
        <li key={person.id} role="option" aria-selected={index === mention.highlight}>
          <button
            type="button"
            // Keeps focus in the textarea, so its caret is still there to insert at.
            onMouseDown={event => event.preventDefault()}
            onClick={() => mention.pick(person)}
            className={cx(
              'flex w-full items-center gap-2 px-2 py-1 text-left text-metadata text-text',
              index === mention.highlight ? 'bg-grey-01' : 'hover:bg-grey-01'
            )}
          >
            <span className="block size-5 shrink-0 overflow-hidden rounded-full">
              <Avatar avatarUrl={person.avatarUrl} value={person.avatarSeed} size={20} />
            </span>
            <span className="truncate">{person.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ChatComposer({
  composer,
  errorMessage,
  replyTo,
  onCancelReply,
  onRestoreReply,
  autoFocus,
}: {
  composer: ChatViewComposer;
  errorMessage: (error: unknown, fallback: string) => string;
  replyTo: ChatViewMessage | null;
  onCancelReply: () => void;
  onRestoreReply: (message: ChatViewMessage | null) => void;
  autoFocus: boolean;
}) {
  const mention = useMentionDraft('', [], composer.kind === 'post' ? composer.mentionCandidates : undefined);
  const [error, setError] = React.useState<string | null>(null);
  // Sends that failed while the box held newer text, oldest first, until restored.
  const [unsent, setUnsent] = React.useState<UnsentDraft[]>([]);
  // Sends go one after another, so they post in the order typed.
  const queue = React.useRef<Promise<void>>(Promise.resolve());
  const draftRef = React.useRef(mention.draft);
  draftRef.current = mention.draft;
  const replyRef = React.useRef(replyTo);
  replyRef.current = replyTo;
  const inputRef = mention.inputRef;
  const cooldownLeft = useSecondsUntil(composer.kind === 'post' ? (composer.cooldownUntil ?? null) : null);

  React.useEffect(() => {
    if (replyTo) inputRef.current?.focus();
  }, [inputRef, replyTo]);

  if (composer.kind === 'none') return null;
  if (composer.kind === 'closed') {
    return <p className="border-t border-grey-02 px-3 py-2.5 text-footnote text-grey-04">{composer.reason}</p>;
  }
  if (composer.kind === 'sign_in') {
    return (
      <ChatPrompt label={composer.label}>
        <PromptButton onClick={composer.onSignIn}>{SPACE_CHAT_VIEW_COPY.logIn}</PromptButton>
      </ChatPrompt>
    );
  }
  if (composer.kind === 'join') {
    return (
      <ChatPrompt label={composer.label}>
        <PromptButton
          onClick={composer.onJoin}
          disabled={composer.state === 'sending' || composer.state === 'requested'}
        >
          {composer.state === 'requested'
            ? SPACE_CHAT_VIEW_COPY.membershipRequested
            : composer.state === 'error'
              ? SPACE_CHAT_VIEW_COPY.joinRetry
              : SPACE_CHAT_VIEW_COPY.join}
        </PromptButton>
      </ChatPrompt>
    );
  }

  const onSend = composer.onSend;
  if (composer.repliesOnly && !replyTo) {
    return <p className="border-t border-grey-02 px-3 py-2.5 text-footnote text-grey-04">{composer.repliesOnly}</p>;
  }
  const cooling = cooldownLeft > 0;
  // The box clears at once so the next message can be typed. A failed one comes back with its
  // reply target, unchanged, so its retry reuses the same nonce: into an empty box, or under the
  // error until restored.
  const restoreDraft = (entry: UnsentDraft) => {
    draftRef.current = entry.draft;
    replyRef.current = entry.replyTo;
    mention.restore(entry.draft, entry.mentions);
    onRestoreReply(entry.replyTo);
  };
  const send = () => {
    const draft = mention.draft.trim();
    if (draft === '' || cooling) return;
    const sent: UnsentDraft = { draft, mentions: mention.mentions, replyTo };
    mention.reset();
    onCancelReply();
    setError(null);
    queue.current = queue.current.then(async () => {
      try {
        await onSend(draftToBody(sent.draft, sent.mentions), sent.replyTo?.id ?? null);
      } catch (cause) {
        setError(errorMessage(cause, SPACE_CHAT_VIEW_COPY.sendFailed));
        if (draftRef.current.trim() === '' && replyRef.current === null) restoreDraft(sent);
        else setUnsent(current => [...current, sent]);
      }
    });
  };

  // One draft at a time, oldest first; what the box held waits in the queue in its place.
  const restoreUnsent = () => {
    const [next, ...rest] = unsent;
    if (!next) return;
    const current = mention.draft.trim();
    const held: UnsentDraft[] = current ? [{ draft: current, mentions: mention.mentions, replyTo }] : [];
    setUnsent([...rest, ...held]);
    restoreDraft(next);
    if (rest.length + held.length === 0) setError(null);
    inputRef.current?.focus();
  };

  return (
    <div className="border-t border-grey-02 p-2">
      {error ? (
        <p className="px-1 pb-1 text-footnote text-red-01" role="alert">
          {error}
        </p>
      ) : null}
      {unsent.length > 0 ? (
        <div className="flex items-center gap-2 px-1 pb-1 text-footnote text-grey-04">
          <span className="min-w-0 flex-1 truncate">
            {SPACE_CHAT_VIEW_COPY.notSent(unsent.map(entry => entry.draft).join(' · '))}
          </span>
          <SmallButton onClick={restoreUnsent}>{SPACE_CHAT_VIEW_COPY.restore}</SmallButton>
        </div>
      ) : null}
      {cooling ? (
        <p className="px-1 pb-1 text-footnote text-grey-04" role="status">
          {SPACE_CHAT_VIEW_COPY.slowMode(cooldownLeft)}
        </p>
      ) : null}
      {replyTo ? (
        <div className="flex items-center gap-2 px-1 pb-1 text-footnote text-grey-04">
          <span className="min-w-0 flex-1 truncate">{SPACE_CHAT_VIEW_COPY.replyingTo(replyTo.author.name)}</span>
          <SmallButton onClick={onCancelReply} aria-label="Cancel reply">
            {SPACE_CHAT_VIEW_COPY.cancel}
          </SmallButton>
        </div>
      ) : null}
      <form
        onSubmit={event => {
          event.preventDefault();
          send();
        }}
        className="relative flex items-end gap-2"
      >
        <MentionPicker mention={mention} />
        <Textarea
          ref={inputRef}
          value={mention.draft}
          onChange={mention.onChange}
          onSelect={mention.onSelect}
          onKeyDown={event => {
            if (mention.onKeyDown(event)) return;
            if (event.key === 'Escape' && replyTo) onCancelReply();
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              send();
            }
          }}
          aria-label="Message"
          autoFocus={autoFocus}
          placeholder={composer.placeholder ?? SPACE_CHAT_VIEW_COPY.placeholder}
          minRows={1}
          maxRows={5}
          maxLength={composer.maxLength}
          className="max-h-28 flex-1 resize-none rounded-md border border-grey-02 bg-white px-2 py-1.5 text-metadata text-text placeholder:text-grey-03 focus:outline-hidden"
        />
        <button
          type="submit"
          disabled={mention.draft.trim() === '' || cooling}
          aria-label={SPACE_CHAT_VIEW_COPY.send}
          title={SPACE_CHAT_VIEW_COPY.send}
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-text text-white disabled:opacity-40"
        >
          <SendIcon />
        </button>
      </form>
    </div>
  );
}

/** Whole seconds left until `until`, ticking each second; 0 once past or without one. */
function useSecondsUntil(until: number | null) {
  const left = () => (until === null ? 0 : Math.max(0, Math.ceil((until - Date.now()) / 1000)));
  const [seconds, setSeconds] = React.useState(left);
  React.useEffect(() => {
    const remaining = () => (until === null ? 0 : Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    setSeconds(remaining());
    if (remaining() === 0) return;
    const timer = window.setInterval(() => {
      const next = remaining();
      setSeconds(next);
      if (next === 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [until]);
  return seconds;
}

/** Why the viewer can't post yet, with the control that changes it. */
/** The navbar's black Log in pill; disabled keeps the pill's shape in the disabled colours. */
function PromptButton({
  disabled = false,
  ...rest
}: {
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant="primary"
      className={disabled ? PILL_BUTTON_SECONDARY_CLASS_NAME : PILL_BUTTON_CLASS_NAME}
      disabled={disabled}
      {...rest}
    />
  );
}

function ChatPrompt({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-grey-02 bg-grey-01 px-3 py-2.5">
      <p className="min-w-0 text-metadata text-grey-04">{label}</p>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** geo-chat spells ids dashed in some fields and dashless in others. */
function sameId(a: string, b: string) {
  return a.replaceAll('-', '').toLowerCase() === b.replaceAll('-', '').toLowerCase();
}

/** "now", "5 min ago", then a time today, else a date. */
export function replyTimeLabel(iso: string, now: number = Date.now()) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const ago = now - date.getTime();
  if (ago >= 0 && ago < 60_000) return 'now';
  if (ago >= 0 && ago < 3_600_000) return `${Math.floor(ago / 60_000)} min ago`;
  return date.toDateString() === new Date(now).toDateString()
    ? timeLabel(iso)
    : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);
}

/** A message's time of day, "6:12 PM" in the viewer's locale; empty when unreadable. */
export function timeLabel(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
}
