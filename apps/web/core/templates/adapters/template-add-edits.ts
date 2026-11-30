import { IdUtils, Position, SystemIds } from '@geoprotocol/geo-sdk/lite';

import { ID } from '~/core/id';
import type { DataType, Relation, Value } from '~/core/types';

import type { ClaimKind, ClaimStance, SourceAddStage, TemplateAddResult } from '../models';
import { TEMPLATE_ONTOLOGY } from '../ontology';
import type { SourceMatch } from '../source-add/source-lookup';
import type { SourcePreview } from '../source-add/source-preview';
import { parseXPostUrl, sourceHostname } from '../source-add/source-url';
import { type IngestionLink, ingestionLinkEnds } from './source-ingestion-links';

export type TemplateOwnerKind = 'topic' | 'claim' | 'source' | 'event' | 'news-story' | 'post' | 'podcast' | 'episode';

export type ClaimDraft = { title: string; kind: ClaimKind; stance?: ClaimStance; note?: string };
export type EventDraft = { title: string; when?: string; summary?: string };
export type QuoteDraft = { text: string; speaker?: string; location?: string };
export type SourceDraft = {
  url: string;
  /** Minted at the press and kept across retries, so a retry of a publish that did land rewrites it. */
  entityId: string;
  /** The section's own link: what makes the source one of its rows. */
  link: IngestionLink;
  /** The rows the section showed, which a link to one of them would repeat. */
  listedIds?: readonly string[];
};

/** What a template `+` adds, as it is queued across sign-up (JSON in the queue's `intent`). */
export type TemplateAddAction =
  | { kind: 'claim'; draft: ClaimDraft }
  | { kind: 'event'; draft: EventDraft }
  | { kind: 'quote'; draft: QuoteDraft }
  | { kind: 'source'; draft: SourceDraft };

/** The page the `+` was pressed on. */
/** `spaceId` is the page's own space, which links to the page carry when the edit goes elsewhere. */
export type TemplateAddOwner = {
  entityId: string;
  entityName: string;
  ownerKind: TemplateOwnerKind;
  spaceId?: string;
};

/** A link to the page from an edit in another space (a personal space) names the page's space. */
function toPage(page: { spaceId?: string }, spaceId: string, relation: Relation): Relation {
  return page.spaceId && page.spaceId !== spaceId ? { ...relation, toSpaceId: page.spaceId } : relation;
}

/** What an add publishes as one edit: every value and relation that makes its entities and links them. */
export type TemplateAddEdits = {
  /** The entity added, or the first of several. */
  entityId: string;
  /** Every entity added, when there are several. */
  entityIds?: readonly string[];
  name: string;
  values: Value[];
  relations: Relation[];
  /** The space `entityId` opens in, when it is not the one written to (a link to an existing source). */
  entitySpaceId?: string;
};

/** An add's edits, built once the space they are written to is known. */
export type BuiltTemplateAdd = {
  /** What is being added, as the messages name it ("source"). */
  noun: string;
  /** The same after "add" ("a source", "claims"). */
  nounWithArticle: string;
  /** The analytics of the add. `surface` is the "+" it came from. */
  kind: TemplateAddAction['kind'] | 'found_claims';
  surface?: string;
  /** Anything read before the write. Runs before a space is picked, and may settle the add itself. */
  prepare?: () => Promise<TemplateAddResult | ((spaceId: string) => TemplateAddEdits | null)>;
  build?: (spaceId: string, owner: TemplateAddOwner) => TemplateAddEdits | null;
  onStage?: (stage: SourceAddStage) => void;
  /** The caller shows failures on the page itself, so none goes to the status bar from here. */
  quiet?: boolean;
};

export function makeLocalRelation({
  spaceId,
  typeId,
  typeName,
  fromId,
  fromName,
  toId,
  toName,
}: {
  spaceId: string;
  typeId: string;
  typeName: string | null;
  fromId: string;
  fromName: string | null;
  toId: string;
  toName: string | null;
}): Relation {
  return {
    id: IdUtils.generate(),
    entityId: IdUtils.generate(),
    spaceId,
    position: Position.generate(),
    renderableType: 'RELATION',
    isLocal: true,
    hasBeenPublished: false,
    isDeleted: false,
    type: { id: typeId, name: typeName },
    fromEntity: { id: fromId, name: fromName },
    toEntity: { id: toId, name: toName, value: toId },
  };
}

