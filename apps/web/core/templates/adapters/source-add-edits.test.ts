import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { describe, expect, it } from 'vitest';

import { TEMPLATE_ONTOLOGY as T } from '../ontology';
import { type TemplateAddOwner, buildExistingSourceEdits, buildSourceEdits } from './template-add-edits';

const PAGE = 'a'.repeat(32);
const PAGE_SPACE = 'b'.repeat(32);
const MINE = 'e'.repeat(32);
const ID_NEW = 'c'.repeat(32);
const url = 'https://www.reuters.com/a';
const owner = (ownerKind: TemplateAddOwner['ownerKind']): TemplateAddOwner => ({
  entityId: PAGE,
  entityName: 'Gaza',
  ownerKind,
  spaceId: PAGE_SPACE,
});
const draft = { url, entityId: ID_NEW };
const preview = { title: 'Aid resumes', siteName: 'Reuters', publishedAt: '2026-07-30T17:01:16.000Z' };
const publisher = { id: 'd'.repeat(32), name: 'Reuters', spaceId: 'f'.repeat(32) };
const none = { preview: null, publisher: null };

describe('buildSourceEdits', () => {
  it('writes an Article with its name, link, date, publisher and one link from the page', () => {
    const edits = buildSourceEdits(owner('claim'), draft, { preview, publisher }, MINE);
    expect(edits.values.map(v => [v.property.id, v.property.dataType, v.value])).toEqual([
      [SystemIds.NAME_PROPERTY, 'TEXT', 'Aid resumes'],
      [T.WEB_URL_PROPERTY_ID, 'TEXT', url],
      [T.PUBLISH_DATE_PROPERTY_ID, 'DATETIME', preview.publishedAt],
    ]);
    expect(edits.relations.map(r => [r.type.id, r.fromEntity.id, r.toEntity.id, r.toSpaceId])).toEqual([
      [SystemIds.TYPES_PROPERTY, ID_NEW, T.ARTICLE_TYPE_ID, undefined],
      [T.PUBLISHER_PROPERTY_ID, ID_NEW, publisher.id, publisher.spaceId],
      [T.SOURCES_PROPERTY_ID, PAGE, ID_NEW, MINE],
    ]);
    expect([...edits.values, ...edits.relations].every(edit => edit.spaceId === MINE)).toBe(true);
  });

  it("on a Topic, the source points at the topic, naming the topic's space from a personal one", () => {
    const link = (space: string) => buildSourceEdits(owner('topic'), draft, none, space).relations.at(-1)!;
    expect(link(MINE)).toMatchObject({
      type: { id: T.TOPICS_PROPERTY_ID },
      fromEntity: { id: ID_NEW },
      toEntity: { id: PAGE },
      toSpaceId: PAGE_SPACE,
    });
    expect(link(PAGE_SPACE).toSpaceId).toBeUndefined();
  });

  it.each(['event', 'news-story', 'post', 'claim'] as const)('on a %s, the page points at the source', kind =>
    expect(buildSourceEdits(owner(kind), draft, none, MINE).relations.at(-1)).toMatchObject({
      type: { id: T.SOURCES_PROPERTY_ID },
      fromEntity: { id: PAGE },
      toEntity: { id: ID_NEW },
    })
  );

  it('a page that could not be read is named by its hostname, with no date or publisher', () => {
    const edits = buildSourceEdits(owner('claim'), draft, none, MINE);
    expect(edits.name).toBe('reuters.com');
    expect(edits.values).toHaveLength(2);
    expect(edits.relations).toHaveLength(2);
  });

  it('an X post is a Tweet', () => {
    const edits = buildSourceEdits(owner('claim'), { ...draft, url: 'https://x.com/bob/status/1' }, none, MINE);
    expect(edits.relations[0]!.toEntity.id).toBe(T.TWEET_TYPE_ID);
  });
});

it('buildExistingSourceEdits publishes only the link, into the space the source lives in', () => {
  const edits = buildExistingSourceEdits(owner('event'), publisher, MINE);
  expect(edits).toMatchObject({ entityId: publisher.id, entitySpaceId: publisher.spaceId, values: [] });
  expect(edits.relations).toHaveLength(1);
  expect(edits.relations[0]).toMatchObject({ spaceId: MINE, toSpaceId: publisher.spaceId });
});
