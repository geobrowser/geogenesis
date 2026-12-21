import { DEBATES_ORIGIN, IS_DEBATES_APP } from '~/core/environment/app-variant';
import { uuidToHex } from '~/core/id/normalize';

/** The standalone debates app. Shared debate links open there rather than on geobrowser.io (GEO-3695). */
export const DEBATES_APP_ORIGIN = DEBATES_ORIGIN;

/**
 * A debate's link in the debates app: its Explore feed with this debate on top. The id is written
 * in the compact form the app's own links use.
 */
export function debatesAppDebateUrl(debateId: string): string {
  if (IS_DEBATES_APP) return `${DEBATES_APP_ORIGIN}/explore?entry=${uuidToHex(debateId)}`;
  return `${DEBATES_APP_ORIGIN}/debate/${uuidToHex(debateId)}`;
}
