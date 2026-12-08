import { TRIP_ITEMS_MAX, type TravelTrip, type TravelTripItem, isWorkspaceTripId, parseTripItem } from './trip-model';
import type { TripsError, TripsErrorCode, TripsRepository } from './trips-repository';

export type ImportReport = {
  /** Local trip id → the id it has in the target. */
  readonly imported: ReadonlyMap<string, string>;
  /** Trips refused for good this run; kept local and not retried until their backoff ends. */
  readonly skipped: readonly string[];
  /** A transient failure that stopped the import; the rest stay local for the next try. */
  readonly error: TripsError | null;
};

/** What the trip graph accepts as a place reference. */
const ENTITY_ID = /^[0-9a-f]{32}$/;

/** Failures worth retrying soon; anything else skips the trip with a backoff. */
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
  options: { owner: string; skips?: ImportSkips; now?: number }
): Promise<ImportReport> {
  const skips = options.skips ?? browserImportSkips();
  const now = options.now ?? Date.now();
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
    // A trip in backoff still has its local copy dropped once a workspace copy exists.
    if (!remoteIds.has(id) && skips.blocked(trip.id, now)) continue;
    if (!remoteIds.has(id)) {
      const created = await target.create({ id, name: trip.name, items: importableItems(trip) });
      if (!created.ok && TRANSIENT.has(created.error.code)) return done(created.error);
      if (!created.ok) {
        console.warn('[trips] Trip not imported; kept on this device', trip.id, created.error.code);
        skips.skip(trip.id, now);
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

/** Per-browser record of trips the import refused, with a doubling backoff. */
export type ImportSkips = { blocked(id: string, now: number): boolean; skip(id: string, now: number): void };

const SKIPS_KEY = 'geo.travel.trip-import-skips.v1';
const SKIP_BASE_MS = 60 * 60_000;
const SKIP_MAX_MS = 7 * 24 * 60 * 60_000;

export function browserImportSkips(storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()): ImportSkips {
  let memory: Record<string, { until: number; attempts: number }> = {};
  const read = () => {
    if (!storage) return memory;
    try {
      const parsed: unknown = JSON.parse(storage.getItem(SKIPS_KEY) ?? '{}');
      return parsed && typeof parsed === 'object' ? (parsed as typeof memory) : {};
    } catch {
      return {};
    }
  };
  const write = (value: typeof memory) => {
    memory = value;
    try {
      storage?.setItem(SKIPS_KEY, JSON.stringify(value));
    } catch {
      /* quota or private mode: the in-memory record still holds */
    }
  };
  return {
    blocked: (id, now) => (read()[id]?.until ?? 0) > now,
    skip: (id, now) => {
      const all = read();
      const attempts = (all[id]?.attempts ?? 0) + 1;
      write({ ...all, [id]: { until: now + Math.min(SKIP_BASE_MS * 2 ** (attempts - 1), SKIP_MAX_MS), attempts } });
    },
  };
}

function safeStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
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
