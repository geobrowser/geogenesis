import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { describe, expect, it } from 'vitest';

import type { SerializedOp } from '~/core/chat/inject-types';

import type { TemplateAddOwner, TemplateOwnerKind } from '../adapters/template-add-edits';
import { TEMPLATE_ONTOLOGY as T } from '../ontology';
import { buildFoundClaimsEdits } from './claim-edits';
import { extractClaims } from './extract-claims';

const id = (n: number) => n.toString(16).padStart(32, '0');
const PAGE = id(1);
const SOURCE = id(2);
const PAGE_SPACE = id(3);
const PERSONAL = id(4);
const STORY = id(10);
const OURS = id(11);
const SIBLING = id(12);
const CLAIM_A = id(20);
const CLAIM_B = id(21);
const CLAIM_SIBLING = id(22);
const STRANGER = id(30);
const EXISTING_TOPIC = id(31);
const NEW_TOPIC = id(32);
const URL_ = 'https://news.example/a';

const text = (property: string, value: string) => ({ property, value: { type: 'text' as const, value } });
let next = 1000;
const rel = (from: string, relationType: string, to: string, extra = {}): SerializedOp => ({
  type: 'createRelation',
  id: id(next++),
  from,
  relationType,
  to,
  ...extra,
});
const entity = (eid: string, name: string, type: string, ...values: ReturnType<typeof text>[]): SerializedOp[] => [
  { type: 'createEntity', id: eid, values: [text(SystemIds.NAME_PROPERTY, name), ...values] },
  rel(eid, SystemIds.TYPES_PROPERTY, type),
];

function story(articleUrl = URL_): SerializedOp[] {
  return [
    ...entity(STORY, 'A story', T.NEWS_STORY_TYPE_ID),
    ...entity(OURS, 'Ours', T.ARTICLE_TYPE_ID, text(T.WEB_URL_PROPERTY_ID, articleUrl)),
    ...entity(SIBLING, 'Other outlet', T.ARTICLE_TYPE_ID, text(T.WEB_URL_PROPERTY_ID, 'https://other.example/b')),
    ...entity(NEW_TOPIC, 'New topic', T.TOPIC_TYPE_ID),
    ...entity(CLAIM_A, ' Claim A ', T.CLAIM_TYPE_ID, text(SystemIds.DESCRIPTION_PROPERTY, 'Why')),
    {
      type: 'updateEntity',
      id: CLAIM_A,
      set: [{ property: T.CLAIM_IS_FACTUAL_PROPERTY_ID, value: { type: 'boolean', value: true } }],
      unset: [],
    },
    ...entity(CLAIM_B, 'Claim B', T.CLAIM_TYPE_ID),
    ...entity(CLAIM_SIBLING, 'Only elsewhere', T.CLAIM_TYPE_ID),
    rel(CLAIM_A, T.SOURCES_PROPERTY_ID, OURS),
    rel(CLAIM_A, T.SOURCES_PROPERTY_ID, SIBLING),
    rel(CLAIM_SIBLING, T.SOURCES_PROPERTY_ID, SIBLING),
    rel(CLAIM_A, T.TOPICS_PROPERTY_ID, EXISTING_TOPIC, { toSpace: PAGE_SPACE }),
    rel(CLAIM_A, T.TOPICS_PROPERTY_ID, NEW_TOPIC),
    rel(CLAIM_A, T.TOPICS_PROPERTY_ID, PAGE),
    rel(STORY, T.NOTABLE_CLAIMS_PROPERTY_ID, CLAIM_A),
    rel(STRANGER, T.NOTABLE_CLAIMS_PROPERTY_ID, CLAIM_B),
    { type: 'updateEntity', id: STRANGER, set: [text(SystemIds.NAME_PROPERTY, 'Renamed')], unset: [] },
    { type: 'deleteEntity', id: STRANGER },
  ];
}
const extract = (ops = story()) => extractClaims(ops, { url: URL_, pageId: PAGE, sourceId: SOURCE });

