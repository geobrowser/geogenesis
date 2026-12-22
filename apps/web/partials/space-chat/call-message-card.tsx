'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import type { DebateLobbyPerson, SpaceCallStatus } from '~/core/debates/api';
import { useGeoChatAuth } from '~/core/debates/hooks';
import { HostName } from '~/core/debates/lobbies/lobby-host-names';
import { hubPillClassName } from '~/core/debates/matchmaking/hub-pill-button';
import { useNearViewport } from '~/core/hooks/use-near-viewport';
import type { SpaceCallSummary, SpaceCallsResponse } from '~/core/space-calls/api';
import { useCallCardView } from '~/core/space-calls/call-card-view';
import { useSpaceCalls } from '~/core/space-calls/hooks';
import { pastCallLengthLabel } from '~/core/space-calls/recording/past-call-card';
import { spaceCallPath } from '~/core/space-calls/routes';
import { callDateLabel, callTitle } from '~/core/space-calls/series/format';
import { useSpacePastCalls } from '~/core/space-calls/series/past-calls';
import { listedSeries } from '~/core/space-calls/series/series-calls';
import type { SpaceChatCall } from '~/core/space-chat/api';
import { sameMessageId } from '~/core/space-chat/state';

import { Avatar } from '~/design-system/avatar';
import { AvatarGroup } from '~/design-system/avatar-group';
import { LiveIndicatorDot } from '~/design-system/live-indicator';

import { PlayIcon, VideoCallIcon } from './chat-icons';
import { RolePill, timeLabel } from './space-chat-view';

export const CALL_CARD_COPY = {
  live: 'live',
  here: (count: number) => `live · ${count} here`,
  ended: 'ended',
  cancelled: 'cancelled',
  scheduled: 'scheduled',
  join: 'Join call',
  watch: 'Watch',
  open: 'Open',
} as const;

/** A re-read starts within this, so a call's first message does not send every viewer to geo-chat at once. */
export const CALL_LIST_RECHECK_JITTER_MS = 5_000;

/**
 * The call's status, and its row in the space's list while live. A list read before the message may
 * predate the call, so only a read started after it can end a call the message has live.
 */
function useCallNow(
  spaceId: string,
  call: SpaceChatCall
): {
  row: SpaceCallSummary | null;
  status: SpaceCallStatus;
  list: SpaceCallsResponse | undefined;
  listed: SpaceCallSummary | undefined;
} {
  const messageLive = call.status === 'live';
  const { data, refetch } = useSpaceCalls(spaceId, messageLive);
  const listed = data?.calls.find(item => sameMessageId(item.call_id, call.call_id));
  const row = listed && (listed.status ?? 'live') === 'live' ? listed : null;
  // The copy of the call a list read started after. A refreshed message starts over.
  const [checked, setChecked] = React.useState<SpaceChatCall | null>(null);
  const unconfirmed = messageLive && data?.supported === true && row === null && checked !== call;
  React.useEffect(() => {
    if (!unconfirmed) return;
    const timer = window.setTimeout(() => {
      // With data held, this cancels a read already in flight rather than joining it.
      void refetch().then(result => {
        // Kept though the list it brought re-runs this effect first; it names the copy it checked.
        if (result.isSuccess) setChecked(call);
      });
    }, Math.random() * CALL_LIST_RECHECK_JITTER_MS);
    return () => window.clearTimeout(timer);
    // `data`: a failed re-read is tried again with the list's next change.
  }, [call, data, refetch, unconfirmed]);

  const ended = messageLive && data?.supported === true && !listed && checked === call;
  return { row: messageLive ? row : null, status: ended ? 'ended' : call.status, list: data, listed };
}

