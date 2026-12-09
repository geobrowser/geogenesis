'use client';

import * as React from 'react';

import cx from 'classnames';

import { ActionSurfaceArticle } from '~/core/action-context-provider';
import { CLAIM_TYPE_ID, TOPIC_TYPE_ID } from '~/core/claims/ontology';
import { EVENT_SCHEMA } from '~/core/community-calls/constants';
import { useRecordingSources } from '~/core/community-calls/use-recording-sources';
import { EXPLORE_TITLE_CLASS_NAME as EXPLORE_DEBATE_CLAIM_CLASS_NAME } from '~/core/debates/browse/debate-claim-footer';
import { isDebateEntity } from '~/core/debates/is-debate-entity';
import type { ExploreFeedItem } from '~/core/explore/fetch-explore-feed';
import { useNearViewport } from '~/core/hooks/use-near-viewport';
import { RANKING_BLOCK_TYPE_ID } from '~/core/ranking-block-ids';
import { normId } from '~/core/utils/norm-id';

import { PublishedRecordingPlayer } from '~/partials/community-calls/published-recording-player';

import { type ClaimCardVariant, ClaimExploreFeedCard } from './claim-explore-feed-card';
import { DebateExploreFeedCard } from './debate-explore-feed-card';
import { DebateExploreMetaRow } from './debate-explore-meta-row';
import {
  EXPLORE_CARD_CLASS,
  ExploreCardActions,
  ExploreCardDefaultBody,
  ExploreCardSurface,
} from './explore-card-chrome';
import { EXPLORE_CARD_TITLE_CLASS_NAME, ExploreCardTitle, exploreCardHeading } from './explore-card-title';
import { EXPLORE_CARD_SHELL_CLASS, type ExploreCardLook } from './explore-card/explore-card-shell';
import {
  EXPLORE_DEBATE_BELOW_CLAIM_CLASS,
  EXPLORE_DEBATE_CARD_STYLE,
  EXPLORE_DEBATE_MEDIA_BOX_CLASS,
} from './explore-card/explore-debate-card-size';
import { DEBATE_ORDINAL_ATTRIBUTE } from './explore-debate-ordinal';
import { ExploreMetaRow } from './explore-meta-row';
import { RankingCardBody } from './explore-ranking-card-body';
import { TopicExploreFeedCardArticle } from './topic-explore-feed-card';

type ExploreFeedCardProps = {
  itemPosition?: number;
  listId?: string;
  item: ExploreFeedItem;
  /**
   * GEO-3964. A debate on an Explore page that carried text cards: its analytics version reads
   * `<version>+mix.1`. Tagged at emit time, so the item itself is never copied or changed.
   */
  mixed?: boolean;
  /** Hide the space thumbnail + space-name link in the meta row. Useful when the card is rendered inside the space it references (e.g. the activity tab). */
  hideSpaceLink?: boolean;
  /** Hide the Join button next to the space name. */
  hideJoinButton?: boolean;
  /**
   * Whether clicking the entity name opens it in the side panel rather than navigating (GEO-2757).
   * Explore turns this on; the other surfaces this card serves keep navigating.
   */
  titleOpensSidePanel?: boolean;
  /** Presentation used for Claim rows; other entity types ignore it. */
  claimCardVariant?: ClaimCardVariant;
  /** See `ClaimExploreFeedCard`. Only a claim can carry one. */
  responseNote?: (position: boolean) => React.ReactNode;
  /** Compact title and metadata treatment for a debate in profile Activity. */
  compactDebateChrome?: boolean;
  /** Let a debate fill the column rather than its viewport-fitted cap. See `DebateExploreFeedCard`. */
  fullWidthDebate?: boolean;
  /** Profile-only owner action shown beside the debate's full-screen control. */
  debateEndSlot?: React.ReactNode;
  /**
   * Hold the card back until it comes near the viewport, drawing a placeholder of about its height
   * until then. For a long list whose lower cards nobody has scrolled to yet — see
   * `DeferredExploreFeedCard`.
   */
  deferUntilNearViewport?: boolean;
  /**
   * `'explore'` draws the Explore redesign's cards (GEO-3963) — only Explore passes it, and only with
   * `exploreRedesign` on. Every other host keeps `'default'`, today's cards.
   */
  look?: ExploreCardLook;
  /** See `ExploreCardTitle`'s `as`: `'h1'` where the card heads its page (the claim page). */
  titleAs?: 'h2' | 'h1';
  /** See `ExploreCardTitle`'s `linked`: false where the card's heading would link to the page it is on. */
  titleLinked?: boolean;
  /**
   * A debate's 1-based position among the debates the feed draws, stamped on the card's root and on
   * its placeholder for Explore's Save to Geo prompt (GEO-3972). Only set on debates.
   */
  debateOrdinal?: number;
  /** A debate's opening second and arrival playback; see `DebateExploreFeedCard`. The claim page only. */
  debateStartAtSec?: number | null;
  debatePlayOnMount?: boolean;
  /** A debate card with no claim heading: the claim page's rail (GEO-3974). See `DebateExploreFeedCard`. */
  hideDebateTitle?: boolean;
  /** See `DebateExploreFeedCard`'s `posterPriority`. */
  debatePosterPriority?: 'high' | 'low';
};

