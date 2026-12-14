import type { Metadata } from 'next';

import { Effect } from 'effect';

import { originOfHost } from '~/core/graph-explorer/topic-card-metadata';
import { getEntityPage } from '~/core/io/queries';
import { firstLine } from '~/core/opengraph';
import { Entities } from '~/core/utils/entity';

import { fetchDebateVisibility } from './debate-visibility';
import { isVisibleDebate } from './published-debate-path';

const METADATA_TIMEOUT_MS = 2_500;

/**
 * The link preview of a debate shared as `/explore?entry=<id>`: the title, description and image its
 * own page unfurls with. Empty, so the app's own preview stands, for anything that page would not show:
 * a claim, a hidden or removed debate, or a graph that can't be reached.
 */
export async function debateLinkMetadata(debateId: string, host: string | null): Promise<Metadata> {
  const signal = AbortSignal.timeout(METADATA_TIMEOUT_MS);
  const entity = await Effect.runPromise(getEntityPage(debateId, undefined, signal), { signal }).then(
    page => page?.entity ?? null,
    () => null
  );
  if (!entity || !isVisibleDebate(entity) || !entity.spaces[0]) return {};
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
