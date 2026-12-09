'use client';

import * as React from 'react';

import cx from 'classnames';

import { ActionSurfaceArticle } from '~/core/action-context-provider';
import { ClaimEndSlot } from '~/core/claims/browse/claim-end-slot';
import { ClaimPositionCommentControl } from '~/core/claims/browse/claim-position-comment';
import type { ClaimResponseSummary } from '~/core/claims/browse/claim-response-summary';
import { ClaimSides, ClaimSplitBar, ClaimSummary, ControversialTag } from '~/core/claims/browse/claim-summary';
import { useClaimResponseState } from '~/core/claims/browse/use-claim-response-state';
import type { DebateClaim } from '~/core/debates/api';
import {
  trustedIndexedPosition,
  useBackfillReadinessForHeldPosition,
} from '~/core/debates/backfill-readiness-for-held-position';
import { DebateClaimControls } from '~/core/debates/browse/debate-claim-controls';
import { DebateInteractionBar } from '~/core/debates/browse/debate-interaction-bar';
import { useDebateShareAction } from '~/core/debates/browse/use-debate-share-action';
import { useDebateClaims } from '~/core/debates/hooks';
import { useClaimPositionControl } from '~/core/debates/matchmaking/matchmaking-claim-card';
import type { ExploreFeedItem } from '~/core/explore/fetch-explore-feed';
import { useCommentCount } from '~/core/hooks/use-comment-count';
import { useEntityCommentsPanel } from '~/core/hooks/use-entity-comments-panel';
import { useNearViewport } from '~/core/hooks/use-near-viewport';
import { CLAIM_RESPONSE_COPY, type ResponseKind } from '~/core/responses/entity-response';
import { EntityShareDialog } from '~/core/sharing/lazy-entity-share-dialog';
import { useQueryEntity } from '~/core/sync/use-store';

import { Text } from '~/design-system/text';

import { ENTITY_COMMENTS_ANCHOR_ID } from '~/partials/comments/entity-comments-anchor';

import { ExploreCardEntityLink } from './explore-card-entity-link';
import { EXPLORE_CARD_TITLE_CLASS_NAME } from './explore-card-title';
import { ExploreCardHeader, ExploreOfferSlot, KindTag, SpaceBadge } from './explore-card/explore-card-header';
import { EXPLORE_CARD_SHELL_CLASS, type ExploreCardLook } from './explore-card/explore-card-shell';
import { ExploreClaimPageLink } from './explore-claim-page-link';
import { ExploreCommentsIcon } from './explore-comments-icon';
import { ExploreMetaRow, useSpaceOffer } from './explore-meta-row';

/**
 * A Claim in the explore feed.
 *
 * The generic card treats a claim as an entity with a vote counter: a 60px thumbnail it has no
 * image for, and a bare percentage between two chevrons with no side labels, so Verify/Dispute and
 * Agree/Disagree look identical. This is the one surface where readers have not opted into claims,
 * which makes it the worst place to be ambiguous about what the buttons do.
 *
 * Two zones, divided. Everything you can *do* to the claim sits on the left — the claim, the pills,
 * the offer that ends the meta row. Everything describing its *state* sits on the right, behind a
 * rule that runs the full height so the meta row is inside the split rather than spanning above it.
 * At phone width the verdict moves above the pills and the rule goes away entirely rather than
 * turning horizontal. Deliberate, and matching the claim page's own phone layout: stacked, the two
 * zones are already separated by the stack, and a full-bleed rule across a narrow card reads as the
 * end of the card rather than as a divider inside it.
 *
 * No separate actions row. It briefly carried debate and related-claim counts, which the coverage
 * numbers did not support — 33 debates against 311,047 claims — and then comments and Share, which
 * is what the generic card has. Even that strip earned less than it cost under a card whose whole
 * lower half is already controls and verdict. Existing comments instead sit directly after the two
 * position pills, as the claim-list design groups them; an empty thread adds no action, and the
 * claim title remains the way through to the page.
 *
 * Where that title goes is the host's call, through `titleOpensSidePanel`: the side panel on
 * Explore, the entity page everywhere else this card is used. Either way it stays a real anchor
 * with a real href — only unmodified left clicks are intercepted — so cmd-click, shift-click and
 * middle click still open the page, and so does anyone reading the status bar before they click.
 *
 * Scoped to Claim entities by the caller. Every other type keeps the generic card untouched.
 */