/** The analytics surface's `variant` for the redesigned cards, so the two looks can be told apart. */
export const EXPLORE_REDESIGN_CARD_VARIANT = 'explore_redesign';

const COMMUNITY_CALL_EVENT_TYPE = normId(EVENT_SCHEMA.COMMUNITY_CALL_EVENT_TYPE);
const CLAIM_TYPE = normId(CLAIM_TYPE_ID);
const TOPIC_TYPE = normId(TOPIC_TYPE_ID);
const RANKING_BLOCK_TYPE = normId(RANKING_BLOCK_TYPE_ID);

type CardBodyProps = {
  item: ExploreFeedItem;
  /** The vote / comment row, owned by the shell so bodies render it identically. Not every body takes it. */
  actions: React.ReactNode;
  /** Threaded to the title only. The thumbnail beside it still navigates — see `ExploreCardDefaultBody`. */
  titleOpensSidePanel: boolean;
};

/** A Community call event's body */
function CommunityCallCardBody({ item, actions, titleOpensSidePanel }: CardBodyProps) {
  const sources = useRecordingSources({
    entityId: item.entityId,
    spaceId: item.spaceId,
    serverRecordingUrls: item.recordingUrls,
  });

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ExploreCardTitle item={item} opensSidePanel={titleOpensSidePanel} />
      {sources.length > 0 ? (
        <div className="w-full max-w-[773px]">
          <PublishedRecordingPlayer
            sources={sources}
            spaceId={item.spaceId}
            videoClassName="aspect-[773/435] rounded-xl object-contain"
          />
        </div>
      ) : null}
      {actions}
    </div>
  );
}

/**
 * Debates get the same custom rendition they have on the full-screen `/debates` feed — the two
 * debater videos with winner voting — from `DebateExploreFeedCard` (added in #2129), which
 * viewport-gates its geo-chat lookups (the feed pre-mounts cards ~8000px below the fold, so an
 * ungated debate would start fetching video on mount) and falls back to the generic card whenever
 * the debate can't actually be watched. Everything else renders one of the bodies below.
 */
export function ExploreFeedCard(props: ExploreFeedCardProps) {
  const { ref, nearViewport } = useNearViewport();
  // Latched: a card that has rendered in full never goes back to a placeholder. Its index can move
  // past the eager cutoff after it mounts (seen cards hidden once the seen store loads, a refetched
  // first page), and dropping a live card — a debate mid-playback — for a placeholder would restart it.
  const [rendered, setRendered] = React.useState(() => !props.deferUntilNearViewport);
  const showCard = rendered || nearViewport || !props.deferUntilNearViewport;
  if (showCard && !rendered) setRendered(true);

  if (!showCard) {
    return (
      <ExploreFeedCardPlaceholder ref={ref} item={props.item} look={props.look} debateOrdinal={props.debateOrdinal} />
    );
  }

  return (
    <ExploreCardSurface
      item={props.item}
      itemPosition={props.itemPosition}
      listId={props.listId}
      variant={props.look === 'explore' ? EXPLORE_REDESIGN_CARD_VARIANT : props.claimCardVariant}
      mixed={props.mixed}
      debateOrdinal={props.debateOrdinal}
    >
      <ExploreFeedCardBody {...props} />
    </ExploreCardSurface>
  );
}

