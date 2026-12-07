'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import { hostsLabel, personName } from '~/core/debates/lobbies/lobby-format';
import { LobbyAvatarStack } from '~/core/debates/lobbies/lobby-people';
import { hubPillClassName } from '~/core/debates/matchmaking/hub-pill-button';
import { CallEntityLink } from '~/core/space-calls/call-entity-link';
import { spaceCallPath, spaceCallSeriesPath } from '~/core/space-calls/routes';
import type { CallListItem } from '~/core/space-calls/series/call-list';
import {
  callDateLabel,
  callLongDateLabel,
  callTimeLabel,
  callTitle,
  callWeekdayTimeLabel,
} from '~/core/space-calls/series/format';
import { calendarCallName } from '~/core/space-calls/series/month';

import { Avatar } from '~/design-system/avatar';
import { Text } from '~/design-system/text';

/** The title of a section of live and upcoming cards, live first. */
export function liveAndUpcomingTitle(liveCount: number) {
  return liveCount > 0 ? 'Live and upcoming' : 'Upcoming';
}

/** One section of the Calls tab: a heading, its rows, or what to say when it has none. */
export function CallsSection({
  title,
  empty,
  children,
  count,
  testId,
  cards = false,
  action,
}: {
  title: string;
  empty: string | null;
  count: number;
  children: React.ReactNode;
  testId: string;
  /** {@link CallCard}s in a grid, rather than rows. */
  cards?: boolean;
  /** Beside the heading, such as Show all. */
  action?: React.ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-3" data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <Text as="h2" variant="smallTitle">
          {title}
        </Text>
        {action}
      </div>
      {count === 0 && empty ? (
        <Text as="p" variant="metadata" color="grey-04">
          {empty}
        </Text>
      ) : (
        <ul
          className={
            cards
              ? 'grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3'
              : 'flex flex-col divide-y divide-grey-02 overflow-hidden rounded-lg border border-grey-02'
          }
        >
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
      <span className="text-footnoteMedium text-grey-04 uppercase">
        {date.toLocaleDateString('en-US', { weekday: 'short' })}
      </span>
      <span className="text-metadataMedium font-semibold">{date.toLocaleDateString('en-US', { day: 'numeric' })}</span>
    </span>
  );
}

/** "Wed" over "12:00": a call's day and start as an upcoming row's badge shows them, in the viewer's zone. */
function CallTimeBadge({ startsAt }: { startsAt: string }) {
  const at = Date.parse(startsAt);
  if (Number.isNaN(at)) return null;
  const date = new Date(at);
  return (
    <span
      aria-hidden
      className="flex h-11 min-w-11 shrink-0 flex-col items-center justify-center rounded-lg bg-grey-01 px-1.5"
      data-testid="call-time-badge"
    >
      <span className="text-footnoteMedium text-grey-04 uppercase">
        {date.toLocaleDateString('en-US', { weekday: 'short' })}
      </span>
      <span className="text-metadataMedium font-semibold">
        {date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: false })}
      </span>
    </span>
  );
}

/** "● Live · 16 here" on a live call's green card. */
export function LiveCallPill({ headcount }: { headcount: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-green/15 px-2 py-0.5 text-footnoteMedium text-green-ink">
      <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-green" />
      {headcount > 0 ? `Live · ${headcount} here` : 'Live'}
    </span>
  );
}

/** A live card's button. */
export const CALL_CARD_COPY = { join: 'Join call' } as const;

/**
 * A call on the Calls tab as a card. Upcoming: its day as a badge, its series' cadence, the series'
 * name (the badge says which call), its weekday and time, and the row's own action. Live: who is
 * in, and Join call.
 */
