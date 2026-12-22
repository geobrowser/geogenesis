'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import { HubPillButton, hubPillClassName } from '~/core/debates/matchmaking/hub-pill-button';
import { useSpaceCalls } from '~/core/space-calls/hooks';
import { spaceCallScheduleNewPath, spaceCallSeriesPath } from '~/core/space-calls/routes';
import { parseScheduledParams, seriesSynced } from '~/core/space-calls/series/after-publish';
import { rowReminders, splitCallList } from '~/core/space-calls/series/call-list';
import { isSeriesRemoved, useRemovedCallSeries } from '~/core/space-calls/series/removed-series';
import { useFeatureFlag } from '~/core/state/feature-flags';

import { Plus } from '~/design-system/icons/plus';
import { Text } from '~/design-system/text';

import { CallRemind } from './call-remind';
import { CallCard, CallsSection, liveAndUpcomingTitle } from './calls-list';
import { SpaceCallsMonth } from './calls-month';
import { CallManageMenu, DeleteCallDialog, type DeleteTarget } from './delete-call-dialog';
import { GeoPublisherNotice } from './geo-publisher-notice';
import { PastCallsSection } from './past-calls-section';
import { ScheduledNotice } from './scheduled-notice';

export const CALLS_TAB_COPY = {
  noUpcoming: 'No calls scheduled.',
  schedule: 'New call',
  list: 'List',
  calendar: 'Calendar',
  all: 'Show all',
  unsupported: 'This space does not have calls.',
  loadFailed: 'Could not load calls.',
  off: 'Calls are not available yet.',
} as const;

/** A space's Calls tab (GEO-3420): live and upcoming calls, and scheduling for editors. */
export function SpaceCallsTab({ spaceId }: { spaceId: string }) {
  const enabled = useFeatureFlag('spaceCalls');
  if (!enabled) {
    return (
      <Text as="p" variant="metadata" color="grey-04">
        {CALLS_TAB_COPY.off}
      </Text>
    );
  }
  return <SpaceCallsTabInner spaceId={spaceId} />;
}

/** Recurring series linked beside the view toggle; the rest are reached from their cards. */
const SERIES_LINKS_SHOWN = 3;

/** Live and upcoming cards shown before Show all: one row at the widest. */
export const CALL_CARDS_FOLDED = 4;

function SpaceCallsTabInner({ spaceId }: { spaceId: string }) {
  const callsQuery = useSpaceCalls(spaceId);
  const searchParams = useSearchParams();
  const scheduled = parseScheduledParams(searchParams);
  const data = callsQuery.data;

  const { live, upcoming } = splitCallList(data);
  // Until geo-chat lists the published schedule; a governance proposal's note stays until it passes.
  const removed = useRemovedCallSeries();
  const [deleting, setDeleting] = React.useState<DeleteTarget | null>(null);
  const [view, setView] = React.useState<'list' | 'calendar'>('list');
  const [unfolded, setUnfolded] = React.useState(false);
  const listed = live.length + upcoming.length;
  const folded = !unfolded && listed > CALL_CARDS_FOLDED;
  const shownUpcoming = folded ? upcoming.slice(0, Math.max(0, CALL_CARDS_FOLDED - live.length)) : upcoming;
  const showScheduled =
    scheduled !== null &&
    !isSeriesRemoved(removed, data, { spaceId, seriesId: scheduled.seriesId, now: Date.now() }) &&
    !seriesSynced(data, scheduled);

  if (data?.supported === false) {
    return (
      <Text as="p" variant="metadata" color="grey-04">
        {CALLS_TAB_COPY.unsupported}
      </Text>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-8 pb-8" data-testid="space-calls-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex items-center rounded-full border border-grey-02 p-0.5"
          role="group"
          aria-label="View"
        >
          {(['list', 'calendar'] as const).map(option => (
            <button
              key={option}
              type="button"
              data-geo-analytics-label={`Calls tab ${option}`}
              aria-pressed={view === option}
              onClick={() => setView(option)}
              className={cx(
                'h-6 rounded-full px-2.5 text-metadata transition-colors',
                view === option ? 'bg-grey-01 text-text' : 'text-grey-04 hover:text-text'
              )}
            >
              {CALLS_TAB_COPY[option]}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(data?.series ?? [])
            .filter(series => !series.one_off)
            .slice(0, SERIES_LINKS_SHOWN)
            .map(series => (
              <Link
                key={series.series_id}
                href={spaceCallSeriesPath(spaceId, series.series_id)}
                className={hubPillClassName('secondary')}
                data-geo-analytics-label="Calls tab series"
              >
                {`${series.name} series`}
              </Link>
            ))}
          {data?.viewer_can_start ? (
            <Link
              href={spaceCallScheduleNewPath(spaceId)}
              className={hubPillClassName('primary', 'gap-1')}
              data-geo-analytics-label="Calls tab schedule"
            >
              <span aria-hidden className="inline-flex">
                <Plus />
              </span>
              {CALLS_TAB_COPY.schedule}
            </Link>
          ) : null}
        </div>
      </div>

      {showScheduled ? <ScheduledNotice spaceId={spaceId} outcome={scheduled.outcome} /> : null}

      <GeoPublisherNotice spaceId={spaceId} viewerIsEditor={data?.viewer_can_start === true} />

      {callsQuery.isError && !data ? (
        <Text as="p" variant="metadata" color="grey-04">
          {CALLS_TAB_COPY.loadFailed}
        </Text>
      ) : data && view === 'calendar' ? (
        <SpaceCallsMonth spaceId={spaceId} listed={[...live, ...upcoming]} />
      ) : data ? (
        <>
          <CallsSection
            title={liveAndUpcomingTitle(live.length)}
            empty={CALLS_TAB_COPY.noUpcoming}
            count={listed}
            testId="calls-tab-upcoming"
            cards
            action={
              folded ? (
                <HubPillButton analyticsLabel="Calls tab upcoming all" onClick={() => setUnfolded(true)}>
                  {`${CALLS_TAB_COPY.all} ${listed}`}
                </HubPillButton>
              ) : null
            }
          >
            {live.map(call => (
              <CallCard key={call.callId} spaceId={spaceId} call={call} />
            ))}
            {shownUpcoming.map(call => {
              const reminded = rowReminders(data.viewer, call);
              return (
                <CallCard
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
                        analyticsLabel="Calls tab remind"
                      />
                      {data.viewer_can_start ? (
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
          <PastCallsSection spaceId={spaceId} />
        </>
      ) : null}
      {deleting ? <DeleteCallDialog target={deleting} onClose={() => setDeleting(null)} /> : null}
    </div>
  );
}
