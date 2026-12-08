'use client';

import { useJoinSpace } from '~/core/hooks/use-join-space';
import { useIsMembershipPending } from '~/core/hooks/use-pending-memberships';

import { CreateSmall } from '~/design-system/icons/create-small';
import { Pending } from '~/design-system/pending';

import { EXPLORE_OFFER_PILL_CLASS } from './explore-card/explore-card-header';

type ExploreJoinSpaceButtonProps = {
  spaceId: string;
  /** Shown on the pending-membership entry and sent with the join conversion. */
  spaceName?: string;
  hasRequestedSpaceMembership: boolean;
  /**
   * Render style.
   * - 'text' (default): inline text CTA ("Join space")
   * - 'button': chip-styled button
   * - 'compact' / 'pill': small rounded pill next to a space badge on explore cards ("Join")
   * - 'explore-pill': the Explore redesign's "+ Join" at the end of a card's header (GEO-3963)
   */
  variant?: 'text' | 'button' | 'compact' | 'pill' | 'explore-pill';
  /** CTA label for the idle state. Defaults to 'Join space'; compact/pill use passes 'Join'. */
  label?: string;
};

export function ExploreJoinSpaceButton({
  spaceId,
  spaceName,
  hasRequestedSpaceMembership,
  variant = 'text',
  label = 'Join space',
}: ExploreJoinSpaceButtonProps) {
  const {
    join: handleJoin,
    status,
    optimisticRequested,
  } = useJoinSpace({ spaceId, space: spaceName ? { name: spaceName } : undefined });

  // Durable + persisted pending state so a request made anywhere (space page,
  // the "Join spaces" pills) flips every card for this space to "Membership
  // pending" without a refresh.
  const isPending = useIsMembershipPending(spaceId);

  const showPendingLabel = hasRequestedSpaceMembership || isPending || optimisticRequested;

  return (
    <Pending isPending={status === 'pending'} position="end">
      {variant === 'explore-pill' ? (
        showPendingLabel ? (
          <span className={EXPLORE_OFFER_PILL_CLASS + ' border-[#d7d7d7] text-[#595959] hover:bg-white'}>
            Membership pending
          </span>
        ) : (
          <button
            type="button"
            className={EXPLORE_OFFER_PILL_CLASS}
            disabled={status !== 'idle'}
            onClick={handleJoin}
            aria-label={spaceName ? `Join ${spaceName}` : undefined}
            data-geo-analytics-label="Explore card join"
          >
            <CreateSmall size={12} strokeWidth={1.3} />
            {label}
          </button>
        )
      ) : showPendingLabel ? (
        <span className="text-smallButton text-grey-04">Membership pending</span>
      ) : variant === 'pill' ? (
        <button
          type="button"
          className="flex h-[18px] items-center rounded-full border border-grey-02 px-1.5 text-[14px] leading-[13px] text-text transition-colors duration-150 hover:border-text"
          disabled={status !== 'idle'}
          onClick={handleJoin}
        >
          {label}
        </button>
      ) : variant === 'button' ? (
        <button
          type="button"
          className="flex h-6 items-center rounded border border-grey-02 px-2 text-metadata text-grey-04 shadow-button transition-colors duration-150 focus-within:border-text hover:border-text"
          disabled={status !== 'idle'}
          onClick={handleJoin}
        >
          {label}
        </button>
      ) : variant === 'compact' ? (
        <button
          type="button"
          className="box-border inline-flex shrink-0 items-center justify-center rounded-full border border-grey-02 px-[6px] py-[2px] text-[14px] leading-none text-[#151515] transition-colors duration-150 hover:border-grey-04"
          disabled={status !== 'idle'}
          onClick={handleJoin}
        >
          {label}
        </button>
      ) : (
        <button
          type="button"
          className="text-smallButton text-grey-04 transition-colors duration-75 hover:text-text"
          disabled={status !== 'idle'}
          onClick={handleJoin}
        >
          {label}
        </button>
      )}
    </Pending>
  );
}
