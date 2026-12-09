'use client';

import * as React from 'react';

import cx from 'classnames';

import { CLAIM_TYPE_ID } from '~/core/claims/ontology';
import { useLineClampOverflow } from '~/core/debates/browse/line-clamp-overflow';
import type { ExploreFeedItem } from '~/core/explore/fetch-explore-feed';

import { ExploreCardEntityLink } from './explore-card-entity-link';
import { ExploreClaimPageLink, type ExploreClaimPageTarget } from './explore-claim-page-link';

/**
 * The type an Explore card's heading is set in, shared with the debate card's claim (GEO-3454) so a
 * debate reads the same in the feed and at full screen. Important-flagged because a bare `h2` picks
 * up the prose heading styles.
 */
export const EXPLORE_CARD_TITLE_CLASS_NAME =
  'mt-0! text-[19px]! leading-[23px]! font-semibold! tracking-[-0.02em] text-text';

/**
 * What heads an Explore card, and which entity that heading opens.
 *
 * One function because it is one decision, and a debate has two renditions that must not disagree:
 * `DebateExploreFeedCard` while the debate can be watched, and the generic card it falls back to
 * when it cannot. Those renditions swap *after* the card has painted — the geo-chat lookups behind
 * the decision are viewport-gated — so a per-rendition title would re-head a card under someone
 * mid-scroll, which is the thing reading the claim off the graph exists to avoid.
 *
 * A Debate is headed by the claim it argued rather than by its own name, which
 * `debate-publish-draft` generates as "<claim> | <debater> vs. <debater>" — the motion and the
 * matchup, where the card wants the motion alone. The full-screen `/debates` feed has always headed
 * a debate with its claim; this is the same header, and it points at the same entity.
 *
 * Every other card is headed by its own name, unchanged: `debateClaim` is null on everything that
 * is not a debate.
 */
export function exploreCardHeading(item: ExploreFeedItem): {
  text: string;
  target: Pick<ExploreFeedItem, 'entityId' | 'spaceId' | 'types'>;
} {
  const claim = item.debateClaim;
  if (!claim) return { text: item.title, target: item };

  return {
    text: claim.name,
    target: {
      entityId: claim.entityId,
      spaceId: item.spaceId,
      // Typed as the Claim it is — which is also what keeps `ExploreCardEntityLink`'s
      // debates-always-navigate exception (GEO-2794) off it. That exception exists because a debate
      // is a full-screen video the side panel would serve badly; a claim is what the panel is for.
      types: [{ id: CLAIM_TYPE_ID, name: 'Claim' }],
    },
  };
}

/**
 * The heading of an Explore card: the name, linked to whatever that name is naming.
 *
 * Its own module rather than a local in `explore-feed-card`, because the debate card renders the
 * same heading and importing it from there would close a cycle — `explore-feed-card` is what draws
 * the debate card in the first place.
 */
