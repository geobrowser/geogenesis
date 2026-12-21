'use client';

import * as React from 'react';

import cx from 'classnames';

import { Text } from '~/design-system/text';

import { ExploreCommentGlyph, ExploreShareGlyph } from './explore-reaction-glyphs';
import { Comment, Share } from './icons';
import { PILL_ACTION_CLASS } from './pill-action';

type InteractionBarProps = {
  /** Null where the count is not known; only the `'explore'` variant draws that (no number). */
  commentCount: number | null;
  onComment: () => void;
  /**
   * Open state of the comments surface when comments open somewhere this bar doesn't own — the
   * explore card routes them to the app's global comments panel. That panel recognises its own
   * openers by `data-entity-comments-opener`, so without this the pill would read as an outside
   * click and dismiss the panel instead of switching it to this debate. Left undefined by the
   * full-screen feed, which opens a panel it controls itself.
   */
  commentsPanelOpen?: boolean;
  /**
   * Omitted while a surface is still resolving its debate — the explore card renders the bar before
   * the geo-chat lookups land, and Share cannot act without a debate to act on.
   */
  onShare?: () => void;
  shareOpen?: boolean;
  /**
   * The debate's overflow menu, drawn last. Its host decides what is in it and whether it is drawn
   * at all — today only the full-screen feed's Remove debate (GEO-2785), for the few who may.
   */
  overflow?: React.ReactNode;
  className?: string;
  /**
   * `'circles'` is the debates app's (GEO-3833): two 44px icon-only circles, the comment count said
   * in the accessible name instead of shown.
   *
   * `'explore'` is the Explore redesign's (GEO-3963): a 50px share circle, then a comments pill with
   * its count, both #efefef, after the card's Agree/Disagree pill.
   */
  variant?: 'pills' | 'circles' | 'explore';
  /**
   * What the card is, for the `'explore'` variant's names: "Share claim", "Topic comments". The
   * Explore cards for claims and topics carry the same two actions as a debate's. Defaults to a
   * debate, which is what every other variant is for.
   */
  entityKind?: InteractionEntityKind;
  /**
   * The `'explore'` variant's arrangement. `'reaction-row'` (default) is the claim and debate row: the
   * 50px share circle, then the comments pill. `'topic-actions'` is the topic card's footer (GEO-3969,
   * the prototype's `.topic-actions`): comments first, then share, both 38px with 17px icons, since a
   * topic has no Agree/Disagree pill for them to match.
   */
  layout?: 'reaction-row' | 'topic-actions';
  /**
   * `'viewer'`: the full-screen viewer's dark vote overlay (GEO-3973, the prototype's `.overlay-vote`):
   * a share circle, then comments as a pill with the count shown, white at 16%, as tall as the vote pill.
   */
  tone?: 'light' | 'viewer';
};

type DebateActionKind = 'comments' | 'share';
export type InteractionEntityKind = 'debate' | 'claim' | 'topic';

const ENTITY_KIND_LABEL: Record<InteractionEntityKind, string> = {
  debate: 'Debate',
  claim: 'Claim',
  topic: 'Topic',
};

function debateActionAnalyticsProps(actionKind: DebateActionKind, entityKind: InteractionEntityKind = 'debate') {
  return {
    'data-geo-analytics-label': `${ENTITY_KIND_LABEL[entityKind]} ${actionKind}`,
    'data-geo-analytics-intent': 'debate_action',
  } as const;
}

/**
 * The debate's own actions on its card: comments and share. They sit at the end of the claim's
 * Agree/Disagree row (`DebateClaimFooter`), which replaced the debate's up/down vote (GEO-3454).
 *
 * Shared by both renditions of a debate — the full-screen feed and the explore card — so the two
 * present the same counts and controls rather than two spellings of them (GEO-2912).
 */
