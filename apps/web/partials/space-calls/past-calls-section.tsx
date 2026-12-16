'use client';

import * as React from 'react';

import { HubPillButton } from '~/core/debates/matchmaking/hub-pill-button';
import { useSpacePastCalls } from '~/core/space-calls/series/past-calls';

import { Text } from '~/design-system/text';

import { PAST_CALL_GRID_CLASS, PastCallTile } from './past-call-tile';

export const PAST_CALLS_COPY = {
  title: 'Past calls',
  empty: 'No past calls yet.',
  failed: 'Could not load past calls.',
  all: 'Show all',
  more: 'Show more',
  loading: 'Loading…',
} as const;

/** Tiles shown before Show all: one row at the widest. */
export const PAST_CALLS_FOLDED = 4;

/** A space's ended calls, newest first, recorded or not (GEO-3420), as a grid of tiles. */
export function PastCallsSection({ spaceId }: { spaceId: string }) {
  const past = useSpacePastCalls(spaceId);
  const [unfolded, setUnfolded] = React.useState(false);
  const calls = past.data?.pages.flatMap(page => page.calls) ?? [];

  if (past.isError && calls.length === 0) {
    return (
      <PastCallsGrid title={PAST_CALLS_COPY.title} testId="calls-tab-past">
        <Text as="p" variant="metadata" color="grey-04">
          {PAST_CALLS_COPY.failed}
        </Text>
      </PastCallsGrid>
    );
  }
  if (!past.data) return null;

  const folded = !unfolded && (calls.length > PAST_CALLS_FOLDED || past.hasNextPage);
  const shown = folded ? calls.slice(0, PAST_CALLS_FOLDED) : calls;

  return (
    <PastCallsGrid
      title={PAST_CALLS_COPY.title}
      testId="calls-tab-past"
      action={
        folded ? (
          <HubPillButton analyticsLabel="Calls tab past all" onClick={() => setUnfolded(true)}>
            {PAST_CALLS_COPY.all}
          </HubPillButton>
        ) : null
      }
      footer={
        !folded && past.hasNextPage ? (
          <HubPillButton
            analyticsLabel="Calls tab past more"
            pending={past.isFetchingNextPage}
            pendingLabel={PAST_CALLS_COPY.loading}
            onClick={() => void past.fetchNextPage()}
          >
            {PAST_CALLS_COPY.more}
          </HubPillButton>
        ) : null
      }
    >
      {calls.length === 0 ? (
        <Text as="p" variant="metadata" color="grey-04">
          {PAST_CALLS_COPY.empty}
        </Text>
      ) : (
        <ul className={PAST_CALL_GRID_CLASS}>
          {shown.map(call => (
            <PastCallTile key={call.call_id} spaceId={spaceId} call={call} />
          ))}
        </ul>
      )}
    </PastCallsGrid>
  );
}

/** A past-calls heading with an optional action beside it, its tiles, and an optional footer. */
export function PastCallsGrid({
  title,
  testId,
  action,
  footer,
  children,
}: {
  title: string;
  testId: string;
  action?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-3" data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <Text as="h2" variant="smallTitle">
          {title}
        </Text>
        {action}
      </div>
      {children}
      {footer ? <div className="flex">{footer}</div> : null}
    </section>
  );
}
