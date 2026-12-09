'use client';

import cx from 'classnames';
import * as React from 'react';

import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';

import { TOUCH_HIT_AREA, TOUCH_SCROLL_ROOM } from './touch-target';

export type SpaceViewLayout = 'gallery' | 'list';

export interface SpacePillOption<T extends string = string> {
  id: T;
  label: string;
  count?: number;
}

/**
 * Single-row horizontally scrollable filter pill bar with optional Sentence-case prefix label.
 */
export function SpacePillRow<T extends string>({
  options,
  value,
  onChange,
  label,
  ariaLabel,
  tone = 'solid',
  size = 'md',
  className,
}: {
  options: readonly SpacePillOption<T>[];
  value: T;
  onChange: (next: T) => void;
  label?: string;
  ariaLabel?: string;
  tone?: 'solid' | 'subtle';
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <div
      aria-label={ariaLabel ?? label}
      className={cx(
        'flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] pb-0.5 [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden',
        TOUCH_SCROLL_ROOM,
        className
      )}
    >
      {label && <span className="mr-1 shrink-0 text-[12px] font-medium text-grey-04">{label}</span>}
      {options.map(option => {
        const active = value === option.id;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.id)}
            className={cx(
              'relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full font-medium whitespace-nowrap transition-colors',
              TOUCH_HIT_AREA,
              size === 'sm' ? 'h-7 px-2.5 text-[12px]' : 'h-8 px-3.5 text-[13px]',
              tone === 'solid'
                ? active
                  ? 'border border-text bg-text text-white'
                  : 'border border-grey-02 bg-white text-text hover:border-text'
                : active
                  ? 'bg-ctaTertiary text-ctaPrimary'
                  : 'bg-grey-01 text-grey-04 hover:text-text'
            )}
          >
            <span>{option.label}</span>
            {option.count !== undefined && (
              <span className={cx('text-[11px]', active ? 'opacity-80' : 'text-grey-03')}>{option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Gallery / List segmented toggle used across Space app browse tabs. */
export function SpaceLayoutToggle({
  value,
  onChange,
}: {
  value: SpaceViewLayout;
  onChange: (next: SpaceViewLayout) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Layout mode"
      className="inline-flex items-center rounded-full border border-grey-02 bg-white p-0.5"
    >
      <button
        type="button"
        onClick={() => onChange('gallery')}
        aria-pressed={value === 'gallery'}
        className={cx(
          'relative h-7 cursor-pointer rounded-full px-3 text-[12px] font-medium transition-colors',
          TOUCH_HIT_AREA,
          value === 'gallery' ? 'bg-text text-white' : 'text-grey-04 hover:text-text'
        )}
      >
        Gallery
      </button>
      <button
        type="button"
        onClick={() => onChange('list')}
        aria-pressed={value === 'list'}
        className={cx(
          'relative h-7 cursor-pointer rounded-full px-3 text-[12px] font-medium transition-colors',
          TOUCH_HIT_AREA,
          value === 'list' ? 'bg-text text-white' : 'text-grey-04 hover:text-text'
        )}
      >
        List
      </button>
    </div>
  );
}

/**
 * Card grid that fits as many 220px columns as there's room for. Not stacked breakpoint variants:
 * they're max-width, and the wider one wins, so `xl:` overrides `mobile:` on a phone.
 */
export const SPACE_GALLERY_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] gap-4';

/** Skeleton shimmer grid for async Space tab fetches. */
export function SpaceGridSkeleton({ count = 8, heightClassName = 'h-[260px]' }: { count?: number; heightClassName?: string }) {
  return (
    <div className={SPACE_GALLERY_GRID}>
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className={cx(TEMPLATE_CARD_SURFACE, heightClassName, 'animate-pulse bg-grey-01/60')} />
      ))}
    </div>
  );
}

/** Grey stand-in for a `SpaceHorizontalGallery` while its shelf streams in. */
export function SpaceGallerySkeleton({ title, rows = 2, count = 8 }: { title?: string; rows?: 1 | 2; count?: number }) {
  return (
    <section aria-busy="true" aria-label={title ? `Loading ${title}` : 'Loading'} className="space-y-3">
      {title ? (
        <h2 className="m-0 text-[20px] leading-snug font-semibold tracking-[-0.015em] text-text">{title}</h2>
      ) : (
        <div className="h-6 w-48 animate-pulse rounded bg-grey-01" />
      )}
      <div
        className={cx(
          'grid auto-cols-[264px] grid-flow-col gap-4 overflow-hidden',
          rows === 2 ? 'grid-rows-2' : 'grid-rows-1'
        )}
      >
        {Array.from({ length: count }).map((_, idx) => (
          <div key={idx} className={cx(TEMPLATE_CARD_SURFACE, 'h-[120px] animate-pulse bg-grey-01/60')} />
        ))}
      </div>
    </section>
  );
}

/** Grey stand-in for a map while its pins stream in. */
export function SpaceMapSkeleton({ heightClassName = 'h-[420px]' }: { heightClassName?: string }) {
  return <div aria-busy="true" className={cx('w-full animate-pulse rounded-xl bg-grey-01/60', heightClassName)} />;
}

/** Centered bottom confirmation toast that stays clear of side widgets and modal overlays. */
export function SpaceToast({
  message,
  actionLabel,
  onAction,
  onDismiss,
}: {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-6 left-1/2 z-[10000] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-full border border-black/[0.08] bg-text px-4 py-2.5 text-[13px] font-medium text-white shadow-lg"
    >
      <span>{message}</span>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="cursor-pointer rounded-full bg-white/15 px-2.5 py-0.5 text-[12px] font-semibold text-white transition-colors hover:bg-white/25"
        >
          {actionLabel}
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="cursor-pointer text-white/70 hover:text-white"
      >
        ×
      </button>
    </div>
  );
}