export function ExploreCardTitle({
  item,
  opensSidePanel,
  clamped = false,
  showFullTextOnHover = false,
  debateClaimTitle = false,
  as: HeadingTag = 'h2',
  linked = true,
  claimPage,
  className,
  text: textOverride,
  reserveTexts,
}: {
  item: ExploreFeedItem;
  opensSidePanel: boolean;
  /**
   * Hold the heading to two lines.
   *
   * Only the debate card asks for it. That card sizes fixed aspect-ratio media from the height its
   * title leaves over, so a third line is height it did not budget for; every other card lets the
   * name run.
   *
   * A tooltip is separate and opt-in: clamping is not proof that this particular heading overflowed,
   * and most feed headings do not need duplicate hover text. Constrained surfaces can explicitly
   * measure the clamp and expose the full heading only when text was actually hidden.
   */
  clamped?: boolean;
  /** Expose the complete heading through the native tooltip on constrained card surfaces. */
  showFullTextOnHover?: boolean;
  /** The heading of a debate card, whose tap also starts or unmutes that debate (GEO-3602). */
  debateClaimTitle?: boolean;
  /** `'h1'` where the card heads its page — the claim page's own claim (GEO-3974). */
  as?: 'h2' | 'h1';
  /** False to draw the heading without its link — on the page the heading would link to. */
  linked?: boolean;
  /**
   * Link the heading to the claim page instead of the entity it names (the redesigned Explore cards,
   * GEO-3963). It leaves the card, so a tap on it does not also start the debate.
   */
  claimPage?: ExploreClaimPageTarget;
  /** Replaces the default heading type, for a card look with its own (GEO-3963). */
  className?: string;
  /** Words to show instead of the item's own heading; the link target stays the item's. */
  text?: string;
  /**
   * Every other heading this card can switch to while it is on screen (the explore debate card's
   * moment claims, GEO-3963). The heading holds the height of the tallest of them and the item's own,
   * so switching never moves the card or anything below it, even while it is off screen.
   */
  reserveTexts?: readonly string[];
}) {
  const { text: itemText, target } = exploreCardHeading(item);
  const text = textOverride ?? itemText;
  const candidates = React.useMemo(() => {
    // A clamped heading has a fixed two-line budget already, and the clamp works on plain text only.
    if (clamped || !reserveTexts?.length) return null;
    const all = Array.from(new Set([itemText, ...reserveTexts]));
    return all.length > 1 ? all : null;
  }, [clamped, itemText, reserveTexts]);
  const [headingElement, setHeadingElement] = React.useState<HTMLHeadingElement | null>(null);
  const isOverflowing = useLineClampOverflow(headingElement, {
    maxLines: 2,
    enabled: clamped && showFullTextOnHover,
    contentKey: text,
  });

  const heading = (
    <HeadingTag
      ref={setHeadingElement}
      title={showFullTextOnHover && isOverflowing ? text : undefined}
      {...(debateClaimTitle && !linked ? { 'data-debate-claim-title': '' } : {})}
      className={cx(className ?? EXPLORE_CARD_TITLE_CLASS_NAME, linked && 'hover:underline', clamped && 'line-clamp-2')}
    >
      {candidates ? <ReservedHeadingText active={text} candidates={candidates} /> : text}
    </HeadingTag>
  );

  if (!linked) return heading;
  if (claimPage) return <ExploreClaimPageLink claimPage={claimPage}>{heading}</ExploreClaimPageLink>;

  return (
    <ExploreCardEntityLink
      item={target}
      opensSidePanel={opensSidePanel}
      {...(debateClaimTitle ? { 'data-debate-claim-title': '' } : {})}
    >
      {heading}
    </ExploreCardEntityLink>
  );
}

/**
 * The active heading drawn over every heading it can switch to, all in one grid cell: the cell is as
 * tall as the tallest, and only the active one is seen and read. The others are laid out for their
 * height only (`visibility: hidden`, out of the accessibility tree).
 *
 * Each sits at the bottom of the cell, so a heading shorter than the tallest leaves its spare lines
 * above it, against the media, rather than below it: the row under the heading (the explore card's
 * Agree/Disagree) always sits its own gap under the words it answers, as the prototype's does, and
 * the spare reads as a little more room under the picture rather than a hole in the card (Preston's
 * round 8). The cell's height is unchanged, so nothing moves as the heading switches.
 */
function ReservedHeadingText({ active, candidates }: { active: string; candidates: readonly string[] }) {
  // A heading outside the reserved set still shows: it is laid out with the rest.
  const all = candidates.includes(active) ? candidates : [...candidates, active];
  return (
    <span className="grid" data-reserved-heading="">
      {all.map(candidate => {
        const shown = candidate === active;
        return (
          <span
            key={candidate}
            className={cx('col-start-1 row-start-1 self-end', !shown && 'invisible')}
            aria-hidden={shown ? undefined : true}
            data-heading-candidate={shown ? 'active' : ''}
          >
            {candidate}
          </span>
        );
      })}
    </span>
  );
}
