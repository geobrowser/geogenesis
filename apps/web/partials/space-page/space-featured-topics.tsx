'use client';

import * as React from 'react';

import { ID } from '~/core/id';
import type { SpaceFeaturedTopic } from '~/core/io/subgraph/fetch-space-featured-topics';
import { useTopicMediaBatch } from '~/core/templates/adapters/use-topic-media-batch';
import { TopicImagePills } from '~/core/templates/primitives/topic-image-pills';
import { NavUtils } from '~/core/utils/utils';

const FEATURED_TOPIC_CHIP_ANALYTICS = { label: 'Featured topic', intent: 'open_featured_topic' };

/**
 * Topics this space has tagged Featured, shown below its feed with the same avatar pills as
 * related topics on entity pages.
 *
 * Nothing at all when there are none, so a space that features nothing keeps its layout. Each chip
 * opens the topic in this space, as subtopic chips do.
 */
export function SpaceFeaturedTopics({ spaceId, topics }: { spaceId: string; topics: readonly SpaceFeaturedTopic[] }) {
  const topicIds = React.useMemo(() => topics.map(topic => topic.id), [topics]);
  const topicMediaQuery = useTopicMediaBatch(topicIds);
  if (topics.length === 0) return null;

  const items = topics.map(topic => ({
    id: topic.id,
    label: topic.name,
    imageUrl: topicMediaQuery.data?.get(ID.uuidToHex(topic.id)),
    href: NavUtils.toEntity(spaceId, topic.id),
  }));

  return <TopicImagePills topics={items} title="Topics" chipAnalytics={FEATURED_TOPIC_CHIP_ANALYTICS} />;
}
