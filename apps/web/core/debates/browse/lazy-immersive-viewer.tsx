'use client';

import dynamic from 'next/dynamic';

const loadViewer = () => import('./immersive-viewer');

/**
 * The full-screen viewer (GEO-3973), loaded only where full screen opens with `exploreRedesign` on:
 * the debate feed and entity pages leave its code out otherwise. Until it arrives the screen dims as
 * the viewer's own backdrop does.
 */
export const ImmersiveViewerShell = dynamic(() => loadViewer().then(module => module.ImmersiveViewerShell), {
  loading: () => <div aria-hidden="true" className="fixed inset-0 z-[75] bg-[rgb(25_25_25/0.91)] backdrop-blur-[16px]" />,
});

export const ImmersiveViewerItem = dynamic(() => loadViewer().then(module => module.ImmersiveViewerItem));

// With the flag on, start the chunk when the feed loads, so opening full screen does not wait on it.
if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-explore-redesign')) {
  void loadViewer();
}
