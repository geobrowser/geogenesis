import { IdUtils, Position } from '@geoprotocol/geo-sdk/lite';

import { parseISO } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import { IntlMessageFormat } from 'intl-messageformat';
import { validate as uuidValidate, version as uuidVersion } from 'uuid';

import { toSignIn as toSignInLink } from '~/core/auth/sign-in-deep-link';
import {
  FILEBASE_GATEWAY_READ_PATH,
  LIGHTHOUSE_GATEWAY_READ_PATH,
  PINATA_GATEWAY_READ_PATH,
  ROOT_SPACE,
} from '~/core/constants';
import { toDebatesPanel as toDebatesPanelLink } from '~/core/debates/debates-panel-deep-link';
import { DEBATES_ORIGIN, IS_DEBATES_APP } from '~/core/environment/app-variant';
import { EntityId, ProposalStatus } from '~/core/io/substream-schema';

import { Proposal } from '../io/dto/proposals';
import { SubstreamVote } from '../io/substream-schema';
import { Profile, Relation, Row } from '../types';

export const NavUtils = {
  toRoot: () => '/root',
  toExplore: () => '/explore',
  /**
   * Explore, with the Privy sign-in modal opening on arrival. Built for the marketing site's
   * "Sign in / Sign up" button — see `core/auth/sign-in-deep-link` for the param contract.
   */
  toSignIn: toSignInLink,
  /**
   * Any page, with the debates hub opening on arrival — optionally on a named tab. See
   * `core/debates/debates-panel-deep-link` for the param contract.
   */
  toDebatesPanel: toDebatesPanelLink,
  toHome: () => `/home`,
  toAdmin: (spaceId: string) => `/space/${spaceId}/access-control`,
  toSpace: (spaceId: string) => (spaceId === ROOT_SPACE ? `/root` : `/space/${spaceId}`),
  toBounties: () => '/bounties',
  toNewBounty: (spaceId: string) => `/space/${spaceId}/bounties/new`,
  // A bounty is a regular entity; its detail page is the entity page.
  toBounty: (spaceId: string, bountyId: string) => `/space/${spaceId}/${bountyId}`,
  toCommunity: (spaceId: string) => `/space/${spaceId}/community`,
  toCommunityLeaderboard: (spaceId: string, period?: string) => {
    const base = `${NavUtils.toCommunity(spaceId)}/leaderboard`;
    return period && period !== 'week' ? `${base}?period=${period}` : base;
  },
  toProposal: (spaceId: string, proposalId: string, from?: string, governanceHomeReturnSearch?: string) => {
    const params = new URLSearchParams();
    params.set('proposalId', proposalId);
    if (from) params.set('from', from);
    if (from === 'home' && governanceHomeReturnSearch && governanceHomeReturnSearch.length > 0) {
      params.set('returnSearch', governanceHomeReturnSearch);
    }
    return `/space/${spaceId}/governance?${params.toString()}`;
  },
  toEntity: (
    spaceId: string,
    newEntityId: string,
    editParam?: boolean,
    newEntityName?: string,
    options?: { tabId?: string }
  ) => {
    const params = new URLSearchParams();
    if (editParam) {
      params.set('edit', 'true');
    }
    if (editParam && newEntityName) {
      params.set('entityName', newEntityName);
    }
    if (options?.tabId) {
      params.set('tabId', options.tabId);
    }
    const qs = params.toString();
    return `/space/${spaceId}/${newEntityId}${qs ? `?${qs}` : ''}`;
  },
  toImport: (spaceId: string, editParam = true) => {
    return `/space/${spaceId}/import${editParam ? '?edit=true' : ''}`;
  },
  toSpaceProfileActivity: (spaceId: string, spaceIdParam?: string) => {
    if (spaceIdParam) {
      return `/space/${spaceId}/activity?spaceId=${spaceIdParam}`;
    }

    return `/space/${spaceId}/activity`;
  },
  toProfileActivity: (spaceId: string, entityId: string, spaceIdParam?: string) => {
    if (spaceIdParam) {
      return `/space/${spaceId}/${entityId}/activity?spaceId=${spaceIdParam}`;
    }

    return `/space/${spaceId}/${entityId}/activity`;
  },
};

