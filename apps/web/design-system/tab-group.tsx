'use client';

import React, { useEffect, useRef, useState } from 'react';

import { cva } from 'class-variance-authority';
import cx from 'classnames';
import { motion } from 'framer-motion';
import { useLinkStatus } from 'next/link';
import { usePathname } from 'next/navigation';

import { useEditable } from '~/core/state/editable-store';
import { useActiveTabIdForEditor } from '~/core/state/editor/editor-provider';
import { useEntitySidePanelActiveTab } from '~/core/state/entity-side-panel-active-tab';
import { useInPageTabSwitch, useSwitchesInPage } from '~/core/state/in-page-tab-switch';
import { usePendingTab, useTabContentSkeleton } from '~/core/state/pending-tab';
import {
  entityTabIdFromHref,
  isEntityTabActive,
  isSelectedThroughRecordRoute,
} from '~/core/utils/entity-tab-navigation';

import { Dots } from '~/design-system/dots';
import { LiveIndicatorDot } from '~/design-system/live-indicator';
import { PrefetchLink as Link } from '~/design-system/prefetch-link';
import { useHorizontalOverflow } from '~/design-system/use-horizontal-overflow';

export type TabGroupTab = {
  href: string;
  label: string;
  badge?: string;
  /** A green dot after the label, while something on the tab is live. */
  live?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  /** In-place product tab key used when this tab group renders in an entity side panel. */
  sidePanelKey?: string;
  /** Draws a rule before this tab, marking where one group of tabs ends and another begins. */
  dividerBefore?: boolean;
  /**
   * Only shown where the side rail is not.
   *
   * Breakpoints here are desktop-first (`lg` is max-width 1023px), and
   * `StickySideRail` drops itself at exactly that width — so a tab reaching
   * the rail's content appears precisely when the rail stops being there.
   */
  onlyWhenNarrow?: boolean;
  /** Also active on the entity's record routes below `href`; see `isSelectedThroughRecordRoute`. */
  activeOnRecordRoutes?: boolean;
};

interface TabGroupProps {
  tabs: TabGroupTab[];
  className?: string;
}

export type ActiveTabIndicatorPosition = { left: number; width: number };

/**
 * Measures one active tab for a row-owned indicator.
 *
 * Keeping the marker outside the tab links means route changes only animate its horizontal
 * position and width. A layout marker inside each link can also interpolate the page's vertical
 * scroll offset and travel through the labels when Next mounts the destination route.
 */
export function useActiveTabIndicator(layoutKey: unknown) {
  const activeTabElement = useRef<HTMLElement | null>(null);
  const activeTabObserver = useRef<ResizeObserver | null>(null);
  const [indicator, setIndicator] = useState<ActiveTabIndicatorPosition | null>(null);

  const measureActiveTab = React.useCallback(() => {
    const element = activeTabElement.current;
    if (!element) {
      setIndicator(null);
      return;
    }

    setIndicator(previous => {
      const next = { left: element.offsetLeft, width: element.offsetWidth };
      return previous?.left === next.left && previous.width === next.width ? previous : next;
    });
  }, []);

  const registerActiveTab = React.useCallback(
    (element: HTMLElement | null) => {
      activeTabObserver.current?.disconnect();
      activeTabObserver.current = null;
      activeTabElement.current = element;
      measureActiveTab();

      if (element && typeof ResizeObserver !== 'undefined') {
        activeTabObserver.current = new ResizeObserver(measureActiveTab);
        activeTabObserver.current.observe(element);
      }
    },
    [measureActiveTab]
  );

  // Re-measure when the row's tabs settle or responsive tabs appear. The active element itself is
  // observed from its ref callback, so switching active tabs also moves the observer immediately.
  React.useLayoutEffect(() => measureActiveTab(), [layoutKey, measureActiveTab]);

  useEffect(() => {
    window.addEventListener('resize', measureActiveTab);
    return () => {
      window.removeEventListener('resize', measureActiveTab);
      activeTabObserver.current?.disconnect();
    };
  }, [measureActiveTab]);

  return { indicator, registerActiveTab };
}

