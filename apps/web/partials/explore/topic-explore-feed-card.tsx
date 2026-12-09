'use client';

import * as React from 'react';

import cx from 'classnames';

import { ActionSurfaceArticle } from '~/core/action-context-provider';
import { DebateInteractionBar } from '~/core/debates/browse/debate-interaction-bar';
import { useDebateShareAction } from '~/core/debates/browse/use-debate-share-action';
import type { ExploreFeedItem } from '~/core/explore/explore-card-item';
import { FollowButton } from '~/core/follows/follow-button';
import { FollowerCount } from '~/core/follows/follow-control';
import { useFollowers, useTopicFollowerCount } from '~/core/follows/use-follower-count';
import { useCommentCount } from '~/core/hooks/use-comment-count';
import { useEntityCommentsPanel } from '~/core/hooks/use-entity-comments-panel';
import { useNearViewport } from '~/core/hooks/use-near-viewport';
import { useProfilesBySpaceIds } from '~/core/hooks/use-profiles-by-space-ids';
import { EntityShareDialog } from '~/core/sharing/lazy-entity-share-dialog';
import type { TopicConnectionCounts } from '~/core/topics/browse/use-topic-connection-counts';
import type { Profile } from '~/core/types';

import { Avatar } from '~/design-system/avatar';

import {
  EXPLORE_CARD_CLASS,
  ExploreCardActions,
  ExploreCardDefaultBody,
  ExploreCardSurface,
} from './explore-card-chrome';
import { ExploreCardEntityLink } from './explore-card-entity-link';
import { ExploreCardHeader, ExploreOfferSlot, TopicBadge } from './explore-card/explore-card-header';
import { EXPLORE_CARD_SHELL_CLASS, type ExploreCardLook } from './explore-card/explore-card-shell';
import { ExploreMetaRow, META_SEGMENT_CLASS } from './explore-meta-row';
import { MetaDot } from './meta-dot';

type TopicCardProps = {
  item: ExploreFeedItem;
  /**
   * What is attached to this topic. `null` when the count could not be read, or was never asked
   * for, which leaves the line to the follower count alone rather than a row of zeros.
   */
  counts: TopicConnectionCounts | null;
  hideSpaceLink?: boolean;
  hideJoinButton?: boolean;
  titleOpensSidePanel?: boolean;
  /** See `ExploreCardLook`; `'explore'` is `ExploreTopicCard`. */
  look?: ExploreCardLook;
  /** See `ExploreCardTitle`'s `as`. */
  titleAs?: 'h2' | 'h1';
  /** See `ExploreCardTitle`'s `linked`. */
  titleLinked?: boolean;
};

/**
 * A Topic in an explore feed.
 *
 * The generic card, plus the things it cannot say. A topic has no verdict, no video and no
 * position to take — what distinguishes one from the next is who follows it and how much hangs off
 * it — and the generic card renders it as a name and a description, which is the same card an
 * empty topic gets.
 *
 * So this *is* the generic card: the shared frame, meta row and body from `explore-card-chrome`,
 * with the counts passed into the body's `meta` slot. Reproducing the body here instead would have
 * been the third copy of that layout in this directory, and the first two drifted.
 *
 * Its action row is the shared one: `EntityVoteButtons` draws Follow for a topic in place of the
 * votes (GEO-3191), since following is a topic's one action.
 *
 * The connection counts are a second request, which the claim page's Topics tab pays for. The main
 * explore feed pre-mounts cards thousands of pixels below the fold, so its dispatch passes `null`
 * and the line carries the follower count alone, which is batched across every card on the page.
 */
export function TopicExploreFeedCard(props: TopicCardProps) {
  return (
    <ExploreCardSurface item={props.item}>
      <TopicExploreFeedCardArticle {...props} />
    </ExploreCardSurface>
  );
}

