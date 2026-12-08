// @vitest-environment node
import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { describe, expect, it } from 'vitest';

import { geodbCodec } from '~/core/relay/geodb';

import type { TravelTripItem } from '../trip-model';
import {
  TRIP_GRAPH,
  type TripEditContext,
  TripEditInvalid,
  createTripEdit,
  deleteTripEdit,
  parseTripDetails,
  positionKey,
  renameTripEdit,
  setTripItemsEdit,
  statementId,
} from './trip-graph';

const ctx: TripEditContext = {
  branch: '7d1e6c2b9a5f4e3d8c7b6a5f4e3d2c1b',
  author: '3b2a1c9d8e7f4a6b9c5d4e3f2a1b0c9d',
  key: 'c4d5e6f7a8b94c0d9e1f2a3b4c5d6e7f',
};
const TRIP = '9a8b7c6d5e4f4a3b8c2d1e0f9a8b7c6d';

function item(id: string, name: string): TravelTripItem {
  return {
    id,
    spaceId: '175df800eba94814a18942ac6cfa95bb',
    name,
    kind: 'restaurant',
    category: 'restaurant',
    imageUrl: null,
    country: 'Japan',
    cityName: 'Tokyo',
    neighborhood: null,
    coordinates: { lat: 35.6, lon: 139.7 },
    priceTier: '$$$$',
    michelinStars: 3,
    bestTimeToVisit: null,
    addedAt: '2026-12-08T00:00:00.000Z',
  };
}
const JIRO = item('b5250bbb4a0e4e64adec68a71b29fb32', 'Sukiyabashi Jiro');
const NARISAWA = item('a1b2c3d4e5f64a7b8c9d0e1f2a3b4c5d', 'Narisawa');

