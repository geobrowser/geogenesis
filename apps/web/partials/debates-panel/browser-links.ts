import { BROWSER_ORIGIN } from '~/core/environment/app-variant';
import { normId } from '~/core/utils/norm-id';
import { NavUtils } from '~/core/utils/utils';

/** Pages of the browser app, opened in the same tab. */
export const BROWSER_LINKS = {
  explore: `${BROWSER_ORIGIN}/explore`,
  collections: `${BROWSER_ORIGIN}/me`,
  bounties: `${BROWSER_ORIGIN}/requests`,
  curators: `${BROWSER_ORIGIN}/curators`,
} as const;

export type PanelSpace = { id: string; name: string; href: string; cover: string | null };

/** The browser app's featured spaces, which it hard-codes with their own `/app/…` pages and covers. */
export const FEATURED_SPACES: PanelSpace[] = [
  {
    id: '184bb77757b149bea9c8104914c98bbd',
    name: 'Politics',
    href: `${BROWSER_ORIGIN}/app/politics`,
    cover: 'https://f.geobrowser.io/96696b4b678bcc9f9ceacf6fe6f8eba3f457a6432d6b13fa808ecec1bebda0c0',
  },
  {
    id: 'df65f46b97974cc0a43390a65a4351d9',
    name: 'Travel',
    href: `${BROWSER_ORIGIN}/app/travel`,
    cover: 'https://f.geobrowser.io/76d6e26cacbeb3a0c592ca2a0f3f9fba6487194de9539033a7be81d085e34bd7',
  },
  {
    id: '5bb2045376f7c713ce9f5780e3069e55',
    name: 'Sports',
    href: `${BROWSER_ORIGIN}/app/sports`,
    cover: 'https://f.geobrowser.io/6aa88a1414758a6b7089ca6bdf5860aa00e041e4ce6ec319dae485edbbca8c6a',
  },
  {
    id: 'ebc11369f42a485999b8fd99222d4e6c',
    name: 'Cooking',
    href: `${BROWSER_ORIGIN}/app/cooking`,
    cover: 'https://f.geobrowser.io/353c983812556550df1907070b2d8fb02957bfb6bf52d0bea4a38ba43775f80a',
  },
];

/**
 * Where a panel space row opens: the browser app's page for a featured space, otherwise this app's
 * own space page. "My spaces" are the reader's Gaia spaces, which the browser app (GeoDB) doesn't have.
 */
export function panelSpaceHref(spaceId: string) {
  const id = normId(spaceId);
  return FEATURED_SPACES.find(space => space.id === id)?.href ?? NavUtils.toSpace(id);
}
