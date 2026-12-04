'use client';

import dynamic from 'next/dynamic';

/**
 * The only Explainer file in the entity page bundle. The view, Markdoc, kit, kit CSS, validator,
 * Recharts and d3-force load from here on demand.
 */
export const ExplainerTemplate = dynamic(() => import('./explainer-view').then(m => m.ExplainerView), {
  ssr: false,
  loading: () => <ExplainerSkeleton />,
});

/** A neutral hero and text lines while the view loads (the kit CSS isn't here yet, so Tailwind only). */
function ExplainerSkeleton() {
  return (
    <div className="min-h-[60vh] motion-safe:animate-pulse" aria-busy="true" aria-label="Loading page">
      <div className="h-[420px] w-full bg-grey-01" />
      <div className="mx-auto max-w-[760px] space-y-3 px-5 pt-12">
        <div className="h-7 w-1/3 rounded bg-grey-01" />
        <div className="h-4 w-full rounded bg-grey-01" />
        <div className="h-4 w-11/12 rounded bg-grey-01" />
        <div className="h-4 w-4/5 rounded bg-grey-01" />
      </div>
    </div>
  );
}
