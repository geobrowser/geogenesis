import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';

import { Effect } from 'effect';
import { parse } from 'graphql';

import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import {
  type ExploreCardEntity,
  type ExploreFeedRow,
  buildExploreFeedRows,
  decodeExploreCardEntity,
} from '~/core/explore/explore-card-item';
import { exploreCardNodeFields, exploreCardPropertyFragment } from '~/core/explore/explore-card-selection';
import { ID } from '~/core/id';
import { graphql } from '~/core/io/graphql-client';
import { PAGED_TAIL_QUERY_KEY_MARKER } from '~/core/templates/adapters/topic-section-pages';
import { TEMPLATE_ONTOLOGY } from '~/core/templates/ontology';
import { normId } from '~/core/utils/norm-id';
import { validateSpaceId } from '~/core/utils/utils';

import { COVERAGE_TYPE_IDS } from '../ontology';

const FRAGMENT = 'TopicCoverageFragment';

/** When a source was published, first match wins. */
const DATE_PROPERTY_IDS = [TEMPLATE_ONTOLOGY.PUBLISH_DATE_PROPERTY_ID, TEMPLATE_ONTOLOGY.AIR_DATE_PROPERTY_ID];

/**
 * Coverage of a topic: everything published elsewhere that names it.
 *
 * The unscoped read is asked of `relationsConnection` rather than of entities, which is what makes
 * this one request instead of three problems. (The scoped read, which the Topic template uses, asks
 * `entitiesConnection` so it can sort newest first: see `scopedTopicCoverageSource`.) The relation is the thing being counted, so the connection can filter
 * on both ends at once — `typeId` for the `Topics` relation, `fromEntity.typeIds` for the kind of
 * thing pointing — and hand back the rows and a cursor together.
 *
 * No `totalCount`. The connection will answer with one, but a bare number beside the heading said
 * nothing a reader could use — the composition strip above already says how much of what a topic
 * holds — and asking for it is a second scan of the filtered set per page.
 *
 * `overlaps`, not `containedBy`. The two agree on today's data because these entities carry exactly
 * one type each, but they mean different things: `containedBy` requires the entity's types to be a
 * *subset* of the list, so an episode that ever picks up a second type would silently vanish.
 * `overlaps` asks "is it any of these kinds", which is the actual question.
 *
 * The `typeId` clause matters as much as the type list. Without it the filter matches any relation
 * aimed at the topic — a parent's `Subtopics` link included — and returns a count that looks
 * plausible and is wrong.
 *
 * Filtering server-side is also what keeps `Claim relation` out. It is the single largest carrier of
 * `Topics` in the graph — 830 of a 2,000-relation sample — and excluding claims by type client-side
 * never touched it, so roughly two in five coverage rows were claim plumbing.
 *
 * The per-entity selection is the explore feed's own, so these rows decode into exactly the item an
 * `ExploreFeedCard` renders — the same title, description, thumbnail, type list, timestamp and
 * comment count, resolved by the same code rather than by an approximation of it.
 *
 * It is requested unscoped, unlike on the feed. A topic gathers across every space in the graph, so
 * there is no space list to narrow the values and relations to before the rows say which spaces they
 * came from. What bounds the payload is the property and relation-type narrowing, which still
 * applies; the decoder scopes each row to its own display space afterwards.
 */
function topicCoverageSource(scopeRelation: boolean) {
  return scopeRelation ? scopedTopicCoverageSource() : unscopedTopicCoverageSource();
}

/** The unscoped read, by relation. Its only caller is `topic-coverage.tsx`, which nothing renders. */
function unscopedTopicCoverageSource() {
  return /* GraphQL */ `
  ${exploreCardPropertyFragment(FRAGMENT)}

  query TopicCoverage(
    $topicsPropertyId: UUID!
    $topicId: UUID!
    $typeIds: [UUID!]
    $spaceIds: [UUID!]
    $first: Int
    $after: Cursor
  ) {
    relationsConnection(
      first: $first
      after: $after
      filter: {
        typeId: { is: $topicsPropertyId }
        toEntityId: { is: $topicId }
        fromEntity: { typeIds: { overlaps: $typeIds }, spaceIds: { overlaps: $spaceIds } }
      }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        fromEntity {
          ${exploreCardNodeFields(FRAGMENT, { scopeListsToSpaces: false })}
        }
      }
    }
  }
`;
}

/**
 * The Topic template's read: newest first (GEO-3920).
 *
 * Asked of `entitiesConnection`, not `relationsConnection`, because a relation has no date to sort
 * by. In relation order a topic's sources came back by the link's id, which is no order at all: a
 * source tagged last week could be row 82 of 82 and never load. Entities sort by `createdAt`, which
 * is when the source was added to Geo — not the article's own publish date, and not when it was
 * tagged with this topic. The cursor is keyset (`createdAt`, `id`), so a source added after the first
 * page was read can't push a later page's rows along, and every row is read exactly once.
 *
 * The relation clauses move into `relations.some`, which keeps each of them on the one `Topics`
 * relation: its type, its target and the space it was published in. Without `typeId` the filter
 * matches any relation aimed at the topic (a parent's `Subtopics` link included); without the
 * relation's own `spaceId` a source tagged with this topic only in another space is listed as this
 * space's. The entity's types and spaces sit in `filter` too: the top-level `typeIds` argument is a
 * `UUIDFilter`, which has no `overlaps`.
 */
