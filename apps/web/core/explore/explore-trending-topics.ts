import { ContentIds, SystemIds } from '@geoprotocol/geo-sdk/lite';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';

import { Effect } from 'effect';
import { parse } from 'graphql';

import type { BrowseSidebarData } from '~/core/browse/fetch-browse-sidebar-data';
import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { graphql } from '~/core/io/graphql-client';
import { normId } from '~/core/utils/norm-id';

import { TRENDING_TOPICS_SHOWN } from './explore-rows';

/**
 * GEO-3970. "Trending topics" on Explore: the topics most tagged on the top Best items of the
 * anonymous featured scope (decision A3). No backend ranking of its own: one read of Best's first
 * rows and their Topics relations, counted here.
 */

export type ExploreTrendingTopic = {
  id: string;
  name: string;
  /** The space the topic page opens in. */
  spaceId: string;
  imageUrl: string | null;
};

/**
 * The gaia read's own deadline. The cache shares one computation per instance, so a read that never
 * settles would hold every later request to its budget and block every refresh.
 */
export const TRENDING_COMPUTE_TIMEOUT_MS = 10_000;

/** How deep into Best the count looks (decision A3). */
export const TRENDING_TOPICS_SOURCE_ITEMS = 60;

/**
 * One more than the strip shows, so dropping the chip that equals the topic card right below it
 * still leaves a full strip.
 */
export const TRENDING_TOPICS_SERVED = TRENDING_TOPICS_SHOWN + 1;

const IMAGE_RELATION_TYPE_IDS = [SystemIds.COVER_PROPERTY, ContentIds.AVATAR_PROPERTY].map(normId);
const IMAGE_URL_PROPERTY_ID = normId(SystemIds.IMAGE_URL_PROPERTY);

// The ranked feed's own fast path (`explore-best-document`): no `totalCount`, no filter, ids and
// Topics relations only. The topic's cover or avatar comes along so a chip needs no second read.
const TRENDING_SOURCE = /* GraphQL */ `
  query ExploreTrendingTopics($first: Int, $spaceIds: [UUID!]) {
    entitiesRankedForFeedConnection(first: $first, spaceIds: $spaceIds) {
      nodes {
        id
        relationsList(filter: { typeId: { is: "${TOPICS_PROPERTY_ID}" } }) {
          spaceId
          toEntity {
            id
            name
            spaceIds
            relationsList(filter: { typeId: { in: [${IMAGE_RELATION_TYPE_IDS.map(id => `"${id}"`).join(', ')}] } }) {
              typeId
              toEntity {
                valuesList(filter: { propertyId: { is: "${IMAGE_URL_PROPERTY_ID}" } }) {
                  text
                }
              }
            }
          }
        }
      }
    }
  }
`;
const trendingDocument = parse(TRENDING_SOURCE) as TypedDocumentNode<any, any>;

export type TrendingSourceTopic = {
  id: string;
  name?: string | null;
  spaceIds?: readonly string[] | null;
  relationsList?: readonly {
    typeId?: string | null;
    toEntity?: { valuesList?: readonly { text?: string | null }[] | null } | null;
  }[];
} | null;

export type TrendingSourceItem = {
  id: string;
  relationsList?: readonly { spaceId?: string | null; toEntity?: TrendingSourceTopic }[] | null;
} | null;

/** Lower case letters and digits only, so "Wars & conflicts" and "Wars and conflicts"-like spacing match. */
function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function imageOf(topic: NonNullable<TrendingSourceTopic>): string | null {
  for (const typeId of IMAGE_RELATION_TYPE_IDS) {
    for (const relation of topic.relationsList ?? []) {
      if (normId(relation.typeId ?? '') !== typeId) continue;
      const url = relation.toEntity?.valuesList?.find(value => value.text?.trim())?.text?.trim();
      if (url) return url;
    }
  }
  return null;
}

/**
 * Topics by how many of the items carry them (each item counts a topic once), ties to the one met
 * first in Best's order. Topics named like a featured space are dropped: a chip saying the tab's own
 * name is no news.
 */
export function rankTrendingTopics(args: {
  items: readonly TrendingSourceItem[];
  /** The anonymous scope, in featured order: where a topic page opens when the topic lives there. */
  scopeSpaceIds: readonly string[];
  featuredSpaceNames: readonly string[];
  limit?: number;
}): ExploreTrendingTopic[] {
  const limit = args.limit ?? TRENDING_TOPICS_SERVED;
  const excluded = new Set(args.featuredSpaceNames.map(nameKey).filter(Boolean));
  const scopeOrder = new Map(args.scopeSpaceIds.map((id, index) => [normId(id), index]));
  const tallies = new Map<string, { topic: ExploreTrendingTopic; count: number; first: number }>();

  args.items.forEach((item, itemIndex) => {
    const counted = new Set<string>();
    for (const relation of item?.relationsList ?? []) {
      const topic = relation.toEntity;
      const name = topic?.name?.trim();
      if (!topic?.id || !name || excluded.has(nameKey(name))) continue;
      const id = normId(topic.id);
      if (counted.has(id)) continue;
      counted.add(id);
      const existing = tallies.get(id);
      if (existing) {
        existing.count += 1;
        continue;
      }
      const ownSpaces = (topic.spaceIds ?? []).map(normId);
      const inScope = ownSpaces
        .filter(spaceId => scopeOrder.has(spaceId))
        .sort((a, b) => scopeOrder.get(a)! - scopeOrder.get(b)!);
      const spaceId = inScope[0] ?? ownSpaces[0] ?? (relation.spaceId ? normId(relation.spaceId) : null);
      if (!spaceId) continue;
      tallies.set(id, { topic: { id, name, spaceId, imageUrl: imageOf(topic) }, count: 1, first: itemIndex });
    }
  });

  return [...tallies.values()]
    .sort((a, b) => b.count - a.count || a.first - b.first)
    .slice(0, limit)
    .map(entry => entry.topic);
}

/** The anonymous scope's trending topics, read fresh (see `explore-trending-cache` for the cached path). */
export async function computeExploreTrendingTopics(args: {
  browse: BrowseSidebarData;
  scopeSpaceIds: readonly string[];
}): Promise<ExploreTrendingTopic[]> {
  if (args.scopeSpaceIds.length === 0) return [];
  const items = await Effect.runPromise(
    graphql({
      query: trendingDocument,
      decoder: (data: { entitiesRankedForFeedConnection?: { nodes?: TrendingSourceItem[] | null } | null }) =>
        data.entitiesRankedForFeedConnection?.nodes ?? [],
      variables: { first: TRENDING_TOPICS_SOURCE_ITEMS, spaceIds: [...args.scopeSpaceIds] },
      timeoutMs: TRENDING_COMPUTE_TIMEOUT_MS,
    })
  );
  return rankTrendingTopics({
    items,
    scopeSpaceIds: args.scopeSpaceIds,
    featuredSpaceNames: args.browse.featured.map(space => space.name),
  });
}