export type ClaimCardVariant = 'feed' | 'debate-panel-mobile';

export function ClaimExploreFeedCard({
  item,
  hideSpaceLink = false,
  hideJoinButton = false,
  titleOpensSidePanel = false,
  variant = 'feed',
  responseNote,
  look = 'default',
  titleAs: TitleTag = 'h2',
  titleLinked = true,
}: {
  item: ExploreFeedItem;
  /**
   * `'explore'` is the Explore redesign's card (GEO-3968): see `ExploreClaimCard`. The same reads,
   * the same gating and the same vote control as today's card, in the prototype's anatomy.
   */
  look?: ExploreCardLook;
  /** See `ExploreCardTitle`'s `as`: `'h1'` where this card heads its page. */
  titleAs?: 'h2' | 'h1';
  /** See `ExploreCardTitle`'s `linked`. */
  titleLinked?: boolean;
  hideSpaceLink?: boolean;
  hideJoinButton?: boolean;
  /**
   * Whether the claim's name opens the entity side panel rather than navigating (GEO-2757).
   *
   * Threaded through for the same reason every other card body takes it: on Explore this card
   * *replaces* the generic one, so a claim that did not accept it would be the single card type on
   * that page whose name still navigated away — a difference nobody chose, introduced by this card
   * existing.
   */
  titleOpensSidePanel?: boolean;
  /** The main Explore page opts into the debates side-panel chrome at phone widths. */
  variant?: ClaimCardVariant;
  /**
   * A note about how somebody *else* answered this claim, for a surface that is
   * a record of one person (GEO-2859).
   *
   * Built by the caller from the response kind this card resolves, because the
   * vocabulary depends on it — a factual claim is verified or disputed, not
   * agreed with — and the kind is a property of the claim in *this* space, which
   * only this card knows. Absent everywhere else, which is every surface where
   * the only answer worth reporting is the reader's own.
   */
  responseNote?: (position: boolean) => React.ReactNode;
}) {
  // The feed pre-mounts cards thousands of pixels below the fold, so the counts and the geo-chat
  // row are gated on proximity rather than on mount — otherwise every claim in every loaded page
  // fires its lookups at once. Sticky: once fetched, stay fetched.
  //
  // The shared hook rather than this card's own copy of it. The copy came first and the shared card
  // needed the same gating, so the logic was lifted; leaving the original behind would have left two
  // observers that are supposed to agree and no reason they would — and they had already diverged,
  // since only the lifted one falls back to fetching eagerly where `IntersectionObserver` is absent.
  const { ref: setContainer, nearViewport } = useNearViewport();

  // Behind the same gate as the other two reads. The feed pre-mounts cards thousands of pixels
  // below the fold, so an ungated hydration here is a graph read per claim on mount — exactly the
  // cost the observer was added to avoid, and the one read that was still escaping it.
  //
  // Off-screen this answers `null`, which leaves the pills disabled. That is the correct answer:
  // nothing has said which vocabulary the claim uses yet, and nobody can press a card they have
  // not scrolled to.
  const exploreLook = look === 'explore';

  const { entity, isLoading: isEntityLoading } = useQueryEntity({
    id: item.entityId,
    spaceId: item.spaceId,
    enabled: nearViewport,
  });

  const rowQuery = useDebateClaims(item.spaceId, [item.entityId], nearViewport);
  const row: DebateClaim | null = rowQuery.data?.claims.find(claim => claim.claim_entity_id === item.entityId) ?? null;

  const {
    responseKind,
    isResponseKindResolved,
    isViewerResponseResolved,
    responseBlockedReason,
    summary,
    claim,
    positions,
    readiness,
  } = useClaimResponseState({
    claimId: item.entityId,
    spaceId: item.spaceId,
    row,
    entity,
    title: item.title,
    // Held with the other two reads until the card is near the viewport.
    enabled: nearViewport,
  });

  const control = useClaimPositionControl({
    claim,
    positions,
    readiness,
    answersReady: isResponseKindResolved && isViewerResponseResolved,
    responseBlockedReason,
    allowsSignedOutVotes: true,
    // The explore card makes no debate offer (GEO-3968: the prototype has none), and the match this
    // looks up is only there to agree with the offer — see `offersDebate`. So it skips the lookup.
    offersDebate: !exploreLook,
  });
  // geo-chat's own row, not the merged `readiness` above — that one falls back to the graph, and
  // this repair is only for the gap where geo-chat holds the response and not the readiness.
  //
  // The feed is where the gap showed itself: a viewer scrolling past claims they hold positions on
  // saw their own face on the repaired ones and not the rest (GEO-2821). The card cannot be the one
  // surface that draws a held position without standing the viewer up on it.
  useBackfillReadinessForHeldPosition({
    readiness: row,
    entityId: item.entityId,
    spaceId: item.spaceId,
    indexedPosition: trustedIndexedPosition(summary, control.isResponsePending),
  });

  // Read the live comment cache before deciding whether the row has a third action at all. Checking
  // only the server seed would keep the pill hidden after this card's optional composer publishes the
  // first comment; rendering a pill that returns null would leave PositionRow in its three-column
  // layout with an empty final column.
  // What the claim page's Activity heading says: its debates, the claims extracted from them, and
  // every comment in that tree — not only the comments filed directly on the claim. The two read
  // from one query so a reader who opens the card is not told a different number. Falls back to the
  // comment count for a row built somewhere that does not fetch it.
  const activityCount = item.activityCount ?? item.commentCount;
  // The activity total counts debates and extracted claims as well as comments, so the live comment
  // list replaces only its own share of it — see `useCommentCount`. A card falling back to the plain
  // comment count passes nothing and keeps the old behaviour, because there the list really is the
  // same measurement.
  const commentsInCount = item.activityCount != null ? item.activityCommentCount : undefined;
  //
  // The explore card's comments button opens the claim's own comments, so it counts only those.
  const liveCommentCount = useCommentCount(item.entityId, exploreLook ? item.commentCount : activityCount, {
    commentsInSeed: exploreLook ? undefined : commentsInCount,
  });

  // Withheld while the counts are still out, so the column does not appear a beat after the card.
  // `hasCounts` as well as a non-zero total. The two are equivalent as the hook computes them —
  // without a baseline it reports no counts and zeroes the split — but this column states the rule
  // it depends on rather than inheriting it, the same as the claim page's verdict and the shared
  // summary. A verdict drawn from a failed read is the one thing all three must never draw.
  const extraSegments = React.useMemo(
    () => (summary.isControversial ? [<ControversialTag key="controversial" />] : undefined),
    [summary.isControversial]
  );

  /*
   * Under the button it agrees with, rather than in the meta row.
   *
   * It went beside the type and the age first, on the reasoning that it is
   * another fact about the claim in a row that already holds facts about it. On
   * a real record that row was rarely as empty as it looked in isolation: the
   * space chip, the type, the age, Controversial and the debate offer were
   * already competing for it, and a sixth segment wrapped the line.
   *
   * Under the matching pill it needs no words to say which side it means —
   * "Susan agrees" beneath Agree. The pills hold the card's own grid row, so
   * nothing else moves.
   *
   * No longer held back on the claim's metadata. It was, because a factual claim would have read
   * "agrees" for a beat and then corrected itself to "verifies" — and there is one wording now, so
   * there is nothing to correct. Waiting only delayed an answer already in hand, and hid it for
   * good on a card where both metadata reads fail.
   */
  const noteFor = React.useCallback((position: boolean) => responseNote?.(position), [responseNote]);

  if (exploreLook) {
    return (
      <ExploreClaimCard
        item={item}
        containerRef={setContainer}
        response={{ responseKind, summary, control, isViewerResponseResolved }}
        // In flight only: until the claim's kind is known the counts are held back, which reads like
        // a failed read. A read that settled without it says "Results unavailable".
        resultsPending={!isResponseKindResolved && (!nearViewport || rowQuery.isLoading || isEntityLoading)}
        commentCount={liveCommentCount}
        hideSpaceLink={hideSpaceLink}
        hideJoinButton={hideJoinButton}
        titleOpensSidePanel={titleOpensSidePanel}
        TitleTag={TitleTag}
        titleLinked={titleLinked}
      />
    );
  }

  const hasVerdict = !summary.isLoading && summary.hasCounts && summary.total > 0;
  const verdictPending = !nearViewport || !isResponseKindResolved || summary.isLoading;
  const reservesVerdict = hasVerdict || verdictPending;
  const matchesDebatePanelOnMobile = variant === 'debate-panel-mobile';
  const linkedTitle = (
    <TitleTag
      className={cx(
        EXPLORE_CARD_TITLE_CLASS_NAME,
        'text-pretty group-hover/title:underline',
        matchesDebatePanelOnMobile && 'md:claim-card-panel-title!'
      )}
    >
      {item.title}
    </TitleTag>
  );

  return (
    // The `<ActionSurfaceArticle>` is the root and stays the root. Two things depend on that and neither is
    // visible from here: `table-block-explore-items-dnd` sizes these through `[&>article]`, a
    // direct-child rule that a wrapper silently breaks, and `last:` is only meaningful on an
    // element that is actually a sibling of the other cards — inside a wrapper every card is an
    // only child, so `:last-child` matches all of them.
    //
    // The mobile Explore shell is selected by a viewport query rather than this article's container
    // query. That lets the root itself take the debates panel's border, radius and padding while the
    // card's internal wide/narrow decision remains local to the space it actually has.
    <ActionSurfaceArticle
      ref={setContainer}
      className={cx(
        '@container flex flex-col gap-4',
        'border-b border-divider py-4 last:border-b-0',
        matchesDebatePanelOnMobile && 'md:my-2 md:claim-card-panel-surface md:last:border-b'
      )}
    >
      {/*
        Two zones, divided by a rule that runs the whole height: everything you can *do* to the claim
        on the left, everything describing its *state* on the right, with the meta row inside the
        split rather than spanning above it.

        A grid rather than nested flex, because the two widths want different orders. On a phone the
        verdict belongs between the claim and the pills — read it, then answer — while at desktop
        width it belongs beside both. Explicit placement says that in one place; ordering utilities
        smeared across four children would not.

        The narrowing rules are container queries, not media queries, because the width that decides
        between these two arrangements is the card's — not the window's. The card sits beside a side
        rail that used to hold a flat 360px down to its cutoff, so between roughly 1024px and 1200px
        of window the card was under 500px wide while `md:` (max-width 767px) still read false: the
        desktop two-column layout stayed on at a width that could not hold it, and the pills below
        truncated to "Ag..." and "Dis...". That is GEO-2774. The article carries `@container` above,
        so the base rules are still the desktop layout and `claim-card-narrow:` narrows them — the
        same shape as before, asking about the card instead of the viewport.

        That threshold is declared in styles.css beside `claim-pills-wide`, the pill-row width it is
        derived from; the arithmetic lives there so the two cannot drift apart. Stacking gives the
        pills the card's full width, which is the arrangement a phone already got.
      */}
      {/* `gap-x-6` to match the right column's `pl-6`, so the rule sits centred in a 24px gutter:
            the offer at the end of the meta row and the share below it are the same distance from
            it, rather than the offer floating 36px out while the number sits 24px in. */}
      <div
        className={cx(
          'grid claim-card-narrow:grid-cols-1 claim-card-narrow:gap-y-4',
          // The container-query variant is emitted after viewport variants, so this is important:
          // at phone width both match, and the panel rhythm (explicit margins on header/title/
          // footer) must win over the feed card's generic 16px row gap.
          matchesDebatePanelOnMobile && 'md:gap-y-0!',
          // No verdict, no column, no rule. A claim nobody has answered has nothing to report, and
          // an empty 220px cell behind a vertical line reads as something having failed to load —
          // where the claim simply taking the full width reads as a claim nobody has answered.
          reservesVerdict ? 'grid-cols-[minmax(0,1fr)_220px] gap-x-6' : 'grid-cols-1'
        )}
      >
        {/* The same row every other explore card draws, through the same component. It was a copy
            once, and the copy drifted in four ways the eye could see before anyone found them in a
            diff — see the note on `ExploreMetaRow`. What a claim adds is Controversial beside its
            type, and the offer pinned to the end. */}
        <ExploreMetaRow
          item={item}
          hideSpaceLink={hideSpaceLink}
          hideJoinButton={hideJoinButton}
          extraSegments={extraSegments}
          compactOnMobile={matchesDebatePanelOnMobile}
          endSlot={
            <ClaimEndSlot
              claimId={item.entityId}
              spaceId={item.spaceId}
              activeDebate={row?.active_debate}
              enabled={nearViewport}
              // `undefined` while the reads are out, so "not known yet" cannot read as "holds none".
              viewerPosition={isResponseKindResolved && isViewerResponseResolved ? control.viewerPosition : undefined}
              className="ml-auto"
            />
          }
          className="col-start-1 row-start-1 mb-3 claim-card-narrow:mb-0"
        />

        {/* No thumbnail: claims carry no image, so the generic card's 60px well is either an empty
            gutter or a placeholder that says nothing. The sentence gets the column instead — it
            runs to a median of 108 characters and needs it. */}
        {titleLinked && look === 'explore' ? (
          // The redesign's claim titles open the claim page, never the side panel (GEO-3963 C1).
          <ExploreClaimPageLink
            claimPage={{ claimId: item.entityId, spaceId: item.spaceId, debateId: null, sourceEntityId: item.entityId }}
            className="group/title col-start-1 row-start-2 min-w-0"
          >
            {linkedTitle}
          </ExploreClaimPageLink>
        ) : titleLinked ? (
          <ExploreCardEntityLink
            item={item}
            opensSidePanel={titleOpensSidePanel}
            className="group/title col-start-1 row-start-2 min-w-0"
          >
            {linkedTitle}
          </ExploreCardEntityLink>
        ) : (
          <TitleTag
            className={cx(
              EXPLORE_CARD_TITLE_CLASS_NAME,
              'col-start-1 row-start-2 min-w-0 text-pretty',
              matchesDebatePanelOnMobile && 'md:claim-card-panel-title!'
            )}
          >
            {item.title}
          </TitleTag>
        )}

        <div
          className={cx(
            'col-start-1 row-start-3 mt-4 claim-card-narrow:mt-0'
            // Nothing to add on a phone: the pills hold row 3 either way, and the verdict below
            // them takes row 4. That is the debates panel's order — what you can *do* to the claim
            // before what everyone else did with it — and on a wide card the verdict is a column
            // beside this, so the question does not arise.
          )}
        >
          <ClaimPositionCommentControl
            entityId={item.entityId}
            spaceId={item.spaceId}
            positions={control.optimisticPositions}
            showParticipants={false}
            responseKind={responseKind}
            viewerPosition={control.viewerPosition}
            onRespond={control.respond}
            promptForComment={control.isConnected}
            disabled={!control.canRespond}
            pending={control.isResponseSubmitting}
            titleFor={control.actionTitle}
            noteFor={responseNote ? noteFor : undefined}
            localSide={control.localVoteSide}
            positionRowClassName="max-w-[360px]"
            positionRowEndSlot={
              liveCommentCount > 0 ? (
                <ClaimActivityLink
                  item={item}
                  count={liveCommentCount}
                  measuresActivity={commentsInCount != null}
                  opensSidePanel={titleOpensSidePanel}
                />
              ) : undefined
            }
          />
          {control.responseError ? (
            <div role="alert" className="mt-2">
              <Text as="p" variant="footnote" color="red-01">
                {control.responseError}
              </Text>
            </div>
          ) : null}
        </div>

        {/* Spans all three rows in the wide arrangement, which is what makes the rule full-height.
            The narrow variant drops the rule rather than rotating it — see the note on the
            component. */}
        {reservesVerdict ? (
          <div className="col-start-2 row-span-3 row-start-1 border-l border-divider pl-6 claim-card-narrow:col-start-1 claim-card-narrow:row-span-1 claim-card-narrow:row-start-4 claim-card-narrow:border-l-0 claim-card-narrow:pl-0">
            {hasVerdict ? (
              <ClaimVerdictColumn
                entityId={item.entityId}
                spaceId={item.spaceId}
                responseKind={responseKind}
                summary={summary}
                matchDebatePanelOnMobile={matchesDebatePanelOnMobile}
              />
            ) : (
              <ClaimVerdictPlaceholder />
            )}
          </div>
        ) : null}
      </div>
    </ActionSurfaceArticle>
  );
}

