import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { Effect, Either } from 'effect';

import { FEATURED_TAG_ID, TAG_PROPERTY_ID, TOPIC_TYPE_ID } from '~/core/constants';
import { Environment } from '~/core/environment';

import { graphql } from './graphql';

/** A topic this space has tagged Featured, for the chips at the top of its homepage (GEO-3909). */
export interface SpaceFeaturedTopic {
  id: string;
  name: string;
}

/**
 * Generous for a hand-curated list, and bounded so a space that tags hundreds of topics can't turn
 * one section of the homepage into a large query.
 */
const MAX_FEATURED_TOPICS = 50;

interface FeaturedTopicNode {
  id: string;
  name: string | null;
  /** The Name values this space published for the topic; usually one. */
  valuesList?: Array<{ text: string | null }> | null;
  relationsList: Array<{ entity: { createdAt: string | null } | null }> | null;
}

interface NetworkResult {
  entitiesConnection: { nodes: FeaturedTopicNode[] } | null;
}

/**
 * Topics tagged Featured *by this space*.
 *
 * Both clauses carry weight. Featured is also on claims, news stories, cities and every new space's
 * ranking blocks, so without the Topic type clause those would show as chips. And a topic is
 * featured by whichever space published the tag relation: without `spaceId` a topic another space
 * featured would show here too, the same way the tagged-claims query scopes its tag relation
 * (`core/debates/tagged-claims.ts`).
 *
 * The `relationsList` returns those same tag relations, for their creation time. The `valuesList`
 * returns the Name this space gave the topic, since a chip should read like the page it opens.
 */
export const spaceFeaturedTopicsQuery = (spaceId: string) => {
  const featuredInSpace = `typeId: { is: ${JSON.stringify(TAG_PROPERTY_ID)} }, toEntityId: { is: ${JSON.stringify(FEATURED_TAG_ID)} }, spaceId: { is: ${JSON.stringify(spaceId)} }`;

  return `
  {
    entitiesConnection(
      filter: {
        and: [
          { relations: { some: { typeId: { is: ${JSON.stringify(SystemIds.TYPES_PROPERTY)} }, toEntityId: { is: ${JSON.stringify(TOPIC_TYPE_ID)} } } } },
          { relations: { some: { ${featuredInSpace} } } }
        ]
      }
      first: ${MAX_FEATURED_TOPICS}
    ) {
      nodes {
        id
        name
        valuesList(filter: { spaceId: { is: ${JSON.stringify(spaceId)} }, propertyId: { is: ${JSON.stringify(SystemIds.NAME_PROPERTY)} } }) {
          text
        }
        relationsList(filter: { ${featuredInSpace} }) {
          entity {
            createdAt
          }
        }
      }
    }
  }
`;
};

/** The newest of a topic's Featured tag relations, in seconds; `-Infinity` when none has a time. */
function newestTagTime(node: FeaturedTopicNode): number {
  let newest = Number.NEGATIVE_INFINITY;
  for (const relation of node.relationsList ?? []) {
    const createdAt = Number(relation.entity?.createdAt);
    if (Number.isFinite(createdAt) && createdAt > newest) newest = createdAt;
  }
  return newest;
}

/**
 * The name this space gave the topic, falling back to the graph's name: the rule the topic page's
 * title follows (`Entities.nameInSpace`, GEO-2778), so the chip reads like the page it opens. An
 * empty value counts as unnamed there too.
 */
function nameInSpace(node: FeaturedTopicNode): string | undefined {
  for (const value of node.valuesList ?? []) {
    const text = value.text?.trim();
    if (text) return text;
  }
  return node.name?.trim() || undefined;
}

/**
 * Newest tag first, so this week's picks lead a list that also holds older curation, then by name.
 *
 * Not the tag relation's `position`: that orders the tag among one topic's own tags, not the space's
 * featured topics against each other, and no UI lets a curator set it for this.
 *
 * Labels are this space's name for the topic (`nameInSpace`), trimmed (some carry a trailing space
 * or newline), and nameless topics dropped, since a chip needs a
 * label. One chip per entity, and one per name, as the subtopic chips do: two entities sharing a
 * name would read as a duplicate. The space's own topic is left out, since the page already is it.
 */
export function decodeSpaceFeaturedTopics(
  nodes: readonly FeaturedTopicNode[],
  { excludeTopicId }: { excludeTopicId?: string | null } = {}
): SpaceFeaturedTopic[] {
  const candidates: Array<SpaceFeaturedTopic & { taggedAt: number }> = [];

  for (const node of nodes) {
    const name = nameInSpace(node);
    if (!node.id || !name || node.id === excludeTopicId) continue;
    candidates.push({ id: node.id, name, taggedAt: newestTagTime(node) });
  }

  candidates.sort((a, b) => b.taggedAt - a.taggedAt || a.name.localeCompare(b.name));

  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const topics: SpaceFeaturedTopic[] = [];

  for (const { id, name } of candidates) {
    const nameKey = name.toLowerCase();
    if (seenIds.has(id) || seenNames.has(nameKey)) continue;
    seenIds.add(id);
    seenNames.add(nameKey);
    topics.push({ id, name });
  }

  return topics;
}

/**
 * Throws on a transport failure, like `fetchSubtopics`, so the caller decides whether to report it;
 * an abort is rethrown as is.
 */
export async function fetchSpaceFeaturedTopics(
  spaceId: string,
  { excludeTopicId, signal }: { excludeTopicId?: string | null; signal?: AbortSignal } = {}
): Promise<SpaceFeaturedTopic[]> {
  const queryEffect = graphql<NetworkResult>({
    query: spaceFeaturedTopicsQuery(spaceId),
    endpoint: Environment.getConfig().api,
    signal,
  });

  const resultOrError = await Effect.runPromise(Effect.either(queryEffect));

  if (Either.isLeft(resultOrError)) {
    const error = resultOrError.left;
    if (error._tag === 'AbortError') throw error;
    throw new Error(`Failed to fetch featured topics for space ${spaceId}: ${error._tag}`);
  }

  return decodeSpaceFeaturedTopics(resultOrError.right?.entitiesConnection?.nodes ?? [], { excludeTopicId });
}
