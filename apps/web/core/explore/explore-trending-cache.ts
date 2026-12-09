import type { BrowseSidebarData } from '~/core/browse/fetch-browse-sidebar-data';
import { runAfterResponse } from '~/core/utils/run-after-response';

import { type ExploreTrendingTopic, computeExploreTrendingTopics } from './explore-trending-topics';
import { upstashRedis } from './fresh-slot/shared-fresh-list';

/**
 * GEO-3970. The trending topics, kept so the inserts route answers them without a gaia read on the
 * reader's time. Same shape as `last-good-public-feed`: each instance holds its own copy and shares
 * it through Upstash, so a cold instance (every instance after a deploy) still has one.
 *
 * Stale-while-revalidate: a copy older than `TRENDING_FRESH_MS` is still served, and one refresh runs
 * after the response. Only a cold miss (no copy anywhere) computes on the request, inside the
 * caller's budget; past it the caller answers without trending and the computation finishes after
 * the response, so the next request has it.
 *
 * Best-effort throughout: no Upstash, a slow read, an unreadable record or an error all read as
 * "nothing kept".
 */

const KEY = 'explore:trending:v2';

/** Older than this, a copy is served but refreshed. */
export const TRENDING_FRESH_MS = 10 * 60 * 1000;

/** A day-old list still beats no strip; past it the list is too old to call trending. */
const TRENDING_TTL_MS = 24 * 60 * 60 * 1000;

/** The trending stream's whole budget (plan A5): it never holds the claims and topics up. */
export const TRENDING_BUDGET_MS = 800;

/** Part of that budget the shared read may take, so a cold miss still has time to compute. */
const SHARED_READ_TIMEOUT_MS = 250;

type Kept = { asOfMs: number; scopeKey: string; topics: ExploreTrendingTopic[] };

export type TrendingStore = {
  read: (key: string) => Promise<unknown>;
  write: (key: string, value: string, ttlMs: number) => Promise<void>;
};

let store: TrendingStore | null | undefined;
let held: Kept | null = null;
let inflight: Promise<ExploreTrendingTopic[]> | null = null;

function sharedStore(): TrendingStore | null {
  if (store !== undefined) return store;
  const redis = upstashRedis();
  store = redis
    ? {
        read: key => redis.get(key),
        write: async (key, value, ttlMs) => {
          await redis.set(key, value, { px: ttlMs });
        },
      }
    : null;
  return store;
}

export function resetExploreTrendingCacheForTests(next: TrendingStore | null) {
  store = next;
  held = null;
  inflight = null;
}

/** The Upstash client parses JSON values itself; a test store may hand back the string. */
function decode(value: unknown): Kept | null {
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as Partial<Kept>;
  if (typeof record.asOfMs !== 'number' || !Number.isFinite(record.asOfMs)) return null;
  if (Date.now() - record.asOfMs > TRENDING_TTL_MS) return null;
  if (typeof record.scopeKey !== 'string' || !Array.isArray(record.topics)) return null;
  return { asOfMs: record.asOfMs, scopeKey: record.scopeKey, topics: record.topics };
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function readShared(): Promise<Kept | null> {
  const current = sharedStore();
  if (!current) return null;
  try {
    return decode(await withTimeout(current.read(KEY), SHARED_READ_TIMEOUT_MS));
  } catch (error) {
    console.error('explore trending: shared read failed', error);
    return null;
  }
}

const isFresh = (kept: Kept, scopeKey: string) =>
  Date.now() - kept.asOfMs <= TRENDING_FRESH_MS && kept.scopeKey === scopeKey;

/**
 * One computation per instance at a time; it keeps and shares what it finds. A refresh first takes a
 * fresh copy another instance shared, so the instances read gaia about once per freshness window
 * between them, not once each.
 */
function refresh(
  browse: BrowseSidebarData,
  scopeSpaceIds: readonly string[],
  scopeKey: string,
  options: { checkShared: boolean }
): Promise<ExploreTrendingTopic[]> {
  if (inflight) return inflight;
  const work = async () => {
    const shared = options.checkShared ? await readShared() : null;
    if (shared && isFresh(shared, scopeKey)) {
      held = shared;
      return shared.topics;
    }
    const topics = await computeExploreTrendingTopics({ browse, scopeSpaceIds });
    held = { asOfMs: Date.now(), scopeKey, topics };
    const current = sharedStore();
    if (current) {
      try {
        await current.write(KEY, JSON.stringify(held), TRENDING_TTL_MS);
      } catch (error) {
        console.error('explore trending: shared write failed', error);
      }
    }
    return topics;
  };
  inflight = work().finally(() => {
    inflight = null;
  });
  return inflight;
}

/**
 * The anonymous scope's trending topics within `budgetMs`, or null when there is no copy and a fresh
 * read did not finish in time (it keeps going after the response, for the next request).
 */
export async function readExploreTrendingTopics(args: {
  browse: BrowseSidebarData;
  scopeSpaceIds: readonly string[];
  budgetMs?: number;
}): Promise<ExploreTrendingTopic[] | null> {
  const started = Date.now();
  const budgetMs = args.budgetMs ?? TRENDING_BUDGET_MS;
  // A copy made for another featured list is stale, not wrong: serve it and refresh.
  const scopeKey = [...args.scopeSpaceIds].join(',');

  let kept = held;
  if (!kept) {
    kept = await readShared();
    if (kept) held = kept;
  }
  if (kept) {
    if (!isFresh(kept, scopeKey)) {
      // Errors are logged; the copy in hand is the answer either way.
      runAfterResponse(() =>
        refresh(args.browse, args.scopeSpaceIds, scopeKey, { checkShared: true }).catch(logRefreshError)
      );
    }
    return kept.topics;
  }

  // The shared copy was just read (none, or unreadable): compute straight away.
  const computing = refresh(args.browse, args.scopeSpaceIds, scopeKey, { checkShared: false });
  // Past the budget the request stops waiting; the computation lives on after the response.
  runAfterResponse(() => computing.catch(logRefreshError));
  const remaining = Math.max(0, budgetMs - (Date.now() - started));
  try {
    return await withTimeout(computing, remaining);
  } catch {
    return null;
  }
}

function logRefreshError(error: unknown) {
  console.error('explore trending: refresh failed', error);
  return null;
}
