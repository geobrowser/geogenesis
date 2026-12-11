'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';

import { getDebateExtractedClaims } from '../api';
import { getGeoChatApiBaseUrl } from '../geo-chat-public-base-url';
import {
  type DebateMoment,
  type DebateMomentsPayload,
  type SlotNames,
  decodeDebateMoments,
  decodeSlotNames,
} from './debate-moments';

/** Its own key, apart from `debateQueryKeys.extractedClaims`: that one caches the raw, polled payload. */
export const debateMomentsQueryKey = (debateId: string) =>
  ['debates', 'moments-player', debateId.replace(/-/g, '').toLowerCase()] as const;

export type DebateMomentsState =
  /** Still reading. The player shows its loading card and plays nothing yet. */
  | { status: 'loading'; moments: []; slotNames: SlotNames }
  /** Read. `moments` is empty for a debate with no reel, which then opens in the full debate. */
  | { status: 'ready'; moments: DebateMoment[]; slotNames: SlotNames }
  /** The read failed. Treated like no reel: the full debate still plays. */
  | { status: 'error'; moments: []; slotNames: SlotNames };

/** How long a card waits for its moments; past it the read fails and the card plays the full debate. */
export const DEBATE_MOMENTS_READ_DEADLINE_MS = 3_000;

const NONE: [] = [];
const NO_NAMES: SlotNames = {};

/**
 * A debate's moments (GEO-3687), read from geo-chat's `GET /debates/{id}/claims`, the source the
 * debates app plays its reels from.
 *
 * The first read goes through `/api/debates/<id>/moments`, which serves that payload from a shared
 * cache; a re-read of a debate already read (Retry, or the moments editor after a re-cut) goes to
 * geo-chat directly, so it is never the cached copy.
 *
 * Public and read unsigned, so every viewer shares one cache entry per debate. Read once and not
 * polled: the ranking compare view shows finished debates, whose reel does not change under the
 * viewer (a re-cut gives new clip URLs, picked up once the route cache turns over, or by Retry). Not retried: a failed read
 * falls back to the full debate, which is a fine way to compare. A read still open at
 * {@link DEBATE_MOMENTS_READ_DEADLINE_MS} is aborted and fails the same way. `priority` is the
 * fetch's hint, taken by whichever caller starts the read.
 */
export function useDebateMoments(
  debateId: string,
  { enabled = true, priority }: { enabled?: boolean; priority?: RequestPriority } = {}
): DebateMomentsState {
  const queryClient = useQueryClient();
  const queryKey = debateMomentsQueryKey(debateId);
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const reread = (queryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0) > 0;
      const payload = await withDeadline(signal, DEBATE_MOMENTS_READ_DEADLINE_MS, deadline =>
        reread
          ? getDebateExtractedClaims(debateId, undefined, null, deadline, priority)
          : readCachedMoments(debateId, deadline, priority)
      );
      return {
        moments: decodeDebateMoments(payload as DebateMomentsPayload, getGeoChatApiBaseUrl()),
        slotNames: decodeSlotNames(payload as DebateMomentsPayload),
      };
    },
    enabled: enabled && Boolean(debateId),
    staleTime: Infinity,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });

  if (query.isError) return { status: 'error', moments: NONE, slotNames: NO_NAMES };
  if (query.data) return { status: 'ready', moments: query.data.moments, slotNames: query.data.slotNames };
  return { status: 'loading', moments: NONE, slotNames: NO_NAMES };
}

/** The moments route's path: the dashless lowercase id, its only cache key. */
export const debateMomentsRoutePath = (debateId: string) =>
  `/api/debates/${debateId.replace(/-/g, '').toLowerCase()}/moments`;

async function readCachedMoments(debateId: string, signal: AbortSignal, priority?: RequestPriority) {
  const response = await fetch(debateMomentsRoutePath(debateId), { signal, priority });
  if (!response.ok) throw new Error(`Moments read failed (${response.status})`);
  return (await response.json()) as unknown;
}

/** Runs `read` with a signal that aborts with `signal` or after `ms`, and rejects at `ms` either way. */
async function withDeadline<T>(signal: AbortSignal, ms: number, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Moments read timed out'));
    }, ms);
  });
  try {
    return await Promise.race([read(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}
