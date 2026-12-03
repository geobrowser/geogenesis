'use client';

import dynamic from 'next/dynamic';

/**
 * The only Explainer file in the entity page bundle. The view, Markdoc, kit, kit CSS, validator,
 * Recharts and d3-force load from here on demand.
 */
export const ExplainerTemplate = dynamic(() => import('./explainer-view').then(m => m.ExplainerView), {
  ssr: false,
  loading: () => <div className="min-h-[60vh]" aria-busy="true" />,
});
