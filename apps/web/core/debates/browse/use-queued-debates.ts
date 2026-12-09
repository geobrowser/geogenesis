'use client';

import { type UseQueryResult, useQueries } from '@tanstack/react-query';

import * as React from 'react';

import { type Debate, type DebateMediaResponse, getDebate, getDebateMedia } from '~/core/debates/api';
import { debateQueryKeys, debateQueryNetworkOptions, useGeoChatAuth } from '~/core/debates/hooks';
import { useParticipantAvatars, withRowParticipantAvatars } from '~/core/debates/participant-avatars';
import { hasProcessedVideo, isWatchableDebate } from '~/core/debates/playback-utils';

import type { FullscreenQueueEntry } from './fullscreen-queue';

/** How many queued debates past the ones it needs are read at once. */
const QUEUE_READ_STEP = 5;

export type QueuedDebate = { debate: Debate; spaceId: string };

export type QueuedDebates = {
  /** Playable debates in queue order, up to the first one still being read. */
  debates: QueuedDebate[];
  /** Whether the first entry (the debate full screen opened on) has been read either way. */
  firstSettled: boolean;
  /** Every entry has been read: whatever comes next needs another page of the feed. */
  exhausted: boolean;
};

type Read<T> = { data: T | undefined; pending: boolean };

const readOf = <T>(results: UseQueryResult<T>[]): Read<T>[] =>
  results.map(result => ({ data: result.data, pending: result.isPending }));

/**
 * GEO-3973. The queue's debates, read by id in its order: each debate's row and its media readiness,
 * through the same queries (and cache) as `useDebate` and `useProcessedVideoDebateIds`, so a debate
 * Explore's card already read costs nothing here.
 *
 * Kept in order without holes: the list stops at the first entry still being read, so a debate that
 * resolves late is never slotted in above one already on screen. An entry that can't play (gone, not
 * watchable, no processed video, a failed read) is passed over, as the space feed passes over it.
 *
 * Reads enough of the queue to show `wanted` debates, a step at a time, never the whole of it.
 */
export function useQueuedDebates(entries: readonly FullscreenQueueEntry[], wanted: number): QueuedDebates {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  const [readCount, setReadCount] = React.useState(() => Math.min(entries.length, wanted + QUEUE_READ_STEP));
  const ids = React.useMemo(() => entries.slice(0, readCount).map(entry => entry.debateId), [entries, readCount]);
  const enabled = ids.length > 0;
  const token = authenticated ? getPrivyIdentityToken : undefined;
  const account = authenticated ? accountKey : null;

  const rows = useQueries({
    queries: ids.map(debateId => ({
      ...debateQueryNetworkOptions,
      queryKey: debateQueryKeys.debate(debateId),
      queryFn: ({ signal }: { signal?: AbortSignal }) => getDebate(debateId, token, account, signal),
      enabled,
    })),
    combine: readOf<Debate>,
  });

  // Readiness only for rows that could play, as the space feed asks it only of watchable debates.
  const watchableIds = React.useMemo(
    () => ids.filter((_, index) => rows[index]?.data != null && isWatchableDebate(rows[index].data)),
    [ids, rows]
  );
  const mediaReads = useQueries({
    queries: watchableIds.map(debateId => ({
      ...debateQueryNetworkOptions,
      queryKey: debateQueryKeys.media(debateId),
      staleTime: 30_000,
      queryFn: ({ signal }: { signal?: AbortSignal }) => getDebateMedia(debateId, token, account, signal),
      enabled,
    })),
    combine: readOf<DebateMediaResponse>,
  });

  const participants = React.useMemo(() => rows.flatMap(row => row.data?.participants ?? []), [rows]);
  const withAvatar = useParticipantAvatars(participants, enabled);

  const walked = React.useMemo(() => {
    const mediaById = new Map(watchableIds.map((id, index) => [id, mediaReads[index]]));
    const debates: QueuedDebate[] = [];
    let settled = 0;
    for (let index = 0; index < ids.length; index += 1) {
      const row = rows[index]!;
      if (row.pending) break;
      const debate = row.data;
      if (debate != null && isWatchableDebate(debate)) {
        const media = mediaById.get(ids[index]!);
        if (!media || media.pending) break;
        if (hasProcessedVideo(media.data)) {
          debates.push({
            debate: withRowParticipantAvatars(debate, withAvatar),
            spaceId: entries[index]!.spaceId,
          });
        }
      }
      settled = index + 1;
    }
    return { debates, settled };
  }, [entries, ids, rows, watchableIds, mediaReads, withAvatar]);

  // Read further once what has been read is settled and still short of what is wanted.
  const needsMore = walked.settled === ids.length && walked.debates.length < wanted && readCount < entries.length;
  React.useEffect(() => {
    if (needsMore) setReadCount(count => Math.min(entries.length, count + QUEUE_READ_STEP));
  }, [needsMore, entries.length]);

  return {
    debates: walked.debates,
    firstSettled: walked.settled > 0 || entries.length === 0,
    exhausted: walked.settled === entries.length,
  };
}
