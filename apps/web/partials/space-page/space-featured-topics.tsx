'use client';

import * as React from 'react';

import { ID } from '~/core/id';
import type { SpaceFeaturedTopic } from '~/core/io/subgraph/fetch-space-featured-topics';
import { useTopicMediaBatch } from '~/core/templates/adapters/use-topic-media-batch';
import { ChipSection } from '~/core/templates/primitives/chip-section';
import { FittedChipRow } from '~/core/templates/primitives/fitted-chip-row';
import { NavUtils } from '~/core/utils/utils';

const FEATURED_TOPIC_CHIP_ANALYTICS = { label: 'Featured topic', intent: 'open_featured_topic' };
const FEATURED_TOPICS_TOGGLE_ANALYTICS = {
  more: { label: 'Featured topics show more', intent: 'expand_featured_topics' },
  less: { label: 'Featured topics show less', intent: 'collapse_featured_topics' },
};

/**
 * "Featured topics" at the top of a topic space's homepage (GEO-3909): the topics the space has
 * tagged Featured, as chips held to two lines with Show more, like the subtopic chips below it.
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

  return (
    <ChipSection headingId="space-featured-topics-heading" title="Featured topics" className="pt-1 pb-6">
      <FittedChipRow
        items={items}
        label="Featured topics"
        noun="featured topics"
        chipAnalytics={FEATURED_TOPIC_CHIP_ANALYTICS}
        toggleAnalytics={FEATURED_TOPICS_TOGGLE_ANALYTICS}
      />
    </ChipSection>
  );
}
