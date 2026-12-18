'use client';

import cx from 'classnames';
import * as React from 'react';

import { ArrowLeftIcon, ArrowRightIcon } from '~/core/templates/primitives/icons';

import { TOUCH_HIT_AREA } from './touch-target';

export interface SpaceHorizontalGalleryProps {
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
  ariaLabel?: string;
  /** Number of rows inside the horizontal scroller (`1` = single strip, `2` = compact 2-row gallery). */
  rows?: 1 | 2;
  /** Column width class when `rows === 2` (default `auto-cols-[264px]`). */
  columnWidthClassName?: string;
  children: React.ReactNode;
}

/**
 * Reusable horizontally scrollable snap gallery for Space apps
 * (circular prev/next controls + optional "See all" pill + hidden scrollbar).
 * Supports both 1-row strips and 2-row multi-card galleries.
 */
export function SpaceHorizontalGallery({
  title,
  subtitle,
  actionLabel,
  onAction,
  ariaLabel,
  rows = 1,
  columnWidthClassName = 'auto-cols-[264px]',
  children,
}: SpaceHorizontalGalleryProps) {
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const [nav, setNav] = React.useState({ left: false, right: true });

  const updateNav = React.useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setNav(prev => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  React.useEffect(() => {
    updateNav();
    const el = scrollerRef.current;
    if (!el) return;
    el.addEventListener('scroll', updateNav, { passive: true });
    window.addEventListener('resize', updateNav);
    return () => {
      el.removeEventListener('scroll', updateNav);
      window.removeEventListener('resize', updateNav);
    };
  }, [updateNav, children]);

  const scrollByStep = React.useCallback((direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const distance = Math.max(280, Math.round(el.clientWidth * 0.78));
    el.scrollBy({ left: direction * distance, behavior: 'smooth' });
  }, []);

  return (
    <section aria-label={ariaLabel ?? title} className="space-y-3">
      <header className="flex items-end justify-between gap-4 mobile:flex-col mobile:items-start">
        <div className="min-w-0">
          <h2 className="m-0 text-[20px] leading-snug font-semibold tracking-[-0.015em] text-text">{title}</h2>
          {subtitle && <p className="m-0 mt-0.5 text-[13.5px] text-grey-04">{subtitle}</p>}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center gap-1.5 mobile:hidden">
            <button
              type="button"
              aria-label={`Scroll ${title} left`}
              disabled={!nav.left}
              onClick={() => scrollByStep(-1)}
              className={cx(
                'relative inline-grid size-8 cursor-pointer place-items-center rounded-full border border-grey-02 bg-white text-text transition-colors hover:border-text disabled:cursor-default disabled:border-divider disabled:text-grey-03',
                TOUCH_HIT_AREA
              )}
            >
              <ArrowLeftIcon className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label={`Scroll ${title} right`}
              disabled={!nav.right}
              onClick={() => scrollByStep(1)}
              className={cx(
                'relative inline-grid size-8 cursor-pointer place-items-center rounded-full border border-grey-02 bg-white text-text transition-colors hover:border-text disabled:cursor-default disabled:border-divider disabled:text-grey-03',
                TOUCH_HIT_AREA
              )}
            >
              <ArrowRightIcon className="size-3.5" />
            </button>
          </div>

          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className={cx(
                'relative inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-grey-02 bg-white px-3.5 text-[13px] font-medium text-text transition-colors hover:border-text',
                TOUCH_HIT_AREA
              )}
            >
              <span>{actionLabel}</span>
              <span aria-hidden>→</span>
            </button>
          )}
        </div>
      </header>

      <div className="relative">
        <div
          ref={scrollerRef}
          className={cx(
            '-mx-2 snap-x snap-mandatory scroll-px-2 [scrollbar-width:none] overflow-x-auto px-2 pt-1 pb-3 [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden',
            rows === 2
              ? cx('grid grid-flow-col grid-rows-2 gap-3.5', columnWidthClassName)
              : 'flex items-stretch gap-3.5'
          )}
        >
          {children}
        </div>
      </div>
    </section>
  );
}
