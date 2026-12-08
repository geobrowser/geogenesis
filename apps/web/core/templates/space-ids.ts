import { ID } from '~/core/id';

/**
 * Known GeoDB Space IDs registered for bespoke Space-template rendering.
 *
 * Kept in this zero-dependency client-safe module so client chrome (such as `partials/main.tsx`)
 * can check whether a route uses a custom Space template without pulling server-only entry modules
 * (`next/headers`, `SpaceEditors`, etc.) into the client bundle graph.
 */
export const TRAVEL_SPACE_ID = '50c40aa5b7284f6ebcc3c643deaa30f2';

/**
 * All spaces belonging to the Travel vertical (root hub, destinations & airlines subspaces,
 * and all 31 ranked city spaces under the Cities hub) whose entity detail pages render with
 * Travel's type templates.
 */
export const TRAVEL_ENTITY_SPACE_IDS: readonly string[] = [
  TRAVEL_SPACE_ID,
  '175df800eba94814a18942ac6cfa95bb', // World Travel Destinations & Scenic Wonders
  'b7f60ca9e8eb4bf6b1f3dd1b7057eac3', // Global Airlines & Aviation Carriers
  '61559f89ee4447c3ad1dda9799fb57e1', // Paris
  '434068c434ab44bc95f226612e2b829d', // Tokyo
  '395e1c38cdda48248c313e833c3c708d', // New York City
  'ad51e2c83d1a43b4aef43614916647a5', // London
  '6f73718f9c634ad59f58ad82538ec211', // Rome
  'cd61f0ec783345aaa85603d394c8da30', // San Francisco
  '9db6ccecf6274761ba1e97aa41d35794', // Kyoto
  '33f3e36db67a49439fe68e2379d76378', // Mexico City
  'fb9b6fc1e7a34eeeb58973d50d79485e', // Barcelona
  '12922a5b807648299bbb05dc6160bef9', // Lisbon
  '90c962acf2c04501bd7a432ff8612eb7', // Istanbul
  '7915765807e34dd59fd4577817a35e94', // Amsterdam
  '0ab3998c92fa445b90ba2ba583496b6a', // Bangkok
  'f5497f59f7624f59a98443e6caaae7df', // Seoul
  '1d8a666bfe5a43ba95a9454855decf20', // Singapore
  'f62ff36e10814721bf5095c6296eb33d', // Dubai
  '4411d5e4b02b4f1dbed2eb1508975aa9', // Sydney
  '1526020d21b44a2ea1e88be17ee5576a', // Florence
  '026baa616ac44f98a21da8fdd9dc6dbe', // Prague
  '2db1431da1de4dc3b637e31e9ad7d2bf', // Athens
  '99d57bb9c31b43f8aaf5582b31f03fa0', // Madrid
  '8b8762af33f147adb339a936ba8dd063', // Berlin
  'dfb6d5c2823f449a95354af21bc78b98', // Vienna
  '43d96ad1819c4ab9821393872a27d348', // Venice
  'cd443668c16a4b208ab25eab5e550c5a', // Dublin
  '92692b66363840e8a620141abd788b44', // Edinburgh
  'fd253fd8783842c19ba96896df62713f', // Chicago
  'c309bd4c88b24cce8a13b7125b467acf', // Los Angeles
  '58c5349f778a4a978c2715fa72ef5e37', // Miami
  '32c2b56fc6c140dba6b3487d9e6f884d', // Montreal
  '0d870321ba1140228f1565ef17e71e5f', // Hong Kong
] as const;

const CUSTOM_HOME_SPACE_IDS: readonly string[] = [TRAVEL_SPACE_ID];
const CUSTOM_ENTITY_SPACE_IDS: readonly string[] = TRAVEL_ENTITY_SPACE_IDS;

/** Options every lookup takes, so no caller can skip the gate (`geodb-spaces-gate.ts`). */
export interface GeoDbSpaceGate {
  readonly enabled: boolean;
}

/** Returns true when a Space home owns its own full-width page chrome. */
export function isCustomGeoDbSpace(spaceId: string, gate: GeoDbSpaceGate): boolean {
  if (!gate.enabled) return false;
  return CUSTOM_HOME_SPACE_IDS.some(candidate => ID.equals(candidate, spaceId));
}

/** Returns true when a Space's entity detail routes use custom templates. */
export function isCustomGeoDbEntitySpace(spaceId: string, gate: GeoDbSpaceGate): boolean {
  if (!gate.enabled) return false;
  return CUSTOM_ENTITY_SPACE_IDS.some(candidate => ID.equals(candidate, spaceId));
}