/**
 * The Explore redesign's claim card (GEO-3968, the prototype's `claimCard()`): the space's badge,
 * "Claims" and "+ Join" in a header; the claim; the split Agree/Disagree pill with Share and Comments
 * beside it; and the results band that slides open after a vote — the debate card's row, through the
 * same `DebateClaimControls`.
 *
 * Drawn from the state `ClaimExploreFeedCard` already resolved, so every read, its near-viewport gate,
 * the geo-chat row and the readiness backfill are the card's own, unchanged.
 *
 * Two things today's card has are left out, as the prototype leaves them out (Preston, 8 Dec): the
 * debate offer that ends the meta row (`ClaimEndSlot`) and the comment box a vote opens
 * (`ClaimPositionCommentControl`). The verdict column goes too — the results band is its answer.
 * Comments open in the app's comments panel, as a debate card's do.
 */
function ExploreClaimCard({
  item,
  containerRef,
  response,
  resultsPending,
  commentCount,
  hideSpaceLink,
  hideJoinButton,
  titleOpensSidePanel,
  TitleTag,
  titleLinked,
}: {
  item: ExploreFeedItem;
  containerRef: (element: HTMLElement | null) => void;
  response: React.ComponentProps<typeof DebateClaimControls>['response'];
  resultsPending: boolean;
  commentCount: number;
  hideSpaceLink: boolean;
  hideJoinButton: boolean;
  titleOpensSidePanel: boolean;
  TitleTag: 'h2' | 'h1';
  titleLinked: boolean;
}) {
  const offer = useSpaceOffer(item, { hidden: hideJoinButton, joinVariant: 'explore-pill' });
  const { commentsTarget, openComments } = useEntityCommentsPanel();
  const share = useDebateShareAction();

  const title = (
    <TitleTag className={cx(EXPLORE_CLAIM_TITLE_CLASS, titleLinked && 'group-hover/title:underline')}>
      {item.title}
    </TitleTag>
  );

  return (
    <ActionSurfaceArticle ref={containerRef} className={EXPLORE_CARD_SHELL_CLASS} data-explore-claim-card="">
      <ExploreCardHeader>
        {hideSpaceLink ? null : (
          <SpaceBadge spaceId={item.spaceId} spaceName={item.spaceName} spaceImage={item.spaceImage} />
        )}
        <KindTag>Claims</KindTag>
        {offer.shown ? <ExploreOfferSlot ready={offer.ready}>{offer.shown}</ExploreOfferSlot> : null}
        {offer.mounted}
      </ExploreCardHeader>

      {titleLinked ? (
        <ExploreCardEntityLink item={item} opensSidePanel={titleOpensSidePanel} className="group/title min-w-0">
          {title}
        </ExploreCardEntityLink>
      ) : (
        title
      )}

      <DebateClaimControls
        claimId={item.entityId}
        spaceId={item.spaceId}
        response={response}
        resultsPending={resultsPending}
        showParticipants={false}
        look="explore"
        summaryLayout="results-reveal"
        endSlot={
          <DebateInteractionBar
            variant="explore"
            entityKind="claim"
            commentCount={commentCount}
            commentsPanelOpen={commentsTarget?.entityId === item.entityId}
            onComment={() => openComments(item.entityId, item.spaceId, 'claim')}
            onShare={share.onOpen}
            shareOpen={share.open}
          />
        }
      />

      <EntityShareDialog
        open={share.open}
        onOpenChange={share.onOpenChange}
        kind="claim"
        entityId={item.entityId}
        spaceId={item.spaceId}
        title={item.title}
        openerRef={share.openerRef}
      />
    </ActionSurfaceArticle>
  );
}

