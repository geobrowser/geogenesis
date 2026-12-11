import { ContentIds, SystemIds } from '@geoprotocol/geo-sdk/lite';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';

import { Effect } from 'effect';
import { parse } from 'graphql';

import type { BrowseSidebarData } from '~/core/browse/fetch-browse-sidebar-data';
import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { graphql } from '~/core/io/graphql-client';
import { normId } from '~/core/utils/norm-id';
import { entityHomeSpaceId } from '~/core/utils/space/entity-home-space';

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
 * Enough for five strips with no chip repeated (a strip sits above every topic card, as in the
 * prototype, each with the next chips of this list), plus one so dropping the chip that equals the
 * topic card below a strip still leaves it full.
 */
export const TRENDING_TOPICS_SERVED = TRENDING_TOPICS_SHOWN * 5 + 1;

const IMAGE_RELATION_TYPE_IDS = [SystemIds.COVER_PROPERTY, ContentIds.AVATAR_PROPERTY].map(normId);
const IMAGE_URL_PROPERTY_ID = normId(SystemIds.IMAGE_URL_PROPERTY);
const NAME_PROPERTY_ID = normId(SystemIds.NAME_PROPERTY);

// The ranked feed's own fast path (`explore-best-document`): no `totalCount`, no filter, ids and
// Topics relations only. The topic's cover or avatar comes along so a chip needs no second read.
// The topic's name is read per space: the bare \`name\` is one space's name, not necessarily the
// space the chip opens, and a topic can be named differently in each space that holds it.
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
            names: valuesList(filter: { propertyId: { is: "${NAME_PROPERTY_ID}" } }) {
              spaceId
              text
            }
            relationsList(filter: { typeId: { in: [${IMAGE_RELATION_TYPE_IDS.map(id => `"${id}"`).join(', ')}] } }) {
              spaceId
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
  /** The topic's name in each space that names it. */
  names?: readonly { spaceId?: string | null; text?: string | null }[] | null;
  relationsList?: readonly {
    spaceId?: string | null;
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

/**
 * The cover or avatar the topic carries in \`spaceId\`, the space the chip opens: another space's
 * image would put one page's picture on a link to a different page.
 */
function imageOf(topic: NonNullable<TrendingSourceTopic>, spaceId: string): string | null {
  for (const typeId of IMAGE_RELATION_TYPE_IDS) {
    for (const relation of topic.relationsList ?? []) {
      if (normId(relation.typeId ?? '') !== typeId) continue;
      if (relation.spaceId && normId(relation.spaceId) !== spaceId) continue;
      const url = relation.toEntity?.valuesList?.find(value => value.text?.trim())?.text?.trim();
      if (url) return url;
    }
  }
  return null;
}

/**
 * The space a chip opens the topic in, and the name it shows, taken from that same space. The topic
 * page reads its name per space, so a name from any other space labels the chip with a title the
 * page it opens doesn't have.
 *
 * Spaces that name the topic come first: the first featured one, else the topic's home space by
 * \`entityHomeSpaceId\`, as topic cards resolve it. Only a topic named nowhere falls back to its bare
 * name and the first space holding it.
 */
function placeTopic(
  topic: NonNullable<TrendingSourceTopic>,
  scopeOrder: ReadonlyMap<string, number>,
  taggedInSpaceId: string | null | undefined
): { spaceId: string; name: string } | null {
  const namesBySpace = new Map<string, string>();
  for (const value of topic.names ?? []) {
    const text = value.text?.trim();
    if (!value.spaceId || !text) continue;
    const spaceId = normId(value.spaceId);
    if (!namesBySpace.has(spaceId)) namesBySpace.set(spaceId, text);
  }

  if (namesBySpace.size > 0) {
    const named = [...namesBySpace.keys()];
    const inScope = named
      .filter(spaceId => scopeOrder.has(spaceId))
      .sort((a, b) => scopeOrder.get(a)! - scopeOrder.get(b)!);
    const home = entityHomeSpaceId({
      values: named.map(spaceId => ({
        property: { id: SystemIds.NAME_PROPERTY },
        spaceId,
        value: namesBySpace.get(spaceId),
      })),
    });
    const spaceId = inScope[0] ?? (home ? normId(home) : named[0]!);
    return { spaceId, name: namesBySpace.get(spaceId)! };
  }

  const name = topic.name?.trim();
  if (!name) return null;
  const ownSpaces = (topic.spaceIds ?? []).map(normId);
  const inScope = ownSpaces
    .filter(spaceId => scopeOrder.has(spaceId))
    .sort((a, b) => scopeOrder.get(a)! - scopeOrder.get(b)!);
  const spaceId = inScope[0] ?? ownSpaces[0] ?? (taggedInSpaceId ? normId(taggedInSpaceId) : null);
  return spaceId ? { spaceId, name } : null;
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
      if (!topic?.id) continue;
      const id = normId(topic.id);
      if (counted.has(id)) continue;
      counted.add(id);
      const existing = tallies.get(id);
      if (existing) {
        existing.count += 1;
        continue;
      }
      const placed = placeTopic(topic, scopeOrder, relation.spaceId);
      if (!placed || excluded.has(nameKey(placed.name))) continue;
      tallies.set(id, {
        topic: { id, name: placed.name, spaceId: placed.spaceId, imageUrl: imageOf(topic, placed.spaceId) },
        count: 1,
        first: itemIndex,
      });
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
