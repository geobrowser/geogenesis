'use client';

import * as React from 'react';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { dashlessId } from '~/core/debates/api';
import { HubPillButton, hubPillClassName } from '~/core/debates/matchmaking/hub-pill-button';
import { useAccessControl } from '~/core/hooks/use-access-control';
import { useSpaceCalls } from '~/core/space-calls/hooks';
import { spaceCallSeriesEditPath, spaceCallsTabPath } from '~/core/space-calls/routes';
import { rowReminders, splitCallList } from '~/core/space-calls/series/call-list';
import { seriesScheduleLabel } from '~/core/space-calls/series/format';
import { usePastCallsLook, useSpacePastCalls } from '~/core/space-calls/series/past-calls';
import { listedSeries, seriesPastCalls } from '~/core/space-calls/series/series-calls';
import { spaceChatTabPath } from '~/core/space-chat/routes';
import { renderMarkdownDocument } from '~/core/state/editor/markdown-render';
import { useFeatureFlag } from '~/core/state/feature-flags';
import { parseSchedule } from '~/core/utils/schedule';

import { Text } from '~/design-system/text';

import { CallRemind, SeriesRemind } from './call-remind';
import { CallUpcomingRow, CallsSection, SeriesLiveCard } from './calls-list';
import { CallManageMenu, DeleteCallDialog, type DeleteTarget } from './delete-call-dialog';
import { PAST_CALL_GRID_CLASS, PastCallTile } from './past-call-tile';
import { PastCallsGrid } from './past-calls-section';

export const CALL_SERIES_COPY = {
  calls: 'Calls',
  series: 'Series',
  past: 'Past calls',
  live: 'Live now',
  upcoming: 'Upcoming',
  chatIn: 'chat in',
  noUpcoming: 'This series has no upcoming calls.',
  noPast: 'No past calls of this series found yet.',
  moreFailed: 'Could not load more past calls.',
  more: 'Show more',
  loading: 'Loading…',
  failed: 'Could not load this series.',
  edit: 'Series settings',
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

  const spaceChat = useFeatureFlag('spaceChat');
  const name = series?.name ?? past.calls[0]?.series?.name ?? CALL_SERIES_COPY.series;
  const description = series?.description?.trim() ?? '';
  const liveCalls = own.filter(call => call.status === 'live');
  const upcomingCalls = own.filter(call => call.status === 'scheduled');
  const next = upcomingCalls[0] ?? null;
  const schedule = series ? seriesScheduleLabel(series, next) : null;
  const weekly = series ? meetsWeekly(series) : false;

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
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <Text as="h1" variant="largeTitle" className="wrap-anywhere">
              {name}
            </Text>
            {schedule || spaceChat ? (
              <Text as="p" variant="metadata" color="grey-04" data-testid="call-series-schedule">
                {schedule}
                {schedule && spaceChat ? ' · ' : null}
                {spaceChat ? (
                  <>
                    {`${CALL_SERIES_COPY.chatIn} `}
                    <Link href={spaceChatTabPath(spaceId)} className="hover:text-text hover:underline">
                      # general
                    </Link>
                  </>
                ) : null}
              </Text>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {next && next.remindSeriesId ? (
              <SeriesRemind
                spaceId={spaceId}
                callId={next.callId}
                seriesId={next.remindSeriesId}
                {...rowReminders(list?.viewer, next)}
                weekly={weekly}
              />
            ) : null}
            {isEditor && series ? (
              <Link
                href={spaceCallSeriesEditPath(spaceId, series.series_id)}
                className={hubPillClassName('secondary')}
                data-geo-analytics-label="Series page settings"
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

      {liveCalls.length > 0 ? (
        <section aria-label={CALL_SERIES_COPY.live} className="flex flex-col gap-3" data-testid="call-series-live">
          <Text as="h2" variant="smallTitle">
            {CALL_SERIES_COPY.live}
          </Text>
          {liveCalls.map(call => (
            <SeriesLiveCard key={call.callId} spaceId={spaceId} call={call} />
          ))}
        </section>
      ) : null}

      {list ? (
        <CallsSection
          title={CALL_SERIES_COPY.upcoming}
          empty={liveCalls.length > 0 ? null : CALL_SERIES_COPY.noUpcoming}
          count={upcomingCalls.length}
          testId="call-series-upcoming"
        >
          {upcomingCalls.map(call => {
            const reminded = rowReminders(list.viewer, call);
            return (
              <CallUpcomingRow
                key={call.callId}
                spaceId={spaceId}
                call={call}
                action={
                  <div className="flex shrink-0 items-center gap-1">
                    <CallRemind
                      spaceId={spaceId}
                      callId={call.callId}
                      seriesId={call.remindSeriesId}
                      call={reminded.call}
                      series={reminded.series}
                      analyticsLabel="Series page row remind"
                    />
                    {list.viewer_can_start ? (
                      <CallManageMenu
                        call={{
                          spaceId,
                          callId: call.callId,
                          name: call.name,
                          startsAt: call.startsAt,
                          seriesId: call.seriesId,
                          seriesName: call.seriesName,
                          oneOff: call.seriesId !== null && call.remindSeriesId === null,
                        }}
                        onPick={setDeleting}
                      />
                    ) : null}
                  </div>
                }
              />
            );
          })}
        </CallsSection>
      ) : null}

      <PastCallsGrid
        title={
          // A count only once every page is read: geo-chat sends no total.
          past.calls.length > 0 && !past.hasMore
            ? `${CALL_SERIES_COPY.past} · ${past.calls.length}`
            : CALL_SERIES_COPY.past
        }
        testId="call-series-past"
        footer={
          past.hasMore ? (
            <HubPillButton
              analyticsLabel="Series page past more"
              pending={past.looking}
              pendingLabel={CALL_SERIES_COPY.loading}
              onClick={past.showMore}
            >
              {CALL_SERIES_COPY.more}
            </HubPillButton>
          ) : null
        }
      >
        {past.calls.length === 0 && past.loaded ? (
          <Text as="p" variant="metadata" color="grey-04">
            {CALL_SERIES_COPY.noPast}
          </Text>
        ) : past.calls.length > 0 ? (
          <ul className={PAST_CALL_GRID_CLASS}>
            {past.calls.map(call => (
              <PastCallTile key={call.call_id} spaceId={spaceId} call={call} />
            ))}
          </ul>
        ) : null}
        {past.failed ? (
          <div role="status">
            <Text as="p" variant="metadata" color="grey-04">
              {CALL_SERIES_COPY.moreFailed}
            </Text>
          </div>
        ) : null}
      </PastCallsGrid>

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

/** The series' past calls from the space's past list, which has no series filter. */
function useSeriesPast(spaceId: string, seriesId: string) {
  const query = useSpacePastCalls(spaceId);
  const calls = seriesPastCalls(query.data?.pages.flatMap(page => page.calls) ?? [], seriesId);
  const { look, looking, failed } = usePastCallsLook(query);

  return {
    calls,
    loaded: query.data !== undefined,
    hasMore: query.hasNextPage,
    looking,
    failed,
    // Read until a page adds one of the series' calls.
    showMore: () => {
      const found = calls.length;
      void look(all => seriesPastCalls(all, seriesId).length <= found);
    },
  };
}

/** Once a week on one day: only then is a series reminder "every week" rather than "every call". */
export function meetsWeekly(series: { schedule: string; one_off: boolean }): boolean {
  if (series.one_off) return false;
  const rule = parseSchedule(series.schedule);
  return rule.freq === 'WEEKLY' && rule.interval === 1 && rule.byDay.length <= 1;
}
