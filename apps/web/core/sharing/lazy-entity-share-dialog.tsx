'use client';

import type { ComponentProps } from 'react';

import dynamic from 'next/dynamic';

import type { EntityShareDialog as ShareDialog } from './entity-share-dialog';

// As the debate's sheet (`lazy-share-dialog`): the share controls load when the sheet opens.
const LazyEntityShareDialog = dynamic(() => import('./entity-share-dialog').then(module => module.EntityShareDialog), {
  ssr: false,
});

export function EntityShareDialog(props: ComponentProps<typeof ShareDialog>) {
  return props.open ? <LazyEntityShareDialog {...props} /> : null;
}