export function CallCard({ spaceId, call, action }: { spaceId: string; call: CallListItem; action?: React.ReactNode }) {
  const href = spaceCallPath(spaceId, call.callId);
  const live = call.status === 'live';
  const name = calendarCallName(call);
  const date = live ? null : callLongDateLabel(call.startsAt);

  return (
    <li
      className={cx(
        'flex min-w-0 flex-col gap-2.5 rounded-lg border p-3.5',
        live ? 'border-live-line bg-live-bg hover:border-green' : 'border-grey-02 bg-white hover:border-grey-03'
      )}
      data-testid={live ? 'calls-tab-live-row' : 'calls-tab-upcoming-row'}
    >
      <div className="flex min-h-11 items-center justify-between gap-2">
        {live ? <LiveCallPill headcount={call.headcount} /> : <CallDateBadge startsAt={call.startsAt} />}
        {!live && call.cadence ? (
          call.recurring && call.seriesId ? (
            <Link
              href={spaceCallSeriesPath(spaceId, call.seriesId)}
              className="shrink-0 self-start rounded-sm bg-grey-01 px-1.5 py-0.5 text-footnoteMedium text-grey-04 hover:text-text"
            >
              {call.cadence}
            </Link>
          ) : (
            <span className="shrink-0 self-start rounded-sm bg-grey-01 px-1.5 py-0.5 text-footnoteMedium text-grey-04">
              {call.cadence}
            </span>
          )
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <Link href={href} className="min-w-0 hover:underline">
          <Text as="span" variant="quoteMedium" className="line-clamp-2">
            {date ? <span className="sr-only">{date}: </span> : null}
            {name}
          </Text>
        </Link>
        {live ? null : (
          <span className="truncate text-chat text-grey-04" data-testid="call-card-when">
            {callWeekdayTimeLabel(call.startsAt)}
          </span>
        )}
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
        {live ? (
          <>
            <LobbyAvatarStack people={call.avatars} total={call.headcount} />
            <Link href={href} className={hubPillClassName('primary')} data-geo-analytics-label="Calls tab join">
              {CALL_CARD_COPY.join}
            </Link>
          </>
        ) : (
          <>
            <CallEntityLink
              spaceId={spaceId}
              entityId={call.entityId}
              className="min-w-0 truncate text-footnote text-grey-04 hover:text-text hover:underline"
            />
            <span className="ml-auto">{action}</span>
          </>
        )}
      </div>
    </li>
  );
}

/**
 * An upcoming call as a series page row: its day and start as a badge, its date, its time in the
 * viewer's zone, and the row's own action, such as Remind me.
 */
export function CallUpcomingRow({
  spaceId,
  call,
  action,
}: {
  spaceId: string;
  call: CallListItem;
  action?: React.ReactNode;
}) {
  const href = spaceCallPath(spaceId, call.callId);
  const title = call.recurring ? (callLongDateLabel(call.startsAt) ?? call.name) : call.name;
  return (
    <li className="flex items-center gap-3.5 bg-white px-4 py-3" data-testid="call-series-upcoming-row">
      <CallTimeBadge startsAt={call.startsAt} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Link href={href} className="min-w-0 hover:underline">
          <Text as="span" variant="metadataMedium" className="block truncate">
            {title}
          </Text>
        </Link>
        <span className="truncate text-chat text-grey-04">{callTimeLabel(call.startsAt, null)}</span>
      </div>
      {action}
    </li>
  );
}

/** A live call at full width on its series' page: who hosts, who is in by name, and Join call. */
export function SeriesLiveCard({ spaceId, call }: { spaceId: string; call: CallListItem }) {
  const href = spaceCallPath(spaceId, call.callId);
  const hosts = hostsLabel(call.hosts);
  return (
    <div
      className="flex max-w-[560px] flex-col gap-3 rounded-lg border border-live-line bg-live-bg p-4"
      data-testid="calls-tab-live-row"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-metadataMedium text-green-ink">
          <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-green" />
          Live now
        </span>
        {call.headcount > 0 ? <span className="text-chat text-grey-04">{`${call.headcount} here`}</span> : null}
      </div>
      <div className="flex flex-col gap-0.5">
        <Link href={href} className="hover:underline">
          <Text as="span" variant="quoteMedium">
            {call.name}
          </Text>
        </Link>
        {hosts ? <span className="text-chat text-grey-04">{`Hosted by ${hosts}`}</span> : null}
      </div>
      {call.avatars.length > 0 ? (
        <ul className="flex flex-wrap gap-3" aria-label="In the call">
          {call.avatars.map(person => (
            <li key={person.user_id} className="flex w-12 flex-col items-center gap-1">
              <Avatar avatarUrl={person.avatar_cid} value={person.profile_space_id} alt="" size={36} />
              <span className="w-full truncate text-center text-footnote text-grey-04">{personName(person)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <Link
        href={href}
        className={hubPillClassName('primary', 'w-full justify-center', 'large')}
        data-geo-analytics-label="Series page join"
      >
        {CALL_CARD_COPY.join}
      </Link>
    </div>
  );
}
