'use client';

import * as React from 'react';

import type { ExploreFormat } from './explore-format';

/**
 * GEO-3966. The format the Explore feed is showing, for cards that draw differently under one: under
 * Clips (GEO-3966 A4, decision A7) a debate opens in its Moments view. `all` outside Explore.
 */
export const ExploreFormatContext = React.createContext<ExploreFormat>('all');

export function useExploreFormat(): ExploreFormat {
  return React.useContext(ExploreFormatContext);
}