export function groupBy<T, U extends PropertyKey>(values: T[], projection: (value: T) => U) {
  const result: { [key in PropertyKey]: T[] } = {};

  for (const value of values) {
    const key = projection(value);

    if (key in result) {
      result[key].push(value);
    } else {
      result[key] = [value];
    }
  }

  return result;
}

export function formatShortAddress(address: string): string {
  return address.slice(0, 8) + '...' + address.slice(-6);
}

export class GeoNumber {
  static defaultFormat = 'precision-unlimited';

  static format(value?: string | number, formatPattern?: string, currencySymbol: string = '', locale = 'en') {
    const safeFormatPattern = typeof formatPattern === 'string' ? formatPattern.trim() : undefined;

    try {
      const numericValue = typeof value === 'string' ? parseFloat(value) : value;

      if (numericValue === undefined || isNaN(numericValue)) {
        throw new Error('Invalid number');
      }

      const bareFormat = safeFormatPattern?.replace(/^::/, '');
      const compactUnit: Record<string, { divisor: number; suffix: string }> = {
        K: { divisor: 1_000, suffix: 'K' },
        M: { divisor: 1_000_000, suffix: 'M' },
        B: { divisor: 1_000_000_000, suffix: 'B' },
        T: { divisor: 1_000_000_000_000, suffix: 'T' },
      };

      if (bareFormat && compactUnit[bareFormat]) {
        const { divisor, suffix } = compactUnit[bareFormat];
        const scaled = numericValue / divisor;
        const formattedScaled = new Intl.NumberFormat(locale, {
          useGrouping: false,
          maximumFractionDigits: 12,
          minimumFractionDigits: 0,
        }).format(scaled);

        // Intl can return "0" or "0.000000000000"; normalize.
        const normalized = formattedScaled.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

        return `${currencySymbol}${normalized}${suffix}`;
      }

      const tryFormat = (pattern: string) => {
        const normalized = pattern.startsWith('::') ? pattern : `::${pattern}`;
        const message = new IntlMessageFormat(`{value, number, ${normalized}}`, locale);
        return `${currencySymbol}${message.format({ value: numericValue })}`;
      };

      const primaryPattern =
        safeFormatPattern && safeFormatPattern.length > 0 ? safeFormatPattern : GeoNumber.defaultFormat;

      try {
        // First, try the user-specified or property-specified pattern
        return tryFormat(primaryPattern);
      } catch (primaryError) {
        console.warn(
          `Unable to format number with pattern "${safeFormatPattern}". Falling back to default pattern "${GeoNumber.defaultFormat}".`,
          primaryError
        );

        // If the primary pattern already was the default, rethrow to be handled below
        if (primaryPattern === GeoNumber.defaultFormat) {
          throw primaryError;
        }

        // Fallback to a safe default ICU skeleton
        return tryFormat(GeoNumber.defaultFormat);
      }
    } catch (e) {
      console.error(`Unable to format number: "${value}" with format: "${safeFormatPattern}".`, e);
      return value;
    }
  }
}

export class GeoPoint {
  static readonly MIN_LAT = -90;
  static readonly MAX_LAT = 90;
  static readonly MIN_LNG = -180;
  static readonly MAX_LNG = 180;

  static clampLatForMap(lat: number): number {
    return Math.max(GeoPoint.MIN_LAT, Math.min(GeoPoint.MAX_LAT, lat));
  }

  static clampLngForMap(lng: number): number {
    return Math.max(GeoPoint.MIN_LNG, Math.min(GeoPoint.MAX_LNG, lng));
  }

  /**
   * Parses coordinates from a string format like "lat, lon" into separate latitude and longitude values
   * @param value - String containing latitude and longitude separated by a comma
   * @returns An object with parsed latitude and longitude values, or null if parsing fails
   */
  static parseCoordinates(value?: string): { latitude: number; longitude: number } | null {
    if (!value) return null;

    try {
      const coordParts = value.split(',').map(part => part.trim());
      if (coordParts.length !== 2) return null;

      const latitude = parseFloat(coordParts[0]);
      const longitude = parseFloat(coordParts[1]);

      if (isNaN(latitude) || isNaN(longitude)) return null;

      return {
        latitude: GeoPoint.clampLatForMap(latitude),
        longitude: GeoPoint.clampLngForMap(longitude),
      };
    } catch {
      console.error(`Unable to parse coordinates: "${value}"`);
      return null;
    }
  }

