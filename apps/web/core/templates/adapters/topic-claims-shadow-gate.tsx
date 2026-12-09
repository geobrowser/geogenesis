'use client';

import dynamic from 'next/dynamic';

import { useFeatureFlag } from '~/core/state/feature-flags';

import type { TopicClaimsShadowInputs } from './topic-claims-compare';

// The compare and its queries load only in a browser with the flag on.
const LazyTopicClaimsShadow = dynamic(() => import('./topic-claims-shadow'), { ssr: false });

/**
 * The Topic page's shadow compare against gaia (GEO-3940), off unless this browser turned on
 * "Topic claims: shadow compare" (Cmd/Ctrl+Shift+F). A leaf: it reads the flag itself, so the flag
 * re-renders only this component, never the page. Renders nothing on the server, nothing on the first
 * client render, and nothing until the Claims list is drawn.
 */
export function TopicClaimsShadowGate({
  topicId,
  spaceId,
  isSectionsLoading,
  inputs,
}: {
  topicId: string;
  spaceId: string;
  isSectionsLoading?: boolean;
  inputs: TopicClaimsShadowInputs;
}) {
  const on = useFeatureFlag('topicClaimsShadow');
  if (!on || isSectionsLoading) return null;
  // Keyed on the pair: the route reuses this view when a link leads to another topic, and the compare
  // keeps per-pair refs (the order first drawn, the read in flight). Unkeyed, the next topic would be
  // judged against the last one's drawn order, or never read at all; keyed, leaving aborts the read.
  return <LazyTopicClaimsShadow key={`${topicId}:${spaceId}`} topicId={topicId} spaceId={spaceId} inputs={inputs} />;
}
