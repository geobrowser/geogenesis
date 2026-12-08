import { ContentIds, SystemIds } from '@geoprotocol/geo-sdk/lite';

import { EntityId } from '~/core/io/substream-schema';
import type { Relation, Value } from '~/core/types';
import { compareBySpaceRank } from '~/core/utils/space/space-ranking';

// Plain (non-'use client') module so server code — share-image data and the /r/ share
// resolver — renders ranking entries exactly as the in-app list does. A server import
// from a 'use client' file gets a client reference, not the function.

export type RankingEntryDisplay = {
  entityId: string;
  name: string;
  description: string | null;
  image: string | null;
  spaceId?: string | null;
};

export function toRankingEntryDisplay(
  entity: { id: string; values: Value[]; relations: Relation[] },
  spaceId: string
): RankingEntryDisplay {
  const name = pickValueEntryBySpace(entity.values, SystemIds.NAME_PROPERTY, spaceId);
  return {
    entityId: entity.id,
    name: name?.value ?? 'Untitled',
    description: pickValueBySpace(entity.values, SystemIds.DESCRIPTION_PROPERTY, spaceId),
    image: pickImage(entity.relations, spaceId),
    spaceId: name?.spaceId ?? null,
  };
}

function pickBySpacePrecedence<T extends { spaceId: string }>(items: T[], currentSpaceId: string): T | null {
  const inSpace = items.find(item => item.spaceId === currentSpaceId);
  if (inSpace) return inSpace;

  const others = items.filter(item => item.spaceId !== currentSpaceId);
  if (others.length === 0) return null;

  return others.sort(compareBySpaceRank(item => item.spaceId))[0];
}

export function pickValueEntryBySpace(
  values: Value[],
  propertyId: string,
  currentSpaceId: string
): { value: string; spaceId: string } | null {
  const candidates = values.filter(v => v.property.id === propertyId && v.value?.trim());
  const picked = pickBySpacePrecedence(candidates, currentSpaceId);
  const text = picked?.value?.trim();
  if (!picked || !text) return null;
  return { value: text, spaceId: picked.spaceId };
}

export function pickValueBySpace(values: Value[], propertyId: string, currentSpaceId: string): string | null {
  return pickValueEntryBySpace(values, propertyId, currentSpaceId)?.value ?? null;
}

/**
 * Pick a relation of `typeId` preferring `currentSpaceId`, then the highest-ranked space.
 */
export function pickRelationBySpace(relations: Relation[], typeId: string, currentSpaceId: string): Relation | null {
  return pickBySpacePrecedence(
    relations.filter(r => r.type.id === typeId),
    currentSpaceId
  );
}

/**
 * Resolve an image URL for a ranking card. Order:
 *   current-space avatar → current-space cover → ranked-space avatar → ranked-space cover.
 *
 * Relations whose target image has no URL value are skipped at every step so a
 * placeholder avatar in the current space can't mask a usable image from another space.
 */
export function pickImage(relations: Relation[], currentSpaceId: string): string | null {
  const withValue = relations.filter(r => r.toEntity.value);

  const avatar = pickRelationBySpace(withValue, EntityId(ContentIds.AVATAR_PROPERTY), currentSpaceId);
  if (avatar?.spaceId === currentSpaceId) return avatar.toEntity.value;

  const cover = pickRelationBySpace(withValue, EntityId(SystemIds.COVER_PROPERTY), currentSpaceId);
  if (cover?.spaceId === currentSpaceId) return cover.toEntity.value;

  if (avatar) return avatar.toEntity.value;
  if (cover) return cover.toEntity.value;
  return null;
}