describe('trip edit encoding', () => {
  it('uses Geo’s collection item relation and Tables’ Collection class', () => {
    expect(TRIP_GRAPH.collectionItem).toBe('a99f9ce12ffa4dac8c61f6310d46064a');
    expect(TRIP_GRAPH.collectionItem).toBe(SystemIds.COLLECTION_ITEM_RELATION_TYPE);
    expect(TRIP_GRAPH.collectionClass).toBe('538b160aa4b74a56b0b00318ecd737b5');
    expect(TRIP_GRAPH.name).toBe('a126ca530c8e48d5b88882c734c38935');
  });

  it('creates a typed, named trip with its first place', () => {
    const edit = createTripEdit(ctx, {
      tripId: TRIP,
      name: '  Tokyo  ',
      items: [JIRO],
      now: '2026-12-08T00:00:00.000Z',
    });
    expect(edit).toMatchObject({ space: ctx.branch, key: ctx.key, authors: [ctx.author] });
    expect(edit.intents.map(intent => intent.op)).toEqual(['createEntity', 'add', 'set', 'add', 'set']);
    expect(edit.intents[1]).toMatchObject({
      entity: TRIP,
      property: TRIP_GRAPH.types,
      value: { kind: 'reference', ref: TRIP_GRAPH.collectionClass },
    });
    expect(edit.intents[2]).toMatchObject({ property: TRIP_GRAPH.name, value: { kind: 'text', text: 'Tokyo' } });
    expect(edit.intents[3]).toMatchObject({
      property: TRIP_GRAPH.collectionItem,
      value: { kind: 'reference', ref: JIRO.id },
      position: positionKey(0),
    });
    const details = edit.intents[4]!;
    expect(details).toMatchObject({ property: TRIP_GRAPH.tripDetails });
    const text = details.op === 'set' && details.value.kind === 'text' ? details.value.text : null;
    expect(parseTripDetails(text)?.items.map(i => i.name)).toEqual(['Sukiyabashi Jiro']);
  });

  it('rewrites the places whole, in order, so reads need no statement ids', () => {
    const edit = setTripItemsEdit(ctx, { tripId: TRIP, items: [NARISAWA, JIRO], createdAt: 'a', now: 'b', rev: 1 });
    expect(edit.intents[0]).toEqual({ op: 'unset', entity: TRIP, property: TRIP_GRAPH.collectionItem });
    const adds = edit.intents.filter(intent => intent.op === 'add');
    expect(
      adds.map(intent => (intent.op === 'add' && intent.value.kind === 'reference' ? intent.value.ref : null))
    ).toEqual([NARISAWA.id, JIRO.id]);
    expect(adds.map(intent => (intent.op === 'add' ? intent.position : null))).toEqual(['000000', '000001']);
  });

  it('renames and deletes', () => {
    expect(renameTripEdit(ctx, { tripId: TRIP, name: 'Kyoto' }).intents).toEqual([
      expect.objectContaining({ op: 'set', property: TRIP_GRAPH.name, value: { kind: 'text', text: 'Kyoto' } }),
    ]);
    expect(deleteTripEdit(ctx, { tripId: TRIP }).intents).toEqual([{ op: 'deleteEntity', entity: TRIP }]);
  });

  it('derives statement ids from the key, so a retry writes the same statements', () => {
    const a = createTripEdit(ctx, { tripId: TRIP, name: 'T', now: 'n' });
    const b = createTripEdit(ctx, { tripId: TRIP, name: 'T', now: 'n' });
    expect(a).toEqual(b);
    expect(statementId(ctx, 'x')).toMatch(/^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/);
    expect(statementId({ ...ctx, key: '0f0e0d0c0b0a4f8e9d8c7b6a5f4e3d2c' }, 'x')).not.toBe(statementId(ctx, 'x'));
  });

  it('refuses ids, names and lists it cannot write', () => {
    expect(() => createTripEdit(ctx, { tripId: 'trip_abc', name: 'T', now: 'n' })).toThrow(TripEditInvalid);
    expect(() => renameTripEdit(ctx, { tripId: TRIP, name: '   ' })).toThrow(TripEditInvalid);
    expect(() =>
      setTripItemsEdit(ctx, { tripId: TRIP, items: [item('amalfi-1', 'x')], createdAt: 'a', now: 'b', rev: 1 })
    ).toThrow(TripEditInvalid);
    expect(() =>
      setTripItemsEdit(ctx, { tripId: TRIP, items: [JIRO, JIRO], createdAt: 'a', now: 'b', rev: 1 })
    ).toThrow(TripEditInvalid);
    expect(() => renameTripEdit({ ...ctx, author: 'nope' }, { tripId: TRIP, name: 'T' })).toThrow(TripEditInvalid);
  });

  it('drops details it cannot read', () => {
    expect(parseTripDetails(null)).toBeNull();
    expect(parseTripDetails('{not json')).toBeNull();
    expect(parseTripDetails(JSON.stringify({ v: 2 }))).toBeNull();
    const parsed = parseTripDetails(JSON.stringify({ v: 1, createdAt: 'a', updatedAt: 'b', items: [JIRO, { id: 1 }] }));
    expect(parsed?.items).toHaveLength(1);
  });

  it('every edit encodes with the pinned GeoDB WASM codec', async () => {
    const codec = await geodbCodec();
    const edits = [
      createTripEdit(ctx, { tripId: TRIP, name: 'Tokyo', items: [JIRO], now: '2026-12-08T00:00:00.000Z' }),
      renameTripEdit(ctx, { tripId: TRIP, name: 'Kyoto' }),
      setTripItemsEdit(ctx, { tripId: TRIP, items: [JIRO, NARISAWA], createdAt: 'a', now: 'b', rev: 1 }),
      setTripItemsEdit(ctx, { tripId: TRIP, items: [], createdAt: 'a', now: 'b', rev: 1 }),
      deleteTripEdit(ctx, { tripId: TRIP }),
    ];
    for (const edit of edits) {
      const encoded = codec.encodeRecordedEdit(edit);
      expect(encoded.request.byteLength).toBeGreaterThan(0);
    }
    expect(codec.encodeSaveBranch({ branch: ctx.branch, key: ctx.key, target: 3 }).byteLength).toBeGreaterThan(0);
  });
});
