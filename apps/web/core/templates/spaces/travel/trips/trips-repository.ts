import type { TravelTrip, TravelTripItem } from './trip-model';

/** Where a person's trips live (this browser or their Relay workspace); operations return results, never throw. */
/** The trip's revision after a place change; null where trips carry none. */
export type ItemChange = { readonly rev: number | null };

export interface TripsRepository {
  readonly kind: 'local' | 'relay';
  list(): Promise<TripsResult<readonly TravelTrip[]>>;
  /**
   * `id` comes from the caller, so a retried create names the same trip; one that exists is answered
   * as is. `items` (an import) is the whole place list; `owner` tags local trips with the wallet.
   */
  create(input: {
    id: string;
    name: string;
    initialItem?: TravelTripItem;
    items?: readonly TravelTripItem[];
    owner?: string;
  }): Promise<TripsResult<TravelTrip>>;
  rename(tripId: string, name: string): Promise<TripsResult<void>>;
  delete(tripId: string): Promise<TripsResult<void>>;
  /** `baseRev`: the trip revision the change was made against; `conflict` when the trip moved on. */
  addItem(tripId: string, item: TravelTripItem, baseRev?: number): Promise<TripsResult<ItemChange>>;
  removeItem(tripId: string, itemId: string, baseRev?: number): Promise<TripsResult<ItemChange>>;
}

/**
 * Retry after: sign_in_required (sign in), unavailable. Read again first: conflict (outcome unknown).
 * Final: account_changed, refused, not_found, invalid (checked before sending), storage (browser).
 */
export type TripsErrorCode =
  'sign_in_required' | 'account_changed' | 'unavailable' | 'refused' | 'conflict' | 'not_found' | 'invalid' | 'storage';

export const TRIPS_ERROR_CODES: readonly TripsErrorCode[] = [
  'sign_in_required',
  'account_changed',
  'unavailable',
  'refused',
  'conflict',
  'not_found',
  'invalid',
  'storage',
];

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
      return 'Your trips changed elsewhere. Reload and try again.';
    case 'not_found':
      return 'This trip no longer exists.';
    case 'invalid':
      return 'Check the trip name and try again.';
    case 'storage':
      return 'This browser could not save your trip.';
  }
}