/** The card without its attribution surface, for `ExploreFeedCard`, which draws its own. */
export function TopicExploreFeedCardArticle({ look = 'default', ...props }: TopicCardProps) {
  // Two components rather than one with a branch inside: the explore card reads its followers only
  // once near the viewport, and hooks can't be skipped conditionally within one.
  return look === 'explore' ? <ExploreTopicCard {...props} /> : <DefaultTopicCard {...props} />;
}

function DefaultTopicCard({
  item,
  counts,
  hideSpaceLink = false,
  hideJoinButton = false,
  titleOpensSidePanel = false,
  titleAs,
  titleLinked,
}: Omit<TopicCardProps, 'look'>) {
  const followerCount = useTopicFollowerCount(item.entityId);

  return (
    <ActionSurfaceArticle className={EXPLORE_CARD_CLASS}>
      <ExploreMetaRow item={item} hideSpaceLink={hideSpaceLink} hideJoinButton={hideJoinButton} />
      <ExploreCardDefaultBody
        item={item}
        titleOpensSidePanel={titleOpensSidePanel}
        titleAs={titleAs}
        titleLinked={titleLinked}
        meta={<TopicConnectionMeta counts={counts} followerCount={followerCount} />}
        actions={<ExploreCardActions item={item} />}
      />
    </ActionSurfaceArticle>
  );
}

/**
 * The Explore redesign's topic card (GEO-3969, the prototype's `topicCard()`): a "Topic" badge and
 * "+ Follow" in the header, the topic's name and description, then comments, Share and the faces of
 * a few followers. A topic takes no side, so there is no Agree/Disagree pill.
 *
 * The whole card opens the topic's page: the title's link is stretched over it, and the header and
 * footer controls sit above that link so they keep their own clicks. Its page, not the side panel,
 * on Explore too: a topic is a page to browse, which the panel serves badly.
 *
 * Followers are read once the card is near the viewport, through the same batched read every card
 * on the page shares, and then the first four of them as profiles (also batched).
 */
function ExploreTopicCard({ item, titleAs: TitleTag = 'h2', titleLinked = true }: Omit<TopicCardProps, 'look'>) {
  const { ref: setContainer, nearViewport } = useNearViewport();
  const followers = useFollowers(item.entityId, { enabled: nearViewport });
  const commentCount = useCommentCount(item.entityId, item.commentCount);
  const { commentsTarget, openComments } = useEntityCommentsPanel();
  const share = useDebateShareAction();
  const description = item.description?.trim();

  const title = (
    <TitleTag className={cx(EXPLORE_TOPIC_TITLE_CLASS, titleLinked && 'group-hover/title:underline')}>
      {item.title}
    </TitleTag>
  );

  return (
    <ActionSurfaceArticle ref={setContainer} className={EXPLORE_CARD_SHELL_CLASS} data-explore-topic-card="">
      <ExploreCardHeader className={EXPLORE_TOPIC_ROW_CLASS}>
        <TopicBadge />
        <ExploreOfferSlot ready>
          <FollowButton target={{ kind: 'topic', id: item.entityId, name: item.title }} variant="pill" />
        </ExploreOfferSlot>
      </ExploreCardHeader>

      {titleLinked ? (
        // No `opensSidePanel`: the topic's page. The link's `after` covers the card (the article is
        // its containing block), which is what makes the whole card open it; rounded like the card,
        // so its corners don't reach past the card's.
        <ExploreCardEntityLink
          item={item}
          className="group/title min-w-0 after:absolute after:inset-0 after:rounded-[24px] after:content-[''] md:after:rounded-[20px]"
        >
          {title}
        </ExploreCardEntityLink>
      ) : (
        title
      )}

      {description ? <p className={EXPLORE_TOPIC_DESCRIPTION_CLASS}>{description}</p> : null}

      <div className={cx(EXPLORE_TOPIC_ROW_CLASS, 'mt-5 flex flex-wrap items-center gap-2 self-stretch')}>
        <DebateInteractionBar
          variant="explore"
          layout="topic-actions"
          entityKind="topic"
          commentCount={commentCount}
          commentsPanelOpen={commentsTarget?.entityId === item.entityId}
          onComment={() => openComments(item.entityId, item.spaceId, 'topic')}
          onShare={share.onOpen}
          shareOpen={share.open}
        />
        <TopicFollowerFaces followers={followers} enabled={nearViewport} />
      </div>

      <EntityShareDialog
        open={share.open}
        onOpenChange={share.onOpenChange}
        kind="topic"
        entityId={item.entityId}
        spaceId={item.spaceId}
        title={item.title}
        openerRef={share.openerRef}
      />
    </ActionSurfaceArticle>
  );
}

