import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { ID } from '~/core/id';
import type { Relation } from '~/core/types';
import { NavUtils } from '~/core/utils/utils';

import type { ClaimTopicPillModel, EntityLinkRowModel } from '../models';

/**
 * What a claim shows below its debates — Topics and More claims in this topic — read the same way
 * by the claim template (`useLiveClaimTemplate`) and the redesigned claim page (GEO-3993), so the two
 * can't drift apart.
 */

/** "More claims in this topic" shows its six and stops (no "All related claims" link, Preston). */
export const MORE_CLAIMS_LIMIT = 6;

/** The claim's Topics relations, one per topic (a topic linked twice is listed once), in the claim's order. */
export function claimTopicRelations(relations: readonly Relation[] | null | undefined): Relation[] {
  const seen = new Set<string>();
  const out: Relation[] = [];
  for (const relation of relations ?? []) {
    if (relation.isDeleted === true || !ID.equals(relation.type.id, TOPICS_PROPERTY_ID)) continue;
    const hex = ID.uuidToHex(relation.toEntity.id);
    if (seen.has(hex)) continue;
    seen.add(hex);
    out.push(relation);
  }
  return out;
}

/** A Topics relation as a topic chip, with its image when the batch has one, linking to the topic's own space. */
export function claimTopicPill(
  relation: Relation,
  spaceId: string,
  imageByHex: ReadonlyMap<string, string> | undefined
): ClaimTopicPillModel {
  return {
    id: relation.toEntity.id,
    label: relation.toEntity.name ?? relation.toEntity.id,
    imageUrl: imageByHex?.get(ID.uuidToHex(relation.toEntity.id)) ?? null,
    href: NavUtils.toEntity(relation.toSpaceId ?? spaceId, relation.toEntity.id),
  };
}

type ClaimRecordRowLike = {
  entityId: string;
  title?: string | null;
  description?: string | null;
  spaceId?: string | null;
};

/**
 * "More claims in this topic": the claim record's claims (sharing a topic, or taken from this claim's
 * debates) minus the ones the page already lists, at most `MORE_CLAIMS_LIMIT`.
 */
export function moreClaimsInTopic(
  rows: readonly ClaimRecordRowLike[],
  shownIds: Iterable<string>,
  spaceId: string
): EntityLinkRowModel[] {
  const shown = new Set(Array.from(shownIds, id => ID.uuidToHex(id)));
  return rows
    .filter(row => !shown.has(ID.uuidToHex(row.entityId)))
    .slice(0, MORE_CLAIMS_LIMIT)
    .map(row => ({
      id: row.entityId,
      kind: 'claim',
      kindLabel: 'Claim',
      title: row.title || row.entityId,
      meta: row.description ?? undefined,
      href: NavUtils.toEntity(row.spaceId || spaceId, row.entityId),
    }));
}