/**
 * The prototype's `.claim-card h2`: 22/25 at 575, -0.38px, 20px under the header and 24px over the
 * row; 19/23 on phones, 18px and 20px. Held to four lines, so a long claim cannot push its own vote
 * out of a resting card.
 */
const EXPLORE_CLAIM_TITLE_CLASS =
  'mt-5 mb-6 line-clamp-4 text-[22px] leading-[25px] font-[575] tracking-[-0.38px] text-pretty text-[#151515] md:mt-[18px] md:mb-5 md:text-[19px] md:leading-[23px]';

function ClaimVerdictPlaceholder() {
  return (
    <div
      aria-hidden
      data-testid="claim-verdict-placeholder"
      className="h-[108px] animate-pulse claim-card-narrow:h-[37px]"
    >
      <div className="h-8 w-20 rounded-sm bg-grey-02 claim-card-narrow:hidden" />
      <div className="mt-3 h-1.5 w-full rounded-full bg-grey-02 claim-card-narrow:mt-0 claim-card-narrow:h-full claim-card-narrow:rounded-none claim-card-narrow:bg-grey-01" />
    </div>
  );
}

/**
 * The count beside the pills, and the way through to the claim's Activity section.
 *
 * Not the global comments panel. That lists only the comments filed directly on the claim, while the
 * number here is the claim's whole activity — its debates, the claims extracted from them, and every
 * comment under those — so it showed a shorter list than the count promised, without the debates it
 * was counting. The claim's Activity section is the one place that draws all of it.
 *
 * Where it opens follows the title, through `opensSidePanel`: on Explore the side panel, scrolled to
 * Activity (see `useScrollToCommentsOnOpen`); everywhere else the claim page at `#entity-comments`,
 * which `CommentSection` scrolls to on arrival. It is the title's own link pointed at a position, so it
 * inherits the title's rules rather than restating them: a real anchor, modified clicks left to the
 * browser, and the side-panel opener mark only where it opens the panel.
 */
