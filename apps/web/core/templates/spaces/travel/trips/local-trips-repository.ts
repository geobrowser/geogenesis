import {
  type SpaceCollectionStore,
  createSpaceCollectionStore,
} from '~/core/templates/space-app/space-collections-store';

import { TRIPS_MAX, TRIP_ITEMS_MAX, type TravelTrip, type TravelTripItem, normalizeTripName } from './trip-model';
import { type ItemChange, type TripsRepository, type TripsResult, fail, ok, okVoid } from './trips-repository';

/** The key trips have been kept under in this browser since the Travel prototype. */
export const LOCAL_TRIPS_STORAGE_KEY = 'geo.travel.trips.v1';

/** Trips kept in this browser's localStorage: the store when Relay is off or nobody has signed in to it. */
const NO_REV: ItemChange = { rev: null };

export class LocalTripsRepository implements TripsRepository {
  readonly kind = 'local' as const;
  readonly store: SpaceCollectionStore<TravelTripItem>;

  constructor(store: SpaceCollectionStore<TravelTripItem> = createLocalTripStore()) {
    this.store = store;
  }

  async list(): Promise<TripsResult<readonly TravelTrip[]>> {
    return ok(this.store.getSnapshot());
  }

  async create(input: {
    id: string;
    name: string;
    initialItem?: TravelTripItem;
    items?: readonly TravelTripItem[];
    owner?: string;
  }): Promise<TripsResult<TravelTrip>> {
    const name = normalizeTripName(input.name);
    if (!name) return fail('invalid');
    const existing = this.find(input.id);
    if (existing) return ok(existing);
    if (this.store.getSnapshot().length >= TRIPS_MAX) return fail('invalid', `You can keep up to ${TRIPS_MAX} trips.`);
    const [first, ...rest] = input.items ?? (input.initialItem ? [input.initialItem] : []);
    this.store.create({ id: input.id, name, initialItem: first, owner: input.owner });
    for (const item of rest.slice(0, TRIP_ITEMS_MAX - 1)) this.store.addItem(input.id, item);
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

  async addItem(tripId: string, item: TravelTripItem): Promise<TripsResult<ItemChange>> {
    const trip = this.find(tripId);
    if (!trip) return fail('not_found');
    if (trip.items.length >= TRIP_ITEMS_MAX && !trip.items.some(existing => existing.id === item.id)) {
      return fail('invalid', `A trip holds at most ${TRIP_ITEMS_MAX} places.`);
    }
    this.store.addItem(tripId, item);
    return ok(NO_REV);
  }

  async removeItem(tripId: string, itemId: string): Promise<TripsResult<ItemChange>> {
    if (!this.find(tripId)) return fail('not_found');
    this.store.removeItem(tripId, itemId);
    return ok(NO_REV);
  }

  /** Forgets every local trip: after an import into the workspace. */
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
