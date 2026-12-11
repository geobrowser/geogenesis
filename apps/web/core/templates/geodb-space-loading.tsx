'use client';

import * as React from 'react';

import { useParams } from 'next/navigation';

import { findGeoDbHomeSpace } from './space-ids';
import { TravelHomeSkeleton } from './spaces/travel/home/travel-home-skeleton';
import { useGeoDbSpacesEnabled } from './use-geodb-spaces-enabled';

const SKELETONS: Record<string, () => React.ReactNode> = {
  travel: TravelHomeSkeleton,
};

/** The loading state for a space home: its GeoDB template's skeleton when gated on, else `fallback`. */
export function GeoDbSpaceLoading({ fallback }: { fallback: React.ReactNode }) {
  const params = useParams<{ id?: string }>();
  const enabled = useGeoDbSpacesEnabled();
  const space = params?.id ? findGeoDbHomeSpace(params.id, { enabled }) : null;
  const Skeleton = space ? SKELETONS[space.slug] : undefined;
  return Skeleton ? <Skeleton /> : <>{fallback}</>;
}
