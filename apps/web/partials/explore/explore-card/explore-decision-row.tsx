'use client';

import * as React from 'react';

import cx from 'classnames';

import type { DebateAnalyticsAttributes } from '~/core/debates/matchmaking/hub-analytics';
import { CLAIM_RESPONSE_COPY, type ResponseKind } from '~/core/responses/entity-response';

import { ResponsePositionIcon } from '~/design-system/icons/response-position-icon';

import { ResponseButton } from '~/partials/entity-page/response-button';

/**
 * The Explore redesign's vote row (GEO-3963, the prototype's `.decision`): Agree and Disagree as the
 * two halves of one #efefef pill, a 1px rule between them, and the card's own actions after it on the
 * same line. `PositionRow` hands over to this for `look="explore"`, so it takes the same press,
 * pending, title and analytics wiring the other looks do — only the drawing differs.
 *
 * The halves are 1fr / 1.12fr because "Disagree" is the longer word; the rule sits where the two
 * labels' optical centres put it (47.17%), not at the seam. Under 330px of row the prototype narrows
 * the labels and moves the split to 1fr / 1.19fr.
 *
 * Each thumb is drawn twice, outline and filled, and the two cross-fade on `aria-pressed` (95ms), so
 * picking a side never swaps an element under the finger.
 */
export function ExploreDecisionRow({
  responseKind,
  viewerPosition,
  onRespond,
  disabled,
  pending,
  titleFor,
  localSide = null,
  endSlot,
  analyticsFor,
  note,
}: {
  responseKind: ResponseKind;
  viewerPosition: boolean | null;
  onRespond?: (position: boolean) => void;
  disabled?: boolean;
  pending?: boolean;
  titleFor?: (position: boolean) => string;
  /** The side held only on this device; it changes what a screen reader is told the held side is. */
  localSide?: boolean | null;
  /** The card's own actions (share, comments), on the same line after the pill. */
  endSlot?: React.ReactNode;
  analyticsFor?: (position: boolean) => DebateAnalyticsAttributes | undefined;
  /** One line under the row, for the host's own note. */
  note?: React.ReactNode;
}) {
  const copy = CLAIM_RESPONSE_COPY;
  const halves = [true, false] as const;

  return (
    <div className="@container/reactions w-full">
      <div className="flex w-full items-center gap-2 md:gap-1.5">
        <div
          role="group"
          aria-label="Your position"
          data-explore-decision=""
          className={cx(
            'relative isolate grid h-[50px] min-w-0 flex-1 grid-cols-[1fr_1.12fr] items-stretch rounded-[32px] bg-[#efefef] text-[#151515] md:h-11',
            "after:absolute after:top-[17px] after:left-[47.17%] after:-z-10 after:h-4 after:w-px after:bg-[#d7d7d7] after:content-[''] md:after:top-[14px]",
            '@max-[330px]/reactions:grid-cols-[1fr_1.19fr] @max-[330px]/reactions:after:left-[45.66%]'
          )}
        >
          {halves.map(position => (
            <DecisionHalf
              key={String(position)}
              label={position ? copy.positiveAction : copy.negativeAction}
              position={position}
              responseKind={responseKind}
              selected={viewerPosition === position}
              localOnly={localSide === position}
              onRespond={onRespond}
              disabled={disabled}
              pending={pending}
              title={titleFor?.(position)}
              analytics={analyticsFor?.(position)}
            />
          ))}
        </div>
        {endSlot ? <div className="flex shrink-0 items-center gap-2 md:gap-1.5">{endSlot}</div> : null}
      </div>
      {note}
    </div>
  );
}

function DecisionHalf({
  label,
  position,
  responseKind,
  selected,
  localOnly,
  onRespond,
  disabled,
  pending,
  title,
  analytics,
}: {
  label: string;
  position: boolean;
  responseKind: ResponseKind;
  selected: boolean;
  localOnly: boolean;
  onRespond?: (position: boolean) => void;
  disabled?: boolean;
  pending?: boolean;
  title?: string;
  analytics?: DebateAnalyticsAttributes;
}) {
  const className = cx(
    'group/vote relative flex min-w-0 items-center justify-center gap-[5px] whitespace-nowrap',
    'text-[15px] font-medium tracking-[-0.35px] md:gap-[3px]',
    position ? 'rounded-l-[32px] pl-3 md:pl-0' : 'rounded-r-[32px] pr-4 md:pr-0',
    '@max-[330px]/reactions:gap-[3px] @max-[330px]/reactions:px-0 @max-[330px]/reactions:text-[14px]',
    'focus-visible:z-10'
  );
  const content = (
    <>
      <span
        data-explore-vote-thumb=""
        aria-hidden="true"
        className="grid shrink-0 place-items-center [&_svg]:size-5 @max-[330px]/reactions:[&_svg]:size-[17px] md:[&_svg]:size-[18px] [&>span]:col-start-1 [&>span]:row-start-1 [&>span]:transition-opacity [&>span]:duration-[95ms] [&>span]:ease-out motion-reduce:[&>span]:transition-none"
      >
        <span className={selected ? 'opacity-0' : 'opacity-100'}>
          <ResponsePositionIcon responseKind={responseKind} position={position} />
        </span>
        <span className={selected ? 'opacity-100' : 'opacity-0'}>
          <ResponsePositionIcon responseKind={responseKind} position={position} selected />
        </span>
      </span>
      <span className="truncate">{label}</span>
      {selected ? (
        <span className="sr-only">{localOnly ? ' — your response, not counted yet' : ' — your response'}</span>
      ) : null}
    </>
  );

  if (!onRespond) {
    return (
      <div className={className} data-selected={selected || undefined}>
        {content}
      </div>
    );
  }

  return (
    <ResponseButton
      selected={selected}
      pending={pending}
      disabled={disabled}
      actionTitle={title}
      onPress={() => onRespond(position)}
      className={cx(className, 'disabled:opacity-60')}
      buttonProps={analytics}
    >
      {content}
    </ResponseButton>
  );
}