const FOCUS_RING_ROOM_PX = 4;

export function revealFocusedTab(event: React.FocusEvent<HTMLElement>, room = FOCUS_RING_ROOM_PX) {
  const row = event.currentTarget;
  const tab = event.target;
  if (!(tab instanceof HTMLElement) || !tab.matches(':focus-visible')) return;

  const rowRect = row.getBoundingClientRect();
  const tabRect = tab.getBoundingClientRect();
  const overflowStart = rowRect.left - (tabRect.left - room);
  const overflowEnd = tabRect.right + room - rowRect.right;

  if (overflowStart > 0) row.scrollLeft -= overflowStart;
  else if (overflowEnd > 0) row.scrollLeft += overflowEnd;
}

/**
 * The rule that separates one group of tabs from another.
 *
 * Shared with `EditableTabGroup` — the browse and edit bars draw the same row, and two copies of
 * this span drifted apart the moment either was touched.
 */
export function TabGroupDivider() {
  return <span aria-hidden className="h-4 w-px shrink-0 bg-grey-02" />;
}

export function ActiveTabIndicator({ indicator }: { indicator: ActiveTabIndicatorPosition | null }) {
  if (!indicator) return null;

  return (
    <motion.div
      aria-hidden
      data-active-tab-indicator
      initial={false}
      animate={{ x: indicator.left, width: indicator.width }}
      transition={{ duration: 0.2 }}
      className="absolute bottom-0 left-0 z-100 h-px bg-text"
    />
  );
}

export function TabUnderlineCover({ side }: { side: 'start' | 'end' }) {
  return (
    <div
      aria-hidden
      className={cx('absolute bottom-0 z-50 h-0.5 w-1 bg-white', side === 'start' ? '-left-1' : '-right-1')}
    />
  );
}

