'use client';

import * as React from 'react';

import Link from 'next/link';

import type { PastCall } from '~/core/space-calls/recording/api';
import { spaceCallPath } from '~/core/space-calls/routes';
import { callDateLabel, pastCallClockLabel } from '~/core/space-calls/series/format';

import { VideoIcon } from '~/partials/community-calls/icons';

/** The grid the tiles sit in: as many 200 px columns as fit, four across the space page. */
export const PAST_CALL_GRID_CLASS = 'grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4';

/**
 * An ended call as a tile: the recording's still (a placeholder until one is published and ready),
 * its length, its name and its date, with the series when it names the call differently.
 */
export function PastCallTile({ spaceId, call }: { spaceId: string; call: PastCall }) {
  const length = pastCallClockLabel(call.recording?.duration_seconds ?? call.duration_seconds);
  const series = call.series?.name && call.series.name !== call.name ? call.series.name : null;
  const meta = [callDateLabel(call.starts_at), series].filter(Boolean).join(' · ');

  return (
    <li className="min-w-0" data-testid="calls-tab-past-row">
      <Link
        href={spaceCallPath(spaceId, call.call_id)}
        className="group flex h-full flex-col overflow-hidden rounded-lg border border-grey-02 bg-white hover:border-grey-03 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
      >
        <span className="relative block aspect-video w-full bg-grey-05">
          <PastCallStill url={call.recording?.thumbnail_url ?? null} />
          {length ? (
            <span
              className="absolute right-2 bottom-2 rounded-sm bg-black/70 px-1.5 text-footnoteMedium text-white tabular-nums"
              data-testid="past-call-length"
            >
              {length}
            </span>
          ) : null}
        </span>
        <span className="flex flex-col gap-1 px-3 pt-2.5 pb-3">
          <span className="line-clamp-2 text-quoteMedium group-hover:underline">{call.name}</span>
          {meta ? <span className="truncate text-chat text-grey-04">{meta}</span> : null}
        </span>
      </Link>
    </li>
  );
}

/** The signed still, or a camera mark when there is none or it fails to load (an expired signature). */
function PastCallStill({ url }: { url: string | null }) {
  const [failed, setFailed] = React.useState(false);
  if (url && !failed) {
    return (
      // A signed URL that expires; next/image would cache it past its life.
      <img
        src={url}
        alt=""
        className="absolute inset-0 size-full object-cover"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="absolute inset-0 flex items-center justify-center text-grey-03 [&_svg]:size-8"
      data-testid="past-call-placeholder"
    >
      <VideoIcon />
    </span>
  );
}
