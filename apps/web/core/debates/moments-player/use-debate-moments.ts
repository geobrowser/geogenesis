'use client';

import { useQuery } from '@tanstack/react-query';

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
 * Public and read unsigned, so every viewer shares one cache entry per debate. Read once and not
 * polled: the ranking compare view shows finished debates, whose reel does not change under the
 * viewer (a re-cut gives new clip URLs, picked up on the next visit). Not retried: a failed read
 * falls back to the full debate, which is a fine way to compare. A read still open at
 * {@link DEBATE_MOMENTS_READ_DEADLINE_MS} is aborted and fails the same way. `priority` is the
 * fetch's hint, taken by whichever caller starts the read.
 */
export function useDebateMoments(
  debateId: string,
  { enabled = true, priority }: { enabled?: boolean; priority?: RequestPriority } = {}
): DebateMomentsState {
  const query = useQuery({
    queryKey: debateMomentsQueryKey(debateId),
    queryFn: async ({ signal }) => {
      const payload = await withDeadline(signal, DEBATE_MOMENTS_READ_DEADLINE_MS, deadline =>
        getDebateExtractedClaims(debateId, undefined, null, deadline, priority)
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