/**
 * Stands in for a card held back by `deferUntilNearViewport` until it comes near the viewport.
 *
 * Explore draws two pages of cards — forty-odd — as soon as the feed loads, and on a phone only the
 * first two are on screen. Each one is a stack of hooks: the response state, the position control,
 * the Join offer with its sign-in and queue, the comment count, a viewport observer. Rendering all of
 * them, and subscribing all their queries, was most of the main-thread time between the feed
 * arriving and the page answering a tap. A card held back costs one observer until it is within
 * `useNearViewport`'s margin (800px), which is far enough ahead that a reader scrolling at any
 * normal speed never sees the placeholder.
 *
 * The placeholder is roughly the card's height — a debate's player or a one-line claim — so the
 * feed's infinite-scroll sentinel stays about as far down as before and the page does not fetch
 * further ahead than it used to. It is not exact; a card that mounts below the fold can change the
 * page's height there without moving anything on screen.
 */
function ExploreFeedCardPlaceholder({
  ref,
  item,
  look = 'default',
  debateOrdinal,
}: {
  ref: (element: HTMLDivElement | null) => void;
  item: ExploreFeedItem;
  look?: ExploreCardLook;
  debateOrdinal?: number;
}) {
  const { types } = item;
  if (look === 'explore') {
    if (isDebateEntity(types)) {
      // A debate is held at exactly the real card's height at every window size: the same shell, a
      // media box sized by the same expression, its own claim laid out (unseen) in the card's claim
      // type, so a claim of one or three lines takes the lines it will, and the row under it. The
      // feed snaps to its debates, so a placeholder that changed height as it mounted moved the snap
      // stops.
      return (
        <div
          ref={ref}
          data-testid="explore-feed-card-placeholder"
          {...(debateOrdinal === undefined ? {} : { [DEBATE_ORDINAL_ATTRIBUTE]: debateOrdinal })}
          className={cx(EXPLORE_CARD_SHELL_CLASS, 'max-w-full')}
          style={EXPLORE_DEBATE_CARD_STYLE}
        >
          <div data-explore-placeholder-media="" className={EXPLORE_DEBATE_MEDIA_BOX_CLASS} />
          <div
            data-explore-placeholder-claim=""
            aria-hidden
            className={cx('invisible mt-[var(--card-pad,20px)]', EXPLORE_DEBATE_CLAIM_CLASS_NAME)}
          >
            <h2 className={EXPLORE_CARD_TITLE_CLASS_NAME}>{exploreCardHeading(item).text}</h2>
          </div>
          <div className={EXPLORE_DEBATE_BELOW_CLAIM_CLASS} />
        </div>
      );
    }
    // The other redesigned cards' rough heights: a claim is its header, two lines and its row; a topic
    // adds a description and its footer.
    const isClaim = types.some(type => normId(type.id) === CLAIM_TYPE);
    const isTopic = types.some(type => normId(type.id) === TOPIC_TYPE);
    return (
      <div
        ref={ref}
        data-testid="explore-feed-card-placeholder"
        className={cx(
          EXPLORE_CARD_SHELL_CLASS,
          isTopic ? 'min-h-[260px]' : isClaim ? 'min-h-[200px]' : 'min-h-[140px]'
        )}
      />
    );
  }
  return (
    <div
      ref={ref}
      data-testid="explore-feed-card-placeholder"
      {...(debateOrdinal === undefined ? {} : { [DEBATE_ORDINAL_ATTRIBUTE]: debateOrdinal })}
      className={cx(EXPLORE_CARD_CLASS, isDebateEntity(types) ? 'min-h-[600px] lg:min-h-[820px]' : 'min-h-[140px]')}
    />
  );
}

