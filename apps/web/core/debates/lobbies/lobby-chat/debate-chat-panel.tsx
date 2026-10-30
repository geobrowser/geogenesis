'use client';

import { useQuery } from '@tanstack/react-query';

import * as React from 'react';

import { useFeatureFlag } from '~/core/state/feature-flags';

import { Close } from '~/design-system/icons/close';
import { Text } from '~/design-system/text';

import { RoomChat } from '~/partials/room-chat/room-chat';

import { PILL_ACTION_CLASS } from '../../browse/pill-action';
import { getLobbyChat } from '../lobby-watch/lobby-watch-api';
import { type LobbyChatState, lobbyChatKeyId, withChatPage, withOlderChatPage } from './lobby-chat-state';
import { roomChatMessages } from './use-lobby-chat';

export const DEBATE_CHAT_COPY = {
  title: 'Live chat',
  pill: (count: number, more: boolean) => `Live chat (${count}${more ? '+' : ''})`,
  close: 'Close',
  older: 'Show older messages',
} as const;

/** One read, signed out included; the chat of a published debate no longer changes but by a delete. */
const debateChatKey = (debateId: string) => ['debates', 'debate-chat', lobbyChatKeyId({ kind: 'debate', debateId })];
const PUBLISHED_STALE_MS = 5 * 60_000;
/** The page size the route answers with by default. */
const PAGE = 50;

/**
 * The chat from when a debate was watched live (GEO-3138), read from geo-chat. `null` until read,
 * and for a debate with none or without the flag.
 */
export function usePublishedDebateChat(debateId: string, enabled: boolean) {
  const flag = useFeatureFlag('lobbyWatching');
  return useQuery({
    queryKey: debateChatKey(debateId),
    // No account: everyone reads the same published chat.
    queryFn: async ({ signal }) =>
      withChatPage(undefined, await getLobbyChat({ kind: 'debate', debateId }, { auth: null, signal })),
    enabled: flag && enabled,
    staleTime: PUBLISHED_STALE_MS,
    // A debate that never started from a lobby has no chat (`404 debate_not_found`); that is the answer.
    retry: false,
  });
}

/** The feed's pill, only when the debate's chat has messages. Read for the debate on screen. */
export function DebateChatPill({
  debateId,
  enabled,
  open,
  onOpen,
}: {
  debateId: string;
  enabled: boolean;
  open: boolean;
  onOpen: () => void;
}) {
  const chat = usePublishedDebateChat(debateId, enabled).data;
  const count = chat?.messages.filter(message => !message.deleted_at).length ?? 0;
  if (count === 0) return null;
  const label = DEBATE_CHAT_COPY.pill(count, Boolean(chat?.nextBefore));
  return (
    <button
      type="button"
      data-geo-analytics-label="Debate chat"
      data-geo-analytics-intent="debate_action"
      aria-expanded={open}
      onClick={onOpen}
      className={`${PILL_ACTION_CLASS} shrink-0 px-2.5 text-metadataMedium text-text`}
    >
      {label}
    </button>
  );
}

/** The feed's side panel for a published debate's chat: read-only, signed out too. */
export function DebateChatPanel({ debateId, onClose }: { debateId: string; onClose: () => void }) {
  const query = usePublishedDebateChat(debateId, true);
  const [olderState, setOlderState] = React.useState<LobbyChatState | null>(null);
  const state = olderState ?? query.data;
  const messages = React.useMemo(() => roomChatMessages(state, null), [state]);
  const [loadingOlder, setLoadingOlder] = React.useState(false);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const loadOlder = () => {
    if (!state?.nextBefore || loadingOlder) return;
    setLoadingOlder(true);
    getLobbyChat({ kind: 'debate', debateId }, { before: state.nextBefore, auth: null })
      .then(page => setOlderState(withOlderChatPage(state, page)))
      .catch(() => undefined)
      .finally(() => setLoadingOlder(false));
  };

  return (
    <aside
      className="flex w-[360px] shrink-0 flex-col border-l border-divider bg-white md:w-full"
      data-testid="debate-chat-panel"
    >
      <header className="flex items-center justify-between px-5 py-4">
        <Text as="h2" variant="cardEntityTitle" color="text">
          {DEBATE_CHAT_COPY.title}
        </Text>
        <button
          type="button"
          data-geo-analytics-label="Close debate chat panel"
          data-geo-analytics-intent="debate_side_panel_action"
          aria-label={DEBATE_CHAT_COPY.close}
          onClick={onClose}
          className="text-grey-04 hover:text-text"
        >
          <Close />
        </button>
      </header>
      {state?.nextBefore && messages.length >= PAGE ? (
        <button
          type="button"
          onClick={loadOlder}
          disabled={loadingOlder}
          className="mx-5 mb-2 self-start text-footnoteMedium text-grey-04 hover:text-text disabled:opacity-40"
        >
          {DEBATE_CHAT_COPY.older}
        </button>
      ) : null}
      <RoomChat
        className="min-h-0 flex-1"
        label={DEBATE_CHAT_COPY.title}
        messages={messages}
        status={state ? 'ready' : query.isError ? 'error' : 'loading'}
        onRetry={() => void query.refetch()}
        composer={{ kind: 'none' }}
        viewerId={null}
      />
    </aside>
  );
}
