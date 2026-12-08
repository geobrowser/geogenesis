import 'server-only';

import { TRIP_ITEMS_MAX, type TravelTripItem, parseTripItem } from '../trip-model';
import type { TripsErrorCode, TripsRepository, TripsResult } from '../trips-repository';

/** The trips route's operations: `POST /api/travel/trips {op, ...}`. `GET` lists. */
export type TripsOperation =
  | { op: 'create'; tripId: string; name: string; item?: unknown; items?: unknown }
  | { op: 'rename'; tripId: string; name: string }
  | { op: 'delete'; tripId: string }
  | { op: 'addItem'; tripId: string; item: unknown; rev?: number }
  | { op: 'removeItem'; tripId: string; itemId: string; rev?: number };

export const TRIPS_BODY_KEYS = ['op', 'tripId', 'name', 'item', 'items', 'itemId', 'rev'] as const;

export const TRIPS_ERROR_STATUS: Record<TripsErrorCode, number> = {
  sign_in_required: 401,
  account_changed: 409,
  unavailable: 503,
  refused: 422,
  conflict: 409,
  not_found: 404,
  invalid: 400,
  storage: 500,
};

type Answer = { status: number; body: unknown };

export async function listTrips(repo: TripsRepository): Promise<Answer> {
  return answer(await repo.list(), trips => ({ trips }));
}

/** One operation, its input checked before anything reaches the repository. */
export async function runTripsOperation(repo: TripsRepository, body: Record<string, unknown>): Promise<Answer> {
  const tripId = typeof body.tripId === 'string' ? body.tripId : null;
  const name = typeof body.name === 'string' ? body.name : null;
  if (!tripId) return invalid();
  const rev = body.rev === undefined ? undefined : body.rev;
  if (rev !== undefined && (typeof rev !== 'number' || !Number.isSafeInteger(rev) || rev < 0)) return invalid();
  switch (body.op) {
    case 'create': {
      if (name === null) return invalid();
      const initialItem = body.item === undefined ? undefined : parseTripItem(body.item);
      if (initialItem === null) return invalid();
      let items: TravelTripItem[] | undefined;
      if (body.items !== undefined) {
        if (!Array.isArray(body.items) || body.items.length > TRIP_ITEMS_MAX) return invalid();
        items = body.items.map(parseTripItem).filter((item): item is TravelTripItem => item !== null);
        if (items.length !== body.items.length) return invalid();
      }
      return answer(await repo.create({ id: tripId, name, initialItem, items }), trip => ({ trip }));
    }
    case 'rename':
      return name === null ? invalid() : answer(await repo.rename(tripId, name), () => ({ ok: true }));
    case 'delete':
      return answer(await repo.delete(tripId), () => ({ ok: true }));
    case 'addItem': {
      const item = parseTripItem(body.item);
      return item
        ? answer(await repo.addItem(tripId, item, rev), change => ({ ok: true, rev: change.rev }))
        : invalid();
    }
    case 'removeItem':
      return typeof body.itemId === 'string'
        ? answer(await repo.removeItem(tripId, body.itemId, rev), change => ({ ok: true, rev: change.rev }))
        : invalid();
    default:
      return invalid();
  }
}

function answer<T>(result: TripsResult<T>, body: (value: T) => unknown): Answer {
  if (result.ok) return { status: 200, body: body(result.value) };
  return { status: TRIPS_ERROR_STATUS[result.error.code], body: { error: result.error.code } };
}

function invalid(): Answer {
  return { status: 400, body: { error: 'invalid' } };
}
