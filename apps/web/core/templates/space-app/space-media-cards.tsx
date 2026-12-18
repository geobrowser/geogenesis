'use client';

import cx from 'classnames';
import Link from 'next/link';
import * as React from 'react';

import {
  TEMPLATE_CARD_SURFACE,
  TEMPLATE_INTERACTIVE_CARD_SURFACE,
} from '~/core/templates/primitives/template-shell';

import { SpaceMediaPhoto } from './overlay-icon-button';

export interface SpaceMediaCardProps {
  href: string;
  title: string;
  /** Subtle metadata line above the title (e.g. "Ginza · Tokyo · Japan" or "2024 · Drama"). */
  eyebrow?: string | null;
  description?: string | null;
  imageUrl: string | null;
  fallbackLabel?: string;
  fallbackGradientClassName?: string;
  /** Top-left floating pills inside the photo frame (e.g. UNESCO, Michelin, Region, Award). */
  topLeftBadges?: React.ReactNode;
  /** Bottom-right floating callout inside the photo frame (e.g. $$$$, 4d, 98%). */
  bottomRightCallout?: React.ReactNode;
  /** Top-right floating overlay action buttons (rendered outside `overflow-hidden` so popovers never clip). */
  topRightActions?: React.ReactNode;
  /** Bottom footer tags/metadata row. */
  footer?: React.ReactNode;
  /** Compact proportions tuned for 2-row horizontal galleries. */
  compact?: boolean;
  className?: string;
}

/**
 * Reusable editorial photo card for any consumer Space app (places, films, albums, artworks, dishes, parks).
 */
export function SpaceMediaCard({
  href,
  title,
  eyebrow,
  description,
  imageUrl,
  fallbackLabel,
  fallbackGradientClassName,
  topLeftBadges,
  bottomRightCallout,
  topRightActions,
  footer,
  compact = false,
  className,
}: SpaceMediaCardProps) {
  return (
    <article className={cx(TEMPLATE_INTERACTIVE_CARD_SURFACE, 'group relative flex flex-col', className)}>
      <div className="relative">
        <div
          className={cx(
            'relative w-full overflow-hidden rounded-t-xl bg-grey-01',
            compact ? 'aspect-[16/9]' : 'aspect-[16/10]'
          )}
        >
          <Link href={href} className="block h-full w-full">
            <SpaceMediaPhoto
              src={imageUrl}
              alt={title}
              fallbackLabel={fallbackLabel}
              fallbackGradientClassName={fallbackGradientClassName}
            />
          </Link>

          {topLeftBadges && (
            <div className="pointer-events-none absolute top-2 left-2 flex flex-wrap gap-1">{topLeftBadges}</div>
          )}

          {bottomRightCallout && (
            <div className="pointer-events-none absolute right-2 bottom-2">{bottomRightCallout}</div>
          )}
        </div>

        {topRightActions && (
          // Touch hit areas reach 8px past each 24px button; the touch gap keeps neighbours from overlapping.
          <div className="absolute top-2 right-2 z-10 flex items-center gap-1 no-hover:gap-4">{topRightActions}</div>
        )}
      </div>

      <div className={cx('flex flex-1 flex-col', compact ? 'gap-1 p-3' : 'gap-1.5 p-3.5')}>
        <div className="min-w-0">
          {eyebrow && (
            <p className="m-0 truncate text-[11px] font-medium tracking-[0.01em] text-grey-04">{eyebrow}</p>
          )}
          <Link
            href={href}
            className={cx(
              'mt-0.5 block truncate leading-snug font-semibold text-text transition-colors group-hover:text-ctaPrimary',
              compact ? 'text-[14px]' : 'text-[15px]'
            )}
          >
            {title}
          </Link>
        </div>

        {description && (
          <p
            className={cx(
              'm-0 text-[12px] leading-snug text-grey-04',
              compact ? 'line-clamp-1' : 'line-clamp-2'
            )}
          >
            {description}
          </p>
        )}

        {footer && (
          <div className={cx('mt-auto flex flex-wrap items-center gap-1.5', compact ? 'pt-1' : 'pt-1.5')}>
            {footer}
          </div>
        )}
      </div>
    </article>
  );
}