  /**
   * Formats coordinates as a string
   * @param latitude - Latitude value
   * @param longitude - Longitude value
   * @returns Formatted coordinate string
   */
  static formatCoordinates(latitude: number, longitude: number): string {
    return `${latitude}, ${longitude}`;
  }

  /**
   * Fetches coordinates from Mapbox using a mapbox ID
   * @param mapboxId - The Mapbox place ID
   * @returns Promise containing latitude and longitude coordinates
   */
  static async fetchCoordinatesFromMapbox(mapboxId: string): Promise<{ latitude: number; longitude: number } | null> {
    try {
      let sessionToken = sessionStorage.getItem('mapboxSessionToken');

      if (!sessionToken) {
        sessionToken = crypto.randomUUID();
        sessionStorage.setItem('mapboxSessionToken', sessionToken);
      }

      const response = await fetch(
        `/api/places/coordinates?mapboxId=${encodeURIComponent(mapboxId)}&sessionToken=${sessionToken}`
      );
      const data = await response.json();

      if (data && typeof data.latitude === 'number' && typeof data.longitude === 'number') {
        return { latitude: data.latitude, longitude: data.longitude };
      }

      return null;
    } catch (error) {
      console.error('Failed to fetch coordinates from Mapbox:', error);
      return null;
    }
  }
}

export class GeoDate {
  static defaultFormat = 'MMM d, yyyy - h:mmaaa';
  static intervalDelimiter = '/';

  /**
   * We return blocktime from the subgraph for createdAt and updatedAt fields.
   * JavaScript date expects milliseconds, so we need to convert from seconds.
   */
  static fromGeoTime(value: number) {
    return new Date(value * 1000);
  }

  static toGeoTime(value: number) {
    return Math.floor(value / 1000);
  }

  static isValidDate(date: Date): date is Date {
    return date instanceof Date && !isNaN(date.getMilliseconds());
  }

  // Geo DateField expects ISO strings to be set in UTC time.
  static toISOStringUTC({
    day,
    month,
    year,
    hour,
    minute,
  }: {
    day: string;
    month: string;
    year: string;
    hour: string;
    minute: string;
  }): string {
    if (hour === '') {
      return new Date(`${year}-${month}-${day}`).toISOString();
    }

    let paddedHour = hour;
    let paddedMinute = minute;

    if (Number(minute) < 10 && minute !== '') {
      paddedMinute = minute.padStart(2, '0');
    }

    if (Number(hour) < 10 && hour !== '') {
      paddedHour = hour.padStart(2, '0');
    }

    if (minute === '') {
      paddedMinute = '00';
    }

    if (hour === '') {
      paddedHour = '00';
    }

    try {
      const isoDate = new Date(`${year}-${month}-${day}T${paddedHour}:${paddedMinute}:00.000+00:00`); // UTC
      return isoDate.toISOString();
    } catch (e) {
      console.error('failed parsing UTC', e);
      throw e;
    }
  }

  static toISOStringLocal({
    day,
    month,
    year,
    hour,
    minute,
  }: {
    day: string;
    month: string;
    year: string;
    hour: string;
    minute: string;
  }): string {
    let paddedHour = hour;
    let paddedMinute = minute;

    if (Number(minute) < 10 && minute !== '') {
      paddedMinute = minute.padStart(2, '0');
    }

    if (Number(hour) < 10 && hour !== '') {
      paddedHour = hour.padStart(2, '0');
    }

    if (minute === '') {
      paddedMinute = '00';
    }

    if (hour === '') {
      paddedHour = '00';
    }

    try {
      const localDate = new Date(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(paddedHour),
        Number(paddedMinute),
        0,
        0
      );
      return localDate.toISOString();
    } catch (e) {
      console.error('failed parsing local datetime', e);
      throw e;
    }
  }

