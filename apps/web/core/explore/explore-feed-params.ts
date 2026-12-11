import { type ExploreFormat, parseExploreFormat } from './explore-format';
import type { ExploreSort, ExploreTime } from './fetch-explore-feed';

/**
 * Explore's own sorts: the shared ones plus For you (GEO-3083). Kept apart from `ExploreSort` so
 * the Topic feeds and `fetchExploreFeed`, which only rank by Best, Top or New, cannot receive it.
 */
export type ExplorePageSort = ExploreSort | 'for-you';

const EXPLORE_SORTS: readonly ExploreSort[] = ['best', 'new', 'top'];
const EXPLORE_PAGE_SORTS: readonly ExplorePageSort[] = [...EXPLORE_SORTS, 'for-you'];
const EXPLORE_TIMES: readonly ExploreTime[] = ['today', 'week', 'month', 'year', 'all'];

export function parseExploreSort(raw: string | null, fallback: ExploreSort = 'best'): ExploreSort {
  return raw && (EXPLORE_SORTS as readonly string[]).includes(raw) ? (raw as ExploreSort) : fallback;
}

/** For the Explore route only; every other feed route uses {@link parseExploreSort}. */
export function parseExplorePageSort(raw: string | null, fallback: ExplorePageSort = 'best'): ExplorePageSort {
  return raw && (EXPLORE_PAGE_SORTS as readonly string[]).includes(raw) ? (raw as ExplorePageSort) : fallback;
}

/** Missing or invalid means no time filter, never a hidden range the viewer did not select. */
export function parseExploreTime(raw: string | null): ExploreTime {
  return raw && (EXPLORE_TIMES as readonly string[]).includes(raw) ? (raw as ExploreTime) : 'all';
}

/**
 * The query parameter that marks the cacheable, signed-out first page of Best. The server treats
 * any request carrying it as anonymous (cookies and tokens ignored); only the client decides when
 * to send it. Vercel's CDN keys on the URL alone, so identity must never leak into this URL's answer.
 */
export const PUBLIC_FEED_PARAM = 'public';

/** The one URL the signed-out first page is served from, shared by the preload and the feed's fetch. */
export const PUBLIC_BEST_FEED_PATH = `/api/explore/feed?sort=best&${PUBLIC_FEED_PARAM}=1`;

/**
 * GEO-3964. Asks the feed route for its debate rows only. With the `exploreRedesign` mix on, every
 * claim and topic card comes from `/api/explore/feed/inserts`; the debate stream serving claims too
 * put runs of text cards side by side and showed an inserted claim a second time further down.
 */
export const DEBATES_ONLY_PARAM = 'debatesOnly';

/** The mixed feed's signed-out first page: {@link PUBLIC_BEST_FEED_PATH} with debates only. */
export const PUBLIC_MIXED_BEST_FEED_PATH = `/api/explore/feed?sort=best&${DEBATES_ONLY_PARAM}=1&${PUBLIC_FEED_PARAM}=1`;

/**
 * GEO-3964 (A/C contract item 1). What names one Explore feed in a URL: the tab (a featured space id,
 * or null for Featured), the sort, Top's time range and the format. Full screen carries it through
 * `?from=explore&...` so it can page the same feed the reader left.
 */
export type ExploreFeedSearchParams = {
  tab: string | null;
  sort: ExplorePageSort;
  /** Only Top shows a range; any other sort drops it. */
  time: ExploreTime | null;
  format: ExploreFormat;
};

const TAB_PATTERN = /^[0-9a-f]{32}$/;

/** The query string for these params, defaults left out (no tab, format `all`, no range off Top). */
export function exploreFeedSearch(params: ExploreFeedSearchParams): string {
  const sp = new URLSearchParams();
  if (params.tab) sp.set('tab', params.tab);
  sp.set('sort', params.sort);
  if (params.sort === 'top' && params.time) sp.set('time', params.time);
  if (params.format !== 'all') sp.set('format', params.format);
  return sp.toString();
}

/** Reads what {@link exploreFeedSearch} wrote; anything missing or invalid takes its default. */
export function parseExploreFeedSearch(
  search: string | URLSearchParams,
  fallbackSort: ExplorePageSort = 'best'
): ExploreFeedSearchParams {
  const sp = typeof search === 'string' ? new URLSearchParams(search) : search;
  const rawTab = sp.get('tab');
  const tab =
    rawTab && TAB_PATTERN.test(rawTab.replaceAll('-', '').toLowerCase())
      ? rawTab.replaceAll('-', '').toLowerCase()
      : null;
  const sort = parseExplorePageSort(sp.get('sort'), fallbackSort);
  const rawTime = sp.get('time');
  return {
    tab,
    sort,
    time: sort === 'top' && rawTime ? parseExploreTime(rawTime) : null,
    format: parseExploreFormat(sp.get('format')),
  };
}
