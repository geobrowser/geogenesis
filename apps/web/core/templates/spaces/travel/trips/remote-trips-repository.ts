import type { TravelTrip, TravelTripItem } from './trip-model';
import {
  type ItemChange,
  TripsError,
  type TripsRepository,
  type TripsResult,
  fail,
  isTripsErrorCode,
  ok,
  okVoid,
} from './trips-repository';

export const TRIPS_ROUTE = '/api/travel/trips';

/** The browser's view of the workspace trips: the trips route, which acts under the Relay session cookie. */
export class RemoteTripsRepository implements TripsRepository {
  readonly kind = 'relay' as const;
  private readonly send: typeof fetch;

  constructor(send: typeof fetch = (...args) => fetch(...args)) {
    this.send = send;
  }

  async list(): Promise<TripsResult<readonly TravelTrip[]>> {
    const result = await this.call('GET');
    if (!result.ok) return result;
    const trips = (result.value as { trips?: unknown }).trips;
    return Array.isArray(trips) ? ok(trips as TravelTrip[]) : fail('unavailable');
  }

  async create(input: {
    id: string;
    name: string;
    initialItem?: TravelTripItem;
    items?: readonly TravelTripItem[];
  }): Promise<TripsResult<TravelTrip>> {
    const result = await this.call('POST', {
      op: 'create',
      tripId: input.id,
      name: input.name,
      item: input.initialItem,
      items: input.items,
    });
    if (!result.ok) return result;
    const trip = (result.value as { trip?: TravelTrip }).trip;
    return trip ? ok(trip) : fail('unavailable');
  }

  rename(tripId: string, name: string) {
    return this.done(this.call('POST', { op: 'rename', tripId, name }));
  }

  delete(tripId: string) {
    return this.done(this.call('POST', { op: 'delete', tripId }));
  }

  addItem(tripId: string, item: TravelTripItem, baseRev?: number) {
    return this.itemChange(this.call('POST', { op: 'addItem', tripId, item, rev: baseRev }));
  }

  removeItem(tripId: string, itemId: string, baseRev?: number) {
    return this.itemChange(this.call('POST', { op: 'removeItem', tripId, itemId, rev: baseRev }));
  }

  private async itemChange(pending: Promise<TripsResult<unknown>>): Promise<TripsResult<ItemChange>> {
    const result = await pending;
    if (!result.ok) return result;
    const rev = (result.value as { rev?: unknown }).rev;
    return ok({ rev: typeof rev === 'number' ? rev : null });
  }

  private async done(pending: Promise<TripsResult<unknown>>): Promise<TripsResult<void>> {
    const result = await pending;
    return result.ok ? okVoid : result;
  }

  /** One call; a `session_stale` (a refresh lost to a concurrent one) is retried once with the newer cookie. */
  private async call(method: 'GET' | 'POST', body?: Record<string, unknown>): Promise<TripsResult<unknown>> {
    const first = await this.attempt(method, body);
    if (first !== 'session_stale') return first;
    const second = await this.attempt(method, body);
    return second === 'session_stale' ? fail('sign_in_required') : second;
  }

  private async attempt(
    method: 'GET' | 'POST',
    body?: Record<string, unknown>
  ): Promise<TripsResult<unknown> | 'session_stale'> {
    let response: Response;
    try {
      response = await this.send(TRIPS_ROUTE, {
        method,
        credentials: 'same-origin',
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (error) {
      return fail('unavailable', undefined, error);
    }
    const value: unknown = await response.json().catch(() => null);
    if (response.ok) return ok(value ?? {});
    const code = (value as { error?: unknown } | null)?.error;
    if (code === 'session_stale') return 'session_stale';
    if (isTripsErrorCode(code)) return { ok: false, error: new TripsError(code) };
    if (response.status === 401) return fail('sign_in_required');
    if (response.status === 409 && code === 'account_changed') return fail('account_changed');
    if (response.status === 400) return fail('invalid');
    return fail('unavailable');
  }
}