  /**
   * Normalizes a stored date/time value to a full ISO string that `new Date()` can parse.
   * Handles RFC 3339 date-only ("2024-01-15"), time-only ("14:30:00Z"),
   * datetime ("2024-01-15T14:30:00Z"), and full ISO strings ("2024-01-15T14:30:00.000Z").
   */
  static toFullISOString(dateString: string): string {
    if (!dateString) return dateString;

    // Time-only: "HH:MM:SSZ" or "HH:MM:SS±HH:MM" — prefix with epoch date
    if (/^\d{2}:\d{2}:\d{2}/.test(dateString)) {
      return `1970-01-01T${dateString}`;
    }

    // Date-only: "YYYY-MM-DD", optionally with a trailing "Z" (no T or time portion). The profile's
    // work and education dates are written as "YYYY-MM-01Z". V8 parses that as-is but Safari's
    // `Date` returns NaN for it, so it has to be expanded here rather than left to the engine.
    const dateOnly = /^(\d{4}-\d{2}-\d{2})Z?$/.exec(dateString);
    if (dateOnly) {
      return `${dateOnly[1]}T00:00:00.000Z`;
    }

    return dateString;
  }

  // Geo DateField parses ISO strings in UTC time into day, month, year, hour, minute.
  static fromISOStringUTC(dateString: string): {
    day: string;
    month: string;
    year: string;
    hour: string;
    minute: string;
    meridiem: 'am' | 'pm';
  } {
    const normalized = GeoDate.toFullISOString(dateString);
    const date = new Date(normalized);
    const isDate = GeoDate.isValidDate(date);
    const day = isDate ? date.getUTCDate().toString() : '';
    const month = isDate ? (date.getUTCMonth() + 1).toString() : '';
    const year = isDate ? date.getUTCFullYear().toString() : '';
    let hour = isDate ? date.getUTCHours().toString() : '';
    const minute = isDate ? date.getUTCMinutes().toString() : '';
    let meridiem = isDate && hour !== '' ? (Number(hour) < 12 ? 'am' : 'pm') : 'am';

    if (hour !== '' && Number(hour) > 12) {
      const hourAsNumber = Number(hour);
      hour = (hourAsNumber - 12).toString();
    }

    if (hour !== '' && Number(hour) === 0) {
      hour = '12';
      meridiem = 'am';
    }

    return { day, month, year, hour, minute, meridiem: meridiem as 'am' | 'pm' };
  }

  /** Parses a stored UTC ISO string into day/month/year/hour/minute in the user's local timezone. */
  static fromISOStringLocal(dateString: string): {
    day: string;
    month: string;
    year: string;
    hour: string;
    minute: string;
    meridiem: 'am' | 'pm';
  } {
    const normalized = GeoDate.toFullISOString(dateString);
    const date = new Date(normalized);
    const isDate = GeoDate.isValidDate(date);
    const day = isDate ? date.getDate().toString() : '';
    const month = isDate ? (date.getMonth() + 1).toString() : '';
    const year = isDate ? date.getFullYear().toString() : '';
    let hour = isDate ? date.getHours().toString() : '';
    const minute = isDate ? date.getMinutes().toString() : '';
    let meridiem = isDate && hour !== '' ? (Number(hour) < 12 ? 'am' : 'pm') : 'am';

    if (hour !== '' && Number(hour) > 12) {
      hour = (Number(hour) - 12).toString();
    }

    if (hour !== '' && Number(hour) === 0) {
      hour = '12';
      meridiem = 'am';
    }

    return { day, month, year, hour, minute, meridiem: meridiem as 'am' | 'pm' };
  }

  static isLeapYear(year: number): boolean {
    return year % 4 === 0;
  }

  static isMonth30Days(month: number): boolean {
    return [4, 6, 9, 11].includes(month);
  }

  private static validateFormat = (format?: string) => {
    if (!format || typeof format !== 'string') {
      return this.defaultFormat;
    }

    try {
      const testDate = new Date();
      formatInTimeZone(testDate, 'UTC', format);
      return format;
    } catch {
      console.warn(`Invalid date format: "${format}". Using default format instead.`);
      return this.defaultFormat;
    }
  };

  static toggleDateInterval = (dateIsoString?: string): string => {
    if (!dateIsoString) {
      return '';
    }

    if (this.isDateInterval(dateIsoString)) {
      const [startDateString] = dateIsoString.split(this.intervalDelimiter).map(d => d.trim());
      return startDateString;
    }
    return `${dateIsoString}${this.intervalDelimiter}${dateIsoString}`;
  };

  static isDateInterval = (dateString?: string): boolean => {
    if (!dateString) {
      return false;
    }

    return dateString.includes(this.intervalDelimiter);
  };