export function makeLocalValue({
  spaceId,
  entityId,
  entityName,
  propertyId,
  propertyName,
  dataType,
  value,
}: {
  spaceId: string;
  entityId: string;
  entityName: string;
  propertyId: string;
  propertyName: string | null;
  dataType: DataType;
  value: string;
}): Value {
  return {
    id: ID.createValueId({ entityId, propertyId, spaceId }),
    entity: { id: entityId, name: entityName },
    property: {
      id: propertyId,
      name: propertyName,
      dataType,
      renderableType: propertyId === SystemIds.NAME_PROPERTY ? 'TEXT' : null,
    },
    spaceId,
    value,
    isLocal: true,
    hasBeenPublished: false,
    isDeleted: false,
  };
}

/** The relation linking a new claim to the page, by the kind of page it is. */
function claimLink(
  owner: TemplateAddOwner,
  stance: ClaimStance | undefined
): { typeId: string; typeName: string; fromPage: boolean } {
  switch (owner.ownerKind) {
    case 'topic':
      return { typeId: TEMPLATE_ONTOLOGY.TOPICS_PROPERTY_ID, typeName: 'Topics', fromPage: false };
    case 'claim':
      if (stance === 'supports') {
        return { typeId: TEMPLATE_ONTOLOGY.CLAIM_SUPPORTS_PROPERTY_ID, typeName: 'Supports', fromPage: false };
      }
      if (stance === 'opposes') {
        return { typeId: TEMPLATE_ONTOLOGY.CLAIM_OPPOSES_PROPERTY_ID, typeName: 'Opposes', fromPage: false };
      }
      return { typeId: TEMPLATE_ONTOLOGY.SUBCLAIMS_PROPERTY_ID, typeName: 'Subclaims', fromPage: true };
    case 'source':
      return { typeId: TEMPLATE_ONTOLOGY.SOURCES_PROPERTY_ID, typeName: 'Sources', fromPage: false };
    case 'episode':
      return { typeId: TEMPLATE_ONTOLOGY.NOTABLE_CLAIMS_PROPERTY_ID, typeName: 'Notable claims', fromPage: true };
    default:
      return { typeId: TEMPLATE_ONTOLOGY.RELATED_CLAIMS_PROPERTY_ID, typeName: 'Related claims', fromPage: true };
  }
}

/** The relation that puts a new claim, written to `spaceId`, in the page's Claims section. */
export function buildClaimPageLink(
  owner: TemplateAddOwner,
  claim: { id: string; name: string },
  spaceId: string,
  stance?: ClaimStance
): Relation {
  const link = claimLink(owner, stance);
  const page = { id: owner.entityId, name: owner.entityName };
  const [from, to] = link.fromPage ? [page, claim] : [claim, page];
  const relation = makeLocalRelation({
    spaceId,
    typeId: link.typeId,
    typeName: link.typeName,
    fromId: from.id,
    fromName: from.name,
    toId: to.id,
    toName: to.name,
  });
  // The claim lives in the space this edit goes to, which the page's list links into.
  return link.fromPage ? { ...relation, toSpaceId: spaceId } : toPage(owner, spaceId, relation);
}

export function buildClaimEdits(owner: TemplateAddOwner, draft: ClaimDraft, spaceId: string): TemplateAddEdits | null {
  const title = draft.title.trim();
  if (!title) return null;

  const claimId = ID.createEntityId();
  const value = (propertyId: string, propertyName: string, dataType: DataType, v: string) =>
    makeLocalValue({ spaceId, entityId: claimId, entityName: title, propertyId, propertyName, dataType, value: v });

  const values = [
    value(SystemIds.NAME_PROPERTY, 'Name', 'TEXT', title),
    value(TEMPLATE_ONTOLOGY.CLAIM_IS_FACTUAL_PROPERTY_ID, 'Is factual', 'BOOLEAN', draft.kind === 'fact' ? '1' : '0'),
  ];
  const note = draft.note?.trim();
  if (note) values.push(value(SystemIds.DESCRIPTION_PROPERTY, 'Description', 'TEXT', note));

  const relations = [
    makeLocalRelation({
      spaceId,
      typeId: SystemIds.TYPES_PROPERTY,
      typeName: 'Types',
      fromId: claimId,
      fromName: title,
      toId: TEMPLATE_ONTOLOGY.CLAIM_TYPE_ID,
      toName: 'Claim',
    }),
    buildClaimPageLink(owner, { id: claimId, name: title }, spaceId, draft.stance),
  ];

  return { entityId: claimId, name: title, values, relations };
}

