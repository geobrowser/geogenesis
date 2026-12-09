'use client';

import * as React from 'react';

import { getClaimSources } from '~/core/claims/browse/claim-sources';
import { useClaimRecord } from '~/core/claims/browse/use-claim-record';
import { curatedStanceRows } from '~/core/claims/stance/claim-stance-query';
import { useClaimStanceClaims } from '~/core/claims/stance/use-claim-stance-claims';
import { useQueryEntity } from '~/core/sync/use-store';
import {
  claimTopicPill,
  claimTopicRelations,
  moreClaimsInTopic,
} from '~/core/templates/adapters/claim-related-sections';
import { useHydratedSourceCards } from '~/core/templates/adapters/use-hydrated-source-cards';
import { useTopicMediaBatch } from '~/core/templates/adapters/use-topic-media-batch';
import { useViewerSpaceId, withViewerSources } from '~/core/templates/adapters/use-viewer-sources';
import type { ClaimTopicPillModel, EntityLinkRowModel } from '~/core/templates/models';
import type { Entity } from '~/core/types';

export type ClaimPageSectionsData = {
  /** The claim, for the Sources "+" (it publishes a Sources relation from it). */
  entity: Entity | null;
  topics: ClaimTopicPillModel[];
  sources: EntityLinkRowModel[];
  moreClaims: EntityLinkRowModel[];
  /** Each section's data has settled (loaded, empty, or failed): it can be drawn, or left out, for good. */
  topicsSettled: boolean;
  sourcesSettled: boolean;
  moreClaimsSettled: boolean;
};

/**
 * Topics, Sources and More claims in this topic for the redesigned claim page (GEO-3993): the claim
 * template's own reads (`useLiveClaimTemplate`), so their query keys and rules match current Geo.
 * Nothing is fetched until `enabled`, which the page turns on as the reader scrolls near.
 *
 * - Topics: the claim's Topics relations, deduped, with images from one summary batch.
 * - Sources: the claim's Sources, plus the signed-in viewer's personal-space ones (GEO-3819).
 * - More claims: the claim record's claims (debates and counts off, so the Related debates read is
 *   not repeated), minus the claim itself and every claim the Supporting / Opposing panel holds.
 *   The panel's lists are read from the cache only: no request for a tab the reader hasn't opened.
 */
export function useClaimPageSections({
  claimId,
  spaceId,
  enabled,
}: {
  claimId: string;
  spaceId: string;
  enabled: boolean;
}): ClaimPageSectionsData {
  // The page already holds the claim, so this is a store read.
  const { entity, isLoading: isEntityLoading } = useQueryEntity({ id: claimId, spaceId, enabled });
  const entityReady = enabled && !isEntityLoading;

  const topicRelations = React.useMemo(() => claimTopicRelations(entity?.relations), [entity?.relations]);
  const topicIds = React.useMemo(() => topicRelations.map(relation => relation.toEntity.id), [topicRelations]);
  // No topics until enabled (the claim isn't read before), so no image batch either.
  const topicMedia = useTopicMediaBatch(topicIds);
  const topics = React.useMemo(
    () => topicRelations.map(relation => claimTopicPill(relation, spaceId, topicMedia.data)),
    [spaceId, topicMedia.data, topicRelations]
  );

  const viewerSpaceId = useViewerSpaceId(spaceId);
  const { entity: viewerEntity } = useQueryEntity({
    id: claimId,
    spaceId: viewerSpaceId ?? undefined,
    enabled: enabled && viewerSpaceId !== null,
  });
  const sourceSeeds = React.useMemo(
    () => getClaimSources(withViewerSources(entity, viewerSpaceId ? viewerEntity : null)?.relations ?? []),
    [entity, viewerEntity, viewerSpaceId]
  );
  const { items: sources, isLoading: isSourcesLoading } = useHydratedSourceCards({
    sources: sourceSeeds,
    spaceId,
    enabled,
  });

  // Waits for the claim, so the record is asked once, with its topics.
  const record = useClaimRecord({
    claimId,
    spaceId,
    topicIds,
    claimsEnabled: entityReady,
    debatesEnabled: false,
    countsEnabled: false,
  });

  const supporting = useClaimStanceClaims({ claimId, spaceId, side: 'supporting', enabled: false });
  const opposing = useClaimStanceClaims({ claimId, spaceId, side: 'opposing', enabled: false });
  const moreClaims = React.useMemo(() => {
    const shown = [
      claimId,
      ...curatedStanceRows(entity, 'supporting', spaceId).map(row => row.entityId),
      ...curatedStanceRows(entity, 'opposing', spaceId).map(row => row.entityId),
      ...supporting.rows.map(row => row.entityId),
      ...opposing.rows.map(row => row.entityId),
    ];
    return moreClaimsInTopic(record.claimRows, shown, spaceId);
  }, [claimId, entity, opposing.rows, record.claimRows, spaceId, supporting.rows]);

  return {
    entity,
    topics,
    sources,
    moreClaims,
    topicsSettled: entityReady,
    sourcesSettled: entityReady && !isSourcesLoading,
    moreClaimsSettled: entityReady && (!record.claimsLoading || record.claimsError),
  };
}
