'use client';

import * as React from 'react';

import cx from 'classnames';

import { addFormAnalytics } from '~/core/templates/primitives/entity-overflow-menu';
import { type AddClaimDraftSubmit, useAddClaimDraft } from '~/core/templates/primitives/use-add-claim-draft';

import type { ClaimStanceSide } from '../stance/claim-stance-query';

/** The prototype's plus (index.html `.add-claim`), drawn in the button and, turned 45°, as its close. */
export function PlusMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" width="24" height="24" viewBox="470 654 24 24" fill="currentColor" className={className}>
      <path d="M490.042 664.966C490.613 664.966 491.076 665.429 491.076 666C491.076 666.571 490.613 667.034 490.042 667.034L483.034 667.034L483.034 674.042C483.034 674.613 482.571 675.076 482 675.076C481.429 675.076 480.966 674.613 480.966 674.042L480.966 667.034L473.958 667.034C473.387 667.034 472.924 666.571 472.924 666C472.924 665.429 473.387 664.966 473.958 664.966L480.966 664.966L480.966 657.958C480.966 657.387 481.429 656.924 482 656.924C482.571 656.924 483.034 657.387 483.034 657.958L483.034 664.966L490.042 664.966Z" />
    </svg>
  );
}

export const ROUND_BUTTON_CLASS =
  'grid size-11 place-items-center rounded-full bg-[#151515] text-white shadow-[0_2px_12px_rgb(0_0_0/12%)] transition-[background-color,transform] duration-[140ms] hover:bg-[#303030] active:scale-[.96] focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[#151515] motion-reduce:transition-none motion-reduce:active:scale-100';

const KIND_OPTIONS = [
  { id: 'fact', label: 'Factual' },
  { id: 'judgment', label: 'Judgment' },
] as const;

export function addClaimLabel(side: ClaimStanceSide) {
  return side === 'supporting' ? 'Add supporting claim' : 'Add opposing claim';
}

/**
 * The claim page's Add claim form (GEO-3974), drawn over the panel as the prototype's composer:
 * Factual / Judgment, the claim, an optional context note, Cancel and "Add supporting claim" /
 * "Add opposing claim". The form's state and submit are the template's Add claim form's
 * (`useAddClaimDraft`), so publishing, the held draft through sign-in and analytics are the same.
 *
 * Controlled from the panel: `open` mirrors the draft hook's, so a draft restored after sign-in
 * opens the composer again.
 */
export function useClaimComposer({
  side,
  onSubmit,
  holdDraft,
}: {
  side: ClaimStanceSide;
  onSubmit: AddClaimDraftSubmit;
  holdDraft?: (restore: () => void, surface?: string) => void;
}) {
  const label = addClaimLabel(side);
  const analytics = addFormAnalytics(label);
  const draft = useAddClaimDraft({ onSubmit, holdDraft, surface: analytics.surface });
  return { ...draft, label, analytics };
}