function scopedTopicCoverageSource() {
  return /* GraphQL */ `
  ${exploreCardPropertyFragment(FRAGMENT)}

  query TopicCoverage(
    $topicsPropertyId: UUID!
    $topicId: UUID!
    $typeIds: [UUID!]
    $spaceIds: [UUID!]
    $first: Int
    $after: Cursor
  ) {
    entitiesConnection(
      first: $first
      after: $after
      orderBy: [CREATED_AT_DESC]
      filter: {
        typeIds: { overlaps: $typeIds }
        spaceIds: { overlaps: $spaceIds }
        relations: {
          some: { typeId: { is: $topicsPropertyId }, toEntityId: { is: $topicId }, spaceId: { in: $spaceIds } }
        }
      }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ${exploreCardNodeFields(FRAGMENT, { scopeListsToSpaces: false })}
        publishDates: valuesList(filter: { propertyId: { in: [${DATE_PROPERTY_IDS.map(id => `"${id}"`).join(', ')}] } }) {
          propertyId
          spaceId
          datetime
          date
          text
        }
        sourceUrls: valuesList(filter: { propertyId: { is: "${TEMPLATE_ONTOLOGY.WEB_URL_PROPERTY_ID}" } }) {
          spaceId
          text
        }
      }
    }
  }
`;
}

/** Exported for the test that holds it to the same per-entity selection the explore feed uses. */
export const topicCoverageDocument = parse(topicCoverageSource(false)) as TypedDocumentNode<any, any>;

/** Newest first, with the Topics relation's own space filtered to `$spaceIds`. */
export const relationScopedTopicCoverageDocument = parse(topicCoverageSource(true)) as TypedDocumentNode<any, any>;

/** `publishedAt` is read by the relation-scoped query only. */
export type TopicCoverageRow = ExploreFeedRow & { publishedAt?: string | null; sourceUrl?: string | null };

export type TopicCoveragePage = {
  /** Card rows, still missing the parts only a space lookup can answer. */
  rows: TopicCoverageRow[];
  endCursor: string | null;
  hasNextPage: boolean;
};

const EMPTY_PAGE: TopicCoveragePage = { rows: [], endCursor: null, hasNextPage: false };

type CoverageConnection = {
  pageInfo?: { hasNextPage?: boolean | null; endCursor?: string | null } | null;
  nodes?: (Record<string, unknown> | null)[] | null;
} | null;

/** The unscoped read lists relations (`fromEntity` per node); the scoped one lists the entities. */
type CoverageResponse = {
  relationsConnection?: CoverageConnection;
  entitiesConnection?: CoverageConnection;
};

type DateValue = {
  propertyId: string;
  spaceId: string;
  datetime?: string | null;
  date?: string | null;
  text?: string | null;
};

/** The stored date, from the space the row is shown in if it has one, else from any other. */
function publishedAtOf(values: readonly DateValue[], spaceId: string): string | null {
  for (const propertyId of DATE_PROPERTY_IDS) {
    const dated = values
      .filter(value => ID.equals(value.propertyId, propertyId))
      .map(value => ({ spaceId: value.spaceId, date: value.datetime || value.date || value.text?.trim() }));
    const found =
      dated.find(value => value.date && ID.equals(value.spaceId, spaceId)) ?? dated.find(value => value.date);
    if (found?.date) return found.date;
  }
  return null;
}

/** Exported for tests. */
export function decodeCoverage(response: CoverageResponse): TopicCoveragePage {
  const byEntity = response.entitiesConnection !== undefined;
  const connection = byEntity ? response.entitiesConnection : response.relationsConnection;

  const entities: ExploreCardEntity[] = [];
  const datesById = new Map<string, readonly DateValue[]>();
  const urlsById = new Map<string, { spaceId: string; text?: string | null }[]>();
  for (const node of connection?.nodes ?? []) {
    const raw = byEntity ? node : node?.fromEntity;
    const decoded = decodeExploreCardEntity(raw);
    if (!decoded) continue;
    entities.push(decoded);
    datesById.set(decoded.id, (raw as { publishDates?: DateValue[] | null }).publishDates ?? []);
    urlsById.set(decoded.id, (raw as { sourceUrls?: { spaceId: string; text?: string | null }[] }).sourceUrls ?? []);
  }

  // The spaces these rows themselves named, which is the only space list this query can have. It
  // makes the builder prefer a space a reader can actually open over whichever the entity happened
  // to list first — the same preference the old hand-rolled row expressed as `find(validateSpaceId)`.
  const openableSpaceIds = new Set(entities.flatMap(entity => entity.spaces.filter(validateSpaceId).map(normId)));

  return {
    // No member/editor spaces: Coverage has no membership context, and the card is rendered with
    // its Join button hidden rather than shown in a state this query cannot determine.
    rows: buildExploreFeedRows(entities, openableSpaceIds, new Set()).map(row => ({
      ...row,
      publishedAt: publishedAtOf(datesById.get(row.entityId) ?? [], row.spaceId),
      sourceUrl:
        (
          urlsById.get(row.entityId)?.find(value => value.text && ID.equals(value.spaceId, row.spaceId)) ??
          urlsById.get(row.entityId)?.find(value => value.text)
        )?.text ?? null,
    })),
    endCursor: connection?.pageInfo?.endCursor ?? null,
    hasNextPage: connection?.pageInfo?.hasNextPage ?? false,
  };
}