function ExploreFeedCardBody(props: ExploreFeedCardProps) {
  const isDebate = isDebateEntity(props.item.types);
  if (isDebate) {
    return (
      <DebateExploreFeedCard
        item={props.item}
        hideSpaceLink={props.hideSpaceLink}
        hideJoinButton={props.hideJoinButton}
        titleOpensSidePanel={props.titleOpensSidePanel}
        compactChrome={props.compactDebateChrome}
        fullWidth={props.fullWidthDebate}
        endSlot={props.debateEndSlot}
        fallback={<BaseExploreFeedCard {...props} />}
        look={props.look}
        titleAs={props.titleAs}
        titleLinked={props.titleLinked}
        startAtSec={props.debateStartAtSec}
        playOnMount={props.debatePlayOnMount}
        hideTitle={props.hideDebateTitle}
        posterPriority={props.debatePosterPriority}
      />
    );
  }

  // Claims get the card built for them — labelled position pills, the shared verdict, and no
  // thumbnail well they have no image to fill. Narrowly gated on purpose: every other type keeps
  // the generic card exactly as it was, so this changes what a Claim looks like and nothing else.
  const isClaim = props.item.types.some(type => normId(type.id) === CLAIM_TYPE);
  if (isClaim) {
    return (
      <ClaimExploreFeedCard
        responseNote={props.responseNote}
        item={props.item}
        hideSpaceLink={props.hideSpaceLink}
        hideJoinButton={props.hideJoinButton}
        titleOpensSidePanel={props.titleOpensSidePanel}
        variant={props.claimCardVariant}
        look={props.look}
        titleAs={props.titleAs}
        titleLinked={props.titleLinked}
      />
    );
  }

  // Topics trade the votes for Follow (GEO-3191), and lead their metadata with the follower count.
  // No connection counts here: see `TopicExploreFeedCard` for why the main feed doesn't ask.
  const isTopic = props.item.types.some(type => normId(type.id) === TOPIC_TYPE);
  if (isTopic) {
    return (
      <TopicExploreFeedCardArticle
        item={props.item}
        counts={null}
        hideSpaceLink={props.hideSpaceLink}
        hideJoinButton={props.hideJoinButton}
        titleOpensSidePanel={props.titleOpensSidePanel}
        look={props.look}
        titleAs={props.titleAs}
        titleLinked={props.titleLinked}
      />
    );
  }

  return <BaseExploreFeedCard {...props} />;
}

function BaseExploreFeedCard({
  item,
  hideSpaceLink = false,
  hideJoinButton = false,
  titleOpensSidePanel = false,
  compactDebateChrome = false,
  debateEndSlot,
  look = 'default',
  titleAs,
  titleLinked,
}: ExploreFeedCardProps) {
  const isCommunityCall = item.types.some(type => normId(type.id) === COMMUNITY_CALL_EVENT_TYPE);
  const isRanking = item.types.some(type => normId(type.id) === RANKING_BLOCK_TYPE);
  const cardActions = <ExploreCardActions item={item} />;

  return (
    <ActionSurfaceArticle
      className={
        // Under the explore look an unwatchable debate and a community call stand in the same frame as
        // the cards around them; only the frame changes.
        look === 'explore'
          ? cx(EXPLORE_CARD_SHELL_CLASS, 'gap-2')
          : compactDebateChrome
            ? 'flex flex-col gap-2 rounded-lg border border-grey-02 bg-white p-3'
            : EXPLORE_CARD_CLASS
      }
    >
      {compactDebateChrome ? (
        <DebateExploreMetaRow
          item={item}
          hideSpaceLink={hideSpaceLink}
          hideJoinButton={hideJoinButton}
          compact
          endSlot={debateEndSlot}
        />
      ) : (
        <ExploreMetaRow
          item={item}
          hideSpaceLink={hideSpaceLink}
          hideJoinButton={hideJoinButton}
          endSlot={isDebateEntity(item.types) ? debateEndSlot : undefined}
        />
      )}

      {isCommunityCall ? (
        <CommunityCallCardBody item={item} actions={cardActions} titleOpensSidePanel={titleOpensSidePanel} />
      ) : isRanking ? (
        <RankingCardBody item={item} actions={cardActions} titleOpensSidePanel={titleOpensSidePanel} />
      ) : (
        <ExploreCardDefaultBody
          item={item}
          actions={cardActions}
          titleOpensSidePanel={titleOpensSidePanel}
          compactTitle={compactDebateChrome}
          titleAs={titleAs}
          titleLinked={titleLinked}
          // An unwatchable debate is still headed by its claim, which opens the claim page as the
          // watchable card's does (GEO-3963 C1); there is nothing playing to carry a second over.
          claimPage={
            look === 'explore' && item.debateClaim && isDebateEntity(item.types)
              ? {
                  claimId: item.debateClaim.entityId,
                  spaceId: item.spaceId,
                  debateId: item.entityId,
                  sourceEntityId: item.entityId,
                }
              : undefined
          }
        />
      )}
    </ActionSurfaceArticle>
  );
}
