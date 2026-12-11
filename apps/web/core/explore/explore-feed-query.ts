import { DEBATES_ONLY_PARAM, type ExplorePageSort, PUBLIC_FEED_PARAM } from './explore-feed-params';
import type { ExploreFeedResult, ExploreTime } from './fetch-explore-feed';

/**
 * The query string of a feed request. `anonymous` adds the cacheable-URL marker, and only to the
 * plain first Best page: any cursor, filter or other sort stays on the uncached URL.
 */
export type FeedQueryParams = {
  sort: ExplorePageSort;
  time: ExploreTime | undefined;
  spaceIds: readonly string[];
  typeIds: readonly string[] | undefined;
  topicIds: readonly string[];
  followedTopicIds: readonly string[];
  pendingTopicFollows?: boolean;
  fixedParams: Record<string, string>;
  cursor: string | undefined;
  anonymous?: boolean;
  /** GEO-3964. Debate rows only: the mix serves every text card from its own query. */
  debatesOnly?: boolean;
};

export function buildFeedQuery(params: FeedQueryParams): string {
  const sp = new URLSearchParams();
  sp.set('sort', params.sort);
  // Absent means "no time filter" — see the route's parseTime. Sending nothing is what keeps a
  // hidden range out of the feed it isn't shown for.
  if (params.time !== undefined) sp.set('time', params.time);
  // Omitted rather than sent as `all` when nothing is ticked: the routes read an absent parameter
  // as "no narrowing", which is the same answer with one fewer special string in it.
  if (params.spaceIds.length > 0) sp.set('spaceIds', params.spaceIds.join(','));
  if (params.typeIds !== undefined) sp.set('typeIds', params.typeIds.join(','));
  if (params.topicIds.length > 0) sp.set('topicIds', params.topicIds.join(','));
  if (params.followedTopicIds.length > 0) sp.set('followedTopicIds', params.followedTopicIds.join(','));
  if (params.sort === 'for-you' && params.pendingTopicFollows) sp.set('pendingTopicFollows', '1');
  for (const [key, value] of Object.entries(params.fixedParams)) sp.set(key, value);
  if (params.cursor) sp.set('cursor', params.cursor);
  // The public marker goes on the plain first page of Best whether or not it is debates only: the
  // route caches both, apart, so the marker is decided before the debates-only flag is added.
  const plainFirstBest = sp.toString() === 'sort=best';
  if (params.debatesOnly) sp.set(DEBATES_ONLY_PARAM, '1');
  if (params.anonymous && plainFirstBest) sp.set(PUBLIC_FEED_PARAM, '1');
  return sp.toString();
}

/**
 * GEO-3703. The routes give up at 20s (`FEED_TIME_BUDGET_MS`) and answer 503, so a request still open
 * past this has been lost somewhere between, and nothing else would ever end it: the reader would sit
 * on skeletons. Aborting turns it into an ordinary failure, which is retried and then shown.
 */
export const FEED_REQUEST_TIMEOUT_MS = 25_000;

/**
 * React Query's own signal, bounded by `timeoutMs`. `AbortSignal.timeout` and `.any` are missing from
 * Safari before 17.4, where a feed that threw on them would never load at all, so there it falls back
 * to whichever of the two exists.
 */
export function feedRequestSignal(
  signal: AbortSignal | undefined,
  timeoutMs: number = FEED_REQUEST_TIMEOUT_MS
): AbortSignal | undefined {
  const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
  if (signal && timeout && typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout]);
  return signal ?? timeout;
}

export async function fetchFeedPage(
  apiEndpoint: string,
  params: FeedQueryParams & {
    identityToken?: string | null;
    signal?: AbortSignal;
  }
): Promise<ExploreFeedResult> {
  const res = await fetch(`${apiEndpoint}?${buildFeedQuery(params)}`, {
    credentials: 'include',
    signal: feedRequestSignal(params.signal),
    ...(params.identityToken ? { headers: { authorization: `Bearer ${params.identityToken}` } } : {}),
  });
  if (!res.ok) {
    throw new Error('Feed failed');
  }
  return res.json() as Promise<ExploreFeedResult>;
}

