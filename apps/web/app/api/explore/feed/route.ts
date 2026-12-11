import { NextResponse } from 'next/server';

import {
  DEBATES_ONLY_PARAM,
  PUBLIC_FEED_PARAM,
  parseExplorePageSort,
  parseExploreTime,
} from '~/core/explore/explore-feed-params';
import { EXPLORE_FEED_POLICY } from '~/core/explore/explore-feed-policy';
import { parseExploreTopicIds } from '~/core/explore/explore-topic-ids';
import { parseExploreTypeIdsParam } from '~/core/explore/explore-type-filter';
import { feedUnavailableResponse } from '~/core/explore/feed-route-response';
import { type ExploreSort, fetchExploreFeed } from '~/core/explore/fetch-explore-feed';
import { createPersonalizedWindowReorder } from '~/core/explore/for-you/personalized-window';
import {
  decodePersonalizedCursor,
  encodePersonalizedCursor,
  resolveForYouViewer,
} from '~/core/explore/for-you/resolve-for-you-viewer';
import { readServingFreshSlotState } from '~/core/explore/fresh-slot/fresh-slot-store';
import {
  type LastGoodPublicFeed,
  type PublicFeedVariant,
  readLastGoodPublicFeed,
  rememberPublicFeedPage,
} from '~/core/explore/last-good-public-feed';
import { narrowExploreSpaceFilter } from '~/core/explore/narrow-explore-space-filter';
import { resolveExploreFeedRequestContext } from '~/core/explore/resolve-explore-feed-request-context';
import { seenDemotionPageConfig } from '~/core/explore/seen-demotion/seen-demotion-config';
import { reportEvent } from '~/core/telemetry/logger';
import { normId } from '~/core/utils/norm-id';
import { runAfterResponse } from '~/core/utils/run-after-response';

/** Enough for any real follow list; the query string stays under ~7 KB. */
const MAX_FOLLOWED_TOPIC_IDS = 200;

/** Dashless 32-hex ids, deduplicated. Anything else is dropped rather than sent to the graph. */
function parseFollowedTopicIds(raw: string | null): string[] {
  if (!raw) return [];
  const ids = raw
    .split(',')
    .map(normId)
    .filter(id => /^[0-9a-f]{32}$/.test(id));
  return [...new Set(ids)].slice(0, MAX_FOLLOWED_TOPIC_IDS);
}

/**
 * GEO-3144. Off unless set: whether gaia's feed experiments may interleave Explore pages. Public
 * because the client reads it too, to send the identity token on Best only while it is on.
 */
function feedInterleavingEnabled(): boolean {
  return process.env.NEXT_PUBLIC_FEED_INTERLEAVING_ENABLED === 'true';
}

/**
 * The signed-out first page of Best, which is identical for every reader (seen demotion runs in
 * the browser), so the CDN may keep it. Vercel's cache key ignores cookies, so the cacheable page
 * lives at its own URL (`public=1`) and the server treats that URL as anonymous whatever cookies or
 * tokens arrive; the personalized URL is never given these headers.
 */
const PUBLIC_FEED_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=600, stale-if-error=86400';

/**
 * The most a reader waits on this route. gaia answers a healthy feed in well under this; past it,
 * it is shedding or timing out, and the client's own retries on top of an uncapped wait held readers
 * for 60–106s on 2026-10-16. Past it the reader gets the last good public page if their request is
 * one it can stand in for, and a 503 otherwise, which `EntityFeed` retries.
 *
 * The work itself is not cancelled — `fetchExploreFeed` takes no signal — so it runs on behind the
 * response until its own queries settle; only the reader stops waiting on it.
 */
export const FEED_TIME_BUDGET_MS = 20_000;

const LAST_GOOD_STAND_IN_CACHE_CONTROL = 'public, s-maxage=30';

/**
 * Once an outage outlasts the CDN's copy, every signed-out visit reaches the origin with the page
 * still empty; one event a minute per instance is enough to alert on without spending Sentry quota
 * per visit.
 */
const EMPTY_PUBLIC_FEED_REPORT_INTERVAL_MS = 60_000;
let lastEmptyPublicFeedReportMs = -Infinity;

function reportEmptyPublicFeed(servedKept: boolean): void {
  const now = Date.now();
  if (now - lastEmptyPublicFeedReportMs < EMPTY_PUBLIC_FEED_REPORT_INTERVAL_MS) return;
  lastEmptyPublicFeedReportMs = now;
  reportEvent({ name: 'explore-public-feed-empty', level: 'error', extra: { servedKept } });
}

/** Exported for tests. */
export function resetEmptyPublicFeedReportForTests(): void {
  lastEmptyPublicFeedReportMs = -Infinity;
}

/**
 * GEO-3964. The mix's debates-only request: exactly one `debatesOnly=1`. A repeated parameter is not
 * it, so `debatesOnly=1&debatesOnly=<anything>` cannot mint new cacheable URLs for the public page.
 */
function isDebatesOnly(searchParams: URLSearchParams): boolean {
  const values = searchParams.getAll(DEBATES_ONLY_PARAM);
  return values.length === 1 && values[0] === '1';
}

