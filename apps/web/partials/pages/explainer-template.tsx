'use client';

import dynamic from 'next/dynamic';

/**
 * The Explainer template's entry point, rendered by `EntityPageBody`.
 *
 * Only this file is in the entity page's bundle. The view, Markdoc, the page kit, its CSS, the
 * validator, Recharts and d3-force all load from here on demand, so entity pages that are not
 * Explainers carry none of it.
 */
export const ExplainerTemplate = dynamic(() => import('./explainer-view').then(m => m.ExplainerView), {
  ssr: false,
  loading: () => <div className="min-h-[60vh]" aria-busy="true" />,
});
