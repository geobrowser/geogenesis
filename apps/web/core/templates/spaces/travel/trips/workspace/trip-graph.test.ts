// @vitest-environment node
import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { describe, expect, it } from 'vitest';

import { geodbCodec } from '~/core/relay/geodb';

import { type TravelTripItem, parseTripItem } from '../trip-model';
import {
  PLACE_SNAPSHOT_MAX_BYTES,
  TRIP_GRAPH,
  type TripEditContext,
  TripEditInvalid,
  addPlaceEdit,
  createTripEdit,
  deleteTripEdit,
  keepPlaceEdit,
  parsePlaceSnapshot,
  placePosition,
  removePlaceEdit,
  renameTripEdit,
  statementId,
} from './trip-graph';

const ctx: TripEditContext = {
  branch: '7d1e6c2b9a5f4e3d8c7b6a5f4e3d2c1b',
  author: '3b2a1c9d8e7f4a6b9c5d4e3f2a1b0c9d',
  key: 'c4d5e6f7a8b94c0d9e1f2a3b4c5d6e7f',
  head: 'ab'.repeat(32),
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

  it('creates a typed, named, dated trip with its first place and that place’s snapshot on the relation', () => {
    const edit = createTripEdit(ctx, { tripId: TRIP, name: '  Tokyo  ', item: JIRO, now: '2026-12-08T00:00:00.000Z' });
    expect(edit).toMatchObject({ space: ctx.branch, key: ctx.key, expectedHead: ctx.head, authors: [ctx.author] });
    expect(edit.intents.map(intent => intent.op)).toEqual(['createEntity', 'add', 'set', 'set', 'add', 'set']);
    expect(edit.intents[1]).toMatchObject({
      entity: TRIP,
      property: TRIP_GRAPH.types,
      value: { kind: 'reference', ref: TRIP_GRAPH.collectionClass },
    });
    expect(edit.intents[2]).toMatchObject({ property: TRIP_GRAPH.name, value: { kind: 'text', text: 'Tokyo' } });
    expect(edit.intents[3]).toMatchObject({
      property: TRIP_GRAPH.tripCreatedAt,
      value: { kind: 'text', text: '2026-12-08T00:00:00.000Z' },
    });
    expect(edit.intents.slice(4)).toEqual(addPlaceEdit(ctx, { tripId: TRIP, item: JIRO }).intents);
  });

  it('adds a place as one Collection Item relation, its snapshot a claim on that relation', () => {
    const [relation, snapshot] = addPlaceEdit(ctx, { tripId: TRIP, item: JIRO }).intents;
    expect(relation).toMatchObject({
      op: 'add',
      entity: TRIP,
      property: TRIP_GRAPH.collectionItem,
      value: { kind: 'reference', ref: JIRO.id },
      position: placePosition(JIRO),
    });
    const statement = relation?.op === 'add' ? relation.statement : null;
    expect(snapshot).toMatchObject({ op: 'set', entity: { statement }, property: TRIP_GRAPH.tripPlace });
    const text = snapshot?.op === 'set' && snapshot.value.kind === 'text' ? snapshot.value.text : null;
    expect(parsePlaceSnapshot(text)).toEqual(JIRO);
  });

  it('positions places by when they were added', () => {
    const later = { ...NARISAWA, addedAt: '2026-12-08T00:00:01.000Z' };
    expect(placePosition(JIRO) < placePosition(later)).toBe(true);
    expect(placePosition({ ...JIRO, addedAt: '2030-01-01T00:00:00.000Z' }) > placePosition(later)).toBe(true);
    expect(placePosition(JIRO)).toHaveLength(17);
  });

  it('keeps a snapshot inline: a long one drops its image, then its long texts', () => {
    const snapshotOf = (place: TravelTripItem) => {
      const intent = addPlaceEdit(ctx, { tripId: TRIP, item: place }).intents[1];
      const json = intent?.op === 'set' && intent.value.kind === 'text' ? intent.value.text : '';
      expect(Buffer.byteLength(json)).toBeLessThanOrEqual(PLACE_SNAPSHOT_MAX_BYTES);
      return parsePlaceSnapshot(json);
    };
    const imageUrl = `https://x.test/${'a'.repeat(2000)}`;
    expect(snapshotOf({ ...JIRO, imageUrl, name: 'n'.repeat(300) })).toMatchObject({
      imageUrl: null,
      name: 'n'.repeat(300),
    });
    // Every text at its longest, in three-byte characters.
    const wide = '語'.repeat(200);
    const widest = {
      ...JIRO,
      imageUrl,
      name: '語'.repeat(300),
      country: wide,
      cityName: wide,
      neighborhood: wide,
      bestTimeToVisit: wide,
    };
    expect(snapshotOf(widest)).toMatchObject({ id: JIRO.id, name: '語'.repeat(100), neighborhood: null });
  });

  it('keeps every snapshot within the bound, even with texts that escape to six bytes a character', () => {
    // Not a place the routes accept (they refuse control characters): the bound holds regardless.
    const c = '\u0001';
    const worst = {
      ...JIRO,
      spaceId: c.repeat(64),
      imageUrl: `https://x.test/${'a'.repeat(2000)}`,
      // Past the third fallback (2159 bytes there), so only the last one holds it.
      name: `${c.repeat(298)}"\\`,
      country: c.repeat(200),
      cityName: c.repeat(200),
      neighborhood: c.repeat(200),
      priceTier: c.repeat(16),
      michelinStars: -1.2345678901234567e-300,
      coordinates: { lat: -0.12345678901234567, lon: -0.12345678901234567 },
      bestTimeToVisit: c.repeat(200),
    };
    const intent = addPlaceEdit(ctx, { tripId: TRIP, item: worst }).intents[1];
    const json = intent?.op === 'set' && intent.value.kind === 'text' ? intent.value.text : '';
    expect(Buffer.byteLength(json)).toBeLessThanOrEqual(PLACE_SNAPSHOT_MAX_BYTES);
    expect(JSON.parse(json)).toMatchObject({ id: JIRO.id, spaceId: worst.spaceId, kind: JIRO.kind, country: null });
    expect(worst.name.startsWith(JSON.parse(json).name)).toBe(true);
  });

  it('shows control characters in a place as spaces; refuses only a bad id, spaceId or kind', () => {
    expect(parseTripItem(JIRO)).not.toBeNull();
    expect(parseTripItem({ ...JIRO, name: 'Jiro\u0000San' })).toMatchObject({ name: 'Jiro San' });
    expect(parseTripItem({ ...JIRO, cityName: 'Tokyo\n' })).toMatchObject({ cityName: 'Tokyo ' });
    expect(parseTripItem({ ...JIRO, id: 'b5250bbb\n' })).toBeNull();
    expect(parseTripItem({ ...JIRO, kind: 'castle' })).toBeNull();
    expect(parseTripItem({ ...JIRO, spaceId: 'z'.repeat(32) })).toBeNull();
    expect(parseTripItem({ ...JIRO, spaceId: JIRO.spaceId.toUpperCase() })).toBeNull();
  });

  it('a held place is kept: each relation re-activated and checked active, at the read head', () => {
    const edit = keepPlaceEdit(ctx, { statements: [JIRO.id, NARISAWA.id] });
    expect(edit).toMatchObject({
      expectedHead: ctx.head,
      intents: [
        { op: 'setActive', statement: JIRO.id, active: true },
        { op: 'setActive', statement: NARISAWA.id, active: true },
      ],
    });
    expect(edit.statementChecks).toEqual([
      { statement: JIRO.id, active: true },
      { statement: NARISAWA.id, active: true },
    ]);
    expect(() => keepPlaceEdit(ctx, { statements: [] })).toThrow(TripEditInvalid);
  });

  it('removes a place by retracting its relation statements', () => {
    expect(removePlaceEdit(ctx, { statements: [JIRO.id, NARISAWA.id] }).intents).toEqual([
      { op: 'setActive', statement: JIRO.id, active: false },
      { op: 'setActive', statement: NARISAWA.id, active: false },
    ]);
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

  it('refuses ids, names and statements it cannot write', () => {
    expect(() => createTripEdit(ctx, { tripId: 'trip_abc', name: 'T', now: 'n' })).toThrow(TripEditInvalid);
    expect(() => renameTripEdit(ctx, { tripId: TRIP, name: '   ' })).toThrow(TripEditInvalid);
    expect(() => addPlaceEdit(ctx, { tripId: TRIP, item: item('amalfi-1', 'x') })).toThrow(TripEditInvalid);
    expect(() => removePlaceEdit(ctx, { statements: [] })).toThrow(TripEditInvalid);
    expect(() => removePlaceEdit(ctx, { statements: ['nope'] })).toThrow(TripEditInvalid);
    expect(() => renameTripEdit({ ...ctx, author: 'nope' }, { tripId: TRIP, name: 'T' })).toThrow(TripEditInvalid);
  });

  it('drops snapshots it cannot read', () => {
    expect(parsePlaceSnapshot(null)).toBeNull();
    expect(parsePlaceSnapshot('{not json')).toBeNull();
    expect(parsePlaceSnapshot(JSON.stringify({ id: 1 }))).toBeNull();
  });

  it('every edit encodes with the pinned GeoDB WASM codec', async () => {
    const codec = await geodbCodec();
    const edits = [
      createTripEdit(ctx, { tripId: TRIP, name: 'Tokyo', item: JIRO, now: '2026-12-08T00:00:00.000Z' }),
      renameTripEdit(ctx, { tripId: TRIP, name: 'Kyoto' }),
      addPlaceEdit(ctx, { tripId: TRIP, item: NARISAWA }),
      removePlaceEdit(ctx, { statements: [statementId(ctx, 'x')] }),
      deleteTripEdit(ctx, { tripId: TRIP }),
    ];
    for (const edit of edits) {
      const encoded = codec.encodeRecordedEdit(edit);
      expect(encoded.request.byteLength).toBeGreaterThan(0);
    }
    expect(codec.encodeSaveBranch({ branch: ctx.branch, key: ctx.key, target: 3 }).byteLength).toBeGreaterThan(0);
  });
});