  static format = (dateIsoString: string, displayFormat?: string) => {
    try {
      const validatedFormat = this.validateFormat(displayFormat);

      if (this.isDateInterval(dateIsoString)) {
        const [startDateString, endDateString] = dateIsoString.split(this.intervalDelimiter).map(d => d.trim());

        const startDate = parseISO(GeoDate.toFullISOString(startDateString));
        const endDate = parseISO(GeoDate.toFullISOString(endDateString));

        const formattedStartDate = formatInTimeZone(startDate, 'UTC', validatedFormat);
        const formattedEndDate = formatInTimeZone(endDate, 'UTC', validatedFormat);

        return `${formattedStartDate} — ${formattedEndDate}`;
      }

      const date = parseISO(GeoDate.toFullISOString(dateIsoString));
      return formatInTimeZone(date, 'UTC', validatedFormat);
    } catch (e) {
      console.error(`Unable to format date: "${dateIsoString}" with format: "${displayFormat}".`, e);
      return dateIsoString;
    }
  };
}

// IPFS read gateways in fallback priority order, so content pinned on any
// provider still resolves.
const IPFS_GATEWAYS = [FILEBASE_GATEWAY_READ_PATH, PINATA_GATEWAY_READ_PATH, LIGHTHOUSE_GATEWAY_READ_PATH];

/** Number of gateways in the fallback chain. */
export const IPFS_GATEWAY_COUNT = IPFS_GATEWAYS.length;

// Extract the IPFS CID from a known gateway URL, ipfs:// URI, or raw hash.
export const getImageHash = (value: string) => {
  for (const gateway of IPFS_GATEWAYS) {
    if (value.startsWith(gateway)) return value.slice(gateway.length);
  }
  const ipfsPathIndex = value.indexOf('/ipfs/');
  if (ipfsPathIndex !== -1) {
    return value.slice(ipfsPathIndex + '/ipfs/'.length);
  }
  if (value.startsWith('ipfs://')) {
    const [, hash] = value.split('ipfs://');
    return hash;
  }
  return value;
};

// Resolve an ipfs:// value to a gateway URL at the given fallback level
// (0 = Filebase, 1 = Pinata, 2 = Lighthouse); levels past the end clamp to the
// last gateway. Non-ipfs values (http, paths) pass through unchanged.
export const getImagePathAtLevel = (value: string, level: number) => {
  if (!value.startsWith('ipfs://')) return value;
  const index = Math.min(Math.max(level, 0), IPFS_GATEWAYS.length - 1);
  return `${IPFS_GATEWAYS[index]}${getImageHash(value)}`;
};

// Primary gateway (Filebase). For single-shot callers with no runtime fallback.
export const getImagePath = (value: string) => getImagePathAtLevel(value, 0);

// Image values are free-text entity properties, so an author can type anything.
// next/image throws on a src that is neither root-relative nor an absolute URL,
// which kills the whole page that rendered it.
//
// The scheme is checked too, not just the syntax: `mailto:`, `javascript:`, `file:`
// and `blob:` all parse as URLs and none of them is a picture.
//
// No `ipfs:` here, deliberately. This runs *after* `getImagePathAtLevel`, so a value
// the resolver understood is already `https:` by now; the only `ipfs:` strings that
// can reach this point are the ones it declined to rewrite — `ipfs:QmAbc` without
// the slashes, `IPFS://` with the wrong case — and admitting those would hand
// next/image a src it cannot load.
//
// Server-side card rendering asks a stricter question again: see `toSatoriImageSrc`,
// which additionally rejects the relative forms a browser resolves happily.
const RENDERABLE_IMAGE_PROTOCOLS = new Set(['http:', 'https:']);

export const isRenderableImageSrc = (src: string) => {
  if (src.startsWith('/')) return true;

  let parsed: URL;
  try {
    parsed = new URL(src);
  } catch {
    return false;
  }

  // Only an image data URL is a picture; `data:text/html,...` parses just as happily.
  if (parsed.protocol === 'data:') return src.startsWith('data:image/');

  return RENDERABLE_IMAGE_PROTOCOLS.has(parsed.protocol);
};

/**
 * Hosts whose images may go through our own image optimizer.
 *
 * Derived from `IPFS_GATEWAYS` rather than restated, so adding a gateway cannot silently create a
 * class of image that renders unoptimized forever with nobody noticing.
 */
