import type { Metadata } from 'next';
import * as React from 'react';

import type { SpaceHomeRenderProps } from '../../space-registry';
import { TravelSpaceHome } from './home/travel-space-home';
import { loadTravelSpaceHome } from './queries';

/**
 * Code-split server entry for the Travel Space home page.
 *
 * Loaded lazily via `core/templates/space-registry.ts` so non-Travel routes never bundle
 * Travel queries, views, or the WebGPU map engine.
 */
export async function renderSpaceHome({ spaceId, initialTab }: SpaceHomeRenderProps): Promise<React.ReactNode> {
  const model = await loadTravelSpaceHome(spaceId);
  return <TravelSpaceHome model={model} initialTab={initialTab} />;
}

export function getSpaceMetadata(): Metadata {
  return {
    title: 'Travel — Geo',
    description:
      'Explore world travel destinations, iconic attractions, curated city dining & stays, and interactive 3D maps on Geo.',
  };
}