export function TabGroup({ tabs, className = '' }: TabGroupProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const {
    scrollable: isScrollable,
    start: hasOverflowStart,
    end: hasOverflowEnd,
  } = useHorizontalOverflow(scrollRef, 2);
  const isDragging = useRef(false);
  const dragStartX = useRef<number>(0);
  const scrollStartLeft = useRef<number>(0);
  const pointerUpHandler = useRef<((e: PointerEvent) => void) | null>(null);
  const { indicator, registerActiveTab } = useActiveTabIndicator(tabs);
  const path = usePathname();
  const activeTabId = useActiveTabIdForEditor();
  const fullPath = activeTabId ? `${path}?tabId=${activeTabId}` : `${path}`;

  const { pendingHref, handlePendingChange } = usePendingTab(fullPath);

  const handlePointerDown = (e: React.PointerEvent) => {
    // Only allow dragging if content is scrollable
    if (!isScrollable) return;

    isDragging.current = true;
    dragStartX.current = e.clientX;
    scrollStartLeft.current = scrollRef.current?.scrollLeft || 0;

    // Add document-level listeners to handle pointer release outside element
    const handlePointerUp = () => {
      isDragging.current = false;
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', handlePointerUp);
    };

    pointerUpHandler.current = handlePointerUp;
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('pointercancel', handlePointerUp);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    // Only allow dragging if content is scrollable
    if (!isScrollable) return;

    if (!isDragging.current || !scrollRef.current) return;
    e.preventDefault();

    const deltaX = dragStartX.current - e.clientX;
    scrollRef.current.scrollLeft = scrollStartLeft.current + deltaX;
  };

  // Cleanup drag state and listeners on unmount
  useEffect(() => {
    return () => {
      isDragging.current = false;
      if (pointerUpHandler.current) {
        document.removeEventListener('pointerup', pointerUpHandler.current);
        document.removeEventListener('pointercancel', pointerUpHandler.current);
      }
    };
  }, []);

  return (
    <div className="relative">
      <div
        ref={scrollRef}
        className={cx(
          'relative z-0 -mx-1 -mt-1 overflow-x-auto overflow-y-clip px-1 pt-1 select-none',
          isScrollable && 'cursor-grab active:cursor-grabbing',
          '[scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden',
          className
        )}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onFocus={revealFocusedTab}
      >
        <div className="relative flex w-max items-center gap-6 pb-2">
          {tabs.map(t => (
            <React.Fragment key={t.href}>
              {t.dividerBefore && <TabGroupDivider />}
              {t.onlyWhenNarrow ? (
                <span className="hidden lg:contents">
                  <Tab
                    href={t.href}
                    label={t.label}
                    badge={t.badge}
                    live={t.live}
                    disabled={t.disabled}
                    hidden={t.hidden}
                    sidePanelKey={t.sidePanelKey}
                    activeOnRecordRoutes={t.activeOnRecordRoutes}
                    activeRef={registerActiveTab}
                    activeTabId={activeTabId}
                    fullPath={fullPath}
                    pendingHref={pendingHref}
                    onPendingChange={handlePendingChange}
                  />
                </span>
              ) : (
                <Tab
                  href={t.href}
                  label={t.label}
                  badge={t.badge}
                  live={t.live}
                  disabled={t.disabled}
                  hidden={t.hidden}
                  sidePanelKey={t.sidePanelKey}
                  activeOnRecordRoutes={t.activeOnRecordRoutes}
                  activeRef={registerActiveTab}
                  activeTabId={activeTabId}
                  fullPath={fullPath}
                  pendingHref={pendingHref}
                  onPendingChange={handlePendingChange}
                />
              )}
            </React.Fragment>
          ))}
          <ActiveTabIndicator indicator={indicator} />
        </div>
        <div className="sticky right-0 bottom-0 left-0 z-0 h-px bg-grey-02" />
      </div>
      {hasOverflowEnd && (
        <div className="pointer-events-none absolute top-0 -right-1 bottom-0 z-50 h-6 w-[54px] bg-linear-to-l from-white" />
      )}
      {hasOverflowStart && (
        <div className="pointer-events-none absolute top-0 bottom-0 -left-1 z-50 h-6 w-[54px] bg-linear-to-r from-white" />
      )}
      {hasOverflowStart && <TabUnderlineCover side="start" />}
      {hasOverflowEnd && <TabUnderlineCover side="end" />}
    </div>
  );
}

interface TabProps {
  href: string;
  label: string;
  badge?: React.ReactNode;
  live?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  sidePanelKey?: string;
  activeOnRecordRoutes?: boolean;
  activeRef: (element: HTMLElement | null) => void;
  activeTabId: string | null;
  fullPath: string;
  pendingHref: string | null;
  onPendingChange: (href: string, pending: boolean) => void;
}

/**
 * Whether a click on an already-selected tab should be swallowed. Shared by both tab rows.
 *
 * Keyed on *selected* rather than on `useLinkStatus`'s pending, which is the whole trick. Pending
 * stops at the commit, and committing now means the loading boundary is up rather than the content
 * being there — measured at 63ms against content at 2665ms, so a guard on pending covered 2% of the
 * window somebody would actually re-click in. `selected` covers the committed tab too, so it holds
 * for the whole stream, and clicking the current tab becomes the no-op a tab row should give rather
 * than a full round trip for the page already on screen.
 *
 * A different tab is never a repeat — that is somebody changing their mind mid-navigation — and nor
 * is a modified or non-primary click, which opens a new tab or window.
 */
export function isRepeatTabClick(event: React.MouseEvent, selected: boolean): boolean {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return false;
  return selected;
}

export function TabPendingMarker({
  href,
  onPendingChange,
}: {
  href: string;
  onPendingChange: (href: string, pending: boolean) => void;
}) {
  const { pending } = useLinkStatus();
  const hasSkeleton = useTabContentSkeleton();

  useEffect(() => {
    onPendingChange(href, pending);
  }, [href, onPendingChange, pending]);

  if (!pending || hasSkeleton) return null;

  return (
    <span data-tab-pending aria-hidden className="flex items-center">
      <Dots />
    </span>
  );
}

