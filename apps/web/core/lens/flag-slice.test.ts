import { describe, expect, it } from 'vitest';

import type { Entity, Relation, Value } from '~/core/types';

import { flagCandidateSpaceIds, readFlagSlice } from './flag-slice';
import {
  COMMENT_TYPE_ID,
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

const FLAG = '11111111111111111111111111111111';
const CLAIM = '44444444444444444444444444444444';
const AUTHOR = '66666666666666666666666666666666';
const OTHER = '77777777777777777777777777777777';
const DAO = '99999999999999999999999999999999';
const PERSONAL = new Set([AUTHOR, OTHER]);
const URL = 'https://news.example.com/story?id=7';

const value = (property: string, text: string, spaceId = AUTHOR): Value => ({
  id: `${property}:${spaceId}:${text}`,
  entity: { id: FLAG, name: null },
  property: { id: property, name: null, dataType: 'TEXT' } as Value['property'],
  value: text,
  spaceId,
});

const relation = (type: string, to: string, spaceId = AUTHOR): Relation =>
  ({
    id: `${type}:${to}:${spaceId}`,
    entityId: `${type}:${to}:${spaceId}:entity`,
    type: { id: type, name: null },
    fromEntity: { id: FLAG, name: null },
    toEntity: { id: to, name: null, value: to },
    renderableType: 'RELATION',
    spaceId,
  }) as Relation;

function flagValues(spaceId = AUTHOR): Value[] {
  return [
    value(MARKDOWN_CONTENT_PROPERTY_ID, 'The figure is for 2019.', spaceId),
    value(WEB_URL_PROPERTY_ID, URL, spaceId),
    value(QUOTE_PROPERTY_ID, 'wages rose 10%', spaceId),
    value(PAGE_TITLE_PROPERTY_ID, 'Wages rose last year', spaceId),
  ];
}

function flagRelations(spaceId = AUTHOR): Relation[] {
  return [
    relation(TYPES_PROPERTY_ID, COMMENT_TYPE_ID, spaceId),
    relation(REPLY_TO_PROPERTY_ID, CLAIM, spaceId),
    relation(STANCE_PROPERTY_ID, STANCE_ENTITY_IDS.Dispute, spaceId),
  ];
}

function flag({ values = flagValues(), relations = flagRelations(), ...rest }: Partial<Entity> = {}): Entity {
  return {
    id: FLAG,
    name: 'The figure is for 2019.',
    description: null,
    spaces: [DAO, AUTHOR],
    types: [],
    values,
    relations,
    ...rest,
  };
}

const without = <T extends { property?: { id: string }; type?: { id: string } }>(list: T[], id: string) =>
  list.filter(item => (item.property?.id ?? item.type?.id) !== id);

describe('readFlagSlice', () => {
  it('reads the flag from the space of its Web URL, not the entity’s first space', () => {
    expect(readFlagSlice(flag(), PERSONAL, CLAIM)).toEqual({
      spaceId: AUTHOR,
      note: 'The figure is for 2019.',
      quote: 'wages rose 10%',
      url: URL,
      pageTitle: 'Wages rose last year',
      stance: 'Dispute',
    });
  });

  it('reads the Context stance', () => {
    const relations = [
      ...without(flagRelations(), STANCE_PROPERTY_ID),
      relation(STANCE_PROPERTY_ID, STANCE_ENTITY_IDS.Context),
    ];
    expect(readFlagSlice(flag({ relations }), PERSONAL, CLAIM)?.stance).toBe('Context');
  });

  it('matches ids however they are spelled', () => {
    const dashed = (id: string) =>
      `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`.toUpperCase();
    const relations = flagRelations().map(r => ({ ...r, spaceId: dashed(AUTHOR) }));
    const values = flagValues().map(v => ({ ...v, spaceId: dashed(AUTHOR) }));
    expect(readFlagSlice(flag({ values, relations }), PERSONAL, dashed(CLAIM))?.spaceId).toBe(AUTHOR);
  });

  it('has no page title when there is none', () => {
    const values = without(flagValues(), PAGE_TITLE_PROPERTY_ID);
    expect(readFlagSlice(flag({ values }), PERSONAL, CLAIM)?.pageTitle).toBeNull();
  });

  it('is not a flag in a space that is not personal', () => {
    expect(readFlagSlice(flag({ values: flagValues(DAO), relations: flagRelations(DAO) }), PERSONAL, CLAIM)).toBeNull();
  });

  it('ignores pieces written from another space', () => {
    // Only the Web URL is in the author's space; everything else is someone else's.
    const values = [value(WEB_URL_PROPERTY_ID, URL), ...without(flagValues(OTHER), WEB_URL_PROPERTY_ID)];
    expect(readFlagSlice(flag({ values, relations: flagRelations(OTHER) }), PERSONAL, CLAIM)).toBeNull();
  });

  it('is not a flag when its Reply to the thread’s target lives in another space', () => {
    const relations = [...without(flagRelations(), REPLY_TO_PROPERTY_ID), relation(REPLY_TO_PROPERTY_ID, CLAIM, OTHER)];
    expect(readFlagSlice(flag({ relations }), PERSONAL, CLAIM)).toBeNull();
  });

  it('is not a flag in a thread it does not reply to', () => {
    expect(readFlagSlice(flag(), PERSONAL, '55555555555555555555555555555555')).toBeNull();
  });

  it.each([
    [
      'a second stance',
      () => flag({ relations: [...flagRelations(), relation(STANCE_PROPERTY_ID, STANCE_ENTITY_IDS.Context)] }),
    ],
    ['no stance', () => flag({ relations: without(flagRelations(), STANCE_PROPERTY_ID) })],
    [
      'a stance that is neither Context nor Dispute',
      () => flag({ relations: [...without(flagRelations(), STANCE_PROPERTY_ID), relation(STANCE_PROPERTY_ID, CLAIM)] }),
    ],
    ['a second quote', () => flag({ values: [...flagValues(), value(QUOTE_PROPERTY_ID, 'another')] })],
    [
      'a blank quote',
      () => flag({ values: [...without(flagValues(), QUOTE_PROPERTY_ID), value(QUOTE_PROPERTY_ID, '  ')] }),
    ],
    ['a second Web URL', () => flag({ values: [...flagValues(), value(WEB_URL_PROPERTY_ID, `${URL}&b=1`)] })],
    ['a second page title', () => flag({ values: [...flagValues(), value(PAGE_TITLE_PROPERTY_ID, 'Other')] })],
    [
      'a second Reply to the target',
      () => flag({ relations: [...flagRelations(), { ...relation(REPLY_TO_PROPERTY_ID, CLAIM), id: 'dup' }] }),
    ],
    ['no Comment type', () => flag({ relations: without(flagRelations(), TYPES_PROPERTY_ID) })],
    [
      'a Web URL that is not normalised',
      () =>
        flag({
          values: [...without(flagValues(), WEB_URL_PROPERTY_ID), value(WEB_URL_PROPERTY_ID, `${URL}&utm_source=x`)],
        }),
    ],
    [
      'a javascript: Web URL',
      () =>
        flag({
          values: [...without(flagValues(), WEB_URL_PROPERTY_ID), value(WEB_URL_PROPERTY_ID, 'javascript:alert(1)')],
        }),
    ],
    [
      'a quote over the limit',
      () =>
        flag({ values: [...without(flagValues(), QUOTE_PROPERTY_ID), value(QUOTE_PROPERTY_ID, 'a'.repeat(5_001))] }),
    ],
    ['a capped value list', () => flag({ valuesComplete: false })],
    ['a capped relation list', () => flag({ relationsComplete: false })],
  ])('is not a flag with %s', (_, build) => expect(readFlagSlice(build(), PERSONAL, CLAIM)).toBeNull());

  it('keeps the author’s note when another space adds one', () => {
    const values = [value(MARKDOWN_CONTENT_PROPERTY_ID, 'Someone else’s words', OTHER), ...flagValues()];
    expect(readFlagSlice(flag({ values }), PERSONAL, CLAIM)?.note).toBe('The figure is for 2019.');
  });

  it.each([
    ['a second note', () => [...flagValues(), value(MARKDOWN_CONTENT_PROPERTY_ID, 'Another note')]],
    ['no note', () => without(flagValues(), MARKDOWN_CONTENT_PROPERTY_ID)],
  ])('is not a flag with %s in its space', (_, values) =>
    expect(readFlagSlice(flag({ values: values() }), PERSONAL, CLAIM)).toBeNull()
  );

  it('is not a flag with a second Reply to in its space, even to another entity', () => {
    const relations = [...flagRelations(), relation(REPLY_TO_PROPERTY_ID, '55555555555555555555555555555555')];
    expect(readFlagSlice(flag({ relations }), PERSONAL, CLAIM)).toBeNull();
  });

  it.each([TEXT_BEFORE_PROPERTY_ID, TEXT_AFTER_PROPERTY_ID, TEXT_ANCHOR_PROPERTY_ID])(
    'is not a flag with anchor part %s twice',
    property => {
      const values = [...flagValues(), value(property, 'a'), value(property, 'b')];
      expect(readFlagSlice(flag({ values }), PERSONAL, CLAIM)).toBeNull();
      // Once is fine.
      expect(readFlagSlice(flag({ values: [...flagValues(), value(property, 'a')] }), PERSONAL, CLAIM)).not.toBeNull();
    }
  );

  it('is not a flag with a second Types relation in its space', () => {
    const relations = [...flagRelations(), relation(TYPES_PROPERTY_ID, '55555555555555555555555555555555')];
    expect(readFlagSlice(flag({ relations }), PERSONAL, CLAIM)).toBeNull();
  });

  // The extension's limits (geo-lens src/flags/lookup.ts): over any of them, it drops the flag.
  const replaced = (property: string, text: string) => [...without(flagValues(), property), value(property, text)];
  it.each([
    ['a note', MARKDOWN_CONTENT_PROPERTY_ID, 2_000],
    ['a Text before', TEXT_BEFORE_PROPERTY_ID, 1_000],
    ['a Text after', TEXT_AFTER_PROPERTY_ID, 1_000],
    ['a Text anchor', TEXT_ANCHOR_PROPERTY_ID, 20_000],
    ['a page title', PAGE_TITLE_PROPERTY_ID, 1_000],
    ['a quote', QUOTE_PROPERTY_ID, 5_000],
  ])('takes %s at its limit, and is not a flag over it', (_, property, max) => {
    expect(readFlagSlice(flag({ values: replaced(property, 'a'.repeat(max)) }), PERSONAL, CLAIM)).not.toBeNull();
    expect(readFlagSlice(flag({ values: replaced(property, 'a'.repeat(max + 1)) }), PERSONAL, CLAIM)).toBeNull();
  });

  it('is not a flag with more than 20 sources', () => {
    const sources = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...relation(SOURCES_PROPERTY_ID, i.toString(16).padStart(32, '0')),
      }));
    expect(readFlagSlice(flag({ relations: [...flagRelations(), ...sources(20)] }), PERSONAL, CLAIM)).not.toBeNull();
    expect(readFlagSlice(flag({ relations: [...flagRelations(), ...sources(21)] }), PERSONAL, CLAIM)).toBeNull();
  });

  it('is not a flag when two personal spaces each hold a whole slice', () => {
    const entity = flag({
      values: [...flagValues(), ...flagValues(OTHER)],
      relations: [...flagRelations(), ...flagRelations(OTHER)],
    });
    expect(readFlagSlice(entity, PERSONAL, CLAIM)).toBeNull();
  });

  it('reads the one whole slice when another space only adds a Web URL', () => {
    const entity = flag({ values: [...flagValues(), value(WEB_URL_PROPERTY_ID, URL, OTHER)] });
    expect(readFlagSlice(entity, PERSONAL, CLAIM)?.spaceId).toBe(AUTHOR);
  });
});

describe('flagCandidateSpaceIds', () => {
  it('lists the Web URL spaces of comments with a Stance relation only', () => {
    const plain = flag({ values: flagValues(OTHER), relations: without(flagRelations(OTHER), STANCE_PROPERTY_ID) });
    expect(flagCandidateSpaceIds([flag(), plain])).toEqual([AUTHOR]);
  });
});