/** The parameters other than `debatesOnly=1`, sorted: what names the page within its variant. */
function keysBesideDebatesOnly(searchParams: URLSearchParams): string[] {
  const debatesOnly = isDebatesOnly(searchParams);
  return [...searchParams.keys()].filter(key => !(debatesOnly && key === DEBATES_ONLY_PARAM)).sort();
}

/**
 * Only exactly `?sort=best&public=1` is cached, or the same with `debatesOnly=1` (the mixed feed's
 * public page, GEO-3964), so arbitrary query strings cannot fill the cache.
 */
function isCacheablePublicFirstPage(searchParams: URLSearchParams): boolean {
  const keys = keysBesideDebatesOnly(searchParams);
  return (
    keys.length === 2 && keys[0] === PUBLIC_FEED_PARAM && keys[1] === 'sort' && searchParams.get('sort') === 'best'
  );
}

function publicFeedVariant(searchParams: URLSearchParams): PublicFeedVariant {
  return isDebatesOnly(searchParams) ? 'debates' : 'all';
}

/**
 * Whether the last good public page may answer this request when the feed cannot be built: the
 * public first page itself, and the signed-in first page of Best with nothing narrowed. For the
 * second it is a degraded answer — Best as a signed-out reader sees it — but one that leaks nothing,
 * and a reader who has filtered or scrolled is never handed a page that ignores it.
 */
function lastGoodMayStandIn(searchParams: URLSearchParams): boolean {
  if (isCacheablePublicFirstPage(searchParams)) return true;
  const keys = keysBesideDebatesOnly(searchParams);
  return keys.length === 1 && keys[0] === 'sort' && searchParams.get('sort') === 'best';
}

/** The last good public page if it may stand in for this request, otherwise the 503. */
async function lastGoodOrUnavailable(searchParams: URLSearchParams) {
  if (lastGoodMayStandIn(searchParams)) {
    const kept = await readLastGoodPublicFeed<Record<string, unknown>>(publicFeedVariant(searchParams));
    if (kept) return lastGoodResponse(kept, searchParams);
  }
  return feedUnavailableResponse();
}

/**
 * The last good public page standing in for one that could not be built, or came back empty.
 *
 * On the public URL it is the same page for every reader, so the CDN may hold it briefly and spare
 * the origin a rebuild per visit during an outage; short, so a recovered feed replaces it quickly.
 * Anywhere else it is never kept: the CDN ignores cookies, so caching it on the personal URL would
 * hand signed-in readers the public page after their own feed is back.
 */
function lastGoodResponse(kept: LastGoodPublicFeed<Record<string, unknown>>, searchParams: URLSearchParams) {
  return NextResponse.json(kept.body, {
    headers: {
      'cache-control': isCacheablePublicFirstPage(searchParams)
        ? LAST_GOOD_STAND_IN_CACHE_CONTROL
        : 'private, no-store',
      'x-feed-stale-age': String(Math.round((Date.now() - kept.asOfMs) / 1000)),
    },
  });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let overBudget = false;
  const work = buildFeedResponse(request, searchParams);
  // Settles after the reader has their answer only when the budget won; say so rather than drop it.
  work.catch(e => {
    if (overBudget) console.error('explore feed, after its time budget', e);
  });
  try {
    const response = await Promise.race([
      work,
      new Promise<null>(resolve => {
        timer = setTimeout(() => resolve(null), FEED_TIME_BUDGET_MS);
      }),
    ]);
    if (response) return response;
    overBudget = true;
    console.error(`explore feed: no page within ${FEED_TIME_BUDGET_MS}ms`);
  } catch (e) {
    console.error('explore feed', e);
  } finally {
    clearTimeout(timer);
  }
  return lastGoodOrUnavailable(searchParams);
}

