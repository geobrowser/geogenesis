import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { createHash } from 'node:crypto';
import 'server-only';

import { type TravelTripItem, isWorkspaceTripId, normalizeTripName, parseTripItem } from '../trip-model';
import type { EditIntent, EditRequest } from '~/vendor/geodb-host/edit';

// A trip: a Collection with a Name, a creation time and one Collection Item relation per place, the
// place's snapshot a claim on that relation. No migration from the old blob: no workspace holds one.
export const TRIP_GRAPH = {
  types: SystemIds.TYPES_PROPERTY as string,
  name: SystemIds.NAME_PROPERTY as string,
  /** Tables' Collection class (`fields.collectionClass` in geobrowser/web). */
  collectionClass: '538b160aa4b74a56b0b00318ecd737b5',
  collectionItem: SystemIds.COLLECTION_ITEM_RELATION_TYPE as string,
  /** Trip → when it was made, ISO 8601 text. Minted for Travel trips. */
  tripCreatedAt: 'cbe4b0cfd4634e3b900922673bc28b31',
  /** A Collection Item statement → the place's snapshot as JSON text (`TravelTripItem`). Minted for Travel trips. */
  tripPlace: 'd2680beff4924fee90620298acea8964',
} as const;

export const MY_TRIPS_WORKSPACE_NAME = 'My trips';

/** GeoDB keeps a text up to this many bytes inline; a snapshot stays under it, so no read needs a blob. */
export const PLACE_SNAPSHOT_MAX_BYTES = 2048;

/**
 * What one write is made under: the workspace's branch, the author (Person UUIDv4), the edit's retry
 * key and the branch head it was read at (Relay refuses an edit without one).
 */
export type TripEditContext = {
  readonly branch: string;
  readonly author: string;
  readonly key: string;
  readonly head: string;
};

const HEX32 = /^[0-9a-f]{32}$/;

export class TripEditInvalid extends Error {}