export interface SpaceMediaListRowProps {
  href: string;
  title: string;
  subtitle?: string | null;
  description?: string | null;
  imageUrl: string | null;
  fallbackLabel?: string;
  fallbackGradientClassName?: string;
  inlineBadges?: React.ReactNode;
  actions?: React.ReactNode;
}

/**
 * Reusable compact horizontal list-view row with thumbnail, title, badges, metadata, and right-aligned actions.
 */
export function SpaceMediaListRow({
  href,
  title,
  subtitle,
  description,
  imageUrl,
  fallbackLabel,
  fallbackGradientClassName,
  inlineBadges,
  actions,
}: SpaceMediaListRowProps) {
  return (
    <article className={cx(TEMPLATE_INTERACTIVE_CARD_SURFACE, 'group flex items-center gap-3.5 p-3')}>
      <Link href={href} className="relative h-[64px] w-[88px] shrink-0 overflow-hidden rounded-lg bg-grey-01">
        <SpaceMediaPhoto
          src={imageUrl}
          alt={title}
          fallbackLabel={fallbackLabel}
          fallbackGradientClassName={fallbackGradientClassName}
        />
      </Link>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Link
            href={href}
            className="truncate text-[14.5px] font-semibold text-text transition-colors group-hover:text-ctaPrimary"
          >
            {title}
          </Link>
          {inlineBadges}
        </div>

        {subtitle && <p className="m-0 mt-0.5 truncate text-[12px] font-medium text-grey-04">{subtitle}</p>}
        {description && <p className="m-0 mt-0.5 line-clamp-1 text-[12.5px] text-grey-04">{description}</p>}
      </div>

      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </article>
  );
}

export interface SpaceCompactTileProps {
  title: string;
  subtitle?: string | null;
  imageUrl: string | null;
  onClick: () => void;
  eager?: boolean;
  className?: string;
}

/**
 * Compact full-bleed photo tile (`h-[112px]`) with overlaid Name Case subtitle + title and soft
 * text shadow. Reusable for Cities, Genres, Eras, Cuisines, Teams, Museums, or Sub-topics.
 */
export function SpaceCompactTile({
  title,
  subtitle,
  imageUrl,
  onClick,
  eager = false,
  className,
}: SpaceCompactTileProps) {
  const [imgFailed, setImgFailed] = React.useState(false);

  React.useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'group relative flex h-[112px] w-full cursor-pointer flex-col justify-end overflow-hidden rounded-xl border border-black/[0.06] p-3.5 text-left shadow-sm transition-all duration-200 hover:-translate-y-[1.5px] hover:shadow-lg',
        className
      )}
    >
      {imageUrl && !imgFailed ? (
        <img
          src={imageUrl}
          alt={title}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.06]"
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-[#2b3d63] to-[#1e2638]" />
      )}

      <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent transition-opacity duration-200 group-hover:from-black/75" />

      <div className="relative z-10 flex flex-col">
        {subtitle && (
          <span className="text-[11.5px] font-medium text-white/90 [text-shadow:0_1px_6px_rgba(0,0,0,0.75)]">
            {subtitle}
          </span>
        )}
        <h3 className="m-0 text-[18px] leading-tight font-semibold text-white [text-shadow:0_2px_10px_rgba(0,0,0,0.75)]">
          {title}
        </h3>
      </div>
    </button>
  );
}

/** Quiet editorial card container for empty filter states. */
export function SpaceEmptyFilterState({
  title,
  message,
  actionLabel = 'Clear filters',
  onReset,
}: {
  title: string;
  message: string;
  actionLabel?: string;
  onReset?: () => void;
}) {
  return (
    <div className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col items-center justify-center gap-2 px-6 py-12 text-center')}>
      <p className="m-0 text-[15px] font-semibold text-text">{title}</p>
      <p className="m-0 max-w-[420px] text-[13.5px] text-grey-04">{message}</p>
      {onReset && (
        <button
          type="button"
          onClick={onReset}
          className="mt-2 inline-flex h-8 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-4 text-[13px] font-medium text-text transition-colors hover:border-text"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
