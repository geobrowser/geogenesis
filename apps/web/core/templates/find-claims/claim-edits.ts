import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { ID } from '~/core/id';
import type { Relation, Value } from '~/core/types';

import {
  type TemplateAddEdits,
  type TemplateAddOwner,
  buildClaimPageLink,
  makeLocalRelation,
  makeLocalValue,
} from '../adapters/template-add-edits';
import { TEMPLATE_ONTOLOGY } from '../ontology';
import type { FoundClaim } from './types';

/**
 * The ticked claims as one edit: each claim, its link to the page the way the page's Claims section
 * reads it, and claim --Sources--> source. Ids come from the draft, so a retry writes the same edit.
 */
export function buildFoundClaimsEdits({
  claims,
  source,
  owner,
  spaceId,
}: {
  claims: readonly FoundClaim[];
  source: { id: string; name: string; spaceId?: string };
  owner: TemplateAddOwner;
  spaceId: string;
}): TemplateAddEdits | null {
  const [first] = claims;
  if (!first) return null;
  const values: Value[] = [];
  const relations: Relation[] = [];

  for (const claim of claims) {
    const relation = (
      ids: { id: string; entityId: string },
      typeId: string,
      typeName: string | null,
      to: string,
      toName: string | null
    ): Relation => ({
      ...makeLocalRelation({ spaceId, typeId, typeName, fromId: claim.id, fromName: claim.name, toId: to, toName }),
      ...ids,
    });

    for (const { propertyId, dataType, value, options } of claim.values) {
      const isName = ID.equals(propertyId, SystemIds.NAME_PROPERTY);
      values.push({
        ...makeLocalValue({
          spaceId,
          entityId: claim.id,
          entityName: claim.name,
          propertyId,
          propertyName: isName ? 'Name' : null,
          dataType,
          value,
        }),
        ...(options ? { options } : {}),
      });
    }
    relations.push(
      relation(claim.typeLink, SystemIds.TYPES_PROPERTY, 'Types', TEMPLATE_ONTOLOGY.CLAIM_TYPE_ID, 'Claim')
    );
    for (const { id, entityId, typeId, toId, toSpaceId } of claim.relations) {
      relations.push({ ...relation({ id, entityId }, typeId, null, toId, null), ...(toSpaceId ? { toSpaceId } : {}) });
    }
    relations.push({ ...buildClaimPageLink(owner, claim, spaceId), ...claim.pageLink });
    relations.push({
      ...relation(claim.sourceLink, TEMPLATE_ONTOLOGY.SOURCES_PROPERTY_ID, 'Sources', source.id, source.name),
      ...(source.spaceId && !ID.equals(source.spaceId, spaceId) ? { toSpaceId: source.spaceId } : {}),
    });
  }
  return { entityId: first.id, entityIds: claims.map(claim => claim.id), name: source.name, values, relations };
}
