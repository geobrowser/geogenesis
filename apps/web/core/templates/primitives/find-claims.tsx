'use client';

import * as Dialog from '@radix-ui/react-dialog';

import * as React from 'react';

import { useIsPhoneLayout } from '~/core/hooks/use-is-phone-layout';
import { ID } from '~/core/id';
import { Z_LAYER_CLASS } from '~/core/z-layers';

import { BottomSheet } from '~/design-system/bottom-sheet';
import { CheckboxVisual } from '~/design-system/checkbox';

import type { ClaimDraftView } from '../find-claims/types';
import type { FindClaimsApi, FindClaimsResult } from '../find-claims/use-find-claims';
import type { EntityLinkRowModel } from '../models';
import { cleanSourceUrl } from '../source-add/source-url';
import { ADD_FORM_ACTIONS_CLASS } from './entity-overflow-menu';
import { CloseIcon } from './icons';
import { claimNameKey, useReadShownClaims } from './shown-claims';

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

const TEXT_BUTTON =
  'inline-flex h-7 shrink-0 cursor-pointer items-center border-0 bg-transparent p-0 text-[13px] font-medium disabled:cursor-default disabled:opacity-40';
const PRIMARY_TEXT = `${TEXT_BUTTON} text-ctaPrimary hover:text-ctaHover`;
const QUIET_TEXT = `${TEXT_BUTTON} text-grey-04 hover:text-text`;

/** "Find claims" on one section's sources. Null on a page with nothing to publish to. */
export type FindClaimsSection = { api: FindClaimsApi; review: (draft: ClaimDraftView) => void };

const draftFor = (api: FindClaimsApi, itemId: string) => api.drafts.find(draft => ID.equals(draft.sourceId, itemId));

/** Whether a source can be read by the import: it has a web link, and is not a video or a debate. */
function canFindClaims(item: EntityLinkRowModel): boolean {
  if (item.plain || item.mediaType === 'video' || item.kind === 'debate' || item.kind === 'episode') return false;
  return Boolean(item.externalUrl && cleanSourceUrl(item.externalUrl));
}

/** Runs one press at a time and keeps what it answered. */
function usePress() {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const press = async (run: () => Promise<FindClaimsResult>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await run();
    if (!mounted.current) return;
    setBusy(false);
    setError(result?.error ?? null);
  };
  return { busy, error, press };
}

/** A source card's "Find claims" line: the button, then how the search is going. */
export function SourceFindClaims({ item, section }: { item: EntityLinkRowModel; section: FindClaimsSection }) {
  const draft = draftFor(section.api, item.id);
  if (!draft && !canFindClaims(item)) return null;
  return (
    <div className="border-t border-divider/80 pt-2.5" data-testid="find-claims">
      {draft ? <DraftStatus draft={draft} section={section} /> : <FindClaimsButton item={item} api={section.api} />}
    </div>
  );
}

function FindClaimsButton({ item, api }: { item: EntityLinkRowModel; api: FindClaimsApi }) {
  const { busy, error, press } = usePress();
  const url = cleanSourceUrl(item.externalUrl ?? '');
  if (!url) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <button
        type="button"
        disabled={busy}
        title="Find claims in this source"
        data-geo-analytics-label="Template find claims"
        data-geo-analytics-intent="find_claims"
        onClick={() => void press(() => api.start({ id: item.id, name: item.title, url, spaceId: item.spaceId }))}
        className={`${PRIMARY_TEXT} self-start`}
      >
        {busy ? 'Starting…' : 'Find claims in this source'}
      </button>
      {error && (
        <p role="alert" className="m-0 text-[13px] leading-[18px] text-red-01">
          {error}
        </p>
      )}
    </div>
  );
}

