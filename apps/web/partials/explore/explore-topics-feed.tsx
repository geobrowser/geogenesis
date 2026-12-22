'use client';

import { useInfiniteQuery } from '@tanstack/react-query';

import * as React from 'react';

import type { ExplorePageSort } from '~/core/explore/explore-feed-params';
import { exploreInsertsQueryOptions } from '~/core/explore/explore-inserts-query';
import type { ExploreTime } from '~/core/explore/fetch-explore-feed';
import { normId } from '~/core/utils/norm-id';

import { Skeleton } from '~/design-system/skeleton';

import { ExploreCardColumn } from './explore-card/explore-card-column';
import { ExploreFeedCard } from './explore-feed-card';
import { ExploreFeedEmpty } from './explore-feed-empty';

const EAGER_CARD_COUNT = 4;

function TopicSkeleton() {
  return (
    <div className="space-y-3 rounded-lg border border-grey-02 p-4">
      <Skeleton className="h-4 w-20" />
      <Skeleton className="h-5 w-48" />
      <Skeleton className="h-4 w-full" />
    </div>
  );
}

/**
 * GEO-3966. The Topics format: the topic cards Explore places between its debates, as the whole
 * feed. Pages the inserts route's topic stream (`only=topics`), which is the same for every reader and
 * cached by the CDN, so this costs no debate request at all.
 */
export function ExploreTopicsFeed({
  sort,
  time,
  spaceId,
  onReset,
}: {
  sort: ExplorePageSort;
  time: ExploreTime | undefined;
  spaceId: string | null;
  onReset: () => void;
}) {
  const { data, status, isFetching, isFetchingNextPage, isFetchNextPageError, hasNextPage, fetchNextPage, refetch } =
    useInfiniteQuery({
      ...exploreInsertsQueryOptions({ sort, time, spaceId, only: 'topics' }),
      // The feed itself, not a garnish: a failed first page is shown and can be asked again.
      retry: 2,
    });

  const topics = React.useMemo(() => {
    const seen = new Set<string>();
    return (data?.pages ?? [])
      .flatMap(page => page.topics ?? [])
      .filter(item => {
        const id = normId(item.entityId);
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
  }, [data?.pages]);

  // A page whose topic stream ran late comes back empty with its cursor unchanged (the route keeps a
  // failed stream's place). Asking again at once would ask in a loop, so it waits for the reader.
  const lastPageEmpty = (data?.pages.at(-1)?.topics?.length ?? 0) === 0;
  const stalled = (isFetchNextPageError || (lastPageEmpty && Boolean(hasNextPage))) && !isFetchingNextPage;

  const sentinelRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasNextPage || isFetchNextPageError || lastPageEmpty) return;
    const io = new IntersectionObserver(
      entries => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage) void fetchNextPage();
      },
      { rootMargin: '4000px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError, lastPageEmpty]);

  if (status === 'pending') {
    return (
      <div className="space-y-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <TopicSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (status === 'error' && topics.length === 0) {
    return (
      <p role="alert" className="text-browseMenu text-red-01">
        Could not load the feed.{' '}
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="text-ctaPrimary transition-colors hover:text-ctaHover disabled:text-grey-04"
        >
          {isFetching ? 'Trying again…' : 'Try again'}
        </button>
      </p>
    );
  }

  if (topics.length === 0 && !hasNextPage) return <ExploreFeedEmpty onReset={onReset} />;

  return (
    <div>
      {/* The redesign's topic cards, in the feed's column and gap (this format is only the redesign's). */}
      <ExploreCardColumn look="explore">
        {topics.map((item, index) => (
          <ExploreFeedCard
            key={item.entityId}
            itemPosition={index + 1}
            item={item}
            titleOpensSidePanel
            claimCardVariant="debate-panel-mobile"
            deferUntilNearViewport={index >= EAGER_CARD_COUNT}
            look="explore"
          />
        ))}
      </ExploreCardColumn>
      <div ref={sentinelRef} className="h-4 w-full" aria-hidden />
      {stalled ? (
        <p role="alert" className="mt-4 text-browseMenu text-red-01">
          {topics.length === 0 ? 'Could not load the feed.' : 'Could not load more.'}{' '}
          <button
            type="button"
            onClick={() => void fetchNextPage()}
            className="text-ctaPrimary transition-colors hover:text-ctaHover"
          >
            Try again
          </button>
        </p>
      ) : null}
      {isFetchingNextPage ? (
        <div className="mt-4 space-y-4">
          {Array.from({ length: 2 }).map((_, i) => (
            <TopicSkeleton key={i} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
