'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import type { DebateLobbyPerson, SpaceCallStatus } from '~/core/debates/api';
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

export const CALL_CARD_COPY = {
  live: 'live',
  here: (count: number) => `live · ${count} here`,
  ended: 'ended',
  cancelled: 'cancelled',
  scheduled: 'scheduled',
  join: 'Join call',
  watch: 'Watch',
  open: 'Open',
  host: 'Host',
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

/** A call's message in #general: the call itself, whoever the message names as its author. */
export function CallMessageCard({
  spaceId,
  call,
  threadLine,
}: {
  spaceId: string;
  call: SpaceChatCall;
  threadLine: React.ReactNode;
}) {
  // The space's lists, shared by every card and the rest of the page; the message has no headcount
  // or recording.
  const { row, status, list, listed } = useCallNow(spaceId, call);
  const live = status === 'live';
  const past = useSpacePastCalls(spaceId, status === 'ended');
  const pastRow = past.data?.pages.flatMap(page => page.calls).find(item => sameMessageId(item.call_id, call.call_id));
  const recorded = pastRow?.recording != null;
  const { ref, nearViewport } = useNearViewport();
  // A scheduled call's past row names no starter, and an older call is past the list's first page.
  const readView = status === 'ended' && past.isPending !== true && !pastRow?.started_by;
  const view = useCallCardView(call.call_id, readView && nearViewport).data;
  const host: DebateLobbyPerson | null = live
    ? (row?.started_by ?? row?.hosts[0] ?? null)
    : status === 'ended'
      ? (pastRow?.started_by ?? view?.call?.started_by ?? view?.hosts?.[0] ?? null)
      : null;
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
    <div ref={ref} className="flex flex-col gap-1">
      {host ? <CallHost host={host} /> : null}
      <div
        data-testid="space-chat-call-card"
        className={cx(
          'mt-1 flex max-w-[520px] flex-col gap-2.5 rounded-xl border p-3',
          live ? 'border-green bg-grey-01' : 'border-grey-02 bg-white'
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <p className="min-w-0 text-metadataMedium wrap-break-word text-text">
            {titled.series ? `${titled.series} · ` : null}
            {titled.title} · <span className="text-grey-04">{state}</span>
          </p>
          {status === 'cancelled' ? null : (
            <Link
              href={spaceCallPath(spaceId, call.call_id)}
              className={hubPillClassName(live ? 'primary' : 'secondary', 'shrink-0')}
            >
              {live ? CALL_CARD_COPY.join : recorded ? CALL_CARD_COPY.watch : CALL_CARD_COPY.open}
            </Link>
          )}
        </div>
        {row && row.avatars.length > 0 ? (
          <AvatarGroup>
            {row.avatars.map(person => (
              <AvatarGroup.Item key={person.user_id} size={20}>
                <Avatar avatarUrl={person.avatar_cid} value={person.profile_space_id} size={20} />
              </AvatarGroup.Item>
            ))}
          </AvatarGroup>
        ) : null}
        {threadLine}
      </div>
    </div>
  );
}

/** Who hosts the call; the message itself comes from the system account. */
function CallHost({ host }: { host: DebateLobbyPerson }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5" data-testid="space-chat-call-host">
      <span className="block size-5 shrink-0 overflow-hidden rounded-full">
        <Avatar avatarUrl={host.avatar_cid} value={host.profile_space_id} size={20} />
      </span>
      <span className="truncate text-metadataMedium text-text">
        <HostName host={host} analyticsLabel="Call card host" />
      </span>
      <span className="shrink-0 rounded bg-grey-02 px-1 pb-px text-[12px] leading-none text-text">
        {CALL_CARD_COPY.host}
      </span>
    </div>
  );
}
