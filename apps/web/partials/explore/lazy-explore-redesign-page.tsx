'use client';

import dynamic from 'next/dynamic';

const loadRedesignPage = () => import('./explore-redesign-page').then(module => module.ExploreRedesignPage);

/**
 * Explore's redesigned page (`exploreRedesign`), loaded only with the flag on, so today's Explore
 * leaves its head, tabs, menus and topic feed out.
 */
export const ExploreRedesignPage = dynamic(loadRedesignPage);

// With the flag on, start the chunk as the route loads, before hydration reads the flag.
if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-explore-redesign')) {
  void loadRedesignPage();
}
