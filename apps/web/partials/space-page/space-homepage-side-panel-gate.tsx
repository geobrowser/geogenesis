'use client';

import * as React from 'react';

import { useFeatureFlag } from '~/core/state/feature-flags';

/**
 * The space homepage's right side panel, behind `spaceHomepageSidePanel` (GEO-3908).
 *
 * Hidden, not removed, the same way `exploreSidePanel` hides Explore's (GEO-2914): the panel is still
 * built and still on the Community tab, so turning the flag on brings it back without a deploy.
 *
 * Nothing else has to change for the layout. `auto-sidebar` widens only through `has-[aside]:`, so
 * with no `<aside>` the column falls back to content width on its own. The header's first-paint
 * width follows the flag's default — see `useIsSidebarSeedRoute` in space-chrome-gate.tsx.
 */
export function SpaceHomepageSidePanelGate({ children }: { children: React.ReactNode }) {
  const enabled = useFeatureFlag('spaceHomepageSidePanel');

  return enabled ? <>{children}</> : null;
}
