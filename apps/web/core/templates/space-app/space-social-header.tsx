import * as React from 'react';

import type { Space } from '~/core/io/dto/spaces';

import { SpaceEditors } from '~/partials/space-page/space-editors';
import { SpaceMembers } from '~/partials/space-page/space-members';

/**
 * Server-only social bar for a Space app header: live editors and members of the space's Gaia
 * counterpart. Renders nothing when the space is not in Gaia or is personal.
 */
export async function SpaceSocialHeader({ spaceId, space }: { spaceId: string; space: Promise<Space | null> }) {
  const resolved = await space;
  if (!resolved || resolved.type === 'PERSONAL') return null;

  return (
    <div className="flex flex-wrap items-center gap-2 text-text">
      <React.Suspense fallback={null}>
        <SpaceEditors spaceId={spaceId} />
      </React.Suspense>
      <React.Suspense fallback={null}>
        <SpaceMembers spaceId={spaceId} />
      </React.Suspense>
    </div>
  );
}
