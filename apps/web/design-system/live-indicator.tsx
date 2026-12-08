import * as React from 'react';

import cx from 'classnames';

/** The green dot that marks something live; `pulse` where the live state is the point of the row. */
export function LiveIndicatorDot({ size = 'sm', pulse = false }: { size?: 'sm' | 'md'; pulse?: boolean }) {
  return (
    <span
      aria-hidden
      className={cx(
        'shrink-0 rounded-full bg-green',
        size === 'sm' ? 'size-1.5' : 'size-2',
        pulse && 'animate-pulse motion-reduce:animate-none'
      )}
    />
  );
}

/**
 * "● Live · …" on a green pill. `className` sets its padding and type; the debate lobby's header
 * passes its own, so its look is unchanged. The fill stays the lobby pill's green/15, a shade off
 * successTertiary.
 */
export function LiveIndicator({
  children,
  dot = 'sm',
  pulse = false,
  className,
}: {
  children: React.ReactNode;
  dot?: 'sm' | 'md';
  pulse?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full bg-green/15 font-medium text-green-ink',
        className
      )}
    >
      <LiveIndicatorDot size={dot} pulse={pulse} />
      {children}
    </span>
  );
}
