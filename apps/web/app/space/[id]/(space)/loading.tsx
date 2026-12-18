import { GeoDbSpaceLoading } from '~/core/templates/geodb-space-loading';

import { SpaceTabLoading } from '~/partials/space-page/space-tab-loading';

/**
 * Loading UI for space tabs that share the tab bar.
 *
 * Without a boundary, a tab click kept the previous content on screen until the server answered.
 * `claims` and `debates` are full-bleed and keep their own `loading.tsx`. A gated GeoDB space home
 * shows its own template's skeleton instead.
 */
export default function Loading() {
  return <GeoDbSpaceLoading fallback={<SpaceTabLoading />} />;
}