/**
 * The header and footer rows sit above the title's stretched link so their buttons keep their own
 * clicks, but only the buttons: the rows' gaps, the badge and the followers pill let a click through
 * to the link, so the whole card opens the topic.
 */
const EXPLORE_TOPIC_ROW_CLASS = 'pointer-events-none relative z-[1] [&_button]:pointer-events-auto';

/** The prototype's `.topic-card h2`: 22/26 at 575, 20px under the header and 10px over the description; 19/23 on phones. */
const EXPLORE_TOPIC_TITLE_CLASS =
  'mt-5 mb-2.5 text-[22px] leading-[26px] font-[575] tracking-[-0.38px] text-pretty text-[#151515] md:mt-[18px] md:text-[19px] md:leading-[23px]';

/** The prototype's `.topic-description`, held to three lines so a long one can't stretch the card. */
const EXPLORE_TOPIC_DESCRIPTION_CLASS = 'line-clamp-3 text-[16px] leading-[21px] tracking-[-0.25px] text-[#575757]';

/** How many faces the followers pill shows before "+N" takes over (the prototype's four). */
export const TOPIC_FOLLOWER_FACES = 4;

const NO_IDS: string[] = [];

/**
 * The prototype's `.topic-people`: up to four overlapping 24px faces and "+N" for everyone else, in a
 * white pill at the end of the footer.
 *
 * Drawn only once there is someone to show and their profiles have answered, so it never shows an
 * empty pill, a "+0", or faces that swap from generated to real; with nobody following it is not
 * drawn at all. It sits at the end of a row that is as tall without it, so its arrival moves nothing.
 *
 * Once drawn it stays: when the faces change (the viewer follows, and leads them; or unfollows, and
 * a fifth follower moves up), the last complete set stays up, count included, until the new faces
 * answer, rather than the pill blinking out for a round trip.
 */
export function TopicFollowerFaces({
  followers,
  enabled,
}: {
  followers: { count: number; ids: string[] } | null;
  enabled: boolean;
}) {
  const ids = followers?.ids ?? NO_IDS;
  const shownIds = React.useMemo(() => ids.slice(0, TOPIC_FOLLOWER_FACES), [ids]);
  const { profilesBySpaceId, isLoading } = useProfilesBySpaceIds(shownIds, enabled);

  const nobody = !followers || shownIds.length === 0;
  const live = nobody || isLoading ? null : { count: followers.count, shownIds, profilesBySpaceId };
  const [held, setHeld] = React.useState(live);
  // Derived state, set during render: React re-renders at once with it, before anything paints.
  if (
    live &&
    (held?.count !== live.count || held.shownIds !== live.shownIds || held.profilesBySpaceId !== live.profilesBySpaceId)
  ) {
    setHeld(live);
  } else if (nobody && held) {
    setHeld(null);
  }
  const view = live ?? (nobody ? null : held);
  if (!view) return null;
  return <FollowerFacesPill {...view} />;
}