/** Shared with entity/space `TabGroup` and governance home tab rows (same underline behavior). */
export const tabGroupTabLinkStyles = cva(
  'relative z-10 flex items-center gap-1.5 text-quoteMedium whitespace-nowrap transition-colors duration-100',
  {
    variants: {
      active: {
        true: 'text-text',
        false: 'text-grey-04 hover:text-text',
      },
      disabled: {
        true: 'cursor-not-allowed opacity-25 hover:text-grey-04!',
        false: '',
      },
    },
    defaultVariants: {
      active: false,
    },
  }
);

function Tab({
  href,
  label,
  badge,
  live,
  disabled,
  hidden,
  sidePanelKey,
  activeOnRecordRoutes,
  activeRef,
  activeTabId,
  fullPath,
  pendingHref,
  onPendingChange,
}: TabProps) {
  const { editable } = useEditable();
  const sidePanelTab = useEntitySidePanelActiveTab();

  const active = isEntityTabActive({
    href,
    activeTabId,
    fullPath,
    sidePanel: Boolean(sidePanelTab),
    sidePanelKey,
    activeSystemTab: sidePanelTab?.activeSystemTab,
    activeOnRecordRoutes,
  });

  const selected = pendingHref ? pendingHref === href : active;
  const switchTabInPage = useInPageTabSwitch();
  const switchesInPage = useSwitchesInPage(href);

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    const repeat = selected && !isSelectedThroughRecordRoute({ href, fullPath, activeOnRecordRoutes });
    if (isRepeatTabClick(event, repeat)) event.preventDefault();
    switchTabInPage(event, href, () => onPendingChange(href, true));
  };

  if (!editable && hidden) {
    return null;
  }

  if (disabled) {
    return (
      <div ref={selected ? activeRef : undefined} className={tabGroupTabLinkStyles({ active: selected, disabled })}>
        {label}
        {badge && <Badge>{badge}</Badge>}
      </div>
    );
  }

  const hrefTabId = entityTabIdFromHref(href);

  if (sidePanelTab) {
    return (
      <button
        ref={selected ? activeRef : undefined}
        type="button"
        className={tabGroupTabLinkStyles({ active: selected, disabled })}
        onClick={() =>
          sidePanelKey ? sidePanelTab.setActiveSystemTab(sidePanelKey) : sidePanelTab.setActiveTabId(hrefTabId)
        }
      >
        {label}
        {badge && <Badge>{badge}</Badge>}
      </button>
    );
  }

  return (
    // No `scroll={false}` here, though it is tempting. This component draws the
    // tab bar on profiles, ordinary spaces, entities and governance alike, and
    // preserving the offset for all of them lands a reader who switched tabs
    // near the bottom of a long list somewhere past the end of a shorter one.
    //
    // The underline is one sibling owned by `TabGroup`, animated with x + width only. A shared
    // layout marker measured the page's vertical scroll between routes and flew through the label.
    <Link
      ref={selected ? activeRef : undefined}
      className={tabGroupTabLinkStyles({ active: selected, disabled })}
      href={href}
      prefetch={!switchesInPage}
      hoverPrefetch={!switchesInPage}
      onClick={handleClick}
    >
      {label}
      {live && <LiveDot />}
      {badge && <Badge>{badge}</Badge>}
      <TabPendingMarker href={href} onPendingChange={onPendingChange} />
    </Link>
  );
}

/** The green dot a tab shows while something on it is live. */
export function LiveDot() {
  return (
    <span className="flex shrink-0 items-center" data-testid="tab-live-dot">
      <LiveIndicatorDot />
      <span className="sr-only">live</span>
    </span>
  );
}

type BadgeProps = {
  children: React.ReactNode;
};

export const Badge = ({ children }: BadgeProps) => {
  return (
    <div className="shrink-0">
      <div className="rounded bg-black px-1.25 py-0.5 text-xs leading-none text-white">{children}</div>
    </div>
  );
};
