import type * as React from 'react';

import type { Metadata } from 'next';

import type { Space } from '~/core/io/dto/spaces';

import {
  GEODB_SPACE_MANIFEST,
  type GeoDbSpaceGate,
  type GeoDbSpaceManifestEntry,
  TRAVEL_ENTITY_SPACE_IDS,
  TRAVEL_SPACE_ID,
  findGeoDbEntitySpace,
  findGeoDbHomeSpace,
  isCustomGeoDbEntitySpace,
  isCustomGeoDbSpace,
} from './space-ids';

export type { GeoDbSpaceGate };
export { TRAVEL_ENTITY_SPACE_IDS, TRAVEL_SPACE_ID, isCustomGeoDbEntitySpace, isCustomGeoDbSpace };

export interface SpaceHomeRenderProps {
  spaceId: string;
  initialTab?: string;
  /** The Gaia space for the social bar, fetched by the route; null when `social` is `'none'`. */
  gaiaSpace: Promise<Space | null> | null;
}

export interface SpaceEntityRenderProps {
  spaceId: string;
  entityId: string;
}

export interface SpaceHomeModule {
  /** Server-side renderer for the Space's home route (code-split per space). */
  renderSpaceHome: (props: SpaceHomeRenderProps) => Promise<React.ReactNode>;
  /** As `getEntityOgImage`, for the space home. */
  getHomeOgImage?: () => Promise<string | null>;
}

export interface SpaceEntityModule {
  /** Server-side renderer for an Entity detail page inside this Space (code-split per space). */
  renderSpaceEntity: (props: SpaceEntityRenderProps) => Promise<React.ReactNode>;
  /** Server-side SEO metadata generator for an Entity detail page inside this Space. */
  getEntityMetadata: (props: SpaceEntityRenderProps) => Promise<Metadata>;
  /**
   * The entity's share-card image as a src `next/og` can render, or null for the default card.
   * Throws on a transient failure, so the route keeps its last good card.
   */
  getEntityOgImage?: (props: SpaceEntityRenderProps) => Promise<string | null>;
}

/** A manifest entry (`space-ids.ts`) plus its code-split modules. */
export interface SpaceTemplateRegistration extends GeoDbSpaceManifestEntry {
  readonly loadHomeModule: () => Promise<SpaceHomeModule>;
  readonly loadEntityModule: () => Promise<SpaceEntityModule>;
}

/**
 * Loaders per manifest slug. Dynamic `import()` boundaries keep other pages from loading a space's
 * views, queries or map engine.
 */
const SPACE_TEMPLATE_LOADERS: Record<
  GeoDbSpaceManifestEntry['slug'],
  Pick<SpaceTemplateRegistration, 'loadHomeModule' | 'loadEntityModule'>
> = {
  travel: {
    loadHomeModule: () => import('./spaces/travel/home-entry'),
    loadEntityModule: () => import('./spaces/travel/entity-entry'),
  },
};

export const SPACE_TEMPLATE_REGISTRY: readonly SpaceTemplateRegistration[] = GEODB_SPACE_MANIFEST.map(entry => ({
  ...entry,
  ...SPACE_TEMPLATE_LOADERS[entry.slug],
}));

function withLoaders(entry: GeoDbSpaceManifestEntry | null): SpaceTemplateRegistration | null {
  return entry ? { ...entry, ...SPACE_TEMPLATE_LOADERS[entry.slug] } : null;
}

/** Resolves a registered Space home template by Space ID (accepts dashed or compact 32-hex UUIDs). */
export function resolveSpaceTemplate(spaceId: string, gate: GeoDbSpaceGate): SpaceTemplateRegistration | null {
  return withLoaders(findGeoDbHomeSpace(spaceId, gate));
}

/** Resolves a registered Space entity-template module by Space ID. */
export function resolveSpaceEntityTemplate(spaceId: string, gate: GeoDbSpaceGate): SpaceTemplateRegistration | null {
  return withLoaders(findGeoDbEntitySpace(spaceId, gate));
}