function FollowerFacesPill({
  count,
  shownIds,
  profilesBySpaceId,
}: {
  count: number;
  shownIds: string[];
  profilesBySpaceId: Map<string, Profile>;
}) {
  const more = Math.max(0, count - shownIds.length);
  const label = `${count.toLocaleString()} ${count === 1 ? 'follower' : 'followers'}`;

  return (
    <span
      data-topic-followers=""
      className={cx(
        'ms-auto inline-flex h-[38px] items-center justify-center gap-2 rounded-[20px] bg-white px-2.5 pointer-coarse:min-h-11',
        'text-[15px] font-medium tracking-[-0.35px] text-[#151515] tabular-nums',
        'shadow-[0_0_0_0.5px_rgb(0_0_0/4%),0_0_4px_rgb(0_0_0/8%)]',
        shownIds.length >= TOPIC_FOLLOWER_FACES && 'min-w-[128px]'
      )}
    >
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="flex items-center">
        {shownIds.map((id, index) => {
          const profile = profilesBySpaceId.get(id);
          return (
            <span
              key={id}
              className={cx(
                'relative size-6 shrink-0 overflow-hidden rounded-full bg-white shadow-[0_0_0_1.5px_#fff]',
                index > 0 && '-ms-[9px]'
              )}
            >
              <Avatar avatarUrl={profile?.avatarUrl} value={id} alt="" size={24} />
            </span>
          );
        })}
      </span>
      {more > 0 ? <span aria-hidden="true">+{more.toLocaleString()}</span> : null}
    </span>
  );
}

/**
 * "128 following · 3 debates · 117 claims · 2 news stories", in the meta row's own type and
 * separator. Followers lead: it is the one count every topic card has, and the one the button
 * below it changes.
 */
export function TopicConnectionMeta({
  counts,
  followerCount = null,
  className,
}: {
  counts: TopicConnectionCounts | null;
  /** `null` while loading; hidden at zero like every other segment. */
  followerCount?: number | null;
  className?: string;
}) {
  const followers = followerCount ? <FollowerCount count={followerCount} /> : null;

  if (!counts) {
    return followers ? (
      <p className={cx('flex min-w-0 items-center', META_SEGMENT_CLASS, className)}>{followers}</p>
    ) : null;
  }

  // Debates first, then claims, then news stories: rarest and most specific to least. A topic with
  // debates on it is the interesting case and the count that most often distinguishes two topics,
  // and it would otherwise be the segment most likely to be pushed onto a second line.
  const segments = [
    { key: 'debates', count: counts.debates, noun: ['debate', 'debates'] as const },
    { key: 'claims', count: counts.claims, noun: ['claim', 'claims'] as const },
    { key: 'news', count: counts.news, noun: ['news story', 'news stories'] as const },
  ].filter(segment => segment.count > 0);

  // Zeros are dropped rather than printed: "0 news stories" on a topic that is entirely claims is
  // three words about something that isn't there. A topic with none of the three says so once.
  //
  // Named rather than summarised: a topic also carries episodes, tweets, posts and the rest — the
  // topic page's composition strip counts six kinds and a remainder — so "nothing attached" would
  // be a claim about buckets this card never measured. On a claim's Topics tab the line is close
  // to unreachable anyway, since the claim being read is itself a claim attached to every topic
  // listed; it can show while that relation is still indexing, and wherever else the card is used.
  if (segments.length === 0) {
    return (
      <p className={cx('flex min-w-0 flex-wrap items-center', META_SEGMENT_CLASS, className)}>
        {followers}
        {followers ? <MetaDot /> : null}
        <span>No debates, claims or news stories yet</span>
      </p>
    );
  }

  return (
    <p className={cx('flex min-w-0 flex-wrap items-center', META_SEGMENT_CLASS, className)}>
      {followers}
      {segments.map((segment, index) => (
        <React.Fragment key={segment.key}>
          {index > 0 || followers ? <MetaDot /> : null}
          <span className="shrink-0">
            <span className="tabular-nums">{segment.count.toLocaleString()}</span>{' '}
            {segment.count === 1 ? segment.noun[0] : segment.noun[1]}
          </span>
        </React.Fragment>
      ))}
    </p>
  );
}
