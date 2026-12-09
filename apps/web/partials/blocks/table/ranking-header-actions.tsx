'use client';

import { Button, DARK_BUTTON_FOCUS_CLASS_NAME } from '~/design-system/button';

import { RankingBallotReadError } from './ranking-ballot-read-error';
import { getRankingPeriodIcon } from './ranking-period-metadata';
import type { RankingBlockState } from './use-ranking-block-state';

type Props = {
  state: RankingBlockState;
};

const ACTION_BUTTON_CLASS =
  'h-7 shrink-0 !gap-0 !rounded-full !px-2.5 !py-0 !text-[16px] !leading-[13px] font-normal tracking-[-0.35px] whitespace-nowrap !shadow-none focus-visible:!border-text focus-visible:!shadow-inner-text disabled:!border-transparent disabled:!bg-divider disabled:!text-grey-03';

/**
 * Period label + Rank/View action. Rendered by the block header so it shares a row
 * with the block title rather than sitting above the entries.
 */
export function RankingHeaderActions({ state }: Props) {
  const {
    periodState,
    periodLabel,
    hasMySubmission,
    isRollingRolledOff,
    isSaving,
    openRankingCompose,
    ballotReadError,
    retryBallotRead,
    canComposeEdit,
  } = state;

  // A rolled-off rolling ballot is treated as absent (useRankingSubmissions
  // blanks mySubmission, so hasMySubmission is already false then) — the CTA
  // returns to the primary "Rank" and compose opens fresh. The explicit
  // isRollingRolledOff guard is belt-and-braces for any surface that still
  // reports a submission while rolled off.
  const showViewAction = hasMySubmission && !isRollingRolledOff;

  return (
    <>
      {periodLabel ? (
        <span className="flex min-w-0 shrink-0 items-center gap-1.5 text-metadata text-grey-04">
          {getRankingPeriodIcon(periodState)}
          {periodLabel}
        </span>
      ) : null}
      {ballotReadError ? (
        <RankingBallotReadError compact message={ballotReadError} onRetry={retryBallotRead} />
      ) : showViewAction ? (
        <Button
          variant="secondary"
          className={`${ACTION_BUTTON_CLASS} !border-grey-02 !bg-white !text-text hover:!border-grey-02 hover:!bg-white`}
          disabled={isSaving}
          onClick={() => void openRankingCompose('view')}
        >
          View
        </Button>
      ) : canComposeEdit ? (
        <Button
          variant="primary"
          className={`${ACTION_BUTTON_CLASS} !border-transparent !bg-[#151515] !text-white hover:!bg-[#151515] ${DARK_BUTTON_FOCUS_CLASS_NAME}`}
          disabled={isSaving}
          onClick={() => void openRankingCompose('edit')}
        >
          Rank
        </Button>
      ) : null}
    </>
  );
}