export type TopicCoverageArgs = {
  topicId: string;
  first: number;
  after?: string;
  /** Undefined leaves the query unscoped, which is what the scope hook returns while it resolves. */
  spaceIds?: string[];
  /**
   * Also require the Topics relation to be published in `spaceIds`, so a source tagged with the
   * topic only in another space is left out. Ignored without `spaceIds`.
   */
  scopeRelationToSpaces?: boolean;
};

/** Shared with the Topic page's server prefetch, which must land on the hook's exact key. */
export function topicCoverageQueryKey({
  topicId,
  first,
  after,
  spaceIds,
  scopeRelationToSpaces = false,
}: TopicCoverageArgs) {
  const scopeRelation = scopeRelationToSpaces && spaceIds !== undefined;
  return [
    'topic',
    'coverage',
    ID.uuidToHex(topicId),
    first,
    after ?? null,
    spaceIds ?? null,
    ...(scopeRelation ? ['relation-scoped'] : []),
  ] as const;
}

/** One page of a topic's coverage. */
export function fetchTopicCoverage(
  { topicId, first, after, spaceIds, scopeRelationToSpaces = false }: TopicCoverageArgs,
  signal?: AbortSignal
): Promise<TopicCoveragePage> {
  const scopeRelation = scopeRelationToSpaces && spaceIds !== undefined;
  return Effect.runPromise(
    graphql({
      query: scopeRelation ? relationScopedTopicCoverageDocument : topicCoverageDocument,
      decoder: decodeCoverage,
      variables: {
        topicsPropertyId: ID.uuidToHex(TOPICS_PROPERTY_ID),
        topicId: ID.uuidToHex(topicId),
        typeIds: COVERAGE_TYPE_IDS.map(ID.uuidToHex),
        spaceIds: spaceIds?.map(ID.uuidToHex),
        first,
        after,
      },
      signal,
    })
  );
}

export function useTopicCoverage({
  topicId,
  first,
  after,
  spaceIds,
  scopeRelationToSpaces = false,
  enabled = true,
}: TopicCoverageArgs & { enabled?: boolean }) {
  const args = { topicId, first, after, spaceIds, scopeRelationToSpaces };
  const { data, isLoading, isPlaceholderData } = useQuery({
    enabled,
    queryKey: topicCoverageQueryKey(args),
    queryFn: ({ signal }) => fetchTopicCoverage(args, signal),
    // Holds the page being read while the next loads, so stepping doesn't collapse the section.
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  return { page: data ?? EMPTY_PAGE, isLoading, isPlaceholderData };
}

/**
 * The pages after the first, read only once a reader asks (GEO-3920). Keyed under the first page's
 * own key and the cursor it ended on, so the tail starts exactly where the page on screen stops, and
 * a different first page (another topic, or a refetch that moved the anchor) is a different tail.
 */
export function topicCoverageMoreQueryKey(args: TopicCoverageArgs, anchorCursor: string | null) {
  return [...topicCoverageQueryKey(args), PAGED_TAIL_QUERY_KEY_MARKER, anchorCursor] as const;
}

/**
 * Sources' "Show more": one `useInfiniteQuery`, the same load-more shape as a podcast show's episodes
 * (`use-live-podcast-show-template.ts`), seeded from the first page's `endCursor`.
 *
 * A loaded page is never re-read under the reader (`staleTime: Infinity`, no focus refetch): the
 * cursor is keyset, so no source added later can land in a page already read, and a re-read could
 * only cost time. New sources belong on the first page, which keeps its own refresh.
 */
export function useTopicCoverageMore({
  args,
  anchorCursor,
  enabled,
}: {
  /** The first page's arguments, unchanged. */
  args: TopicCoverageArgs;
  anchorCursor: string | null;
  enabled: boolean;
}) {
  return useInfiniteQuery({
    queryKey: topicCoverageMoreQueryKey(args, anchorCursor),
    enabled: enabled && anchorCursor !== null,
    initialPageParam: anchorCursor,
    queryFn: ({ pageParam, signal }) => fetchTopicCoverage({ ...args, after: pageParam ?? undefined }, signal),
    getNextPageParam: (page: TopicCoveragePage) => (page.hasNextPage ? (page.endCursor ?? undefined) : undefined),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}