/** Builds the page, or throws when it cannot; `GET` decides what a failure answers. */
async function buildFeedResponse(request: Request, searchParams: URLSearchParams): Promise<NextResponse> {
  const pageSort = parseExplorePageSort(searchParams.get('sort'));
  const sort: ExploreSort = pageSort === 'for-you' ? 'best' : pageSort;
  const time = parseExploreTime(searchParams.get('time'));
  // A list since GEO-2789's explore half. `spaceId` is still read so an older client, or a link
  // someone kept, still narrows to the one space it names.
  const spaceIdsParam = searchParams.get('spaceIds') ?? searchParams.get('spaceId');
  const cursor = searchParams.get('cursor');
  const typeIds = parseExploreTypeIdsParam(searchParams.get('typeIds'));
  const topicIds = parseExploreTopicIds(searchParams.get('topicIds'));

  if (typeIds.length === 0) {
    return NextResponse.json({ items: [], nextCursor: null });
  }

  const anonymous = searchParams.get(PUBLIC_FEED_PARAM) === '1';
  const { browse, memberOrEditorSpaceIds, walletAddress, personalMemberSpaceId } =
    await resolveExploreFeedRequestContext(undefined, { anonymous });

  // GEO-3140. For you personalizes only for a viewer proven by a Privy identity token, and only
  // when gaia's private route is configured (GAIA_INTERNAL_TOKEN). GEO-3144's interleaving needs the
  // viewer on Best too, but only while it is switched on.
  const interleaving = feedInterleavingEnabled();
  const viewerId =
    !anonymous && sort === 'best' && (pageSort === 'for-you' || interleaving)
      ? await resolveForYouViewer(request, { walletAddress, personalMemberSpaceId })
      : null;
  const requestedTopicIds = pageSort === 'for-you' ? parseFollowedTopicIds(searchParams.get('followedTopicIds')) : [];
  // Gaia reads indexed preferences, so pending onboarding picks cannot influence its reorder yet.
  // Use the existing topic mix temporarily; the client changes its query key when submissions end.
  const pendingTopicFollows = requestedTopicIds.length > 0 && searchParams.get('pendingTopicFollows') === '1';
  const personalized = viewerId !== null && !pendingTopicFollows;
  // Decoded whether or not this request is personalized, so a scroll that loses its token midway
  // still pages on rather than restarting.
  const { asOf, inner: windowCursor } = decodePersonalizedCursor(cursor);

  // GEO-3083, the fallback when For you cannot be personalized: Best plus the followed-topic
  // stream, so with no followed topics it is exactly Best and a signed-out reader never gets an
  // empty feed. The client sends the ids because its follow cache updates the moment a follow is
  // written, where a server read would trail the indexer.
  const forYouTopicIds = personalized ? [] : requestedTopicIds;

  // Only spaces this reader may see, whatever they asked for (see narrowExploreSpaceFilter). Shared
  // with the topic-facet route so the dropdown counts scope to the same population the feed serves.
  const spaceFilter = narrowExploreSpaceFilter(browse, spaceIdsParam);

  // GEO-3221. Best's fresh slot, read from the ranking lab's live config (disabled unless an admin
  // turned it on). Plain Best only; For you is left as it is.
  const freshState = pageSort === 'best' ? await readServingFreshSlotState() : null;
  // GEO-3234. Seen demotion runs in the browser; the page only carries whether it is on and its
  // knobs, identical for every visitor, so nothing per-visitor reaches this response or its caches.
  const seenDemotion = seenDemotionPageConfig(freshState?.config.seenDemotion);

  const result = await fetchExploreFeed({
    browse,
    sort,
    time,
    spaceFilterIds: spaceFilter,
    cursor: windowCursor,
    walletAddress,
    viewerMemberSpaceId: personalMemberSpaceId,
    memberOrEditorSpaceIds,
    typeIds,
    ...EXPLORE_FEED_POLICY,
    forYouTopicIds,
    topicIds: topicIds.length > 0 ? topicIds : undefined,
    rankedTopicIds: topicIds.length > 0 ? topicIds : undefined,
    reorderWindow: personalized
      ? createPersonalizedWindowReorder({
          userId: viewerId,
          requested: pageSort === 'for-you' ? 'for-you' : 'best',
          asOf,
          interleavingEnabled: interleaving,
        })
      : undefined,
    freshSlot: freshState ? { config: freshState.config, revision: freshState.revision } : undefined,
    markPlayableLeads: seenDemotion !== null,
    ...(isDebatesOnly(searchParams) ? { debatesOnly: true } : {}),
  });
  // Every card names the version that put it there, so engagement can be credited to it.
  const feed = result.feed;
  const items = feed
    ? result.items.map(item => (item.ranking ? item : { ...item, ranking: { version: feed.version } }))
    : result.items;
  // Plain Best only: For you and an interleaving experiment are left alone, as with the fresh slot.
  const seenApplies = seenDemotion !== null && feed?.name === 'best' && !personalized;
  const { reserve, ...rest } = result;
  const body = {
    ...rest,
    ...(seenApplies ? { seenDemotion, ...(reserve ? { reserve } : {}) } : {}),
    items,
    nextCursor: personalized ? encodePersonalizedCursor(asOf, result.nextCursor) : result.nextCursor,
  };
  // A verified or pending-topic page belongs to one person, even when it temporarily uses the mix.
  if (viewerId !== null || pendingTopicFollows)
    return NextResponse.json(body, { headers: { 'cache-control': 'private, no-store' } });
  if (anonymous && isCacheablePublicFirstPage(searchParams)) {
    if (items.length > 0) {
      runAfterResponse(() => rememberPublicFeedPage(body, publicFeedVariant(searchParams)));
      return NextResponse.json(body, { headers: { 'cache-control': PUBLIC_FEED_CACHE_CONTROL } });
    }
    // The page every signed-out visitor lands on should never be empty (GEO-3953 left it empty for
    // six hours unnoticed). Alert, and serve the last good page if one is kept; an empty page is
    // never kept, as it is as likely a dependency hiccup as a truth.
    const kept = await readLastGoodPublicFeed<Record<string, unknown>>(publicFeedVariant(searchParams));
    reportEmptyPublicFeed(kept !== null);
    if (kept) return lastGoodResponse(kept, searchParams);
  }
  return NextResponse.json(body);
}
