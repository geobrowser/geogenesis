'use client';

import * as React from 'react';

import cx from 'classnames';

import type { ClaimStanceRow, ClaimStanceSide } from '~/core/claims/stance/claim-stance-query';
import { useClaimStanceClaims, useClaimStanceCounts } from '~/core/claims/stance/use-claim-stance-claims';
import { useTemplateAddPublish } from '~/core/templates/adapters/use-template-add-publish';
import { type ClaimKind, type ClaimVoteTarget, formatClaimKindLabel } from '~/core/templates/models';
import { TemplateVoteRows } from '~/core/templates/primitives/template-claim-vote';
import { PUBLISHING_LABEL, usePendingAdds } from '~/core/templates/primitives/use-pending-adds';
import { normId } from '~/core/utils/norm-id';

import { Skeleton } from '~/design-system/skeleton';

import { ClaimArgumentRow, PANEL_INSET_CLASS, PendingArgumentRow } from './claim-argument-row';
import { ClaimComposer, PlusMark, ROUND_BUTTON_CLASS, useClaimComposer } from './claim-composer';

const SIDES: readonly ClaimStanceSide[] = ['supporting', 'opposing'];
const TAB_LABEL: Record<ClaimStanceSide, string> = { supporting: 'Supporting claims', opposing: 'Opposing claims' };
const NOTHING_LISTED: readonly string[] = [];

/** "+"'s sticky bottom on phones: the assistant launcher's offset (see `AssistantFab`) + 40px + 12px. */
export const PLUS_CLEARS_LAUNCHER_CLASS =
  '@max-[840px]/claimpage:bottom-[calc(max(1rem+var(--app-bottom-inset,0px),env(safe-area-inset-bottom))+52px)]';

/**
 * How far to scroll so the opened composer is in view, or null when it already is. First the
 * prototype's `openComposer` rule: when less than min(430px, the panel, the room under the sticky
 * header) shows, the panel's top goes to the header's bottom. Then the form itself (`form`: the
 * composer's form and close button), which sits at the panel's foot: a panel taller than the window
 * (a laptop window, where the debate fills its column) can leave it past the fold even so, so the
 * page scrolls on until it ends at the window's bottom, never so far that its top goes under the
 * header. Without this, "+" on a phone opened the form at the bottom of a panel that was mostly below
 * the fold, and on a 1366x650 window its submit button sat under the fold.
 */
export function composerRevealOffset(
  panel: { top: number; bottom: number; height: number },
  headerBottom: number,
  viewportHeight: number,
  form?: { top: number; bottom: number }
): number | null {
  const visible = Math.max(0, Math.min(panel.bottom, viewportHeight) - Math.max(panel.top, headerBottom));
  const wanted = Math.min(430, panel.height, viewportHeight - headerBottom) - 1;
  let offset = visible < wanted ? panel.top - headerBottom : 0;
  if (form) {
    const pastFold = form.bottom - offset - viewportHeight;
    const roomAbove = form.top - offset - headerBottom;
    if (pastFold > 0) offset += Math.max(0, Math.min(pastFold, roomAbove));
  }
  return offset === 0 ? null : offset;
}

/** The nearest ancestor that scrolls the page around the panel, else the window. */
function pageScroller(element: HTMLElement): Pick<Window, 'scrollBy'> {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = window.getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
  }
  return window;
}

/** A claim the reader added from this page: publishing, then published and pinned on top of its side. */
type AddedRow = {
  id: string;
  side: ClaimStanceSide;
  title: string;
  kind: ClaimKind;
  note?: string;
  /** Set once published: where the row votes. */
  spaceId?: string;
};

/**
 * The claim page's right column (GEO-3974): "Supporting claims N" / "Opposing claims N" tabs over the
 * side's list, newest first with the claim's curated rows on top, paged as it scrolls; a round "+"
 * that opens the composer over the panel.
 *
 * Each loaded group (curated rows, then each page) gets its own `TemplateVoteRows`, and so do the
 * rows added here, so a page arriving or a claim being added never changes an earlier group's batch.
 */
