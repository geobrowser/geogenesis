'use client';

import * as React from 'react';

import cx from 'classnames';

import { ActionContextProvider } from '~/core/action-context-provider';
import type { ClaimStanceSide } from '~/core/claims/stance/claim-stance-query';
import type { ClaimVoteTarget } from '~/core/templates/models';
import { ClaimVoteBinding, type TemplateVoteBinding } from '~/core/templates/primitives/template-claim-vote';

import { ResponsePositionIcon } from '~/design-system/icons/response-position-icon';

import { ExploreDecisionRow } from '~/partials/explore/explore-card/explore-decision-row';

/** The panel's horizontal inset (guest.css `--panel-inset`), shared by rows, the empty line and the tabs. */
export const PANEL_INSET_CLASS = 'px-[clamp(12px,calc(5cqw-32px),20px)] @max-[840px]/claimpage:px-4';

/**
 * A row's box: the panel inset on the left, and on the right room for the "+" button that floats
 * over the list's bottom-right corner (44px + its 19px inset, and a 4px gap), so the button never
 * covers a row's text as the list scrolls under it.
 */
export const ROW_CLASS = cx(
  'py-6 @max-[840px]/claimpage:py-5',
  PANEL_INSET_CLASS,
  'pr-[67px] @max-[840px]/claimpage:pr-[67px]'
);

/** A row's text block, as the prototype's `.argument p`. */
const ROW_TEXT_CLASS =
  'm-0 text-[16px] leading-[1.33] font-normal tracking-[-0.22px] [overflow-wrap:anywhere] whitespace-pre-line';

/**
 * One claim in the Supporting / Opposing panel (GEO-3974): its text and, under it, Agree / Disagree.
 * After a vote the control becomes the compact tally — the side, a share bar, the percent, the vote
 * count — and a click on it brings the two halves back to change the vote.
 */
export function ClaimArgumentRow({
  target,
  side,
  position,
  kindLabel,
  note,
}: {
  target: ClaimVoteTarget;
  side: ClaimStanceSide;
  /** 1-based, for the analytics list context. */
  position: number;
  /** "Factual" / "Judgment", drawn on rows the reader just added (the prototype's `.argument-kind`). */
  kindLabel?: string;
  note?: string;
}) {
  return (
    <ActionContextProvider value={{ list_id: 'claim_page_stance', list_section_id: side, item_position: position }}>
      <article className={ROW_CLASS} data-claim-argument="">
        {kindLabel ? <p className="m-0 mb-[7px] text-[13px] text-[#656565]">{kindLabel}</p> : null}
        <p className={ROW_TEXT_CLASS}>{target.title}</p>
        {note ? <p className="m-0 mt-2 text-[14px] text-[#595959]">{note}</p> : null}
        <ClaimVoteBinding voteTarget={target}>
          {vote => (vote ? <ArgumentVoteControl title={target.title} vote={vote} /> : null)}
        </ClaimVoteBinding>
      </article>
    </ActionContextProvider>
  );
}

/** A row still publishing: its text and the status where the vote control will be. */
export function PendingArgumentRow({
  title,
  kindLabel,
  note,
  status,
}: {
  title: string;
  kindLabel?: string;
  note?: string;
  status: string;
}) {
  return (
    <article className={ROW_CLASS} aria-busy="true" data-claim-argument="">
      {kindLabel ? <p className="m-0 mb-[7px] text-[13px] text-[#656565]">{kindLabel}</p> : null}
      <p className={ROW_TEXT_CLASS}>{title}</p>
      {note ? <p className="m-0 mt-2 text-[14px] text-[#595959]">{note}</p> : null}
      <p className="m-0 mt-3 text-[14px] text-[#656565]">{status}</p>
    </article>
  );
}

/** The share a side holds, as the tally draws it. */
export function argumentTally(vote: Pick<TemplateVoteBinding, 'userVote' | 'agreeCount' | 'disagreeCount'>) {
  const agree = vote.agreeCount ?? 0;
  const disagree = vote.disagreeCount ?? 0;
  const total = agree + disagree;
  const held = vote.userVote === 'disagree' ? disagree : agree;
  return { total, share: total > 0 ? Math.round((held / total) * 100) : 0 };
}

