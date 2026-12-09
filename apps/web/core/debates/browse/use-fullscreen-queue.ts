'use client';

import * as React from 'react';

import { getCachedIdentityToken } from '~/core/auth/identity-token';
import { exploreFeedQueryOptions } from '~/core/explore/explore-feed-query';
import { composeExploreRows, exploreDebateOrder } from '~/core/explore/explore-rows';
import type { ExploreFeedResult } from '~/core/explore/fetch-explore-feed';
import { composeSeenPages } from '~/core/explore/seen-demotion/hide-seen';
import { readSeenDemotionPageConfig } from '~/core/explore/seen-demotion/seen-demotion-config';
import { seenStore } from '~/core/explore/seen-demotion/seen-store';

import {
  type FullscreenHistoryMarker,
  type FullscreenQueueEntry,
  type FullscreenQueueFeed,
  type FullscreenQueueRecord,
  appendQueueEntries,
  noteFullscreenDebate,
  noteFullscreenLeft,
  queueFrom,
  readFullscreenHistoryMarker,
  readFullscreenQueue,
  tagFullscreenHistoryEntry,
  updateFullscreenQueue,
} from './fullscreen-queue';

/** A record this young was written by the click that opened this page, so Back returns to Explore. */
const JUST_OPENED_MS = 60_000;

/**
 * Each queue's Back marker, once a page has latched it, for the life of the document. Next's own
 * navigations replace `history.state` without our keys, and one of them (the route catching up with
 * the URL, `ResyncRouteToUrl`) remounts the page, which would find the entry untagged.
 */
const latchedMarkers = new Map<string, FullscreenHistoryMarker>();

export type FullscreenQueue = {
  entries: FullscreenQueueEntry[];
  /** No more debates will come: the feed has no next page, or asking for it failed. */
  ended: boolean;
  loadingMore: boolean;
  /** Asks the feed for its next page. Ignored while one is loading or once {@link ended}. */
  onNearEnd: () => void;
  /** Notes the debate on screen, for Explore to bring its card into view on return. */
  onActiveChange: (debateId: string) => void;
  /** Where Close goes when there is no Explore entry to go Back to. */
  returnHref: string;
  /**
   * This page's history entry was pushed from the queue's source, so Close is a browser Back. Read
   * once at mount: Next drops our keys from `history.state` on a refresh (a sign-in calls one), and
   * the feed puts {@link historyMarker} back on its next URL write.
   */
  backToSource: boolean;
  historyMarker: FullscreenHistoryMarker | null;
};

/**
 * The page after `feed.nextPageParam`, as the debates Explore would show on it: seen-hiding applied
 * with this browser's live record, then the debate rows in order. Composed as a later page among the
 * debates already queued (`known`), as Explore composes it after its earlier pages: no lead swap, and
 * reserve debates an earlier page took are not taken again. Exported for tests.
 */
export async function fetchQueuePage(
  feed: FullscreenQueueFeed,
  known: readonly FullscreenQueueEntry[] = [],
  signal?: AbortSignal
): Promise<{ entries: FullscreenQueueEntry[]; nextPageParam: string | null }> {
  const options = exploreFeedQueryOptions(feed.input, {
    viewerAddress: feed.viewerAddress,
    identityToken: feed.sendIdentityToken && feed.viewerAddress !== null ? getCachedIdentityToken : null,
    anonymousFirstPage: false,
  });
  const page: ExploreFeedResult = await options.queryFn({ pageParam: feed.nextPageParam ?? undefined, signal });
  const items = composeSeenPages(
    [{ items: page.items, reserve: page.reserve, config: readSeenDemotionPageConfig(page.seenDemotion) }],
    {
      snapshot: seenStore().snapshot(),
      nowSec: Math.floor(Date.now() / 1000),
      shown: known.map(entry => entry.debateId),
      leadOnFirstPage: false,
    }
  );
  return {
    entries: exploreDebateOrder(composeExploreRows({ feed: items }).rows).map(item => ({
      debateId: item.entityId,
      spaceId: item.spaceId,
    })),
    nextPageParam: page.nextCursor ?? null,
  };
}

type State =
  | { status: 'reading' }
  | { status: 'none' }
  | {
      status: 'queued';
      record: FullscreenQueueRecord;
      entries: FullscreenQueueEntry[];
      historyMarker: FullscreenHistoryMarker | null;
    };

