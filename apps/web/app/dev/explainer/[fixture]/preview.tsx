'use client';

import * as React from 'react';

import dynamic from 'next/dynamic';

import { provideFixtureData } from '~/core/pages/geo/fixture-source';
import { FIXTURES } from '~/core/pages/geo/fixtures';

const ExplainerPreview = dynamic(() => import('~/partials/pages/explainer-preview').then(m => m.ExplainerPreview), {
  ssr: false,
});

// The eval pages query the bundled fixture dataset. Provided only while this route is mounted, so a
// real page opened after it in the same session cannot read fixture data.
provideFixtureData(FIXTURES);

export function DevExplainerFixture({ source }: { source: string }) {
  React.useEffect(() => {
    provideFixtureData(FIXTURES);
    return () => provideFixtureData(null);
  }, []);
  return <ExplainerPreview source={source} />;
}
