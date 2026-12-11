// Golden cases from the extension: geo-lens tests/fixtures/flag-slices.json (commit ea7b0f5), copied verbatim.
import { describe, expect, it } from 'vitest';

import type { Entity, Relation, Value } from '~/core/types';

import fixture from './fixtures/flag-slices.json';
import { readFlagSlice } from './flag-slice';
import {
  COMMENT_TYPE_ID,
  MARKDOWN_CONTENT_PROPERTY_ID,
  PAGE_TITLE_PROPERTY_ID,
  QUOTE_PROPERTY_ID,
  REPLY_TO_PROPERTY_ID,
  STANCE_ENTITY_IDS,
  STANCE_PROPERTY_ID,
  TEXT_AFTER_PROPERTY_ID,
  TEXT_ANCHOR_PROPERTY_ID,
  TEXT_BEFORE_PROPERTY_ID,
  TYPES_PROPERTY_ID,
  WEB_URL_PROPERTY_ID,
} from './ontology';

type FixtureCase = {
  name: string;
  daoSpace?: string;
  entity: {
    id: string;
    values: { spaceId: string; propertyId: string; text: string }[];
    relations: { spaceId: string; typeId: string; toEntityId: string; toSpaceId: string | null }[];
  };
  geoWeb: { spaceId: string; stance: string; quote: string; note: string } | null;
};

function toEntity({ id, values, relations }: FixtureCase['entity']): Entity {
  return {
    id,
    name: null,
    description: null,
    spaces: [...new Set(values.map(v => v.spaceId))],
    types: [],
    values: values.map((v, i): Value => ({
      id: `${id}:v${i}`,
      entity: { id, name: null },
      property: { id: v.propertyId, name: null, dataType: 'TEXT' } as Value['property'],
      value: v.text,
      spaceId: v.spaceId,
    })),
    relations: relations.map(
      (r, i) =>
        ({
          id: `${id}:r${i}`,
          entityId: `${id}:r${i}:entity`,
          type: { id: r.typeId, name: null },
          fromEntity: { id, name: null },
          toEntity: { id: r.toEntityId, name: null, value: r.toEntityId },
          renderableType: 'RELATION',
          spaceId: r.spaceId,
          ...(r.toSpaceId ? { toSpaceId: r.toSpaceId } : {}),
        }) as Relation
    ),
  };
}

describe('flag-slices.json', () => {
  it('uses the ids in ontology.ts', () => {
    expect(fixture.ids).toEqual({
      comment: COMMENT_TYPE_ID,
      markdown: MARKDOWN_CONTENT_PROPERTY_ID,
      replyTo: REPLY_TO_PROPERTY_ID,
      types: TYPES_PROPERTY_ID,
      webURL: WEB_URL_PROPERTY_ID,
      quote: QUOTE_PROPERTY_ID,
      textBefore: TEXT_BEFORE_PROPERTY_ID,
      textAfter: TEXT_AFTER_PROPERTY_ID,
      pageTitle: PAGE_TITLE_PROPERTY_ID,
      textAnchor: TEXT_ANCHOR_PROPERTY_ID,
      stance: STANCE_PROPERTY_ID,
      context: STANCE_ENTITY_IDS.Context,
      dispute: STANCE_ENTITY_IDS.Dispute,
    });
  });

  it.each((fixture.cases as FixtureCase[]).map(c => [c.name, c] as const))('%s', (_, c) => {
    const personal = new Set(fixture.personalSpaces.filter(space => space !== c.daoSpace));
    const slice = readFlagSlice(toEntity(c.entity), personal, fixture.target);
    expect(slice && { spaceId: slice.spaceId, stance: slice.stance, quote: slice.quote, note: slice.note }).toEqual(
      c.geoWeb
    );
  });
});