export function DebateInteractionBar({
  commentCount,
  commentsPanelOpen,
  onComment,
  onShare,
  shareOpen,
  overflow,
  className,
  variant = 'pills',
  entityKind = 'debate',
  layout = 'reaction-row',
  tone = 'light',
}: InteractionBarProps) {
  const count = commentCount ?? 0;

  if (variant === 'explore') {
    const topicActions = layout === 'topic-actions';
    const iconClass = topicActions
      ? '[&_svg]:size-[17px] md:[&_svg]:size-[18px]'
      : '[&_svg]:size-5 md:[&_svg]:size-[18px] reactions-narrow:[&_svg]:size-[17px]';
    const surfaceClass = cx(
      'rounded-[32px] bg-[#efefef] text-[#151515] transition-colors hover:bg-[#e3e3e3]',
      topicActions ? 'h-[38px] pointer-coarse:min-h-11' : 'h-[50px] md:h-11'
    );
    const shareButton = (
      <button
        type="button"
        {...debateActionAnalyticsProps('share', entityKind)}
        aria-label={`Share ${entityKind}`}
        aria-haspopup={shareOpen === undefined ? undefined : 'dialog'}
        aria-expanded={onShare ? shareOpen : undefined}
        disabled={!onShare}
        onClick={onShare}
        className={cx(
          surfaceClass,
          iconClass,
          'flex shrink-0 items-center justify-center disabled:opacity-50',
          topicActions ? 'w-[38px] pointer-coarse:w-11' : 'w-[50px] md:w-11 reactions-narrow:w-11'
        )}
      >
        <ExploreShareGlyph />
      </button>
    );
    const commentsButton = (
      <button
        type="button"
        {...debateActionAnalyticsProps('comments', entityKind)}
        aria-label={
          commentCount === null ? 'Comments' : `${commentCount} ${commentCount === 1 ? 'comment' : 'comments'}`
        }
        aria-expanded={commentsPanelOpen}
        data-entity-comments-opener={commentsPanelOpen !== undefined ? '' : undefined}
        onClick={onComment}
        className={cx(
          surfaceClass,
          iconClass,
          'flex min-w-[72px] shrink-0 items-center justify-center gap-[5px] px-[11px] text-[15px] font-medium tracking-[-0.35px] whitespace-nowrap tabular-nums',
          'md:min-w-[54px] md:gap-[3px] md:px-[7px]',
          'reactions-narrow:min-w-[46px] reactions-narrow:px-[5px] reactions-narrow:text-[14px]'
        )}
      >
        <ExploreCommentGlyph />
        {commentCount === null ? null : <span aria-hidden="true">{commentCount}</span>}
      </button>
    );
    return (
      <div className={cx('flex items-center gap-2', !topicActions && 'md:gap-1.5', className)}>
        {topicActions ? commentsButton : shareButton}
        {topicActions ? shareButton : commentsButton}
        {overflow}
      </div>
    );
  }

  if (variant === 'circles' && tone === 'viewer') {
    const viewerClass =
      'flex h-[50px] shrink-0 items-center justify-center rounded-[32px] bg-white/16 text-white transition-colors hover:bg-white/25 md:h-11 [&_svg]:size-5 md:[&_svg]:size-[18px]';
    return (
      <div className={cx('flex items-center gap-2 md:gap-1.5', className)}>
        <button
          type="button"
          {...debateActionAnalyticsProps('share')}
          aria-label="Share claim"
          aria-haspopup={shareOpen === undefined ? undefined : 'dialog'}
          aria-expanded={onShare ? shareOpen : undefined}
          disabled={!onShare}
          onClick={onShare}
          className={cx(viewerClass, 'w-11 disabled:opacity-50')}
        >
          <ExploreShareGlyph />
        </button>
        <button
          type="button"
          {...debateActionAnalyticsProps('comments')}
          aria-label={`Open comments, ${count} ${count === 1 ? 'comment' : 'comments'}`}
          aria-expanded={commentsPanelOpen}
          data-entity-comments-opener={commentsPanelOpen !== undefined ? '' : undefined}
          onClick={onComment}
          className={cx(
            viewerClass,
            'min-w-[49px] gap-[3px] px-[5px] text-[14px] md:min-w-[54px] md:px-[7px] md:text-[15px]'
          )}
        >
          <Comment />
          <span aria-hidden="true">{count}</span>
        </button>
        {overflow}
      </div>
    );
  }

  if (variant === 'circles') {
    const circleClass = cx(
      'flex size-11 shrink-0 items-center justify-center rounded-full transition-colors [&_svg]:size-5',
      'bg-[#efefef] text-[#151515] hover:bg-[#e3e3e3]'
    );
    return (
      <div className={cx('flex items-center gap-1.5', className)}>
        <button
          type="button"
          {...debateActionAnalyticsProps('comments')}
          aria-label={`Open comments, ${count} ${count === 1 ? 'comment' : 'comments'}`}
          aria-expanded={commentsPanelOpen}
          data-entity-comments-opener={commentsPanelOpen !== undefined ? '' : undefined}
          onClick={onComment}
          className={circleClass}
        >
          <Comment />
        </button>
        {/* Drawn, disabled, while the host has no debate to share yet: the circles hold the row's
            width, so the pills beside them do not resize when the debate lands. */}
        <button
          type="button"
          {...debateActionAnalyticsProps('share')}
          aria-label="Share claim"
          aria-haspopup={shareOpen === undefined ? undefined : 'dialog'}
          aria-expanded={onShare ? shareOpen : undefined}
          disabled={!onShare}
          onClick={onShare}
          className={cx(circleClass, 'disabled:opacity-50')}
        >
          <Share />
        </button>
        {overflow}
      </div>
    );
  }

  // The count is said, not just shown. `aria-label` replaces a control's visible text for a screen
  // reader, and the visible text here is the number — so labelling it "Comments" is the one reading
  // that drops the thing it is there to report. Counted the way `EntityCommentsButton` counts.
  const commentsLabel = `Comments (${count})`;

  return (
    <div className={cx('flex items-center gap-2 md:gap-1', className)}>
      <PillAction
        onClick={onComment}
        icon={<Comment />}
        label={String(count)}
        ariaLabel={commentsLabel}
        actionKind="comments"
        open={commentsPanelOpen}
        // Defined at all means comments open in the app's global panel rather than in one this
        // bar's host owns, which is what makes this control one of that panel's openers.
        commentsPanelOpener={commentsPanelOpen !== undefined}
      />
      {onShare && (
        <PillAction
          onClick={onShare}
          icon={<Share />}
          label="Share"
          ariaLabel="Share debate"
          actionKind="share"
          expanded={shareOpen}
          // The row shares its width with Agree and Disagree, whose labels are the ones that must
          // stay whole. Read against the row's own container, not the viewport: the same card is a
          // 320px explore column and a 640px full-screen one. A labelled Share is ~48px wider, which
          // a row of comments and share has room for above 400px, and one with the "…" only above
          // ~408px — so that one gives its label up sooner.
          collapsesLabel={overflow ? 'wide' : 'compact'}
        />
      )}
      {overflow}
    </div>
  );
}

