import * as React from 'react';

import { shareCardImageOrThrow } from '~/core/io/geodb/allowed-image';

import { SpaceSocialHeader } from '../../space-app/space-social-header';
import type { SpaceHomeRenderProps } from '../../space-registry';
import { normalizeTravelTab } from './home-tabs';
import { TravelSpaceHome } from './home/travel-space-home';
import { FLAGSHIP_CITY_SPACES } from './ontology';
import { startTravelHomeShelves } from './queries.server';

/**
 * Server entry for the Travel home, loaded lazily via `space-registry.ts`. Returns the shell at once:
 * only the active tab's shelves are started, and each streams in behind its own skeleton.
 */
export async function renderSpaceHome({
  spaceId,
  initialTab,
  gaiaSpace,
}: SpaceHomeRenderProps): Promise<React.ReactNode> {
  const tab = normalizeTravelTab(initialTab);
  return (
    <TravelSpaceHome
      spaceId={spaceId}
      initialTab={tab}
      shelves={startTravelHomeShelves(spaceId, tab)}
      socialHeader={
        gaiaSpace ? (
          <React.Suspense fallback={null}>
            <SpaceSocialHeader spaceId={spaceId} space={gaiaSpace} />
          </React.Suspense>
        ) : null
      }
    />
  );
}

/** The first flagship city's photo, the same one that leads the Cities shelf. */
export async function getHomeOgImage(): Promise<string | null> {
  const lead = FLAGSHIP_CITY_SPACES[0];
  return lead ? shareCardImageOrThrow([lead.imageUrl], 'og/home') : null;
}
