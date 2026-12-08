import type { TypedDocumentNode } from '@graphql-typed-document-node/core';

import { Effect } from 'effect';
import { parse } from 'graphql';

import type { BrowseSidebarData } from '~/core/browse/fetch-browse-sidebar-data';
import { CLAIM_TYPE_ID } from '~/core/claims/ontology';
import { TOPIC_TYPE_ID } from '~/core/constants';
import { uuidToHex } from '~/core/id/normalize';
import { graphql } from '~/core/io/graphql-client';
import { fetchExploreRowsByIds } from '~/core/profile/explore-rows-by-ids';
import { normId } from '~/core/utils/norm-id';

import { type ExploreFeedItem, toExploreFeedItem } from './explore-card-item';
import { EXPLORE_FEED_POLICY } from './explore-feed-policy';
import { EXPLORE_MIX_VERSION } from './explore-mix-version';
import { readExploreTrendingTopics } from './explore-trending-cache';
import type { ExploreTrendingTopic } from './explore-trending-topics';
import { type ExploreSort, type ExploreTime, exploreBrowseSpaceIds, fetchExploreFeed } from './fetch-explore-feed';

/**
 * GEO-3964. Explore's text cards: claims and topics placed between the debates, never in their
 * place. They come from their own route (`/api/explore/feed/inserts`) and their own client query, so
 * the debate page is exactly what it was and never waits for them.
 *
 * Built for the anonymous scope only (decision A2): every reader gets the same claims and topics for
 * the same URL, so the response is cacheable and cannot leak a member space.
 */

/** The ranking a topic card names; topics come from gaia's per-space suggestions, not a feed. */
const TOPIC_SUGGESTIONS_VERSION = 'topic-suggestions.1';

/**
 * Topics per request, as many as claims (one Explore page). A 22-debate page takes about nine (see
 * `EXPLORE_MIX`), so one answer covers page 1 and the next page's need (`exploreInsertsNeededPerPage`)
 * without a second request at load.
 */
export const EXPLORE_INSERT_TOPICS_PER_PAGE = 22;

/**
 * The most each stream may take. A stream that runs past it answers empty for this request and keeps
 * its cursor, so the next request asks again; the other stream's answer is kept. Below the client's
 * own timeout (`EXPLORE_INSERTS_REQUEST_TIMEOUT_MS`), so an answer the server sends is never thrown
 * away by the browser.
 */
export const EXPLORE_INSERT_STREAM_BUDGET_MS = 1_800;

export type ExploreInsertsPage = {
  claims: ExploreFeedItem[];
  topics: ExploreFeedItem[];
  /** Null once both streams have ended. */
  nextCursor: string | null;
  /** Which streams have ended, so the client stops topping up a stream that has nothing left. */
  ended: { claims: boolean; topics: boolean };
  /** A stream failed or ran late: this answer is short-lived, so the next one can do better. */
  partial: boolean;
  /**
   * GEO-3970. The Featured tab's trending topics, on the first page of Best (and For you, which asks
   * for Best) only. Null when they were asked for and could not be had in time; absent elsewhere.
   */
  trending?: ExploreTrendingTopic[] | null;
};

/** Where each stream picks up: the claim feed's own cursor (`null` = its start), a topic offset; `ended` when done. */
export type ExploreInsertsCursor = {
  claims: { ended: true } | { ended: false; cursor: string | null };
  topics: { ended: true } | { ended: false; offset: number };
};

const CURSOR_PREFIX = 'x1';
const START: ExploreInsertsCursor = {
  claims: { ended: false, cursor: null },
  topics: { ended: false, offset: 0 },
};

function toBase64Url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function fromBase64Url(value: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  return Buffer.from(value, 'base64url').toString('utf8');
}

/** `x1.<claims>.<topics>`: `s` = start, `-` = ended, otherwise base64url claim cursor / decimal offset. */
export function encodeInsertsCursor(cursor: ExploreInsertsCursor): string | null {
  if (cursor.claims.ended && cursor.topics.ended) return null;
  const claims = cursor.claims.ended ? '-' : cursor.claims.cursor === null ? 's' : toBase64Url(cursor.claims.cursor);
  const topics = cursor.topics.ended ? '-' : String(cursor.topics.offset);
  return `${CURSOR_PREFIX}.${claims}.${topics}`;
}

