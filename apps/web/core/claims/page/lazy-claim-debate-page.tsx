'use client';

import dynamic from 'next/dynamic';

import { ClaimPageLoading } from './claim-page-shell';

const loadClaimDebatePage = () => import('./claim-debate-page').then(module => module.ClaimDebatePage);

/**
 * The redesigned claim page, loaded only where it is drawn (`exploreRedesign` on a claim's overview):
 * every other entity page leaves its code out. While it loads, its own shell holds the page's place.
 */
export const ClaimDebatePage = dynamic(loadClaimDebatePage, { loading: () => <ClaimPageLoading /> });

// With the flag on, start the chunk as soon as an entity page loads, before the flag is read.
if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-explore-redesign')) {
  void loadClaimDebatePage();
}