/** A call's message in #general: the call itself, from its host, whoever the message names as its author. */
export function CallMessageCard({
  spaceId,
  call,
  threadLine,
  createdAt = null,
}: {
  spaceId: string;
  call: SpaceChatCall;
  threadLine: React.ReactNode;
  /** When the message was posted, beside the host's name. */
  createdAt?: string | null;
}) {
  // The space's lists, shared by every card and the rest of the page; the message has no headcount
  // or recording.
  const { row, status, list, listed } = useCallNow(spaceId, call);
  const live = status === 'live';
  const ended = status === 'ended';
  const past = useSpacePastCalls(spaceId, ended);
  const pastRow = past.data?.pages.flatMap(page => page.calls).find(item => sameMessageId(item.call_id, call.call_id));
  const recorded = pastRow?.recording != null;
  const { ref, nearViewport } = useNearViewport();
  // An ended call's view names who came, and the host a past row may lack. Signed out it names who
  // came only once the recording is published, so skip it for an unpublished row that has a host.
  const { authenticated } = useGeoChatAuth();
  const skipSignedOut = !authenticated && pastRow !== undefined && !recorded && Boolean(pastRow.started_by);
  const readView = ended && past.isPending !== true && !skipSignedOut;
  const view = useCallCardView(call.call_id, readView && nearViewport).data;
  const host: DebateLobbyPerson | null = live
    ? (row?.started_by ?? row?.hosts[0] ?? null)
    : ended
      ? (pastRow?.started_by ?? view?.call?.started_by ?? view?.hosts?.[0] ?? null)
      : null;
  const people: DebateLobbyPerson[] = live ? (row?.avatars ?? []) : ended ? endedCallPeople(view) : [];
  // As on the Calls tab: a recurring series' call goes by its date, under the series' name.
  const series = listed?.series ?? pastRow?.series ?? view?.call?.series ?? null;
  const oneOff = view?.call?.series?.one_off ?? (series ? listedSeries(list, series.series_id)?.one_off : undefined);
  const titled = callTitle(
    call.name,
    call.starts_at,
    series && { name: series.name, recurring: oneOff === false && !live }
  );
  const datedTitle = titled.series !== null && titled.title !== call.name;
  const state =
    status === 'live'
      ? row
        ? CALL_CARD_COPY.here(row.headcount)
        : CALL_CARD_COPY.live
      : status === 'cancelled'
        ? CALL_CARD_COPY.cancelled
        : status === 'scheduled'
          ? CALL_CARD_COPY.scheduled
          : [
              CALL_CARD_COPY.ended,
              datedTitle ? null : callDateLabel(call.starts_at),
              pastRow ? pastCallLengthLabel(pastRow) : null,
            ]
              .filter(Boolean)
              .join(' · ');

  return (
    <div ref={ref} className="flex gap-2.5">
      <div className="w-8 shrink-0">
        {host ? (
          <span className="block size-8 overflow-hidden rounded-full">
            <Avatar avatarUrl={host.avatar_cid} value={host.profile_space_id} size={32} />
          </span>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {host || createdAt ? <CallHost host={host} createdAt={createdAt} /> : null}
        <div
          data-testid="space-chat-call-card"
          className={cx(
            'flex max-w-[520px] flex-col gap-2.5 rounded-xl border p-3',
            live ? 'border-live-line bg-live-bg' : 'border-grey-02 bg-white'
          )}
        >
          <div className="flex items-center justify-between gap-2.5">
            <p className="flex min-w-0 items-center gap-2 text-metadataMedium text-text">
              {live ? (
                <LiveIndicatorDot size="md" pulse />
              ) : ended ? (
                <span aria-hidden className="shrink-0 text-grey-04">
                  <VideoCallIcon />
                </span>
              ) : null}
              <span className="min-w-0 wrap-break-word">
                {titled.series ? `${titled.series} · ` : null}
                {titled.title} · <span className="font-normal text-grey-04">{state}</span>
              </span>
            </p>
            {status === 'cancelled' ? null : (
              <Link
                href={spaceCallPath(spaceId, call.call_id)}
                className={hubPillClassName(live ? 'primary' : 'secondary', 'shrink-0 gap-1.5')}
              >
                {!live && recorded ? <PlayIcon /> : null}
                {live ? CALL_CARD_COPY.join : recorded ? CALL_CARD_COPY.watch : CALL_CARD_COPY.open}
              </Link>
            )}
          </div>
          {people.length > 0 || threadLine ? (
            <div className="flex min-w-0 items-center gap-3 [&>button]:mt-0">
              {people.length > 0 ? (
                <span className="shrink-0" data-testid="space-chat-call-people">
                  <AvatarGroup>
                    {people.map(person => (
                      <AvatarGroup.Item key={person.user_id} size={20}>
                        <Avatar avatarUrl={person.avatar_cid} value={person.profile_space_id} size={20} />
                      </AvatarGroup.Item>
                    ))}
                  </AvatarGroup>
                </span>
              ) : null}
              {threadLine}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Up to this many of an ended call's people on its card. */
export const CALL_CARD_PEOPLE = 5;

/** Who came to an ended call, first to join first; signed out, none until its recording is published. */
export function endedCallPeople(
  view: { call?: { past?: { attendees?: DebateLobbyPerson[] } | null } | null } | undefined
) {
  return (view?.call?.past?.attendees ?? []).slice(0, CALL_CARD_PEOPLE);
}

/** Who hosts the call and when it was posted; the message itself comes from the system account. */
function CallHost({ host, createdAt }: { host: DebateLobbyPerson | null; createdAt: string | null }) {
  const time = createdAt ? timeLabel(createdAt) : '';
  return (
    <div className="flex min-w-0 items-baseline gap-1.5" data-testid="space-chat-call-host">
      {host ? (
        <>
          <span className="truncate text-metadataMedium text-text">
            <HostName host={host} analyticsLabel="Call card host" />
          </span>
          <RolePill role="host" />
        </>
      ) : null}
      {time ? (
        <time dateTime={createdAt!} className="shrink-0 text-browseSection text-grey-04">
          {time}
        </time>
      ) : null}
    </div>
  );
}
