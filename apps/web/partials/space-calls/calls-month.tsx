'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import { HUB_ICON_BUTTON_CLASS_NAME, HubPillButton } from '~/core/debates/matchmaking/hub-pill-button';
import type { PastCall } from '~/core/space-calls/recording/api';
import { spaceCallPath } from '~/core/space-calls/routes';
import type { CallListItem } from '~/core/space-calls/series/call-list';
import { callBadgeTime } from '~/core/space-calls/series/format';
import {
  type CalendarCall,
  type CalendarMonth,
  addMonths,
  calendarCallsByDay,
  dayKey,
  monthGridDays,
  monthOf,
} from '~/core/space-calls/series/month';
import { usePastCallsLook, useSpacePastCalls } from '~/core/space-calls/series/past-calls';

import { ChevronRight } from '~/design-system/icons/chevron-right';
import { Text } from '~/design-system/text';

export const CALLS_MONTH_COPY = {
  previous: 'Previous month',
  next: 'Next month',
  today: 'Today',
  live: 'Live now',
  liveChip: 'live',
  recording: 'Recording',
  ended: 'Ended',
  none: 'No calls this month.',
  horizon: 'Upcoming calls show as far ahead as each series lists them.',
  older: 'Load older calls',
  olderLoading: 'Loading…',
  olderFailed: 'Could not load older calls.',
} as const;

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** Older past-call pages, read a bounded look at a time (see usePastCallsLook). */
export type OlderPastCalls = {
  hasMore: boolean;
  looking: boolean;
  failed: boolean;
  look: (wants: (calls: PastCall[]) => boolean) => void;
};

/** Whether the loaded calls stop short of the month's start, so older pages could add to it. */
const reachesBack = (month: CalendarMonth) => (calls: PastCall[]) => {
  const start = new Date(month.year, month.month, 1).getTime();
  const oldest = calls.length > 0 ? Date.parse(calls[calls.length - 1]!.starts_at) : Number.POSITIVE_INFINITY;
  return oldest > start;
};

/**
 * The Calls tab's month (GEO-3885): listed live and upcoming calls and the loaded past ones on
 * their local day. A grid on wide screens, the month's days with calls as a list on a phone.
 */