/** A statement id: the edit's key and a label, hashed to a UUIDv4, so a retry writes the same statements. */
export function statementId(ctx: TripEditContext, label: string): string {
  const bytes = createHash('sha256')
    .update(`geo.travel.trips.v1:${ctx.branch}:${ctx.key}:${label}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return bytes.toString('hex');
}

/** A place's position: when it was added, in fixed-width base 36 so byte order is time order, then its id. */
export function placePosition(item: TravelTripItem): string {
  const at = Date.parse(item.addedAt);
  return `${(Number.isFinite(at) ? Math.max(0, at) : 0).toString(36).padStart(9, '0')}${item.id.slice(0, 8)}`;
}

export function createTripEdit(
  ctx: TripEditContext,
  input: { tripId: string; name: string; item?: TravelTripItem; now: string }
): EditRequest {
  const tripId = checkTripId(input.tripId);
  const intents: EditIntent[] = [
    { op: 'createEntity', entity: tripId },
    {
      op: 'add',
      statement: statementId(ctx, `${tripId}:types`),
      entity: tripId,
      property: TRIP_GRAPH.types,
      value: { kind: 'reference', ref: TRIP_GRAPH.collectionClass },
    },
    nameIntent(ctx, tripId, input.name),
    {
      op: 'set',
      statement: statementId(ctx, `${tripId}:createdAt`),
      entity: tripId,
      property: TRIP_GRAPH.tripCreatedAt,
      value: { kind: 'text', text: input.now },
    },
    ...(input.item ? placeIntents(ctx, tripId, input.item) : []),
  ];
  return request(ctx, intents);
}

export function renameTripEdit(ctx: TripEditContext, input: { tripId: string; name: string }): EditRequest {
  return request(ctx, [nameIntent(ctx, checkTripId(input.tripId), input.name)]);
}

export function deleteTripEdit(ctx: TripEditContext, input: { tripId: string }): EditRequest {
  return request(ctx, [{ op: 'deleteEntity', entity: checkTripId(input.tripId) }]);
}

/** One Collection Item relation to the place, with its snapshot on the relation. */
export function addPlaceEdit(ctx: TripEditContext, input: { tripId: string; item: TravelTripItem }): EditRequest {
  return request(ctx, placeIntents(ctx, checkTripId(input.tripId), input.item));
}

/** Retracts the place's relation statements (more than one only after two devices added it at once). */
export function removePlaceEdit(ctx: TripEditContext, input: { statements: readonly string[] }): EditRequest {
  checkStatements(input.statements);
  return request(
    ctx,
    input.statements.map(statement => ({ op: 'setActive', statement, active: false }))
  );
}

/**
 * Keeps a held place: re-activates its relations (a no-op; GeoDB refuses an edit with no intent) and
 * checks they are active, at the read head, so a remove landing first moves the head and the add is redone.
 */
export function keepPlaceEdit(ctx: TripEditContext, input: { statements: readonly string[] }): EditRequest {
  checkStatements(input.statements);
  return {
    ...request(
      ctx,
      input.statements.map(statement => ({ op: 'setActive', statement, active: true }))
    ),
    statementChecks: input.statements.map(statement => ({ statement, active: true })),
  };
}

function checkStatements(statements: readonly string[]): void {
  if (!statements.length || !statements.every(s => HEX32.test(s)))
    throw new TripEditInvalid('Invalid place statement.');
}

function nameIntent(ctx: TripEditContext, tripId: string, name: string): EditIntent {
  const normalized = normalizeTripName(name);
  if (!normalized) throw new TripEditInvalid('Invalid trip name.');
  return {
    op: 'set',
    statement: statementId(ctx, `${tripId}:name`),
    entity: tripId,
    property: TRIP_GRAPH.name,
    value: { kind: 'text', text: normalized },
  };
}

function placeIntents(ctx: TripEditContext, tripId: string, item: TravelTripItem): EditIntent[] {
  if (!HEX32.test(item.id)) throw new TripEditInvalid('Invalid place id.');
  const relation = statementId(ctx, `${tripId}:place:${item.id}`);
  return [
    {
      op: 'add',
      statement: relation,
      entity: tripId,
      property: TRIP_GRAPH.collectionItem,
      value: { kind: 'reference', ref: item.id },
      position: placePosition(item),
    },
    {
      op: 'set',
      statement: statementId(ctx, `${tripId}:place:${item.id}:snapshot`),
      entity: { statement: relation },
      property: TRIP_GRAPH.tripPlace,
      value: { kind: 'text', text: placeSnapshot(item) },
    },
  ];
}

/** The place as JSON, kept inline: past the bound its image, then its long texts, then all but its name go. */
export function placeSnapshot(item: TravelTripItem): string {
  const fits = (value: TravelTripItem) => {
    const text = JSON.stringify(value);
    return Buffer.byteLength(text) <= PLACE_SNAPSHOT_MAX_BYTES ? text : null;
  };
  const trimmed = { ...item, imageUrl: null, neighborhood: null, bestTimeToVisit: null };
  return (
    fits(item) ??
    fits({ ...item, imageUrl: null }) ??
    fits({
      ...trimmed,
      name: item.name.slice(0, 100),
      country: item.country?.slice(0, 60) ?? null,
      cityName: item.cityName?.slice(0, 60) ?? null,
    }) ??
    // Fixed-size fields plus at most 1 KB of escaped name: always within the bound.
    JSON.stringify({
      ...trimmed,
      country: null,
      cityName: null,
      coordinates: null,
      priceTier: null,
      michelinStars: null,
      name: cutEscaped(item.name, 1024),
    })
  );
}

/** The longest prefix of `text` whose JSON-escaped form fits in `bytes`, cut on a character. */
function cutEscaped(text: string, bytes: number): string {
  let used = 0;
  let end = 0;
  for (const char of text) {
    used += Buffer.byteLength(JSON.stringify(char)) - 2;
    if (used > bytes) break;
    end += char.length;
  }
  return text.slice(0, end);
}

/** A snapshot read back; null when absent or not ours. */
export function parsePlaceSnapshot(text: string | null): TravelTripItem | null {
  if (!text) return null;
  try {
    return parseTripItem(JSON.parse(text));
  } catch {
    return null;
  }
}

function request(ctx: TripEditContext, intents: EditIntent[]): EditRequest {
  if (
    !HEX32.test(ctx.branch) ||
    !isWorkspaceTripId(ctx.author) ||
    !isWorkspaceTripId(ctx.key) ||
    !/^[0-9a-f]{64}$/.test(ctx.head)
  ) {
    throw new TripEditInvalid('Invalid edit context.');
  }
  return { space: ctx.branch, key: ctx.key, expectedHead: ctx.head, authors: [ctx.author], intents };
}

function checkTripId(id: string): string {
  if (!isWorkspaceTripId(id)) throw new TripEditInvalid('Invalid trip id.');
  return id;
}
