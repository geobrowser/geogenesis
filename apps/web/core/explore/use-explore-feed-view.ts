'use client';

import * as React from 'react';

import { normId } from '~/core/utils/norm-id';

import {
  type ExploreFeedSearchParams,
  type ExplorePageSort,
  exploreFeedSearch,
  parseExploreFeedSearch,
} from './explore-feed-params';

/** What the top bar shows and the feed follows: tab, sort, Top's range and format. */
export type ExploreFeedView = ExploreFeedSearchParams;

const VIEW_KEYS = ['tab', 'sort', 'time', 'format'] as const;

/** The view a reader lands on: Featured, the page's opening sort, every format. */
export function defaultExploreFeedView(fallbackSort: ExplorePageSort): ExploreFeedView {
  return { tab: null, sort: fallbackSort, time: null, format: 'all' };
}

/**
 * Reads the view from a query string. A sort the page does not offer (For you while it is off) reads
 * as the opening sort, as a missing one does.
 */
export function readExploreFeedView(
  search: string,
  fallbackSort: ExplorePageSort,
  sortOptions: readonly ExplorePageSort[]
): ExploreFeedView {
  const parsed = parseExploreFeedSearch(search, fallbackSort);
  if (sortOptions.includes(parsed.sort)) return parsed;
  return { ...parsed, sort: fallbackSort, time: null };
}

/**
 * `current` with the view's keys rewritten and everything else (`entry`, campaign params) kept. The
 * opening view writes no keys, so a reader who goes back to it gets the plain URL.
 */
export function writeExploreFeedSearch(current: string, view: ExploreFeedView, fallbackSort: ExplorePageSort): string {
  const next = new URLSearchParams(current);
  for (const key of VIEW_KEYS) next.delete(key);
  const isDefault = view.tab === null && view.format === 'all' && view.sort === fallbackSort;
  if (!isDefault) {
    for (const [key, value] of new URLSearchParams(exploreFeedSearch(view))) next.set(key, value);
  }
  const search = next.toString();
  return search ? `?${search}` : '';
}

function sameView(a: ExploreFeedView, b: ExploreFeedView): boolean {
  return a.tab === b.tab && a.sort === b.sort && a.time === b.time && a.format === b.format;
}

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;

/**
 * GEO-3966. Explore's view, kept in the URL with `history.replaceState`: a tab, sort or format change
 * costs no RSC round trip, keeps the feed caches, and adds no history entry, so Back leaves Explore
 * rather than stepping through tabs.
 *
 * The URL wins over the server's props. Back to Explore after a replaceState restores the route's
 * original props under the rewritten URL (memory: replaceState pathname + Back), so the view is read
 * from `window.location.search` on the client's first render, again before paint, and on every `popstate`.
 *
 * `featuredTabIds` checks the tab once the browse sidebar's data is known (null until then): a tab that
 * is not a featured space reads as Featured, and the URL is corrected.
 */
export function useExploreFeedView({
  initialSearch,
  fallbackSort,
  sortOptions,
  featuredTabIds,
}: {
  /** The query string the server rendered with. */
  initialSearch: string;
  fallbackSort: ExplorePageSort;
  sortOptions: readonly ExplorePageSort[];
  featuredTabIds: readonly string[] | null;
}): [ExploreFeedView, (view: ExploreFeedView) => void] {
  // On the client the URL from the start: Back after a replaceState hands this the route's old props,
  // and a first render on them would mount the feed on the old view (and fetch it) before the
  // effect below corrects it. During hydration the two are the same request's search.
  const [view, setViewState] = React.useState<ExploreFeedView>(() =>
    readExploreFeedView(
      typeof window === 'undefined' ? initialSearch : window.location.search,
      fallbackSort,
      sortOptions
    )
  );

  const syncFromUrl = React.useEffectEvent(() => {
    const fromUrl = readExploreFeedView(window.location.search, fallbackSort, sortOptions);
    setViewState(current => (sameView(current, fromUrl) ? current : fromUrl));
  });
  useIsomorphicLayoutEffect(() => {
    syncFromUrl();
    const onPopState = () => syncFromUrl();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const setView = React.useCallback(
    (next: ExploreFeedView) => {
      setViewState(next);
      const search = writeExploreFeedSearch(window.location.search, next, fallbackSort);
      // `null` state: Next.js keeps its own router state and syncs `useSearchParams` with the new URL.
      window.history.replaceState(null, '', `${window.location.pathname}${search}${window.location.hash}`);
    },
    [fallbackSort]
  );

  const tabIsUnknown =
    view.tab !== null && featuredTabIds !== null && !featuredTabIds.some(id => normId(id) === view.tab);
  React.useEffect(() => {
    if (tabIsUnknown) setView({ ...view, tab: null });
  }, [tabIsUnknown, setView, view]);

  return [tabIsUnknown ? { ...view, tab: null } : view, setView];
}