function ClaimActivityLink({
  item,
  count,
  measuresActivity,
  opensSidePanel,
}: {
  item: ExploreFeedItem;
  count: number;
  /** Whether `count` is the claim's whole activity rather than its own comments — see `commentsInCount`. */
  measuresActivity: boolean;
  opensSidePanel: boolean;
}) {
  return (
    <ExploreCardEntityLink
      item={item}
      opensSidePanel={opensSidePanel}
      section={ACTIVITY_SECTION}
      aria-label={`${measuresActivity ? 'Activity' : 'Comments'} (${count})`}
      data-geo-analytics-label="Open claim activity"
      data-geo-analytics-intent="open_claim_activity"
      className="inline-flex h-7 shrink-0 items-center gap-2 rounded-full border border-grey-02 px-2.5 text-[14px] leading-[13px] font-normal text-text tabular-nums transition-colors hover:border-text"
    >
      <ExploreCommentsIcon />
      <span className="text-[14px] font-normal tabular-nums">{count}</span>
    </ExploreCardEntityLink>
  );
}

/** Module-level so the link's click handler is not rebuilt on every render. */
const ACTIVITY_SECTION = { hash: ENTITY_COMMENTS_ANCHOR_ID, sidePanel: { scrollToComments: true } };

/**
 * The share, the split and who answered — or an invitation where nobody has.
 *
 * The tier is `claimSummaryTier`'s, so this column and the claim page cannot describe the same
 * claim differently.
 *
 * Two arrangements of one set of facts, chosen by the card's own width:
 *
 *   * **Wide** keeps this column's own layout — drawn here rather than reusing `ClaimSummary`
 *     because the feed gives it a column to stand in rather than a strip, so the number can be set
 *     large, which is the whole reason to spend 186px on it.
 *   * **Narrow** hands over to `ClaimSummary`, the module the debates panel and the claim page use.
 *     A phone has no column to spend, and the expanded version there was the widest reading of the
 *     number on the smallest surface showing it.
 *
 * Both are mounted and one is hidden, which costs nothing it would not otherwise: `ClaimSides` and
 * `ClaimSummary`'s responder cluster read the *same* `entityRespondersQueryKey`, so react-query
 * serves both from one cache entry and one request. That is worth knowing before either side is
 * repointed at a query of its own.
 *
 * Exported for the claim page's hero, which is this card's layout at page scale: the same column,
 * so the page and the feed cannot describe one claim in two shapes. The caller supplies the
 * `@container` the `claim-card-narrow` rules measure.
 */
