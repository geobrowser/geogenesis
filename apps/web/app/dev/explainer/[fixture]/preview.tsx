'use client';

import dynamic from 'next/dynamic';

const ExplainerPreview = dynamic(() => import('~/partials/pages/explainer-preview').then(m => m.ExplainerPreview), {
  ssr: false,
});

export function DevExplainerFixture({ source }: { source: string }) {
  return <ExplainerPreview source={source} />;
}
