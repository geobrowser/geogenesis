import { isWorkspaceTripId, type TravelTrip } from './trip-model';
import type { TripsError, TripsRepository } from './trips-repository';

export type ImportReport = {
  /** Local trip id → the id it has in the target. */
  readonly imported: ReadonlyMap<string, string>;
  /** The first failure, when the import stopped early; the local trips are then kept. */
  readonly error: TripsError | null;
};

/**
 * Copies local trips into `target`, oldest first, then clears the local store once every trip
 * and place went in. A trip whose id is not a workspace id (the prototype's `trip_…`) gets a new
 * id derived once per trip and kept for its retries by `idFor`. Places a trip already holds in
 * the target are skipped, so running it again after a partial import adds nothing twice.
 */
export async function importLocalTrips(
  source: TripsRepository & { clear(): void },
  target: TripsRepository,
  idFor: (localId: string) => Promise<string> = importedTripId
): Promise<ImportReport> {
  const imported = new Map<string, string>();
  const local = await source.list();
  if (!local.ok) return { imported, error: local.error };
  if (local.value.length === 0) return { imported, error: null };

  const remote = await target.list();
  if (!remote.ok) return { imported, error: remote.error };
  const remoteById = new Map<string, TravelTrip>(remote.value.map(trip => [trip.id, trip]));

  const oldestFirst = [...local.value].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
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
  }
  source.clear();
  return { imported, error: null };
}

/** A workspace id for a prototype trip: SHA-256 of its local id, as a UUIDv4. */
export async function importedTripId(localId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`geo.travel.trip-import.v1:${localId}`));
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
