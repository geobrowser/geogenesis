import { ContentIds, SystemIds } from '@geoprotocol/geo-sdk/lite';

import { ARTICLE_TYPE_ID } from '~/core/topics/ontology';

// GEO-3902 working assumptions: a flag is a Comment in the author's personal space, replying to its
// claim or, with none, to the page's Article.

// Existing ids.
export const COMMENT_TYPE_ID = ContentIds.COMMENT_TYPE;
export const MARKDOWN_CONTENT_PROPERTY_ID = SystemIds.MARKDOWN_CONTENT;
export const RESOLVED_PROPERTY_ID = SystemIds.RESOLVED_PROPERTY;
export const REPLY_TO_PROPERTY_ID = SystemIds.REPLY_TO_PROPERTY;
export const TYPES_PROPERTY_ID = SystemIds.TYPES_PROPERTY;
export const WEB_URL_PROPERTY_ID = ContentIds.WEB_URL_PROPERTY;
export const SOURCES_PROPERTY_ID = ContentIds.SOURCES_PROPERTY;
/** The type a new source or page entity gets, as the Sources "+" gives a pasted link (GEO-3862). */
export const SOURCE_TYPE_ID = ARTICLE_TYPE_ID;

/** Placeholders until the root space has these properties; publishing waits on {@link LENS_ONTOLOGY_READY}. */
export const QUOTE_PROPERTY_ID = '00d6f2f1a26c49dd92e72428bfeaffde';
export const TEXT_BEFORE_PROPERTY_ID = '3669534051b646809e1e86285c381da3';
export const TEXT_AFTER_PROPERTY_ID = '06f3d5472ac34973a7770b012c9c2b13';
export const PAGE_TITLE_PROPERTY_ID = '1dc9c63c093f441ebcac87e700a0705b';
/** The extension's StoredAnchor v1 as JSON, for exact re-matching. The three texts above are for display. */
export const TEXT_ANCHOR_PROPERTY_ID = '029bafc41e3b4f1897c92ca6bd93b815';
export const STANCE_PROPERTY_ID = '4df0eb40720a4d4dbb50f49730949777';

/** False while any id above is a placeholder. */
export const LENS_ONTOLOGY_READY = false;

export type FlagStance = 'Context' | 'Dispute';

/**
 * How stance is written. Undecided (GEO-3902): a Text value, or a relation to a Context or Dispute
 * entity. Switching is a change here only.
 */
export const STANCE_ENCODING: 'text' | 'relation' = 'text';
/** Placeholder entities for the relation encoding. */
export const STANCE_ENTITY_IDS: Record<FlagStance, string> = {
  Context: 'b0536c5b2cf549acafdb148a89f6d9ca',
  Dispute: 'c3a1f0d27e8b4c6a9d5e2f7b1a0c4e38',
};

export type StanceEdit =
  { kind: 'value'; propertyId: string; value: string } | { kind: 'relation'; propertyId: string; toEntityId: string };

export function stanceEdit(stance: FlagStance): StanceEdit {
  return STANCE_ENCODING === 'text'
    ? { kind: 'value', propertyId: STANCE_PROPERTY_ID, value: stance }
    : { kind: 'relation', propertyId: STANCE_PROPERTY_ID, toEntityId: STANCE_ENTITY_IDS[stance] };
}
