'use client';

import { keepPreviousData, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { CLAIM_TYPE_ID } from '~/core/claims/ontology';
import { CURATED_TOPIC_TAG_ID, NEWS_STORY_TYPE_ID, TAG_PROPERTY_ID, TOPIC_TYPE_ID } from '~/core/constants';
import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import type { ExploreFeedItem } from '~/core/explore/explore-card-item';
import { usePersonalSpaceId } from '~/core/hooks/use-personal-space-id';
import { ID } from '~/core/id';
import { useQueryEntities, useQueryEntity } from '~/core/sync/use-store';
import { useTopicAncestors } from '~/core/topics/browse/use-topic-ancestors';
import { useTopicConnectionCounts } from '~/core/topics/browse/use-topic-connection-counts';
import {
  type TopicCoveragePage,
  type TopicCoverageRow,
  topicCoverageMoreQueryKey,
  useTopicCoverage,
  useTopicCoverageMore,
} from '~/core/topics/browse/use-topic-coverage';
import { useTopicLinkedEntities } from '~/core/topics/browse/use-topic-linked-entities';
import type { Entity } from '~/core/types';
import { Entities } from '~/core/utils/entity';
import { normId } from '~/core/utils/norm-id';
import { resolveEntitySpaceId } from '~/core/utils/space/entity-home-space';
import { NavUtils } from '~/core/utils/utils';

import {
  type BreadcrumbItem,
  type ClaimKind,
  type ClaimSummaryModel,
  type ClaimVoteTarget,
  type EntityLinkKind,
  type EntityLinkRowModel,
  type EntityListSectionModel,
  type SectionMoreModel,
  type SourceMediaKind,
  type SplitRow,
  type TemplateDataSource,
  type TopicRecentDebateModel,
  type TopicStatModel,
  type TopicTemplateModel,
  type TopicTimelineHighlightModel,
  type VoteChoice,
  formatCompactCount,
} from '../models';
import {
  TEMPLATE_ONTOLOGY,
  buildEntityContextMap,
  extractEntityFlags,
  extractGraphConnections,
  formatOntologyDate,
  readClaimKind,
  readEntityRelations,
  readEntityTextValue,
  resolvePostAuthor,
  resolveTemplateImageUrl,
} from '../ontology';
import { type FrozenClaimOrder, applyFrozenClaimOrder, claimOrderKey, freezeClaimOrder } from './claim-vote-order';
import { debateParticipantsKey, toDebateGalleryModel } from './debate-gallery-model';
import { type RecentAgendaClaim, useRecentAgendaClaims } from './recent-agenda-claims';
import { topicCoverageIngestionLink } from './source-ingestion-links';
import { buildTopicClaimSeeds, claimVoteTotalFor, orderTopicClaims, tagCheckedDebates } from './topic-claim-order';
import { aggregateClaimVotes, baselineVoteFor } from './topic-claim-votes';
import type { TopicClaimsShadowInputs } from './topic-claims-compare';
import {
  TIMELINE_FIRST_PAGE,
  type TimelineEntry,
  holdShownTimeline,
  mergeViewerTimeline,
  nextTimelineFirst,
  orderSourceEntries,
  topicSectionKey,
} from './topic-section-pages';
import {
  LIVE_CLAIMS_LIMIT,
  LIVE_COVERAGE_LIMIT,
  TOPIC_CLAIM_VOTES_QUERY_PREFIX,
  TOPIC_FEED_STALE_MS,
  type TopicBestDebates,
  fetchTopicClaimVotes,
  topicBestDebatesQueryKey,
  topicClaimVotesQueryKey,
  topicFeedDebates as topicFeedDebatesOf,
  topicFeedEntityIds,
  topicFeedSliceQueryKey,
  topicVoteClaimIds,
} from './topic-template-queries';
import { useDebateParticipantsBatch } from './use-debate-participants-batch';
import { type TweetAuthorMetadata, fetchPostAuthorMetadata, useHydratedSourceCards } from './use-hydrated-source-cards';
import { useInitialHydrationGate } from './use-initial-hydration-gate';
import { useLiveEntityActions } from './use-live-entity-actions';
import { useTopicTaggedInSpace } from './use-topic-tagged-in-space';
import { type ViewerTopicSource, useViewerSpaceId, useViewerTopicSources } from './use-viewer-sources';

/** How long the sections wait, from first render, for the claim vote counts that order the Claims list. */
const CLAIM_VOTES_MAX_WAIT_MS = 4000;
const NO_COVERAGE_ROWS: TopicCoveragePage['rows'] = [];
const NO_ENTITIES: Entity[] = [];
const NO_AGENDA_CLAIMS: RecentAgendaClaim[] = [];
/** How many of the viewer's own personal-space claims or events a Topic reads. */
const VIEWER_ADDED_LIMIT = 8;
/**
 * News events newest `Event date` first, read on the server. Last update would rank by when anyone
 * last touched an event, which surfaced year-old events over last week's. Events without a date come
 * after every dated one.
 */
const EVENTS_BY_DATE_SORT = {
  propertyId: TEMPLATE_ONTOLOGY.EVENT_DATE_PROPERTY_ID,
  direction: 'desc',
  dataType: 'datetime',
  includeWithoutValue: true,
} as const;

async function fetchTopicFeedSlice({
  topicId,
  spaceId,
  typeId,
  sort = 'best',
  endpoint = 'topic',
  signal,
}: {
  topicId: string;
  spaceId: string;
  typeId: string;
  sort?: 'best' | 'top';
  endpoint?: 'topic' | 'space';
  signal?: AbortSignal;
}): Promise<ExploreFeedItem[]> {
  const params = new URLSearchParams(
    endpoint === 'space'
      ? {
          spaceId,
          spaceTopicId: topicId,
          sort,
          typeIds: typeId,
        }
      : {
          topicId,
          spaceId,
          sort,
          typeIds: typeId,
        }
  );
  const path = endpoint === 'space' ? '/api/topics/space/feed' : '/api/topics/feed';
  const response = await fetch(`${path}?${params.toString()}`, {
    credentials: 'include',
    signal,
  });
  if (!response.ok) return [];
  const data = (await response.json()) as { items?: ExploreFeedItem[] };
  return data.items ?? [];
}

/**
 * One row of the Sources section before it becomes a card: a coverage row (the space's, or the
 * viewer's published), a curated `Stories` link, or a source the viewer has staged. Kept raw so a
 * held list (GEO-3920) still picks up a Tweet author that lands after it was held.
 */
type SourceEntry =
  | { kind: 'row'; id: string; row: TopicCoverageRow }
  | { kind: 'story'; id: string; name: string; spaceId: string | null }
  | { kind: 'local'; id: string; source: ViewerTopicSource };

const rowEntry = (row: TopicCoverageRow): SourceEntry => ({ kind: 'row', id: row.entityId, row });
const sourceEntryId = (entry: SourceEntry) => entry.id;

/** Ids of the Tweets and Posts among coverage rows, whose cards name an author looked up separately. */
function tweetIdsOf(rows: readonly TopicCoverageRow[]): string[] {
  const ids: string[] = [];
  for (const row of rows) {
    if (
      row.types.some(
        t => ID.equals(t.id, TEMPLATE_ONTOLOGY.TWEET_TYPE_ID) || ID.equals(t.id, TEMPLATE_ONTOLOGY.POST_TYPE_ID)
      )
    ) {
      ids.push(ID.uuidToHex(row.entityId));
    }
  }
  return ids;
}

function tweetAuthorsQueryKey(ids: readonly string[]) {
  return ['live-topic-template', 'tweet-authors', ids.join(',')] as const;
}

const authorMapsOf = (results: { data?: Map<string, TweetAuthorMetadata> }[]) => results.map(result => result.data);

/** A Timeline row with what sorts it, or null for an event with no name. */
function timelineEntryOf(eventEntity: Entity, spaceId: string): TimelineEntry<TopicTimelineHighlightModel> | null {
  if (!eventEntity.name) return null;
  const rawDate = readEntityTextValue(eventEntity, TEMPLATE_ONTOLOGY.EVENT_DATE_PROPERTY_ID);
  const ts = rawDate ? Date.parse(rawDate) : NaN;
  return {
    id: eventEntity.id,
    // Null without a usable date, so undated events stay last even behind pre-1970 ones.
    sortTs: Number.isFinite(ts) ? ts : null,
    item: {
      id: eventEntity.id,
      when: formatOntologyDate(rawDate) ?? 'Event',
      title: eventEntity.name,
      summary: eventEntity.description ?? undefined,
      href: NavUtils.toEntity(resolveEntitySpaceId(eventEntity, spaceId), eventEntity.id),
    },
  };
}

function timelineEntriesOf(entities: readonly Entity[], spaceId: string) {
  return entities.flatMap(entity => timelineEntryOf(entity, spaceId) ?? []);
}

function classifyCoverage(
  typeIds: readonly string[],
  typeName: string | null
): { kind: EntityLinkKind; label: string; mediaType: SourceMediaKind } {
  if (typeIds.some(id => ID.equals(id, NEWS_STORY_TYPE_ID))) {
    return { kind: 'news-story', label: typeName ?? 'News story', mediaType: 'article' };
  }
  if (typeIds.some(id => ID.equals(id, TEMPLATE_ONTOLOGY.ARTICLE_TYPE_ID))) {
    return { kind: 'source', label: typeName ?? 'Article', mediaType: 'article' };
  }
  if (typeIds.some(id => ID.equals(id, TEMPLATE_ONTOLOGY.EPISODE_TYPE_ID))) {
    return { kind: 'source', label: typeName ?? 'Podcast', mediaType: 'video' };
  }
  if (
    typeIds.some(id => ID.equals(id, TEMPLATE_ONTOLOGY.TWEET_TYPE_ID) || ID.equals(id, TEMPLATE_ONTOLOGY.POST_TYPE_ID))
  ) {
    return { kind: 'post', label: typeName ?? 'Post', mediaType: 'tweet' };
  }
  if (typeIds.some(id => ID.equals(id, TEMPLATE_ONTOLOGY.DATASET_TYPE_ID))) {
    return { kind: 'source', label: typeName ?? 'Dataset', mediaType: 'dataset' };
  }
  return { kind: 'source', label: typeName ?? 'Document', mediaType: 'document' };
}

/**
 * Live Geo adapter for `TopicTemplate`.
 *
 * Hydrates the full Topic experience from live Geo services:
 * - Best-ranked Claims (via `/api/topics/feed` + `useTopicLinkedEntities` + direct `Claims`),
 *   batch-hydrated for `Is factual` (`Factual`/`Judgment`) and `userVotes` from every voter
 *   (`Disputed` / `Accepted` tabs and interactive inline voting).
 * - Live `Recent debates` horizontal gallery (via `/api/topics/feed` for `DEBATE_TYPE_ID`).
 * - Live `Timeline` of the newest `News events` by `Event date`.
 * - Rich 2-column format-aware `Evidence` media cards (`layout: 'cards'`).
 * - Header stats (`countsByTopicId`), compact clickable `Subtopics` chips, `Context` relation
 *   pills, `Flags` (`Community notes` / `Disclaimer`), and live `useMutate` actions.
 *
 * Every list holds only what the viewed space published: the feeds are scoped to the route space,
 * and the linked-entity, coverage and count reads take it as their only space. Vote counts still
 * include every voter, since votes live in each voter's personal space.
 */
export function useLiveTopicTemplate({
  entityId,
  spaceId,
  serverCoverUrl,
  isSpaceHome = false,
  awaitingSeed = false,
}: {
  entityId: string;
  spaceId: string;
  serverCoverUrl?: string | null;
  /** True when rendered on a Topic Space's own homepage (`/space/[id]`), so debates & news read from `/api/topics/space/feed`. */
  isSpaceHome?: boolean;
  /**
   * The page's server is still streaming this Topic's seed (see `StreamedLiveTopicTemplateView`).
   * The feed reads stay idle and the sections stay skeletons, so the view drawn while the seed is in
   * flight asks nothing that the seed is about to hand over.
   */
  awaitingSeed?: boolean;
}): TemplateDataSource<TopicTemplateModel> & { shadowInputs: TopicClaimsShadowInputs } {
  const { entity, isLoading: isEntityLoading } = useQueryEntity({ id: entityId, spaceId });
  const { personalSpaceId } = usePersonalSpaceId();
  const spaceIds = React.useMemo(() => [normId(spaceId)], [spaceId]);
  const ancestors = useTopicAncestors(entityId, spaceId);
  const topicIds = React.useMemo(() => [entityId], [entityId]);
  const { countsByTopicId } = useTopicConnectionCounts(topicIds, { spaceId });

  // 1. Top-voted AND Best-ranked Claims and Debates from Geo's topic/space ranking feed
  const topClaimsQuery = useQuery({
    queryKey: topicFeedSliceQueryKey('top-claims', entityId, spaceId),
    queryFn: ({ signal }) =>
      fetchTopicFeedSlice({ topicId: entityId, spaceId, typeId: CLAIM_TYPE_ID, sort: 'top', signal }),
    staleTime: TOPIC_FEED_STALE_MS,
    enabled: !awaitingSeed,
  });

  const bestClaimsQuery = useQuery({
    queryKey: topicFeedSliceQueryKey('best-claims', entityId, spaceId),
    queryFn: ({ signal }) =>
      fetchTopicFeedSlice({ topicId: entityId, spaceId, typeId: CLAIM_TYPE_ID, sort: 'best', signal }),
    staleTime: TOPIC_FEED_STALE_MS,
    enabled: !awaitingSeed,
  });

  const bestDebatesQuery = useQuery({
    queryKey: topicBestDebatesQueryKey(entityId, spaceId, isSpaceHome),
    queryFn: async ({ signal }): Promise<TopicBestDebates> => {
      if (isSpaceHome) {
        const spaceDebates = await fetchTopicFeedSlice({
          topicId: entityId,
          spaceId,
          typeId: DEBATE_TYPE_ID,
          endpoint: 'space',
          signal,
        });
        if (spaceDebates.length > 0) return { items: spaceDebates, fromSpaceFeed: true };
      }
      return {
        items: await fetchTopicFeedSlice({ topicId: entityId, spaceId, typeId: DEBATE_TYPE_ID, signal }),
        fromSpaceFeed: false,
      };
    },
    staleTime: TOPIC_FEED_STALE_MS,
    enabled: !awaitingSeed,
  });

  // The topic feed checks only that an entity lives in the space; keep what the space itself tagged.
  // The space feed lists the space's own items by space, not by tag, so its rows are not checked.
  const topicFeedDebates = topicFeedDebatesOf(bestDebatesQuery.data);
  const feedEntityIds = React.useMemo(
    () => topicFeedEntityIds([topClaimsQuery.data, bestClaimsQuery.data, topicFeedDebates]),
    [bestClaimsQuery.data, topClaimsQuery.data, topicFeedDebates]
  );
  const { tagged: taggedInSpace, isLoading: isTaggedLoading } = useTopicTaggedInSpace({
    topicId: entityId,
    spaceId,
    entityIds: feedEntityIds,
    // One check once every slice has landed, rather than one per slice.
    enabled: !awaitingSeed && !topClaimsQuery.isLoading && !bestClaimsQuery.isLoading && !bestDebatesQuery.isLoading,
  });
  const bestDebates = React.useMemo(
    () =>
      tagCheckedDebates({
        bestDebates: bestDebatesQuery.data?.items,
        debatesFromSpaceFeed: bestDebatesQuery.data?.fromSpaceFeed ?? false,
        taggedInSpace,
        isTaggedLoading,
      }),
    [bestDebatesQuery.data, isTaggedLoading, taggedInSpace]
  );

  const debateIdsForParticipants = React.useMemo(
    () => bestDebates.slice(0, 8).map(item => item.entityId),
    [bestDebates]
  );
  const debateParticipantsQuery = useDebateParticipantsBatch(debateIdsForParticipants);

  // Fallback / local-sync linked claims & events
  const { entities: linkedClaims } = useTopicLinkedEntities({
    topicId: entityId,
    typeIds: [CLAIM_TYPE_ID],
    first: LIVE_CLAIMS_LIMIT,
    rankInSpaceId: spaceId,
    spaceIds,
    scopeRelationToSpaces: true,
  });

  // Which topic in which spaces the Sources and Timeline paging state belongs to (GEO-3920).
  const sectionKey = topicSectionKey(entityId, spaceIds);
  const queryClient = useQueryClient();

  // Timeline "Show more" grows this one read (doubling, see `nextTimelineFirst`): the connection pages
  // by offset, so a bigger `first` is the only way to read further without a cursor that can skip or
  // repeat rows. `shown` is what was drawn when the reader pressed it, kept whole so a failed read
  // draws the rows the reader had, in their order.
  const [timelinePaging, setTimelinePaging] = React.useState<{
    key: string;
    first: number;
    shown: TimelineEntry<TopicTimelineHighlightModel>[];
  } | null>(null);
  const timelineActive = timelinePaging?.key === sectionKey ? timelinePaging : null;
  const eventsRead = useTopicLinkedEntities({
    topicId: entityId,
    typeIds: [TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID],
    first: timelineActive?.first ?? TIMELINE_FIRST_PAGE,
    sort: EVENTS_BY_DATE_SORT,
    spaceIds,
    scopeRelationToSpaces: true,
    // "Show more" never reads the next cursor page, so warming it was a wasted read on every load.
    prefetchNextPage: false,
  });
  const linkedEvents = eventsRead.entities;

  // Sources the viewed space both holds and tagged with this Topic itself, newest first.
  const coverageArgs = React.useMemo(
    () => ({ topicId: entityId, spaceIds, scopeRelationToSpaces: true, first: LIVE_COVERAGE_LIMIT }),
    [entityId, spaceIds]
  );
  const coverage = useTopicCoverage(coverageArgs);

  // Sources "Show more": the pages after the first, from the cursor the first page ended on. `held`
  // is the list above them as it stood at the first press (see `orderSourceEntries`).
  const [sourcesPaging, setSourcesPaging] = React.useState<{
    key: string;
    anchorCursor: string;
    held: SourceEntry[];
  } | null>(null);
  const sourcesActive = sourcesPaging?.key === sectionKey ? sourcesPaging : null;
  const coverageMore = useTopicCoverageMore({
    args: coverageArgs,
    anchorCursor: sourcesActive?.anchorCursor ?? null,
    enabled: sourcesActive !== null,
  });
  const {
    data: tailData,
    hasNextPage: tailHasNextPage,
    isFetching: tailIsFetching,
    isError: tailIsError,
    fetchNextPage: fetchNextTailPage,
    refetch: refetchTail,
  } = coverageMore;
  const coverageTailPages = React.useMemo(
    () => (sourcesActive ? (tailData?.pages ?? []) : []),
    [sourcesActive, tailData]
  );

  // The viewer's own personal-space sources tagged with this Topic, so a non-member who added one sees
  // it (GEO-3819): published ones by a second coverage read scoped to that space alone (skipped when
  // it is the page's space), staged ones from the local store. Only the viewer sees these.
  const viewerSpaceId = useViewerSpaceId(spaceId);
  const viewerCoverageEnabled = viewerSpaceId !== null && !ID.equals(viewerSpaceId, spaceId);
  const viewerCoverage = useTopicCoverage({
    topicId: entityId,
    spaceIds: viewerSpaceId ? [viewerSpaceId] : undefined,
    scopeRelationToSpaces: true,
    first: LIVE_COVERAGE_LIMIT,
    enabled: viewerCoverageEnabled,
  });
  // A disabled query still returns cached or placeholder data: with no viewer space its key is the
  // unscoped coverage key, so read its rows only while it is enabled.
  const viewerCoverageRows = viewerCoverageEnabled ? viewerCoverage.page.rows : NO_COVERAGE_ROWS;
  const viewerLocalSources = useViewerTopicSources(entityId, viewerSpaceId);
  // The viewer's own personal-space claims and events tagged with this Topic, so a non-editor who
  // added one sees it (GEO-3836). Only the viewer sees these.
  const viewerSpaceIds = React.useMemo(() => (viewerSpaceId ? [normId(viewerSpaceId)] : undefined), [viewerSpaceId]);
  const { entities: viewerClaimsRead } = useTopicLinkedEntities({
    topicId: entityId,
    typeIds: [CLAIM_TYPE_ID],
    first: VIEWER_ADDED_LIMIT,
    spaceIds: viewerSpaceIds,
    scopeRelationToSpaces: true,
    enabled: viewerCoverageEnabled,
  });
  const { entities: viewerEventsRead } = useTopicLinkedEntities({
    topicId: entityId,
    typeIds: [TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID],
    first: VIEWER_ADDED_LIMIT,
    sort: EVENTS_BY_DATE_SORT,
    spaceIds: viewerSpaceIds,
    scopeRelationToSpaces: true,
    enabled: viewerCoverageEnabled,
  });
  const viewerLinkedClaims = viewerCoverageEnabled ? viewerClaimsRead : NO_ENTITIES;
  const viewerLinkedEvents = viewerCoverageEnabled ? viewerEventsRead : NO_ENTITIES;
  const coverageRows = React.useMemo(
    () => (viewerCoverageRows.length > 0 ? [...coverage.page.rows, ...viewerCoverageRows] : coverage.page.rows),
    [coverage.page.rows, viewerCoverageRows]
  );

  // Batch-hydrate Tweet / Post author names, @handles, and avatars for Evidence cards
  const tweetCoverageIds = React.useMemo(() => tweetIdsOf(coverageRows), [coverageRows]);

  const tweetAuthorsQuery = useQuery({
    queryKey: tweetAuthorsQueryKey(tweetCoverageIds),
    enabled: tweetCoverageIds.length > 0,
    staleTime: 120_000,
    // A refetched first page keeps the authors already drawn while the new set loads.
    placeholderData: keepPreviousData,
    // The Post page's own lookup, so a card names the same author and handle as the post's page.
    queryFn: () => fetchPostAuthorMetadata(tweetCoverageIds),
  });
  // One more lookup per "Show more" page, keyed by that page's ids: a page never changes, so earlier
  // pages' lookups keep their answers and no card's author flashes back to the fallback on a click.
  const tailTweetIdLists = React.useMemo(
    () => coverageTailPages.map(page => tweetIdsOf(page.rows)).filter(ids => ids.length > 0),
    [coverageTailPages]
  );
  const tailTweetAuthorMaps = useQueries({
    queries: tailTweetIdLists.map(ids => ({
      queryKey: tweetAuthorsQueryKey(ids),
      staleTime: 120_000,
      queryFn: () => fetchPostAuthorMetadata(ids),
    })),
    combine: authorMapsOf,
  });
  const tweetAuthorsByHex = React.useMemo(() => {
    const maps = [tweetAuthorsQuery.data, ...tailTweetAuthorMaps].filter(
      (map): map is Map<string, TweetAuthorMetadata> => map !== undefined
    );
    if (maps.length <= 1) return maps[0];
    return new Map(maps.flatMap(map => [...map]));
  }, [tailTweetAuthorMaps, tweetAuthorsQuery.data]);

  // Sources in their order (`orderSourceEntries`): the viewer's own first, the space's newest first,
  // Stories, then the pages "Show more" loaded.
  const directStories = React.useMemo(
    () => readEntityRelations(entity, TEMPLATE_ONTOLOGY.STORIES_PROPERTY_ID),
    [entity]
  );
  const sourceEntries = React.useMemo(
    () =>
      orderSourceEntries<SourceEntry>({
        viewer: [
          ...viewerLocalSources.map((source): SourceEntry => ({ kind: 'local', id: source.id, source })),
          ...viewerCoverageRows.map(rowEntry),
        ],
        base: [
          ...coverage.page.rows.map(rowEntry),
          ...directStories.flatMap((rel): SourceEntry[] =>
            rel.toEntity.name
              ? [{ kind: 'story', id: rel.toEntity.id, name: rel.toEntity.name, spaceId: rel.toSpaceId ?? null }]
              : []
          ),
        ],
        tail: coverageTailPages.flatMap(page => page.rows.map(rowEntry)),
        held: sourcesActive?.held ?? null,
        idOf: sourceEntryId,
      }),
    [coverage.page.rows, coverageTailPages, directStories, sourcesActive, viewerCoverageRows, viewerLocalSources]
  );
  // Direct Stories and staged sources only carry names here. Hydrate them through the same
  // source-card adapter as other templates so their covers and publisher URLs are not discarded.
  const sourceSeeds = React.useMemo(
    () => sourceEntries.flatMap(entry => (entry.kind === 'row' ? [] : [entry.kind === 'story' ? entry : entry.source])),
    [sourceEntries]
  );
  const hydratedSources = useHydratedSourceCards({ sources: sourceSeeds, spaceId });
  const hydratedSourceById = React.useMemo(
    () => new Map(hydratedSources.items.map(item => [ID.uuidToHex(item.id), item])),
    [hydratedSources.items]
  );

  // Present for every Topic, even one with nothing more to load, so the rail pairs its cards the same
  // way before and after the last page lands.
  const sourcesMore = React.useMemo<SectionMoreModel>(() => {
    if (!sourcesActive) {
      return {
        hasMore: coverage.page.hasNextPage,
        // A first page still showing the previous topic's rows (the side panel keeps them while the next
        // topic loads) can't anchor the next page: its cursor belongs to that topic.
        isLoading: coverage.isPlaceholderData,
        isError: false,
        onShowMore: () => {
          const anchorCursor = coverage.page.endCursor;
          if (coverage.isPlaceholderData || !coverage.page.hasNextPage || !anchorCursor) return;
          // A tail cached from an earlier visit would draw every page it held at once.
          queryClient.removeQueries({ queryKey: topicCoverageMoreQueryKey(coverageArgs, anchorCursor), exact: true });
          setSourcesPaging({ key: sectionKey, anchorCursor, held: sourceEntries });
        },
        onRetry: () => {},
      };
    }
    const hasData = tailData !== undefined;
    return {
      hasMore: !hasData || tailHasNextPage,
      isLoading: tailIsFetching,
      isError: tailIsError && !tailIsFetching,
      onShowMore: () => {
        if (tailIsFetching || !tailHasNextPage) return;
        void fetchNextTailPage();
      },
      onRetry: () => {
        if (tailIsFetching) return;
        if (!hasData) void refetchTail();
        else void fetchNextTailPage();
      },
    };
  }, [
    coverage.isPlaceholderData,
    coverage.page.endCursor,
    coverage.page.hasNextPage,
    coverageArgs,
    fetchNextTailPage,
    queryClient,
    refetchTail,
    sectionKey,
    sourceEntries,
    sourcesActive,
    tailData,
    tailHasNextPage,
    tailIsError,
    tailIsFetching,
  ]);

  // Timeline rows: the space's newest Event date first, the viewer's own sorted in (see
  // `mergeViewerTimeline`). After "Show more", the rows drawn at the press hold their place.
  const viewerTimelineEntries = React.useMemo(
    () => timelineEntriesOf(viewerLinkedEvents, spaceId),
    [spaceId, viewerLinkedEvents]
  );
  const timelineLanded = eventsRead.hasData && !eventsRead.isPlaceholderData;
  // Until the first page answers, nothing says whether more is left: hold viewer events back rather
  // than show one that the first page then pushes out of range.
  const timelineHasMore = timelineLanded ? eventsRead.hasNextPage : true;
  const timelineEntries = React.useMemo(() => {
    if (!timelineActive) {
      return mergeViewerTimeline(timelineEntriesOf(linkedEvents, spaceId), viewerTimelineEntries, timelineHasMore);
    }
    // Still loading, or the bigger read failed (the store's fallback rows aren't the server's order):
    // the rows the reader had.
    if (!timelineLanded) return timelineActive.shown;
    const fresh = mergeViewerTimeline(
      timelineEntriesOf(eventsRead.rawEntities, spaceId),
      viewerTimelineEntries,
      eventsRead.hasNextPage
    );
    return holdShownTimeline(timelineActive.shown, fresh);
  }, [
    eventsRead.hasNextPage,
    eventsRead.rawEntities,
    linkedEvents,
    spaceId,
    timelineActive,
    timelineHasMore,
    timelineLanded,
    viewerTimelineEntries,
  ]);

  const {
    isFetching: eventsFetching,
    isPlaceholderData: eventsPlaceholder,
    hasNextPage: eventsHasNextPage,
    error: eventsError,
    refetch: refetchEvents,
  } = eventsRead;
  const timelineMore = React.useMemo<SectionMoreModel>(() => {
    const isLoading = timelineActive ? !timelineLanded && (eventsFetching || eventsPlaceholder) : eventsPlaceholder;
    return {
      hasMore: timelineActive ? !timelineLanded || eventsHasNextPage : eventsHasNextPage,
      isLoading,
      isError: timelineActive !== null && !timelineLanded && Boolean(eventsError) && !eventsFetching,
      onShowMore: () => {
        if (isLoading) return;
        setTimelinePaging({
          key: sectionKey,
          first: nextTimelineFirst(timelineActive?.first ?? TIMELINE_FIRST_PAGE),
          shown: timelineEntries,
        });
      },
      onRetry: () => {
        if (!eventsFetching) void refetchEvents();
      },
    };
  }, [
    eventsError,
    eventsFetching,
    eventsHasNextPage,
    eventsPlaceholder,
    refetchEvents,
    sectionKey,
    timelineActive,
    timelineEntries,
    timelineLanded,
  ]);

  // Claims from any Debate agenda in the last 21 days lead the list (GEO-3873), read once for every Topic.
  const recentAgendaClaimsQuery = useRecentAgendaClaims();

  const directClaimRels = React.useMemo(
    () => readEntityRelations(entity, TEMPLATE_ONTOLOGY.TOPIC_CLAIMS_PROPERTY_ID),
    [entity]
  );

  // Best order, agenda claims first (GEO-3868, GEO-3873): see `buildTopicClaimSeeds`. The vote order
  // is the second step, below, once the counts for these seeds are in.
  const {
    seeds: orderedClaimSeeds,
    agendaLeadCount,
    sourceByHex,
  } = React.useMemo(
    () =>
      buildTopicClaimSeeds({
        spaceId,
        topicId: entityId,
        bestClaims: bestClaimsQuery.data,
        topClaims: topClaimsQuery.data,
        bestDebates: bestDebatesQuery.data?.items,
        debatesFromSpaceFeed: bestDebatesQuery.data?.fromSpaceFeed ?? false,
        taggedInSpace,
        isTaggedLoading,
        linkedClaims,
        directClaimRels,
        recentAgendaClaims: recentAgendaClaimsQuery.data ?? NO_AGENDA_CLAIMS,
        viewerLinkedClaims,
      }),
    [
      bestClaimsQuery.data,
      bestDebatesQuery.data,
      directClaimRels,
      entityId,
      isTaggedLoading,
      linkedClaims,
      recentAgendaClaimsQuery.data,
      spaceId,
      taggedInSpace,
      topClaimsQuery.data,
      viewerLinkedClaims,
    ]
  );

  // Batch-hydrate claim entities that came from `/api/topics/feed` so we read their real `Is factual` value
  const claimIdsToHydrate = React.useMemo(
    () => orderedClaimSeeds.filter(c => c.kind === undefined).map(c => c.id),
    [orderedClaimSeeds]
  );
  const hydrateClaimsWhere = React.useMemo(() => ({ id: { in: claimIdsToHydrate } }), [claimIdsToHydrate]);
  const { entities: hydratedClaimEntities } = useQueryEntities({
    where: hydrateClaimsWhere,
    first: Math.max(claimIdsToHydrate.length, 1),
    enabled: claimIdsToHydrate.length > 0,
  });

  const hydratedClaimKindByHex = React.useMemo(() => {
    const map = new Map<string, ClaimKind>();
    for (const c of hydratedClaimEntities) {
      map.set(ID.uuidToHex(c.id), readClaimKind(c.values));
    }
    return map;
  }, [hydratedClaimEntities]);

  // Collect all claim IDs (topic claims + debated claims) for ONE cross-space vote summary query
  const allVoteClaimIds = React.useMemo(
    () => topicVoteClaimIds(orderedClaimSeeds, bestDebates),
    [bestDebates, orderedClaimSeeds]
  );

  const votesQuery = useQuery({
    queryKey: topicClaimVotesQueryKey(allVoteClaimIds),
    enabled: allVoteClaimIds.length > 0,
    staleTime: 30_000,
    // A new claim set keeps the counts already drawn while its own counts load.
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => fetchTopicClaimVotes(allVoteClaimIds, signal),
  });
  // The viewer's own vote is picked out here rather than in the query, so the key does not depend on
  // who is reading and the server can hand the counts over (it does not know the personal space).
  const votesByClaim = React.useMemo(
    () => (votesQuery.data ? aggregateClaimVotes(votesQuery.data, personalSpaceId) : undefined),
    [personalSpaceId, votesQuery.data]
  );

  // Rows go most votes first (GEO-3876), agenda claims among themselves and then the rest; ties and
  // claims with no votes keep Best order. The order is made once the reads that pick the claims have
  // settled and the counts for those claims are in, and then held, so a refetch (say after the viewer
  // votes) never moves a row. Once the rows are drawn they hold even when the claim set changes: see
  // the freeze after the sections gate below.
  const currentClaimOrderKey = React.useMemo(
    () => claimOrderKey(orderedClaimSeeds, agendaLeadCount),
    [agendaLeadCount, orderedClaimSeeds]
  );
  const votesForOrder = votesQuery.isPlaceholderData ? undefined : votesByClaim;
  const [frozenClaimOrder, setFrozenClaimOrder] = React.useState<FrozenClaimOrder | null>(null);
  // Every read that adds claims or moves them into the agenda group. Frozen before these settle, the
  // order would be made again, and the rows reshuffled, when the agenda claims land on top.
  const claimSetSettled =
    !topClaimsQuery.isLoading &&
    !bestClaimsQuery.isLoading &&
    !bestDebatesQuery.isLoading &&
    !recentAgendaClaimsQuery.isLoading &&
    !isTaggedLoading;
  const byVotesNow = React.useMemo(
    () =>
      votesForOrder
        ? orderTopicClaims({
            seeds: orderedClaimSeeds,
            agendaLeadCount,
            voteTotalFor: claimVoteTotalFor(votesForOrder),
          })
        : null,
    [agendaLeadCount, orderedClaimSeeds, votesForOrder]
  );
  const displayedClaimSeeds = React.useMemo(() => {
    if (frozenClaimOrder) {
      return applyFrozenClaimOrder({
        seeds: orderedClaimSeeds,
        leadingCount: agendaLeadCount,
        frozen: frozenClaimOrder,
      });
    }
    return byVotesNow ?? orderedClaimSeeds;
  }, [agendaLeadCount, byVotesNow, frozenClaimOrder, orderedClaimSeeds]);
  const claimOrderPending =
    !claimSetSettled ||
    (orderedClaimSeeds.length > 0 && frozenClaimOrder?.key !== currentClaimOrderKey && !votesQuery.isError);

  const actionCallbacks = useLiveEntityActions({
    entityId,
    entityName: entity?.name ?? entityId,
    spaceId,
    entity,
    ownerKind: 'topic',
  });

  const model = React.useMemo<TopicTemplateModel | null>(() => {
    if (!entity) return null;

    const isCurated = entity.relations.some(
      relation =>
        relation.isDeleted !== true &&
        ID.equals(relation.type.id, TAG_PROPERTY_ID) &&
        ID.equals(relation.toEntity.id, CURATED_TOPIC_TAG_ID)
    );

    const breadcrumbs: BreadcrumbItem[] = [
      ...ancestors.map(ancestor => ({
        id: ancestor.id,
        label: ancestor.name ?? ancestor.id,
        href: NavUtils.toEntity(resolveEntitySpaceId(ancestor, spaceId), ancestor.id),
      })),
      ...(ancestors.length > 0 ? [{ id: entity.id, label: entity.name ?? entity.id }] : []),
    ];

    const counts = countsByTopicId?.[entityId];
    const stats: TopicStatModel[] = counts
      ? [
          ...(counts.claims > 0 ? [{ label: 'Claims', value: counts.claims.toLocaleString('en-US') }] : []),
          ...(counts.debates > 0 ? [{ label: 'Debates', value: counts.debates.toLocaleString('en-US') }] : []),
          ...(counts.news > 0 ? [{ label: 'News stories', value: counts.news.toLocaleString('en-US') }] : []),
        ]
      : [];

    // One "Everyone" split row per claim: the counts include every voter, so the row names no space.
    // A row's own vote is drawn by its pills (`TemplateClaimVote`), which swap the viewer's vote in
    // the row's space for the live one.
    const buildSplitForClaim = (
      claimId: string
    ): {
      rows: SplitRow[];
      total: number;
      agreeCount: number;
      disagreeCount: number;
      percent: number | undefined;
      userVote: VoteChoice;
      isAccepted: boolean;
    } => {
      const hex = ID.uuidToHex(claimId);
      const raw = votesByClaim?.get(hex);
      const userVote: VoteChoice = raw?.viewerVote ?? null;

      const pos = raw?.totalPositive ?? 0;
      const neg = raw?.totalNegative ?? 0;

      const total = pos + neg;
      const percent = total > 0 ? Math.round((pos / total) * 100) : undefined;
      const isAccepted = total >= 2 && percent !== undefined && (percent >= 75 || percent <= 25);

      const rows: SplitRow[] =
        total > 0 && percent !== undefined
          ? [{ id: 'all', label: 'Everyone', color: '#202020', percent, voterCount: total, isEveryone: true }]
          : [];

      return { rows, total, agreeCount: pos, disagreeCount: neg, percent, userVote, isAccepted };
    };

    // The row votes in `voteSpaceId` — the space its link opens, so the vote also shows on that
    // claim's own page. Counts here are totals across spaces, so the row is told the viewer's vote
    // in that space from the same query, and swaps only that one (GEO-3819).
    const refreshVotes = () => void queryClient.invalidateQueries({ queryKey: TOPIC_CLAIM_VOTES_QUERY_PREFIX });
    const voteTargetFor = (claimId: string, voteSpaceId: string, title: string): ClaimVoteTarget => ({
      claimId,
      spaceId: voteSpaceId,
      title,
      baselineVote: baselineVoteFor(votesByClaim, claimId, voteSpaceId),
      onSettled: refreshVotes,
    });

    // Count debates per claim ID from the topic's debates so Claim rows show debate counts
    const debateCountByClaimHex = new Map<string, number>();
    for (const d of bestDebates) {
      const claimId = d.debateClaim?.entityId;
      if (!claimId) continue;
      const hex = ID.uuidToHex(claimId);
      debateCountByClaimHex.set(hex, (debateCountByClaimHex.get(hex) ?? 0) + 1);
    }

    // One list (GEO-3868), no disputed / accepted split: in vote order (GEO-3876), Best for ties.
    const claims: ClaimSummaryModel[] = [];

    for (const seed of displayedClaimSeeds) {
      const hex = ID.uuidToHex(seed.id);
      const kind = seed.kind ?? hydratedClaimKindByHex.get(hex);
      const { rows, total, agreeCount, disagreeCount, percent, userVote, isAccepted } = buildSplitForClaim(seed.id);
      const debateCount = debateCountByClaimHex.get(hex);
      const claimHref = NavUtils.toEntity(seed.spaceId, seed.id);

      const summary: ClaimSummaryModel = {
        id: seed.id,
        title: seed.title,
        kind,
        overallPercent: percent,
        agreeCount,
        disagreeCount,
        userVote,
        debateCount: debateCount && debateCount > 0 ? debateCount : undefined,
        debatesHref: debateCount && debateCount > 0 ? `${claimHref}/debates` : undefined,
        voteTarget: voteTargetFor(seed.id, seed.spaceId, seed.title),
        split: {
          rows,
          isSplit: !isAccepted,
          totalVotes: total > 0 ? total : undefined,
        },
        href: claimHref,
      };

      claims.push(summary);
    }

    // 2. Live Recent Debates gallery
    const debateParticipantsByHex = debateParticipantsQuery.data;
    const recentDebates: TopicRecentDebateModel[] = bestDebates.slice(0, 8).map(item => {
      const claimSplit = buildSplitForClaim(item.debateClaim?.entityId ?? item.entityId);
      const votesLabel =
        claimSplit.total > 0
          ? `${formatCompactCount(claimSplit.total)} ${claimSplit.total === 1 ? 'vote' : 'votes'}`
          : item.spaceName || 'Geo';

      return toDebateGalleryModel(item, debateParticipantsByHex?.[debateParticipantsKey(item.entityId)], {
        fallbackSpaceId: spaceId,
        votesLabel,
      });
    });

    // 3. Timeline: News events only, newest Event date first (see `timelineEntries`).
    const timelineHighlights = timelineEntries.map(entry => entry.item);

    // 4. Evidence: rich format-aware 2-column media cards, in `sourceEntries` order.
    const coverageItems: EntityLinkRowModel[] = sourceEntries.map(entry => {
      if (entry.kind === 'story') {
        return {
          id: entry.id,
          kind: 'news-story',
          kindLabel: 'News story',
          mediaType: 'article',
          publisher: 'News story',
          title: entry.name,
          thumbnailUrl: hydratedSourceById.get(ID.uuidToHex(entry.id))?.thumbnailUrl,
          externalUrl: hydratedSourceById.get(ID.uuidToHex(entry.id))?.externalUrl,
          href: NavUtils.toEntity(entry.spaceId ?? spaceId, entry.id),
        };
      }
      if (entry.kind === 'local') {
        const { source } = entry;
        const { kind, label, mediaType } = classifyCoverage(source.typeIds, source.typeName);
        return {
          id: source.id,
          kind,
          kindLabel: label,
          mediaType,
          publisher: label,
          title: source.name || source.id,
          thumbnailUrl: hydratedSourceById.get(ID.uuidToHex(source.id))?.thumbnailUrl,
          externalUrl: hydratedSourceById.get(ID.uuidToHex(source.id))?.externalUrl,
          href: NavUtils.toEntity(source.spaceId, source.id),
        };
      }
      const { row } = entry;
      const hex = ID.uuidToHex(row.entityId);
      const typeIds = row.types.map(type => type.id);
      const firstTypeName = row.types.find(type => type.name)?.name ?? null;
      const { kind, label, mediaType } = classifyCoverage(typeIds, firstTypeName);
      const tweetMeta = mediaType === 'tweet' ? tweetAuthorsByHex?.get(hex) : undefined;
      // The same order as the Post page (see resolvePostAuthor).
      const tweetAuthor = tweetMeta ? resolvePostAuthor({ lookup: tweetMeta }) : undefined;
      return {
        id: row.entityId,
        kind,
        kindLabel: label,
        mediaType,
        publisher: tweetAuthor?.name ?? label,
        authorHandle: tweetAuthor?.handle,
        authorAvatarUrl:
          tweetMeta?.avatarUrl ?? (mediaType === 'tweet' ? resolveTemplateImageUrl(row.imageUrl) : undefined),
        date: formatOntologyDate(row.publishedAt),
        title: row.title || row.entityId,
        excerpt: row.description ?? undefined,
        thumbnailUrl: row.imageUrl ?? undefined,
        externalUrl: row.sourceUrl ?? undefined,
        href: NavUtils.toEntity(row.spaceId || spaceId, row.entityId),
      };
    });

    const sections: EntityListSectionModel[] = [
      {
        id: 'coverage',
        title: 'Sources',
        layout: 'cards',
        items: coverageItems,
        emptyText: 'No sources',
        ingestionLink: topicCoverageIngestionLink(entity.id, entity.name, spaceId),
        // Newest first changes the first rows whenever a source is tagged, so a saved ranking is filed
        // under the topic instead.
        rankingKey: `topic:${ID.uuidToHex(entity.id)}`,
        more: sourcesMore,
      },
    ];

    // 5. Compact Subtopics chips in header (deduplicated by ID & normalized name)
    const subtopicRels = readEntityRelations(entity, [
      TEMPLATE_ONTOLOGY.SUBTOPICS_PROPERTY_ID,
      TEMPLATE_ONTOLOGY.UNNAMED_SUBTOPIC_PROPERTY_ID,
    ]);
    const seenSubtopicNames = new Set<string>();
    const subtopics = subtopicRels.flatMap(rel => {
      const targetSpaceId = rel.toSpaceId ?? spaceId;
      const label = Entities.nameInSpaceOr(
        (rel.toEntity.names ?? []).filter(n => ID.equals(n.spaceId, targetSpaceId)).map(n => n.text),
        rel.toEntity.name
      );
      if (!label) return [];
      const key = label.toLowerCase();
      if (seenSubtopicNames.has(key)) return [];
      seenSubtopicNames.add(key);
      return [{ id: rel.toEntity.id, label, href: NavUtils.toEntity(targetSpaceId, rel.toEntity.id) }];
    });

    const extraTypeLabels = entity.types
      .filter(type => !ID.equals(type.id, TOPIC_TYPE_ID) && Boolean(type.name))
      .map(type => type.name as string);

    const graphConnections = extractGraphConnections(entity, spaceId, [
      TEMPLATE_ONTOLOGY.SUBTOPICS_PROPERTY_ID,
      TEMPLATE_ONTOLOGY.UNNAMED_SUBTOPIC_PROPERTY_ID,
      TEMPLATE_ONTOLOGY.TOPIC_CLAIMS_PROPERTY_ID,
      TEMPLATE_ONTOLOGY.STORIES_PROPERTY_ID,
      TAG_PROPERTY_ID,
    ]);
    const flags = extractEntityFlags(entity, spaceId);

    return {
      id: entity.id,
      title: entity.name ?? entity.id,
      coverUrl: Entities.cover(entity.relations) ?? serverCoverUrl ?? null,
      lede: entity.description ?? undefined,
      breadcrumbs: breadcrumbs.length > 0 ? breadcrumbs : undefined,
      tags: [...extraTypeLabels, ...(isCurated ? ['Curated'] : [])],
      stats: stats.length > 0 ? stats : undefined,
      subtopics: subtopics.length > 0 ? subtopics : undefined,
      claims: claims.length > 0 ? claims : undefined,
      recentDebates: recentDebates.length > 0 ? recentDebates : undefined,
      timelineHighlights: timelineHighlights.length > 0 ? timelineHighlights : undefined,
      timelineMore,
      graphConnections: graphConnections.length > 0 ? graphConnections : undefined,
      contextByEntityId: buildEntityContextMap(entity.id, flags),
      sections: sections.length > 0 ? sections : undefined,
    };
  }, [
    ancestors,
    bestDebates,
    countsByTopicId,
    debateParticipantsQuery.data,
    hydratedSourceById,
    entity,
    entityId,
    hydratedClaimKindByHex,
    displayedClaimSeeds,
    queryClient,
    serverCoverUrl,
    sourceEntries,
    sourcesMore,
    spaceId,
    timelineEntries,
    timelineMore,
    tweetAuthorsByHex,
    votesByClaim,
  ]);

  const sectionsGateKey = `${ID.uuidToHex(entityId)}:${ID.uuidToHex(spaceId)}:${isSpaceHome ? 'home' : 'entity'}`;
  const isBaseSectionsLoading = useInitialHydrationGate(
    topClaimsQuery.isLoading ||
      bestClaimsQuery.isLoading ||
      bestDebatesQuery.isLoading ||
      recentAgendaClaimsQuery.isLoading ||
      isTaggedLoading ||
      coverage.isLoading ||
      (orderedClaimSeeds.length > 0 && votesQuery.isLoading),
    sectionsGateKey,
    1100,
    // Everything above reads the queries the Topic page's server prefetch hands over, or the entity
    // the server seeds the store with, so the server and the first client render agree on it.
    { revealSettledBeforeMount: true }
  );
  // The Claims list is ordered by its vote counts, so it waits a little longer than the other
  // sections, for its claims and their counts: drawn before, it would reshuffle when they land (GEO-3876).
  const isWaitingForClaimVotes = useInitialHydrationGate(
    isBaseSectionsLoading || claimOrderPending,
    sectionsGateKey,
    CLAIM_VOTES_MAX_WAIT_MS,
    { revealSettledBeforeMount: true }
  );
  const isSectionsLoading = awaitingSeed || isBaseSectionsLoading || isWaitingForClaimVotes;
  if (orderedClaimSeeds.length > 0 && frozenClaimOrder?.key !== currentClaimOrderKey) {
    if (isSectionsLoading) {
      // Not drawn yet: order the claims by their counts once the set has settled and the counts are in.
      if (claimSetSettled && byVotesNow) setFrozenClaimOrder(freezeClaimOrder(currentClaimOrderKey, byVotesNow));
    } else {
      // Drawn: hold what this render shows, so no row on screen moves. A claim that joins the list (one
      // the viewer adds, or a refetch brings in) goes after the rows of its group, and past the wait
      // with no counts the rows keep Best order.
      setFrozenClaimOrder(freezeClaimOrder(currentClaimOrderKey, displayedClaimSeeds));
    }
  }

  // What the shadow compare against gaia reads (GEO-3940): values this hook already has, in a plain
  // object, so the hook gains no state, memo or effect for it. Only a browser with the flag on reads it.
  const shadowInputs: TopicClaimsShadowInputs = {
    displayedClaimSeeds,
    orderedClaimSeeds,
    agendaLeadCount,
    sourceByHex,
    frozenClaimOrder,
    currentClaimOrderKey,
    votesByClaim,
    // Read through the client, not `votesQuery.dataUpdatedAt`: React Query re-renders a component on
    // a change to any result field it has read, so reading it here would re-render the whole page on
    // every vote refetch, even one that brings back the same counts, with the flag off.
    votesUpdatedAt: () => queryClient.getQueryState(topicClaimVotesQueryKey(allVoteClaimIds))?.dataUpdatedAt ?? 0,
    signedIn: Boolean(personalSpaceId),
    entity,
  };

  return {
    data: model,
    isLoading: isEntityLoading && !entity,
    isSectionsLoading,
    source: 'live',
    actionCallbacks,
    shadowInputs,
  };
}