function DraftStatus({ draft, section }: { draft: ClaimDraftView; section: FindClaimsSection }) {
  const { busy, error, press } = usePress();
  const { api, review } = section;
  const dismiss = (
    <button
      type="button"
      disabled={busy}
      data-geo-analytics-label="Template find claims dismiss"
      data-geo-analytics-intent="dismiss_find_claims"
      onClick={() => void press(() => api.dismiss(draft))}
      className={QUIET_TEXT}
    >
      Dismiss
    </button>
  );

  return (
    <div
      className="flex flex-col gap-0.5 text-[13px] leading-[18px]"
      data-testid="find-claims-status"
      data-status={draft.status}
      aria-live="polite"
    >
      {draft.status === 'working' && (
        <>
          <span className="inline-flex items-center gap-2 font-medium text-text">
            <span aria-hidden className="size-2 shrink-0 animate-pulse rounded-full bg-ctaPrimary" />
            Finding claims…
          </span>
          <span className="text-grey-04">This takes a few minutes. You can leave this page and come back.</span>
        </>
      )}

      {draft.status === 'ready' &&
        (draft.claims.length > 0 ? (
          <span className="inline-flex flex-wrap items-center gap-x-3">
            <button
              type="button"
              data-geo-analytics-label="Template find claims review"
              data-geo-analytics-intent="review_found_claims"
              onClick={() => review(draft)}
              className="inline-flex h-7 cursor-pointer items-center rounded-full border border-text bg-text px-3 text-[13px] font-medium text-white"
            >
              {plural(draft.claims.length, 'claim')} found, review
            </button>
            {dismiss}
          </span>
        ) : (
          <span className="inline-flex items-center gap-3 text-grey-04">
            No claims found in this source.
            {dismiss}
          </span>
        ))}

      {draft.status === 'failed' && (
        <>
          <span className="text-red-01">{draft.error ?? "We couldn't read this source."}</span>
          <span className="inline-flex items-center gap-3">
            <button
              type="button"
              disabled={busy}
              data-geo-analytics-label="Template find claims retry"
              data-geo-analytics-intent="retry_find_claims"
              onClick={() => void press(() => api.retry(draft))}
              className={PRIMARY_TEXT}
            >
              {busy ? 'Starting…' : 'Retry'}
            </button>
            {dismiss}
          </span>
        </>
      )}

      {draft.status === 'published' && (
        <span className="text-grey-04">{plural(draft.publishedCount ?? 0, 'claim')} published from this source.</span>
      )}

      {error && (
        <span role="alert" className="text-red-01">
          {error}
        </span>
      )}
    </div>
  );
}

/** Drafts of sources the section isn't showing a card for, so a paid search is never out of reach. */
export function UnlistedDrafts({
  items,
  section,
}: {
  items: readonly EntityLinkRowModel[];
  section: FindClaimsSection;
}) {
  const unlisted = section.api.drafts.filter(
    draft => draft.status !== 'published' && !items.some(item => ID.equals(item.id, draft.sourceId))
  );
  if (unlisted.length === 0) return null;
  return (
    <ul aria-label="Sources being searched for claims" className="m-0 list-none p-0">
      {unlisted.map(draft => (
        <li key={draft.id} className="flex flex-col gap-1 border-t border-divider/80 py-2">
          <span className="truncate text-[14px] leading-[20px] text-text">{draft.sourceName}</span>
          <DraftStatus draft={draft} section={section} />
        </li>
      ))}
    </ul>
  );
}

/** The review state of a section: which draft is open. Held here so a card that moves keeps it open. */
export function useFindClaimsSection(api: FindClaimsApi | undefined, items: readonly EntityLinkRowModel[]) {
  const readShownClaims = useReadShownClaims();
  // What the page showed as the review opened, so publishing doesn't relabel the list behind it.
  const [reviewing, setReviewing] = React.useState<{ id: string; shown: ReadonlySet<string> } | null>(null);
  const section = React.useMemo<FindClaimsSection | null>(
    () => (api ? { api, review: draft => setReviewing({ id: draft.id, shown: readShownClaims() }) } : null),
    [api, readShownClaims]
  );
  const draft = api?.drafts.find(({ id, status }) => id === reviewing?.id && status === 'ready');
  const dialog =
    api && draft && reviewing ? (
      <ReviewClaims
        key={draft.id}
        draft={draft}
        api={api}
        shown={reviewing.shown}
        spaceId={items.find(item => ID.equals(item.id, draft.sourceId))?.spaceId}
        onClose={() => setReviewing(null)}
      />
    ) : null;
  return { section, dialog };
}

