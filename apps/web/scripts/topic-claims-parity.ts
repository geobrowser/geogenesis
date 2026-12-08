/**
 * Compares the Topic page's Claims order with gaia's `topicClaims` (GEO-3939), pair by pair.
 *
 * The browser side replays the page's own reads (A–H in the GEO-3939 plan) anonymously, with the
 * page's variables, and orders them with the page's own pure steps (`computeTopicClaimOrder`), all
 * reads landed. Every title (and every claim dropped for an empty name) comes from a real `GeoStore`
 * fed the way a signed-out visit feeds it (see `browserOrder`). The gaia side asks
 * `topicClaims(topicId, spaceId, claimsLimit: 40)`. A pair matches when the first 40 ids, their order,
 * each claim's space and each claim's title agree. A mismatch is retried once, since both sides read
 * live rows through caches of up to 60 s.
 *
 * Sample: every Featured topic slot (Topic tagged Featured in a DAO space), then up to `--extra`
 * more: two busy pairs whose topic is the space's own topic, the pairs with a recent agenda claim,
 * and the pairs with the most tagged claims.
 *
 * Run after gaia's `topic_claims` is deployed to testnet, from apps/web:
 *   bun scripts/topic-claims-parity.ts [--extra 50] [--pairs <topic>:<space>,...] [--browser-only] [--json]
 *
 * `--browser-only` prints the browser order without asking gaia (works before the deploy).
 * Exit code 1 when any pair still mismatches after the retry.
 *
 * Only while the gateway fields the page reads stay `shadow` (GEO-3939 plan 9.4): ask Patrick first.
 */
import { QueryClient } from '@tanstack/react-query';

import { Effect } from 'effect';

import { CLAIM_TYPE_ID, TOPICS_PROPERTY_ID } from '../core/claims/ontology';
import { FEATURED_TAG_ID, TAG_PROPERTY_ID, TOPIC_TYPE_ID } from '../core/constants';
import { fetchClaimsBestOrder, sortClaimsByBest } from '../core/debates/claims-best-order';
import { DEBATE_TYPE_ID } from '../core/debates/ontology';
import type { ExploreFeedItem } from '../core/explore/explore-card-item';
import { resolveExploreFeedRequestContext } from '../core/explore/resolve-explore-feed-request-context';
import { EntitiesOrderBy } from '../core/gql/graphql';
import { ID } from '../core/id';
import { getEntityPage } from '../core/io/queries';
import type { WhereCondition } from '../core/sync/experimental_query-layer';
import { hydrateEntityBatched } from '../core/sync/hydrate-entity-batcher';
import { E } from '../core/sync/orm';
import { GeoStore, reactiveRelations, reactiveValues, syncedEntities } from '../core/sync/store';
import { GeoEventStream } from '../core/sync/stream';
import { type RecentAgendaClaim, fetchRecentAgendaClaims } from '../core/templates/adapters/recent-agenda-claims';
import {
  type TopicClaimOrderRow,
  buildTopicClaimSeeds,
  claimVoteTotalFor,
  computeTopicClaimOrder,
} from '../core/templates/adapters/topic-claim-order';
import { aggregateClaimVotes } from '../core/templates/adapters/topic-claim-votes';
import {
  LIVE_CLAIMS_LIMIT,
  fetchTopicClaimVotes,
  topicFeedEntityIds,
  topicVoteClaimIds,
} from '../core/templates/adapters/topic-template-queries';
import { fetchTopicTaggedInSpace, topicTaggedInSpaceIds } from '../core/templates/adapters/use-topic-tagged-in-space';
import { TEMPLATE_ONTOLOGY, readEntityRelations } from '../core/templates/ontology';
import { readTopicFeed } from '../core/topics/browse/read-topic-feed';
import type { Entity } from '../core/types';
import { API, arg, numberArg } from './lib/debate-claims';

const EXTRA = numberArg('extra', { fallback: 50, min: 0 });
const BROWSER_ONLY = process.argv.includes('--browser-only');
const AS_JSON = process.argv.includes('--json');
const PAIRS_ARG = arg('pairs');

if (process.argv.includes('--help')) {
  console.log(
    'bun scripts/topic-claims-parity.ts [--extra 50] [--pairs <topic>:<space>,...] [--browser-only] [--json]'
  );
  process.exit(0);
}

