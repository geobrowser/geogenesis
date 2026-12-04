'use client';

import * as React from 'react';

import Link from 'next/link';

import { LobbyAvatarStack } from '~/core/debates/lobbies/lobby-people';
import { hubPillClassName } from '~/core/debates/matchmaking/hub-pill-button';
import { CallEntityLink } from '~/core/space-calls/call-entity-link';
import { spaceCallPath, spaceCallSeriesPath } from '~/core/space-calls/routes';
import type { CallListItem } from '~/core/space-calls/series/call-list';
import { callDateLabel, callLongDateLabel, callTimeLabel, callTitle } from '~/core/space-calls/series/format';
import { calendarCallName } from '~/core/space-calls/series/month';

import { Text } from '~/design-system/text';

/** One section of the Calls tab: a heading, its rows, or what to say when it has none. */
/** The title of a section of live and upcoming cards, live first. */
export function liveAndUpcomingTitle(liveCount: number) {
  return liveCount > 0 ? 'Live and upcoming' : 'Upcoming';
}

export function CallsSection({
  title,
  empty,
  children,
  count,
  testId,
  cards = false,
}: {
  title: string;
  empty: string | null;
  count: number;
  children: React.ReactNode;
  testId: string;
  /** {@link CallCard}s in a grid, rather than rows. */
  cards?: boolean;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-3" data-testid={testId}>
      <Text as="h2" variant="smallTitle">
        {title}
      </Text>
      {count === 0 && empty ? (
        <Text as="p" variant="metadata" color="grey-04">
          {empty}
        </Text>
      ) : (
        <ul className={cards ? 'grid grid-cols-3 gap-3 mobile:grid-cols-1 lg:grid-cols-2' : 'flex flex-col gap-2'}>
          {children}
        </ul>
      )}
    </section>
  );
}

/**
 * A call on the Calls tab: its time in the viewer's zone, name and series, and either Join (live)
 * or the row's own action, such as Remind me.
 */
export function CallRow({ spaceId, call, action }: { spaceId: string; call: CallListItem; action?: React.ReactNode }) {
  const href = spaceCallPath(spaceId, call.callId);
  const live = call.status === 'live';
  const date = live ? 'Live now' : callDateLabel(call.startsAt);
  const time = live ? null : callTimeLabel(call.startsAt, call.endsAt);
  const { title, series: subtitle } = callTitle(
    call.name,
    call.startsAt,
    call.seriesName === null ? null : { name: call.seriesName, recurring: call.recurring && !live }
  );

  return (
    <li
      className="flex items-center gap-3 rounded-lg border border-grey-02 bg-white p-3"
      data-testid={live ? 'calls-tab-live-row' : 'calls-tab-upcoming-row'}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Text
          as="span"
          variant="footnoteMedium"
          color={live ? 'red-01' : 'grey-04'}
          className="flex items-center gap-1.5"
        >
          {live ? <span aria-hidden className="size-2 animate-pulse rounded-full bg-red-01" /> : null}
          {[date, time].filter(Boolean).join(' · ')}
        </Text>
        <Link href={href} className="min-w-0 hover:underline">
          <Text as="span" variant="metadataMedium" className="block truncate">
            {title}
          </Text>
        </Link>
        {subtitle ? (
          <Text as="span" variant="footnote" color="grey-04" className="truncate">
            {subtitle}
          </Text>
        ) : null}
        <CallEntityLink
          spaceId={spaceId}
          entityId={call.entityId}
          className="w-fit text-footnote text-ctaPrimary hover:underline"
        />
      </div>
      {live ? (
        <div className="flex shrink-0 items-center gap-2">
          <LobbyAvatarStack people={call.avatars} total={call.headcount} />
          <Link href={href} className={hubPillClassName('primary')} data-geo-analytics-label="Calls tab join">
            Join
          </Link>
        </div>
      ) : (
        action
      )}
    </li>
  );
}

/** "Wed" over "4": a call's day as the card's badge shows it, in the viewer's zone. */
function CallDateBadge({ startsAt }: { startsAt: string }) {
  const at = Date.parse(startsAt);
  if (Number.isNaN(at)) return null;
  const date = new Date(at);
  return (
    <span
      aria-hidden
      className="flex size-11 shrink-0 flex-col items-center justify-center rounded-lg bg-grey-01"
      data-testid="call-date-badge"
    >
      <span className="text-footnoteMedium text-grey-04">{date.toLocaleDateString('en-US', { weekday: 'short' })}</span>
      <span className="text-metadataMedium font-semibold">{date.toLocaleDateString('en-US', { day: 'numeric' })}</span>
    </span>
  );
}

/**
 * A call on the Calls tab as a card. Upcoming: its day as a badge, its series' cadence, the series'
 * name (the badge says which call) and the row's own action. Live: who is in, and Join.
 */
export function CallCard({ spaceId, call, action }: { spaceId: string; call: CallListItem; action?: React.ReactNode }) {
  const href = spaceCallPath(spaceId, call.callId);
  const live = call.status === 'live';
  const name = calendarCallName(call);
  const date = live ? null : callLongDateLabel(call.startsAt);

  return (
    <li
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-grey-02 bg-white p-4"
      data-testid={live ? 'calls-tab-live-row' : 'calls-tab-upcoming-row'}
    >
      <div className="flex items-start justify-between gap-2">
        {live ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-01 px-2 py-0.5 text-footnoteMedium text-white">
            <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-white" />
            {call.headcount > 0 ? `Live · ${call.headcount} here` : 'Live'}
          </span>
        ) : (
          <CallDateBadge startsAt={call.startsAt} />
        )}
        {!live && call.cadence ? (
          call.recurring && call.seriesId ? (
            <Link
              href={spaceCallSeriesPath(spaceId, call.seriesId)}
              className="shrink-0 rounded-full border border-grey-02 px-2 py-0.5 text-footnoteMedium text-grey-04 hover:text-text"
            >
              {call.cadence}
            </Link>
          ) : (
            <span className="shrink-0 rounded-full border border-grey-02 px-2 py-0.5 text-footnoteMedium text-grey-04">
              {call.cadence}
            </span>
          )
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5">
        <Link href={href} className="min-w-0 hover:underline">
          <Text as="span" variant="metadataMedium" className="block truncate">
            {date ? <span className="sr-only">{date}: </span> : null}
            {name}
          </Text>
        </Link>
        {live ? null : (
          <Text as="span" variant="footnote" color="grey-04">
            {callTimeLabel(call.startsAt, call.endsAt)}
          </Text>
        )}
        <CallEntityLink
          spaceId={spaceId}
          entityId={call.entityId}
          className="w-fit text-footnote text-ctaPrimary hover:underline"
        />
      </div>
      <div className="mt-auto flex items-center justify-between gap-2">
        {live ? (
          <>
            <LobbyAvatarStack people={call.avatars} total={call.headcount} />
            <Link href={href} className={hubPillClassName('primary')} data-geo-analytics-label="Calls tab join">
              Join
            </Link>
          </>
        ) : (
          action
        )}
      </div>
    </li>
  );
}