describe('extractClaims', () => {
  it('takes the claims drawn from this source and nothing else of the story', () => {
    expect(extract().map(claim => [claim.name, claim.kind, claim.description])).toEqual([
      ['Claim A', 'fact', 'Why'],
      ['Claim B', undefined, undefined],
    ]);
  });

  it('mints fresh ids, so a claim can never write to an entity that exists', () => {
    const ids = new Set(story().flatMap(op => ('id' in op ? [op.id] : [])));
    for (const claim of extract()) {
      for (const minted of [claim.id, claim.typeLink.id, claim.pageLink.id, claim.sourceLink.id]) {
        expect(ids.has(minted)).toBe(false);
      }
    }
  });

  it('keeps relations only to entities that exist already, and leaves the page and sources to the edit', () => {
    expect(extract()[0]!.relations).toMatchObject([
      { typeId: T.TOPICS_PROPERTY_ID, toId: EXISTING_TOPIC, toSpaceId: PAGE_SPACE },
    ]);
  });

  it('an enrich, which creates no story or article of ours, still yields its new claims', () => {
    const enrich = story().filter(
      op => !('id' in op && [STORY, OURS].includes(op.id)) && !(op.type === 'createRelation' && op.from === OURS)
    );
    expect(extract(enrich).map(claim => claim.name)).toEqual(['Claim A', 'Claim B']);
  });

  it("takes an article on the link's own site as ours when none has its exact link", () => {
    expect(extract(story('https://news.example/canonical/a')).map(claim => claim.name)).toEqual(['Claim A', 'Claim B']);
  });

  it('an existing claim that is only updated is not found', () => {
    const ops: SerializedOp[] = [
      { type: 'updateEntity', id: STRANGER, set: [text(SystemIds.NAME_PROPERTY, 'Theirs')], unset: [] },
      rel(STRANGER, SystemIds.TYPES_PROPERTY, T.CLAIM_TYPE_ID),
    ];
    expect(extract(ops)).toEqual([]);
  });
});

describe('buildFoundClaimsEdits', () => {
  const owner = (ownerKind: TemplateOwnerKind): TemplateAddOwner => ({
    entityId: PAGE,
    entityName: 'Page',
    ownerKind,
    spaceId: PAGE_SPACE,
  });
  const source = { id: SOURCE, name: 'Ours', spaceId: PAGE_SPACE };
  const build = (ownerKind: TemplateOwnerKind, spaceId: string, claims = extract()) =>
    buildFoundClaimsEdits({ claims, source, owner: owner(ownerKind), spaceId });

  it.each([
    ['topic', T.TOPICS_PROPERTY_ID, false],
    ['claim', T.SUBCLAIMS_PROPERTY_ID, true],
    ['event', T.RELATED_CLAIMS_PROPERTY_ID, true],
    ['news-story', T.RELATED_CLAIMS_PROPERTY_ID, true],
    ['post', T.RELATED_CLAIMS_PROPERTY_ID, true],
  ] as const)('links each claim to a %s page the way its Claims section reads', (kind, property, fromPage) => {
    const claims = extract();
    const { relations } = build(kind, PERSONAL, claims)!;
    for (const claim of claims) {
      const link = relations.find(({ id: relationId }) => relationId === claim.pageLink.id)!;
      expect(link.type.id).toBe(property);
      expect([link.fromEntity.id, link.toEntity.id]).toEqual(fromPage ? [PAGE, claim.id] : [claim.id, PAGE]);
      expect(link.toSpaceId).toBe(fromPage ? PERSONAL : PAGE_SPACE);
    }
  });

  it('links each claim to the source, naming its space only from another one', () => {
    const links = (spaceId: string) =>
      build('topic', spaceId)!.relations.filter(r => r.type.id === T.SOURCES_PROPERTY_ID);
    expect(links(PERSONAL).map(r => [r.toEntity.id, r.toSpaceId])).toEqual([
      [SOURCE, PAGE_SPACE],
      [SOURCE, PAGE_SPACE],
    ]);
    expect(links(PAGE_SPACE).every(r => r.toSpaceId === undefined)).toBe(true);
  });

  it('writes only the ticked claims, only on the new claims or from the page, all into one space', () => {
    const [first] = extract();
    const edits = build('claim', PERSONAL, [first!])!;
    expect(edits.entityIds).toEqual([first!.id]);
    expect(edits.values.every(v => v.entity.id === first!.id && v.spaceId === PERSONAL)).toBe(true);
    expect(edits.relations.every(r => r.spaceId === PERSONAL)).toBe(true);
    expect(new Set(edits.relations.map(r => r.fromEntity.id))).toEqual(new Set([first!.id, PAGE]));
    expect(edits.relations.map(r => r.toEntity.id)).not.toContain(SIBLING);
  });

  it('building again writes the same ids', () => {
    const claims = extract();
    const ids = () => build('topic', PERSONAL, claims)!.relations.map(r => [r.id, r.entityId]);
    expect(ids()).toEqual(ids());
  });

  it('nothing ticked is no edit', () => expect(build('topic', PERSONAL, [])).toBeNull());
});
