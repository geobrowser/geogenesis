'use client';

import * as React from 'react';

import cx from 'classnames';

import { useIsPersonalSpace } from '~/core/hooks/use-is-personal-space';
import { NavUtils } from '~/core/utils/utils';

import { PrefetchLink as Link } from '~/design-system/prefetch-link';

import { SpaceThumb } from '../space-thumb';

/**
 * The row at the top of an Explore claim or topic card (GEO-3963, the prototype's `.claim-header`):
 * badges on the left, the offer pill pushed to the end. Wraps rather than squeezing; under 360px of
 * window the gaps and the badges' padding tighten as the prototype's do.
 */
export function ExploreCardHeader({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      data-explore-card-header=""
      className={cx(
        'flex flex-wrap items-center gap-2.5 explore-narrow:gap-x-1.5 explore-narrow:[&>*:not([data-explore-offer-slot])]:px-2.5',
        className
      )}
    >
      {children}
    </div>
  );
}

/**
 * The shape every header badge and the offer pill share: 30px tall, a 20px radius, medium weight.
 * Padding, size and tracking differ per badge and are set by each, never here and then again there:
 * two utilities for one property are settled by the stylesheet's order, not the class string's.
 */
const BADGE_SHAPE_CLASS =
  'inline-flex h-[30px] shrink-0 items-center justify-center gap-2 rounded-[20px] leading-none font-medium whitespace-nowrap';

/** The badges' 14px label. */
const BADGE_TEXT_CLASS = 'text-[14px] tracking-[-0.25px]';

/** The dark badge: a space, a person, or the topic label (the prototype's `.space-badge`, 16px across). */
const DARK_BADGE_CLASS = cx(BADGE_SHAPE_CLASS, BADGE_TEXT_CLASS, 'bg-[#151515] px-4 text-white');

/**
 * The space a card was posted in, as the prototype's black `.space-badge`: its 15px image at a 5px
 * radius and its name, linking to the space.
 *
 * A personal space is a person, so it reads as one: a round face instead of a square tile. The feed does
 * not say which spaces are personal, so the shape can change once the (batched, cached) answer lands —
 * only the corner radius moves, never the badge's height or the row under it.
 */
export function SpaceBadge({
  spaceId,
  spaceName,
  spaceImage,
}: {
  spaceId: string;
  spaceName: string;
  spaceImage: string | null;
}) {
  const isPersonal = useIsPersonalSpace(spaceId) === true;
  return (
    <Link
      href={NavUtils.toSpace(spaceId)}
      // Named by the space alone: without an image the thumb draws the name's initial, which would
      // otherwise be read out in front of it ("GGlobal Politics").
      aria-label={spaceName}
      data-space-badge={isPersonal ? 'person' : 'space'}
      className={cx(DARK_BADGE_CLASS, 'min-w-0 hover:bg-[#2a2a2a]')}
    >
      <SpaceThumb
        image={spaceImage}
        name={spaceName}
        className={cx('size-[15px]!', isPersonal ? 'rounded-full!' : 'rounded-[5px]!')}
      />
      <span className="min-w-0 truncate">{spaceName}</span>
    </Link>
  );
}

/** The prototype's `.claim-format`: what the card is, in a white badge. "Claims" on a claim card. */
export function KindTag({ children }: { children: React.ReactNode }) {
  return (
    <span
      className={cx(
        BADGE_SHAPE_CLASS,
        BADGE_TEXT_CLASS,
        'min-w-[79px] bg-white px-[15px] shadow-[0_0_0_0.5px_rgb(0_0_0/4%),0_0_4px_rgb(0_0_0/8%)] explore-narrow:min-w-0'
      )}
    >
      {children}
    </span>
  );
}

/** The topic card's dark "Topic" badge (the prototype reuses `.space-badge` at 68px). */
export function TopicBadge() {
  return <span className={cx(DARK_BADGE_CLASS, 'min-w-[68px]')}>Topic</span>;
}

/**
 * The prototype's `.join-space`: "+ Join" or "+ Follow" at the end of the header. Exported as classes
 * because the controls that draw it — `ExploreJoinSpaceButton`, `FollowButton` — own their own
 * buttons and only take a look.
 *
 * Its slot keeps the width of the wider of the two labels, so the header does not shift while a card
 * finds out whether its space is a person's (Join → Follow).
 */
export const EXPLORE_OFFER_PILL_CLASS = cx(
  BADGE_SHAPE_CLASS,
  'border border-[#555] bg-white px-[15px] text-[15px] tracking-[-0.35px] text-[#151515] transition-colors hover:bg-[#f5f5f5] disabled:opacity-60 explore-narrow:px-2.5'
);

/** The same pill once a join request is waiting: greyed, and nothing left to press. */
export const EXPLORE_OFFER_PILL_PENDING_CLASS = cx(
  BADGE_SHAPE_CLASS,
  'border border-[#d7d7d7] bg-white px-[15px] text-[15px] tracking-[-0.35px] text-[#595959] explore-narrow:px-2.5'
);

export const EXPLORE_OFFER_PILL_MIN_WIDTH_CLASS = 'min-w-[88px]';

/** The pill's slot: pushed to the end of the header, its width held while the offer resolves. */
export function ExploreOfferSlot({ children, ready }: { children: React.ReactNode; ready: boolean }) {
  return (
    <div
      data-explore-offer-slot=""
      className={cx('ms-auto flex shrink-0 justify-end', EXPLORE_OFFER_PILL_MIN_WIDTH_CLASS, !ready && 'invisible')}
    >
      {children}
    </div>
  );
}
