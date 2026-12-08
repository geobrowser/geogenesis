import {
  TRIP_ITEMS_MAX,
  TRIP_NAME_MAX,
  type TravelTrip,
  type TravelTripItem,
  isWorkspaceTripId,
  parseTripItem,
} from './trip-model';
import type { TripsError, TripsErrorCode, TripsRepository } from './trips-repository';

export type ImportReport = {
  /** Local trip id → the id it has in the target. */
  readonly imported: ReadonlyMap<string, string>;
  /** Trips refused for good; kept local and not retried on this page. */
  readonly skipped: readonly string[];
  /** A transient failure that stopped the import; the rest stay local for the next try. */
  readonly error: TripsError | null;
};

/** What the trip graph accepts as a place reference. */
const ENTITY_ID = /^[0-9a-f]{32}$/;

/** Failures worth retrying soon; anything else skips the trip for the rest of the page's life. */
const TRANSIENT: ReadonlySet<TripsErrorCode> = new Set([
  'unavailable',
  'sign_in_required',
  'account_changed',
  'conflict',
]);

/**
 * Moves `owner`'s local trips into `target`, one whole create per trip. An existing remote copy is
 * the truth: the local copy is dropped, never merged in.
 */
export async function importLocalTrips(
  source: TripsRepository,
  target: TripsRepository,
  options: { owner: string; skips?: Set<string> }
): Promise<ImportReport> {
  const skips = options.skips ?? pageSkips;
  const imported = new Map<string, string>();
  const skipped: string[] = [];
  const done = (error: TripsError | null): ImportReport => ({ imported, skipped, error });
  const local = await source.list();
  if (!local.ok) return done(local.error);
  const mine = importableTrips(local.value, options.owner);
  if (mine.length === 0) return done(null);

  const remote = await target.list();
  if (!remote.ok) return done(remote.error);
  const remoteIds = new Set(remote.value.map(trip => trip.id));

  for (const trip of [...mine].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const id = await remoteIdFor(trip.id);
    // A skipped trip still has its local copy dropped once a workspace copy exists.
    if (!remoteIds.has(id) && skips.has(trip.id)) continue;
    if (!remoteIds.has(id)) {
      const created = await target.create({ id, name: importableName(trip.name), items: importableItems(trip) });
      if (!created.ok && TRANSIENT.has(created.error.code)) return done(created.error);
      if (!created.ok) {
        console.warn('[trips] Trip not imported; kept on this device', trip.id, created.error.code);
        skips.add(trip.id);
        skipped.push(trip.id);
        continue;
      }
    }
    imported.set(trip.id, id);
    const dropped = await source.delete(trip.id);
    if (!dropped.ok) return done(dropped.error);
  }
  return done(null);
}

/** Where a trip lives in the workspace: its own id when already a workspace id, else one derived from it. */
export async function remoteIdFor(localId: string): Promise<string> {
  return isWorkspaceTripId(localId) ? localId : importedTripId(localId);
}

/** The trip's places that pass validation, deduplicated and capped; the rest are reported and left out. */
function importableItems(trip: TravelTrip): TravelTripItem[] {
  const seen = new Set<string>();
  const items: TravelTripItem[] = [];
  for (const raw of trip.items) {
    const item = parseTripItem(raw);
    if (!item || !ENTITY_ID.test(item.id) || seen.has(item.id) || items.length >= TRIP_ITEMS_MAX) {
      console.warn('[trips] Place left out of the import', trip.id, (raw as { id?: unknown }).id);
      continue;
    }
    seen.add(item.id);
    items.push(item);
  }
  return items;
}

/** Trips refused for good on this page. */
const pageSkips = new Set<string>();

export function resetImportSkipsForTests(): void {
  pageSkips.clear();
}

/** A prototype name the workspace accepts: control characters out, cut to the limit. */
function importableName(name: string): string {
  return (
    name
      .replace(/\p{Cc}/gu, ' ')
      .trim()
      .slice(0, TRIP_NAME_MAX)
      .trim() || 'Untitled trip'
  );
}

/**
 * The local trips `owner` may move: those tagged with their wallet, and untagged ones only while no
 * other account has tagged a trip in this browser (a shared device keeps the untagged ones local).
 */
export function importableTrips(trips: readonly TravelTrip[], owner: string): TravelTrip[] {
  const me = owner.toLowerCase();
  const shared = trips.some(trip => trip.owner !== undefined && trip.owner !== me);
  return trips.filter(trip => (trip.owner === undefined ? !shared : trip.owner === me));
}

/** A workspace id for a prototype trip: SHA-256 of its local id, as a UUIDv4. */
export async function importedTripId(localId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`geo.travel.trip-import.v1:${localId}`)
  );
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
