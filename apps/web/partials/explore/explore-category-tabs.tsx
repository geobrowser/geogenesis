'use client';

import * as React from 'react';

import cx from 'classnames';

/** One tab: Featured (`id` null) or a featured space by id (decision A5). */
export type ExploreCategoryTab = { id: string | null; label: string };

/** Prototype `--spring`: the ink overshoots a touch and settles. */
const SPRING_EASING =
  'linear(0,.033,.121,.238,.367,.494,.611,.713,.799,.868,.922,.962,.991,1.009,1.02,1.024,1.024,1.021,1.017,1.013,1.009,1.005,1.003,1.001,1)';

function prefersMotion(): boolean {
  return typeof window.matchMedia !== 'function' || !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

type Props = {
  tabs: readonly ExploreCategoryTab[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
};

/**
 * GEO-3966. Explore's category tabs (prototype `.filter-line`): a centered row with a grey ink that
 * slides to the selected tab, and the selected tab scrolled to the middle when the row overflows.
 * Arrows, Home and End move and select, as in the prototype.
 */
export function ExploreCategoryTabs({ tabs, selectedId, onSelect }: Props) {
  const railRef = React.useRef<HTMLDivElement>(null);
  const lineRef = React.useRef<HTMLDivElement>(null);
  const inkRef = React.useRef<HTMLDivElement>(null);
  // The first placement and any resize jump; only a change of tab glides.
  const drawnIdRef = React.useRef<string | null | undefined>(undefined);

  const draw = React.useCallback((animate: boolean) => {
    const line = lineRef.current;
    const ink = inkRef.current;
    const rail = railRef.current;
    const tab = line?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!line || !ink || !rail || !tab) return;
    const glide = animate && prefersMotion();
    ink.style.transition = glide ? `width 360ms ${SPRING_EASING}, transform 360ms ${SPRING_EASING}` : 'none';
    ink.style.width = `${tab.offsetWidth}px`;
    ink.style.transform = `translateX(${tab.offsetLeft}px)`;
    ink.style.opacity = '1';
    const left = Math.max(0, tab.offsetLeft - (rail.clientWidth - tab.offsetWidth) / 2);
    if (typeof rail.scrollTo === 'function') rail.scrollTo({ left, behavior: glide ? 'smooth' : 'instant' });
  }, []);

  const tabsKey = tabs.map(tab => `${tab.id}:${tab.label}`).join('|');
  // Roving tabindex: the selected tab, or the first while none is (a shared link's tab before the
  // featured spaces arrive, or for good when that lookup failed), so Tab always reaches the row.
  const selectedIndex = tabs.findIndex(tab => tab.id === selectedId);
  const tabStop = selectedIndex === -1 ? 0 : selectedIndex;
  React.useLayoutEffect(() => {
    const animate = drawnIdRef.current !== undefined && drawnIdRef.current !== selectedId;
    drawnIdRef.current = selectedId;
    draw(animate);
  }, [draw, selectedId, tabsKey]);

  // Labels change width when the web font lands, and the row when the window does.
  React.useEffect(() => {
    const line = lineRef.current;
    if (!line || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => draw(false));
    observer.observe(line);
    void document.fonts?.ready.then(() => draw(false));
    return () => observer.disconnect();
  }, [draw]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (index + last) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    onSelect(tabs[next]!.id);
    lineRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div
      ref={railRef}
      className="pointer-events-auto relative z-1 max-w-[calc(100%-224px)] [scrollbar-width:none] overflow-x-auto overscroll-x-contain md:max-w-full md:min-w-0 lg:min-[768px]:max-w-[calc(100%-188px)] [&::-webkit-scrollbar]:hidden"
    >
      <div ref={lineRef} role="tablist" aria-label="Debate categories" className="relative flex w-max items-center">
        <div
          ref={inkRef}
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 z-0 h-11 rounded-[30px] bg-[#efefef] opacity-0 will-change-[width,transform]"
        />
        {tabs.map((tab, index) => {
          const selected = tab.id === selectedId;
          return (
            <button
              key={tab.id ?? 'featured'}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={index === tabStop ? 0 : -1}
              onClick={() => onSelect(tab.id)}
              onKeyDown={event => onKeyDown(event, index)}
              data-geo-analytics-label={`Explore tab ${tab.label}`}
              data-geo-analytics-intent="switch_explore_tab"
              // Calibre 18px matches the prototype's Geist 15px, as the left nav does (left-nav.tsx).
              className={cx(
                'relative z-1 h-11 rounded-[30px] px-6 text-[18px] font-medium tracking-[-0.35px] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-text md:px-3.5 lg:min-[768px]:px-4',
                selected ? 'text-[#151515]' : 'text-[#555] hover:text-[#151515]'
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
