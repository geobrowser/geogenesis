import type { Metadata } from 'next';

import { originOfHost } from '~/core/graph-explorer/topic-card-metadata';
import { firstLine } from '~/core/opengraph';
import { Entities } from '~/core/utils/entity';

import { fetchLinkedDebate } from './debate-link';
import { fetchDebateVisibility } from './debate-visibility';

const METADATA_TIMEOUT_MS = 2_500;

/**
 * The link preview of `/explore?entry=<id>`: what the debate's own page unfurls with. Empty, leaving the
 * app's own preview, for anything that page would not show (a claim, a hidden or removed debate).
 */
export async function debateLinkMetadata(debateId: string, host: string | null): Promise<Metadata> {
  const entity = await fetchLinkedDebate(debateId, AbortSignal.timeout(METADATA_TIMEOUT_MS)).catch(() => null);
  if (!entity?.spaces[0]) return {};
  if ((await fetchDebateVisibility(debateId)) === 'removed') return {};

  const title = entity.name ?? 'Debate';
  const description = firstLine(Entities.description(entity.values ?? []));
  const path = `/explore/debate-image/${entity.spaces[0]}/${debateId}`;
  const origin = originOfHost(host);
  const image = origin ? new URL(path, origin).toString() : path;
  return {
    title,
    description,
    openGraph: {
      type: 'website',
      siteName: 'Geo',
      title,
      description,
      images: [{ url: image, width: 600, height: 315, type: 'image/jpeg', alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      site: '@geobrowser',
      creator: '@geobrowser',
      title,
      description,
      images: [image],
    },
  };
}
