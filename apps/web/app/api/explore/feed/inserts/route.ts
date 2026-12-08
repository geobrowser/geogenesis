import { NextResponse } from 'next/server';

import { browseSidebarVisibleSpaces } from '~/core/browse/fetch-browse-sidebar-data';
import { parseExplorePageSort, parseExploreTime } from '~/core/explore/explore-feed-params';
import type { ExploreSort } from '~/core/explore/fetch-explore-feed';
import { decodeInsertsCursor, fetchExploreInserts } from '~/core/explore/fetch-explore-inserts';
import { narrowExploreSpaceFilter } from '~/core/explore/narrow-explore-space-filter';
import { resolveExploreFeedRequestContext } from '~/core/explore/resolve-explore-feed-request-context';

/**
 * Every answer is the same for every reader (the route never reads cookies), so the CDN may keep it.
 * Vercel keys on the URL alone, which here is the whole of what the answer depends on.
 */
const INSERTS_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=600';
/** The Topics format's page: one debate page's worth of cards. */
const EXPLORE_TOPICS_FORMAT_PAGE_SIZE = 22;
/** A stream failed or ran late: keep it briefly, so a slow moment is not served for a minute. */
const PARTIAL_INSERTS_CACHE_CONTROL = 'public, s-maxage=5';

/**
 * GEO-3964. The claims and topics Explore places between its debates, for the anonymous scope
 * (decision A2): the featured spaces, or the one space a tab names. See `fetch-explore-inserts`.
 *
 * `GET /api/explore/feed/inserts?sort=&time=&spaceIds=&cursor=` → `{claims, topics, nextCursor, partial}`.
 * `only=topics` (GEO-3966, the Topics format) answers the topic stream alone, a full feed page at a time.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const pageSort = parseExplorePageSort(searchParams.get('sort'));
  // For you readers get Best's claims: the inserts are the same for everyone.
  const sort: ExploreSort = pageSort === 'for-you' ? 'best' : pageSort;
  // Only Top shows a time range (`SORTS_WITH_TIME_RANGE`); anywhere else a range is ignored.
  const time = sort === 'top' ? parseExploreTime(searchParams.get('time')) : 'all';
  const onlyTopics = searchParams.get('only') === 'topics';
  const cursor = decodeInsertsCursor(searchParams.get('cursor'));

  try {
    const { browse } = await resolveExploreFeedRequestContext(undefined, { anonymous: true });
    // The Featured read failed, so there is no scope to search: an empty answer here would read as
    // "both streams ended", which the CDN would keep and the client would never ask past.
    if (browse.featuredError && browseSidebarVisibleSpaces(browse).length === 0) return unavailable();
    const spaceFilterIds = narrowExploreSpaceFilter(browse, searchParams.get('spaceIds'));
    const timings: string[] = [];
    const page = await fetchExploreInserts({
      browse,
      sort,
      time,
      spaceFilterIds,
      cursor: onlyTopics ? { ...cursor, claims: { ended: true } } : cursor,
      topicsPerPage: onlyTopics ? EXPLORE_TOPICS_FORMAT_PAGE_SIZE : undefined,
      onTiming: (stream, ms, outcome) => timings.push(`${stream}=${ms}ms:${outcome}`),
    });
    if (page.partial) console.warn(`explore inserts partial ${timings.join(' ')}`);
    return NextResponse.json(page, {
      headers: {
        'cache-control': page.partial ? PARTIAL_INSERTS_CACHE_CONTROL : INSERTS_CACHE_CONTROL,
        'server-timing': timings.map((t, i) => `s${i};desc="${t}"`).join(', '),
      },
    });
  } catch (e) {
    // The debates never wait for this; the client renders them without text cards and asks again.
    console.error('explore inserts', e);
    return unavailable();
  }
}

function unavailable() {
  return NextResponse.json({ error: 'inserts unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } });
}
