import { IdUtils, SystemIds } from '@geoprotocol/geo-sdk/lite';

import type { SerializedOp, SerializedPropertyValue } from '~/core/chat/inject-types';
import { convertSerializedValue } from '~/core/chat/inject-values';
import { ID } from '~/core/id';

import { TEMPLATE_ONTOLOGY } from '../ontology';
import { isSameSourceUrl, sourceHostname } from '../source-add/source-url';
import type { FoundClaim } from './types';

export const MAX_FOUND_CLAIMS = 40;

const link = () => ({ id: IdUtils.generate(), entityId: IdUtils.generate() });

function textOf(values: readonly SerializedPropertyValue[], propertyId: string): string | undefined {
  const found = values.find(({ property, value }) => ID.equals(property, propertyId) && value.type === 'text')?.value;
  return found?.type === 'text' ? found.value.trim() || undefined : undefined;
}

function isSameSite(a: string, b: string): boolean {
  try {
    return sourceHostname(a) === sourceHostname(b);
  } catch {
    return false;
  }
}

/**
 * The claims an import created, which is all that is taken from it. The import turns a link into a whole
 * news story; the story, its other articles and every update to an existing entity are left behind.
 *
 * - Claims get fresh ids, so publishing one can never write to an entity that already exists.
 * - A claim keeps relations only to existing entities; the ones the import made aren't published.
 * - A claim drawn only from another outlet's article isn't in this source, and is dropped.
 */
export function extractClaims(
  ops: readonly SerializedOp[],
  { url, pageId, sourceId }: { url: string; pageId: string; sourceId: string }
): FoundClaim[] {
  const created = new Map<string, SerializedPropertyValue[]>();
  for (const op of ops) {
    if (op.type === 'createEntity') created.set(ID.uuidToHex(op.id), [...op.values]);
  }
  // An update to an entity this same edit creates completes it. Any other update is to someone's entity.
  for (const op of ops) {
    if (op.type === 'updateEntity') created.get(ID.uuidToHex(op.id))?.push(...op.set);
  }

  const outgoing = new Map<string, Extract<SerializedOp, { type: 'createRelation' }>[]>();
  for (const op of ops) {
    if (op.type !== 'createRelation' || op.fromIsValueRef || op.toIsValueRef) continue;
    const from = ID.uuidToHex(op.from);
    outgoing.set(from, [...(outgoing.get(from) ?? []), op]);
  }

  const articleUrls = new Map<string, string>();
  for (const [id, values] of created) {
    const articleUrl = textOf(values, TEMPLATE_ONTOLOGY.WEB_URL_PROPERTY_ID);
    if (articleUrl) articleUrls.set(id, articleUrl);
  }
  // A publisher's canonical spelling of the link can be unrecognisable, so failing an exact match, an
  // article on the link's own site is taken to be it.
  const hasExact = [...articleUrls.values()].some(articleUrl => isSameSourceUrl(articleUrl, url));
  const isOtherArticle = (id: string) => {
    const articleUrl = articleUrls.get(ID.uuidToHex(id));
    if (articleUrl === undefined || ID.equals(id, sourceId)) return false;
    if (isSameSourceUrl(articleUrl, url)) return false;
    return hasExact || !isSameSite(articleUrl, url);
  };

  const claims: FoundClaim[] = [];
  for (const [id, rawValues] of created) {
    if (claims.length >= MAX_FOUND_CLAIMS) break;
    const relations = outgoing.get(id) ?? [];
    const isType = (op: { relationType: string }) => ID.equals(op.relationType, SystemIds.TYPES_PROPERTY);
    if (!relations.some(op => isType(op) && ID.equals(op.to, TEMPLATE_ONTOLOGY.CLAIM_TYPE_ID))) continue;
    const name = textOf(rawValues, SystemIds.NAME_PROPERTY);
    if (!name) continue;

    const cited = relations.filter(op => ID.equals(op.relationType, TEMPLATE_ONTOLOGY.SOURCES_PROPERTY_ID));
    if (cited.length > 0 && cited.every(op => isOtherArticle(op.to))) continue;

    const values = new Map<string, FoundClaim['values'][number]>();
    for (const { property, value } of rawValues) {
      const propertyId = ID.uuidToHex(property);
      if (created.has(propertyId)) continue;
      const scalar = convertSerializedValue(value);
      if (!scalar || !scalar.stringValue.trim()) continue;
      values.set(propertyId, {
        propertyId,
        dataType: scalar.dataType,
        value: ID.equals(propertyId, SystemIds.NAME_PROPERTY) ? name : scalar.stringValue,
        ...(scalar.options ? { options: scalar.options } : {}),
      });
    }
    const factual = values.get(ID.uuidToHex(TEMPLATE_ONTOLOGY.CLAIM_IS_FACTUAL_PROPERTY_ID));
    const description = textOf(rawValues, SystemIds.DESCRIPTION_PROPERTY);

    claims.push({
      id: IdUtils.generate(),
      name,
      ...(factual ? { kind: factual.value === '1' ? ('fact' as const) : ('judgment' as const) } : {}),
      ...(description ? { description } : {}),
      values: [...values.values()],
      relations: relations
        .filter(
          op =>
            !created.has(ID.uuidToHex(op.to)) &&
            !created.has(ID.uuidToHex(op.relationType)) &&
            !(isType(op) && ID.equals(op.to, TEMPLATE_ONTOLOGY.CLAIM_TYPE_ID)) &&
            !ID.equals(op.relationType, TEMPLATE_ONTOLOGY.SOURCES_PROPERTY_ID) &&
            // The page is linked the way its own Claims section reads.
            !ID.equals(op.to, pageId)
        )
        .map(op => ({
          ...link(),
          typeId: ID.uuidToHex(op.relationType),
          toId: ID.uuidToHex(op.to),
          ...(op.toSpace ? { toSpaceId: ID.uuidToHex(op.toSpace) } : {}),
        })),
      typeLink: link(),
      pageLink: link(),
      sourceLink: link(),
    });
  }
  return claims;
}