type Pair = { topicId: string; spaceId: string; label: string };
type GaiaRow = {
  position: number;
  entityId: string;
  claimSpaceId: string;
  name: string | null;
  claimGroup: string;
  source: string;
};

const hex = (id: string) => ID.uuidToHex(id);

async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as { data?: T; errors?: unknown };
  if (body.errors || !body.data) throw new Error(`GraphQL: ${JSON.stringify(body.errors).slice(0, 400)}`);
  return body.data;
}

// ---- Sample ----

async function featuredSlots(): Promise<Pair[]> {
  const data = await gql<{
    relationsConnection: {
      nodes: {
        fromEntityId: string;
        spaceId: string;
        space: { type: string } | null;
        fromEntity: { name: string | null; types: { id: string }[] } | null;
      }[];
    };
  }>(
    `query($tag: UUID!, $featured: UUID!) {
      relationsConnection(first: 1000, filter: { typeId: { is: $tag }, toEntityId: { is: $featured } }) {
        nodes { fromEntityId spaceId space { type } fromEntity { name types { id } } }
      }
    }`,
    { tag: TAG_PROPERTY_ID, featured: FEATURED_TAG_ID }
  );
  return data.relationsConnection.nodes
    .filter(n => n.space?.type === 'DAO' && n.fromEntity?.types.some(t => hex(t.id) === TOPIC_TYPE_ID))
    .map(n => ({ topicId: hex(n.fromEntityId), spaceId: hex(n.spaceId), label: `featured: ${n.fromEntity?.name}` }));
}

function agendaPairs(agenda: readonly RecentAgendaClaim[]): Pair[] {
  // Pairs whose agenda claims tie on listedAt come first: they exercise the name tie-break.
  const byPair = new Map<string, number[]>();
  for (const claim of agenda) {
    for (const [topicHex, spaces] of claim.topicSpaces) {
      for (const spaceHex of spaces) {
        const key = `${topicHex}:${spaceHex}`;
        byPair.set(key, [...(byPair.get(key) ?? []), claim.listedAt]);
      }
    }
  }
  const ties = (listed: number[]) => listed.length - new Set(listed).size;
  return [...byPair.entries()]
    .sort(([, a], [, b]) => ties(b) - ties(a) || b.length - a.length)
    .map(([key, listed]) => {
      const [topicId, spaceId] = key.split(':');
      return { topicId, spaceId, label: `agenda: ${listed.length} claims, ${ties(listed)} listedAt ties` };
    });
}

/**
 * The (topic, space) pairs with the most Topics relations written in a DAO space, counted over the
 * first `pages` thousand relations by relation id (no order is asked, so not the newest).
 */
