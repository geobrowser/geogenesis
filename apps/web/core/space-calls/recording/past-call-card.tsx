'use client';

import * as React from 'react';

import Link from 'next/link';

import { useNearViewport } from '~/core/hooks/use-near-viewport';
import { NavUtils } from '~/core/utils/utils';

import { Text } from '~/design-system/text';

import { EXPLORE_CARD_CLASS } from '~/partials/explore/explore-card-chrome';
import { EXPLORE_CARD_SHELL_CLASS, type ExploreCardLook } from '~/partials/explore/explore-card/explore-card-shell';

import { CallEntityLink } from '../call-entity-link';
import { spaceCallPath } from '../routes';
import { pastCallDurationLabel } from '../series/format';
import type { PastCall } from './api';
import { CallRecordingPlayer } from './call-recording-player';

export { pastCallDurationLabel };

export const PAST_CALL_CARD_COPY = {
  kind: 'Community call',
} as const;

/** "Oct 23, 2026". */
export function pastCallDateLabel(iso: string): string | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(ms);
}

/** An ended call's length: its recording's, once published and ready, else the call's. */
export function pastCallLengthLabel({
  recording,
  duration_seconds,
}: {
  recording: { duration_seconds: number | null } | null;
  duration_seconds: number | null;
}) {
  return pastCallDurationLabel(recording?.duration_seconds ?? duration_seconds);
}

/**
 * A published past call on Explore (GEO-3421): its space, title, date and the recording. Nothing
 * is signed or fetched until the play button is tapped; the list's thumbnail is the poster.
 */
export function PastCallCard({
  call,
  look = 'default',
}: {
  call: PastCall;
  /** Under Explore's redesign (GEO-3963) it stands in the same frame as the cards around it. */
  look?: ExploreCardLook;
}) {
  const { ref, nearViewport } = useNearViewport();
  const date = pastCallDateLabel(call.ended_at);
  const duration = pastCallLengthLabel(call);
  const meta = [PAST_CALL_CARD_COPY.kind, date, duration].filter(Boolean).join(' · ');

  return (
    <article
      ref={ref}
      className={look === 'explore' ? `${EXPLORE_CARD_SHELL_CLASS} gap-2` : EXPLORE_CARD_CLASS}
      data-testid="past-call-card"
    >
      <Text as="p" variant="footnoteMedium" color="grey-04" className="flex flex-wrap items-center gap-1">
        <Link href={NavUtils.toSpace(call.space_id)} className="text-text hover:underline">
          {call.space_name ?? 'Space'}
        </Link>
        <span aria-hidden>·</span>
        <span>{meta}</span>
        <CallEntityLink spaceId={call.space_id} entityId={call.entity_id} className="text-text hover:underline" />
      </Text>
      <Link href={spaceCallPath(call.space_id, call.call_id)} className="hover:underline">
        <Text as="h2" variant="mediumTitle">
          {call.name}
        </Text>
      </Link>
      <div className="w-full max-w-[773px]">
        {nearViewport ? (
          <CallRecordingPlayer
            callId={call.call_id}
            preload="none"
            signOnPlay
            poster={call.recording?.thumbnail_url}
            className="aspect-[773/435] rounded-xl"
          />
        ) : (
          <div className="aspect-[773/435] w-full rounded-xl bg-text" />
        )}
      </div>
    </article>
  );
}