const OPTIMIZABLE_HOSTS = new Set(
  IPFS_GATEWAYS.map(gateway => new URL(gateway).hostname).concat(
    ['geobrowser.io', 'www.geobrowser.io'],
    IS_DEBATES_APP ? [new URL(DEBATES_ORIGIN).hostname] : []
  )
);

/**
 * May this image be served through `/_next/image`?
 *
 * **Image values are free-text entity properties — an author can type any URL** — and
 * `getImagePathAtLevel` passes non-IPFS values through unchanged. With `remotePatterns` set to
 * `hostname: '**'`, that made the optimizer an open proxy: anyone could call
 * `/_next/image?url=<any https url>` and have our deployment fetch, decode, resize and re-serve
 * arbitrary remote content from our domain, under our certificate, on our bill (GEO-2984).
 *
 * The obvious fix — enumerate the hosts we use and narrow `remotePatterns` — does not work here,
 * because "the hosts we use" is not a closed set: an entity's image can legitimately be any URL
 * someone typed, and a host missed off the list renders as a broken image with no error anywhere.
 *
 * So the split is by *who fetches it*, not by whether it may be shown. Images from hosts we
 * control go through the optimizer. Anything else is handed to the browser as-is, which still
 * renders it — from its own origin, at its own expense, under its own name.
 *
 * `unoptimized` short-circuits `generateImgAttrs` before the default loader runs, so an
 * unoptimized src is never checked against `remotePatterns` either. That is what lets the config
 * be narrowed to the hosts that actually reach the optimizer without breaking anything else.
 */
export const isOptimizableImageSrc = (src: string) => {
  // Same-origin: our own static assets and API routes.
  if (src.startsWith('/')) return true;

  try {
    return OPTIMIZABLE_HOSTS.has(new URL(src).hostname);
  } catch {
    // Not a URL we can reason about. `isRenderableImageSrc` decides whether it renders at all;
    // for this question the safe answer is "do not put it through our optimizer".
    return false;
  }
};

export const getVideoHash = getImageHash;
export const getVideoPathAtLevel = getImagePathAtLevel;
export const getVideoPath = (value: string) => getImagePathAtLevel(value, 0);

export function getRandomArrayItem(array: string[]) {
  const randomIndex = Math.floor(Math.random() * array.length);
  return array[randomIndex];
}

export const sleepWithCallback = async (callback: () => void, ms: number) => {
  await new Promise(resolve => {
    setTimeout(() => {
      callback();
      resolve(null);
    }, ms);
  });
};

/**
 * Provides structured logging for Geo.
 * @param requestId - A unique identifier for the request. This should be used across all logs for a single request/workflow.
 * @param message - The message to log.
 * @param account - The account that initiated the request. This is usually the user's wallet address. This helps debug user-specific
 *                  issues.
 * @param level - The log level. Defaults to 'info'.
 */
export function slog({
  requestId,
  message,
  account,
  level,
}: {
  requestId: string;
  message: string;
  account?: `0x${string}`;
  level?: 'log' | 'info' | 'warn' | 'error';
}) {
  if (!level) {
    level = 'info';
  }

  console[level](
    `${level.toUpperCase()}  ${new Date().toISOString()}  account: ${
      account ? account : 'NULL'
    }  requestId: ${requestId} – ${message}`
  );
}

export const sleep = (delay: number) => new Promise(resolve => setTimeout(resolve, delay));

