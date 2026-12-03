'use client';

import * as React from 'react';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { dashlessId } from '~/core/debates/api';
import { HubPillButton } from '~/core/debates/matchmaking/hub-pill-button';
import { useAccessControl } from '~/core/hooks/use-access-control';
import { useSpaceCalls } from '~/core/space-calls/hooks';
import { spaceCallSeriesEditPath, spaceCallsTabPath } from '~/core/space-calls/routes';
import { rowReminders, splitCallList } from '~/core/space-calls/series/call-list';
import { seriesCadenceLabel } from '~/core/space-calls/series/format';
import { useSpacePastCalls } from '~/core/space-calls/series/past-calls';
import { type PastLook, listedSeries, nextLookStep, seriesPastCalls } from '~/core/space-calls/series/series-calls';
import { renderMarkdownDocument } from '~/core/state/editor/markdown-render';
import { useFeatureFlag } from '~/core/state/feature-flags';

import { Text } from '~/design-system/text';

import { CallRemind } from './call-remind';
import { CallCard, CallsSection } from './calls-list';
import { DeleteCallDialog, type DeleteTarget } from './delete-call-dialog';
import { PastCallRow } from './past-calls-section';

export const CALL_SERIES_COPY = {
  calls: 'Calls',
  series: 'Series',
  upcoming: 'Upcoming',
  past: 'Past',
  noUpcoming: 'This series has no upcoming calls.',
  noPast: 'No past calls of this series found yet.',
  more: 'Show more',
  loading: 'Loading…',
  failed: 'Could not load this series.',
  edit: 'Edit schedule',
  delete: 'Delete series',
  off: 'Calls are not available yet.',
} as const;

/** A series' own page (GEO-3885): every listed upcoming call and its past calls. */
export function CallSeriesPage({ spaceId, seriesId }: { spaceId: string; seriesId: string }) {
  if (!useFeatureFlag('spaceCalls')) {
    return (
      <Text as="p" variant="metadata" color="grey-04">
        {CALL_SERIES_COPY.off}
      </Text>
    );
  }
  return <CallSeriesPageInner spaceId={spaceId} seriesId={seriesId} />;
}

function CallSeriesPageInner({ spaceId, seriesId }: { spaceId: string; seriesId: string }) {
  const callsQuery = useSpaceCalls(spaceId);
  const list = callsQuery.data;
  const series = listedSeries(list, seriesId);
  const { live, upcoming } = splitCallList(list);
  const own = [...live, ...upcoming].filter(call => call.seriesId === dashlessId(seriesId));
  const past = useSeriesPast(spaceId, seriesId);
  const { isEditor } = useAccessControl(spaceId);
  const router = useRouter();
  const [deleting, setDeleting] = React.useState<DeleteTarget | null>(null);

  const name = series?.name ?? past.calls[0]?.series?.name ?? CALL_SERIES_COPY.series;
  const cadence = series ? seriesCadenceLabel(series) : null;
  const description = series?.description?.trim() ?? '';
  const next = own.find(call => call.status === 'scheduled') ?? null;

  if (callsQuery.isError && !list) {
    return (
      <Text as="p" variant="metadata" color="grey-04">
        {CALL_SERIES_COPY.failed}
      </Text>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-8 pb-8" data-testid="call-series-page">
      <header className="flex flex-col gap-2">
        <nav aria-label="Breadcrumb" className="text-footnoteMedium text-grey-04">
          <Link href={spaceCallsTabPath(spaceId)} className="hover:text-text">
            {CALL_SERIES_COPY.calls}
          </Link>
        </nav>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <Text as="h1" variant="largeTitle" className="wrap-anywhere">
              {name}
            </Text>
            {cadence ? (
              <Text as="p" variant="metadata" color="grey-04">
                {cadence}
              </Text>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {next ? (
              <CallRemind
                spaceId={spaceId}
                callId={next.callId}
                seriesId={next.remindSeriesId}
                {...rowReminders(list?.viewer, next)}
                analyticsLabel="Series page remind"
              />
            ) : null}
            {isEditor && series ? (
              <Link
                href={spaceCallSeriesEditPath(spaceId, series.series_id)}
                className="text-footnote text-ctaPrimary hover:underline"
              >
                {CALL_SERIES_COPY.edit}
              </Link>
            ) : null}
            {list?.viewer_can_start && next ? (
              <HubPillButton
                analyticsLabel="Series page delete"
                onClick={() =>
                  setDeleting({
                    what: 'series',
                    call: {
                      spaceId,
                      callId: next.callId,
                      name: next.name,
                      startsAt: next.startsAt,
                      seriesId: next.seriesId,
                      seriesName: next.seriesName,
                      oneOff: false,
                    },
                  })
                }
              >
                {CALL_SERIES_COPY.delete}
              </HubPillButton>
            ) : null}
          </div>
        </div>
        {description ? (
          <div className="text-body wrap-anywhere text-text">{renderMarkdownDocument(description)}</div>
        ) : null}
      </header>

      {list ? (
        <CallsSection
          title={CALL_SERIES_COPY.upcoming}
          empty={CALL_SERIES_COPY.noUpcoming}
          count={own.length}
          testId="call-series-upcoming"
          cards
        >
          {own.map(call => (
            <CallCard key={call.callId} spaceId={spaceId} call={call} />
          ))}
        </CallsSection>
      ) : null}

      <div className="flex flex-col gap-3">
        <CallsSection
          title={CALL_SERIES_COPY.past}
          empty={past.loaded ? CALL_SERIES_COPY.noPast : null}
          count={past.calls.length}
          testId="call-series-past"
        >
          {past.calls.map(call => (
            <PastCallRow key={call.call_id} spaceId={spaceId} call={call} />
          ))}
        </CallsSection>
        {past.hasMore ? (
          <div className="flex justify-center">
            <HubPillButton
              analyticsLabel="Series page past more"
              pending={past.looking}
              pendingLabel={CALL_SERIES_COPY.loading}
              onClick={past.showMore}
            >
              {CALL_SERIES_COPY.more}
            </HubPillButton>
          </div>
        ) : null}
      </div>

      {deleting ? (
        <DeleteCallDialog
          target={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => router.push(spaceCallsTabPath(spaceId))}
        />
      ) : null}
    </div>
  );
}

/**
 * The series' past calls from the space's past list, which has no series filter. "Show more" reads
 * pages until one adds a call of the series, at most {@link SERIES_PAST_PAGES_PER_LOOK} at a time.
 */
function useSeriesPast(spaceId: string, seriesId: string) {
  const query = useSpacePastCalls(spaceId);
  const all = query.data?.pages.flatMap(page => page.calls) ?? [];
  const calls = seriesPastCalls(all, seriesId);
  const pages = query.data?.pages.length ?? 0;
  const [look, setLook] = React.useState<PastLook | null>(null);
  const step = look ? nextLookStep(look, { pages, matches: calls.length, hasMore: query.hasNextPage }) : null;
  const { fetchNextPage, isFetchingNextPage } = query;

  React.useEffect(() => {
    if (step === 'stop') setLook(null);
    else if (step === 'read' && !isFetchingNextPage) void fetchNextPage();
  }, [step, pages, isFetchingNextPage, fetchNextPage]);

  return {
    calls,
    loaded: query.data !== undefined,
    hasMore: query.hasNextPage,
    looking: look !== null,
    showMore: () => setLook({ pagesAtStart: pages, matchesAtStart: calls.length }),
  };
}
