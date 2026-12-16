import { ContentIds, SystemIds } from '@geoprotocol/geo-sdk/lite';

import { RemoteRelation } from '~/core/io/schema';
import { Relation, RenderableEntityType } from '~/core/types';
import { isDirectMediaUrl } from '~/core/utils/media-url';
import { getSpaceRank } from '~/core/utils/space/space-ranking';

/** A relation whose target entity resolved. Dangling relations (`toEntity: null`) are dropped upstream. */
export type RemoteRelationWithTarget = RemoteRelation & { toEntity: NonNullable<RemoteRelation['toEntity']> };

/**
 * Drops dangling relations — ones the indexer returns with `toEntity: null`
 * because the target entity was deleted or isn't in the queried space. They
 * have no target to render, and letting them through would crash the DTO
 * (which dereferences `toEntity`) or blank the whole entity at decode time.
 */
export function hasRelationTarget(relation: RemoteRelation): relation is RemoteRelationWithTarget {
  return relation.toEntity !== null;
}

export function RelationDtoLive(relation: RemoteRelationWithTarget): Relation {
  const ipfsUrlPropertyHex = SystemIds.IMAGE_URL_PROPERTY.replace(/-/g, '');
  const webUrlPropertyHex = ContentIds.WEB_URL_PROPERTY.replace(/-/g, '');
  // `||` so a blank value falls through to the Web URL below.
  const ipfsUrlValue = relation.toEntity.valuesList.find(v => v.propertyId === ipfsUrlPropertyHex)?.text || null;
  const baseRenderableType = v2_getRenderableEntityType(relation.toEntity.types);

  // `Web URL` is also a general canonical-link property, so it only counts as a media URL when the
  // target is typed Image/Video. IPFS URL wins when both are present.
  const webUrlValue =
    baseRenderableType === 'IMAGE' || baseRenderableType === 'VIDEO'
      ? (relation.toEntity.valuesList.find(v => v.propertyId === webUrlPropertyHex && isDirectMediaUrl(v.text))?.text ??
        null)
      : null;
  const mediaEntityUrlValue = ipfsUrlValue ?? webUrlValue;

  const renderableType = ipfsUrlValue && baseRenderableType === 'RELATION' ? 'IMAGE' : baseRenderableType;

  const toEntityId = relation.toEntity.id;
  const toEntityName = resolveToEntityName(relation);

  return {
    id: relation.id,
    spaceId: relation.spaceId,
    entityId: relation.entityId,
    position: relation.position ?? undefined,
    verified: relation.verified ?? undefined,
    toSpaceId: relation.toSpaceId ?? undefined,
    renderableType,
    type: {
      id: relation.type.id,
      name: relation.type.name ?? null,
    },
    fromEntity: {
      id: relation.fromEntity.id,
      name: relation.fromEntity.name,
    },
    toEntity: {
      id: toEntityId,
      name: toEntityName,
      value: renderableType === 'IMAGE' || renderableType === 'VIDEO' ? (mediaEntityUrlValue ?? '') : toEntityId,
      names: toEntityNames(relation),
    },
  };
}

/**
 * Resolve the toEntity name from the highest-ranked space. The API's top-level
 * name field is not space-scoped, so we derive the name from valuesList instead.
 */
function resolveToEntityName(relation: RemoteRelationWithTarget): string | null {
  const namePropertyHex = SystemIds.NAME_PROPERTY.replace(/-/g, '');
  const nameValues = relation.toEntity.valuesList.filter(v => v.propertyId === namePropertyHex && v.text);

  if (nameValues.length === 0) return relation.toEntity.name;
  if (nameValues.length === 1) return nameValues[0].text;

  return nameValues.reduce((a, b) => (getSpaceRank(a.spaceId) <= getSpaceRank(b.spaceId) ? a : b)).text;
}

function toEntityNames(relation: RemoteRelationWithTarget): { spaceId: string; text: string }[] {
  const namePropertyHex = SystemIds.NAME_PROPERTY.replace(/-/g, '');
  const names: { spaceId: string; text: string }[] = [];
  for (const v of relation.toEntity.valuesList) {
    const text = v.text?.trim();
    if (v.propertyId === namePropertyHex && text) names.push({ spaceId: v.spaceId, text });
  }
  return names;
}

function v2_getRenderableEntityType(types: readonly { id: string }[]): RenderableEntityType {
  const typeIds = types.map(type => type.id);

  const imageTypeHex = SystemIds.IMAGE_TYPE.replace(/-/g, '');
  const videoTypeHex = SystemIds.VIDEO_TYPE.replace(/-/g, '');
  const videoBlockHex = SystemIds.VIDEO_BLOCK.replace(/-/g, '');
  const dataBlockHex = SystemIds.DATA_BLOCK.replace(/-/g, '');
  const textBlockHex = SystemIds.TEXT_BLOCK.replace(/-/g, '');

  if (typeIds.includes(imageTypeHex)) {
    return 'IMAGE';
  }

  // Match both VIDEO_TYPE (new) and VIDEO_BLOCK (legacy) for backwards compatibility
  if (typeIds.includes(videoTypeHex) || typeIds.includes(videoBlockHex)) {
    return 'VIDEO';
  }

  if (typeIds.includes(dataBlockHex)) {
    return 'DATA';
  }

  if (typeIds.includes(textBlockHex)) {
    return 'TEXT';
  }

  return 'RELATION';
}
