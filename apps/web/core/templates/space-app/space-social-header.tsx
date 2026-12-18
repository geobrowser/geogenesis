import * as React from 'react';

import { SpaceEditors } from '~/partials/space-page/space-editors';
import { SpaceMembers } from '~/partials/space-page/space-members';

import { linkedGaiaSpaceId } from '../gaia-space-links';
import { cachedFetchSpace } from '~/app/space/[id]/cached-fetch-space';

/**
 * Server-only social bar for a Space app header: live editors and members of the app's linked Gaia
 * space (`gaia-space-links.ts`). Renders nothing when the app is unlinked, or the linked space is
 * missing or personal.
 */
export async function SpaceSocialHeader({
  spaceId,
}: {
  /** The app's own (GeoDB) space id. */
  spaceId: string;
  /** Unused; some home modules pass it. */
  spaceName?: string;
}) {
  const gaiaSpaceId = linkedGaiaSpaceId(spaceId);
  if (!gaiaSpaceId) return null;
  const space = await cachedFetchSpace(gaiaSpaceId).catch(() => null);
  if (!space || space.type === 'PERSONAL') return null;

  return (
    <div className="flex flex-wrap items-center gap-2 text-text">
      <React.Suspense fallback={null}>
        <SpaceEditors spaceId={space.id} />
      </React.Suspense>
      <React.Suspense fallback={null}>
        <SpaceMembers spaceId={space.id} />
      </React.Suspense>
    </div>
  );
}
