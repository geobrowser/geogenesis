import { type SpaceFeaturedTopic, fetchSpaceFeaturedTopics } from '~/core/io/subgraph/fetch-space-featured-topics';
import { reportError } from '~/core/telemetry/logger';
import { resolveWithin } from '~/core/utils/resolve-within';

import { SpaceFeaturedTopics } from './space-featured-topics';

/**
 * Shorter than the side rail's 5 s on purpose. The section sits above everything on the homepage
 * and reserves no space (most spaces have nothing featured), so the later it streams in, the more of
 * the page it pushes down. Past this it's dropped for the request; the API answers in about half a
 * second.
 */
export const FEATURED_TOPICS_FETCH_TIMEOUT_MS = 2_000;

/**
 * The topics a space has tagged Featured, bounded and failing soft (GEO-3909): a timeout or an
 * error renders no section, the same as a space with nothing featured. Errors are reported, our own
 * deadline is not, copying `fetchOverviewSubspaces` in `space-sidebar.ts`.
 *
 * Each call owns its request, so cancelling it at the deadline can't break another caller.
 */
export function loadSpaceFeaturedTopics(spaceId: string, spaceTopicId: string): Promise<SpaceFeaturedTopic[]> {
  return resolveWithin(
    signal =>
      fetchSpaceFeaturedTopics(spaceId, { excludeTopicId: spaceTopicId, signal }).catch(error => {
        if (signal.aborted) return [];
        reportError(error, { tags: { surface: 'space-featured-topics' }, contexts: { space: { spaceId } } });
        return [];
      }),
    FEATURED_TOPICS_FETCH_TIMEOUT_MS,
    []
  );
}

/** Streams the Featured topics section in under its own Suspense, so the page never waits on it. */
export async function SpaceFeaturedTopicsContainer({
  spaceId,
  spaceTopicId,
}: {
  spaceId: string;
  spaceTopicId: string;
}) {
  const topics = await loadSpaceFeaturedTopics(spaceId, spaceTopicId);
  return <SpaceFeaturedTopics spaceId={spaceId} topics={topics} />;
}
