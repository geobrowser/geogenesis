import { type TravelTrip, isWorkspaceTripId } from './trip-model';
import type { TripsError, TripsRepository } from './trips-repository';

export type ImportReport = {
  /** Local trip id → the id it has in the target. */
  readonly imported: ReadonlyMap<string, string>;
  /** The first failure, when the import stopped early; the local trips are then kept. */
  readonly error: TripsError | null;
};

/**
 * Moves local trips into `target`, oldest first, dropping each local copy once it is fully in.
 * Non-workspace ids get a stable derived id and held places are skipped, so a rerun adds nothing twice.
 */
export async function importLocalTrips(
  source: TripsRepository,
  target: TripsRepository,
  options: { owner: string; idFor?: (localId: string) => Promise<string> }
): Promise<ImportReport> {
  const idFor = options.idFor ?? importedTripId;
  const imported = new Map<string, string>();
  const local = await source.list();
  if (!local.ok) return { imported, error: local.error };
  const mine = importableTrips(local.value, options.owner);
  if (mine.length === 0) return { imported, error: null };

  const remote = await target.list();
  if (!remote.ok) return { imported, error: remote.error };
  const remoteById = new Map<string, TravelTrip>(remote.value.map(trip => [trip.id, trip]));

  const oldestFirst = [...mine].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const trip of oldestFirst) {
    const id = isWorkspaceTripId(trip.id) ? trip.id : await idFor(trip.id);
    let held = remoteById.get(id);
    if (!held) {
      const created = await target.create({ id, name: trip.name });
      if (!created.ok) return { imported, error: created.error };
      held = created.value;
    }
    const have = new Set(held.items.map(item => item.id));
    for (const item of trip.items) {
      if (have.has(item.id)) continue;
      const added = await target.addItem(id, item);
      if (!added.ok) return { imported, error: added.error };
    }
    imported.set(trip.id, id);
    const dropped = await source.delete(trip.id);
    if (!dropped.ok) return { imported, error: dropped.error };
  }
  return { imported, error: null };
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
