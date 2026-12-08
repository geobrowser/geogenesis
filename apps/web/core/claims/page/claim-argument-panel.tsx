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

/**
 * The element the list scrolls in: the list itself on desktop, where it scrolls inside the panel,
 * else the viewport (null), as on phones where the list grows with the page. An observer rooted on
 * the viewport while the list scrolls inside the panel would see the sentinel only at the very end,
 * so its look-ahead margin would never apply.
 */
export function listScrollRoot(list: HTMLElement | null): HTMLElement | null {
  if (!list || typeof window === 'undefined') return null;
  const overflowY = window.getComputedStyle(list).overflowY;
  return overflowY === 'auto' || overflowY === 'scroll' ? list : null;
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
  /** The count this add should raise (null: unknown): once the fetched count grows past it, it holds the add. */
  countAtAdd: number | null;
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
  const list = useClaimStanceClaims({ claimId, spaceId, side });
  const counts = useClaimStanceCounts({ claimId, spaceId });

  const owner = React.useMemo(
    () => ({ entityId: claimId, entityName: claimName, ownerKind: 'claim' as const, spaceId }),
    [claimId, claimName, spaceId]
  );
  const { add, holdAddDraft } = useTemplateAddPublish({ owner, pageSpaceId: spaceId });
  // Added rows stay pinned for the session, so they are never handed back to the list (see below).
  const added = usePendingAdds<AddedRow>(NOTHING_LISTED);

  // A count, plus this session's published adds it does not hold yet (C9: only what the list shows).
  // An add is in the count once the list's pages carry it, or once the count has grown past the one
  // it was expected to raise (the page re-reads it as the indexer catches up; the other tab's list
  // is not loaded to check against). An add made while the count was unknown is never put on top:
  // it shows once the count holds it. Null draws no number.
  const listedIds = React.useMemo(() => new Set(list.rows.map(row => normId(row.entityId))), [list.rows]);
  const countFor = (tab: ClaimStanceSide) => {
    const base = tab === 'supporting' ? counts.supporting : counts.opposing;
    if (base === null) return null;
    const extra = added.rows.filter(
      row =>
        row.side === tab &&
        row.spaceId &&
        !(tab === side && listedIds.has(normId(row.id))) &&
        row.countAtAdd !== null &&
        base <= row.countAtAdd
    ).length;
    return base + extra;
  };

  const composer = useClaimComposer({
    side,
    holdDraft: holdAddDraft,
    onSubmit: draft => {
      const stance = side === 'supporting' ? 'supports' : 'opposes';
      // The count this add should raise: what the tab shows plus this side's adds still publishing
      // (each will raise it first), so a second add isn't dropped once the first one is counted.
      const shown = countFor(side);
      const publishing = added.rows.filter(row => row.side === side && !row.spaceId).length;
      const countAtAdd = shown === null ? null : shown + publishing;
      added.add(
        state => ({
          side,
          title: draft.title,
          kind: draft.kind,
          note: draft.note,
          spaceId: state.status === 'published' ? state.spaceId : undefined,
          countAtAdd,
        }),
        add({ kind: 'claim', draft: { ...draft, stance } })
      );
      listRef.current?.scrollTo({ top: 0 });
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

  // Whether the list scrolls inside the panel, kept current across the 840px container breakpoint
  // (a rotated tablet, a resized window) so the observer below is rooted where the list scrolls.
  const [listScrolls, setListScrolls] = React.useState(false);
  React.useLayoutEffect(() => {
    const element = listRef.current;
    if (!element) return;
    const measure = () => setListScrolls(listScrollRoot(element) !== null);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const sentinelRef = React.useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError } = list;
  React.useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasNextPage || isFetchNextPageError) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) fetchNextPage();
      },
      { root: listScrolls ? listRef.current : null, rootMargin: '0px 0px 400px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchNextPageError, isFetchingNextPage, listScrolls]);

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
    listRef.current?.scrollTo({ top: 0 });
  };

  const isEmpty = list.status === 'success' && list.rows.length === 0 && addedOnSide.length === 0;

  return (
    <section
      aria-label="Claims about this debate"
      className={cx(
        // Desktop: the card's height, and never shorter than the composer needs.
        'relative min-h-[445px] min-w-0 rounded-[24px] shadow-[0_2px_7px_rgb(0_0_0/2%)] @max-[840px]/claimpage:min-h-0',
        "after:pointer-events-none after:absolute after:inset-0 after:z-[4] after:rounded-[inherit] after:border after:border-[#ececec] after:content-['']"
      )}
    >
      <div
        data-claim-panel=""
        className={cx(
          'absolute inset-0 flex flex-col overflow-clip rounded-[inherit] border border-transparent bg-white',
          '@max-[840px]/claimpage:relative',
          composer.open && '@max-[840px]/claimpage:min-h-[min(445px,calc(100dvh-62px))]'
        )}
      >
        <div
          // The composer covers the tabs and the list: nothing under its backdrop takes focus.
          inert={composer.open}
          className={cx(
            'relative z-[2] shrink-0 border-b border-[#ececec] bg-white/80 pt-[clamp(12px,calc(5cqw-32px),20px)] pb-2.5 backdrop-blur-[10px] @max-[840px]/claimpage:sticky @max-[840px]/claimpage:top-[46px]',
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
              '@max-[840px]/claimpage:overflow-visible',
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
              className={cx(ROUND_BUTTON_CLASS, 'sticky bottom-[19px] z-[1] -mt-[63px] mr-[19px] mb-[19px] self-end')}
            >
              <PlusMark />
            </button>
          )}
        </div>

        {composer.open ? (
          <>
            <div
              aria-hidden="true"
              className="absolute inset-0 z-[3] rounded-[inherit] bg-black/[.27] backdrop-blur-[14px]"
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
      className="relative isolate flex rounded-[40px] border border-[#ececec] bg-white/80 p-[5px] text-[15px] font-[450] @max-[380px]/claimpage:text-[14px] @max-[350px]/claimpage:p-1"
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