async function busiestPairs(pages = 5): Promise<Pair[]> {
  const counts = new Map<string, number>();
  let after: string | null = null;
  for (let page = 0; page < pages; page++) {
    const data: {
      relationsConnection: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: { toEntityId: string; spaceId: string; space: { type: string } | null }[];
      };
    } = await gql(
      `query($topics: UUID!, $after: Cursor) {
        relationsConnection(first: 1000, after: $after, filter: { typeId: { is: $topics } }) {
          pageInfo { hasNextPage endCursor }
          nodes { toEntityId spaceId space { type } }
        }
      }`,
      { topics: TOPICS_PROPERTY_ID, after }
    );
    for (const node of data.relationsConnection.nodes) {
      if (node.space?.type !== 'DAO') continue;
      const key = `${hex(node.toEntityId)}:${hex(node.spaceId)}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if (!data.relationsConnection.pageInfo.hasNextPage) break;
    after = data.relationsConnection.pageInfo.endCursor;
  }
  return [...counts.entries()]
    .sort(([, a], [, b]) => b - a)
    .map(([key, count]) => {
      const [topicId, spaceId] = key.split(':');
      return { topicId, spaceId, label: `busy: ${count} tagged` };
    });
}

/**
 * Busy pairs whose topic is the space's own topic (plan 1.6, L1): `/space/S/T` still renders the
 * entity page there, and Featured links will point at it.
 */
async function spaceTopicPairs(busy: readonly Pair[], count = 2): Promise<Pair[]> {
  const data = await gql<{ spacesConnection: { nodes: { id: string; topicId: string | null }[] } }>(
    `query {
      spacesConnection(first: 1000, filter: { type: { is: DAO }, topicId: { isNull: false } }) {
        nodes { id topicId }
      }
    }`
  );
  const ownTopic = new Set(
    data.spacesConnection.nodes.flatMap(n => (n.topicId ? [`${hex(n.topicId)}:${hex(n.id)}`] : []))
  );
  return busy
    .filter(pair => ownTopic.has(`${pair.topicId}:${pair.spaceId}`))
    .slice(0, count)
    .map(pair => ({ ...pair, label: `space topic, ${pair.label}` }));
}

// ---- Browser side: the page's reads through a real GeoStore, then its pure order ----

/**
 * A signed-out, fully loaded visit to `/space/S/T`, replayed headlessly through the page's own store
 * class and sync path, so every claim title (and every empty-name drop) is the one the store hands the
 * hook. The store's state is module-level, as in the browser, so it is emptied for each pair.
 *
 * 1. Server: the Best/Top/debate slices, the tag check, the agenda read, and the topic's entity page
 *    read (`getEntityPage(T, S)`), which `EntityStoreProvider` seeds the store with.
 * 2. First client render: the seeds step with no linked claims (as the server prefetch builds it), with
 *    the topic's own Claims relations read from the store (`useQueryEntity({ id: T, spaceId: S })`).
 * 3. The hook hydrates every seed with no kind by id, with no space (`useQueryEntities({ id: { in } })`),
 *    while `useQueryEntity` hydrates the topic itself, unscoped, through the batcher.
 * 4. The linked read lands: `useTopicLinkedEntities` (spaces [S], first 40, last update first) plus the
 *    next page `useQueryEntities` prefetches. Its rows are `store.getEntity(id)`, unscoped, in Best order.
 * 5. The seeds are built again from the store; whenever the kind-less id list changes, the hook
 *    hydrates the new list, so this repeats until it holds.
 */
async function browserOrder(pair: Pair, agenda: readonly RecentAgendaClaim[]) {
  const { topicId, spaceId } = pair;
  const context = await resolveExploreFeedRequestContext(spaceId, { anonymous: true });
  const slice = async (typeId: string, sort: 'best' | 'top'): Promise<ExploreFeedItem[]> => {
    const result = await readTopicFeed({ topicId, routeSpaceId: spaceId, typeIds: typeId, sort }, context);
    // Through JSON, as `/api/topics/feed` hands the rows to the browser.
    return JSON.parse(JSON.stringify(result.items ?? [])) as ExploreFeedItem[];
  };
  const [bestClaims, topClaims, bestDebates, topicPage] = await Promise.all([
    slice(CLAIM_TYPE_ID, 'best'),
    slice(CLAIM_TYPE_ID, 'top'),
    slice(DEBATE_TYPE_ID, 'best'),
    Effect.runPromise(getEntityPage(topicId, spaceId)),
  ]);
  const taggedIds = topicTaggedInSpaceIds(topicFeedEntityIds([topClaims, bestClaims, bestDebates]));
  const taggedInSpace =
    taggedIds.length > 0 ? await fetchTopicTaggedInSpace({ topicId, spaceId, entityIds: taggedIds }) : null;

  const page = freshPageStore();
  if (topicPage?.entity) page.store.seedFromServer([topicPage.entity]);

  let linked: { ids: string[]; rankByClaimId: Map<string, number> } | null = null;
  const readsNow = () => ({
    spaceId,
    topicId,
    bestClaims,
    topClaims,
    bestDebates,
    debatesFromSpaceFeed: false,
    taggedInSpace,
    isTaggedLoading: false,
    linkedClaims: linked
      ? sortClaimsByBest(
          linked.ids.map(id => page.store.getEntity(id)).filter((e): e is Entity => e != null),
          linked.rankByClaimId
        )
      : [],
    directClaimRels: readEntityRelations(
      page.store.getEntity(topicId, { spaceId }) ?? null,
      TEMPLATE_ONTOLOGY.TOPIC_CLAIMS_PROPERTY_ID
    ),
    recentAgendaClaims: agenda,
    viewerLinkedClaims: [],
  });
  const kindlessIds = () =>
    buildTopicClaimSeeds(readsNow())
      .seeds.filter(seed => seed.kind === undefined)
      .map(seed => seed.id);

  const hydrated = new Set<string>();
  const hydrateSeeds = async (ids: string[]) => {
    const key = ids.join(',');
    if (ids.length === 0 || hydrated.has(key)) return false;
    hydrated.add(key);
    await page.sync({ id: { in: ids } }, Math.max(ids.length, 1));
    return true;
  };

  // 2–3: the first render's seed hydrate, beside the topic's own hydrate.
  await Promise.all([
    hydrateSeeds(kindlessIds()),
    hydrateEntityBatched({ id: topicId, store: page.store, cache: page.cache, stream: page.stream }),
  ]);
  await settle();

  // 4: the linked read and its prefetched next page.
  const spaceIds = [spaceId];
  const where: WhereCondition = {
    types: [{ id: { equals: CLAIM_TYPE_ID } }],
    spaces: spaceIds.map(id => ({ equals: id })),
    relations: [
      {
        typeOf: { id: { equals: TOPICS_PROPERTY_ID } },
        toEntity: { id: { equals: topicId } },
        space: { in: spaceIds },
      },
    ],
  };
  const orderBy = [EntitiesOrderBy.UpdatedAtDesc];
  const first = await page.sync(where, LIVE_CLAIMS_LIMIT, { orderBy });
  if (first.hasNextPage && first.endCursor) {
    await page.sync(where, LIVE_CLAIMS_LIMIT, { orderBy, after: first.endCursor, offset: 0 });
  }
  const linkedIds = first.merged.map(entity => entity.id);
  const rankedIds = await fetchClaimsBestOrder(linkedIds.map(hex).sort(), spaceId);
  linked = { ids: linkedIds, rankByClaimId: new Map(rankedIds.map((id, index) => [hex(id), index])) };

  // 5: hydrate each new kind-less list until the seeds hold still.
  for (let round = 0; round < 5 && (await hydrateSeeds(kindlessIds())); round++);

  const reads = readsNow();
  // The votes are read for the seeds the first step picks, as on the page.
  const seedsOnly = computeTopicClaimOrder({ ...reads, voteTotalFor: () => 0 });
  const voteIds = topicVoteClaimIds(seedsOnly.seeds, seedsOnly.bestDebates);
  const votes = voteIds.length > 0 ? await fetchTopicClaimVotes(voteIds) : [];
  const { ordered } = computeTopicClaimOrder({
    ...reads,
    voteTotalFor: claimVoteTotalFor(aggregateClaimVotes(votes, null)),
  });
  return ordered.slice(0, LIVE_CLAIMS_LIMIT);
}

/** Lets the store's microtask flush (and the batcher's zero-delay timer) run. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** An empty page store: the module-level state the browser starts a visit with, and one store over it. */
function freshPageStore() {
  syncedEntities.clear();
  reactiveValues.set([]);
  reactiveRelations.set([]);
  const stream = new GeoEventStream();
  const store = new GeoStore(stream);
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  /** `useQueryEntities`' query: sync, then emit the rows for the store to take in. */
  const sync = async (
    where: WhereCondition,
    first: number,
    options: { after?: string; offset?: number; orderBy?: EntitiesOrderBy[] } = {}
  ) => {
    const result = await E.syncMany({ store, cache, where, first, ...options });
    stream.emit({
      type: GeoEventStream.ENTITIES_SYNCED,
      entities: result.merged,
      remoteEntities: result.remote,
      ...(result.confirmedAbsentEntityIds?.length ? { confirmedAbsentEntityIds: result.confirmedAbsentEntityIds } : {}),
    });
    await settle();
    return result;
  };
  return { store, stream, cache, sync };
}

// ---- Gaia side ----

async function gaiaOrder(pair: Pair): Promise<GaiaRow[]> {
  const data = await gql<{ topicClaims: GaiaRow[] }>(
    `query($topicId: UUID!, $spaceId: UUID!) {
      topicClaims(topicId: $topicId, spaceId: $spaceId, claimsLimit: ${LIVE_CLAIMS_LIMIT}) {
        position entityId claimSpaceId name claimGroup source
      }
    }`,
    { topicId: pair.topicId, spaceId: pair.spaceId }
  );
  return [...data.topicClaims].sort((a, b) => a.position - b.position);
}

type Diff = { position: number; browser: string; gaia: string } | null;

function firstDifference(browser: readonly TopicClaimOrderRow[], gaia: readonly GaiaRow[]): Diff {
  const length = Math.max(browser.length, gaia.length);
  for (let i = 0; i < length; i++) {
    const b = browser[i];
    const g = gaia[i];
    const bKey = b ? `${hex(b.seed.id)}@${hex(b.seed.spaceId)}` : '-';
    const gKey = g ? `${hex(g.entityId)}@${hex(g.claimSpaceId)}` : '-';
    // Same claim in the same space: it still differs when the titles do (the store names the page's).
    if (bKey === gKey && b?.seed.title === g?.name) continue;
    return {
      position: i + 1,
      browser: b ? `${bKey} (${b.source}/${b.group}, ${b.votes} votes, ${JSON.stringify(b.seed.title)})` : '-',
      gaia: g ? `${gKey} (${g.source}/${g.claimGroup}, ${JSON.stringify(g.name)})` : '-',
    };
  }
  return null;
}

// ---- Run ----

async function main() {
  const agenda = await fetchRecentAgendaClaims({});
  let pairs: Pair[];
  if (PAIRS_ARG) {
    pairs = PAIRS_ARG.split(',').map(entry => {
      const [topicId, spaceId] = entry.split(':').map(hex);
      return { topicId, spaceId, label: 'asked' };
    });
  } else {
    const featured = await featuredSlots();
    const busy = await busiestPairs();
    const extras = [...(await spaceTopicPairs(busy)), ...agendaPairs(agenda).slice(0, Math.ceil(EXTRA / 2)), ...busy];
    const seen = new Set(featured.map(p => `${p.topicId}:${p.spaceId}`));
    const extra: Pair[] = [];
    for (const pair of extras) {
      const key = `${pair.topicId}:${pair.spaceId}`;
      if (seen.has(key) || extra.length >= EXTRA) continue;
      seen.add(key);
      extra.push(pair);
    }
    pairs = [...featured, ...extra];
  }

  // The agenda read's caps (plan 3.6): none binds today; say so if one ever does.
  const maxTopics = Math.max(0, ...agenda.map(claim => claim.topicSpaces.size));
  console.error(`agenda claims ${agenda.length} (cap 1000), max topics per claim ${maxTopics} (cap 200)`);
  console.error(`pairs ${pairs.length}${BROWSER_ONLY ? ' (browser only)' : ''}`);

  // With --json, stdout is the JSON alone (for scripts/topic-claims-displayed.mjs); progress goes to stderr.
  const log = AS_JSON ? console.error : console.log;
  const results: unknown[] = [];
  let failures = 0;
  for (const pair of pairs) {
    const label = `${pair.topicId}:${pair.spaceId} [${pair.label}]`;
    try {
      const outcome = await comparePair(pair, agenda).catch(async error => {
        // Testnet times out now and then (504s on the linked-claims read): one retry.
        log(`retry    ${label}: ${String(error).slice(0, 120)}`);
        return comparePair(pair, agenda);
      });
      if (BROWSER_ONLY) {
        const { browser } = outcome;
        results.push({ ...pair, browser: browser.map(rowJson) });
        log(`${label}: ${browser.length} claims, ${browser.filter(row => row.group === 'agenda').length} agenda`);
        continue;
      }
      let { browser, diff } = outcome;
      if (diff) {
        // Live rows behind caches of up to 60 s: one retry before it counts.
        await new Promise(resolve => setTimeout(resolve, 61_000));
        ({ browser, diff } = await comparePair(pair, await fetchRecentAgendaClaims({})));
      }
      if (diff) failures++;
      results.push({ ...pair, count: browser.length, diff });
      log(
        diff
          ? `MISMATCH ${label} at ${diff.position}\n  browser ${diff.browser}\n  gaia    ${diff.gaia}`
          : `equal    ${label} (${browser.length})`
      );
    } catch (error) {
      failures++;
      results.push({ ...pair, error: String(error) });
      log(`ERROR    ${label}: ${String(error).slice(0, 300)}`);
    }
  }

  if (AS_JSON) console.log(JSON.stringify(results, null, 2));
  console.error(`${pairs.length - failures}/${pairs.length} ${BROWSER_ONLY ? 'read' : 'equal'}`);
  process.exit(failures > 0 ? 1 : 0);
}

async function comparePair(pair: Pair, agenda: readonly RecentAgendaClaim[]) {
  const browser = await browserOrder(pair, agenda);
  if (BROWSER_ONLY) return { browser, diff: null };
  return { browser, diff: firstDifference(browser, await gaiaOrder(pair)) };
}

function rowJson(row: TopicClaimOrderRow) {
  return {
    id: hex(row.seed.id),
    spaceId: hex(row.seed.spaceId),
    title: row.seed.title,
    source: row.source,
    group: row.group,
    votes: row.votes,
  };
}

await main();
