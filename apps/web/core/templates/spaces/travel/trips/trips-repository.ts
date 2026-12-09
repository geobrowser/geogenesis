import { TRIPS_MAX, TRIP_ITEMS_MAX, type TravelTrip, type TravelTripItem } from './trip-model';

/** Where a person's trips live (this browser or their Relay workspace); operations return results, never throw. */

export interface TripsRepository {
  readonly kind: 'local' | 'relay';
  list(): Promise<TripsResult<readonly TravelTrip[]>>;
  /** `id` comes from the caller, so a retried create names the same trip; one that exists is answered as is. */
  create(input: { id: string; name: string; initialItem?: TravelTripItem }): Promise<TripsResult<TravelTrip>>;
  rename(tripId: string, name: string): Promise<TripsResult<void>>;
  delete(tripId: string): Promise<TripsResult<void>>;
  /** Set operations on the trip's places, applied to what is stored now: repeating one changes nothing. */
  addItem(tripId: string, item: TravelTripItem): Promise<TripsResult<void>>;
  removeItem(tripId: string, itemId: string): Promise<TripsResult<void>>;
}

/**
 * Retry after: sign_in_required (sign in), unavailable, conflict (another device saved first). Read
 * again first: outcome_unknown (the save may have landed). Final: the rest.
 */
export const TRIPS_ERROR_CODES = [
  'sign_in_required',
  'account_changed',
  'unavailable',
  'refused',
  'conflict',
  'outcome_unknown',
  'not_found',
  'invalid',
  'trip_full',
  'trips_full',
  'storage',
] as const;

export type TripsErrorCode = (typeof TRIPS_ERROR_CODES)[number];

export class TripsError extends Error {
  readonly code: TripsErrorCode;
  constructor(code: TripsErrorCode, message: string = defaultMessage(code), options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TripsError';
    this.code = code;
  }
}

export type TripsResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: TripsError };

export const ok = <T>(value: T): TripsResult<T> => ({ ok: true, value });
export const okVoid: TripsResult<void> = { ok: true, value: undefined };
export const fail = <T = never>(code: TripsErrorCode, message?: string, cause?: unknown): TripsResult<T> => ({
  ok: false,
  error: new TripsError(code, message, cause === undefined ? undefined : { cause }),
});

/** The value, or the error thrown: for React Query, which settles on a throw. */
export function unwrap<T>(result: TripsResult<T>): T {
  if (!result.ok) throw result.error;
  return result.value;
}

export function isTripsErrorCode(value: unknown): value is TripsErrorCode {
  return typeof value === 'string' && (TRIPS_ERROR_CODES as readonly string[]).includes(value);
}

function defaultMessage(code: TripsErrorCode): string {
  switch (code) {
    case 'sign_in_required':
      return 'Sign in to save your trips.';
    case 'account_changed':
      return 'You switched accounts. Reload to see this account’s trips.';
    case 'unavailable':
      return 'Trips are unavailable right now. Try again in a moment.';
    case 'refused':
      return 'Your trip could not be saved.';
    case 'conflict':
      return 'This trip changed on another device. Try again.';
    case 'outcome_unknown':
      return 'Your change may still be saving. Your trips will show it once it is saved.';
    case 'not_found':
      return 'This trip no longer exists.';
    case 'invalid':
      return 'Check the trip name and try again.';
    case 'trip_full':
      return `A trip holds at most ${TRIP_ITEMS_MAX} places.`;
    case 'trips_full':
      return `You can keep up to ${TRIPS_MAX} trips.`;
    case 'storage':
      return 'This browser could not save your trip.';
  }
}
