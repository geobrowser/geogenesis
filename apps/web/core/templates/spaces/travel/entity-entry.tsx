import * as React from 'react';

import type { Metadata } from 'next';

import { notFound } from 'next/navigation';

import { SpaceLoadError } from '../../space-app/space-load-error';
import type { SpaceEntityRenderProps } from '../../space-registry';
import { loadTravelEntityDetail } from './entity-queries.server';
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
  const result = await loadTravelEntityDetail(spaceId, entityId);
  if (result.status === 'not_found') notFound();
  if (result.status === 'failed') {
    return (
      <div className="mx-auto max-w-[1200px] px-6 pt-10 pb-20 mobile:px-4">
        <SpaceLoadError title="This place didn’t load" />
      </div>
    );
  }
  const { model } = result;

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
  const result = await loadTravelEntityDetail(spaceId, entityId);
  if (result.status === 'not_found') return { title: 'Place Not Found — Travel' };
  if (result.status === 'failed') return { title: 'Travel' };
  const { model } = result;
  const subtitleParts = [model.cityContext?.name, model.country?.name, 'Travel'].filter(Boolean);
  return {
    title: `${model.name} · ${subtitleParts.join(' · ')}`,
    description: model.description ?? `Explore ${model.name}.`,
  };
}