export function ClaimComposer({
  composer,
  onClose,
}: {
  composer: ReturnType<typeof useClaimComposer>;
  onClose: () => void;
}) {
  const { label, analytics, title, setTitle, kind, setKind, note, setNote, canSubmit, submit } = composer;
  const titleId = React.useId();
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    textareaRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      // Not aria-modal: it covers only the panel, and the debate beside it stays usable. The panel
      // makes what is under the backdrop inert instead.
      role="dialog"
      aria-labelledby={titleId}
      className={cx(
        'absolute inset-0 z-[3] grid items-end px-5 pt-2.5 pb-[74px]',
        // Phones: the panel runs with the page, so the form sits over the screen's foot, clear of "+".
        '@max-[840px]/claimpage:fixed @max-[840px]/claimpage:z-[41] @max-[840px]/claimpage:px-4 @max-[840px]/claimpage:pb-[calc(max(1rem+var(--app-bottom-inset,0px),env(safe-area-inset-bottom))+108px)]'
      )}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={submit}
        data-geo-analytics-label={analytics.label}
        data-geo-analytics-intent="submit_add"
        className={cx(
          'grid max-h-full min-h-0 w-full gap-3.5 overflow-y-auto overscroll-contain rounded-[20px] border border-[#e7e7e7] bg-white',
          'p-[clamp(16px,1.5vw,24px)] text-[#151515] shadow-[0_10px_23px_rgb(0_0_0/14%)] max-[365px]:p-3.5'
        )}
      >
        <h2 id={titleId} className="m-0 text-[19px] leading-[1.22] font-[550] tracking-[-0.55px]">
          {label}
        </h2>
        <fieldset className="m-0 flex gap-1.5 border-0 p-0">
          <legend className="sr-only">Claim type</legend>
          {KIND_OPTIONS.map(option => (
            <label key={option.id} className="relative cursor-pointer">
              <input
                type="radio"
                name="kind"
                value={option.id}
                checked={kind === option.id}
                onChange={() => setKind(option.id)}
                className="peer absolute inset-0 m-0 size-full cursor-pointer opacity-0"
              />
              <span className="block rounded-[20px] border border-[#dedede] px-[13px] py-1.5 text-[14px] leading-[19px] transition-colors duration-[130ms] peer-checked:border-[#151515] peer-checked:bg-[#151515] peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#151515] motion-reduce:transition-none">
                {option.label}
              </span>
            </label>
          ))}
        </fieldset>
        <label className="grid gap-[7px] text-[14px] font-medium text-[#373737]">
          Claim
          <textarea
            ref={textareaRef}
            name="statement"
            rows={3}
            required
            value={title}
            onChange={event => setTitle(event.target.value)}
            placeholder={kind === 'fact' ? 'Write a clear, testable statement…' : 'Write your judgment…'}
            className={cx(COMPOSER_FIELD_CLASS, 'max-h-[200px] min-h-[76px] resize-y max-[700px]:resize-none')}
          />
        </label>
        <label className="grid gap-[7px] text-[14px] font-medium text-[#373737]">
          <span>
            Context note <span className="font-normal text-[#666]">(optional)</span>
          </span>
          <input
            name="context"
            type="text"
            value={note}
            onChange={event => setNote(event.target.value)}
            placeholder="Key citation or clarification…"
            className={COMPOSER_FIELD_CLASS}
          />
        </label>
        <div className="flex flex-wrap justify-start gap-2 max-[700px]:gap-1.5">
          <button
            type="button"
            onClick={onClose}
            data-geo-analytics-label={`${analytics.label} cancel`}
            data-geo-analytics-intent="cancel_add"
            className={cx(COMPOSER_ACTION_CLASS, 'border border-[#ddd] bg-white hover:bg-[#f5f5f5]')}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            data-geo-analytics-label={`${analytics.label} submit`}
            data-geo-analytics-intent="submit_add"
            className={cx(
              COMPOSER_ACTION_CLASS,
              'bg-[#151515] text-white disabled:cursor-default disabled:bg-[#a6a6a6]'
            )}
          >
            {label}
          </button>
        </div>
      </form>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close claim form"
        title="Close"
        className={cx(
          ROUND_BUTTON_CLASS,
          'absolute right-5 bottom-5',
          // Phones: where "+" was, clear of the assistant's launcher (see PLUS_CLEARS_LAUNCHER_CLASS).
          '@max-[840px]/claimpage:right-4 @max-[840px]/claimpage:bottom-[calc(max(1rem+var(--app-bottom-inset,0px),env(safe-area-inset-bottom))+52px)]'
        )}
      >
        <PlusMark className="rotate-45" />
      </button>
    </div>
  );
}

const COMPOSER_FIELD_CLASS =
  'box-border w-full rounded-[12px] border border-[#dcdcdc] bg-white px-[13px] py-[11px] text-[16px] leading-[1.4] font-normal text-[#151515] placeholder:text-[#878787] focus:border-[#151515] focus:shadow-[inset_0_0_0_.5px_#151515] focus:outline-0';

const COMPOSER_ACTION_CLASS =
  'min-h-10 rounded-[24px] px-3.5 py-2 text-[15px] font-medium tracking-[-0.35px] max-[700px]:min-h-11 max-[700px]:px-3 max-[365px]:px-2 max-[365px]:text-[14px] pointer-coarse:min-h-11';