function PillAction({
  label,
  icon,
  onClick,
  ariaLabel,
  actionKind,
  expanded,
  open,
  commentsPanelOpener,
  collapsesLabel,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  ariaLabel: string;
  /** Stable analytics dimension; unlike the accessible label it deliberately excludes live counts. */
  actionKind: DebateActionKind;
  // When set, the button opens a dialog — announce that and its open/closed state to screen readers,
  // which Radix would do via <Trigger> if the trigger lived in the sheet's own subtree.
  expanded?: boolean;
  /**
   * Open/closed state for a control whose surface is *not* a dialog, so it gets `aria-expanded`
   * without `aria-haspopup`. The app's comments panel is an in-flow panel with no dialog role and
   * no focus trap, and `EntityCommentsButton` — the control this replaced on explore cards —
   * announced exactly this much. Promising a dialog sends a screen reader looking for one.
   */
  open?: boolean;
  // See {@link InteractionBarProps.commentsPanelOpen}: marks this button to the global comments
  // panel as one of its openers.
  commentsPanelOpener?: boolean;
  /**
   * Drop to the icon alone in a narrow container; the accessible label still names the action.
   * `'wide'` for a row that also carries the "…", which needs the room sooner.
   */
  collapsesLabel?: 'compact' | 'wide';
}) {
  return (
    <button
      type="button"
      {...debateActionAnalyticsProps(actionKind)}
      aria-label={ariaLabel}
      aria-haspopup={expanded === undefined ? undefined : 'dialog'}
      aria-expanded={expanded ?? open}
      data-entity-comments-opener={commentsPanelOpener ? '' : undefined}
      onClick={onClick}
      className={cx(
        PILL_ACTION_CLASS,
        'gap-1.5 px-2.5',
        // Keep the count in the accessible label when a narrow phone card needs icon-only actions.
        actionKind === 'comments' &&
          'md:gap-1 md:px-1.5 md:@max-[300px]/debate-actions:size-7 md:@max-[300px]/debate-actions:justify-center md:@max-[300px]/debate-actions:px-0',
        collapsesLabel === 'compact' && '@max-[400px]:size-7 @max-[400px]:justify-center @max-[400px]:px-0',
        collapsesLabel === 'wide' && '@max-[420px]:size-7 @max-[420px]:justify-center @max-[420px]:px-0'
      )}
    >
      <span className="text-text">{icon}</span>
      <Text
        as="span"
        variant="metadataMedium"
        color="text"
        className={cx(
          'tabular-nums',
          actionKind === 'comments' && 'md:@max-[300px]/debate-actions:hidden',
          collapsesLabel === 'compact' && '@max-[400px]:hidden',
          collapsesLabel === 'wide' && '@max-[420px]:hidden'
        )}
      >
        {label}
      </Text>
    </button>
  );
}
