import {
  type SpaceCollectionStore,
  createSpaceCollectionStore,
} from '~/core/templates/space-app/space-collections-store';

import { TRIPS_MAX, TRIP_ITEMS_MAX, type TravelTrip, type TravelTripItem, normalizeTripName } from './trip-model';
import { type TripsRepository, type TripsResult, fail, ok, okVoid } from './trips-repository';

/** The key trips have been kept under in this browser since the Travel prototype. */
export const LOCAL_TRIPS_STORAGE_KEY = 'geo.travel.trips.v1';

/** Trips kept in this browser's localStorage, when Relay is off: they belong to the browser, not an account. */
export class LocalTripsRepository implements TripsRepository {
  readonly kind = 'local' as const;
  readonly store: SpaceCollectionStore<TravelTripItem>;

  constructor(store: SpaceCollectionStore<TravelTripItem> = createLocalTripStore()) {
    this.store = store;
  }

  async list(): Promise<TripsResult<readonly TravelTrip[]>> {
    return ok(this.store.getSnapshot());
  }

  async create(input: { id: string; name: string; initialItem?: TravelTripItem }): Promise<TripsResult<TravelTrip>> {
    const name = normalizeTripName(input.name);
    if (!name) return fail('invalid');
    const existing = this.find(input.id);
    if (existing) return ok(existing);
    if (this.store.getSnapshot().length >= TRIPS_MAX) return fail('invalid', `You can keep up to ${TRIPS_MAX} trips.`);
    this.store.create({ id: input.id, name, initialItem: input.initialItem });
    return ok(this.find(input.id)!);
  }

  async rename(tripId: string, name: string): Promise<TripsResult<void>> {
    const trimmed = normalizeTripName(name);
    if (!trimmed) return fail('invalid');
    if (!this.find(tripId)) return fail('not_found');
    this.store.rename(tripId, trimmed);
    return okVoid;
  }

  async delete(tripId: string): Promise<TripsResult<void>> {
    this.store.remove(tripId);
    return okVoid;
  }

  async addItem(tripId: string, item: TravelTripItem): Promise<TripsResult<void>> {
    const trip = this.find(tripId);
    if (!trip) return fail('not_found');
    if (trip.items.length >= TRIP_ITEMS_MAX && !trip.items.some(existing => existing.id === item.id)) {
      return fail('invalid', `A trip holds at most ${TRIP_ITEMS_MAX} places.`);
    }
    this.store.addItem(tripId, item);
    return okVoid;
  }

  async removeItem(tripId: string, itemId: string): Promise<TripsResult<void>> {
    if (!this.find(tripId)) return fail('not_found');
    this.store.removeItem(tripId, itemId);
    return okVoid;
  }

  /** Forgets every local trip: tests only. */
  clear(): void {
    this.store.reset();
  }

  private find(tripId: string): TravelTrip | undefined {
    return this.store.getSnapshot().find(trip => trip.id === tripId);
  }
}

export function createLocalTripStore(): SpaceCollectionStore<TravelTripItem> {
  return createSpaceCollectionStore<TravelTripItem>({ storageKey: LOCAL_TRIPS_STORAGE_KEY, idPrefix: 'trip' });
}
