import { IdUtils } from '@geoprotocol/geo-sdk/lite';

import { ID } from '~/core/id';

import { TEMPLATE_ONTOLOGY } from '../ontology';

/**
 * The relation a page's Sources section reads, so a link pasted through its `+` becomes a source there
 * (GEO-3819). `target-to-source`: page --property--> source. `source-to-target`: the reverse (a Topic).
 */
export type IngestionLink = {
  targetEntityId: string;
  targetEntityName: string | null;
  propertyId: string;
  propertyName: string;
  direction: 'target-to-source' | 'source-to-target';
  /** The page's space. Not always the route's: templates also render in the entity side panel. */
  targetSpaceId?: string;
};

type LinkEnd = { id: string; name: string | null };

/** The relation's from / to ends for a source linked through `link`. */
export function ingestionLinkEnds(link: IngestionLink, source: LinkEnd): { from: LinkEnd; to: LinkEnd } {
  const target = { id: link.targetEntityId, name: link.targetEntityName };
  return link.direction === 'target-to-source' ? { from: target, to: source } : { from: source, to: target };
}

/** A link read back from storage, rebuilt by the section that made it; null when no section makes such a link. */
export function parseIngestionLink(value: unknown): IngestionLink | null {
  if (typeof value !== 'object' || value === null) return null;
  const { targetEntityId, targetEntityName, propertyId, direction, targetSpaceId } = value as Record<string, unknown>;
  const isId = (id: unknown): id is string => typeof id === 'string' && IdUtils.isValid(id);
  if (!isId(targetEntityId) || !isId(propertyId)) return null;
  if (targetEntityName !== null && typeof targetEntityName !== 'string') return null;
  if (targetSpaceId !== undefined && !isId(targetSpaceId)) return null;
  return (
    [sourcesIngestionLink, topicCoverageIngestionLink]
      .map(build => build(targetEntityId, targetEntityName, targetSpaceId))
      .find(link => link.direction === direction && ID.equals(link.propertyId, propertyId)) ?? null
  );
}

/**
 * For a page whose Sources section reads its own `Sources` relation (News story, Claim, Event,
 * Post): a pasted source becomes page --Sources--> source (GEO-3819).
 */
export function sourcesIngestionLink(
  entityId: string,
  entityName: string | null | undefined,
  spaceId: string | undefined
): IngestionLink {
  return {
    targetEntityId: entityId,
    ...(spaceId ? { targetSpaceId: spaceId } : {}),
    targetEntityName: entityName ?? null,
    propertyId: TEMPLATE_ONTOLOGY.SOURCES_PROPERTY_ID,
    propertyName: 'Sources',
    direction: 'target-to-source',
  };
}

/**
 * For a Topic, whose "Evidence" lists the entities tagged with it: a pasted source becomes
 * source --Topics--> topic (GEO-3819).
 */
export function topicCoverageIngestionLink(
  topicId: string,
  topicName: string | null | undefined,
  spaceId: string | undefined
): IngestionLink {
  return {
    targetEntityId: topicId,
    ...(spaceId ? { targetSpaceId: spaceId } : {}),
    targetEntityName: topicName ?? null,
    propertyId: TEMPLATE_ONTOLOGY.TOPICS_PROPERTY_ID,
    propertyName: 'Topics',
    direction: 'source-to-target',
  };
}
