import type { Metadata } from 'next';

import { ID } from '~/core/id';
import type { Value } from '~/core/types';
import { normId } from '~/core/utils/norm-id';

import { EXPLAINER_TYPE_ID, MARKDOC_SOURCE_PROPERTY_ID } from './ontology';
import { type ExplainerShare, readExplainerShare } from './share-meta';

/** Bumped when the card's layout changes, so unfurlers fetch the new image. */
export const EXPLAINER_CARD_VERSION = 1;

export function isExplainerEntity(types: readonly { id: string }[] | null | undefined): boolean {
  return !!types?.some(t => ID.equals(t.id, EXPLAINER_TYPE_ID));
}

/** The page source in `spaceId`, else in any space (a link can name a space the page is not in). */
export function explainerSourceOf(values: readonly Value[] | null | undefined, spaceId: string): string | null {
  const sources = (values ?? []).filter(v => ID.equals(v.property.id, MARKDOC_SOURCE_PROPERTY_ID) && v.value);
  return (sources.find(v => ID.equals(v.spaceId, spaceId)) ?? sources[0])?.value ?? null;
}

/** The share card. Not under /api/, which robots.txt disallows and X then refuses to fetch. */
export function explainerCardHref({ entityId, spaceId }: { entityId: string; spaceId: string }) {
  return `/space/${normId(spaceId)}/${normId(entityId)}/explainer-card?v=${EXPLAINER_CARD_VERSION}`;
}

/**
 * An Explainer's title, description and link preview, from its front matter. Null when the entity is
 * not an Explainer. Absolute card URL when the origin is known; otherwise resolved against `metadataBase`.
 */
export function explainerMetadata({
  entity,
  entityId,
  spaceId,
  origin,
}: {
  entity: { name: string | null; types: readonly { id: string }[]; values: readonly Value[] } | null;
  entityId: string;
  spaceId: string;
  origin: string | null;
}): Pick<Metadata, 'title' | 'description' | 'openGraph' | 'twitter'> | null {
  if (!entity || !isExplainerEntity(entity.types)) return null;
  const source = explainerSourceOf(entity.values, spaceId);
  const share: ExplainerShare = source ? readExplainerShare(source) : { title: null, description: null, card: {} };
  const title = share.title ?? entity.name ?? 'Explainer';
  const description = share.description ?? undefined;
  const path = explainerCardHref({ entityId, spaceId });
  const card = origin ? new URL(path, origin).toString() : path;
  return {
    title,
    description,
    openGraph: {
      type: 'article',
      siteName: 'Geo',
      title,
      description,
      images: [{ url: card, width: 1200, height: 630, type: 'image/jpeg', alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      site: '@geobrowser',
      creator: '@geobrowser',
      title,
      description,
      images: [card],
    },
  };
}
