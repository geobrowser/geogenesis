import { type Op, Ops } from '@geoprotocol/geo-sdk/lite';

import { parseXPostUrl, sourceHostname } from '~/core/templates/source-add/source-url';
import { TWEET_TYPE_ID } from '~/core/topics/ontology';
import { getCommentName } from '~/core/utils/comment-name';

import { type FlagDraft, normaliseLink } from './draft';
import { lensRelationIds, readerLinkId } from './ids';
import {
  COMMENT_TYPE_ID,
  MARKDOWN_CONTENT_PROPERTY_ID,
  PAGE_TITLE_PROPERTY_ID,
  QUOTE_PROPERTY_ID,
  REPLY_TO_PROPERTY_ID,
  RESOLVED_PROPERTY_ID,
  SOURCES_PROPERTY_ID,
  SOURCE_TYPE_ID,
  TEXT_AFTER_PROPERTY_ID,
  TEXT_ANCHOR_PROPERTY_ID,
  TEXT_BEFORE_PROPERTY_ID,
  TYPES_PROPERTY_ID,
  WEB_URL_PROPERTY_ID,
  stanceEdit,
} from './ontology';

/** An entity a flag points at, and the space it lives in. */
export type ExistingEntity = { entityId: string; spaceId: string };

function relation(fromId: string, propertyId: string, toId: string, toSpace?: string, position?: string): Op[] {
  return Ops.relations.create({
    ...lensRelationIds(fromId, propertyId, toId),
    fromEntity: fromId,
    type: propertyId,
    toEntity: toId,
    ...(toSpace ? { toSpace } : {}),
    ...(position ? { position } : {}),
  }).ops;
}

/** Where a Reply to sits among a comment's targets: first, as the SDK writes a comment's own target. */
export const REPLY_TO_POSITION = 'a0';

function articleOps(entityId: string, url: string, title: string): Op[] {
  const name = title.trim() || sourceHostname(url);
  // Typed as the Sources "+" types a pasted link (`buildSourceEdits`); named by host, with no fetch.
  const type = parseXPostUrl(url) ? TWEET_TYPE_ID : SOURCE_TYPE_ID;
  return [
    ...Ops.entities.create({
      id: entityId,
      name,
      values: [{ property: WEB_URL_PROPERTY_ID, type: 'text', value: url }],
    }).ops,
    ...relation(entityId, TYPES_PROPERTY_ID, type),
  ];
}

export type FlagEditInput = {
  draft: FlagDraft;
  /** The signing account's personal space: the flag, and the Articles for its links, live there. */
  personalSpaceId: string;
};

function pageLink(draft: FlagDraft): string {
  // parseFlagDraft refuses a page link that can't be normalised.
  const link = normaliseLink(draft.page.url);
  if (!link) throw new Error('The page link was not normalised');
  return link;
}

/**
 * Every op one flag publishes, plus reader-space Articles for its page (no claim) and sources.
 * Same input, same ops: gaia keeps a relation's first target, so targets never come from a lookup.
 */
export function buildFlagOps({ draft, personalSpaceId }: FlagEditInput): Op[] {
  const ops: Op[] = [];

  const replyTo = flagReplyTarget(draft, personalSpaceId);
  // One Article per link: a source that is also the page is written once, under the page's title.
  const written = new Set<string>();
  if (!draft.claim) {
    ops.push(...articleOps(replyTo.entityId, pageLink(draft), draft.page.title));
    written.add(replyTo.entityId);
  }

  const sourceIds = draft.sources.map(url => {
    const id = readerLinkId(personalSpaceId, url);
    if (!written.has(id)) ops.push(...articleOps(id, url, ''));
    written.add(id);
    return id;
  });

  const stance = stanceEdit(draft.label);
  const values = [
    { property: MARKDOWN_CONTENT_PROPERTY_ID, type: 'text' as const, value: draft.note },
    { property: RESOLVED_PROPERTY_ID, type: 'boolean' as const, value: false },
    { property: QUOTE_PROPERTY_ID, type: 'text' as const, value: draft.anchor.quote.text },
    { property: TEXT_BEFORE_PROPERTY_ID, type: 'text' as const, value: draft.anchor.prefix.text },
    { property: TEXT_AFTER_PROPERTY_ID, type: 'text' as const, value: draft.anchor.suffix.text },
    { property: TEXT_ANCHOR_PROPERTY_ID, type: 'text' as const, value: JSON.stringify(draft.anchor) },
    { property: WEB_URL_PROPERTY_ID, type: 'text' as const, value: draft.page.url },
    ...(draft.page.title.trim()
      ? [{ property: PAGE_TITLE_PROPERTY_ID, type: 'text' as const, value: draft.page.title }]
      : []),
    ...(stance.kind === 'value' ? [{ property: stance.propertyId, type: 'text' as const, value: stance.value }] : []),
  ];

  ops.push(...Ops.entities.create({ id: draft.flagId, name: getCommentName(draft.note), values }).ops);
  ops.push(...relation(draft.flagId, TYPES_PROPERTY_ID, COMMENT_TYPE_ID));
  ops.push(...relation(draft.flagId, REPLY_TO_PROPERTY_ID, replyTo.entityId, replyTo.spaceId, REPLY_TO_POSITION));
  if (stance.kind === 'relation') ops.push(...relation(draft.flagId, stance.propertyId, stance.toEntityId));

  for (const id of sourceIds) ops.push(...relation(draft.flagId, SOURCES_PROPERTY_ID, id, personalSpaceId));
  return ops;
}

/** What the flag replies to: its claim, or the page's Article in the reader's space. */
export function flagReplyTarget(draft: FlagDraft, personalSpaceId: string): ExistingEntity {
  if (draft.claim) return { entityId: draft.claim.entityId, spaceId: draft.claim.spaceId };
  return { entityId: readerLinkId(personalSpaceId, pageLink(draft)), spaceId: personalSpaceId };
}
