import type { ExploreFeedItem } from '~/core/explore/explore-card-item';
import { ID } from '~/core/id';
import { nameFromStoredValues } from '~/core/sync/stored-name';
import type { Entity, Relation } from '~/core/types';

import { orderClaimsByVotes } from './claim-vote-order';
import { type RecentAgendaClaim, agendaClaimsForTopic } from './recent-agenda-claims';
import type { ClaimMultiSpaceVotes } from './topic-claim-votes';
import {
  LIVE_CLAIMS_LIMIT,
  type TopicClaimSeed,
  type TopicClaimSource,
  buildClaimSeedsWithSources,
  keepTaggedItems,
} from './topic-template-queries';

/**
 * The Topic page's Claims order as pure steps (GEO-3939), so the page, its server prefetch, the parity
 * script against gaia's `topic_claims`, and the shadow compare that follows all run the same code.
 *
 * Two steps, because the page needs them apart: the seeds pick the claims (and so the vote ids), and
 * the vote order runs once those counts are in. `computeTopicClaimOrder` runs both, on reads that
 * have all landed.
 */

export type TopicClaimSeedReads = {
  spaceId: string;
  topicId: string;
  /** The feed slices as read, before the space's tag check. Undefined while loading. */
  bestClaims: ExploreFeedItem[] | undefined;
  topClaims: ExploreFeedItem[] | undefined;
  bestDebates: ExploreFeedItem[] | undefined;
  /** The debates came from the space feed (space homepage), which lists by space, not tag: not checked. */
  debatesFromSpaceFeed: boolean;
  /**
   * The tag check (`useTopicTaggedInSpace`): the feed rows the space tagged with the topic, by hex id.
   * A set keeps those rows. Null while it loads (rows held back) or after it failed (rows kept).
   */
  taggedInSpace: ReadonlySet<string> | null;
  isTaggedLoading: boolean;
  /** Claims linked to the topic in the space, already in Best order (`useTopicLinkedEntities`). */
  linkedClaims: readonly Entity[];
  /** The topic's own Claims relations. */
  directClaimRels: readonly Relation[];
  /** Every recent agenda claim (`fetchRecentAgendaClaims`), for all topics. */
  recentAgendaClaims: readonly RecentAgendaClaim[];
  /** The viewer's personal-space claims, after the cap. Empty for anything but the page. */
  viewerLinkedClaims: readonly Entity[];
};

export type TopicClaimSeeds = {
  seeds: TopicClaimSeed[];
  /** How many seeds lead as agenda claims, ordered among themselves. */
  agendaLeadCount: number;
  sourceByHex: ReadonlyMap<string, TopicClaimSource>;
  /** The debate rows after the tag check, whose claims also get vote counts. */
  bestDebates: ExploreFeedItem[];
};

const NO_FEED_ITEMS: ExploreFeedItem[] = [];

/** The debate rows the page shows: tag-checked, unless they came from the space feed. */
export function tagCheckedDebates({
  bestDebates,
  debatesFromSpaceFeed,
  taggedInSpace,
  isTaggedLoading,
}: Pick<
  TopicClaimSeedReads,
  'bestDebates' | 'debatesFromSpaceFeed' | 'taggedInSpace' | 'isTaggedLoading'
>): ExploreFeedItem[] {
  if (debatesFromSpaceFeed) return bestDebates ?? NO_FEED_ITEMS;
  return keepTaggedItems(bestDebates, taggedInSpace, isTaggedLoading);
}

/** Step 1: the space's tag check, the agenda claims for this topic, and the merge. */
export function buildTopicClaimSeeds(reads: TopicClaimSeedReads): TopicClaimSeeds {
  const keepTagged = (items: ExploreFeedItem[] | undefined) =>
    keepTaggedItems(items, reads.taggedInSpace, reads.isTaggedLoading);
  const bestClaims = keepTagged(reads.bestClaims);
  const bestDebates = tagCheckedDebates(reads);
  const agendaClaims = agendaClaimsForTopic(reads.recentAgendaClaims, reads.topicId, reads.spaceId);
  const { seeds, sourceByHex } = buildClaimSeedsWithSources({
    spaceId: reads.spaceId,
    bestClaims,
    topClaims: keepTagged(reads.topClaims),
    bestDebates,
    linkedClaims: reads.linkedClaims,
    directClaimRels: reads.directClaimRels,
    agendaClaims,
    viewerLinkedClaims: reads.viewerLinkedClaims,
  });
  return {
    seeds,
    agendaLeadCount: new Set(agendaClaims.map(claim => ID.uuidToHex(claim.id))).size,
    sourceByHex,
    bestDebates,
  };
}

