import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { describe, expect, it } from 'vitest';

import type { Value } from '~/core/types';

import { EXPLAINER_TYPE_ID, MARKDOC_SOURCE_PROPERTY_ID } from './ontology';
import { explainerCardHref, explainerMetadata, explainerSourceOf } from './share-card';

const SPACE = '41e851610e13a19441c4d980f2f2ce6b';
const OTHER_SPACE = 'b33584b4cf35f2e2a29d99f57cb4b526';
const ENTITY = '11111111111111111111111111111111';

const source = (value: string, spaceId = SPACE) =>
  ({
    id: `v-${spaceId}`,
    entity: { id: ENTITY, name: null },
    property: { id: MARKDOC_SOURCE_PROPERTY_ID, name: null, dataType: 'TEXT' },
    spaceId,
    value,
  }) as Value;

const explainer = (values: Value[], name: string | null = 'Entity name') => ({
  name,
  types: [{ id: EXPLAINER_TYPE_ID }],
  values,
});

describe('explainerMetadata', () => {
  it('gives an Explainer its front matter title, description and card', () => {
    const meta = explainerMetadata({
      entity: explainer([source('---\ntitle: OpenAI vs Google\ndescription: Two labs compared.\n---\n')]),
      entityId: ENTITY,
      spaceId: SPACE,
      origin: 'https://preview.vercel.app',
    })!;
    const card = `https://preview.vercel.app/space/${SPACE}/${ENTITY}/explainer-card?v=1`;
    expect(meta.title).toBe('OpenAI vs Google');
    expect(meta.description).toBe('Two labs compared.');
    expect(meta.openGraph).toMatchObject({
      title: 'OpenAI vs Google',
      images: [{ url: card, width: 1200, height: 630 }],
    });
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', images: [card] });
  });

  it('falls back to the entity name, and to a relative card URL without an origin', () => {
    const meta = explainerMetadata({ entity: explainer([]), entityId: ENTITY, spaceId: SPACE, origin: null })!;
    expect(meta.title).toBe('Entity name');
    expect(meta.description).toBeUndefined();
    expect(meta.twitter).toMatchObject({ images: [explainerCardHref({ entityId: ENTITY, spaceId: SPACE })] });
  });

  it('leaves every other type alone', () => {
    const topic = { name: 'Topic', types: [{ id: SystemIds.SCHEMA_TYPE }], values: [] };
    expect(explainerMetadata({ entity: topic, entityId: ENTITY, spaceId: SPACE, origin: null })).toBeNull();
    expect(explainerMetadata({ entity: null, entityId: ENTITY, spaceId: SPACE, origin: null })).toBeNull();
  });
});

describe('explainerSourceOf', () => {
  it('prefers the linked space, else any space', () => {
    const values = [source('other', OTHER_SPACE), source('here')];
    expect(explainerSourceOf(values, SPACE)).toBe('here');
    expect(explainerSourceOf([source('other', OTHER_SPACE)], SPACE)).toBe('other');
    expect(explainerSourceOf([], SPACE)).toBeNull();
  });
});