export function ArgumentVoteControl({ title, vote }: { title: string; vote: TemplateVoteBinding }) {
  const [editing, setEditing] = React.useState(false);
  const showTally = vote.userVote !== null && !editing;

  // The tally and Agree / Disagree replace each other, unmounting the focused button. When the swap
  // starts from a control in this row, focus the one that takes its place, so a keyboard reader is
  // not sent back to the top of the page.
  const containerRef = React.useRef<HTMLDivElement>(null);
  const refocusRef = React.useRef(false);
  const markRefocus = () => {
    refocusRef.current = Boolean(containerRef.current?.contains(document.activeElement));
  };
  React.useEffect(() => {
    if (!refocusRef.current) return;
    refocusRef.current = false;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    containerRef.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus({ preventScroll: true });
  }, [showTally]);

  return (
    <div ref={containerRef} className="mt-3 flex flex-col gap-1">
      {showTally ? (
        <ArgumentTally
          vote={vote}
          onEdit={() => {
            markRefocus();
            setEditing(true);
          }}
        />
      ) : (
        <div
          // The prototype's `.argument-control` labels: 15px at weight 450, kept on a narrow pill too.
          className="w-[260px] max-w-full [&_button]:text-[15px] [&_button]:font-[450]"
          aria-label={`Vote on ${title}`}
          role="group"
        >
          <ExploreDecisionRow
            responseKind="stance"
            viewerPosition={vote.userVote === 'agree' ? true : vote.userVote === 'disagree' ? false : null}
            disabled={vote.disabled}
            titleFor={position => vote.titleFor(position ? 'agree' : 'disagree') ?? ''}
            onRespond={position => {
              markRefocus();
              vote.press(position ? 'agree' : 'disagree');
              setEditing(false);
            }}
          />
        </div>
      )}
      {vote.error ? (
        <span role="alert" className="text-[12.5px] text-red-01">
          {vote.error}
        </span>
      ) : null}
    </div>
  );
}

function ArgumentTally({ vote, onEdit }: { vote: TemplateVoteBinding; onEdit: () => void }) {
  const { total, share } = argumentTally(vote);
  const label = vote.userVote === 'disagree' ? 'Disagree' : 'Agree';
  // The bar grows from empty once drawn (the prototype's `tally-in`).
  const [grown, setGrown] = React.useState(false);
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <button
      type="button"
      onClick={onEdit}
      aria-label={`Change vote: ${label}, ${share} percent, ${total} ${total === 1 ? 'vote' : 'votes'}`}
      data-geo-analytics-label="Change vote"
      data-geo-analytics-intent="claim_vote_edit"
      className={cx(
        'inline-flex h-[50px] max-w-full items-center self-start overflow-hidden rounded-[30px] bg-[#efefef] whitespace-nowrap',
        'px-[clamp(12px,2cqw,29px)] text-[15px] font-[450] tracking-[-0.35px] text-[#151515] tabular-nums',
        'hover:bg-[#e8e8e8] focus-visible:outline-offset-[-3px] @max-[380px]/claimpage:px-2.5 md:h-11'
      )}
    >
      <span aria-hidden="true" className="mr-[5px] grid shrink-0 place-items-center [&_svg]:size-[19px]">
        <ResponsePositionIcon responseKind="stance" position={vote.userVote !== 'disagree'} selected />
      </span>
      <span>{label}</span>
      <i aria-hidden="true" className="mx-[clamp(4px,1.25cqw,17px)] h-4 w-px shrink-0 bg-[#d5d5d5]" />
      <span
        aria-hidden="true"
        className="mr-[9px] h-[5px] w-[clamp(20px,4cqw,56px)] shrink-0 rounded-[9px] bg-[#d5d5d5] @max-[380px]/claimpage:mr-[3px]"
      >
        <i
          className="block h-full rounded-[inherit] bg-[#161616] transition-[width] duration-[275ms] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none"
          style={{ width: grown ? `${share}%` : 0 }}
        />
      </span>
      <span>{share}%</span>
      <i aria-hidden="true" className="mx-[3px] size-1 shrink-0 rounded-full bg-[#d7d7d7]" />
      <span className="text-[#585858]">
        {total} {total === 1 ? 'Vote' : 'Votes'}
      </span>
    </button>
  );
}
