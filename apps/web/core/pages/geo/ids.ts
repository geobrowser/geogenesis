import { ROOT_SPACE } from '~/core/constants';
import { ID } from '~/core/id';
import { NavUtils, getImagePath } from '~/core/utils/utils';

export { SystemIds } from '@geoprotocol/geo-sdk/lite';

/** `id` as stored (dashless lowercase), or null if it is not a 32-hex id. */
export function normalizeId(id: string): string | null {
  const s = ID.uuidToHex(id.trim());
  return /^[0-9a-f]{32}$/.test(s) ? s : null;
}

export function isId(id: unknown): id is string {
  return typeof id === 'string' && normalizeId(id) !== null;
}

export function imageUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  if (value.startsWith('ipfs://')) return getImagePath(value);
  if (value.startsWith('http://') || value.startsWith('https://')) return value;
  return undefined;
}

/** App route for an entity, as seen in `spaceId` (Root when the page did not say which space). */
export function entityUrl(id: string, spaceId?: string): string {
  return NavUtils.toEntity(spaceId ?? ROOT_SPACE, id);
}

/** App route for a space. */
export function spaceUrl(id: string): string {
  return NavUtils.toSpace(id);
}