export function ClaimArgumentPanel({
  claimId,
  claimName,
  spaceId,
}: {
  claimId: string;
  claimName: string;
  spaceId: string;
}) {
  const [side, setSide] = React.useState<ClaimStanceSide>('supporting');
  const listRef = React.useRef<HTMLDivElement>(null);
  const panelRef = React.useRef<HTMLElement>(null);

  const owner = React.useMemo(
    () => ({ entityId: claimId, entityName: claimName, ownerKind: 'claim' as const, spaceId }),
    [claimId, claimName, spaceId]
  );
  const { add, holdAddDraft } = useTemplateAddPublish({ owner, pageSpaceId: spaceId });
  // Added rows stay pinned for the session, so they are never handed back to the list (see below).
  const added = usePendingAdds<AddedRow>(NOTHING_LISTED);

  // Published adds are pinned on top of their side, so each tab counts them with the rest of what
  // the list shows (C9); the counts ask by id whether the indexer has them yet. One set for both
  // hooks, so the list and the tabs share one counts request.
  const extraIds = React.useMemo(() => {
    const published = (tab: ClaimStanceSide) =>
      added.rows.flatMap(row => (row.side === tab && row.spaceId ? [row.id] : []));
    return { supporting: published('supporting'), opposing: published('opposing') };
  }, [added.rows]);
  const list = useClaimStanceClaims({ claimId, spaceId, side, extraIds });
  const counts = useClaimStanceCounts({ claimId, spaceId, extraIds });
  const countFor = (tab: ClaimStanceSide) => (tab === 'supporting' ? counts.supporting : counts.opposing);

  const composer = useClaimComposer({
    side,
    holdDraft: holdAddDraft,
    onSubmit: draft => {
      const stance = side === 'supporting' ? 'supports' : 'opposes';
      added.add(
        state => ({
          side,
          title: draft.title,
          kind: draft.kind,
          note: draft.note,
          spaceId: state.status === 'published' ? state.spaceId : undefined,
        }),
        add({ kind: 'claim', draft: { ...draft, stance } })
      );
      revealListTop();
    },
  });

  const addedOnSide = React.useMemo(() => added.rows.filter(row => row.side === side), [added.rows, side]);
  const publishedTargets = React.useMemo<ClaimVoteTarget[]>(
    () =>
      addedOnSide.flatMap(row => (row.spaceId ? [{ claimId: row.id, spaceId: row.spaceId, title: row.title }] : [])),
    [addedOnSide]
  );
  const pinnedIds = React.useMemo(() => new Set(publishedTargets.map(t => normId(t.claimId))), [publishedTargets]);
  // A pinned row is drawn once, on top: dropped from whichever page later brings it.
  const groups = React.useMemo(
    () => list.groups.map(group => group.filter(row => !pinnedIds.has(normId(row.entityId)))),
    [list.groups, pinnedIds]
  );

  // Phones: the list is part of the page's scroll, not a box of its own (prototype parity). Read
  // from the list's own style, so it follows the container query that sets it.
  const [inFlow, setInFlow] = React.useState(false);
  React.useLayoutEffect(() => {
    const listEl = listRef.current;
    const panel = panelRef.current;
    if (!listEl || !panel) return;
    const read = () => setInFlow(window.getComputedStyle(listEl).overflowY === 'visible');
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  // Back to the list's top: its own scroll on desktop; on phones, the page, when the panel's top has
  // gone under the sticky back row.
  const revealListTop = () => {
    const panel = panelRef.current;
    if (!inFlow) {
      listRef.current?.scrollTo({ top: 0 });
      return;
    }
    if (!panel) return;
    const header = panel.closest('[data-claim-page]')?.querySelector('[data-claim-back-header]');
    const headerBottom = header?.getBoundingClientRect().bottom ?? 0;
    const top = panel.getBoundingClientRect().top;
    if (top < headerBottom) pageScroller(panel).scrollBy({ top: top - headerBottom, behavior: 'instant' });
  };

  const sentinelRef = React.useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError } = list;
  React.useEffect(() => {
    const sentinel = sentinelRef.current;
    // In the page's scroll, more claims come from "Show more claims": paging on scroll would keep
    // what is under the panel (Related debates, the sections) out of reach on a claim with hundreds.
    if (!sentinel || !hasNextPage || isFetchNextPageError || inFlow) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) fetchNextPage();
      },
      // Rooted on the list, which scrolls inside the panel at every width: rooted on the viewport, the
      // sentinel would show only at the list's very end and the look-ahead margin would never apply.
      { root: listRef.current, rootMargin: '0px 0px 400px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, inFlow, isFetchNextPageError, isFetchingNextPage]);

  // Bring the panel into view when the composer opens ("+", or a draft restored after sign-in), so
  // the form shows. Runs before the composer's own effect focuses the claim field.
  React.useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!composer.open || !panel) return;
    const header = panel.closest('[data-claim-page]')?.querySelector('[data-claim-back-header]');
    const headerBottom = header?.getBoundingClientRect().bottom ?? 0;
    const dialog = panel.querySelector('[role="dialog"]');
    // On phones the composer is fixed over the screen, already in view.
    if (dialog && window.getComputedStyle(dialog).position === 'fixed') return;
    // The form and its close button: the composer dialog's children.
    const parts = [...(dialog?.children ?? [])].map(el => el.getBoundingClientRect());
    const form =
      parts.length > 0
        ? { top: Math.min(...parts.map(r => r.top)), bottom: Math.max(...parts.map(r => r.bottom)) }
        : undefined;
    const offset = composerRevealOffset(panel.getBoundingClientRect(), headerBottom, window.innerHeight, form);
    if (offset !== null) pageScroller(panel).scrollBy({ top: offset, behavior: 'instant' });
  }, [composer.open]);

  const closeComposer = () => {
    composer.setOpen(false);
    composer.reset();
  };

  // Closing the composer (Cancel, Esc, ×, or a submit) unmounts the focused control: hand focus
  // back to "+", which mounts again in its place, so a keyboard reader is not sent to the page top.
  const plusRef = React.useRef<HTMLButtonElement>(null);
  const wasOpenRef = React.useRef(composer.open);
  React.useEffect(() => {
    if (wasOpenRef.current && !composer.open) plusRef.current?.focus({ preventScroll: true });
    wasOpenRef.current = composer.open;
  }, [composer.open]);

  // Each group's first row position (1-based) after the pinned adds, for the analytics list context.
  const groupStarts = React.useMemo(() => {
    const starts: number[] = [];
    let next = publishedTargets.length + 1;
    for (const group of groups) {
      starts.push(next);
      next += group.length;
    }
    return starts;
  }, [groups, publishedTargets.length]);

  const selectSide = (next: ClaimStanceSide) => {
    setSide(next);
    revealListTop();
  };

  const isEmpty = list.status === 'success' && list.rows.length === 0 && addedOnSide.length === 0;

  return (
    <section
      ref={panelRef}
      aria-label="Claims about this debate"
      className={cx(
        // Desktop: the card's height, and never shorter than the composer needs.
        'relative min-h-[445px] min-w-0 rounded-[24px] shadow-[0_2px_7px_rgb(0_0_0/2%)]',
        // Phones: the list grows with the page, as in the prototype, the tabs sticking under the back
        // row. More claims come from a button, so what is under the panel stays reachable.
        '@max-[840px]/claimpage:min-h-0',
        "after:pointer-events-none after:absolute after:inset-0 after:z-[4] after:rounded-[inherit] after:border after:border-[#ececec] after:content-['']"
      )}
    >
      <div
        data-claim-panel=""
        className={cx(
          'absolute inset-0 flex flex-col overflow-clip rounded-[inherit] border border-transparent bg-white',
          '@max-[840px]/claimpage:relative @max-[840px]/claimpage:inset-auto'
        )}
      >
        <div
          // The composer covers the tabs and the list: nothing under its backdrop takes focus.
          inert={composer.open}
          className={cx(
            'relative z-[2] shrink-0 border-b border-[#ececec] bg-white/80 pt-[clamp(12px,calc(5cqw-32px),20px)] pb-2.5 backdrop-blur-[10px]',
            // Phones: stuck under the back row while the list scrolls with the page.
            '@max-[840px]/claimpage:sticky @max-[840px]/claimpage:top-[calc(var(--app-head-height,44px)+var(--claim-frame-top,0px)+var(--claim-back-height,46px))]',
            PANEL_INSET_CLASS
          )}
        >
          <StanceTabs side={side} onSide={selectSide} countFor={countFor} />
        </div>

        <div inert={composer.open} className="flex min-h-0 flex-1 flex-col">
          <div
            ref={listRef}
            id="claim-argument-list"
            role="tabpanel"
            tabIndex={0}
            aria-labelledby={`claim-tab-${side}`}
            className={cx(
              'min-h-0 flex-1 [scrollbar-width:thin] [scrollbar-color:transparent_transparent] overflow-y-auto overscroll-contain pb-[63px] hover:[scrollbar-color:#d6d6d6_transparent]',
              // Phones: no scroll of its own; the page scrolls it.
              '@max-[840px]/claimpage:flex-none @max-[840px]/claimpage:overflow-visible',
              '[&_[data-claim-argument]+[data-claim-argument]]:border-t [&_[data-claim-argument]+[data-claim-argument]]:border-[#ececec]'
            )}
          >
            {list.status === 'pending' && addedOnSide.length === 0 ? <RowsSkeleton /> : null}
            {list.status === 'error' ? (
              <InlineRetry onRetry={() => void list.refetch()} label="Couldn't load these claims." />
            ) : null}
            {isEmpty ? (
              <p className={cx('m-0 py-6 text-[16px] leading-[1.33] text-[#606060]', PANEL_INSET_CLASS)}>
                {side === 'supporting' ? 'No supporting claims yet.' : 'No opposing claims yet.'}
              </p>
            ) : null}

            {addedOnSide.map(row =>
              row.spaceId ? null : (
                <PendingArgumentRow
                  key={row.id}
                  title={row.title}
                  kindLabel={formatClaimKindLabel(row.kind)}
                  note={row.note}
                  status={PUBLISHING_LABEL}
                />
              )
            )}
            <TemplateVoteRows targets={publishedTargets}>
              {addedOnSide
                .filter(row => row.spaceId)
                .map((row, index) => (
                  <ClaimArgumentRow
                    key={row.id}
                    target={{ claimId: row.id, spaceId: row.spaceId as string, title: row.title }}
                    side={side}
                    position={index + 1}
                    kindLabel={formatClaimKindLabel(row.kind)}
                    note={row.note}
                  />
                ))}
            </TemplateVoteRows>

            {groups.map((group, index) => (
              <StanceGroup key={`${side}-${index}`} rows={group} side={side} firstPosition={groupStarts[index]} />
            ))}

            {isFetchingNextPage ? <RowsSkeleton rows={1} /> : null}
            {isFetchNextPageError ? <InlineRetry onRetry={fetchNextPage} label="Couldn't load more claims." /> : null}
            {inFlow && hasNextPage && !isFetchingNextPage && !isFetchNextPageError ? (
              <div className={cx('py-4', PANEL_INSET_CLASS)}>
                <button
                  type="button"
                  onClick={() => fetchNextPage()}
                  data-geo-analytics-label="Show more claims"
                  data-geo-analytics-intent="show_more_claims"
                  className="h-11 rounded-full border border-[#dedede] bg-white px-5 text-[15px] font-medium text-[#151515] hover:bg-[#f5f5f5]"
                >
                  Show more claims
                </button>
              </div>
            ) : null}
            <div ref={sentinelRef} aria-hidden="true" className="h-px" />
          </div>

          {composer.open ? null : (
            <button
              ref={plusRef}
              type="button"
              onClick={() => composer.setOpen(true)}
              aria-label="Add a claim"
              aria-haspopup="dialog"
              title="Add a claim"
              data-geo-analytics-label="Add a claim"
              data-geo-analytics-intent="open_add"
              className={cx(
                ROUND_BUTTON_CLASS,
                'sticky bottom-[19px] z-[1] -mt-[63px] mr-[19px] mb-[19px] self-end',
                // On phones the panel's corner can reach the screen's bottom-right, where the
                // assistant's launcher floats (`AssistantFab`: 40px, 16px up, plus the bottom bars):
                // "+" stops 12px above it instead of sitting on it.
                PLUS_CLEARS_LAUNCHER_CLASS
              )}
            >
              <PlusMark />
            </button>
          )}
        </div>

        {composer.open ? (
          <>
            <div
              aria-hidden="true"
              className={cx(
                'absolute inset-0 z-[3] rounded-[inherit] bg-black/[.27] backdrop-blur-[14px]',
                // Phones: over the screen, as the list may run far past it.
                '@max-[840px]/claimpage:fixed @max-[840px]/claimpage:z-[40] @max-[840px]/claimpage:rounded-none'
              )}
            />
            <ClaimComposer composer={composer} onClose={closeComposer} />
          </>
        ) : null}
      </div>
    </section>
  );
}

