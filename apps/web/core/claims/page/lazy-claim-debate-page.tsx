'use client';

import * as React from 'react';

import { useSearchParams } from 'next/navigation';
import { preload } from 'react-dom';

import { DEBATE_FEED_PARAM } from '~/core/debates/browse/debate-feed-url';
import { useDebate } from '~/core/debates/hooks';
import { speakerStillContentUrl } from '~/core/debates/speaker-still';
import { useAppHydrated } from '~/core/hooks/use-app-hydrated';

import { ClaimPageLoading } from './claim-page-shell';
import { useClaimDebatePageData } from './use-claim-debate-page-data';

const loadClaimDebatePage = () => import('./claim-debate-page');
const LazyClaimDebatePage = React.lazy(() =>
  loadClaimDebatePage().then(module => ({ default: module.ClaimDebatePage }))
);

/**
 * The redesigned claim page, its code loaded only where it is drawn. The server and hydration render
 * its loading shell, and the page mounts after hydration, so a dehydrated boundary never waits on the
 * chunk. Its reads start here, beside the chunk; the page shares their cache entries.
 */
export function ClaimDebatePage({ claimId, spaceId }: { claimId: string; spaceId: string }) {
  const searchParams = useSearchParams();
  const requestedDebateId = searchParams?.get(DEBATE_FEED_PARAM) || null;
  // The lead card's stills wait on the linked debate for their order; both are fetched from here.
  useDebate(requestedDebateId ?? '', requestedDebateId !== null);
  if (requestedDebateId) {
    for (const slot of [1, 2] as const) {
      preload(speakerStillContentUrl(requestedDebateId, slot), { as: 'image', fetchPriority: 'high' });
    }
  }
  const data = useClaimDebatePageData({ claimId, spaceId, requestedDebateId });
  const hydrated = useAppHydrated();

  const loading = <ClaimPageLoading claimName={data.title ?? ''} />;
  if (!hydrated) return loading;
  return (
    <React.Suspense fallback={loading}>
      <LazyClaimDebatePage claimId={claimId} spaceId={spaceId} />
    </React.Suspense>
  );
}

// With the flag on, start the chunk as soon as an entity page loads.
if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-explore-redesign')) {
  void loadClaimDebatePage();
}
