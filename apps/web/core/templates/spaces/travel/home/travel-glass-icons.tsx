'use client';

import cx from 'classnames';
import * as React from 'react';

/**
 * Clean, understated thin-stroke icons for card photography overlays.
 */

export function CardPlusIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" className="size-3">
      <path d="M8 3.5v9M3.5 8h9" />
    </svg>
  );
}

export function CardCheckIcon() {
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

export function CardMapPinIcon() {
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

export function CardShareIcon() {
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

export interface CardLiquidGlassButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: React.ReactNode;
  /** Optional accent tint (e.g. when saved to a trip). */
  tint?: string;
}

/**
 * Quiet, barely-there translucent circular icon button for photography overlays.
 * Uses a light smoked veil (`bg-black/22`) with no heavy ring so icons stay legible over both
 * bright skies and dark scenes without distracting from the photo.
 */
export const CardLiquidGlassButton = React.forwardRef<HTMLButtonElement, CardLiquidGlassButtonProps>(
  function CardLiquidGlassButton({ icon, tint, className, style, type = 'button', ...props }, ref) {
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
          'inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 p-0 text-white/90 transition-all duration-150',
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
  }
);
