import type { Metadata } from 'next';
import type * as React from 'react';

import { ID } from '~/core/id';

/**
 * Known GeoDB Space IDs registered for bespoke Space-template rendering.
 *
 * Kept here as plain string literals so the registry never statically imports
 * any space's UI, queries, or map bundles.
 */
export const TRAVEL_SPACE_ID = '50c40aa5b7284f6ebcc3c643deaa30f2';

/**
 * All GeoDB spaces belonging to the Travel vertical (root hub, destinations & airlines subspaces,
 * and the 8 flagship city spaces) whose entity detail pages render with Travel's type templates.
 */
export const TRAVEL_ENTITY_SPACE_IDS: readonly string[] = [
  TRAVEL_SPACE_ID,
  '175df800eba94814a18942ac6cfa95bb', // World Travel Destinations & Scenic Wonders
  'b7f60ca9e8eb4bf6b1f3dd1b7057eac3', // Global Airlines & Aviation Carriers
  '61559f89ee4447c3ad1dda9799fb57e1', // Paris
  '434068c434ab44bc95f226612e2b829d', // Tokyo
  '395e1c38cdda48248c313e833c3c708d', // New York City
  '6f73718f9c634ad59f58ad82538ec211', // Rome
  'ad51e2c83d1a43b4aef43614916647a5', // London
  '9db6ccecf6274761ba1e97aa41d35794', // Kyoto
  'cd61f0ec783345aaa85603d394c8da30', // San Francisco
  '33f3e36db67a49439fe68e2379d76378', // Mexico City
] as const;

export type SpaceTemplateDataSource = 'geodb' | 'legacy';

export interface SpaceHomeRenderProps {
  spaceId: string;
  initialTab?: string;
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
      'Explore world travel destinations, iconic attractions, curated city dining & stays, and interactive 2D/3D maps on Geo.',
    dataSource: 'geodb',
    bypassLegacyChrome: true,
    loadHomeModule: () => import('./spaces/travel/home-entry'),
    loadEntityModule: () => import('./spaces/travel/entity-entry'),
  },
] as const;

/** Resolves a registered Space home template by Space ID (accepts dashed or compact 32-hex UUIDs). */
export function resolveSpaceTemplate(spaceId: string): SpaceTemplateRegistration | null {
  for (const entry of SPACE_TEMPLATE_REGISTRY) {
    if (entry.spaceIds.some(candidate => ID.equals(candidate, spaceId))) {
      return entry;
    }
  }
  return null;
}

/** Resolves a registered Space entity-template module by Space ID. */
export function resolveSpaceEntityTemplate(spaceId: string): SpaceTemplateRegistration | null {
  for (const entry of SPACE_TEMPLATE_REGISTRY) {
    if (!entry.loadEntityModule) continue;
    const ids = entry.entitySpaceIds ?? entry.spaceIds;
    if (ids.some(candidate => ID.equals(candidate, spaceId))) {
      return entry;
    }
  }
  return null;
}

/** Returns true when a Space home is backed by the new GeoDB API and owns its own page chrome. */
export function isCustomGeoDbSpace(spaceId: string): boolean {
  const match = resolveSpaceTemplate(spaceId);
  return match !== null && match.dataSource === 'geodb' && match.bypassLegacyChrome;
}

/** Returns true when a Space's entity detail routes are backed by the new GeoDB API. */
export function isCustomGeoDbEntitySpace(spaceId: string): boolean {
  const match = resolveSpaceEntityTemplate(spaceId);
  return match !== null && match.dataSource === 'geodb' && match.bypassLegacyChrome;
}