/**
 * The form's date as the stored DATETIME form, or null when it isn't a date. The Add event form's date
 * input already gives the ISO string the entity page writes (`2026-11-18T00:00:00.000Z`), kept as it is.
 * Free text (older drafts) is read for its calendar day in local time, so "18 Nov 2026" stays the 18th.
 */
export function toStoredDate(text: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(text)) {
    const instant = new Date(text);
    return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
  }
  const isoDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = isoDay ? new Date(Number(isoDay[1]), Number(isoDay[2]) - 1, Number(isoDay[3])) : new Date(text);
  if (Number.isNaN(date.getTime())) return null;
  // `new Date(2026, 1, 30)` rolls over to March 2; an impossible day is no date.
  if (isoDay && (date.getMonth() + 1 !== Number(isoDay[2]) || date.getDate() !== Number(isoDay[3]))) return null;
  const yyyy = String(date.getFullYear()).padStart(4, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T00:00:00.000Z`;
}

export function buildEventEdits(owner: TemplateAddOwner, draft: EventDraft, spaceId: string): TemplateAddEdits | null {
  const title = draft.title.trim();
  if (!title) return null;

  const eventId = ID.createEntityId();
  const value = (propertyId: string, propertyName: string, dataType: DataType, v: string) =>
    makeLocalValue({ spaceId, entityId: eventId, entityName: title, propertyId, propertyName, dataType, value: v });

  const values = [value(SystemIds.NAME_PROPERTY, 'Name', 'TEXT', title)];
  const when = draft.when?.trim();
  const eventDate = when ? toStoredDate(when) : null;
  // A date the publish can't read would fail the whole edit, so unreadable text stays in the summary.
  const summary = [when && !eventDate ? when : null, draft.summary?.trim() || null].filter(Boolean).join('. ');
  if (summary) values.push(value(SystemIds.DESCRIPTION_PROPERTY, 'Description', 'TEXT', summary));
  // Event date is a DATETIME property: a DATE value is stored where neither the page nor the timeline reads it.
  if (eventDate) values.push(value(TEMPLATE_ONTOLOGY.EVENT_DATE_PROPERTY_ID, 'Event date', 'DATETIME', eventDate));

  const relations = [
    makeLocalRelation({
      spaceId,
      typeId: SystemIds.TYPES_PROPERTY,
      typeName: 'Types',
      fromId: eventId,
      fromName: title,
      toId: TEMPLATE_ONTOLOGY.NEWS_EVENT_TYPE_ID,
      toName: 'News event',
    }),
    toPage(
      owner,
      spaceId,
      makeLocalRelation({
        spaceId,
        typeId: TEMPLATE_ONTOLOGY.TOPICS_PROPERTY_ID,
        typeName: 'Topics',
        fromId: eventId,
        fromName: title,
        toId: owner.entityId,
        toName: owner.entityName,
      })
    ),
  ];

  return { entityId: eventId, name: title, values, relations };
}

export function buildQuoteEdits(owner: TemplateAddOwner, draft: QuoteDraft, spaceId: string): TemplateAddEdits | null {
  const text = draft.text.trim();
  if (!text) return null;

  const quoteId = ID.createEntityId();
  const value = (propertyId: string, propertyName: string, dataType: DataType, v: string) =>
    makeLocalValue({ spaceId, entityId: quoteId, entityName: text, propertyId, propertyName, dataType, value: v });

  const values = [value(SystemIds.NAME_PROPERTY, 'Name', 'TEXT', text)];
  const attribution = [draft.speaker?.trim(), draft.location?.trim()].filter(Boolean).join(', ');
  if (attribution) values.push(value(SystemIds.DESCRIPTION_PROPERTY, 'Description', 'TEXT', attribution));

  const relations = [
    makeLocalRelation({
      spaceId,
      typeId: SystemIds.TYPES_PROPERTY,
      typeName: 'Types',
      fromId: quoteId,
      fromName: text,
      toId: TEMPLATE_ONTOLOGY.QUOTE_TYPE_ID,
      toName: 'Quote',
    }),
    owner.ownerKind === 'episode'
      ? {
          ...makeLocalRelation({
            spaceId,
            typeId: TEMPLATE_ONTOLOGY.QUOTES_PROPERTY_ID,
            typeName: 'Quotes',
            fromId: owner.entityId,
            fromName: owner.entityName,
            toId: quoteId,
            toName: text,
          }),
          toSpaceId: spaceId,
        }
      : toPage(
          owner,
          spaceId,
          makeLocalRelation({
            spaceId,
            typeId: TEMPLATE_ONTOLOGY.SOURCES_PROPERTY_ID,
            typeName: 'Sources',
            fromId: quoteId,
            fromName: text,
            toId: owner.entityId,
            toName: owner.entityName,
          })
        ),
  ];

  return { entityId: quoteId, name: text, values, relations };
}

/** The relation that makes a source one of the section's rows. */
function buildSourceLink(link: IngestionLink, source: SourceMatch, spaceId: string): Relation {
  const { from, to } = ingestionLinkEnds(link, source);
  const relation = makeLocalRelation({
    spaceId,
    typeId: link.propertyId,
    typeName: link.propertyName,
    fromId: from.id,
    fromName: from.name,
    toId: to.id,
    toName: to.name,
  });
  return link.direction === 'target-to-source'
    ? { ...relation, toSpaceId: source.spaceId }
    : toPage({ spaceId: link.targetSpaceId }, spaceId, relation);
}

/** A source already in the graph: only the link to the page is published. */
export function buildExistingSourceEdits(link: IngestionLink, source: SourceMatch, spaceId: string): TemplateAddEdits {
  return {
    entityId: source.id,
    entitySpaceId: source.spaceId,
    name: source.name,
    values: [],
    relations: [buildSourceLink(link, source, spaceId)],
  };
}

/** A new source: a Tweet for an X post, otherwise an Article, and its link to the page. */
export function buildSourceEdits(
  draft: SourceDraft,
  { preview, publisher }: { preview: SourcePreview | null; publisher: SourceMatch | null },
  spaceId: string
): TemplateAddEdits {
  const entityId = draft.entityId;
  const name = preview?.title?.trim() || sourceHostname(draft.url);
  const value = (propertyId: string, propertyName: string, dataType: DataType, v: string) =>
    makeLocalValue({ spaceId, entityId, entityName: name, propertyId, propertyName, dataType, value: v });
  const type = parseXPostUrl(draft.url)
    ? { id: TEMPLATE_ONTOLOGY.TWEET_TYPE_ID, name: 'Tweet' }
    : { id: TEMPLATE_ONTOLOGY.ARTICLE_TYPE_ID, name: 'Article' };

  const values = [
    value(SystemIds.NAME_PROPERTY, 'Name', 'TEXT', name),
    value(TEMPLATE_ONTOLOGY.WEB_URL_PROPERTY_ID, 'Web URL', 'TEXT', draft.url),
  ];
  const publishedAt = preview?.publishedAt ? toStoredDate(preview.publishedAt) : null;
  if (publishedAt) {
    values.push(value(TEMPLATE_ONTOLOGY.PUBLISH_DATE_PROPERTY_ID, 'Publish datetime', 'DATETIME', publishedAt));
  }

  const relations = [
    makeLocalRelation({
      spaceId,
      typeId: SystemIds.TYPES_PROPERTY,
      typeName: 'Types',
      fromId: entityId,
      fromName: name,
      toId: type.id,
      toName: type.name,
    }),
  ];
  if (publisher) {
    relations.push({
      ...makeLocalRelation({
        spaceId,
        typeId: TEMPLATE_ONTOLOGY.PUBLISHER_PROPERTY_ID,
        typeName: 'Publisher',
        fromId: entityId,
        fromName: name,
        toId: publisher.id,
        toName: publisher.name,
      }),
      toSpaceId: publisher.spaceId,
    });
  }
  relations.push(buildSourceLink(draft.link, { id: entityId, name, spaceId }, spaceId));
  return { entityId, name, values, relations };
}

/** Edits for an add whose form holds everything it needs. A source also reads its page (`prepareSource`). */
export function buildTemplateAddEdits(
  owner: TemplateAddOwner,
  action: Exclude<TemplateAddAction, { kind: 'source' }>,
  spaceId: string
): TemplateAddEdits | null {
  switch (action.kind) {
    case 'claim':
      return buildClaimEdits(owner, action.draft, spaceId);
    case 'event':
      return buildEventEdits(owner, action.draft, spaceId);
    case 'quote':
      return buildQuoteEdits(owner, action.draft, spaceId);
  }
}
