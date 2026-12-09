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
  /**
   * Words to show instead of the item's own heading; the link target stays the item's. An unclamped
   * heading keeps the item's own height while it shows them (see `HeldHeadingText`).
   */
  text?: string;
}) {
  const { text: itemText, target } = exploreCardHeading(item);
  const text = textOverride ?? itemText;
  // A clamped heading has a fixed two-line budget already, and the clamp works on plain text only.
  const held = !clamped && text !== itemText;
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
      {held ? <HeldHeadingText own={itemText} shown={text} /> : text}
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
 * Other words (the explore debate card's moment claims, GEO-3963) in the room of the item's own.
 *
 * The item's own heading stays laid out, unseen and unread, so the heading is exactly as tall as it is
 * whichever words show: switching moments never moves the card or anything below it, and a card
 * never holds room for a longer moment claim it may not show (Preston's round 8: that room read as a
 * blank band under the picture). The words shown are drawn over it, clamped to the lines it takes,
 * with an ellipsis when they run longer; a shorter claim sits at the bottom of the room, so the row
 * under the heading stays its own gap under the words it answers.
 *
 * A heading's underline (a linked one's hover) does not carry into an absolutely positioned box, so
 * the shown words take it over explicitly, through the cell between them and the heading.
 */
function HeldHeadingText({ own, shown }: { own: string; shown: string }) {
  const [ownElement, setOwnElement] = React.useState<HTMLSpanElement | null>(null);
  const lines = useLineCount(ownElement);
  return (
    <span className="relative block [text-decoration-line:inherit]" data-held-heading="">
      <span ref={setOwnElement} className="invisible block" aria-hidden="true" data-held-heading-own="">
        {own}
      </span>
      <span
        className="absolute inset-x-0 bottom-0 max-h-full overflow-hidden [text-decoration-line:inherit]"
        style={lines ? { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines } : undefined}
        data-held-heading-shown=""
      >
        {shown}
      </span>
    </span>
  );
}

/** How many lines the element's text takes, by its height over its line height; null until known. */
function useLineCount(element: HTMLElement | null) {
  const [lines, setLines] = React.useState<number | null>(null);
  React.useLayoutEffect(() => {
    if (!element) return;
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
      const height = element.getBoundingClientRect().height;
      setLines(lineHeight > 0 && height > 0 ? Math.max(1, Math.round(height / lineHeight)) : null);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return lines;
}