function ReviewClaims({
  draft,
  api,
  shown,
  spaceId,
  onClose,
}: {
  draft: ClaimDraftView;
  api: FindClaimsApi;
  /** Keys of the claims already on the page. They start unticked. */
  shown: ReadonlySet<string>;
  spaceId: string | undefined;
  onClose: () => void;
}) {
  const phone = useIsPhoneLayout();
  const { busy, error, press } = usePress();
  const [dropped, setDropped] = React.useState<ReadonlySet<string>>(
    () => new Set(draft.claims.filter(claim => shown.has(claimNameKey(claim.name))).map(claim => claim.id))
  );
  const kept = draft.claims.filter(claim => !dropped.has(claim.id));
  const allKept = kept.length === draft.claims.length;
  const title = 'Claims found in this source';

  const toggle = (id: string) =>
    setDropped(prev => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // A publish in flight keeps the list open, so how it ended is seen.
  const onOpenChange = (open: boolean) => {
    if (!open && !busy) onClose();
  };

  const body = (
    <div className="flex min-h-0 flex-col gap-3" data-testid="find-claims-review">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[17px] leading-[23px] font-semibold text-text">{title}</span>
          <a
            href={draft.url}
            target="_blank"
            rel="noopener noreferrer"
            className="truncate text-[14px] leading-[20px] text-ctaPrimary no-underline hover:text-ctaHover"
          >
            {draft.sourceName}
          </a>
        </div>
        <button
          type="button"
          aria-label="Close review"
          disabled={busy}
          onClick={onClose}
          className="inline-grid size-7 shrink-0 cursor-pointer place-items-center border-0 bg-transparent text-grey-04 hover:text-text disabled:opacity-40"
        >
          <CloseIcon className="size-4" />
        </button>
      </div>
      <p className="m-0 text-[13px] leading-[18px] text-grey-04">
        AI found these, so check them before you publish. Each one is linked to this page and to the source.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => setDropped(allKept ? new Set(draft.claims.map(claim => claim.id)) : new Set())}
        className={`${PRIMARY_TEXT} self-start`}
      >
        {allKept ? 'Untick all' : 'Tick all'}
      </button>
      <ul className="m-0 flex min-h-0 list-none flex-col overflow-y-auto overscroll-contain p-0">
        {draft.claims.map(claim => (
          <li key={claim.id} className="border-t border-divider/80">
            <button
              type="button"
              role="checkbox"
              aria-checked={!dropped.has(claim.id)}
              disabled={busy}
              onClick={() => toggle(claim.id)}
              className="flex w-full cursor-pointer items-start gap-3 border-0 bg-transparent px-1 py-2.5 text-left text-text hover:bg-bg disabled:cursor-default"
            >
              <CheckboxVisual checked={!dropped.has(claim.id)} className="mt-0.5" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[15px] leading-[21px]">{claim.name}</span>
                {claim.description && (
                  <span className="text-[13px] leading-[18px] text-grey-04">{claim.description}</span>
                )}
                {/* Keeps the name and the label apart when read aloud. */}{' '}
                {shown.has(claimNameKey(claim.name)) && (
                  <span className="text-[13px] leading-[18px] font-medium text-grey-04">Already on this page</span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="m-0 text-[13px] text-red-01">
          {error}
        </p>
      )}
      <div className={`${ADD_FORM_ACTIONS_CLASS} shrink-0`}>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          className="inline-flex h-8 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-3.5 text-[13px] font-medium text-text hover:border-text disabled:opacity-40"
        >
          Not now
        </button>
        <button
          type="button"
          disabled={busy || kept.length === 0}
          data-geo-analytics-label="Template find claims publish"
          data-geo-analytics-intent="publish_found_claims"
          onClick={() => void press(() => api.publish(draft, kept, { spaceId }))}
          className="inline-flex h-8 cursor-pointer items-center rounded-full border border-text bg-text px-3.5 text-[13px] font-medium text-white disabled:opacity-40"
        >
          {busy ? 'Publishing…' : `Publish ${plural(kept.length, 'claim')}`}
        </button>
      </div>
    </div>
  );

  if (phone) {
    return (
      <BottomSheet open onOpenChange={onOpenChange} title={title}>
        {body}
      </BottomSheet>
    );
  }
  return (
    <Dialog.Root open onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={`fixed inset-0 ${Z_LAYER_CLASS.bottomSheetBackdrop} bg-text/20`} />
        <Dialog.Content
          aria-describedby={undefined}
          className={`fixed top-1/2 left-1/2 ${Z_LAYER_CLASS.bottomSheet} flex max-h-[80dvh] w-[560px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl bg-white p-5 shadow-card focus:outline-hidden`}
        >
          <Dialog.Title className="sr-only">{title}</Dialog.Title>
          {body}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
