'use client';

import cx from 'classnames';
import * as React from 'react';

import { TOUCH_HIT_AREA } from './touch-target';

/**
 * Clean, understated thin-stroke icons for photography overlay controls across Space apps.
 */

export function OverlayPlusIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" className="size-3">
      <path d="M8 3.5v9M3.5 8h9" />
    </svg>
  );
}

export function OverlayCheckIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-3"
    >
      <path d="M3.5 8.5L6.5 11.5L12.5 4.75" />
    </svg>
  );
}

export function OverlayMapPinIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-3"
    >
      <path d="M8 13.75s4-3.4 4-6.9a4 4 0 1 0-8 0c0 3.5 4 6.9 4 6.9Z" />
      <circle cx="8" cy="6.85" r="1.35" />
    </svg>
  );
}

export function OverlayShareIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-3"
    >
      <path d="M8 2.5v7.25" />
      <path d="M5.25 5.25L8 2.5l2.75 2.75" />
      <path d="M3.5 9.75v2.5a1.25 1.25 0 0 0 1.25 1.25h6.5a1.25 1.25 0 0 0 1.25-1.25v-2.5" />
    </svg>
  );
}

export interface OverlayIconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: React.ReactNode;
  /** Optional accent tint (e.g. when an item is saved to a collection). */
  tint?: string;
}

/**
 * Quiet, barely-there translucent circular icon button for photography overlays.
 * Uses a light smoked veil (`bg-black/22`) with no heavy ring so icons stay legible over both
 * bright skies and dark scenes without distracting from the photo.
 */
export const OverlayIconButton = React.forwardRef<HTMLButtonElement, OverlayIconButtonProps>(function OverlayIconButton(
  { icon, tint, className, style, type = 'button', ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      style={
        tint
          ? {
              ...style,
              backgroundColor: `color-mix(in srgb, ${tint} 82%, transparent)`,
            }
          : style
      }
      className={cx(
        'relative inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 p-0 text-white/90 transition-all duration-150',
        TOUCH_HIT_AREA,
        'backdrop-blur-[2px]',
        !tint && 'bg-black/[0.22] hover:bg-black/[0.45] hover:text-white',
        'active:scale-[0.94] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white',
        className
      )}
      {...props}
    >
      <span className="pointer-events-none grid place-items-center">{icon}</span>
    </button>
  );
});

export interface SpaceMediaPhotoProps {
  src: string | null;
  alt: string;
  /** Human-readable category label shown on the gradient fallback when an image is unavailable. */
  fallbackLabel?: string;
  /** Tailwind gradient stops for the fallback tile (e.g. `from-[#e5edfd] via-[#eef3ff] to-[#e2e8fa]`). */
  fallbackGradientClassName?: string;
  eager?: boolean;
  className?: string;
}

/**
 * Resilient editorial photograph with a clean initials + category gradient fallback on missing or
 * broken images. Reusable across any Space app's cards, list rows, and detail heroes.
 */
export function SpaceMediaPhoto({
  src,
  alt,
  fallbackLabel,
  fallbackGradientClassName = 'from-[#e5edfd] via-[#eef3ff] to-[#e2e8fa]',
  eager = false,
  className,
}: SpaceMediaPhotoProps) {
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={cx(
          'flex h-full w-full flex-col items-center justify-center bg-gradient-to-br p-4 text-center',
          fallbackGradientClassName,
          className
        )}
      >
        <span className="text-[24px] font-semibold tracking-tight text-text/20">{alt.slice(0, 2).toUpperCase()}</span>
        {fallbackLabel && <span className="mt-1 text-[11px] font-medium text-grey-04/80">{fallbackLabel}</span>}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cx('h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]', className)}
    />
  );
}