export function ClaimVerdictColumn({
  entityId,
  spaceId,
  responseKind,
  summary,
  matchDebatePanelOnMobile,
}: {
  entityId: string;
  spaceId: string;
  responseKind: ResponseKind;
  summary: ClaimResponseSummary;
  matchDebatePanelOnMobile: boolean;
}) {
  const copy = CLAIM_RESPONSE_COPY;

  const percent = summary.percent ?? 0;

  // The share and its verb on one line, the bar under it, then the two sides — the claim page's own
  // arrangement, through the claim page's own component. Two sides rather than one merged cluster
  // because the faces then belong to a side: pressing Agree opens who agreed, not a mixed list to
  // read through. Stacked rather than pushed to opposite ends, which is what the page does with the
  // width to do it; at 220px they would wrap into each other.
  return (
    <>
      {/* Wide: this column's own arrangement. The narrow-width rules that used to enlarge it here
          are gone — a phone gets `ClaimSummary` below instead of a bigger version of this. */}
      <div className="claim-card-narrow:hidden">
        {/* The claim page's own top row, narrowed for the rail: the share and its verb on one
          baseline. No response count — this is the 220px rail, where it wrapped onto a line of its
          own. It used to be kept for the phone; the phone reads `ClaimSummary` now. */}
        <div className="flex items-baseline gap-1.5">
          <span className="text-[2rem] leading-none font-semibold tracking-[-0.8px] text-text tabular-nums">
            {percent}%
          </span>
          <Text as="span" variant="metadata" color="grey-04">
            {copy.positiveAction.toLowerCase()}
          </Text>
        </div>
        <ClaimSplitBar percent={percent} className="mt-3 h-1.5" />
        {/* The Controversial tag is not repeated here — it sits beside the space chip, where it says
          what kind of claim this is rather than adding a second voice to the split. */}
        {/* Stacked, because this is the 220px rail and it cannot hold both across. The phone's
          side-by-side arrangement went with the phone, which no longer draws this block. */}
        <ClaimSides
          entityId={entityId}
          spaceId={spaceId}
          responseKind={responseKind}
          summary={summary}
          className="mt-3 flex flex-col gap-1.5"
        />
      </div>

      {/* Narrow: the debates panel's footer band — share, split and faces on one line, on grey.
          The ordinary feed row keeps it within the row; the boxed mobile Explore variant bleeds it
          through its new padding to the border, exactly as the panel card does. */}
      <div className="hidden claim-card-narrow:block">
        <ClaimSummary
          entityId={entityId}
          spaceId={spaceId}
          responseKind={responseKind}
          summary={summary}
          layout="inline"
          className={cx(
            'claim-card-summary-band',
            matchDebatePanelOnMobile && 'md:-mx-3 md:mt-3 md:-mb-3 md:rounded-b-lg'
          )}
        />
      </div>
    </>
  );
}
