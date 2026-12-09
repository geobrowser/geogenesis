import * as React from 'react';

import type { Space } from '~/core/io/dto/spaces';

import { SpaceEditors } from '~/partials/space-page/space-editors';
import { SpaceMembers } from '~/partials/space-page/space-members';

/**
 * Server-only social bar for a Space app header: live editors and members of the app's linked Gaia
 * space. Renders nothing when that space is missing or personal.
 */
export async function SpaceSocialHeader({ space }: { space: Promise<Space | null> }) {
  const resolved = await space;
  if (!resolved || resolved.type === 'PERSONAL') return null;
  const spaceId = resolved.id;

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
