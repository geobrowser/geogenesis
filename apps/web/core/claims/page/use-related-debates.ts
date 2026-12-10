'use client';

import { useQuery } from '@tanstack/react-query';

import * as React from 'react';

import { fetchClaimRecordDebatesPage } from '~/core/claims/browse/claim-record-query';
import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import { featuresUnfeaturedDebater } from '~/core/debates/unfeatured-debaters';
import { type ExploreFeedRow, buildExploreFeedRows } from '~/core/explore/explore-card-item';
import type { EntityFilter, RelationFilter } from '~/core/gql/graphql';
import { debateParticipantsKey, toDebateGalleryModel } from '~/core/templates/adapters/debate-gallery-model';
import { useDebateParticipantsBatch } from '~/core/templates/adapters/use-debate-participants-batch';
import type { TopicRecentDebateModel } from '~/core/templates/models';
import { normId } from '~/core/utils/norm-id';

import { claimPageHref } from './claim-page-href';

/** As many as the Topic page's Recent debates carousel is built to scroll through. */
export const RELATED_DEBATES_LIMIT = 12;

const NO_ROWS: ExploreFeedRow[] = [];

/**
 * "Related debates" under the claim page's lead debate (GEO-3974): the claim's other debates first,
 * in the order the page lists them (Best), then the newest debates sharing any of its topics. Never
 * the lead debate, never one featuring a debater Geo does not feature (`featuresUnfeaturedDebater`),
 * each debate once, at most `limit`.
 */
export function relatedDebateRows({
  sameClaimRows,
  topicRows,
  leadDebateId,
  limit = RELATED_DEBATES_LIMIT,
}: {
  sameClaimRows: readonly ExploreFeedRow[];
  topicRows: readonly ExploreFeedRow[];
  leadDebateId: string | null;
  limit?: number;
}): ExploreFeedRow[] {
  const seen = new Set<string>(leadDebateId ? [normId(leadDebateId)] : []);
  const rows: ExploreFeedRow[] = [];
  for (const row of [...sameClaimRows, ...topicRows]) {
    if (rows.length >= limit) break;
    const id = normId(row.entityId);
    if (seen.has(id) || featuresUnfeaturedDebater(row.title)) continue;
    seen.add(id);
    rows.push(row);
  }
  return rows;
}

/**
 * The debates in `spaceId` carrying a Topics relation to any of `topicIds`, for the claim record's
 * debates query. A debate carries its claim's topics, so this is "debates on claims that share a
 * topic" in one indexed relation test (`to_entity_id in`), not a hop through each debate's claim.
 * `debateRelations` is the same relation, which names the space each row is read in.
 */
export function topicDebatesFilters(
  spaceId: string,
  topicIds: readonly string[]
): { debates: EntityFilter; debateRelations: RelationFilter } {
  const topicRelation: RelationFilter = {
    typeId: { is: TOPICS_PROPERTY_ID },
    spaceId: { is: spaceId },
    toEntityId: { in: [...topicIds] },
  };
  return {
    debates: {
      typeIds: { overlaps: [DEBATE_TYPE_ID] },
      spaceIds: { overlaps: [spaceId] },
      relations: { some: topicRelation },
    },
    debateRelations: topicRelation,
  };
}

/**
 * A Related debates card, with the space its debate lives in: the claim page's full screen steps on
 * through these debates, and plays each in its own space.
 */
export type RelatedDebateModel = TopicRecentDebateModel & { spaceId: string };

/**
 * A related debate as the Topic page's Recent debates card draws it. The card opens the debate on
 * its claim's page, as the redesigned Explore opens a debate: on this claim that swaps the debate the
 * page leads with. A debate with no claim opens its own page, as the Topic card does.
 */
export function toRelatedDebateModel(
  row: ExploreFeedRow,
  participants: Parameters<typeof toDebateGalleryModel>[1]
): RelatedDebateModel {
  const model = { ...toDebateGalleryModel(row, participants), spaceId: row.spaceId };
  if (!row.debateClaim) return model;
  return {
    ...model,
    href: claimPageHref({ spaceId: row.spaceId, claimId: row.debateClaim.entityId, debateId: row.entityId }),
  };
}

/**
 * The claim page's Related debates. Two requests at most beyond what the page already reads: one
 * page of the topics' newest debates (all topics in one query), and one batch of the chosen cards'
 * speakers. Nothing is returned until both lists have answered, so the cards never reorder under the
 * reader and the speakers are asked for once. `settled` says they have: the debates are final, and
 * none means the section is left out for good (what is drawn below it waits for that).
 */
export function useRelatedDebates({
  spaceId,
  topicIds,
  topicsReady,
  sameClaimRows,
  sameClaimSettled,
  leadDebateId,
}: {
  spaceId: string;
  /** The claim's Topics. */
  topicIds: readonly string[];
  /** False while the claim entity, which carries its topics, is still loading. */
  topicsReady: boolean;
  /** The claim's debates the page has (its first page, Best order). */
  sameClaimRows: readonly ExploreFeedRow[];
  sameClaimSettled: boolean;
  leadDebateId: string | null;
}): { debates: RelatedDebateModel[]; settled: boolean } {
  const topicKey = React.useMemo(() => [...new Set(topicIds.map(normId))].sort(), [topicIds]);

  const topicDebates = useQuery({
    queryKey: ['claim-page', 'related-topic-debates', normId(spaceId), topicKey.join(',')],
    enabled: topicsReady && topicKey.length > 0,
    queryFn: async ({ signal }) => {
      const page = await fetchClaimRecordDebatesPage({
        filters: topicDebatesFilters(spaceId, topicKey),
        spaceIds: [spaceId],
        sort: 'new',
        after: null,
        signal,
      });
      return page.entities.flatMap(entity =>
        buildExploreFeedRows(
          [entity],
          new Set((entity.matchingSpaceIds.length ? entity.matchingSpaceIds : [spaceId]).map(normId)),
          new Set()
        )
      );
    },
    staleTime: 60_000,
  });

  // A failed topic read still shows the claim's own debates.
  const topicsSettled = topicsReady && (topicKey.length === 0 || topicDebates.isSuccess || topicDebates.isError);
  const settled = sameClaimSettled && topicsSettled;

  const rows = React.useMemo(
    () =>
      settled ? relatedDebateRows({ sameClaimRows, topicRows: topicDebates.data ?? NO_ROWS, leadDebateId }) : NO_ROWS,
    [leadDebateId, sameClaimRows, settled, topicDebates.data]
  );

  const debateIds = React.useMemo(() => rows.map(row => row.entityId), [rows]);
  const participants = useDebateParticipantsBatch(debateIds).data;

  const debates = React.useMemo(
    () => rows.map(row => toRelatedDebateModel(row, participants?.[debateParticipantsKey(row.entityId)])),
    [participants, rows]
  );
  return { debates, settled };
}
