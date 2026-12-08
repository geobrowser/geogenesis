import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import * as React from 'react';

import type { SpaceEntityRenderProps } from '../../space-registry';
import { loadTravelEntityDetail } from './entity-queries';
import { AttractionDetailView } from './views/attraction-detail-view';
import { DestinationDetailView } from './views/destination-detail-view';
import { HospitalityVenueDetailView } from './views/hospitality-venue-detail-view';
import { TransitDetailView } from './views/transit-detail-view';
import { TravelGuideDetailView } from './views/travel-guide-detail-view';

/**
 * Code-split server entry for all Travel entity detail pages (`/space/:spaceId/:entityId`).
 *
 * Loaded lazily via `core/templates/space-registry.ts` so non-Travel entity routes never bundle
 * Travel detail views, queries, or the WebGPU map engine.
 */
export async function renderSpaceEntity({ spaceId, entityId }: SpaceEntityRenderProps): Promise<React.ReactNode> {
  const model = await loadTravelEntityDetail(spaceId, entityId);
  if (!model) {
    notFound();
  }

  switch (model.archetype) {
    case 'attraction':
      return <AttractionDetailView model={model} />;
    case 'venue':
      return <HospitalityVenueDetailView model={model} />;
    case 'travel-guide':
      return <TravelGuideDetailView model={model} />;
    case 'transit':
      return <TransitDetailView model={model} />;
    case 'destination':
    default:
      return <DestinationDetailView model={model} />;
  }
}

export async function getEntityMetadata({ spaceId, entityId }: SpaceEntityRenderProps): Promise<Metadata> {
  const model = await loadTravelEntityDetail(spaceId, entityId);
  if (!model) {
    return { title: 'Place Not Found — Travel — Geo' };
  }
  const subtitleParts = [model.cityContext?.name, model.country?.name, 'Travel — Geo'].filter(Boolean);
  return {
    title: `${model.name} · ${subtitleParts.join(' · ')}`,
    description: model.description ?? `Explore ${model.name} on Geo Travel.`,
  };
}
