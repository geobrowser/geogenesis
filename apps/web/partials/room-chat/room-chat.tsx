'use client';

import * as React from 'react';

import cx from 'classnames';
import Textarea from 'react-textarea-autosize';

import { Avatar } from '~/design-system/avatar';

import type { RoomChatComposer, RoomChatMessage, RoomChatStatus } from './types';

export const ROOM_CHAT_COPY = {
  empty: 'No messages yet.',
  loading: 'Loading messages…',
  failed: 'Could not load the chat.',
  retry: 'Try again',
  deleted: 'Message deleted',
  edited: 'edited',
  sending: 'Sending…',
  send: 'Send',
  edit: 'Edit',
  delete: 'Delete',
  save: 'Save',
  cancel: 'Cancel',
  confirmDelete: 'Delete this message?',
  newMessages: 'New messages',
  placeholder: 'Send a message…',
  sendFailed: 'Could not send. Try again.',
  editFailed: 'Could not save the edit. Try again.',
  deleteFailed: 'Could not delete. Try again.',
} as const;

/** Messages from one person this close together share one header. */
const GROUPING_WINDOW_MS = 5 * 60_000;
/** Within this many pixels of the bottom counts as reading the latest. */
const STICK_TO_BOTTOM_PX = 48;

type Props = {
  /** Oldest first. */
  messages: RoomChatMessage[];
  status: RoomChatStatus;
  onRetry?: () => void;
  composer: RoomChatComposer;
  /** Dashless or dashed; compared with `sameId`. */
  viewerId: string | null;
  /** Edit a message of the viewer's own; absent where editing is not offered. */
  onEdit?: (id: string, body: string) => Promise<void>;
  /** Delete a message; the view offers it on the viewer's own and, with `canDeleteAny`, on everyone's. */
  onDelete?: (id: string) => Promise<void>;
  canDeleteAny?: boolean;
  /** Turns a failed send, edit or delete into a line to show; the generic copy when absent. */
  errorMessage?: (error: unknown, fallback: string) => string;
  /** The list's accessible name. */
  label: string;
  emptyLabel?: string;
  className?: string;
};

/**
 * A room's text chat (GEO-3138): the messages, then a composer. Knows nothing about where the
 * messages come from, so a lobby, a watched debate and a space's chat (GEO-3422) can share it.
 */