/** Step 2: most votes first, agenda claims among themselves and then the rest (GEO-3876). */
export function orderTopicClaims({
  seeds,
  agendaLeadCount,
  voteTotalFor,
}: {
  seeds: readonly TopicClaimSeed[];
  agendaLeadCount: number;
  voteTotalFor: (hex: string) => number;
}): TopicClaimSeed[] {
  return orderClaimsByVotes({ seeds, leadingCount: agendaLeadCount, voteTotalFor });
}

/** The number a claim row shows and the order uses: Agree + Disagree, every space. */
export function claimVoteTotalFor(
  votesByClaim: ReadonlyMap<string, Pick<ClaimMultiSpaceVotes, 'totalPositive' | 'totalNegative'>>
): (hex: string) => number {
  return hex => {
    const votes = votesByClaim.get(hex);
    return (votes?.totalPositive ?? 0) + (votes?.totalNegative ?? 0);
  };
}

/** `agenda` leads; `fill` is everything after it. Gaia's `topic_claims` adds `ranked` ahead of both later. */
export type TopicClaimGroup = 'agenda' | 'fill';

export type TopicClaimOrderRow = {
  seed: TopicClaimSeed;
  source: TopicClaimSource;
  group: TopicClaimGroup;
  votes: number;
};

/** Both steps, for reads that have all landed: the order gaia's `topic_claims` must match. */
export function computeTopicClaimOrder(
  reads: TopicClaimSeedReads & { voteTotalFor: (hex: string) => number }
): TopicClaimSeeds & { ordered: TopicClaimOrderRow[] } {
  const built = buildTopicClaimSeeds(reads);
  const agendaHexes = new Set(built.seeds.slice(0, built.agendaLeadCount).map(seed => ID.uuidToHex(seed.id)));
  const ordered = orderTopicClaims({ ...built, voteTotalFor: reads.voteTotalFor }).map(seed => {
    const hex = ID.uuidToHex(seed.id);
    return {
      seed,
      source: built.sourceByHex.get(hex) ?? 'best',
      group: agendaHexes.has(hex) ? ('agenda' as const) : ('fill' as const),
      votes: Math.max(reads.voteTotalFor(hex), 0),
    };
  });
  return { ...built, ordered };
}

/**
 * How many rows of the linked-claims read the page's store holds: `useTopicLinkedEntities` reads 40
 * and prefetches the next 40 into the store (`prefetchNextPage` is on), both with values in the space.
 */
export const LINKED_CLAIMS_STORE_WINDOW = LIVE_CLAIMS_LIMIT * 2;

/**
 * The topic's own Claims relations as the page reads them (GEO-3939). The page reads the topic from its
 * store, and `resolveRelationNames` renames a target the store holds. Those are the linked read's first
 * 80 rows, whose values are in the space only: a target among them takes its Name in the space, else
 * the API `name`, and a blank Name in the space blanks it (the seed step then drops it). Other targets
 * keep the name the topic read gave them. For readers without the page's store (the parity script).
 *
 * `linkedRows` are the linked read's raw rows in server order (last update first), before Best order.
 */
export function nameDirectClaimsLikeStore(
  directClaimRels: readonly Relation[],
  linkedRows: readonly Pick<Entity, 'id' | 'name' | 'values'>[]
): Relation[] {
  const held = new Map(linkedRows.slice(0, LINKED_CLAIMS_STORE_WINDOW).map(row => [ID.uuidToHex(row.id), row]));
  return directClaimRels.map(rel => {
    const row = held.get(ID.uuidToHex(rel.toEntity.id));
    if (!row) return rel;
    const name = nameFromStoredValues(row.values, row.name) ?? rel.toEntity.name;
    return name === rel.toEntity.name ? rel : { ...rel, toEntity: { ...rel.toEntity, name } };
  });
}
