import { ID } from '~/core/id';
import { isValidId } from '~/core/utils/space-url';

/**
 * Manifest of the GeoDB-backed spaces, the one list of their ids. Client-safe and dependency-free, so
 * the route gate, the registry and `partials/main.tsx` all read the same ids.
 */

export const TRAVEL_SPACE_ID = '50c40aa5b7284f6ebcc3c643deaa30f2';
/**
 * PROVISIONAL: the existing Gaia DAO space "Travel", linked for testing until Preston/Yaniv send the
 * final app -> Gaia space list.
 */
export const TRAVEL_GAIA_SPACE_ID = 'ee46a2be23c092579cbd41365b54a9e0';
export const TRAVEL_WORLD_DESTINATIONS_SPACE_ID = '175df800eba94814a18942ac6cfa95bb';
export const TRAVEL_GLOBAL_AIRLINES_SPACE_ID = 'b7f60ca9e8eb4bf6b1f3dd1b7057eac3';

/** The ranked city spaces under Travel's Cities hub, keyed by the city slug `ontology.ts` uses. */
export const TRAVEL_CITY_SPACE_IDS = {
  paris: '61559f89ee4447c3ad1dda9799fb57e1',
  tokyo: '434068c434ab44bc95f226612e2b829d',
  'new-york-city': '395e1c38cdda48248c313e833c3c708d',
  rome: '6f73718f9c634ad59f58ad82538ec211',
  london: 'ad51e2c83d1a43b4aef43614916647a5',
  kyoto: '9db6ccecf6274761ba1e97aa41d35794',
  'san-francisco': 'cd61f0ec783345aaa85603d394c8da30',
  'mexico-city': '33f3e36db67a49439fe68e2379d76378',
  barcelona: 'fb9b6fc1e7a34eeeb58973d50d79485e',
  lisbon: '12922a5b807648299bbb05dc6160bef9',
  istanbul: '90c962acf2c04501bd7a432ff8612eb7',
  amsterdam: '7915765807e34dd59fd4577817a35e94',
  bangkok: '0ab3998c92fa445b90ba2ba583496b6a',
  seoul: 'f5497f59f7624f59a98443e6caaae7df',
  singapore: '1d8a666bfe5a43ba95a9454855decf20',
  dubai: 'f62ff36e10814721bf5095c6296eb33d',
  sydney: '4411d5e4b02b4f1dbed2eb1508975aa9',
  florence: '1526020d21b44a2ea1e88be17ee5576a',
  prague: '026baa616ac44f98a21da8fdd9dc6dbe',
  athens: '2db1431da1de4dc3b637e31e9ad7d2bf',
  madrid: '99d57bb9c31b43f8aaf5582b31f03fa0',
  berlin: '8b8762af33f147adb339a936ba8dd063',
  vienna: 'dfb6d5c2823f449a95354af21bc78b98',
  venice: '43d96ad1819c4ab9821393872a27d348',
  dublin: 'cd443668c16a4b208ab25eab5e550c5a',
  edinburgh: '92692b66363840e8a620141abd788b44',
  chicago: 'fd253fd8783842c19ba96896df62713f',
  'los-angeles': 'c309bd4c88b24cce8a13b7125b467acf',
  miami: '58c5349f778a4a978c2715fa72ef5e37',
  montreal: '32c2b56fc6c140dba6b3487d9e6f884d',
  'hong-kong': '0d870321ba1140228f1565ef17e71e5f',
} as const;

export type TravelCitySlug = keyof typeof TRAVEL_CITY_SPACE_IDS;

/** Spaces whose entity pages render with Travel's templates. */
export const TRAVEL_ENTITY_SPACE_IDS: readonly string[] = [
  TRAVEL_SPACE_ID,
  TRAVEL_WORLD_DESTINATIONS_SPACE_ID,
  TRAVEL_GLOBAL_AIRLINES_SPACE_ID,
  ...Object.values(TRAVEL_CITY_SPACE_IDS),
];

export interface GeoDbSpaceManifestEntry {
  /** Keys the code-split loaders in `space-registry.ts`. */
  readonly slug: 'travel';
  /** Spaces whose home page this experience replaces. */
  readonly homeSpaceIds: readonly string[];
  /** Spaces whose entity pages (`/space/:spaceId/:entityId`) it renders. */
  readonly entitySpaceIds: readonly string[];
  readonly label: string;
  /** SEO description for the home page. */
  readonly description: string;
  /**
   * An existing Gaia DAO space linked to this app: its editors, members and Join bar, and its chat
   * as the app's Chat tab. Without one the app has neither (GeoDB ids are not Gaia spaces).
   */
  readonly gaiaSpaceId?: string;
}

export const GEODB_SPACE_MANIFEST: readonly GeoDbSpaceManifestEntry[] = [
  {
    slug: 'travel',
    homeSpaceIds: [TRAVEL_SPACE_ID],
    entitySpaceIds: TRAVEL_ENTITY_SPACE_IDS,
    label: 'Travel',
    description:
      'Explore world travel destinations, iconic attractions, curated city dining & stays, and interactive 2D/3D maps.',
    gaiaSpaceId: TRAVEL_GAIA_SPACE_ID,
  },
];

/** Options every lookup takes, so no caller can skip the gate (`geodb-spaces-gate.ts`). */
export interface GeoDbSpaceGate {
  readonly enabled: boolean;
}

/** The manifest entry whose home is `spaceId` (dashed or compact), or null. */
export function findGeoDbHomeSpace(spaceId: string, gate: GeoDbSpaceGate): GeoDbSpaceManifestEntry | null {
  if (!gate.enabled) return null;
  return GEODB_SPACE_MANIFEST.find(entry => entry.homeSpaceIds.some(id => ID.equals(id, spaceId))) ?? null;
}

/** The manifest entry that renders entity pages in `spaceId`, or null. */
export function findGeoDbEntitySpace(spaceId: string, gate: GeoDbSpaceGate): GeoDbSpaceManifestEntry | null {
  if (!gate.enabled) return null;
  return GEODB_SPACE_MANIFEST.find(entry => entry.entitySpaceIds.some(id => ID.equals(id, spaceId))) ?? null;
}

/** Returns true when a Space home owns its own full-width page chrome. */
export function isCustomGeoDbSpace(spaceId: string, gate: GeoDbSpaceGate): boolean {
  return findGeoDbHomeSpace(spaceId, gate) !== null;
}

/** Returns true when a Space's entity detail routes use custom templates. */
export function isCustomGeoDbEntitySpace(spaceId: string, gate: GeoDbSpaceGate): boolean {
  return findGeoDbEntitySpace(spaceId, gate) !== null;
}

/** Next's file-based share images (`opengraph-image`, plus its hashed variant) on a home or entity route. */
const SHARE_IMAGE_SEGMENT = /^(?:opengraph|twitter)-image(?:-[\w-]+)?$/;

/**
 * True for a `/space/...` path under a gated GeoDB space that no template serves (anything but a
 * home or an entity page, or their share images). Its layouts are bypassed, so `proxy.ts` 404s it.
 */
export function isUnservedGeoDbSpacePath(pathname: string, gate: GeoDbSpaceGate): boolean {
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length > 2 && SHARE_IMAGE_SEGMENT.test(segments[segments.length - 1]!)) segments.pop();
  const [root, spaceId, second, third] = segments;
  if (root !== 'space' || !spaceId || second === undefined) return false;
  if (findGeoDbHomeSpace(spaceId, gate) && !isValidId(second)) return true;
  return third !== undefined && isValidId(second) && findGeoDbEntitySpace(spaceId, gate) !== null;
}