export function toTitleCase(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

export function getProposalName(proposal: { name: string; type: Proposal['type']; space: Proposal['space'] }) {
  // A space's name is nullable — it lives on the space's home entity, which is empty
  // during the indexer-lag window after creation. Interpolating it blindly rendered
  // titles like "Update governance settings for null", so drop the qualifier instead
  // of naming a space we can't name.
  const inSpace = proposal.space.name ? ` ${proposal.space.name}` : '';

  switch (proposal.type) {
    case 'ADD_EDIT':
      return proposal.name;
    case 'ADD_EDITOR':
      return `Add editor to${inSpace || ' space'}`;
    case 'REMOVE_EDITOR':
      return `Remove editor from${inSpace || ' space'}`;
    case 'ADD_MEMBER':
      return `Add member to${inSpace || ' space'}`;
    case 'REMOVE_MEMBER':
      return `Remove member from${inSpace || ' space'}`;
    case 'ADD_SUBSPACE':
      return `Add space to${inSpace || ' space'}`;
    case 'REMOVE_SUBSPACE':
      return `Remove space from${inSpace || ' space'}`;
    // UNSET_TOPIC is normalized to SET_TOPIC by the proposal DTO, so it never lands here.
    case 'SET_TOPIC':
      return `Set topic for${inSpace || ' space'}`;
    case 'UPDATE_VOTING_SETTINGS':
      return proposal.space.name
        ? `Update governance settings for ${proposal.space.name}`
        : 'Update governance settings';
  }
}

export function getMembershipProposalDisplayName(type: Proposal['type'], targetProfile: Profile): string {
  const targetName = targetProfile.name ?? targetProfile.address ?? targetProfile.id;
  switch (type) {
    case 'ADD_MEMBER':
      return `Add ${targetName} as member`;
    case 'REMOVE_MEMBER':
      return `Remove ${targetName} as member`;
    case 'ADD_EDITOR':
      return `Add ${targetName} as editor`;
    case 'REMOVE_EDITOR':
      return `Remove ${targetName} as editor`;
    default:
      return targetName;
  }
}

export function deriveProposalStatus(executedAt: string | null, endTime: number): ProposalStatus {
  if (executedAt) return 'ACCEPTED';
  // v2 contracts: the voting window opens on the first vote, so endTime is 0
  // until then. Treat a zero endTime as "not started" rather than "already
  // ended" to avoid falsely reporting fresh un-voted proposals as REJECTED.
  const now = Math.floor(Date.now() / 1000);
  if (endTime > 0 && endTime < now) return 'REJECTED';
  return 'PROPOSED';
}

export function getIsProposalEnded(status: Proposal['status'], endTime: number) {
  return status === 'REJECTED' || status === 'ACCEPTED' || (endTime > 0 && endTime < GeoDate.toGeoTime(Date.now()));
}

export function getIsProposalExecutable(proposal: Proposal, yesVotesPercentage: number) {
  return (
    getIsProposalEnded(proposal.status, proposal.endTime) && yesVotesPercentage > 50 && proposal.status !== 'ACCEPTED'
  );
}

export function getYesVotePercentage(votes: SubstreamVote[], votesCount: number) {
  if (votesCount === 0) {
    return 0;
  }

  return Math.floor((votes.filter(v => v.vote === 'ACCEPT').length / votesCount) * 100);
}

export function getNoVotePercentage(votes: SubstreamVote[], votesCount: number) {
  if (votesCount === 0) {
    return 0;
  }

  return Math.floor((votes.filter(v => v.vote === 'REJECT').length / votesCount) * 100);
}

export function getProposalTimeRemaining(endTime: number) {
  // Clamp at zero. A past endTime produced component-wise negatives that rendered as
  // "-19h -44m remaining" on Home — reachable whenever the proposal's block-derived
  // endTime trails wall-clock, which testnet's slow blocks make routine. A finished
  // proposal has no time remaining; callers distinguish ended from active via
  // getIsProposalEnded, not by the sign of these numbers.
  const timeRemaining = Math.max(0, endTime - GeoDate.toGeoTime(Date.now()));
  const days = Math.floor(timeRemaining / 86400);
  const hours = Math.floor((timeRemaining % 86400) / 3600);
  const minutes = Math.floor((timeRemaining % 3600) / 60);
  const seconds = Math.floor(timeRemaining % 60);

  return { days, hours, minutes, seconds };
}

/**
 * Resolves the current runtime's IANA timezone (e.g. "America/New_York"),
 * falling back to "UTC" if it can't be determined.
 *
 * NOTE: "viewer" here means the JS runtime this executes in. In the browser
 * that's the actual user's timezone, but during SSR / server actions / route
 * handlers it resolves to the *server's* timezone (typically UTC), NOT the
 * viewer's. Only call this in client components — or code guaranteed to run in
 * the browser — when you need the real viewer timezone. On the server, pass an
 * explicit timeZone to the formatting functions instead of relying on this
 * default.
 */
export function getViewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * Calendar date for when a proposal was submitted (voting start), in the viewer's timezone.
 * Same calendar year as `now`: "Feb 26". Other years: "Dec 31, 2025".
 */
export function formatGovernanceOutcomeDate(
  geoTimeSeconds: number,
  nowMs: number = Date.now(),
  timeZone: string = getViewerTimeZone()
): string {
  const date = GeoDate.fromGeoTime(geoTimeSeconds);
  const nowYear = formatInTimeZone(new Date(nowMs), timeZone, 'yyyy');
  const dateYear = formatInTimeZone(date, timeZone, 'yyyy');
  if (dateYear === nowYear) {
    return formatInTimeZone(date, timeZone, 'MMM d');
  }
  return formatInTimeZone(date, timeZone, 'MMM d, yyyy');
}

/** Time of day for when a proposal was submitted, in the viewer's timezone, e.g. "2:30pm". */
export function formatGovernanceOutcomeTime(geoTimeSeconds: number, timeZone: string = getViewerTimeZone()): string {
  return formatInTimeZone(GeoDate.fromGeoTime(geoTimeSeconds), timeZone, 'h:mmaaa');
}

/**
 * Single string date + time in the viewer's timezone. Prefer separate
 * `formatGovernanceOutcomeDate` + `formatGovernanceOutcomeTime` in flex layouts.
 */
export function formatGovernanceOutcomeDateTime(
  geoTimeSeconds: number,
  nowMs: number = Date.now(),
  timeZone: string = getViewerTimeZone()
): string {
  return `${formatGovernanceOutcomeDate(geoTimeSeconds, nowMs, timeZone)} · ${formatGovernanceOutcomeTime(geoTimeSeconds, timeZone)}`;
}
export const uuidValidateV4 = (uuid: string) => {
  if (!uuid) return false;

  return uuidValidate(uuid) && uuidVersion(uuid) === 4;
};

export const validateEntityId = (maybeEntityId: EntityId | string | null | undefined) => {
  if (typeof maybeEntityId !== 'string') return false;

  return IdUtils.isValid(maybeEntityId);
};

/**
 * Validates that a string is a valid space ID (bytes16 hex format).
 * Space IDs are 32 hex characters without 0x prefix.
 */
export const validateSpaceId = (maybeSpaceId: string | null | undefined): maybeSpaceId is string => {
  if (typeof maybeSpaceId !== 'string') return false;

  return IdUtils.isValid(maybeSpaceId);
};

export const getTabSlug = (label: string) => {
  return label
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .replace(/\s+/g, '-')
    .toLowerCase();
};

//For pagination rendering
export enum PagesPaginationPlaceholder {
  skip = '...',
}

const MAX_VISIBLE_PAGES = 7;

export const getPaginationPages = (totalPages: number, activePage: number) => {
  if (totalPages <= MAX_VISIBLE_PAGES) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const pages = [];

  // Always show first and second pages
  pages.push(1, 2);

  if (activePage <= 7) {
    // Current page is within first 7 pages: show 1 2 3 4 5 6 7 ... last
    for (let i = 3; i <= 7; i++) {
      pages.push(i);
    }
    pages.push(PagesPaginationPlaceholder.skip);
  } else if (activePage >= totalPages - 1) {
    // Current page is last or second-to-last: show 1 2 ... (last-5) through (last-1) last
    pages.push(PagesPaginationPlaceholder.skip);
    // Show at least 6 pages at the end (including the last page)
    const startPage = Math.max(totalPages - 5, 3); // Ensure we don't overlap with pages 1 and 2
    for (let i = startPage; i < totalPages; i++) {
      pages.push(i);
    }
  } else {
    // Current page is in the middle: show 1 2 ... (current-3) (current-2) (current-1) current ... last
    pages.push(PagesPaginationPlaceholder.skip);

    // Show 3 pages before current and current page itself
    for (let i = activePage - 3; i <= activePage; i++) {
      pages.push(i);
    }

    pages.push(PagesPaginationPlaceholder.skip);
  }

  // Always show last page
  pages.push(totalPages);
  return pages;
};

export function sortRelations(relations: Relation[]) {
  return [...relations].sort((a, b) => Position.compare(a.position ?? null, b.position ?? null));
}

export function sortRows(rows: Row[]) {
  return [...rows].sort((a, b) => Position.compare(a.position ?? null, b.position ?? null));
}

export function hasName(name: string | null | undefined): boolean {
  return Boolean(name?.trim());
}
