'use client';

import * as React from 'react';

import cx from 'classnames';

import { useSetToast } from '~/core/hooks/use-toast';

import { debatesErrorMessage } from './account-setup-copy';
import { CLAIM_DEBATES_BACK_ON_COPY, CLAIM_DEBATES_OFF_COPY, useEnableClaimDebates } from './use-enable-claim-debates';

/** How long the Undo stays up. Longer than an ordinary toast: it is the only way back from here. */
export const CLAIM_DEBATES_OFF_TOAST_MS = 10_000;

/** Both controls answer a debate request's "Dismiss forever", so they share its intent. */
const ANALYTICS_INTENT = 'manage_debate_request';

function errorText(error: unknown) {
  return error instanceof Error ? debatesErrorMessage(error) : 'Something went wrong. Try again.';
}

/**
 * The toast "Dismiss forever" leaves behind (GEO-4007): the claim is off, and Undo turns it back on.
 *
 * Its own component, mounted by the app-level `<Toast/>`, because the popup or card that dismissed
 * has usually unmounted by now: the dismiss drops the request from the list, often before its own
 * response lands. So the toast owns the turn-on mutation itself, and its own lifetime. It is set
 * persistent and clears itself after {@link CLAIM_DEBATES_OFF_TOAST_MS}, except while Undo is in
 * flight, so the result toast that follows still has somewhere to come from.
 */
export function ClaimDebatesOffToast({ spaceId, claimId }: { spaceId: string; claimId: string }) {
  const setToast = useSetToast();
  const enable = useEnableClaimDebates();
  const pending = enable.isPending;

  React.useEffect(() => {
    if (pending) return;
    const timeout = setTimeout(() => setToast(null), CLAIM_DEBATES_OFF_TOAST_MS);
    return () => clearTimeout(timeout);
  }, [pending, setToast]);

  // A second press can land before the pending render disables the button.
  const pressed = React.useRef(false);
  const undo = () => {
    if (pressed.current) return;
    pressed.current = true;
    enable.mutate(
      { spaceId, claimId },
      {
        onSuccess: () => setToast(<span>{CLAIM_DEBATES_BACK_ON_COPY}</span>),
        onError: error => setToast(<span>{errorText(error)}</span>),
      }
    );
  };

  return (
    <span className="flex items-center gap-3">
      <span>{CLAIM_DEBATES_OFF_COPY}</span>
      <button
        type="button"
        onClick={undo}
        disabled={pending}
        aria-busy={pending ? true : undefined}
        data-geo-analytics-label="Undo dismiss forever"
        data-geo-analytics-intent={ANALYTICS_INTENT}
        className="shrink-0 rounded px-2 py-1 text-smallButton text-white underline-offset-2 hover:underline disabled:opacity-50"
      >
        Undo
      </button>
    </span>
  );
}

/**
 * What a claim says once the viewer turned off debates on it with "Dismiss forever", with the one
 * action that turns them back on (GEO-4007). Drawn by the claim card and the claim page themselves,
 * not inside the request control, so it shows when that control doesn't (nobody on the other side
 * here) and when a cooldown or away state owns the control's tooltip.
 */
export function ClaimDebatesOffNotice({
  spaceId,
  claimId,
  className,
}: {
  /** geo-chat's space for the claim (the readiness row's), not the page's. */
  spaceId: string;
  claimId: string;
  className?: string;
}) {
  const enable = useEnableClaimDebates();
  const pending = enable.isPending;
  // Stays pressed after success: the readiness refetch that drops this notice lands a moment later.
  const done = pending || enable.isSuccess;
  // A second press can land before the pending render disables the button.
  const pressed = React.useRef(false);

  return (
    <span
      className={cx('flex flex-wrap items-center gap-x-2 gap-y-0.5 text-left text-footnote text-grey-04', className)}
    >
      <span>{CLAIM_DEBATES_OFF_COPY}</span>
      <button
        type="button"
        onClick={() => {
          if (pressed.current) return;
          pressed.current = true;
          // Pressable again only after a refusal; a success holds until the notice goes.
          enable.mutate({ spaceId, claimId }, { onError: () => (pressed.current = false) });
        }}
        disabled={done}
        aria-busy={pending ? true : undefined}
        data-geo-analytics-label="Turn claim debates back on"
        data-geo-analytics-intent={ANALYTICS_INTENT}
        className="shrink-0 font-medium text-text underline-offset-2 hover:underline disabled:pointer-events-none disabled:opacity-50"
      >
        Turn back on
      </button>
      {enable.error ? (
        <span role="alert" className="basis-full text-red-01">
          {errorText(enable.error)}
        </span>
      ) : null}
    </span>
  );
}
