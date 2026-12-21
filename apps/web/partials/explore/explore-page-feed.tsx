'use client';

import * as React from 'react';

import { useAtomValue } from 'jotai';

import { IS_DEBATES_APP } from '~/core/environment/app-variant';
import { DEFAULT_EXPLORE_TYPE_IDS, EXPLORE_ENTITY_TYPES } from '~/core/explore/explore-constants';
import type { ExplorePageSort } from '~/core/explore/explore-feed-params';
import { MAX_EXPLORE_TOPIC_SELECTIONS } from '~/core/explore/explore-topic-ids';
import { useAwaitedSmartAccount } from '~/core/hooks/use-awaited-smart-account';
import { useFollowedTopics } from '~/core/topics/use-followed-topics';
import { normId } from '~/core/utils/norm-id';

import { EntityFeed } from '~/partials/feed/entity-feed';

import type { ExploreCardLook } from './explore-card/explore-card-shell';
import { feedTopicsAtom, heldTopicsFor } from '~/atoms/onboarding-feed-topics';

export const FOR_YOU_SORT_OPTIONS: readonly ExplorePageSort[] = ['for-you', 'best', 'top', 'new'];

// No space or type menus up front: the feed spans every space the reader may see and holds
// Explore's default types (Debate and Claim — see `DEFAULT_EXPLORE_TYPE_IDS`). "More filters" in the
// sort menu reveals both for readers who want to narrow or widen it.
export const EXPLORE_FEED_PROPS = {
  apiEndpoint: '/api/explore/feed',
  preserveSession: true,
  initialTime: 'month',
  showSortFilter: true,
  showMoreFilters: true,
  showTopicFilter: true,
  // Exact topic counts from gaia's ranking table, so the dropdown number agrees with the feed.
  topicFacetEndpoint: '/api/explore/topic-facets',
  hideTopicCountsUnderTop: true,
  maxTopicSelections: MAX_EXPLORE_TOPIC_SELECTIONS,
  typeOptions: EXPLORE_ENTITY_TYPES,
  initialTypeIds: DEFAULT_EXPLORE_TYPE_IDS,
  compactHeader: true,
  dividerBeforeFeed: true,
  titleOpensSidePanel: true,
  claimCardVariant: 'debate-panel-mobile',
  feedTopSpacingClassName: '',
  sendIdentityToken: true,
  cdnFirstPage: true,
  // The debates build scrolls freely (Preston, 15 Dec).
  snapCards: !IS_DEBATES_APP,
} satisfies React.ComponentProps<typeof EntityFeed>;

/**
 * GEO-3083. Its own component so the follow query only runs with the flag on, and so the feed
 * remounts, opening on For you, when the flag turns on after hydration.
 */
export function ExploreForYouFeed({
  walletAddress,
  interleave,
  entryEntityId,
  mix,
  sortOptions = FOR_YOU_SORT_OPTIONS,
  view,
  onResetView,
  cardLook,
  fullscreenQueue = false,
}: {
  cardLook: ExploreCardLook;
  fullscreenQueue?: boolean;
  walletAddress: string | null;
  entryEntityId: string | null;
  interleave: React.ComponentProps<typeof EntityFeed>['interleave'];
  mix: boolean;
  sortOptions?: readonly ExplorePageSort[];
  view?: React.ComponentProps<typeof EntityFeed>['view'];
  onResetView?: () => void;
}) {
  const { topicIds, isLoading } = useFollowedTopics();
  // Before Privy restores the wallet, the account reads as signed out and the follows as empty.
  // `walletAddress` comes from the httpOnly wallet cookie, so wait for the account rather than serve Best.
  const { smartAccountAddress, awaitingAccount } = useAwaitedSmartAccount(walletAddress !== null);

  // Onboarding picks count as followed while their Interested actions are pending.
  const heldPicks = heldTopicsFor(useAtomValue(feedTopicsAtom), smartAccountAddress);

  const followedTopicIds = React.useMemo(
    () =>
      isLoading || awaitingAccount
        ? null
        : [...new Set([...topicIds, ...heldPicks.map(topic => normId(topic.id))])].sort(),
    [awaitingAccount, isLoading, topicIds, heldPicks]
  );

  return (
    <EntityFeed
      {...EXPLORE_FEED_PROPS}
      initialSort={entryEntityId ? 'best' : 'for-you'}
      entryEntityId={entryEntityId}
      sortOptions={sortOptions}
      followedTopicIds={followedTopicIds}
      pendingTopicFollows={heldPicks.length > 0}
      walletAddress={walletAddress}
      interleave={interleave}
      mix={mix}
      view={view}
      onResetView={onResetView}
      cardLook={cardLook}
      fullscreenQueue={fullscreenQueue}
    />
  );
}
