'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import { hubPillClassName } from '~/core/debates/matchmaking/hub-pill-button';
import { useSpaceCalls } from '~/core/space-calls/hooks';
import { spaceCallPath } from '~/core/space-calls/routes';
import { callDateLabel } from '~/core/space-calls/series/format';
import { useSpacePastCalls } from '~/core/space-calls/series/past-calls';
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
} as const;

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
  // or recording. The call list says first when a live call has ended.
  const calls = useSpaceCalls(spaceId, call.status === 'live');
  const row = calls.data?.calls.find(item => sameMessageId(item.call_id, call.call_id));
  const left = call.status === 'live' && calls.isSuccess && calls.data.supported && !row;
  const status = left ? 'ended' : call.status;
  const live = status === 'live';
  const past = useSpacePastCalls(spaceId, status === 'ended');
  const recorded =
    past.data?.pages.some(page =>
      page.calls.some(item => sameMessageId(item.call_id, call.call_id) && item.recording !== null)
    ) === true;
  const state =
    status === 'live'
      ? row
        ? CALL_CARD_COPY.here(row.headcount)
        : CALL_CARD_COPY.live
      : status === 'cancelled'
        ? CALL_CARD_COPY.cancelled
        : status === 'scheduled'
          ? CALL_CARD_COPY.scheduled
          : [CALL_CARD_COPY.ended, callDateLabel(call.starts_at)].filter(Boolean).join(' · ');

  return (
    <div
      data-testid="space-chat-call-card"
      className={cx(
        'mt-1 flex max-w-[520px] flex-col gap-2.5 rounded-xl border p-3',
        live ? 'border-green bg-grey-01' : 'border-grey-02 bg-white'
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <p className="min-w-0 text-metadataMedium wrap-break-word text-text">
          {call.name} · <span className="text-grey-04">{state}</span>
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
  );
}
