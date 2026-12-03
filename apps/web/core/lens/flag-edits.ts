import { type Op, Ops } from '@geoprotocol/geo-sdk/lite';

import { v5 as uuidv5 } from 'uuid';

import { sourceHostname } from '~/core/templates/source-add/source-url';

import type { FlagDraft } from './draft';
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

/** An entity a flag points at that the graph already has, and the space it lives in. */
export type ExistingEntity = { entityId: string; spaceId: string };
/** A page or source link: reuse what the graph has, or create an Article under the draft's id. */
export type LinkTarget = { kind: 'existing'; entity: ExistingEntity } | { kind: 'new' };

/**
 * Fixed forever: relation ids are derived from their endpoints under it, so a retry of a publish that
 * landed rewrites the same relations instead of adding second copies.
 */
const LENS_RELATION_NAMESPACE = '5b7e2c1d-9f4a-4e83-b6d0-3c8a1f27e945';

const hex = (id: string) => id.replaceAll('-', '').toLowerCase();

export function lensRelationIds(fromId: string, propertyId: string, toId: string): { id: string; entityId: string } {
  const key = `${hex(fromId)}:${hex(propertyId)}:${hex(toId)}`;
  return {
    id: hex(uuidv5(`${key}:relation`, LENS_RELATION_NAMESPACE)),
    entityId: hex(uuidv5(`${key}:entity`, LENS_RELATION_NAMESPACE)),
  };
}

function relation(fromId: string, propertyId: string, toId: string, toSpace?: string): Op[] {
  return Ops.relations.create({
    ...lensRelationIds(fromId, propertyId, toId),
    fromEntity: fromId,
    type: propertyId,
    toEntity: toId,
    ...(toSpace ? { toSpace } : {}),
  }).ops;
}

/** The comment's name: the note's first 20 characters, as Geo comments are named. */
export function flagName(note: string): string {
  const plain = note
    .replace(/[#*_~`>[\]()!]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return 'Flag';
  return plain.length <= 20 ? plain : `${plain.slice(0, 20).trimEnd()}...`;
}

function articleOps(entityId: string, url: string, title: string): Op[] {
  const name = title.trim() || sourceHostname(url);
  return [
    ...Ops.entities.create({
      id: entityId,
      name,
      values: [{ property: WEB_URL_PROPERTY_ID, type: 'text', value: url }],
    }).ops,
    ...relation(entityId, TYPES_PROPERTY_ID, SOURCE_TYPE_ID),
  ];
}

/** Resolve a link to the entity id and space a relation should point at, adding ops to create it if new. */
function linkTo(
  target: LinkTarget,
  minted: { entityId: string; url: string; title: string },
  personalSpaceId: string,
  ops: Op[]
): ExistingEntity {
  if (target.kind === 'existing') return target.entity;
  ops.push(...articleOps(minted.entityId, minted.url, minted.title));
  return { entityId: minted.entityId, spaceId: personalSpaceId };
}

export type FlagEditInput = {
  draft: FlagDraft;
  personalSpaceId: string;
  /** Only read when the draft has no claim: the page's Article is then the reply target. */
  page: LinkTarget;
  /** One per draft source, in order. */
  sources: LinkTarget[];
};

/**
 * Every op one flag publishes: the Comment with the flag's properties, its Reply to and Sources
 * relations, and an Article for each page or source link the graph doesn't have yet. Pure; the same
 * draft and targets give the same ops, ids included.
 */
export function buildFlagOps({ draft, personalSpaceId, page, sources }: FlagEditInput): Op[] {
  if (sources.length !== draft.sources.length) throw new Error('One target is needed per source');
  const ops: Op[] = [];

  const replyTo: ExistingEntity = draft.claim
    ? { entityId: draft.claim.entityId, spaceId: draft.claim.spaceId }
    : linkTo(
        page,
        { entityId: draft.page.entityId, url: draft.page.url, title: draft.page.title },
        personalSpaceId,
        ops
      );

  const sourceEntities = draft.sources.map((source, i) =>
    linkTo(sources[i]!, { entityId: source.entityId, url: source.url, title: '' }, personalSpaceId, ops)
  );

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

  ops.push(...Ops.entities.create({ id: draft.flagId, name: flagName(draft.note), values }).ops);
  ops.push(...relation(draft.flagId, TYPES_PROPERTY_ID, COMMENT_TYPE_ID));
  ops.push(...relation(draft.flagId, REPLY_TO_PROPERTY_ID, replyTo.entityId, replyTo.spaceId));
  if (stance.kind === 'relation') ops.push(...relation(draft.flagId, stance.propertyId, stance.toEntityId));

  // The same source linked twice is one relation.
  const linked = new Set<string>();
  for (const source of sourceEntities) {
    if (linked.has(source.entityId)) continue;
    linked.add(source.entityId);
    ops.push(...relation(draft.flagId, SOURCES_PROPERTY_ID, source.entityId, source.spaceId));
  }
  return ops;
}

/** Where the published flag opens in Geo web: its claim, or the page's Article. */
export function flagReplyTarget(draft: FlagDraft, page: LinkTarget, personalSpaceId: string): ExistingEntity {
  if (draft.claim) return { entityId: draft.claim.entityId, spaceId: draft.claim.spaceId };
  return page.kind === 'existing' ? page.entity : { entityId: draft.page.entityId, spaceId: personalSpaceId };
}
