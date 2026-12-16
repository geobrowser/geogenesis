import { type SpaceFeaturedTopic, fetchSpaceFeaturedTopics } from '~/core/io/subgraph/fetch-space-featured-topics';
import { reportError } from '~/core/telemetry/logger';
import { resolveWithin } from '~/core/utils/resolve-within';

import { SpaceFeaturedTopics } from './space-featured-topics';

/**
 * Keep this optional section bounded so a slow featured-topics query does not hold the page's
 * response open. Past this deadline it is dropped for the request.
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
