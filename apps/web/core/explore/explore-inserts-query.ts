import type { ExplorePageSort } from './explore-feed-params';
import { feedRequestSignal } from './explore-feed-query';
import type { ExploreTime } from './fetch-explore-feed';
import type { ExploreInsertsPage } from './fetch-explore-inserts';

/**
 * Above the route's per-stream budget (1.8 s), so a stream the server answered in time is never
 * discarded by the browser, and short enough that a hung request ends while the reader is still on
 * the first page.
 */
export const EXPLORE_INSERTS_REQUEST_TIMEOUT_MS = 2_500;

export const EXPLORE_INSERTS_ENDPOINT = '/api/explore/feed/inserts';

export type ExploreInsertsParams = {
  sort: ExplorePageSort;
  /** Top's range; undefined everywhere else. */
  time: ExploreTime | undefined;
  /** The one space a tab names, or null for the featured scope. */
  spaceId: string | null;
  /**
   * GEO-3966. The Topics format: the topic stream alone, a full page at a time (`only=topics`), as
   * the feed itself rather than between debates.
   */
  only?: 'topics';
};

/**
 * For you readers get Best's inserts (they are the same for everyone), so the two share one cache.
 * The topic stream ranks by links and reads no sort or range, so the Topics format sends Best
 * whatever the menu says: a sort change there is a cache hit, not the same topics fetched again.
 */
function insertsSort(params: ExploreInsertsParams): ExplorePageSort {
  return params.sort === 'for-you' || params.only === 'topics' ? 'best' : params.sort;
}

export function buildInsertsQuery(params: ExploreInsertsParams, cursor: string | undefined): string {
  const sp = new URLSearchParams();
  const sort = insertsSort(params);
  sp.set('sort', sort);
  if (sort === 'top' && params.time !== undefined) sp.set('time', params.time);
  if (params.spaceId) sp.set('spaceIds', params.spaceId);
  if (params.only) sp.set('only', params.only);
  if (cursor) sp.set('cursor', cursor);
  return sp.toString();
}

export async function fetchExploreInsertsPage(
  params: ExploreInsertsParams,
  cursor: string | undefined,
  signal?: AbortSignal
): Promise<ExploreInsertsPage> {
  // No credentials: the route never reads them, and the URL alone is its cache key.
  const res = await fetch(`${EXPLORE_INSERTS_ENDPOINT}?${buildInsertsQuery(params, cursor)}`, {
    credentials: 'omit',
    signal: feedRequestSignal(signal, EXPLORE_INSERTS_REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error('Explore inserts failed');
  return res.json() as Promise<ExploreInsertsPage>;
}

/**
 * Its own key, not under the debate feed's, so the debate query's refetches and invalidations never
 * touch it: a refetched debate page keeps the text cards it had. Never refetched on its own either;
 * a failed request keeps whatever pages already arrived.
 */
export function exploreInsertsQueryKey(params: ExploreInsertsParams): unknown[] {
  const sort = insertsSort(params);
  return [
    'explore-inserts',
    'mix.1',
    sort,
    sort === 'top' ? (params.time ?? null) : null,
    params.spaceId,
    ...(params.only ? [params.only] : []),
  ];
}

export function exploreInsertsQueryOptions(params: ExploreInsertsParams) {
  return {
    queryKey: exploreInsertsQueryKey(params),
    queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal?: AbortSignal }) =>
      fetchExploreInsertsPage(params, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ExploreInsertsPage) => last.nextCursor ?? undefined,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
    retry: 1,
  };
}