export function CallsMonth({
  spaceId,
  listed,
  past,
  older,
}: {
  spaceId: string;
  listed: CallListItem[];
  past: PastCall[];
  older: OlderPastCalls;
}) {
  const [shown, setShown] = React.useState<CalendarMonth>(() => monthOf(new Date()));
  const days = monthGridDays(shown);
  const byDay = calendarCallsByDay(listed, past);
  const today = dayKey(new Date());
  const title = new Date(shown.year, shown.month, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const inMonth = days.filter(day => day.getMonth() === shown.month);
  const withCalls = inMonth.filter(day => byDay.has(dayKey(day)));

  const go = (month: CalendarMonth) => {
    setShown(month);
    older.look(reachesBack(month));
  };
  const offerOlder = older.hasMore && !older.looking && reachesBack(shown)(past);

  return (
    <section aria-label={title} className="flex flex-col gap-3" data-testid="calls-month">
      <div className="flex items-center justify-between gap-2">
        <Text as="h2" variant="smallTitle">
          {title}
        </Text>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={CALLS_MONTH_COPY.previous}
            className={HUB_ICON_BUTTON_CLASS_NAME}
            onClick={() => go(addMonths(shown, -1))}
          >
            <span className="rotate-180">
              <ChevronRight />
            </span>
          </button>
          <HubPillButton analyticsLabel="Calls month today" onClick={() => go(monthOf(new Date()))}>
            {CALLS_MONTH_COPY.today}
          </HubPillButton>
          <button
            type="button"
            aria-label={CALLS_MONTH_COPY.next}
            className={HUB_ICON_BUTTON_CLASS_NAME}
            onClick={() => go(addMonths(shown, 1))}
          >
            <ChevronRight />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 overflow-hidden rounded-lg border border-grey-02 mobile:hidden">
        {WEEKDAYS.map(name => (
          <div key={name} className="border-b border-grey-02 px-2 py-1 text-footnoteMedium text-grey-04">
            {name}
          </div>
        ))}
        {days.map(day => {
          const key = dayKey(day);
          const calls = byDay.get(key) ?? [];
          return (
            <div
              key={key}
              data-day={key}
              className={cx(
                'flex min-h-[96px] min-w-0 flex-col gap-1 border-r border-b border-grey-02 p-1.5 [&:nth-child(7n)]:border-r-0',
                day.getMonth() !== shown.month && 'bg-grey-01/50 text-grey-03'
              )}
            >
              <span
                className={cx(
                  'flex size-6 items-center justify-center rounded-full text-footnoteMedium',
                  key === today && 'bg-text text-white'
                )}
              >
                {day.getDate()}
              </span>
              {calls.map(call => (
                <MonthChip key={call.callId} spaceId={spaceId} call={call} />
              ))}
            </div>
          );
        })}
      </div>

      <ul className="hidden flex-col gap-2 mobile:flex" data-testid="calls-month-days">
        {withCalls.length === 0 ? (
          <li>
            <Text as="p" variant="metadata" color="grey-04">
              {CALLS_MONTH_COPY.none}
            </Text>
          </li>
        ) : (
          withCalls.flatMap(day =>
            (byDay.get(dayKey(day)) ?? []).map(call => (
              <li key={call.callId}>
                <Link
                  href={spaceCallPath(spaceId, call.callId)}
                  className="flex items-center gap-3 rounded-lg border border-grey-02 bg-white p-3"
                >
                  <span
                    aria-hidden
                    className="flex size-11 shrink-0 flex-col items-center justify-center rounded-lg bg-grey-01"
                  >
                    <span className="text-footnoteMedium text-grey-04">
                      {day.toLocaleDateString('en-US', { weekday: 'short' })}
                    </span>
                    <span className="text-metadataMedium font-semibold">{day.getDate()}</span>
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-metadataMedium">{call.name}</span>
                    <span className={cx('text-footnote', call.kind === 'live' ? 'text-green-ink' : 'text-grey-04')}>
                      {callStatusLabel(call)}
                    </span>
                  </span>
                </Link>
              </li>
            ))
          )
        )}
      </ul>

      {older.failed ? (
        <div role="status">
          <Text as="p" variant="metadata" color="grey-04">
            {CALLS_MONTH_COPY.olderFailed}
          </Text>
        </div>
      ) : null}
      {offerOlder || older.looking ? (
        <div className="flex justify-center">
          <HubPillButton
            analyticsLabel="Calls month older"
            pending={older.looking}
            pendingLabel={CALLS_MONTH_COPY.olderLoading}
            onClick={() => older.look(reachesBack(shown))}
          >
            {CALLS_MONTH_COPY.older}
          </HubPillButton>
        </div>
      ) : null}

      <Text as="p" variant="footnote" color="grey-04">
        {CALLS_MONTH_COPY.horizon}
      </Text>
    </section>
  );
}

function callStatusLabel(call: CalendarCall) {
  if (call.kind === 'live') return CALLS_MONTH_COPY.live;
  if (call.kind === 'past') return call.recorded ? CALLS_MONTH_COPY.recording : CALLS_MONTH_COPY.ended;
  return timeLabel(call.startsAt);
}

function MonthChip({ spaceId, call }: { spaceId: string; call: CalendarCall }) {
  return (
    <Link
      href={spaceCallPath(spaceId, call.callId)}
      title={call.name}
      className={cx(
        'line-clamp-2 rounded px-1.5 py-0.5 text-footnoteMedium wrap-anywhere hover:underline',
        call.kind === 'live' && 'bg-live-bg text-green-ink',
        call.kind === 'upcoming' && 'bg-ctaTertiary text-ctaPrimary',
        call.kind === 'past' && 'bg-grey-01 text-grey-04'
      )}
      data-testid="calls-month-chip"
    >
      {call.kind === 'live'
        ? `● ${call.name} · ${CALLS_MONTH_COPY.liveChip}`
        : call.kind === 'upcoming'
          ? `${callBadgeTime(call.startsAt)} ${call.name}`
          : call.name}
    </Link>
  );
}

/** {@link CallsMonth} with the space's past calls, read as the Past list reads them. */
export function SpaceCallsMonth({ spaceId, listed }: { spaceId: string; listed: CallListItem[] }) {
  const pastQuery = useSpacePastCalls(spaceId);
  const { look, looking, failed } = usePastCallsLook(pastQuery);
  return (
    <CallsMonth
      spaceId={spaceId}
      listed={listed}
      past={pastQuery.data?.pages.flatMap(page => page.calls) ?? []}
      older={{ hasMore: pastQuery.hasNextPage, looking, failed, look: wants => void look(wants) }}
    />
  );
}
