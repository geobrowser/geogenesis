import { uuidToHex } from '~/core/id/normalize';
import type { Entity } from '~/core/types';

import { DRAFT_LIMITS, normaliseLink } from './draft';
import {
  COMMENT_TYPE_ID,
  type FlagStance,
  MARKDOWN_CONTENT_PROPERTY_ID,
  PAGE_TITLE_PROPERTY_ID,
  QUOTE_PROPERTY_ID,
  REPLY_TO_PROPERTY_ID,
  SOURCES_PROPERTY_ID,
  STANCE_ENTITY_IDS,
  STANCE_PROPERTY_ID,
  TEXT_AFTER_PROPERTY_ID,
  TEXT_ANCHOR_PROPERTY_ID,
  TEXT_BEFORE_PROPERTY_ID,
  TYPES_PROPERTY_ID,
  WEB_URL_PROPERTY_ID,
} from './ontology';

export type FlagSlice = {
  /** The personal space the flag's values and relations were read from: its author. */
  spaceId: string;
  /** The comment's text, from the same space, so no one else's note shows under the author's name. */
  note: string;
  quote: string;
  url: string;
  pageTitle: string | null;
  stance: FlagStance;
};

/** The extension's cap on Text anchor (geo-lens src/flags/lookup.ts): 3 × 200 spans as JSON. */
const TEXT_ANCHOR_MAX = 20_000;

const STANCES = Object.entries(STANCE_ENTITY_IDS).map(([stance, id]) => [stance as FlagStance, uuidToHex(id)] as const);
const is = (id: string, expected: string) => uuidToHex(id) === uuidToHex(expected);

function sliceIn(entity: Entity, spaceKey: string, targetKey: string): Omit<FlagSlice, 'spaceId'> | null {
  const values = entity.values.filter(v => uuidToHex(v.spaceId) === spaceKey);
  const relations = entity.relations.filter(r => uuidToHex(r.spaceId) === spaceKey);
  const valuesOf = (property: string) => values.filter(v => is(v.property.id, property)).map(v => v.value);
  const relationsOf = (type: string) => relations.filter(r => is(r.type.id, type));

  const notes = valuesOf(MARKDOWN_CONTENT_PROPERTY_ID);
  const urls = valuesOf(WEB_URL_PROPERTY_ID);
  const quotes = valuesOf(QUOTE_PROPERTY_ID);
  const titles = valuesOf(PAGE_TITLE_PROPERTY_ID);
  const stances = relationsOf(STANCE_PROPERTY_ID);
  const replies = relationsOf(REPLY_TO_PROPERTY_ID);
  // Optional, but never twice or over the extension's limits.
  const anchorParts = (
    [
      [TEXT_BEFORE_PROPERTY_ID, DRAFT_LIMITS.context],
      [TEXT_AFTER_PROPERTY_ID, DRAFT_LIMITS.context],
      [TEXT_ANCHOR_PROPERTY_ID, TEXT_ANCHOR_MAX],
    ] as const
  ).map(([property, max]) => ({ found: valuesOf(property), max }));
  const types = relationsOf(TYPES_PROPERTY_ID);
  if (notes.length !== 1 || urls.length !== 1 || quotes.length !== 1 || titles.length > 1) return null;
  if (stances.length !== 1 || replies.length !== 1 || types.length !== 1) return null;
  if (uuidToHex(replies[0]!.toEntity.id) !== targetKey || !is(types[0]!.toEntity.id, COMMENT_TYPE_ID)) return null;
  if (anchorParts.some(({ found, max }) => found.length > 1 || found.some(text => text.length > max))) return null;
  if (relationsOf(SOURCES_PROPERTY_ID).length > DRAFT_LIMITS.sources) return null;

  const [url] = urls as [string];
  const [quote] = quotes as [string];
  const title = titles[0] ?? '';
  // Stored already normalised (flag-edits.ts); anything else, like a `javascript:` link, isn't a flag.
  if (normaliseLink(url) !== url) return null;
  if (!quote.trim() || quote.length > DRAFT_LIMITS.quote || title.length > DRAFT_LIMITS.title) return null;
  if (notes[0]!.length > DRAFT_LIMITS.note) return null;

  const stanceKey = uuidToHex(stances[0]!.toEntity.id);
  const stance = STANCES.find(([, id]) => id === stanceKey)?.[0];
  if (!stance) return null;

  return { note: notes[0]!, quote, url, pageTitle: title.trim() ? title : null, stance };
}

/**
 * A comment's flag, read only from the personal space holding its Web URL: anyone can write onto any
 * entity from their own space. Null (a plain comment) unless exactly one space holds one whole, unique slice.
 */
export function readFlagSlice(
  entity: Entity,
  personalSpaceIds: ReadonlySet<string>,
  targetEntityId: string
): FlagSlice | null {
  // A capped list could hide a duplicate.
  if (entity.valuesComplete === false || entity.relationsComplete === false) return null;
  const targetKey = uuidToHex(targetEntityId);
  const spaces = new Set(
    entity.values.filter(v => is(v.property.id, WEB_URL_PROPERTY_ID)).map(v => uuidToHex(v.spaceId))
  );

  const found: FlagSlice[] = [];
  for (const space of spaces) {
    if (!personalSpaceIds.has(space)) continue;
    const slice = sliceIn(entity, space, targetKey);
    if (slice) found.push({ spaceId: space, ...slice });
  }
  return found.length === 1 ? found[0]! : null;
}

/** Spaces worth asking about: those holding a Web URL value, on comments with a Stance relation. */
export function flagCandidateSpaceIds(entities: readonly Entity[]): string[] {
  const spaces = new Set<string>();
  for (const entity of entities) {
    if (!entity.relations.some(r => is(r.type.id, STANCE_PROPERTY_ID))) continue;
    for (const v of entity.values) if (is(v.property.id, WEB_URL_PROPERTY_ID)) spaces.add(uuidToHex(v.spaceId));
  }
  return [...spaces];
}