/**
 * GEO-3973. The queue full screen was opened with (`?fq=`), from the debate `anchorId` on. Read after
 * mount, since it lives in this tab's sessionStorage: until then `status` is 'reading', and 'none'
 * means a cold link (no `fq`, or a record this tab does not have), which plays the single debate.
 */
export function useFullscreenQueue(
  nonce: string | null,
  anchorId: string
): { status: 'reading' | 'none' } | { status: 'queued'; queue: FullscreenQueue } {
  const [state, setState] = React.useState<State>(() => (nonce ? { status: 'reading' } : { status: 'none' }));
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [ended, setEnded] = React.useState(false);

  React.useEffect(() => {
    if (!nonce) return;
    const record = readFullscreenQueue(nonce);
    const entries = record ? queueFrom(record.entries, anchorId) : null;
    if (!record || !entries) {
      setState({ status: 'none' });
      return;
    }
    // Pushed from Explore just now: Close can be a browser Back to it. A reload keeps the tag.
    let historyMarker: FullscreenHistoryMarker | null = readFullscreenHistoryMarker().geoFrom
      ? { geoFrom: record.source, geoFromQueue: record.nonce }
      : null;
    if (!historyMarker && (latchedMarkers.has(record.nonce) || Date.now() - record.createdAt < JUST_OPENED_MS)) {
      historyMarker = { geoFrom: record.source, geoFromQueue: record.nonce };
      tagFullscreenHistoryEntry(historyMarker);
    }
    if (historyMarker) latchedMarkers.set(record.nonce, historyMarker);
    setEnded(record.feed?.nextPageParam == null);
    setState({ status: 'queued', record, entries, historyMarker });
    // Read once: the caller latches the nonce and the anchor for the life of the page.
  }, [nonce, anchorId]);

  const loading = React.useRef(false);
  const onNearEnd = React.useCallback(() => {
    if (state.status !== 'queued' || loading.current || ended) return;
    const stored = readFullscreenQueue(state.record.nonce);
    const feed = stored?.feed ?? state.record.feed;
    if (!feed || feed.nextPageParam == null) {
      setEnded(true);
      return;
    }
    loading.current = true;
    setLoadingMore(true);
    // Every debate already queued, the ones above the click too: Explore showed them all.
    const known = appendQueueEntries(stored?.entries ?? state.record.entries, state.entries);
    fetchQueuePage(feed, known)
      .then(page => {
        const nextFeed = { ...feed, nextPageParam: page.nextPageParam };
        const fallback = { ...state.record, feed: nextFeed, entries: appendQueueEntries(known, page.entries) };
        const next =
          updateFullscreenQueue(state.record.nonce, record => ({
            ...record,
            feed: nextFeed,
            entries: appendQueueEntries(record.entries, page.entries),
          })) ?? fallback;
        setState(current => {
          if (current.status !== 'queued') return current;
          // The list on screen is the record from the debate it starts at, so a remount reads the same.
          const entries = queueFrom(next.entries, current.entries[0]!.debateId);
          return { ...current, record: { ...current.record, feed: nextFeed }, entries: entries ?? current.entries };
        });
        // A cursor that did not move would ask for the same page forever.
        if (page.nextPageParam == null || page.nextPageParam === feed.nextPageParam) setEnded(true);
      })
      .catch(() => setEnded(true))
      .finally(() => {
        loading.current = false;
        setLoadingMore(false);
      });
  }, [state, ended]);

  const nonceForNotes = state.status === 'queued' ? state.record.nonce : null;
  const onActiveChange = React.useCallback(
    (debateId: string) => {
      if (nonceForNotes) noteFullscreenDebate(nonceForNotes, debateId);
    },
    [nonceForNotes]
  );
  // Leaving full screen is when Explore's "coming back" clock starts, not the last move: one debate
  // can be watched for longer than that window. Runs before Explore's mount effects read it.
  React.useEffect(() => {
    if (!nonceForNotes) return;
    return () => noteFullscreenLeft(nonceForNotes);
  }, [nonceForNotes]);

  const queue = React.useMemo<FullscreenQueue | null>(
    () =>
      state.status === 'queued'
        ? {
            entries: state.entries,
            ended,
            loadingMore,
            onNearEnd,
            onActiveChange,
            returnHref: state.record.returnHref,
            backToSource: state.historyMarker != null,
            historyMarker: state.historyMarker,
          }
        : null,
    [state, ended, loadingMore, onNearEnd, onActiveChange]
  );

  if (queue) return { status: 'queued', queue };
  return { status: state.status === 'reading' ? 'reading' : 'none' };
}
