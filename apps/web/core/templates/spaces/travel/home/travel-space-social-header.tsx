import * as React from 'react';

import { SpaceEditors } from '~/partials/space-page/space-editors';
import { SpaceEditorsChip } from '~/partials/space-page/space-editors-chip';
import { SpaceMembers } from '~/partials/space-page/space-members';
import { SpaceMembersChip } from '~/partials/space-page/space-members-chip';
import { SpaceMembersJoinButton } from '~/partials/space-page/space-members-join-button';

import { cachedFetchSpace } from '~/app/space/[id]/cached-fetch-space';

/**
 * Renders the standard space Editor / Member social chips and interactive Join button in the
 * Travel header. Uses the live indexer-backed `SpaceEditors` + `SpaceMembers` when the space is
 * indexed on the active chain, and falls back to the identical chip chrome + live `Join` action
 * when serving a space directly from the Knowledge API.
 */
export async function TravelSpaceSocialHeader({ spaceId, spaceName }: { spaceId: string; spaceName: string }) {
  const space = await cachedFetchSpace(spaceId).catch(() => null);

  if (space && space.type !== 'PERSONAL') {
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

  return (
    <div className="flex flex-wrap items-center gap-2 text-text">
      <div className="flex h-6 items-center gap-1.5 rounded border border-grey-02 bg-white pr-2 pl-1.5 text-metadata shadow-button">
        <SpaceEditorsChip firstThreeEditors={[]} totalEditors={0} />
      </div>
      <div className="flex h-6 items-center gap-1.5 rounded border border-grey-02 bg-white pr-2 pl-1.5 text-metadata shadow-button">
        <SpaceMembersChip firstThreeMembers={[]} totalMembers={0} />
        <SpaceMembersJoinButton spaceId={spaceId} spaceName={spaceName} memberRequest={null} />
      </div>
    </div>
  );
}