export function RoomChat({
  messages,
  status,
  onRetry,
  composer,
  viewerId,
  onEdit,
  onDelete,
  canDeleteAny = false,
  errorMessage = defaultErrorMessage,
  label,
  emptyLabel = ROOM_CHAT_COPY.empty,
  className,
}: Props) {
  const listRef = React.useRef<HTMLOListElement>(null);
  const atBottomRef = React.useRef(true);
  const [unseen, setUnseen] = React.useState(false);
  const lastId = messages.at(-1)?.id ?? null;
  const lastIsOwn = viewerId !== null && messages.length > 0 && sameAuthor(messages.at(-1)!.author.id, viewerId);

  // Follows new messages while the reader is at the bottom, and always for their own.
  React.useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || lastId === null) return;
    if (atBottomRef.current || lastIsOwn) {
      list.scrollTop = list.scrollHeight;
      setUnseen(false);
    } else {
      setUnseen(true);
    }
  }, [lastId, lastIsOwn]);

  const onScroll = () => {
    const list = listRef.current;
    if (!list) return;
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

  return (
    <div className={cx('relative flex min-h-0 flex-col', className)} data-testid="room-chat">
      {status === 'loading' && messages.length === 0 ? (
        <ChatNotice>{ROOM_CHAT_COPY.loading}</ChatNotice>
      ) : status === 'error' && messages.length === 0 ? (
        <ChatNotice>
          {ROOM_CHAT_COPY.failed}
          {onRetry ? (
            <button type="button" onClick={onRetry} className="ml-2 text-text underline">
              {ROOM_CHAT_COPY.retry}
            </button>
          ) : null}
        </ChatNotice>
      ) : messages.length === 0 ? (
        <ChatNotice>{emptyLabel}</ChatNotice>
      ) : (
        <ol
          ref={listRef}
          onScroll={onScroll}
          aria-label={label}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-2"
        >
          {messages.map((message, index) => {
            const previous = messages[index - 1];
            const grouped =
              previous !== undefined &&
              !previous.deleted &&
              sameAuthor(previous.author.id, message.author.id) &&
              Date.parse(message.createdAt) - Date.parse(previous.createdAt) < GROUPING_WINDOW_MS;
            const own = viewerId !== null && sameAuthor(message.author.id, viewerId);
            return (
              <ChatRow
                key={message.id}
                message={message}
                showHeader={!grouped}
                onEdit={own && onEdit ? onEdit : undefined}
                onDelete={onDelete && (own || canDeleteAny) ? onDelete : undefined}
                errorMessage={errorMessage}
              />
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
          {ROOM_CHAT_COPY.newMessages}
        </button>
      ) : null}

      <ChatComposer composer={composer} errorMessage={errorMessage} />
    </div>
  );
}

function ChatNotice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-24 flex-1 items-center justify-center px-4 text-center text-metadata text-grey-04">
      <p>{children}</p>
    </div>
  );
}

function ChatRow({
  message,
  showHeader,
  onEdit,
  onDelete,
  errorMessage,
}: {
  message: RoomChatMessage;
  showHeader: boolean;
  onEdit?: (id: string, body: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  errorMessage: (error: unknown, fallback: string) => string;
}) {
  const [mode, setMode] = React.useState<'read' | 'editing' | 'confirm_delete'>('read');
  const [draft, setDraft] = React.useState(message.body);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const actionable = !message.deleted && !message.pending;

  const save = async () => {
    const body = draft.trim();
    if (!onEdit || body === '' || busy) return;
    if (body === message.body) return setMode('read');
    setBusy(true);
    setError(null);
    try {
      await onEdit(message.id, body);
      setMode('read');
    } catch (cause) {
      setError(errorMessage(cause, ROOM_CHAT_COPY.editFailed));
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
      setError(errorMessage(cause, ROOM_CHAT_COPY.deleteFailed));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li
      className={cx('group relative flex gap-2 px-3', showHeader ? 'pt-2' : 'pt-0.5')}
      data-testid="room-chat-message"
    >
      <div className="w-7 shrink-0">
        {showHeader ? (
          <span className="block size-7 overflow-hidden rounded-full">
            <Avatar avatarUrl={message.author.avatarUrl} value={message.author.avatarSeed} size={28} />
          </span>
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        {showHeader ? (
          <div className="flex items-baseline gap-1.5">
            <span className="truncate text-metadataMedium text-text">{message.author.name}</span>
            <time dateTime={message.createdAt} className="shrink-0 text-footnote text-grey-04">
              {timeLabel(message.createdAt)}
            </time>
          </div>
        ) : null}
        {message.deleted ? (
          <p className="text-metadata text-grey-04 italic">{ROOM_CHAT_COPY.deleted}</p>
        ) : mode === 'editing' ? (
          <form
            onSubmit={event => {
              event.preventDefault();
              void save();
            }}
            className="flex flex-col gap-1.5"
          >
            <Textarea
              value={draft}
              onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Escape') setMode('read');
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void save();
                }
              }}
              aria-label="Edit message"
              autoFocus
              minRows={1}
              maxRows={5}
              className="w-full resize-none rounded-md border border-grey-02 bg-white px-2 py-1 text-metadata text-text focus:outline-hidden"
            />
            <div className="flex gap-2">
              <SmallButton type="submit" disabled={busy || draft.trim() === ''}>
                {ROOM_CHAT_COPY.save}
              </SmallButton>
              <SmallButton onClick={() => setMode('read')}>{ROOM_CHAT_COPY.cancel}</SmallButton>
            </div>
          </form>
        ) : (
          <p
            className={cx(
              'text-metadata wrap-break-word whitespace-pre-wrap text-text',
              message.pending && 'opacity-60'
            )}
          >
            {message.body}
            {message.editedAt ? (
              <span className="ml-1 text-footnote text-grey-04">({ROOM_CHAT_COPY.edited})</span>
            ) : null}
          </p>
        )}
        {message.pending ? <p className="text-footnote text-grey-04">{ROOM_CHAT_COPY.sending}</p> : null}
        {mode === 'confirm_delete' ? (
          <div className="mt-1 flex items-center gap-2" role="group" aria-label={ROOM_CHAT_COPY.confirmDelete}>
            <span className="text-footnote text-grey-04">{ROOM_CHAT_COPY.confirmDelete}</span>
            <SmallButton onClick={() => void remove()} disabled={busy} danger>
              {ROOM_CHAT_COPY.delete}
            </SmallButton>
            <SmallButton onClick={() => setMode('read')}>{ROOM_CHAT_COPY.cancel}</SmallButton>
          </div>
        ) : null}
        {error ? (
          <p className="text-footnote text-red-01" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      {actionable && mode === 'read' && (onEdit || onDelete) ? (
        // Visible on hover and focus; always on a touch screen, which has no hover.
        <div className="absolute top-1 right-2 flex gap-1 rounded-md border border-grey-02 bg-white opacity-0 shadow-light group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:self-start [@media(hover:none)]:border-0 [@media(hover:none)]:opacity-100 [@media(hover:none)]:shadow-none">
          {onEdit ? (
            <SmallButton
              onClick={() => {
                setDraft(message.body);
                setError(null);
                setMode('editing');
              }}
              aria-label={`${ROOM_CHAT_COPY.edit} message`}
            >
              {ROOM_CHAT_COPY.edit}
            </SmallButton>
          ) : null}
          {onDelete ? (
            <SmallButton
              onClick={() => {
                setError(null);
                setMode('confirm_delete');
              }}
              aria-label={`${ROOM_CHAT_COPY.delete} message`}
            >
              {ROOM_CHAT_COPY.delete}
            </SmallButton>
          ) : null}
        </div>
      ) : null}
    </li>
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

function ChatComposer({
  composer,
  errorMessage,
}: {
  composer: RoomChatComposer;
  errorMessage: (error: unknown, fallback: string) => string;
}) {
  const [draft, setDraft] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  if (composer.kind === 'none') return null;
  if (composer.kind === 'closed') {
    return <p className="border-t border-grey-02 px-3 py-2.5 text-footnote text-grey-04">{composer.reason}</p>;
  }
  if (composer.kind === 'sign_in') {
    return (
      <div className="border-t border-grey-02 p-2">
        <button
          type="button"
          onClick={composer.onSignIn}
          className="w-full rounded-md border border-grey-02 px-3 py-2 text-left text-metadata text-grey-04 hover:text-text"
        >
          {composer.label}
        </button>
      </div>
    );
  }

  const send = async () => {
    const body = draft.trim();
    if (body === '' || sending) return;
    setSending(true);
    setError(null);
    try {
      await composer.onSend(body);
      setDraft('');
    } catch (cause) {
      setError(errorMessage(cause, ROOM_CHAT_COPY.sendFailed));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="border-t border-grey-02 p-2">
      {error ? (
        <p className="px-1 pb-1 text-footnote text-red-01" role="alert">
          {error}
        </p>
      ) : null}
      <form
        onSubmit={event => {
          event.preventDefault();
          void send();
        }}
        className="flex items-end gap-2"
      >
        <Textarea
          value={draft}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          aria-label="Message"
          placeholder={composer.placeholder ?? ROOM_CHAT_COPY.placeholder}
          minRows={1}
          maxRows={5}
          maxLength={composer.maxLength}
          className="max-h-28 flex-1 resize-none rounded-md border border-grey-02 bg-white px-2 py-1.5 text-metadata text-text placeholder:text-grey-03 focus:outline-hidden"
        />
        <button
          type="submit"
          disabled={sending || draft.trim() === ''}
          className="shrink-0 rounded-md bg-text px-3 py-1.5 text-metadataMedium text-white disabled:opacity-40"
        >
          {ROOM_CHAT_COPY.send}
        </button>
      </form>
    </div>
  );
}

function defaultErrorMessage(_error: unknown, fallback: string) {
  return fallback;
}

/** geo-chat spells ids dashed in some fields and dashless in others. */
function sameAuthor(a: string, b: string) {
  return a.replaceAll('-', '').toLowerCase() === b.replaceAll('-', '').toLowerCase();
}

function timeLabel(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
}