/** Everything that names one debate feed, besides who is reading it. */
export type ExploreFeedQueryInput = Omit<FeedQueryParams, 'cursor' | 'anonymous' | 'debatesOnly'> & {
  apiEndpoint: string;
  /** GEO-3964: the `exploreRedesign` mix is on. Its pages are cached apart from the old feed's. */
  mix?: boolean;
};

export type ExploreFeedViewer = {
  /** The wallet the server reads from the cookie, or null when signed out. */
  viewerAddress: string | null;
  /** Hands over the identity token when the request should carry one; null when it should not. */
  identityToken: (() => Promise<string | null>) | null;
  /** Ask for the CDN-cached signed-out first page (`public=1`) where it applies. */
  anonymousFirstPage: boolean;
};

/**
 * GEO-3964. Whether text cards are mixed into this feed: the flag is on and the feed is not narrowed
 * by the old menus (hidden while the mix is on, but a guard all the same). Where they are, the debate
 * query asks for debates only and every claim and topic comes from the inserts query, so no claim
 * shows twice and the debate stream never puts text cards side by side.
 */
export function exploreMixApplies(
  input: Pick<ExploreFeedQueryInput, 'mix' | 'typeIds' | 'topicIds' | 'spaceIds'>
): boolean {
  return Boolean(input.mix) && input.typeIds === undefined && input.topicIds.length === 0 && input.spaceIds.length <= 1;
}

function joinedKey(values: readonly string[] | undefined): string | null {
  return values === undefined ? null : values.join(',');
}

/**
 * The debate feed's query key. Two Best feeds differing only in a hidden range are the same request,
 * so the key holds what is sent. The For you parts are there only on For you, and the `mix` segment
 * only with the flag on, so every other feed's key, and so its cache, is unchanged. The viewer is
 * last, so `placeholderData` can tell a change of account from a change of feed.
 */
export function exploreFeedQueryKey(input: ExploreFeedQueryInput, viewerAddress: string | null): unknown[] {
  const isForYou = input.sort === 'for-you';
  const fixedParamsKey = Object.entries(input.fixedParams)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}:${value}`)
    .join('|');
  return [
    input.apiEndpoint,
    input.sort,
    input.time,
    input.spaceIds.join(','),
    joinedKey(input.typeIds),
    input.topicIds.join(','),
    fixedParamsKey,
    ...(isForYou ? [input.followedTopicIds.join(','), Boolean(input.pendingTopicFollows)] : []),
    ...(input.mix ? ['mix'] : []),
    viewerAddress,
  ];
}

/**
 * GEO-3964 (A/C contract item 1). The debate feed's infinite query: key, page fetch and cursor. The
 * page shape is the route's own; text cards live in a separate query (`exploreInsertsQueryOptions`),
 * so full screen can page this feed with `fetchInfiniteQuery` while `EntityFeed` is not mounted.
 */
export function exploreFeedQueryOptions(input: ExploreFeedQueryInput, viewer: ExploreFeedViewer) {
  const { apiEndpoint, mix: _mix, ...feedParams } = input;
  const debatesOnly = exploreMixApplies(input);
  return {
    queryKey: exploreFeedQueryKey(input, viewer.viewerAddress),
    queryFn: async ({ pageParam, signal }: { pageParam: string | undefined; signal?: AbortSignal }) =>
      fetchFeedPage(apiEndpoint, {
        ...feedParams,
        signal,
        identityToken: viewer.identityToken ? await viewer.identityToken() : null,
        anonymous: viewer.anonymousFirstPage,
        cursor: pageParam,
        ...(debatesOnly ? { debatesOnly } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ExploreFeedResult) => last.nextCursor ?? undefined,
  };
}
