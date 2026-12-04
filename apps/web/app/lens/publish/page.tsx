import * as React from 'react';

import type { Metadata } from 'next';

import { notFound } from 'next/navigation';

import { lensPublishEnabled } from '~/core/lens/config';

import { PublishWindow } from '~/partials/lens/publish-window';

export const metadata: Metadata = {
  title: 'Publish a flag',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function LensPublishPage() {
  // Hidden until the extension side is ready (GEO-3904).
  if (!lensPublishEnabled()) notFound();

  return <PublishWindow />;
}
