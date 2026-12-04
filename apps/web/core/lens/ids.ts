import { v5 as uuidv5 } from 'uuid';

// Every id a flag writes is derived here, never taken from the extension or a lookup, so a retry from
// any window writes the same entities. Changing a namespace re-derives every id.
// The extension derives flag ids under this namespace too (geo-lens src/flags/ids.ts); ids.test.ts pins both.
const LENS_ENTITY_NAMESPACE = '836f1782-ac87-4171-bc06-7254f05c3fd7';
const LENS_RELATION_NAMESPACE = '5b7e2c1d-9f4a-4e83-b6d0-3c8a1f27e945';

const hex = (id: string) => id.replaceAll('-', '').toLowerCase();

/** The entity a draft names by purpose: `flag`, `page`, or `source:<normalised url>`. */
export const lensEntityId = (draftKey: string, purpose: string): string =>
  hex(uuidv5(`${draftKey}:${purpose}`, LENS_ENTITY_NAMESPACE));

/**
 * The Article for a link in one reader's personal space, the same whether it is a flag's page or a
 * source: every flag by that reader on that link shares it. `url` must already be normalised.
 */
export const readerLinkId = (personalSpaceId: string, url: string): string =>
  hex(uuidv5(`${hex(personalSpaceId)}:link:${url}`, LENS_ENTITY_NAMESPACE));

/** A relation's ids from its endpoints, so a retry rewrites it instead of adding a copy. */
export function lensRelationIds(fromId: string, propertyId: string, toId: string): { id: string; entityId: string } {
  const key = `${hex(fromId)}:${hex(propertyId)}:${hex(toId)}`;
  return {
    id: hex(uuidv5(`${key}:relation`, LENS_RELATION_NAMESPACE)),
    entityId: hex(uuidv5(`${key}:entity`, LENS_RELATION_NAMESPACE)),
  };
}
