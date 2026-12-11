'use client';

import * as React from 'react';

import cx from 'classnames';
import { useRouter } from 'next/navigation';

import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';

/**
 * Shown when a GeoDB read failed, as opposed to returning nothing (`SpaceEmptyFilterState`).
 * `onRetry` re-runs a client fetch; without it, Try again re-renders the server data.
 */
export function SpaceLoadError({
  title,
  message = 'GeoDB did not respond. This is usually brief.',
  onRetry,
  compact = false,
}: {
  title: string;
  message?: string;
  onRetry?: () => void;
  compact?: boolean;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = React.useTransition();
  const retry = onRetry ?? (() => startRefresh(() => router.refresh()));

  return (
    <div
      role="alert"
      className={cx(
        TEMPLATE_CARD_SURFACE,
        'flex flex-col items-center justify-center gap-2 px-6 text-center',
        compact ? 'py-6' : 'py-12'
      )}
    >
      <p className="m-0 text-[15px] font-semibold text-text">{title}</p>
      <p className="m-0 max-w-[420px] text-[13.5px] text-grey-04">{message}</p>
      <button
        type="button"
        onClick={retry}
        disabled={refreshing}
        className="mt-2 inline-flex h-8 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-4 text-[13px] font-medium text-text transition-colors hover:border-text disabled:opacity-50"
      >
        {refreshing ? 'Trying again…' : 'Try again'}
      </button>
    </div>
  );
}
