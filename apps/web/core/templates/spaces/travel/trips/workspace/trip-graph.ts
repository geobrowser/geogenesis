import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { createHash } from 'node:crypto';
import 'server-only';

import {
  TRIP_ITEMS_MAX,
  type TravelTripItem,
  isWorkspaceTripId,
  normalizeTripName,
  parseTripItem,
} from '../trip-model';
import type { EditIntent, EditRequest } from '~/vendor/geodb-host/edit';

/**
 * A trip is a Collection entity with a Name and Collection Item relations, in order, to public Travel
 * entities; `tripDetails` holds times and display snapshots. Changes rewrite the items whole.
 */
export const TRIP_GRAPH = {
  types: SystemIds.TYPES_PROPERTY as string,
  name: SystemIds.NAME_PROPERTY as string,
  /** Tables' Collection class (`fields.collectionClass` in geobrowser/web). */
  collectionClass: '538b160aa4b74a56b0b00318ecd737b5',
  collectionItem: SystemIds.COLLECTION_ITEM_RELATION_TYPE as string,
  /** Trip → its details as JSON text (`TripDetails`). Minted for Travel trips. */
  tripDetails: 'ad294c3ea0d84e1bb94ca530fafdcfd0',
} as const;

export const MY_TRIPS_WORKSPACE_NAME = 'My trips';

export type TripDetails = {
  readonly v: 1;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Bumped by every place change; checked before the next rewrite. */
  readonly rev: number;
  readonly items: readonly TravelTripItem[];
};

/** What one write is made under: the workspace's branch, the author (Person UUIDv4) and the edit's retry key. */
export type TripEditContext = { readonly branch: string; readonly author: string; readonly key: string };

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

/** Position keys in fixed-width base 36, so byte order is list order (Tables' `positionKey`). */
export const positionKey = (index: number) => index.toString(36).padStart(6, '0');

export function createTripEdit(
  ctx: TripEditContext,
  input: { tripId: string; name: string; items?: readonly TravelTripItem[]; now: string }
): EditRequest {
  const tripId = checkTripId(input.tripId);
  const name = checkName(input.name);
  const items = checkItems(input.items ?? []);
  const intents: EditIntent[] = [
    { op: 'createEntity', entity: tripId },
    {
      op: 'add',
      statement: statementId(ctx, `${tripId}:types`),
      entity: tripId,
      property: TRIP_GRAPH.types,
      value: { kind: 'reference', ref: TRIP_GRAPH.collectionClass },
    },
    {
      op: 'set',
      statement: statementId(ctx, `${tripId}:name`),
      entity: tripId,
      property: TRIP_GRAPH.name,
      value: { kind: 'text', text: name },
    },
    ...itemIntents(ctx, tripId, items, { createdAt: input.now, updatedAt: input.now, rev: 0 }, false),
  ];
  return request(ctx, intents);
}

export function renameTripEdit(ctx: TripEditContext, input: { tripId: string; name: string }): EditRequest {
  const tripId = checkTripId(input.tripId);
  return request(ctx, [
    {
      op: 'set',
      statement: statementId(ctx, `${tripId}:name`),
      entity: tripId,
      property: TRIP_GRAPH.name,
      value: { kind: 'text', text: checkName(input.name) },
    },
  ]);
}

export function deleteTripEdit(ctx: TripEditContext, input: { tripId: string }): EditRequest {
  return request(ctx, [{ op: 'deleteEntity', entity: checkTripId(input.tripId) }]);
}

/** The trip's places become exactly `items`, in order: what add and remove both write. */
export function setTripItemsEdit(
  ctx: TripEditContext,
  input: { tripId: string; items: readonly TravelTripItem[]; createdAt: string; now: string; rev: number }
): EditRequest {
  const tripId = checkTripId(input.tripId);
  const items = checkItems(input.items);
  if (!Number.isSafeInteger(input.rev) || input.rev < 0) throw new TripEditInvalid('rev');
  const times = { createdAt: input.createdAt, updatedAt: input.now, rev: input.rev };
  return request(ctx, itemIntents(ctx, tripId, items, times, true));
}

function itemIntents(
  ctx: TripEditContext,
  tripId: string,
  items: readonly TravelTripItem[],
  times: { createdAt: string; updatedAt: string; rev: number },
  replace: boolean
): EditIntent[] {
  const intents: EditIntent[] = [];
  if (replace) intents.push({ op: 'unset', entity: tripId, property: TRIP_GRAPH.collectionItem });
  items.forEach((item, index) =>
    intents.push({
      op: 'add',
      statement: statementId(ctx, `${tripId}:item:${index}`),
      entity: tripId,
      property: TRIP_GRAPH.collectionItem,
      value: { kind: 'reference', ref: item.id },
      position: positionKey(index),
    })
  );
  const details: TripDetails = { v: 1, ...times, items };
  intents.push({
    op: 'set',
    statement: statementId(ctx, `${tripId}:details`),
    entity: tripId,
    property: TRIP_GRAPH.tripDetails,
    value: { kind: 'text', text: JSON.stringify(details) },
  });
  return intents;
}

function request(ctx: TripEditContext, intents: EditIntent[]): EditRequest {
  if (!HEX32.test(ctx.branch) || !isWorkspaceTripId(ctx.author) || !isWorkspaceTripId(ctx.key)) {
    throw new TripEditInvalid('Invalid edit context.');
  }
  return { space: ctx.branch, key: ctx.key, authors: [ctx.author], intents };
}

function checkTripId(id: string): string {
  if (!isWorkspaceTripId(id)) throw new TripEditInvalid('Invalid trip id.');
  return id;
}

function checkName(name: string): string {
  const normalized = normalizeTripName(name);
  if (!normalized) throw new TripEditInvalid('Invalid trip name.');
  return normalized;
}

function checkItems(items: readonly TravelTripItem[]): readonly TravelTripItem[] {
  if (items.length > TRIP_ITEMS_MAX) throw new TripEditInvalid('Too many places.');
  const seen = new Set<string>();
  for (const item of items) {
    if (!HEX32.test(item.id) || seen.has(item.id)) throw new TripEditInvalid('Invalid place id.');
    seen.add(item.id);
  }
  return items;
}

/** The details JSON read back; null when absent or not ours. Items that fail to parse are dropped. */
export function parseTripDetails(text: string | null): TripDetails | null {
  if (!text) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.v !== 1 || typeof v.createdAt !== 'string' || typeof v.updatedAt !== 'string' || !Array.isArray(v.items)) {
    return null;
  }
  const items = v.items.map(parseTripItem).filter((item): item is TravelTripItem => item !== null);
  const rev = Number.isSafeInteger(v.rev) && (v.rev as number) >= 0 ? (v.rev as number) : 0;
  return { v: 1, createdAt: v.createdAt, updatedAt: v.updatedAt, rev, items };
}