/** Anything malformed reads as the start, so a bad link serves the first page rather than an error. */
export function decodeInsertsCursor(raw: string | null): ExploreInsertsCursor {
  if (!raw) return START;
  const parts = raw.split('.');
  if (parts.length !== 3 || parts[0] !== CURSOR_PREFIX) return START;
  const [, claimsPart, topicsPart] = parts as [string, string, string];

  let claims: ExploreInsertsCursor['claims'];
  if (claimsPart === '-') claims = { ended: true };
  else if (claimsPart === 's') claims = { ended: false, cursor: null };
  else {
    const decoded = fromBase64Url(claimsPart);
    if (decoded === null || decoded === '') return START;
    claims = { ended: false, cursor: decoded };
  }

  let topics: ExploreInsertsCursor['topics'];
  if (topicsPart === '-') topics = { ended: true };
  else if (/^\d{1,6}$/.test(topicsPart)) topics = { ended: false, offset: Number(topicsPart) };
  else return START;

  return { claims, topics };
}

type StreamResult<T> = { status: 'ok'; value: T } | { status: 'failed'; reason: 'timeout' | 'error' };

/** Runs `work` for at most `budgetMs`. The work is not cancelled; only this request stops waiting. */
async function withinBudget<T>(work: () => Promise<T>, budgetMs: number): Promise<StreamResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const started = work().then(
    value => ({ status: 'ok', value }) as const,
    () => ({ status: 'failed', reason: 'error' }) as const
  );
  try {
    return await Promise.race([
      started,
      new Promise<StreamResult<T>>(resolve => {
        timer = setTimeout(() => resolve({ status: 'failed', reason: 'timeout' }), budgetMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Ranked, deduped topics for a set of spaces (gaia#982), the query `use-topic-suggestions` runs.
const TOPIC_SUGGESTIONS_SOURCE = /* GraphQL */ `
  query ExploreInsertTopics($spaceIds: [UUID], $first: Int, $offset: Int, $filter: EntityFilter!) {
    topicSuggestionsForSpaces(spaceIds: $spaceIds, first: $first, offset: $offset, filter: $filter) {
      id
    }
  }
`;
const topicSuggestionsDocument = parse(TOPIC_SUGGESTIONS_SOURCE) as TypedDocumentNode<any, any>;

type TopicIdRow = { id?: string | null } | null;

async function fetchTopicSuggestionIds(
  spaceIds: string[],
  offset: number,
  first: number
): Promise<{ ids: string[]; rawCount: number }> {
  return Effect.runPromise(
    graphql({
      query: topicSuggestionsDocument,
      decoder: (data: { topicSuggestionsForSpaces?: TopicIdRow[] | null }) => {
        const rows = data.topicSuggestionsForSpaces ?? [];
        const ids = rows.flatMap(row => (row?.id ? [uuidToHex(row.id)] : []));
        return { ids, rawCount: rows.length };
      },
      variables: {
        spaceIds,
        first,
        offset,
        // Suggestions include topics mentioned by a space's content that live elsewhere; keep the
        // ones that belong to a space in scope, as the onboarding picker does.
        filter: { spaceIds: { overlaps: spaceIds } },
      },
    })
  );
}

/**
 * Topic cards for one page of suggestions, in gaia's order. The display space is one of the scope's
 * spaces the topic lives in, else its own first space: a topic is never dropped for living outside the
 * scope. The Topic type is guaranteed, so the card router always draws it as a topic.
 */
async function fetchTopicItems(args: {
  browse: BrowseSidebarData;
  spaceIds: string[];
  offset: number;
  first: number;
  version: string;
}): Promise<{ items: ExploreFeedItem[]; next: ExploreInsertsCursor['topics'] }> {
  const { ids, rawCount } = await fetchTopicSuggestionIds(args.spaceIds, args.offset, args.first);
  const next: ExploreInsertsCursor['topics'] =
    rawCount < args.first ? { ended: true } : { ended: false, offset: args.offset + rawCount };
  if (ids.length === 0) return { items: [], next };

  const scope = args.spaceIds;
  const rows = await fetchExploreRowsByIds(ids, undefined, new Map(ids.map(id => [normId(id), scope])));
  const labels = new Map(
    [...args.browse.featured, ...args.browse.editorOf, ...args.browse.memberOf].map(row => [
      normId(row.id),
      { name: row.name, image: row.image },
    ])
  );
  const items = rows.map(row => {
    const types = row.types.some(type => normId(type.id) === TOPIC_TYPE_ID)
      ? row.types
      : [{ id: TOPIC_TYPE_ID, name: 'Topic' }, ...row.types];
    return {
      ...toExploreFeedItem({ ...row, types }, labels.get(normId(row.spaceId))),
      ranking: { version: args.version, slot: 'topic' as const },
    };
  });
  return { items, next };
}

/**
 * One page of inserts for the anonymous scope: Explore's own claim feed under the same sort (Best for
 * For you), and gaia's topic suggestions for every space in scope. Each stream runs under its own
 * budget; one that fails or runs late answers empty and keeps its cursor.
 */
export async function fetchExploreInserts(args: {
  browse: BrowseSidebarData;
  sort: ExploreSort;
  time: ExploreTime;
  spaceFilterIds: string[] | null;
  cursor: ExploreInsertsCursor;
  budgetMs?: number;
  topicsPerPage?: number;
  /** GEO-3970. Add the trending topics (its own short budget, see `explore-trending-cache`). */
  withTrending?: boolean;
  /** Per-stream timings, for the route's log. */
  onTiming?: (
    stream: 'claims' | 'topics' | 'trending',
    ms: number,
    outcome: 'ok' | 'timeout' | 'error' | 'skipped'
  ) => void;
}): Promise<ExploreInsertsPage> {
  const budgetMs = args.budgetMs ?? EXPLORE_INSERT_STREAM_BUDGET_MS;
  const topicsPerPage = args.topicsPerPage ?? EXPLORE_INSERT_TOPICS_PER_PAGE;
  const scope = exploreBrowseSpaceIds(args.browse, args.spaceFilterIds);

  const timed = async <T>(stream: 'claims' | 'topics', work: () => Promise<T>): Promise<StreamResult<T>> => {
    const started = Date.now();
    const result = await withinBudget(work, budgetMs);
    args.onTiming?.(stream, Date.now() - started, result.status === 'ok' ? 'ok' : result.reason);
    return result;
  };

  const claimsCursor = args.cursor.claims;
  const topicsCursor = args.cursor.topics;

  const trendingStarted = Date.now();
  const trending = args.withTrending
    ? readExploreTrendingTopics({ browse: args.browse, scopeSpaceIds: scope }).then(
        topics => {
          args.onTiming?.('trending', Date.now() - trendingStarted, topics === null ? 'timeout' : 'ok');
          return topics;
        },
        () => {
          args.onTiming?.('trending', Date.now() - trendingStarted, 'error');
          return null;
        }
      )
    : null;

  const [claims, topics] = await Promise.all([
    claimsCursor.ended || scope.length === 0
      ? null
      : timed('claims', () =>
          fetchExploreFeed({
            browse: args.browse,
            sort: args.sort,
            time: args.time,
            spaceFilterIds: args.spaceFilterIds,
            cursor: claimsCursor.cursor,
            walletAddress: null,
            viewerMemberSpaceId: null,
            memberOrEditorSpaceIds: [],
            typeIds: [CLAIM_TYPE_ID],
            ...EXPLORE_FEED_POLICY,
            // A claims-only page has no debate to lead with.
            leadWithPlayableDebate: false,
          })
        ),
    topicsCursor.ended || scope.length === 0
      ? null
      : timed('topics', () =>
          fetchTopicItems({
            browse: args.browse,
            spaceIds: scope,
            offset: topicsCursor.offset,
            first: topicsPerPage,
            version: `${TOPIC_SUGGESTIONS_VERSION}+${EXPLORE_MIX_VERSION}`,
          })
        ),
  ]);

  let claimItems: ExploreFeedItem[] = [];
  let nextClaims: ExploreInsertsCursor['claims'] = scope.length === 0 ? { ended: true } : claimsCursor;
  if (claims?.status === 'ok') {
    const feedVersion = claims.value.feed?.version ?? args.sort;
    claimItems = claims.value.items.map(item => ({
      ...item,
      ranking: { ...item.ranking, version: `${feedVersion}+${EXPLORE_MIX_VERSION}`, slot: 'claim' as const },
    }));
    nextClaims = claims.value.nextCursor === null ? { ended: true } : { ended: false, cursor: claims.value.nextCursor };
  }

  let topicItems: ExploreFeedItem[] = [];
  let nextTopics: ExploreInsertsCursor['topics'] = scope.length === 0 ? { ended: true } : topicsCursor;
  if (topics?.status === 'ok') {
    topicItems = topics.value.items;
    nextTopics = topics.value.next;
  }

  return {
    claims: claimItems,
    topics: topicItems,
    nextCursor: encodeInsertsCursor({ claims: nextClaims, topics: nextTopics }),
    ended: { claims: nextClaims.ended, topics: nextTopics.ended },
    partial: claims?.status === 'failed' || topics?.status === 'failed',
    // Run alongside the streams under its own budget (0.8 s, below theirs); a cache hit answers at
    // once, so at most it holds a fast cold-cache answer to that budget. Debates never wait on it.
    ...(trending ? { trending: await trending } : {}),
  };
}