function StanceGroup({
  rows,
  side,
  firstPosition,
}: {
  rows: readonly ClaimStanceRow[];
  side: ClaimStanceSide;
  firstPosition: number;
}) {
  const targets = React.useMemo<ClaimVoteTarget[]>(
    () => rows.map(row => ({ claimId: row.entityId, spaceId: row.spaceId, title: row.name })),
    [rows]
  );
  if (rows.length === 0) return null;
  return (
    <TemplateVoteRows targets={targets}>
      {targets.map((target, index) => (
        <ClaimArgumentRow key={target.claimId} target={target} side={side} position={firstPosition + index} />
      ))}
    </TemplateVoteRows>
  );
}

/**
 * The two stance tabs with the prototype's sliding pill: the selected tab's offset and width are
 * measured and the pill moves to them.
 */
function StanceTabs({
  side,
  onSide,
  countFor,
}: {
  side: ClaimStanceSide;
  onSide: (side: ClaimStanceSide) => void;
  countFor: (side: ClaimStanceSide) => number | null;
}) {
  const tabRefs = React.useRef<Record<ClaimStanceSide, HTMLButtonElement | null>>({ supporting: null, opposing: null });
  const listRef = React.useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = React.useState<{ left: number; width: number } | null>(null);

  React.useLayoutEffect(() => {
    const measure = () => {
      const tab = tabRefs.current[side];
      if (tab) setIndicator({ left: tab.offsetLeft, width: tab.getBoundingClientRect().width });
    };
    measure();
    const list = listRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [side]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = side === 'supporting' ? 'opposing' : 'supporting';
    onSide(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label="Claim position"
      onKeyDown={onKeyDown}
      className="relative isolate flex rounded-[40px] border border-[#ececec] bg-white/80 p-[5px] text-[15px] font-[450] @max-[384px]/claimpage:text-[14px] @max-[350px]/claimpage:p-1"
    >
      <span
        aria-hidden="true"
        className="absolute top-[5px] bottom-[5px] left-0 -z-10 rounded-[32px] bg-[#151515] transition-[transform,width] duration-[270ms] ease-[cubic-bezier(.2,.86,.22,1)] motion-reduce:transition-none @max-[350px]/claimpage:top-1 @max-[350px]/claimpage:bottom-1"
        style={
          indicator
            ? { width: indicator.width, transform: `translateX(${indicator.left}px)` }
            : { width: 'calc((100% - 10px) / 2)', transform: 'translateX(5px)' }
        }
      />
      {SIDES.map(tab => {
        const selected = tab === side;
        const count = countFor(tab);
        return (
          <button
            key={tab}
            ref={node => {
              tabRefs.current[tab] = node;
            }}
            type="button"
            role="tab"
            id={`claim-tab-${tab}`}
            aria-selected={selected}
            aria-controls="claim-argument-list"
            tabIndex={selected ? 0 : -1}
            onClick={() => onSide(tab)}
            data-geo-analytics-label={TAB_LABEL[tab]}
            data-geo-analytics-intent="claim_page_tab"
            className={cx(
              'flex min-h-[max(38px,1.5rem)] min-w-0 flex-auto items-center justify-center gap-1.5 rounded-[30px] px-3 tracking-[-0.4px] whitespace-nowrap transition-colors duration-[160ms] motion-reduce:transition-none',
              '@max-[380px]/claimpage:gap-1 @max-[380px]/claimpage:px-1.5 @max-[350px]/claimpage:text-[12.5px]',
              selected ? 'text-white' : 'text-[#565656]'
            )}
          >
            {TAB_LABEL[tab]}
            {count !== null ? <span className="tabular-nums opacity-[.64]">{count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

function RowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={cx('flex flex-col gap-3 py-6', PANEL_INSET_CLASS)}>
          <Skeleton className="h-4 w-4/5 rounded" />
          <Skeleton className="h-[50px] w-[260px] max-w-full rounded-[30px]" />
        </div>
      ))}
    </div>
  );
}

function InlineRetry({ label, onRetry }: { label: string; onRetry: () => void }) {
  return (
    <p className={cx('m-0 flex items-center gap-2 py-4 text-[14px] text-[#606060]', PANEL_INSET_CLASS)}>
      {label}
      <button type="button" onClick={onRetry} className="font-medium text-[#151515] underline underline-offset-2">
        Retry
      </button>
    </p>
  );
}
