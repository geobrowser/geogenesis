import type * as React from 'react';

import type { Metadata } from 'next';

import { ID } from '~/core/id';
import type { Space } from '~/core/io/dto/spaces';

import {
  type GeoDbSpaceGate,
  TRAVEL_ENTITY_SPACE_IDS,
  TRAVEL_SPACE_ID,
  isCustomGeoDbEntitySpace,
  isCustomGeoDbSpace,
} from './space-ids';

export type { GeoDbSpaceGate };
export { TRAVEL_ENTITY_SPACE_IDS, TRAVEL_SPACE_ID, isCustomGeoDbEntitySpace, isCustomGeoDbSpace };

export type SpaceTemplateDataSource = 'geodb' | 'legacy';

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
  /** Optional metadata override for the Space's home route. */
  getSpaceMetadata?: (spaceId: string) => Promise<Metadata> | Metadata;
}

export interface SpaceEntityModule {
  /** Server-side renderer for an Entity detail page inside this Space (code-split per space). */
  renderSpaceEntity: (props: SpaceEntityRenderProps) => Promise<React.ReactNode>;
  /** Server-side SEO metadata generator for an Entity detail page inside this Space. */
  getEntityMetadata: (props: SpaceEntityRenderProps) => Promise<Metadata>;
}

export interface SpaceTemplateRegistration {
  /** Stable key for routing, analytics, and bundle chunking. */
  readonly slug: string;
  /** Canonical GeoDB Space ID(s) that activate this Space's home experience. */
  readonly spaceIds: readonly string[];
  /**
   * Space ID(s) whose entity detail routes (`/space/:spaceId/:entityId`) are handled by this
   * space's code-split entity templates. Defaults to `spaceIds` when omitted.
   */
  readonly entitySpaceIds?: readonly string[];
  /** Human-readable display label. */
  readonly label: string;
  /** Default description used for SEO metadata when the space bypasses legacy metadata. */
  readonly description: string;
  /** Which backing API powers this space (`geodb` = new Knowledge API, `legacy` = subgraph). */
  readonly dataSource: SpaceTemplateDataSource;
  /**
   * When true, `app/space/[id]/(space)/layout.tsx` skips legacy subgraph space fetching and
   * renders the space's own full-width chrome directly.
   */
  readonly bypassLegacyChrome: boolean;
  /** `'gaia'` shows Gaia editors and members; `'none'` for spaces that exist only in GeoDB. */
  readonly social: 'gaia' | 'none';
  /**
   * Lazy module loader for the Space's home page so non-matching routes never bundle its code.
   */
  readonly loadHomeModule: () => Promise<SpaceHomeModule>;
  /**
   * Optional lazy module loader for the Space's entity detail templates.
   */
  readonly loadEntityModule?: () => Promise<SpaceEntityModule>;
}

/**
 * Registry of Space-level custom experiences (`core/templates/spaces/*`).
 *
 * Each entry uses dynamic `import()` boundaries so other pages never load space-specific
 * views, queries, or heavy engines (such as WebGPU maps).
 */
export const SPACE_TEMPLATE_REGISTRY: readonly SpaceTemplateRegistration[] = [
  {
    slug: 'travel',
    spaceIds: [TRAVEL_SPACE_ID],
    entitySpaceIds: TRAVEL_ENTITY_SPACE_IDS,
    label: 'Travel',
    description:
      'Explore world travel destinations, iconic attractions, curated city dining & stays, and interactive 2D/3D maps.',
    dataSource: 'geodb',
    bypassLegacyChrome: true,
    // Travel ids are not Gaia spaces: no members to show and no on-chain join to offer.
    social: 'none',
    loadHomeModule: () => import('./spaces/travel/home-entry'),
    loadEntityModule: () => import('./spaces/travel/entity-entry'),
  },
] as const;

/** Resolves a registered Space home template by Space ID (accepts dashed or compact 32-hex UUIDs). */
export function resolveSpaceTemplate(spaceId: string, gate: GeoDbSpaceGate): SpaceTemplateRegistration | null {
  if (!gate.enabled) return null;
  for (const entry of SPACE_TEMPLATE_REGISTRY) {
    if (entry.spaceIds.some(candidate => ID.equals(candidate, spaceId))) {
      return entry;
    }
  }
  return null;
}

/** Resolves a registered Space entity-template module by Space ID. */
export function resolveSpaceEntityTemplate(spaceId: string, gate: GeoDbSpaceGate): SpaceTemplateRegistration | null {
  if (!gate.enabled) return null;
  for (const entry of SPACE_TEMPLATE_REGISTRY) {
    if (!entry.loadEntityModule) continue;
    const ids = entry.entitySpaceIds ?? entry.spaceIds;
    if (ids.some(candidate => ID.equals(candidate, spaceId))) {
      return entry;
    }
  }
  return null;
}
